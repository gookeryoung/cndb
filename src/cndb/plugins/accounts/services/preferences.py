"""用户偏好服务 —— 主页收藏视图与自定义排序（ADR 0021 P0）.

全部状态存放在 ``accounts_user.preferences`` JSON，按当前用户隔离：

- ``workspace_order``：主页「我的工作区」同组内的自定义顺序
- ``favorite_views``：主页「我的视图」收藏的视图 id，顺序即展示顺序

核心口径：

- **I1 可见性天花板**：收藏只对「视图可见 ∧ 表可读 ∧ 表未软删」成立，
  读取时剪枝失效 id，且不返回任何元数据；
- **I2 用户隔离**：读写只作用于当前用户；
- **I4 收藏无副作用**：不修改 ``DataView`` 的任何列。

无效 id 一律静默丢弃（不区分"不存在"与"无权限"），避免形成存在性提示。
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from cndb.core.errors import CndbError
from cndb.plugins.accounts.models import DEFAULT_LANDING_ORDER, User
from cndb.plugins.tables.models import DataTable, DataView
from cndb.plugins.tables.services.core.access import TableAction, get_table_or_404
from cndb.plugins.tables.services.core.view_access import visible_view_filter
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember

#: 收藏视图数量上限：避免 preferences JSON 无界增长，也约束主页首屏聚合成本
MAX_FAVORITE_VIEWS = 50

#: 偏好中需要保持有序数组结构的键
ORDER_KEYS = ("workspace_order", "favorite_views")

#: 默认落地页顺序（需求 0161）：与 ``DEFAULT_LANDING_ORDER`` 同源，前端
#: ``workspaceModules.ts`` 的 ``DEFAULT_LANDING_ORDER`` 逐项一致。
LANDING_ORDER_KEY = "landing_order"
#: 落地顺序允许的模块取值（唯白名单，同时决定尾补顺序）
LANDING_ORDER_VALUES: frozenset[str] = frozenset(DEFAULT_LANDING_ORDER)

#: dashboard 模板存储键（ADR 0023 P3：per-user，复用 preferences，零迁移）
DASHBOARD_TEMPLATES_KEY = "dashboard_templates"
#: 每用户模板数量上限
MAX_DASHBOARD_TEMPLATES = 20
#: 单个模板序列化后的体积上限（配置最多 32 个 widget，200KB 足够）
MAX_DASHBOARD_TEMPLATE_BYTES = 200_000
#: 模板名称长度上限
MAX_DASHBOARD_TEMPLATE_NAME = 60


def normalize_ids(raw: Iterable[Any] | None) -> list[int]:
    """去重、保序、丢弃非正整数（容忍字符串数字，便于旧数据自愈）."""
    out: list[int] = []
    seen: set[int] = set()
    for value in raw or ():
        try:
            item = int(value)
        except (TypeError, ValueError):
            continue
        if item <= 0 or item in seen:
            continue
        seen.add(item)
        out.append(item)
    return out


def ensure_preferences(user: User) -> None:
    """确保 ``user.preferences`` 含基础结构，缺失 / 类型错误时自动补齐."""
    changed = not isinstance(user.preferences, dict)
    if changed:
        user.preferences = {}
    prefs = user.preferences
    if not isinstance(prefs.get("active_views"), dict):
        prefs["active_views"] = dict[str, Any]()
        changed = True
    for key in ORDER_KEYS:
        if not isinstance(prefs.get(key), list):
            prefs[key] = []
            changed = True
    # 落地顺序：自愈为「去重 + 丢未知 + 尾补默认序」的完整排列（需求 0161）
    landing = normalize_landing_order(prefs.get(LANDING_ORDER_KEY))
    if prefs.get(LANDING_ORDER_KEY) != landing:
        prefs[LANDING_ORDER_KEY] = landing
        changed = True
    if not isinstance(prefs.get(DASHBOARD_TEMPLATES_KEY), list):
        empty_templates: list[Any] = []
        prefs[DASHBOARD_TEMPLATES_KEY] = empty_templates
        changed = True
    if changed:
        flag_modified(user, "preferences")


def read_ordered_ids(user: User, key: str) -> list[int]:
    """读取偏好中的有序 id 列表（规范化后返回，不回写）."""
    ensure_preferences(user)
    return normalize_ids(user.preferences.get(key) or [])


# ── 默认落地页顺序（需求 0161） ─────────────────────────


def normalize_landing_order(raw: Any) -> list[str]:
    """归一下落地页顺序：去重、丢未知项、缺失项按默认序补到尾部.

    结果恒为 ``DEFAULT_LANDING_ORDER`` 的完整排列（全部模块），使「首个可用模块」
    永远唯一确定；空值 / 非法值回退默认顺序（存量行为零变化）。
    """
    items: list[Any] = list(raw) if isinstance(raw, (list, tuple)) else []
    seen: set[str] = set()
    ordered: list[str] = []
    for value in items:
        if not isinstance(value, str) or value not in LANDING_ORDER_VALUES or value in seen:
            continue
        seen.add(value)
        ordered.append(value)
    ordered.extend(module for module in DEFAULT_LANDING_ORDER if module not in seen)
    return ordered


def read_landing_order(user: User) -> list[str]:
    """读取当前用户的默认落地页顺序（已归一，不回写）."""
    ensure_preferences(user)
    return normalize_landing_order(user.preferences.get(LANDING_ORDER_KEY))


def set_landing_order(db: Session, user: User, raw: Any) -> list[str]:
    """全量替换默认落地页顺序；未知模块 / 重复项静默丢弃，空数组 = 恢复默认."""
    stored = normalize_landing_order(raw)
    ensure_preferences(user)
    user.preferences[LANDING_ORDER_KEY] = stored
    flag_modified(user, "preferences")
    db.commit()
    return stored


# ── 工作区顺序 ────────────────────────────────────────


def set_workspace_order(db: Session, user: User, raw: Iterable[Any] | None) -> list[int]:
    """全量替换工作区顺序；只保留当前用户仍是成员的工作区 id."""
    ids = normalize_ids(raw)
    member_ids: set[int] = set()
    if ids:
        member_ids = {
            int(row[0])
            for row in (
                db.query(WorkspaceMember.workspace_id)
                .filter(WorkspaceMember.user_id == user.id, WorkspaceMember.workspace_id.in_(ids))
                .all()
            )
        }
    ordered = [item for item in ids if item in member_ids]
    ensure_preferences(user)
    user.preferences["workspace_order"] = ordered
    flag_modified(user, "preferences")
    db.commit()
    return ordered


# ── 收藏视图 ──────────────────────────────────────────


def _readable_table_ids(db: Session, user: User, rows: list[tuple[DataView, DataTable]]) -> set[int]:
    """批量判定收藏候选的表可读性（每个表只判一次）.

    收藏上限 50，这里的 N+1 有界；表权限判定复用 ``get_table_or_404``，
    与所有表接口保持同一口径（工作区角色 / 表成员 / 表级读写门槛）。
    """
    checked: dict[int, bool] = {}
    readable: set[int] = set()
    for _view, table in rows:
        tid = int(table.id)
        if tid not in checked:
            try:
                get_table_or_404(tid, int(table.workspace_id), db, user=user, action=TableAction.READ)
                checked[tid] = True
            except (HTTPException, CndbError):
                checked[tid] = False
        if checked[tid]:
            readable.add(tid)
    return readable


def _visible_view_rows(db: Session, user: User, view_ids: list[int]) -> list[tuple[DataView, DataTable]]:
    """按可见性 + 表未软删取候选视图（SQL 层过滤，不泄露他人私有视图）."""
    if not view_ids:
        return []
    rows = (
        db.query(DataView, DataTable)
        .join(DataTable, DataTable.id == DataView.table_id)
        .filter(
            DataView.id.in_(view_ids),
            DataTable.trashed_at.is_(None),
            visible_view_filter(user.id),
        )
        .all()
    )
    return [(view, table) for view, table in rows]


def filter_favorite_view_ids(db: Session, user: User, view_ids: list[int]) -> list[int]:
    """过滤出「可见 ∧ 表可读」的收藏 id，保持传入顺序."""
    rows = _visible_view_rows(db, user, view_ids)
    readable = _readable_table_ids(db, user, rows)
    valid = {int(view.id) for view, table in rows if int(table.id) in readable}
    return [item for item in view_ids if item in valid]


def set_favorite_views(db: Session, user: User, raw: Iterable[Any] | None) -> list[int]:
    """全量替换收藏视图；无效 id 静默丢弃，超上限 400."""
    ids = normalize_ids(raw)
    if len(ids) > MAX_FAVORITE_VIEWS:
        raise HTTPException(status_code=400, detail=f"最多收藏 {MAX_FAVORITE_VIEWS} 个视图")
    stored = filter_favorite_view_ids(db, user, ids)
    ensure_preferences(user)
    user.preferences["favorite_views"] = stored
    flag_modified(user, "preferences")
    db.commit()
    return stored


def prune_favorite_views(db: Session, user: User) -> list[int]:
    """读取时剪枝失效收藏（视图删除 / 转私有 / 表软删 / 失去表读权限），并回写."""
    raw = read_ordered_ids(user, "favorite_views")
    stored = filter_favorite_view_ids(db, user, raw)
    if stored != raw:
        user.preferences["favorite_views"] = stored
        flag_modified(user, "preferences")
        db.commit()
    return stored


def _count_rules(value: Any) -> int:
    """视图 filters / sortings 的条数（兼容 list / dict / 空值）."""
    if isinstance(value, list):
        return len(value)
    if isinstance(value, dict):
        return len(value)
    return 0


def load_favorite_view_summaries(db: Session, user: User) -> list[dict[str, Any]]:
    """按收藏顺序返回视图摘要（含表 / 工作区名与筛选排序条数）."""
    ids = prune_favorite_views(db, user)
    if not ids:
        return []
    rows = (
        db.query(DataView, DataTable, Workspace)
        .join(DataTable, DataTable.id == DataView.table_id)
        .join(Workspace, Workspace.id == DataTable.workspace_id)
        .filter(
            DataView.id.in_(ids),
            DataTable.trashed_at.is_(None),
            visible_view_filter(user.id),
        )
        .all()
    )
    readable = _readable_table_ids(db, user, [(view, table) for view, table, _ws in rows])
    by_id: dict[int, dict[str, Any]] = {}
    for view, table, workspace in rows:
        if int(table.id) not in readable:
            continue
        by_id[int(view.id)] = {
            "view_id": int(view.id),
            "name": view.name,
            "view_type": view.view_type,
            "is_default": bool(view.is_default),
            "visibility": view.visibility,
            "filter_count": _count_rules(view.filters),
            "sort_count": _count_rules(view.sortings),
            "table_id": int(table.id),
            "table_name": table.name,
            "workspace_id": int(table.workspace_id),
            "workspace_name": workspace.name,
            "updated_at": view.updated_at,
        }
    return [by_id[item] for item in ids if item in by_id]


# ── dashboard 模板（ADR 0023 P3） ─────────────────────


def _clean_template_fields(raw: Any) -> dict[str, str]:
    """模板字段快照：字段名 -> 字段类型（非法项丢弃，最多 200 项）."""
    if not isinstance(raw, dict):
        return {}
    out: dict[str, str] = {}
    for key, value in raw.items():
        if not isinstance(key, str) or not key or not isinstance(value, str):
            continue
        out[key] = value
        if len(out) >= 200:
            break
    return out


def _strip_template_table_ids(config: dict[str, Any]) -> dict[str, Any]:
    """剥离模板中每个 widget 的 ``query.table_id``（模板是结构，不含来源表）."""
    widgets = config.get("widgets")
    if not isinstance(widgets, list):
        return config
    cleaned: list[Any] = []
    for widget in widgets:
        if isinstance(widget, dict) and isinstance(widget.get("query"), dict):
            item = dict(widget)
            item["query"] = {k: v for k, v in widget["query"].items() if k != "table_id"}
            cleaned.append(item)
        else:
            cleaned.append(widget)
    return {**config, "widgets": cleaned}


def _read_templates(user: User) -> list[dict[str, Any]]:
    """读取并规范化模板列表（丢弃结构损坏条目，不回写）."""
    ensure_preferences(user)
    raw = user.preferences.get(DASHBOARD_TEMPLATES_KEY) or []
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        template_id = item.get("id")
        name = item.get("name")
        config = item.get("config")
        if not isinstance(template_id, str) or not template_id:
            continue
        if not isinstance(name, str) or not name:
            continue
        if not isinstance(config, dict):
            continue
        out.append(
            {
                "id": template_id,
                "name": name[:MAX_DASHBOARD_TEMPLATE_NAME],
                "updated_at": str(item.get("updated_at") or ""),
                "config": config,
                "fields": _clean_template_fields(item.get("fields")),
            }
        )
    return out


def list_dashboard_templates(user: User) -> list[dict[str, Any]]:
    """当前用户的全部 dashboard 模板（新保存的排在前面）."""
    return _read_templates(user)


def save_dashboard_template(
    db: Session,
    user: User,
    *,
    name: str,
    config: dict[str, Any],
    fields: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """另存 / 覆盖同名模板，返回落库后的模板.

    同名模板原地覆盖（保留 id，刷新 ``updated_at``），超出数量上限 400。
    模板只存「结构 + 字段名/类型快照」，后端统一剥离 ``query.table_id``，
    避免模板把来源表硬编码进去；落地时由前端按目标表重新认领字段。
    """
    clean_name = (name or "").strip()
    if not clean_name or len(clean_name) > MAX_DASHBOARD_TEMPLATE_NAME:
        raise HTTPException(
            status_code=400,
            detail=f"模板名称必须是 1..{MAX_DASHBOARD_TEMPLATE_NAME} 个字符",
        )
    if not isinstance(config, dict) or not isinstance(config.get("widgets"), list):
        raise HTTPException(status_code=400, detail="模板配置必须是含 widgets 数组的对象")
    if len(config["widgets"]) > 32:
        raise HTTPException(status_code=400, detail="模板配置最多 32 个组件")
    clean_fields = _clean_template_fields(fields)
    payload = {
        "name": clean_name,
        "config": _strip_template_table_ids(config),
        "fields": clean_fields,
        "updated_at": datetime.now(UTC).isoformat(),
    }
    try:
        encoded = json.dumps(payload, ensure_ascii=False).encode()
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="模板配置无法序列化为 JSON") from exc
    if len(encoded) > MAX_DASHBOARD_TEMPLATE_BYTES:
        raise HTTPException(status_code=400, detail="模板配置体积超出上限")

    templates = _read_templates(user)
    existing = next((item for item in templates if item["name"] == clean_name), None)
    if existing is None and len(templates) >= MAX_DASHBOARD_TEMPLATES:
        raise HTTPException(status_code=400, detail=f"最多保存 {MAX_DASHBOARD_TEMPLATES} 个模板")
    template_id = existing["id"] if existing else uuid.uuid4().hex[:12]
    stored = {"id": template_id, **payload}
    if existing is not None:
        templates = [stored if item["id"] == template_id else item for item in templates]
    else:
        templates = [stored, *templates]
    ensure_preferences(user)
    user.preferences[DASHBOARD_TEMPLATES_KEY] = templates
    flag_modified(user, "preferences")
    db.commit()
    return stored


def delete_dashboard_template(db: Session, user: User, template_id: str) -> bool:
    """删除模板；不存在返回 False（由路由转 404）."""
    templates = _read_templates(user)
    remaining = [item for item in templates if item["id"] != template_id]
    if len(remaining) == len(templates):
        return False
    ensure_preferences(user)
    user.preferences[DASHBOARD_TEMPLATES_KEY] = remaining
    flag_modified(user, "preferences")
    db.commit()
    return True


__all__ = [
    "DASHBOARD_TEMPLATES_KEY",
    "LANDING_ORDER_KEY",
    "LANDING_ORDER_VALUES",
    "MAX_DASHBOARD_TEMPLATES",
    "MAX_DASHBOARD_TEMPLATE_BYTES",
    "MAX_DASHBOARD_TEMPLATE_NAME",
    "MAX_FAVORITE_VIEWS",
    "delete_dashboard_template",
    "ensure_preferences",
    "filter_favorite_view_ids",
    "list_dashboard_templates",
    "load_favorite_view_summaries",
    "normalize_ids",
    "normalize_landing_order",
    "prune_favorite_views",
    "read_landing_order",
    "read_ordered_ids",
    "save_dashboard_template",
    "set_favorite_views",
    "set_landing_order",
    "set_workspace_order",
]
