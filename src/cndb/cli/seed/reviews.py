"""分发与审查种子（ADR 0229 / 需求 0232）—— 收件箱五类待办的可演示数据.

为什么需要它
------------
`cndb seed` 产出了 14 张业务表、文档树、视图、分析模板、同步任务与流水线，但**一条
分发数据都没有**：ADR 0229 的五个 kind（表申请 / 文档申请 / 问题 / 链接审批 / 待复审）
在演示环境全是空的，收件箱页只能看到空态。新功能等于无法演示、无法试用。

三条硬口径
----------
1. **只走服务层**（ADR 0229 I1）：直插 ``ChangeRequest`` 会绕过「不可自审」「无孤儿申请」
   「审批留痕」三条不变量，种出来的数据本身就是违规状态——等于把缺陷演示给用户。
2. **时间一律相对 today**（``due_in_days`` / ``days_ago`` / ``last_reviewed_days_ago``）：
   种子任何一天跑都应演示出「超期待办」与「待复审」，绝对日期会随时间失效。
3. **行定位用业务键**（``row_match``）而不是 ``row_id``：seed 时自增 id 不可预知。

配置：``examples/datasets/<工作区>/review-seeds.json``（与本模块同目录约定，见 ``paths``）。
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

#: 种子文件名（与 views.json / fields.json / datasource.json 同级）
SEED_FILENAME = "review-seeds.json"

#: 允许的额度：避免一份种子把演示环境塞满（超过 20 条就不再是演示而是噪音）
MAX_PER_KIND = 20


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _at(days: int | None) -> dt.datetime | None:
    """相对今天的天数 → 绝对时间（None 透传，表示无期限）。"""
    if days is None:
        return None
    return _now() + dt.timedelta(days=days)


def _jsonable_rows(values: dict[str, Any]) -> dict[str, Any]:
    """把 ``values`` 里的 date / datetime / Decimal 转成字符串.

    修改申请的 ``base_values`` / ``values`` 落在 JSON 列上，``json.dumps`` 不接受
    ``datetime.date``（实测报 ``Object of type date is not JSON serializable``）。
    这里只做"能进 JSON"的最小归一，不改类型语义：日期本来就是 ISO 字符串形态。
    """
    from decimal import Decimal

    out: dict[str, Any] = {}
    for key, value in values.items():
        if isinstance(value, dt.datetime | dt.date):
            out[key] = value.isoformat()
        elif isinstance(value, Decimal):
            out[key] = float(value)
        elif isinstance(value, dict):
            out[key] = _jsonable_rows(value)
        elif isinstance(value, (list, tuple)):
            out[key] = [_jsonable_rows({"_": item})["_"] if isinstance(item, dict) else item for item in value]
        else:
            out[key] = value
    return out


def _find_seed_files(datasets_dir: Path) -> list[tuple[str, Path]]:
    """各工作区的 review-seeds.json（工作区名, 路径），跳过没有该文件的目录。"""
    found: list[tuple[str, Path]] = []
    if not datasets_dir.exists():
        return found
    for child in sorted(datasets_dir.iterdir()):
        if not child.is_dir():
            continue
        candidate = child / SEED_FILENAME
        if candidate.is_file():
            found.append((child.name.removeprefix("工作区-"), candidate))
    return found


def _load(path: Path) -> dict[str, Any] | None:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as exc:
        print(f"[seed-分发] 跳过: {path} JSON 解析失败（{exc}）")
        return None


def _row_by_match(db: Any, table: Any, match: dict[str, Any]) -> int | None:
    """按业务键定位行 id（``row_match``）.

    用 ``records.get_row`` 同源的行读取路径（含软删过滤与字段映射），避免这里另写一套
    "怎么从动态表里读一行"的逻辑。
    """
    from cndb.plugins.tables.services.core import records as rec

    engine = db.get_bind()
    rows, _total = rec.list_rows(engine, table, limit=None, db=db)
    for row in rows:
        if all(str(row.get(key)) == str(value) for key, value in match.items()):
            raw = row.get("id")
            return int(raw) if raw is not None else None
    return None


def _resolve_items(db: Any, table: Any, items: list[dict[str, Any]], label: str) -> list[dict[str, Any]]:
    """把种子里的 ``row_match`` 翻译成服务层要的 ``row_id``.

    定位失败即跳过整条申请并告警：宁可少一条演示数据，也不要在种子里写一条
    指向不存在行的申请（那会让合并路径报 409，看起来像功能坏了）。
    """
    resolved: list[dict[str, Any]] = []
    for item in items:
        op = item.get("op")
        if op == "create":
            resolved.append({"op": "create", "values": _jsonable_rows(dict(item.get("values") or {}))})
            continue
        row_id = _row_by_match(db, table, item.get("row_match") or {})
        if row_id is None:
            print(f"[seed-分发] 跳过 {label}: 找不到行 {item.get('row_match')}")
            return []
        entry: dict[str, Any] = {
            "op": op,
            "row_id": row_id,
            "values": _jsonable_rows(dict(item.get("values") or {})),
        }
        resolved.append(entry)
    return resolved


def _apply_document_maintainers(
    db: Any, workspace_id: int, specs: list[dict[str, Any]], documents: dict[str, Any]
) -> int:
    """文档维护责任人 + 复审节律 + 上次复审时间（ADR 0229 P2）."""
    from sqlalchemy import select

    from cndb.plugins.documents.models import Document

    applied = 0
    for spec in specs[:MAX_PER_KIND]:
        title = spec.get("document")
        doc = (
            db.execute(select(Document).where(Document.workspace_id == workspace_id, Document.title == title))
            .scalars()
            .first()
        )
        if doc is None:
            print(f"[seed-分发] 跳过维护人: 找不到文档「{title}」")
            continue
        maintainer = spec.get("maintainer")
        if maintainer and maintainer in documents:
            doc.maintainer_id = documents[maintainer].id
        if "review_cycle_days" in spec:
            doc.review_cycle_days = spec["review_cycle_days"]
        if "last_reviewed_days_ago" in spec:
            # 唯一允许直接赋值的字段：它只是时间戳，没有对应的服务入口，
            # 也不参与任何读写 / 可见性判定（ADR 0229 I5）。
            doc.last_reviewed_at = _at(-int(spec["last_reviewed_days_ago"]))
        applied += 1
    return applied


def _seed_issues(
    db: Any, workspace: Any, users: dict[str, Any], tables: dict[str, Any], specs: list[dict[str, Any]]
) -> int:
    """问题清单（可读表上的 open，所有成员都能看）."""
    _ = workspace  # 表本身带 workspace_id，这里保留参数以便与其它 _seed_* 同形
    from cndb.plugins.issues.services import create_issue

    created = 0
    for spec in specs[:MAX_PER_KIND]:
        table = tables.get(spec.get("table", ""))
        author = users.get(spec.get("created_by", ""))
        if table is None or author is None:
            print(f"[seed-分发] 跳过问题「{spec.get('title')}」: 表或作者不存在")
            continue
        try:
            issue = create_issue(
                db,
                table,
                author,
                title=spec.get("title", "未命名问题"),
                description=spec.get("description", ""),
                category=spec.get("category", "other"),
            )
        except Exception as exc:  # 类别非法等：跳过该条，不影响其余
            print(f"[seed-分发] 跳过问题「{spec.get('title')}」: {exc}")
            db.rollback()
            continue
        created_at = _at(-int(spec.get("days_ago", 0))) if "days_ago" in spec else None
        if created_at is not None:
            # 等待时长是收件箱的核心读数；靠"造数据 → 等 N 天"不现实，只能回拨时间戳
            issue.created_at = created_at
        # 允许种子直接指定状态（演示「已关闭问题不计入待办」）
        if spec.get("state") == "closed":
            from cndb.plugins.issues.services import close_issue

            close_issue(db, issue, author)
        created += 1
    return created


def _seed_table_change_requests(
    db: Any,
    workspace: Any,
    users: dict[str, Any],
    tables: dict[str, Any],
    specs: list[dict[str, Any]],
) -> dict[str, int]:
    """表修改申请：走 ``create_request`` / ``assign_request`` / ``merge`` / ``close``."""
    _ = workspace  # 同上：表自带 workspace_id
    from cndb.plugins.change_requests.services import (
        assign_request,
        close_request,
        create_request,
        get_request_or_404,
        merge_request,
        require_reviewer_role,
    )

    stats = {"open": 0, "merged": 0, "closed": 0, "skipped": 0}
    for spec in specs[:MAX_PER_KIND]:
        label = f"表申请「{spec.get('title')}」"
        table = tables.get(spec.get("table", ""))
        submitter = users.get(spec.get("submitted_by", ""))
        if table is None or submitter is None:
            print(f"[seed-分发] 跳过 {label}: 表或提交人不存在")
            stats["skipped"] += 1
            continue

        items = _resolve_items(db, table, spec.get("items") or [], label)
        if not items:
            stats["skipped"] += 1
            continue

        state = spec.get("state", "open")
        reviewer_name = spec.get("reviewed_by")
        submitter_name = spec.get("submitted_by")

        # 自检（比 Traceback 更直白的告警）：
        # - merged 必须有「非提交人」的审批人（I1 不可自审）；
        # - closed 可以就是提交人自己（撤回语义，close 不受 I1 限制）。
        if state == "merged" and reviewer_name in (None, submitter_name):
            print(f"[seed-分发] 跳过 {label}: 终态种子的 reviewed_by 必须存在且 ≠ submitted_by（I1）")
            stats["skipped"] += 1
            continue

        try:
            cr = create_request(
                db,
                table,
                submitter,
                title=spec.get("title"),
                description=spec.get("description", ""),
                items=items,
                priority=spec.get("priority", "normal"),
                due_at=_at(spec.get("due_in_days")),
            )
        except Exception as exc:
            print(f"[seed-分发] 跳过 {label}: 创建失败（{exc}）")
            db.rollback()
            stats["skipped"] += 1
            continue

        created_at = _at(-int(spec["days_ago"])) if "days_ago" in spec else None
        if created_at is not None:
            cr.created_at = created_at

        assignee_name = spec.get("assign_to")
        assignee = users.get(assignee_name) if assignee_name else None
        if assignee is not None:
            try:
                assign_request(db, cr, table, _first_reviewer(db, table, users), assignee_id=assignee.id)
            except Exception as exc:  # 指派目标不在候选 / 状态不对
                print(f"[seed-分发] {label}: 指派跳过（{exc}）")
                db.rollback()

        if state == "merged":
            reviewer = users.get(reviewer_name or "")
            if reviewer is None:
                print(f"[seed-分发] 跳过 {label} 的合并: 审批人不存在")
                db.rollback()
                stats["skipped"] += 1
                continue
            try:
                # 逐项 apply：种子的语义是「这条申请已按原意落库」
                detail = get_request_or_404(db, table, cr.id)
                decisions = {item.id: "apply" for item in detail.items}
                merge_request(db, cr, table, reviewer, decisions, spec.get("description", ""))
                stats["merged"] += 1
            except Exception as exc:
                print(f"[seed-分发] 跳过 {label} 的合并: {exc}")
                db.rollback()
                stats["skipped"] += 1
        elif state == "closed":
            closer = users.get(reviewer_name or "")
            if closer is None:
                db.rollback()
                stats["skipped"] += 1
                continue
            try:
                close_request(db, cr, closer, require_reviewer_role(db, table, closer))
                stats["closed"] += 1
            except Exception as exc:
                print(f"[seed-分发] 跳过 {label} 的关闭: {exc}")
                db.rollback()
                stats["skipped"] += 1
        else:
            stats["open"] += 1
    return stats


def _first_reviewer(db: Any, table: Any, users: dict[str, Any]) -> Any:
    """指派动作的发起人：优先工作区 owner（种子里的 admin），否则首个 editor。"""
    from cndb.plugins.change_requests.services import assignable_users

    candidates = assignable_users(db, table)
    if candidates:
        return candidates[0]
    return next(iter(users.values()))


def _seed_document_change_requests(
    db: Any,
    workspace: Any,
    users: dict[str, Any],
    tables: dict[str, Any],
    specs: list[dict[str, Any]],
) -> dict[str, int]:
    """文档修改申请：走 ``documents.services.change_requests`` 的服务入口."""
    _ = tables  # 文档申请按文档定位，不需要表映射；保留参数与其它 _seed_* 同形
    from sqlalchemy import select

    from cndb.plugins.documents.models import Document
    from cndb.plugins.documents.services import change_requests as dcr_service

    stats = {"open": 0, "merged": 0, "skipped": 0}
    for spec in specs[:MAX_PER_KIND]:
        label = f"文档申请「{spec.get('title')}」"
        doc = (
            db.execute(
                select(Document).where(
                    Document.workspace_id == workspace.id, Document.title == spec.get("document", "")
                )
            )
            .scalars()
            .first()
        )
        submitter = users.get(spec.get("submitted_by", ""))
        if doc is None or submitter is None:
            print(f"[seed-分发] 跳过 {label}: 文档或提交人不存在")
            stats["skipped"] += 1
            continue
        content = f"{doc.summary or ''}\n{spec.get('append', '')}".strip() or "（种子正文）"
        try:
            cr = dcr_service.create_request(
                db,
                workspace.id,
                doc.id,
                submitter,
                content=content,
                title=spec.get("title", ""),
                change_summary=spec.get("change_summary", ""),
            )
        except Exception as exc:
            print(f"[seed-分发] 跳过 {label}: 创建失败（{exc}）")
            db.rollback()
            stats["skipped"] += 1
            continue

        if spec.get("state") == "merged":
            reviewer = users.get(spec.get("reviewed_by", ""))
            if reviewer is None or reviewer.id == submitter.id:
                print(f"[seed-分发] 跳过 {label} 的合并: 审批人缺失或与提交人相同（I1）")
                db.rollback()
                stats["skipped"] += 1
                continue
            try:
                dcr_service.merge_request(
                    db, workspace.id, cr.id, reviewer, review_comment=spec.get("change_summary", "")
                )
                stats["merged"] += 1
            except Exception as exc:
                print(f"[seed-分发] 跳过 {label} 的合并: {exc}")
                db.rollback()
                stats["skipped"] += 1
        else:
            assignee_name = spec.get("assign_to")
            assignee = users.get(assignee_name) if assignee_name else None
            if assignee is not None:
                try:
                    actor = users.get("admin") or next(iter(users.values()))
                    dcr_service.assign_request(db, workspace.id, cr.id, actor, assignee_id=assignee.id)
                except Exception as exc:
                    print(f"[seed-分发] {label}: 指派跳过（{exc}）")
                    db.rollback()
            stats["open"] += 1
    return stats


def _seed_link_requests(
    db: Any,
    ws_map: dict[str, Any],
    users: dict[str, Any],
    tables_map: dict[str, dict[str, Any]],
    specs: list[dict[str, Any]],
) -> int:
    """链接审批：走服务层 ``create_link_request``（唯一实现，路由同源）."""
    from cndb.plugins.workspaces.services.links import create_link_request

    created = 0
    for spec in specs[:MAX_PER_KIND]:
        consumer = ws_map.get(spec.get("consumer_workspace", ""))
        source = ws_map.get(spec.get("source_workspace", ""))
        requester = users.get(spec.get("requested_by", ""))
        target = (tables_map.get(spec.get("source_workspace", "")) or {}).get(spec.get("target_table", ""))
        if consumer is None or source is None or requester is None or target is None:
            print(f"[seed-分发] 跳过链接申请「{spec.get('alias')}」: 工作区 / 用户 / 目标表缺失")
            continue
        try:
            create_link_request(
                db,
                consumer_workspace=consumer,
                source_workspace=source,
                user=requester,
                target_table_id=target.id,
                alias=spec.get("alias"),
                audience=spec.get("audience") or "members",
                ttl_days=spec.get("ttl_days"),
                note=spec.get("note", ""),
            )
            db.commit()
            created += 1
        except Exception as exc:
            print(f"[seed-分发] 跳过链接申请「{spec.get('alias')}」: {exc}")
            db.rollback()
    return created


def _add_members(db: Any, workspace: Any, users: dict[str, Any], specs: list[dict[str, Any]]) -> int:
    """把种子声明的成员加进工作区（必须在申请之前：审批资格依赖成员行）."""
    from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

    added = 0
    for spec in specs[:MAX_PER_KIND]:
        user = users.get(spec.get("username", ""))
        if user is None:
            continue
        exists = (
            db.query(WorkspaceMember.id)
            .filter(WorkspaceMember.workspace_id == workspace.id, WorkspaceMember.user_id == user.id)
            .first()
        )
        if exists is not None:
            continue
        db.add(
            WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=WorkspaceRole(spec.get("role", "viewer")))
        )
        added += 1
    db.commit()
    return added


def _seed_reviews(
    db: Any,
    owner: Any,
    ws_map: dict[str, Any],
    tables_map: dict[str, dict[str, Any]],
    datasets_dir: Path | None,
) -> dict[str, int]:
    """按各工作区的 ``review-seeds.json`` 注入分发与审查种子.

    Returns:
        各类计数（issues / open / merged / closed / doc_open / doc_merged / links / maintainers）。
    """
    totals = {
        "issues": 0,
        "open": 0,
        "merged": 0,
        "closed": 0,
        "doc_open": 0,
        "doc_merged": 0,
        "links": 0,
        "maintainers": 0,
    }
    if datasets_dir is None:
        print("[seed-分发] examples/datasets 目录不存在，跳过分发种子")
        return totals

    seed_files = _find_seed_files(datasets_dir)
    if not seed_files:
        print(f"[seed-分发] 未发现任何 {SEED_FILENAME}，跳过分发种子")
        return totals

    from cndb.plugins.accounts.models import User
    from cndb.plugins.workspaces.services.home_summary import invalidate_home_summary

    for ws_name, path in seed_files:
        config = _load(path)
        if config is None:
            continue
        workspace = ws_map.get(ws_name)
        if workspace is None:
            print(f"[seed-分发] 工作区「{ws_name}」不存在，跳过 {path.name}")
            continue

        users = {user.username: user for user in db.query(User).all()}
        tables = tables_map.get(ws_name) or {}
        label = f"{ws_name}/{path.name}"

        # 顺序有依赖：成员 → 维护人/复审 → 问题 → 表申请 → 文档申请 → 链接审批
        _add_members(db, workspace, users, config.get("members") or [])
        # 成员变化会影响审批资格缓存
        invalidate_home_summary()

        totals["maintainers"] += _apply_document_maintainers(
            db, workspace.id, config.get("document_maintainers") or [], users
        )
        totals["issues"] += _seed_issues(db, workspace, users, tables, config.get("issues") or [])

        table_stats = _seed_table_change_requests(db, workspace, users, tables, config.get("change_requests") or [])
        totals["open"] += table_stats["open"]
        totals["merged"] += table_stats["merged"]
        totals["closed"] += table_stats["closed"]

        doc_stats = _seed_document_change_requests(
            db, workspace, users, tables, config.get("document_change_requests") or []
        )
        totals["doc_open"] += doc_stats["open"]
        totals["doc_merged"] += doc_stats["merged"]

        totals["links"] += _seed_link_requests(db, ws_map, users, tables_map, config.get("link_requests") or [])
        db.commit()
        print(
            f"[seed-分发] {label}: 问题 {totals['issues']} · 申请 open {table_stats['open']}"
            f" / merged {table_stats['merged']} / closed {table_stats['closed']}"
            f" · 文档申请 {doc_stats['open']}+{doc_stats['merged']} · 链接 {totals['links']}"
        )
        _ = owner  # 保留签名一致（分发数据一律按种子声明的提交人，不借用 owner）
    invalidate_home_summary()
    return totals


__all__ = ["SEED_FILENAME", "_seed_reviews"]
