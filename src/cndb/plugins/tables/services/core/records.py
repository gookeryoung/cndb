"""行 CRUD 引擎 —— 基于动态 sa.Table 的数据读写.

核心职责：
- create_row / get_row / update_row / delete_row（单行）
- list_rows（列表查询，支持筛选/排序/分页）
- bulk_create / bulk_update / bulk_delete（批量）
- trash_row / restore_row（软删除/恢复）

所有写入值都经过 field_types 的 validate_value 规范化后才入库；
link 字段值（目标行 id 列表）不占物理列，经 _split_links 拆出后由 links 模块写入关联表，
读取时由 links.attach_links 附加摘要列表 [{"id", "value"}].
"""

from __future__ import annotations

import logging
import re
from collections import defaultdict
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import Table, and_, bindparam, func, or_, select, tuple_

from cndb.core.config import settings
from cndb.core.errors import ConflictError
from cndb.plugins.tables.field_types import default_registry
from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core.audit import (
    ACTION_CREATE,
    ACTION_DELETE,
    ACTION_PURGE,
    ACTION_RESTORE,
    ACTION_TRASH,
    ACTION_UPDATE,
    log_action,
)
from cndb.plugins.tables.services.core.ddl import ensure_row_version_column, get_reflected_table
from cndb.plugins.tables.services.core.links import (
    attach_links,
    clear_row_links,
    ensure_link_targets_exist,
    is_link_field,
    load_links,
    set_links,
    set_links_bulk,
    validate_link_write,
)
from cndb.plugins.tables.services.core.lookup_columns import LOOKUP_PREFIX
from cndb.plugins.tables.services.core.lookup_sync import (
    lookup_pushdown_available,
    resync_lookup_consumers,
    resync_lookup_consumers_for_deleted_rows,
    sync_lookup_columns,
)

logger = logging.getLogger(__name__)

#: lookup 字段无物理列，过滤 / 排序只能在 attach 之后内存求值（ADR 0046 D3）；
#: 全量回退的扫描行数默认上限：超过即明确拒绝，避免大表把整表 dict + attach 结果驻留内存。
#: 生效值取配置 ``TABLES_LOOKUP_SCAN_LIMIT``，非正整数回退本常量。
#: 彻底解法是写入时冗余 lookup 显示值（`_lk_*` 物理列）后下推 SQL，见 ADR 0131。
POST_FILTER_SCAN_LIMIT = 20_000

# ── 行版本 / ETag（ADR 0140）────────────────────────────

#: 行载荷里暴露的 ETag 形状：``v1-<row_id>-<rev>``（不透明串，客户端原样回传 If-Match）
_ETAG_RE = re.compile(r"^v1-(\d+)-(\d+)$")


def row_etag(row_id: int, rev: int) -> str:
    """行 ETag（读路径与写校验共用的唯一构造入口，ADR 0140）."""
    return f"v1-{int(row_id)}-{int(rev)}"


def parse_if_match(value: str | None) -> tuple[int, int] | None:
    """解析 ``If-Match`` 头为 ``(row_id, rev)``；未提供返回 None，格式非法抛 ValueError.

    ``*`` 表示“只要求行存在”，返回 ``(-1, -1)`` 哨兵交由调用方处理。
    """
    if value is None:
        return None
    text_value = value.strip().strip('"')
    if text_value in {"", "*"}:
        return (-1, -1) if text_value == "*" else None
    match = _ETAG_RE.match(text_value)
    if match is None:
        raise ValueError(f"If-Match 格式非法（应形如 v1-<行 id>-<版本号>）: {value}")
    return int(match.group(1)), int(match.group(2))


def post_filter_scan_limit() -> int:
    """当前生效的 lookup 回退扫描上限（配置非法时回退 :data:`POST_FILTER_SCAN_LIMIT`）."""
    value = getattr(settings, "TABLES_LOOKUP_SCAN_LIMIT", POST_FILTER_SCAN_LIMIT)
    try:
        limit = int(value)
    except (TypeError, ValueError):
        return POST_FILTER_SCAN_LIMIT
    return limit if limit > 0 else POST_FILTER_SCAN_LIMIT


# ── 值规范化 ──────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class _FieldSpec:
    """单字段的归一化规格（批级预编译，避免逐行解析配置 / 建 map）."""

    name: str
    field: DataField
    field_type: Any
    is_link: bool
    has_physical: bool
    db_column: str


@dataclass(slots=True)
class _NormalizePlan:
    """一次批量写入的归一化计划：字段表 + 自动填充 / 默认值规格（ADR 0037 / 原 0040 D5）.

    同一批内所有行共用，逐行只做取值与 ``validate_value``，不再重建字段 map、
    逐行解析 ``DateFieldConfig``；语义与旧的逐行实现保持一致。
    """

    field_map: dict[str, _FieldSpec]
    # (db_column, field_type, config, mode)：mode ∈ {on_update, on_create}，逐行取 now
    auto_fill: list[tuple[str, Any, dict[str, Any], str]]
    # (field_name, db_column, field_type, config, default_value)：仅创建路径
    defaults: list[tuple[str, str, Any, dict[str, Any], Any]]


def _build_normalize_plan(table: DataTable, *, for_update: bool) -> _NormalizePlan:
    """构建批级归一化计划（字段存在性 / 类型 / link / 自动填充一次解析）."""
    from cndb.plugins.tables.field_types import DateFieldConfig

    field_map: dict[str, _FieldSpec] = {}
    auto_fill: list[tuple[str, Any, dict[str, Any], str]] = []
    defaults: list[tuple[str, str, Any, dict[str, Any], Any]] = []

    for f in table.fields:
        if f.trashed:
            continue
        ft = default_registry.get(f.field_type)
        link = is_link_field(f)
        has_physical = ft is not None and ft.has_physical_column and not link
        field_map[f.name] = _FieldSpec(
            name=f.name,
            field=f,
            field_type=ft,
            is_link=link,
            has_physical=has_physical,
            db_column=f.db_column_name,
        )
        if not has_physical:
            continue

        if f.field_type in ("date", "datetime"):
            try:
                cfg = DateFieldConfig(**(f.config or {}))
            except Exception:
                logger.debug("日期字段配置解析失败，跳过自动填充", exc_info=True)
            else:
                if cfg.auto_fill in ("on_update", "on_create") and cfg.should_auto_fill(for_update=for_update):
                    auto_fill.append((f.db_column_name, ft, f.config or {}, cfg.auto_fill))

        if not for_update:
            dv = f.default_value
            if dv is not None and dv != "":
                defaults.append((f.name, f.db_column_name, ft, f.config or {}, dv))

    return _NormalizePlan(field_map=field_map, auto_fill=auto_fill, defaults=defaults)


def _normalize_row_with_plan(
    plan: _NormalizePlan,
    values: dict[str, Any],
    validated: dict[str, Any] | None = None,
    *,
    for_update: bool = False,
    exact: bool = False,
) -> tuple[dict[str, Any], list[tuple[DataField, list[int]]]]:
    """按预编译计划归一一行（``validated`` 为已校验的 db_column → 值，可选复用）."""
    result: dict[str, Any] = {}
    link_values: list[tuple[DataField, list[int]]] = []

    for field_name, raw in values.items():
        spec = plan.field_map.get(field_name)
        if spec is None:
            logger.debug("未知字段 %s，跳过", field_name)
            continue
        ft = spec.field_type
        if ft is None:
            raise ValueError(f"未知字段类型: {spec.field.field_type}")
        if spec.is_link:
            ids = ft.validate_value(raw, spec.field.config) if raw is not None else []
            link_values.append((spec.field, ids))
            continue
        if not spec.has_physical:
            # lookup 等只读虚拟字段无物理列：整行表单可能原样回传其值，
            # 写入时必须忽略（值由读取阶段实时解析），否则 INSERT/UPDATE
            # 编译会因反射表缺少该列报 CompileError（路由层表现为 500）
            logger.debug("只读虚拟字段 %s（%s）无物理列，忽略写入值", field_name, spec.field.field_type)
            continue
        if raw is None:
            if exact:
                # 复制行（exact）：源行的空值就是空值，显式写 NULL，
                # 不能走「未提供 → 默认值 / 自动填充」的分支
                result[spec.db_column] = None
                continue
            if not for_update:
                # 创建路径：None 表示未提供该字段值，依赖 default_value 填充；
                # 必填字段在此 raise，交由上层报错
                if spec.field.required:  # pragma: no cover - 必填校验分支
                    raise ValueError(f"必填字段 {field_name} 不能为空")
                continue
            # 更新路径：None 是前端显式清空意图，写入数据库 NULL
            result[spec.db_column] = None
            continue
        if validated is not None and spec.db_column in validated:
            # 校验阶段已归一过同一份原始值，直接复用（ADR 0037 / 原 0040 D5）
            result[spec.db_column] = validated[spec.db_column]
            continue
        try:
            result[spec.db_column] = ft.validate_value(raw, spec.field.config)
        except Exception as exc:
            raise ValueError(f"字段 {field_name}({spec.field.field_type}) 值校验失败: {exc}") from exc

    if exact:
        # 复制行：整行按源值写入，跳过 date auto_fill 与字段默认值
        return result, link_values

    # ── date/datetime auto_fill 自动填充 ──
    # on_update：更新路径每次覆盖为当前时间；创建路径仅在未提供时补缺省
    # （复制行等显式传原值的场景不得被覆盖）。on_create：仅未提供时补。
    for db_col, ft, config, mode in plan.auto_fill:
        auto_val = ft.default_value(config)
        if auto_val is None:
            continue
        if (mode == "on_update" and for_update) or db_col not in result:
            result[db_col] = auto_val

    # ── DataField.default_value 默认值填充（仅创建、用户未传该字段时）──
    if not for_update:
        for name, db_col, ft, config, dv in plan.defaults:
            if name in values:
                # 用户显式传过（含 None 清空意图）则不覆盖
                continue
            try:
                result[db_col] = ft.validate_value(dv, config)
            except Exception as exc:
                # 默认值配置非法时不阻塞建行，跳过并留调试日志
                logger.debug("字段 %s 默认值 %r 校验失败，跳过: %s", name, dv, exc)

    return result, link_values


def _normalize_values(
    table: DataTable,
    values: dict[str, Any],
    *,
    for_update: bool = False,
    exact: bool = False,
) -> tuple[dict[str, Any], list[tuple[DataField, list[int]]]]:
    """把前端传入的 {field_name: raw_value} 转为 {db_column_name: normalized_value}.

    - 根据 DataField.field_type 调用 validate_value 做类型强转和校验
    - link 字段不产生物理列值，拆分为 (DataField, 目标 id 列表) 由调用方写入关联表；
      值为 None 表示显式清空，归一为空列表
    - 创建路径跳过 None（required 字段报错），更新路径 null 视为显式清空意图写入数据库
    - 字段不存在于 table.fields 时忽略（安全起见不报错）
    - date/datetime 字段的 auto_fill 自动填充（on_create 创建时补、on_update 每次都覆盖）
    - DataField.default_value 默认值填充（仅创建路径、用户未传该字段时；校验失败跳过）

    返回 (物理列值, 关联值列表)。批量场景请复用 :func:`_build_normalize_plan`，
    避免逐行重建字段表与日期配置（ADR 0037 / 原 0040 D5）。
    """
    plan = _build_normalize_plan(table, for_update=for_update)
    return _normalize_row_with_plan(plan, values, for_update=for_update, exact=exact)


def _ensure_required_fields_provided(table: DataTable, normalized: dict[str, Any]) -> None:
    """创建路径校验：required 物理列字段必须在 normalized 中有值.

    须在自动编号 / 自动填充之后调用 —— 这些值由后端生成，不能作为「用户漏填」处理.
    """
    for f in table.fields:
        if f.trashed or not f.required or is_link_field(f):
            continue
        ftype = default_registry.get(f.field_type)
        if ftype is None or not ftype.has_physical_column:
            # lookup 等无物理列的只读字段不参与必填校验
            continue
        if f.db_column_name not in normalized:
            raise ValueError(f"必填字段 {f.name} 不能为空")


# ── 单表 sa.Table 获取（带缓存） ─────────────────────


def _ensure_required_links_provided(table: DataTable, link_values: list[tuple[DataField, list[int]]]) -> None:
    """创建路径校验：required link 字段必须显式提供非空关联值.

    未提供该字段与显式传 None/空列表均视为缺失，违反时抛 ValueError.
    """
    provided = {f.id for f, ids in link_values if ids}
    for f in table.fields:
        if not f.trashed and is_link_field(f) and f.required and f.id not in provided:
            raise ValueError(f"必填字段 {f.name} 不能为空")


def _apply_auto_increment_defaults(
    engine: Any,
    table: DataTable,
    values: dict[str, Any],
    normalized: dict[str, Any],
    assigned: dict[int, list[str]] | None = None,
) -> None:
    """把单行文本自动编号默认值写入 normalized（仅创建路径调用）.

    规则：
    - 字段 trashed / link / 用户显式传过（含 None 清空意图）→ 跳过
    - 字段类型不支持自动编号（next_increment_value 返回 None）→ 跳过
    - 自动编号优先于静态 default_value（两者同时配置时编号覆盖静态默认值）
    - assigned 记录本批次已分配编号（批量创建逐行传递，保证连续递增不重复）
    """
    for f in table.fields:
        if f.trashed or is_link_field(f) or f.name in values:
            continue
        ft = default_registry.get(f.field_type)
        if ft is None or not ft.has_physical_column:
            continue
        next_val = ft.next_increment_value(engine, table, f, extra_seen=assigned.get(f.id, []) if assigned else ())
        if next_val is None:
            continue
        try:
            normalized[f.db_column_name] = ft.validate_value(next_val, f.config or {})
        except Exception as exc:
            # 自动编号生成异常不阻塞建行，留调试日志
            logger.debug("字段 %s 自动编号 %r 校验失败，跳过: %s", f.name, next_val, exc)
            continue
        if assigned is not None:
            assigned.setdefault(f.id, []).append(next_val)


def preview_auto_increment_values(engine: Any, table: DataTable) -> dict[str, str]:
    """预览所有自动编号字段的下一个值（只读，不写库）.

    与建行时 ``_apply_auto_increment_defaults`` 共用 ``next_increment_value``，
    保证新增行展示的编号与保存后生成的编号口径一致；未启用 auto_increment
    或没有物理列的字段不出现在结果中。
    """
    values: dict[str, str] = {}
    for f in table.fields:
        if f.trashed:
            continue
        ft = default_registry.get(f.field_type)
        if ft is None or not ft.has_physical_column:
            continue
        next_val = ft.next_increment_value(engine, table, f)
        if next_val is not None:
            values[f.name] = next_val
    return values


def _get_sa_table(engine: Any, table: DataTable) -> Table:
    """获取已存在的物理表 sa.Table 对象（带反射缓存）.

    优先命中 ddl 模块的 engine 级反射缓存；不存在则抛异常（create_table 应先被调用），
    物理 DDL 变更由 ddl 模块负责失效缓存.
    """
    return get_reflected_table(
        engine,
        table.db_table_name,
        missing_message=f"物理表 {table.db_table_name} 不存在，请先调用 create_table()",
    )


@contextmanager
def _write_conn(engine: Any, db: Any = None):
    """写操作的连接与事务边界（ADR 0226 D1）.

    **为什么需要它**：历史实现一律 ``with engine.begin() as conn``，即使调用方已经
    持有 ``Session``（``db`` 非空）。那样每个写请求会同时占用**两个**连接池位
    （session 一个 + engine.begin 一个），池 15 位 ÷ 2 = 并发 7 就饱和，第 8 个
    在池上排队 ``pool_timeout``（15s）后抛 ``QueuePool limit ... reached``。

    更严重的是**事务语义**：``engine.begin()`` 是独立事务，session 里已写入的主行
    不在它里面 —— 所以注释承诺的「link 写入失败时主行同步回滚」从未真正成立
    （实测：抛错后主行仍在库，留下孤立行）。

    现在：
    - ``db`` 非空（请求路径）→ 复用 ``db.connection()``，零额外池位，事务由 session
      统一控制；提交点归调用方（路由层 ``db.commit()``）。
    - ``db`` 为空（CLI / 后台任务）→ 保持原有 ``engine.begin()`` 行为（这些场景没有
      请求级 session，占一个连接天经地义）。
    """
    if db is not None:
        conn = db.connection()
        try:
            yield conn
        except Exception:
            # 与 engine.begin() 一致：任一步失败整段回滚（含 session 里此前写入的主行），
            # 这正是注释承诺的「link 写入失败时主行同步回滚」。
            db.rollback()
            raise
        else:
            # 提交点放在这里而非路由层：`records.py` / `bulk_crud.py` 的写端点历来没有
            # `db.commit()`（原实现依赖 engine.begin() 的隐式提交），逐个补 commit 极易遗漏；
            # 集中在此保证「写函数返回即已落库」，对调用方透明。
            db.commit()
        return
    with engine.begin() as conn:
        yield conn


#: 复制行时跳过的系统列（自增主键 / 时间戳 / 审计人 / 软删标记）
_COPY_SYSTEM_COLUMNS = frozenset({"id", "created_at", "updated_at", "created_by", "updated_by", "_trashed"})


def copy_row_values(
    engine: Any,
    table: DataTable,
    row_id: int,
    db: Any = None,
    *,
    user: Any = None,
) -> dict[str, Any] | None:
    """读取一行用于「复制行」的字段值（含关联 id），返回 {字段名: 源值} 或 None.

    - 读范围与 ``get_row`` 同源（行级权限 / 软删过滤），范围外返回 None（上层 404）；
    - 复制所有物理列原值（含字段隐藏的列，但响应不回显，不会借此泄露）；
    - 关联字段折算为目标行 id 列表；
    - 系统列（id / 时间戳 / 审计人 / 软删标记）不参与复制。
    """
    sa_table = _get_sa_table(engine, table)
    scope = _build_row_read_scope_where(table, sa_table, db, user)
    where = [sa_table.c.id == row_id, sa_table.c._trashed.is_(False)]
    if scope is not None:
        where.append(scope)
    with engine.connect() as conn:
        raw = conn.execute(sa_table.select().where(and_(*where))).first()
    if raw is None:
        return None

    mapping = raw._mapping
    values: dict[str, Any] = {}
    for field in table.fields:
        if field.trashed:
            continue
        if is_link_field(field):
            links = load_links(engine, field, [row_id]).get(int(row_id), [])
            values[field.name] = links
            continue
        ft = default_registry.get(field.field_type)
        if ft is None or not ft.has_physical_column:
            continue
        if field.db_column_name in _COPY_SYSTEM_COLUMNS:
            continue
        if field.db_column_name in mapping:
            values[field.name] = mapping[field.db_column_name]
    return values


# ── CREATE ───────────────────────────────────────────


def create_row(
    engine: Any,
    table: DataTable,
    values: dict[str, Any],
    db: Any = None,
    *,
    user: Any = None,
) -> dict[str, Any] | None:
    """创建一行，返回完整行数据（含自增 id 和默认值字段）；link 字段同步写关联表.

    ``user`` 为操作人（需求 0126）：写入 ``tables_auditlog.actor_id`` 供贡献统计归属；
    批量导入 / 数据同步等无用户上下文时保持 ``None``。
    """
    # 行版本列懒补（ADR 0140）：旧库首次写入即补齐，行载荷随之带 `_etag`
    ensure_row_version_column(engine, table)
    sa_table = _get_sa_table(engine, table)
    normalized, link_values = _normalize_values(table, values)
    _apply_auto_increment_defaults(engine, table, values, normalized)
    _ensure_required_fields_provided(table, normalized)
    # 字段级领域规则（需求 0146）：模式 + 条件必填，直编与导入同一口径
    from cndb.plugins.tables.services.core.field_rules import validate_row_constraints

    validate_row_constraints(table, _row_values_by_name(table, normalized))

    # 主行提交前预校验 link 目标存在，避免主行已入库但 link 写入失败返回 500
    if db is not None:
        for field, ids in link_values:
            if ids:
                ensure_link_targets_exist(engine, field, ids, db)

    # link 必填/唯一约束校验（新行 id 尚未分配，无需排除；未提供的 required link 一并拦截）
    _ensure_required_links_provided(table, link_values)
    validate_link_write(engine, link_values)

    # 主行 + link 字段在同一个事务内写入，link 写入失败时主行同步回滚，避免孤立行
    with _write_conn(engine, db) as conn:
        if normalized:
            result = conn.execute(sa_table.insert().values(**normalized))
        else:
            # 行仅有 link 值（无物理列值）：显式写软删标记保证 INSERT 合法
            result = conn.execute(sa_table.insert().values(_trashed=False))
        row_id = result.lastrowid

        for field, target_ids in link_values:
            set_links(engine, field, row_id, target_ids, db=db, conn=conn)

        # ADR 0131：同事务维护 lookup 冗余列，读取 / 过滤不依赖整表 attach
        if db is not None:
            sync_lookup_columns(engine, table, [row_id], db=db, conn=conn)

    row = get_row(engine, table, row_id, db=db)
    if row is not None and db is not None:
        # 行历史（ADR 0144）：建行落 v1（diff 为全字段 new，便于"撤销"到空）
        from cndb.plugins.tables.services.core.row_history import OP_CREATE, record_revision

        record_revision(db, table, row_id, OP_CREATE, after=row, user=user)
    if row is not None:
        try:
            log_action(
                db,
                table,
                ACTION_CREATE,
                target_id=row_id,
                actor_id=getattr(user, "id", None),
                detail=row,
            )
        except Exception as exc:
            logger.debug("audit create_row 失败: %s", exc)
    return row


# ── READ ─────────────────────────────────────────────


def get_row(
    engine: Any,
    table: DataTable,
    row_id: int,
    db: Any = None,
    *,
    user: Any = None,
) -> dict[str, Any] | None:
    """按主键读取单行，返回 dict；不存在返回 None（含软删除过滤 + 行级权限 + 字段隐藏）."""
    sa_table = _get_sa_table(engine, table)
    row_scope = _build_row_read_scope_where(table, sa_table, db, user)
    where = [sa_table.c.id == row_id, sa_table.c._trashed.is_(False)]
    if row_scope is not None:
        where.append(row_scope)
    with engine.connect() as conn:
        row = conn.execute(sa_table.select().where(and_(*where))).first()
    if row is None:
        return None
    result = attach_links(engine, table, [_row_to_dict(table, sa_table, row)], db=db)[0]
    if db is not None:
        from cndb.plugins.tables.services.core.lookups import attach_lookup_values

        result = attach_lookup_values(engine, table, [result], db=db)[0]
    from cndb.plugins.tables.services.core.formulas import attach_formula_values

    result = attach_formula_values(table, [result])[0]
    if db is not None and user is not None:
        from cndb.plugins.tables.services.core.access import apply_field_hiding, get_hidden_field_names

        hidden = get_hidden_field_names(db, table, user)
        apply_field_hiding(result, hidden)
    return result


def _build_row_scope_where(table: DataTable, sa_table: Any, db: Any, user: Any = None) -> Any | None:
    """从 TablePermission.row_filters 编译**默认档**行级权限 WHERE 条件.

    仅在 db 可用且 row_filters 非空时生效。返回的条件会与 trashed 条件 AND 组合。
    传入 ``user`` 时按统一口径处理：表所有者/工作区 OWNER/超管豁免（见 row_filters_bypass）。

    用于**内部/批量路径**（`bulk_*`、修改申请合并落库、导入流水线）与 `trash`/`restore`：
    这些路径保持默认档-only 语义（ADR 0004 §4：合并动作不受行规则约束；§7-6：批量沿用表级门槛）。
    用户单行写路径（update / delete）改用 ``_build_row_write_scope_where`` 叠加 edit 规则。
    """
    if db is None:
        return None
    from cndb.plugins.tables.services.core.access import (
        get_row_scope,
        row_filter_conjunction,
        row_filters_bypass,
    )
    from cndb.plugins.tables.services.core.query import compile_filters

    if user is not None and row_filters_bypass(db, table, user):
        return None
    scope = get_row_scope(db, table)
    if not scope:
        return None
    conj = row_filter_conjunction(db, table)
    return compile_filters(table, sa_table, scope, conj)


def _build_row_read_scope_where(table: DataTable, sa_table: Any, db: Any, user: Any = None) -> Any | None:
    """读范围合成：默认档 ∪ 命中的行级规则（ADR 0004 §3，P0 仅读侧）.

    与默认档-only 的 ``_build_row_scope_where`` 区分：读路径（list_rows / get_row）
    叠加命中的 ``view`` / ``edit`` 规则；写路径由 ``_build_row_write_scope_where`` 处理。
    """
    if db is None:
        return None
    from cndb.plugins.tables.services.core.row_access import row_read_scope_where

    return row_read_scope_where(db, table, sa_table, user)


def _build_row_write_scope_where(
    table: DataTable, sa_table: Any, db: Any, user: Any = None, *, enforce_row_rules: bool = False
) -> Any | None:
    """单行写路径的行范围：``enforce_row_rules`` 时叠加 edit 规则（写范围），否则默认档-only.

    用户单行 update / delete 走写范围（默认档 ∪ 命中的 edit 规则，ADR 0004 §3）；
    其余内部/批量/合并路径保持默认档-only，避免改变既有语义（§4、§7-6）。
    """
    if not enforce_row_rules:
        return _build_row_scope_where(table, sa_table, db, user)
    if db is None:
        return None
    from cndb.plugins.tables.services.core.row_access import row_edit_scope_where

    return row_edit_scope_where(db, table, sa_table, user)


@dataclass(slots=True)
class _QueryPlan:
    """列表 / 计数共用的查询计划（ADR 0046 D3：计数与行数据走同一处 WHERE 构建）."""

    sa_table: Any
    final_where: list[Any]
    #: 含 lookup 过滤或 lookup 排序时必须在 attach 之后内存求值
    needs_post: bool
    lk_filters: list[dict[str, Any]]
    lk_sorts: list[dict[str, str]]


def _maybe_index_for_filters(engine: Any, table: DataTable, filters: Any) -> None:
    """对用户业务过滤逐个触发索引判定（ADR 0221）.

    嵌套组（``__or__`` / ``__and__``）会递归展开；``__query__`` 展开的 OR contains
    组在判定时会被白名单直接挡掉（``LIKE`` 系不建索引），无需特判。
    """
    if engine is None or not filters:
        return
    try:
        from cndb.plugins.tables.services.core.filter_index import maybe_schedule_index

        fields = {f.name: f for f in table.active_fields()}

        def walk(items: Any) -> None:
            if isinstance(items, dict):
                items = [items]
            if not isinstance(items, (list, tuple)):
                return
            for item in items:
                if not isinstance(item, dict):
                    continue
                for group_key in ("__or__", "__and__", "__query_or__"):
                    if group_key in item:
                        walk(item[group_key])
                name = item.get("field_name") or item.get("field")
                if not name:
                    continue
                field = fields.get(str(name))
                if field is None:
                    continue
                maybe_schedule_index(engine, table, str(name), field, item.get("op") or item.get("operator") or "=")

        walk(filters)
    except Exception:
        logger.debug("过滤索引判定异常（忽略，不影响查询）", exc_info=True)


def _build_query_plan(
    table: DataTable,
    sa_table: Any,
    *,
    filters: list[dict[str, Any]] | None,
    filter_logic: str,
    sorts: list[dict[str, str]] | None,
    include_trashed: bool,
    db: Any,
    user: Any,
    only_trashed: bool = False,
    engine: Any = None,
) -> _QueryPlan:
    """构建 trashed + 行级权限 + 业务过滤的 WHERE（list_rows 与 count_rows 唯一来源）.

    ``engine`` 仅用于过滤字段索引判定（ADR 0221）；传 ``None`` 时判定自动跳过，
    因此既有调用点无需改动。
    """
    from cndb.plugins.tables.services.core.lookups import lookup_field_names, split_lookup_filters
    from cndb.plugins.tables.services.core.query import compile_filters

    # lookup 条件（ADR 0131）：冗余列齐全时直接下推 SQL（含排序 / COUNT / 分页），
    # 不再整表 attach；仅在旧库缺列或开关关闭时回退内存路径。
    pushdown = lookup_pushdown_available(table, sa_table)
    if pushdown:
        sql_filters: Any = filters
        lk_filters: list[dict[str, Any]] = []
        lk_sorts: list[dict[str, str]] = []
    else:
        lk_names = lookup_field_names(table) if db is not None else set()
        sql_filters = filters
        lk_filters = []
        if lk_names and filters:
            sql_filters, lk_filters = split_lookup_filters(table, filters)
            # OR 逻辑下 SQL 与 lookup 条件混合时，SQL 条件也并入内存求值，
            # 避免「SQL 侧 OR 组 AND 内存侧 OR 组」的错误语义
            if lk_filters and sql_filters and str(filter_logic).upper() == "OR":
                lk_filters = [item for item in filters if isinstance(item, dict)]
                sql_filters = None
        lk_sorts = (
            [s for s in sorts or [] if isinstance(s, dict) and (s.get("field_name") or s.get("field")) in lk_names]
            if lk_names
            else []
        )

    # 基础 where（trashed 条件始终与业务过滤 AND 组合）
    base_where: list[Any] = []
    if only_trashed:
        # 只看回收站（ADR 0139 C2）：与默认列表互斥
        base_where.append(sa_table.c._trashed.is_(True))
    elif not include_trashed:
        base_where.append(sa_table.c._trashed.is_(False))

    # 行级权限（默认档 ∪ 命中的行级规则，ADR 0004）
    row_scope = _build_row_read_scope_where(table, sa_table, db, user)
    if row_scope is not None:
        base_where.append(row_scope)

    # 业务过滤
    business_where: Any | None = None
    if sql_filters:
        business_where = compile_filters(table, sa_table, sql_filters, filter_logic)
        # 过滤字段自动索引（ADR 0221）：只对**用户业务过滤**触发判定，
        # 不含 trashed / 行级权限等系统条件（那些不随用户查询变化，索引无意义）。
        # 判定内部极快、非阻塞、失败静默 —— 不改变本函数的返回语义。
        _maybe_index_for_filters(engine, table, sql_filters)

    final_where: list[Any] = list(base_where)
    if business_where is not None:
        final_where.append(business_where)

    return _QueryPlan(
        sa_table=sa_table,
        final_where=final_where,
        needs_post=bool(lk_filters) or bool(lk_sorts),
        lk_filters=lk_filters,
        lk_sorts=lk_sorts,
    )


def count_rows(
    engine: Any,
    table: DataTable,
    *,
    filters: list[dict[str, Any]] | None = None,
    filter_logic: str = "AND",
    sorts: list[dict[str, str]] | None = None,
    include_trashed: bool = False,
    only_trashed: bool = False,
    db: Any = None,
    user: Any = None,
) -> int | None:
    """仅返回行数（与 :func:`list_rows` 的 total 同口径）.

    含 lookup 过滤 / 排序时 SQL 计数不等于最终 total（须 attach 后内存求值），
    此时返回 ``None``，由调用方回退到 ``list_rows`` 内部计数（ADR 0046 D3）。

    Args:
        filters / filter_logic / sorts / include_trashed / only_trashed / db / user: 同 :func:`list_rows`.
    """
    sa_table = _get_sa_table(engine, table)
    plan = _build_query_plan(
        table,
        sa_table,
        filters=filters,
        filter_logic=filter_logic,
        sorts=sorts,
        include_trashed=include_trashed,
        only_trashed=only_trashed,
        db=db,
        user=user,
        engine=engine,
    )
    if plan.needs_post:
        return None
    count_query = select(func.count(sa_table.c.id))
    if plan.final_where:
        count_query = count_query.where(*plan.final_where)
    with engine.connect() as conn:
        return int(conn.execute(count_query).scalar() or 0)


def _guard_post_filter_scan(engine: Any, plan: _QueryPlan) -> None:
    """回退路径限流：基础 WHERE 命中行数超过上限时明确拒绝，不把整表加载进内存.

    含 lookup 条件的列表查询无法把过滤 / 排序 / 分页下推 SQL（无物理列），
    只能整表 `select *` + attach 后内存求值；行数超过配置上限
    （``TABLES_LOOKUP_SCAN_LIMIT``，默认 :data:`POST_FILTER_SCAN_LIMIT`）
    时直接给出可操作提示，避免大表撑爆进程内存。

    独立开连接并在进入主查询前关闭：测试用 StaticPool 单连接共享，
    与主查询的 ``with engine.connect()`` 重叠会重入同一个底层连接。
    """
    count_query = select(func.count(plan.sa_table.c.id))
    if plan.final_where:
        count_query = count_query.where(*plan.final_where)
    with engine.connect() as conn:
        matched = int(conn.execute(count_query).scalar() or 0)
    limit = post_filter_scan_limit()
    if matched > limit:
        raise ValueError(
            f"含 lookup 字段的筛选 / 排序只能在内存中求值：本次基础条件命中 {matched} 行，"
            f"超过上限 {limit} 行（当前生效值，配置项 TABLES_LOOKUP_SCAN_LIMIT，默认 "
            f"{POST_FILTER_SCAN_LIMIT}）。请补充普通字段筛选（如日期、状态、编号）缩小范围后重试；"
            f"若确认实例内存可承受，可在配置中调高 TABLES_LOOKUP_SCAN_LIMIT"
        )


def list_rows(
    engine: Any,
    table: DataTable,
    *,
    filters: list[dict[str, Any]] | None = None,
    filter_logic: str = "AND",
    sorts: list[dict[str, str]] | None = None,
    limit: int | None = 100,
    offset: int = 0,
    include_trashed: bool = False,
    only_trashed: bool = False,
    db: Any = None,
    user: Any = None,
    total: int | None = None,
    after: list[Any] | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """列表查询，返回 (rows, total_count).

    Args:
        filters: 过滤条件列表，每项 {field_name, op, value}. op 见 query.py，
            关联字段支持 is_null/has_any/has_all.
        filter_logic: "AND" 或 "OR"，多条件组合方式.
        sorts: 排序列表，每项 {field_name, direction}，direction="asc"|"desc".
        limit / offset: 分页. limit=None 或 limit=0 表示不限制数量（谨慎使用）.
        include_trashed: 是否包含软删除行（与 ``only_trashed`` 互斥，后者优先）.
        only_trashed: 只看回收站（ADR 0139 C2）.
        after: keyset 游标值（需求 0148；``decode_cursor`` 的结果），None 表示第一页。
            与 ``sorts`` 绑定：长度必须等于 排序键数 + 1（末尾 id），由 ``build_keyset_where`` 校验。
        db: 元数据库会话（提供时 link 字段输出目标行摘要，否则回退 "#id"）.
        user: 当前用户（提供时按 TablePermission.hidden_fields 做字段隐藏）.
        total: 已算好的行数（ADR 0046 D3 计数缓存）；传入即跳过内部 COUNT.
            含 lookup 过滤 / 排序时忽略该值，改由内存过滤结果修正.

    Raises:
        ValueError: 含 lookup 过滤 / 排序且基础命中行数超过 ``POST_FILTER_SCAN_LIMIT``.
    """
    from cndb.plugins.tables.services.core.lookups import (
        build_row_filter_matcher,
        sort_rows_in_memory,
    )
    from cndb.plugins.tables.services.core.query import compile_sorts

    sa_table = _get_sa_table(engine, table)
    plan = _build_query_plan(
        table,
        sa_table,
        filters=filters,
        filter_logic=filter_logic,
        sorts=sorts,
        include_trashed=include_trashed,
        only_trashed=only_trashed,
        db=db,
        user=user,
        engine=engine,
    )
    needs_post = plan.needs_post
    lk_filters = plan.lk_filters
    lk_sorts = plan.lk_sorts

    if needs_post:
        _guard_post_filter_scan(engine, plan)

    # 构建 base query —— trashed AND 权限 AND 业务过滤
    query = sa_table.select()
    if plan.final_where:
        if len(plan.final_where) == 1:
            query = query.where(plan.final_where[0])
        else:
            query = query.where(and_(*plan.final_where))

    # keyset 分页（需求 0148）：WHERE 追加「排在游标之后」的条件；与内存过滤路径不共存
    if after is not None:
        from cndb.plugins.tables.services.core.sort_keys import keyset_unsupported

        if needs_post or keyset_unsupported(table, sorts):
            raise ValueError("含 lookup / 关联字段或自动编号文本的排序不支持 keyset 翻页，请改用 offset")
        from cndb.plugins.tables.services.core.keyset import build_keyset_where

        query = query.where(build_keyset_where(table, sa_table, sorts, after))
        offset = 0  # 游标已定位，不再叠加 OFFSET

    # total count（含 lookup 条件时由内存过滤后修正）
    # 本次请求的关联表映射在 attach_links 与 lookup 解析之间复用，避免同一表重复查询
    links_cache: dict[int, dict[int, list[int]]] = {}
    with engine.connect() as conn:
        if not needs_post and total is None:
            count_query = select(func.count(sa_table.c.id))
            if plan.final_where:
                count_query = count_query.where(*plan.final_where)
            total = conn.execute(count_query).scalar()

        # 排序（含 lookup 排序时改为全量查询后内存排序）
        if sorts and not lk_sorts:
            query = query.order_by(*compile_sorts(table, sa_table, sorts, engine=engine, db=db))

        # 分页 —— limit=None 或 <=0 表示不加 LIMIT（全量查询）；
        # 有 lookup 过滤/排序时不下推分页，由内存阶段完成
        if not needs_post:
            if limit and limit > 0:
                query = query.limit(limit).offset(offset)
            elif offset:
                query = query.offset(offset)

        rows = conn.execute(query).all()

        # 连接收敛：本次请求的 count / select / link 摘要 / lookup 解析共用同一连接，
        # 避免一次列表请求在池上反复 check-out（旧实现每个 link / lookup 字段各开一次）。
        result = attach_links(
            engine,
            table,
            [_row_to_dict(table, sa_table, r, include_trash_meta=only_trashed) for r in rows],
            db=db,
            conn=conn,
            links_cache=links_cache,
        )
        if db is not None:
            from cndb.plugins.tables.services.core.lookups import attach_lookup_values

            result = attach_lookup_values(engine, table, result, db=db, conn=conn, links_cache=links_cache)

    from cndb.plugins.tables.services.core.formulas import attach_formula_values

    result = attach_formula_values(table, result)

    # lookup 内存过滤（含嵌套分组与混合物理列条件）/ 排序 / 分页
    if lk_filters:
        # 字段分类与分组结构只解析一次，避免每行重复扫描 active_fields
        matcher = build_row_filter_matcher(table, lk_filters, filter_logic)
        result = [row for row in result if matcher(row)]
    if needs_post:
        if sorts:
            from cndb.plugins.tables.services.core.sort_keys import build_sort_specs

            result = sort_rows_in_memory(result, sorts, build_sort_specs(db, table))
        total = len(result)
        if limit and limit > 0:
            result = result[offset : offset + limit]
        elif offset:
            result = result[offset:]

    # 字段隐藏
    if db is not None and user is not None:
        from cndb.plugins.tables.services.core.access import apply_field_hiding_rows, get_hidden_field_names

        hidden = get_hidden_field_names(db, table, user)
        apply_field_hiding_rows(result, hidden)

    return result, total or 0


# ── UPDATE ───────────────────────────────────────────


def update_row(
    engine: Any,
    table: DataTable,
    row_id: int,
    values: dict[str, Any],
    db: Any = None,
    *,
    user: Any = None,
    enforce_row_rules: bool = False,
    expected_rev: int | None = None,
    history_op: str = "update",
    record_history: bool = True,
) -> dict[str, Any] | None:
    """更新一行，返回更新后的完整数据；行不存在或已软删除或被行级权限拦截时返回 None.

    仅传 link 字段（无物理列值）时同样生效；link 值为 None 表示显式清空关联.
    ``enforce_row_rules=True``（用户单行写路径）：行范围改为**写范围**（默认档 ∪ edit 规则，
    ADR 0004 §3），并在写后按读范围回读；内部/合并路径保持默认档-only.
    ``expected_rev``（ADR 0140）：非空时做乐观并发校验 —— 版本不一致抛
    :class:`~cndb.core.errors.ConflictError`（``code="record_stale"``）且不落库；
    版本号并进 UPDATE 的 WHERE，不存在"先读后写"的竞态窗口。
    """
    # 行版本列懒补（ADR 0140）：必须在反射表之前补齐，否则 sa_table 里没有 _rev
    ensure_row_version_column(engine, table)
    sa_table = _get_sa_table(engine, table)
    normalized, link_values = _normalize_values(table, values, for_update=True)

    read_user = user if enforce_row_rules else None

    if not normalized and not link_values:
        return get_row(engine, table, row_id, db=db, user=read_user)

    # 主行提交前预校验 link 目标存在，避免主行已提交但 link 写入失败
    if db is not None:
        for field, ids in link_values:
            if ids:
                ensure_link_targets_exist(engine, field, ids, db)

    # link 必填/唯一约束校验（排除本行自身，更新为同一集合不视为冲突）
    validate_link_write(engine, link_values, exclude_row_ids=(row_id,))

    row_scope = _build_row_write_scope_where(table, sa_table, db, user, enforce_row_rules=enforce_row_rules)
    base_where: list[Any] = [sa_table.c.id == row_id, sa_table.c._trashed.is_(False)]
    if row_scope is not None:
        base_where.append(row_scope)

    # 行历史（ADR 0144）：写前快照，写后与新行比对生成 diff（只含变化字段）
    before_row: dict[str, Any] | None = None
    if record_history and db is not None:
        before_row = get_row(engine, table, row_id, db=db, user=read_user)

    # 字段级领域规则（需求 0146）：条件必填要看合并后的行值（补丁 + 当前值）
    from cndb.plugins.tables.services.core.field_rules import validate_row_constraints

    merged_values = dict(before_row or {})
    merged_values.update(_row_values_by_name(table, normalized or {}))
    validate_row_constraints(table, merged_values)

    rev_column = sa_table.c._rev
    check_rev = expected_rev is not None and expected_rev >= 0

    def _stale_or_missing(conn: Any) -> None:
        """rowcount==0 时区分「版本过期」（409）与「不存在 / 超范围」（None → 404）."""
        if not check_rev:
            return None
        current = conn.execute(select(rev_column).where(*base_where)).scalar()
        if current is not None and int(current) != int(expected_rev or 0):
            raise ConflictError("该行已被他人修改，请刷新后重试", code="record_stale")
        return None

    with _write_conn(engine, db) as conn:
        statement = sa_table.update().where(*base_where)
        if check_rev:
            statement = statement.where(rev_column == expected_rev)
        values_to_write: dict[str, Any] = {**(normalized or {}), "_rev": rev_column + 1}
        result = conn.execute(statement.values(**values_to_write))
        if result.rowcount == 0:
            return _stale_or_missing(conn)

        for field, target_ids in link_values:
            set_links(engine, field, row_id, target_ids, db=db, conn=conn)

        if db is not None:
            # ADR 0131：本行 lookup 冗余列重算 + 作为源表时的消费方级联重算
            sync_lookup_columns(engine, table, [row_id], db=db, conn=conn)
            resync_lookup_consumers(
                engine,
                table,
                [row_id],
                db=db,
                conn=conn,
                changed_field_names=values.keys(),
            )

    row = get_row(engine, table, row_id, db=db, user=read_user)
    if record_history and row is not None:
        from cndb.plugins.tables.services.core.row_history import record_revision

        record_revision(db, table, row_id, history_op, before=before_row, after=row, user=user)
    if row is not None:
        try:
            log_action(
                db,
                table,
                ACTION_UPDATE,
                target_id=row_id,
                actor_id=getattr(user, "id", None),
                detail=row,
            )
        except Exception as exc:
            logger.debug("audit update_row 失败: %s", exc)
    return row


# ── DELETE ───────────────────────────────────────────


def delete_row(
    engine: Any,
    table: DataTable,
    row_id: int,
    db: Any = None,
    *,
    user: Any = None,
    enforce_row_rules: bool = False,
) -> bool:
    """硬删除单行（同步清理关联记录），返回是否成功.

    行级权限拦截时返回 False（不会删除被行范围过滤的行）.
    ``enforce_row_rules=True``（用户单行删路径）：按**写范围**过滤（默认档 ∪ edit 规则）。
    """
    sa_table = _get_sa_table(engine, table)
    row_scope = _build_row_write_scope_where(table, sa_table, db, user, enforce_row_rules=enforce_row_rules)
    base_where: list[Any] = [sa_table.c.id == row_id, sa_table.c._trashed.is_(False)]
    if row_scope is not None:
        base_where.append(row_scope)
    with _write_conn(engine, db) as conn:
        result = conn.execute(sa_table.delete().where(*base_where))
        if result.rowcount > 0:
            clear_row_links(engine, table, [row_id], conn=conn)
            if db is not None:
                # ADR 0131：目标行被硬删除后，引用它的 lookup 冗余列同步失效值
                resync_lookup_consumers_for_deleted_rows(engine, table, [row_id], db=db, conn=conn)
            try:
                log_action(db, table, ACTION_DELETE, target_id=row_id)
            except Exception as exc:
                logger.debug("audit delete_row 失败: %s", exc)
            return True
    return False


# ── 软删除 / 恢复 ────────────────────────────────────


def _resolve_scope_ids(
    engine: Any,
    table: DataTable,
    sa_table: Table,
    row_ids: list[int],
    db: Any,
    user: Any,
    *,
    enforce_row_rules: bool,
    only_trashed: bool | None = None,
) -> list[int]:
    """把一批行 id 收窄为「真实可操作」的 id（行范围 + 软删状态过滤，ADR 0139）.

    ``only_trashed``: True 只留已删行（purge）、False 只留未删行（trash）、None 不过滤。
    """
    if not row_ids:
        return []
    scope = (
        _build_row_write_scope_where(table, sa_table, db, user, enforce_row_rules=enforce_row_rules)
        if enforce_row_rules
        else _build_row_scope_where(table, sa_table, db, user)
    )
    where: list[Any] = [sa_table.c.id.in_([int(r) for r in row_ids])]
    if only_trashed is True:
        where.append(sa_table.c._trashed.is_(True))
    elif only_trashed is False:
        where.append(sa_table.c._trashed.is_(False))
    if scope is not None:
        where.append(scope)
    with engine.connect() as conn:
        return [int(r[0]) for r in conn.execute(select(sa_table.c.id).where(*where)).all()]


def _touch_lookup_after_visibility_change(
    engine: Any,
    table: DataTable,
    row_ids: list[int],
    db: Any,
    conn: Any,
) -> None:
    """行可见性变化（软删 / 恢复）后重算 lookup 冗余列（ADR 0139 C6 / I2）.

    与硬删同口径：本行冗余列 + 作为源表时消费方的级联重算，否则消费方
    `_lk_*` 会保留已隐藏行的值，按 lookup 过滤 / 排序 / COUNT 与可见行不一致。
    """
    if db is None or not row_ids:
        return
    sync_lookup_columns(engine, table, row_ids, db=db, conn=conn)
    resync_lookup_consumers_for_deleted_rows(engine, table, row_ids, db=db, conn=conn)


def trash_rows(
    engine: Any,
    table: DataTable,
    row_ids: list[int],
    db: Any = None,
    *,
    user: Any = None,
    enforce_row_rules: bool = False,
    record_history: bool = True,
) -> int:
    """批量软删（单行即长度为 1），返回实际软删行数（ADR 0139 C1 / I1）.

    ``enforce_row_rules=True``（用户写路径）：按**写范围**过滤（默认档 ∪ edit 规则）；
    内部/合并路径保持默认档-only。
    """
    ensure_row_version_column(engine, table)
    sa_table = _get_sa_table(engine, table)
    ids = _resolve_scope_ids(
        engine,
        table,
        sa_table,
        row_ids,
        db,
        user,
        enforce_row_rules=enforce_row_rules,
        only_trashed=False,
    )
    if not ids:
        return 0

    now = datetime.now(UTC)
    rev_column = sa_table.c._rev
    with _write_conn(engine, db) as conn:
        result = conn.execute(
            sa_table.update().where(sa_table.c.id.in_(ids)).values(_trashed=True, _trashed_at=now, _rev=rev_column + 1)
        )
        count = int(result.rowcount or 0)
        if count:
            _touch_lookup_after_visibility_change(engine, table, ids, db, conn)

    if count and record_history and db is not None:
        from cndb.plugins.tables.services.core.row_history import OP_TRASH, record_revision

        for row_id in ids:
            record_revision(
                db, table, row_id, OP_TRASH, before={"$trashed": False}, after={"$trashed": True}, user=user
            )
    for row_id in ids:
        try:
            log_action(db, table, ACTION_TRASH, target_id=row_id, actor_id=getattr(user, "id", None))
        except Exception as exc:
            logger.debug("audit trash_rows 失败 row %s: %s", row_id, exc)
    return count


def trash_row(
    engine: Any,
    table: DataTable,
    row_id: int,
    db: Any = None,
    *,
    user: Any = None,
    enforce_row_rules: bool = False,
) -> bool:
    """软删除单行（``trash_rows`` 的薄封装，保持既有布尔返回语义）."""
    return (
        trash_rows(
            engine,
            table,
            [row_id],
            db=db,
            user=user,
            enforce_row_rules=enforce_row_rules,
        )
        > 0
    )


def restore_rows(
    engine: Any,
    table: DataTable,
    row_ids: list[int],
    db: Any = None,
    *,
    user: Any = None,
    record_history: bool = True,
) -> int:
    """批量恢复（幂等），返回本次实际恢复行数（ADR 0139 C3）.

    只处理当前在回收站里、且命中读范围的行；已恢复的行视为成功但不再计数，
    因此调用方（单行恢复）可据此实现"重复恢复幂等返回 200"。
    """
    ensure_row_version_column(engine, table)
    sa_table = _get_sa_table(engine, table)
    ids = _resolve_scope_ids(
        engine,
        table,
        sa_table,
        row_ids,
        db,
        user,
        enforce_row_rules=False,
        only_trashed=True,
    )
    if not ids:
        return 0

    rev_column = sa_table.c._rev
    with _write_conn(engine, db) as conn:
        result = conn.execute(
            sa_table.update()
            .where(sa_table.c.id.in_(ids))
            .values(_trashed=False, _trashed_at=None, _rev=rev_column + 1)
        )
        count = int(result.rowcount or 0)
        if count:
            _touch_lookup_after_visibility_change(engine, table, ids, db, conn)

    if count and record_history and db is not None:
        from cndb.plugins.tables.services.core.row_history import OP_RESTORE, record_revision

        for row_id in ids:
            record_revision(
                db, table, row_id, OP_RESTORE, before={"$trashed": True}, after={"$trashed": False}, user=user
            )
    for row_id in ids:
        try:
            log_action(db, table, ACTION_RESTORE, target_id=row_id, actor_id=getattr(user, "id", None))
        except Exception as exc:
            logger.debug("audit restore_rows 失败 row %s: %s", row_id, exc)
    return count


def restore_row(engine: Any, table: DataTable, row_id: int, db: Any = None, *, user: Any = None) -> bool:
    """从回收站恢复单行：命中（含已恢复）即成功，用于实现幂等接口语义（ADR 0139 C3）."""
    sa_table = _get_sa_table(engine, table)
    scope = _build_row_scope_where(table, sa_table, db, user)
    where: list[Any] = [sa_table.c.id == row_id]
    if scope is not None:
        where.append(scope)
    with engine.connect() as conn:
        exists = conn.execute(select(sa_table.c.id).where(*where)).first() is not None
    if not exists:
        return False
    restore_rows(engine, table, [row_id], db=db, user=user)
    return True


def purge_rows(
    engine: Any,
    table: DataTable,
    row_ids: list[int],
    db: Any = None,
    *,
    user: Any = None,
) -> int:
    """彻底删除（物理 DELETE）**只处理回收站里的行**，返回删除行数（ADR 0139 C4）.

    与 :func:`delete_row` 的区别：本入口拒绝未软删的行（整批由调用方先行校验），
    并清 link 关系 + 重算消费方 lookup 冗余列（与硬删同口径）。
    """
    sa_table = _get_sa_table(engine, table)
    ids = _resolve_scope_ids(
        engine,
        table,
        sa_table,
        row_ids,
        db,
        user,
        enforce_row_rules=False,
        only_trashed=True,
    )
    if not ids:
        return 0
    with _write_conn(engine, db) as conn:
        result = conn.execute(sa_table.delete().where(sa_table.c.id.in_(ids)))
        count = int(result.rowcount or 0)
        if count:
            clear_row_links(engine, table, ids, conn=conn)
            if db is not None:
                resync_lookup_consumers_for_deleted_rows(engine, table, ids, db=db, conn=conn)

    for row_id in ids:
        try:
            log_action(db, table, ACTION_PURGE, target_id=row_id, actor_id=getattr(user, "id", None))
        except Exception as exc:
            logger.debug("audit purge_rows 失败 row %s: %s", row_id, exc)
    return count


# ── BULK ─────────────────────────────────────────────


def bulk_create(
    engine: Any,
    table: DataTable,
    rows: list[dict[str, Any]],
    db: Any = None,
    *,
    skip_invalid: bool = False,
    exact_copy: bool = False,
) -> list[int]:
    """批量创建，返回新行 id 列表；行内 link 字段同步写关联表.

    ``skip_invalid=True``（数据同步等「一批里个别源数据不合法」的场景）：
    逐行校验失败只丢弃该行并记日志，不中断整批；默认 ``False`` 保持人工导入的
    「有一行不合法就整体报错」语义。
    """
    sa_table = _get_sa_table(engine, table)
    # 逐行生成自动编号（顺序递增），再统一写入；assigned 记录本批次已分配编号，
    # 否则后续行扫描不到前面尚未落库的编号会重复分配
    assigned: dict[int, list[str]] = {}
    split_rows: list[tuple[dict[str, Any], list[tuple[DataField, list[int]]]]] = []
    # 批级归一化计划只构建一次：字段表 / 日期配置解析不随行数重复
    plan = _build_normalize_plan(table, for_update=False)
    for r in rows:
        try:
            normalized, link_values = _normalize_row_with_plan(plan, r, exact=exact_copy)
            if not exact_copy:
                _apply_auto_increment_defaults(engine, table, r, normalized, assigned)
            _ensure_required_fields_provided(table, normalized)
        except ValueError:
            if not skip_invalid:
                raise
            logger.warning("批量创建跳过校验失败的行: table=%s row=%r", table.name, r, exc_info=True)
            continue
        split_rows.append((normalized, link_values))

    # 所有主行提交前预校验全部 link 目标存在，避免部分主行已入库但后续 link 写入失败。
    # 按字段汇总整批目标 id 后一次性校验，避免逐行建连接 / 查库。
    if db is not None:
        targets_by_field: dict[int, tuple[DataField, set[int]]] = {}
        for _values, link_values in split_rows:
            for field, ids in link_values:
                if not ids:
                    continue
                entry = targets_by_field.get(field.id)
                if entry is None:
                    entry = targets_by_field[field.id] = (field, set())
                entry[1].update(int(i) for i in ids)
        for field, aggregated in targets_by_field.values():
            ensure_link_targets_exist(engine, field, sorted(aggregated), db)

    # link 必填/唯一约束校验：batch_signatures 共享以捕获批内多行关联同一集合；
    # signature_cache 复用库内签名映射，唯一字段不再逐行全表扫描。
    batch_sigs: dict[int, set[tuple[int, ...]]] = {}
    signature_cache: dict[int, dict[tuple[int, ...], list[int]]] = {}
    for _values, link_values in split_rows:
        _ensure_required_links_provided(table, link_values)
        validate_link_write(
            engine,
            link_values,
            batch_signatures=batch_sigs,
            signature_cache=signature_cache,
        )

    ids: list[Any] = [None] * len(split_rows)
    # 主行 + link 字段在同一个事务内写入，link 写入失败时全部回滚。
    # 主行统一走 RETURNING 批量插入（含带 link 的行），拿到全部 id 后再批量写关联表。
    with _write_conn(engine, db) as conn:
        groups: dict[tuple[str, ...], list[int]] = {}
        for k, (values, _link_values) in enumerate(split_rows):
            key = tuple(sorted(values.keys())) if values else ("_trashed",)
            groups.setdefault(key, []).append(k)
        for key, indices in groups.items():
            if key == ("_trashed",):
                param_rows: list[dict[str, Any]] = [{"_trashed": False} for _ in indices]
            else:
                param_rows = [split_rows[k][0] for k in indices]
            seg_result = conn.execute(sa_table.insert().returning(sa_table.c.id), param_rows)
            for k, row in zip(indices, seg_result.all(), strict=True):
                ids[k] = row[0]

        links_by_field: dict[int, tuple[DataField, dict[int, list[int]]]] = {}
        for k, (_values, link_values) in enumerate(split_rows):
            for field, target_ids in link_values:
                if not target_ids:
                    continue
                entry = links_by_field.get(field.id)
                if entry is None:
                    entry = links_by_field[field.id] = (field, dict[int, list[int]]())
                entry[1][ids[k]] = target_ids
        for field, mapping in links_by_field.values():
            set_links_bulk(engine, field, mapping, conn=conn)

        if db is not None:
            created_ids = [int(i) for i in ids if i is not None]
            # ADR 0131：整批一次重算 lookup 冗余列（同事务）
            sync_lookup_columns(engine, table, created_ids, db=db, conn=conn)

    _invalidate_search_cache(table)
    return ids


def bulk_update(
    engine: Any,
    table: DataTable,
    row_ids: list[int],
    values: dict[str, Any],
    db: Any = None,
    *,
    user: Any = None,
) -> int:
    """批量更新，返回影响行数；link 字段对每行写入相同关联集合.

    被 row_filters 过滤的行不会被更新（不泄漏存在性）.
    """
    ensure_row_version_column(engine, table)
    sa_table = _get_sa_table(engine, table)
    normalized, link_values = _normalize_values(table, values, for_update=True)

    if not normalized and not link_values:
        return 0

    # 主行提交前预校验 link 目标存在，避免物理列已更新但 link 写入失败
    if db is not None:
        for field, ids in link_values:
            if ids:
                ensure_link_targets_exist(engine, field, ids, db)

    row_scope = _build_row_scope_where(table, sa_table, db, user)
    count = 0
    # 读校验复用 session 连接（ADR 0226 I1）：此处若用 engine.connect()，加上后面的
    # _write_conn 就又变成每请求 2 个池位 —— 而 bulk_update 正是批量编辑热路径。
    with _write_conn(engine, db) as conn:
        valid_where: list[Any] = [sa_table.c.id.in_(row_ids), sa_table.c._trashed.is_(False)]
        if row_scope is not None:
            valid_where.append(row_scope)
        valid_ids = [int(r[0]) for r in conn.execute(select(sa_table.c.id).where(*valid_where)).all()]

    # link 必填/唯一约束校验：同一非空关联集合写多行即互撞；排除本批行自身
    batch_sigs: dict[int, set[tuple[int, ...]]] = {}
    for field, ids in link_values:
        if is_link_field(field) and field.is_unique and ids and len(valid_ids) > 1:
            raise ValueError(f"唯一字段 {field.name}：批量更新会令 {len(valid_ids)} 行关联同一目标集合")
        validate_link_write(engine, [(field, ids)], exclude_row_ids=valid_ids, batch_signatures=batch_sigs)

    # 主行 + link 字段在同一个事务内写入，link 写入失败时主行同步回滚
    with _write_conn(engine, db) as conn:
        if valid_ids:
            # 版本自增（ADR 0140 I2）：批量写也让编辑器的旧 etag 失效
            update_where: list[Any] = [sa_table.c.id.in_(valid_ids)]
            if row_scope is not None:
                update_where.append(row_scope)
            bump = {"_rev": sa_table.c._rev + 1}
            result = conn.execute(sa_table.update().where(*update_where).values(**{**(normalized or {}), **bump}))
            count = result.rowcount
        else:
            count = 0

        if valid_ids and link_values:
            for row_id in valid_ids:
                for field, target_ids in link_values:
                    set_links(engine, field, row_id, target_ids, db=db, conn=conn)

        if valid_ids and db is not None:
            # ADR 0131：批量更新重算 lookup 冗余列 + 源字段变更级联
            sync_lookup_columns(engine, table, valid_ids, db=db, conn=conn)
            resync_lookup_consumers(
                engine,
                table,
                valid_ids,
                db=db,
                conn=conn,
                changed_field_names=values.keys(),
            )

    _invalidate_search_cache(table)
    return count


def bulk_delete(engine: Any, table: DataTable, row_ids: list[int], db: Any = None, *, user: Any = None) -> int:
    """批量删除 → 软删（ADR 0139 C1 / I1），返回软删行数.

    与单行删除（:func:`trash_row`）同一实现与行范围口径；物理删除只走
    :func:`purge_rows`（回收站彻底删除 / 保留期任务）。
    """
    return trash_rows(engine, table, row_ids, db=db, user=user)


# ── 内部辅助 ─────────────────────────────────────────


def _row_values_by_name(table: DataTable, normalized: dict[str, Any]) -> dict[str, Any]:
    """把「物理列名 → 值」映射成「字段名 → 值」（校验函数按字段名取数）."""
    if not normalized:
        return {}
    by_column = {f.db_column_name: f.name for f in table.active_fields()}
    return {by_column.get(col, col): value for col, value in normalized.items()}


def _row_to_dict(
    table: DataTable,
    _sa_table: Table,
    row: Any,
    *,
    include_trash_meta: bool = False,
) -> dict[str, Any]:
    """把 Row 对象转为前端友好的 dict（用 field_name 作为 key，不是 db_column_name）.

    - ``_rev`` 不进键空间，只以 ``_etag`` 暴露（ADR 0140 I4）；
    - 回收站列表（``include_trash_meta=True``）才附带 ``_trashed_at``（ADR 0139 C2）。
    """
    field_map_rev: dict[str, DataField] = {f.db_column_name: f for f in table.fields}
    result: dict[str, Any] = {}
    rev: int | None = None
    # 主键单独留存：业务字段可能就叫 `id`（会覆盖 result["id"]），ETag 必须用真实主键
    row_id: int | None = None

    for col_name, value in row._mapping.items():
        if col_name == "id":
            result["id"] = value
            row_id = int(value) if value is not None else None
            continue
        if col_name == "_rev":
            rev = int(value) if value is not None else 0
            continue
        if col_name == "_trashed":
            continue
        if col_name == "_trashed_at":
            if include_trash_meta:
                result["_trashed_at"] = value
            continue
        if col_name.startswith(LOOKUP_PREFIX):
            # ADR 0131：lookup 冗余列仅用于过滤 / 排序，不暴露给接口契约
            continue
        f = field_map_rev.get(col_name)
        if f is not None:
            result[f.name] = value
        else:
            result[col_name] = value

    if rev is not None and row_id is not None:
        result["_etag"] = row_etag(row_id, rev)
    return result


# ── UPSERT 支撑（导入流水线用）──────────────────────


def find_rows_by_key(
    engine: Any,
    table: DataTable,
    key_cols: list[str],
    values_list: list[dict[str, Any]],
    *,
    chunk_size: int = 500,
) -> tuple[dict[tuple[Any, ...], int], dict[tuple[Any, ...], int]]:
    """按多列组合批量查询已有行，返回 `{key_tuple: row_id}` 映射.

    Args:
        engine: SQLAlchemy engine.
        table: 目标数据表元数据.
        key_cols: 参与匹配的字段名列表（DataField.name，不是 db_column_name）.
        values_list: 文件行原始 values 列表（每个 dict 至少包含 key_cols）.
        chunk_size: 每批 OR 条件数量，默认 500.

    Returns:
        (exact_map, conflict_map) —
            exact_map: {key_tuple: 唯一 row_id}；
            conflict_map: {key_tuple: 匹配到的行数}（多行同 key 时取 min(id) 做 exact_map，
                同时在 conflict_map 里记录冲突数，让调用方决定是否告警）.
    """
    if not key_cols or not values_list:
        return {}, {}

    sa_table = _get_sa_table(engine, table)
    # 把 field_name → db_column_name 建立映射
    col_map: dict[str, str] = {}
    for f in table.fields:
        if f.trashed:
            continue
        if f.name in key_cols:
            col_map[f.name] = f.db_column_name
    # key_cols 里若有不存在的字段，过滤掉
    effective_cols = [c for c in key_cols if c in col_map]
    if not effective_cols:
        return {}, {}

    # 收集所有唯一 key tuple（保持 None，不用空串替代）
    unique_keys: list[tuple[Any, ...]] = []
    seen: set[tuple[Any, ...]] = set()
    for row in values_list:
        tup = tuple(row.get(c) for c in effective_cols)
        if tup not in seen:
            seen.add(tup)
            unique_keys.append(tup)

    exact_map: dict[tuple[Any, ...], int] = {}
    conflict_map: dict[tuple[Any, ...], int] = {}

    for i in range(0, len(unique_keys), chunk_size):
        chunk = unique_keys[i : i + chunk_size]
        rows: list[Any] = []

        # 非空键走行值 IN（单条语句、可利用复合索引）；含 None 的键退回 OR + IS NULL
        plain_keys = list(chunk)  # MUTATION
        if plain_keys:
            key_columns = [sa_table.c[col_map[c]] for c in effective_cols]
            query = select(sa_table.c.id, *key_columns).where(
                sa_table.c._trashed.is_(False),
                tuple_(*key_columns).in_(plain_keys),
            )
            with engine.connect() as conn:
                rows.extend(conn.execute(query).all())

        null_keys = [tup for tup in chunk if any(val is None for val in tup)]
        if null_keys:
            # 构建 OR 条件：(k1 IS NULL AND k2=?) OR ...
            or_parts = []
            for tup in null_keys:
                and_parts: list[Any] = [sa_table.c._trashed.is_(False)]
                for c, val in zip(effective_cols, tup, strict=True):
                    db_col = sa_table.c[col_map[c]]
                    if val is None:
                        and_parts.append(db_col.is_(None))
                    else:
                        and_parts.append(db_col == val)
                or_parts.append(and_(*and_parts))
            query = select(sa_table.c.id, *[sa_table.c[col_map[c]] for c in effective_cols]).where(or_(*or_parts))
            with engine.connect() as conn:
                rows.extend(conn.execute(query).all())

        # 按 key 分组
        grouped: dict[tuple[Any, ...], list[int]] = defaultdict(list)
        for r in rows:
            row_id = int(r[0])
            key_tup = tuple(r[j + 1] for j in range(len(effective_cols)))
            grouped[key_tup].append(row_id)

        for key_tup, ids in grouped.items():
            if len(ids) > 1:
                conflict_map[key_tup] = len(ids)
            exact_map[key_tup] = min(ids)

    return exact_map, conflict_map


def month_bounds(month: str) -> tuple[date, date]:
    """把 ``YYYY-MM`` 解析为 [当月1日, 次月1日) 的日期区间（ADR 0136）.

    Raises:
        ValueError: 格式不是 ``YYYY-MM`` 或月份不在 1..12。
    """
    if not isinstance(month, str) or len(month) != 7 or month[4] != "-":
        raise ValueError(f"月份格式应为 YYYY-MM: {month!r}")
    try:
        year = int(month[:4])
        month_num = int(month[5:])
    except ValueError as exc:
        raise ValueError(f"月份格式应为 YYYY-MM: {month!r}") from exc
    if not 1 <= month_num <= 12:
        raise ValueError(f"月份超出范围 1..12: {month!r}")
    start = date(year, month_num, 1)
    end = date(year + 1, 1, 1) if month_num == 12 else date(year, month_num + 1, 1)
    return start, end


def find_month_key_rows(
    engine: Any,
    table: DataTable,
    row_field: str,
    row_value: str,
    month_field: str,
    month_start: date,
    month_end: date,
) -> list[int]:
    """按（对象, 月份区间）查已有行 id，供评分矩阵 upsert 判重（ADR 0136）.

    月份按 [month_start, month_end) 匹配，兼容历史数据里存当月任意一天的行；
    只查未删除行；返回 id 升序，调用方据此判定 0 / 1 / N。
    """
    fields = {f.name: f for f in table.fields if not f.trashed}
    row_def = fields.get(row_field)
    month_def = fields.get(month_field)
    if row_def is None or month_def is None:
        return []
    sa_table = _get_sa_table(engine, table)
    row_col_name = row_def.db_column_name
    month_col_name = month_def.db_column_name
    if row_col_name not in sa_table.c or month_col_name not in sa_table.c:
        return []
    stmt = (
        select(sa_table.c.id)
        .where(
            sa_table.c._trashed.is_(False),
            sa_table.c[row_col_name] == row_value,
            sa_table.c[month_col_name] >= month_start,
            sa_table.c[month_col_name] < month_end,
        )
        .order_by(sa_table.c.id)
    )
    with engine.connect() as conn:
        return [int(r[0]) for r in conn.execute(stmt)]


def bulk_update_rows(
    engine: Any,
    table: DataTable,
    updates: list[dict[str, Any]],
    db: Any = None,
    *,
    user: Any = None,
    reuse_normalized: bool = False,
    skip_invalid: bool = False,
) -> int:
    """批量单行更新 — 每条 row_id 对应独立 values（upsert 分流时用）.

    与 bulk_update 不同：bulk_update 是 "N 行共用一组 values"，这里是 "N 行各有自己的 values"。
    批量导入场景不逐条记 audit log（避免海量 audit 行）。返回成功更新的行数。

    ``reuse_normalized=True``（ADR 0037 / 原 0040 D5）：``updates`` 条目可带 ``normalized``
    （校验阶段产出的 db_column → 已校验值），命中时跳过二次逐格校验；未命中的
    字段仍按原语义校验。仅数据同步等已校验链路打开，导入默认路径不变。
    """
    if not updates:
        return 0

    ensure_row_version_column(engine, table)
    sa_table = _get_sa_table(engine, table)
    row_scope = _build_row_scope_where(table, sa_table, db, user)
    total = 0

    # 批级预编译归一化计划（ADR 0037 / 原 0040 D5）：字段表 / 自动填充规格只解析一次
    plan = _build_normalize_plan(table, for_update=True)
    prepared: list[tuple[int, dict[str, Any], list[tuple[Any, list[int]]]]] = []
    for item in updates:
        values = item.get("values") or {}
        row_id = item.get("row_id")
        if row_id is None or not values:
            continue
        validated = item.get("normalized") if reuse_normalized else None
        try:
            normalized, link_values = _normalize_row_with_plan(
                plan, values, validated if isinstance(validated, dict) else None, for_update=True
            )
        except ValueError:
            if not skip_invalid:
                raise
            logger.warning("批量更新跳过校验失败的行: table=%s row_id=%s", table.name, row_id, exc_info=True)
            continue
        prepared.append((int(row_id), normalized, link_values))

    # 总事务前预校验所有待更新行的 link 目标存在 + 必填/唯一约束，避免部分行已提交但 link 失败
    if db is not None:
        for _row_id, _normalized, link_values in prepared:
            for field, ids in link_values:
                if ids:
                    ensure_link_targets_exist(engine, field, ids, db)

    # link 必填/唯一约束校验：排除各自行自身，batch_signatures 捕获批内多行互撞
    batch_sigs: dict[int, set[tuple[int, ...]]] = {}
    for row_id, _normalized, link_values in prepared:
        validate_link_write(engine, link_values, exclude_row_ids=(row_id,), batch_signatures=batch_sigs)

    # 无 link 的行按「归一列集合」签名分组走 executemany（逐行 UPDATE → 分组批量）；
    # 含 link 的行保留逐行写（link 关联表需按行 id 写入）。
    simple_groups: dict[tuple[str, ...], list[tuple[int, dict[str, Any]]]] = defaultdict(list)
    db_to_name = {f.db_column_name: f.name for f in table.active_fields()}
    touched: set[int] = set()
    changed_names: set[str] = set()
    with _write_conn(engine, db) as conn:
        for row_id, normalized, link_values in prepared:
            if not normalized and not link_values:
                continue
            if not link_values:
                simple_groups[tuple(sorted(normalized))].append((row_id, normalized))
                changed_names.update(db_to_name[col] for col in normalized if col in db_to_name)
                touched.add(row_id)
                continue
            # 构造带行级权限的 WHERE 条件
            row_where: list[Any] = [sa_table.c.id == row_id, sa_table.c._trashed.is_(False)]
            if row_scope is not None:
                row_where.append(row_scope)
            # 物理列更新（版本自增，ADR 0140 I2）
            bump = {"_rev": sa_table.c._rev + 1}
            if normalized:
                result = conn.execute(sa_table.update().where(*row_where).values(**{**normalized, **bump}))
                if result.rowcount == 0:
                    # 行不存在、被软删或被行级权限过滤，跳过
                    continue
                total += 1
            else:
                # 只有 link 值：同样要自增版本
                result = conn.execute(sa_table.update().where(*row_where).values(**bump))
                if result.rowcount == 0:
                    continue
                total += 1
            # link 同步（复用外层 conn，避免嵌套 engine.begin 破坏事务隔离）
            for field, target_ids in link_values:
                set_links(engine, field, row_id, target_ids, db=db, conn=conn)
            changed_names.update(db_to_name[col] for col in normalized if col in db_to_name)
            touched.add(row_id)

        for columns, group in simple_groups.items():
            if row_scope is not None:
                # 行级权限条件可能含 expanding 参数（in / not_in），executemany 不支持
                # （SQLAlchemy: 'expanding' parameters can't be used with executemany）；
                # 带权限时退回逐行 UPDATE，过滤语义与计数口径不变。
                for row_id, values in group:
                    statement = (
                        sa_table.update()
                        .where(sa_table.c.id == row_id, sa_table.c._trashed.is_(False), row_scope)
                        .values({**{column: values[column] for column in columns}, "_rev": sa_table.c._rev + 1})
                    )
                    total += max(int(conn.execute(statement).rowcount or 0), 0)
                continue
            row_where = [sa_table.c.id == bindparam("_rid"), sa_table.c._trashed.is_(False)]
            statement = (
                sa_table.update()
                .where(*row_where)
                .values({**{column: bindparam(column) for column in columns}, "_rev": sa_table.c._rev + 1})
            )
            params = [{"_rid": row_id, **values} for row_id, values in group]
            result = conn.execute(statement, params)
            total += max(int(result.rowcount or 0), 0)

        if touched and db is not None:
            # ADR 0131：批量逐行更新后统一重算冗余列，并级联源字段变更
            sync_lookup_columns(engine, table, touched, db=db, conn=conn)
            resync_lookup_consumers(engine, table, touched, db=db, conn=conn, changed_field_names=changed_names)

    _invalidate_search_cache(table)
    return total


def _invalidate_search_cache(table: Any) -> None:
    """批量写不逐行记 audit，主动失效该工作区的读缓存（best-effort）.

    单行 CRUD 走 ``log_action → record_event`` 已自动失效；批量导入 / 数据同步
    不写 audit，需要在这里补一次（ADR 0012 / 原 0015）。ADR 0046 起记录列表 / 计数 /
    工作区统计缓存也挂在同一前缀下，一并失效，避免翻页读到旧行数。
    """
    try:
        from cndb.core.cache import cache_key, list_cache, search_cache

        workspace_id = getattr(table, "workspace_id", None)
        if workspace_id is not None:
            search_cache.clear(cache_key("search", workspace_id))
            list_cache.clear(cache_key("records", workspace_id))
            list_cache.clear(cache_key("tables", workspace_id))
            list_cache.clear(cache_key("workspace-stats", workspace_id))
    except Exception:  # pragma: no cover - 缓存失效失败不影响写入
        pass


__all__ = [
    "AGGREGATE_FUNCS",
    "AGGREGATE_MAX_ROWS",
    "aggregate_rows",
    "bulk_create",
    "bulk_delete",
    "bulk_update",
    "bulk_update_rows",
    "count_rows",
    "create_row",
    "delete_row",
    "find_month_key_rows",
    "find_rows_by_key",
    "get_row",
    "list_rows",
    "month_bounds",
    "parse_if_match",
    "purge_rows",
    "restore_row",
    "restore_rows",
    "row_etag",
    "trash_row",
    "trash_rows",
    "update_row",
]


# ── AGGREGATE（需求 0147）─────────────────────────────

#: 聚合扫描行数上限：超限要求调用方收窄筛选（分页 / 全表统计都走这里）
AGGREGATE_MAX_ROWS = 500_000

#: 支持的聚合算子（null 语义：sum/avg/min/max 只算非空，count 计非空值，distinct 计去重值）
AGGREGATE_FUNCS = ("count", "sum", "avg", "min", "max", "distinct")


def aggregate_rows(
    engine: Any,
    table: DataTable,
    *,
    group_by: list[str] | None = None,
    metrics: list[dict[str, Any]] | None = None,
    filters: list[dict[str, Any]] | None = None,
    filter_logic: str = "AND",
    order_by: dict[str, Any] | None = None,
    limit: int = 100,
    db: Any = None,
    user: Any = None,
    max_rows: int = AGGREGATE_MAX_ROWS,
) -> dict[str, Any]:
    """服务端聚合 / 分组（下推 SQL），返回 ``{rows, total_groups}``.

    - 行级权限（读范围）与软删过滤与 ``list_rows`` 同一份 WHERE；
    - group_by / metric 只接受**有物理列**的字段（lookup / formula 等 → ValueError）；
    - 先 COUNT 基础命中行数，超过 ``max_rows`` → ValueError（要求收窄筛选）。
    """
    sa_table = _get_sa_table(engine, table)
    fields = {f.name: f for f in table.active_fields()}

    def _column_of(name: str) -> Any:
        field = fields.get(name)
        if field is None:
            raise ValueError(f"聚合字段不存在: {name}")
        ft = default_registry.get(field.field_type)
        if ft is None or not ft.has_physical_column:
            raise ValueError(
                f"字段「{name}」没有物理列（lookup / formula 等），不能用于聚合；请先在字段管理里改用普通字段"
            )
        return sa_table.c.get(field.db_column_name)

    group_columns = [(_column_of(name), name) for name in (group_by or [])]

    metric_specs: list[tuple[str, Any, str]] = []
    for raw in metrics or []:
        spec: dict[str, Any] = raw if isinstance(raw, dict) else {}
        agg = str(spec.get("agg") or "count").lower()
        if agg not in AGGREGATE_FUNCS:
            raise ValueError(f"不支持的聚合方式: {agg}")
        field_name = spec.get("field")
        alias = str(spec.get("alias") or (f"{agg}_{field_name}" if field_name else agg))
        if not field_name:
            if agg != "count":
                raise ValueError(f"聚合 {agg} 需要指定字段")
            metric_specs.append((alias, func.count(), agg))
            continue
        column = _column_of(str(field_name))
        if agg == "count":
            metric_specs.append((alias, func.count(column), agg))
        elif agg == "distinct":
            metric_specs.append((alias, func.count(func.distinct(column)), agg))
        else:
            metric_specs.append((alias, getattr(func, agg)(column), agg))

    if not metric_specs and not group_columns:
        raise ValueError("至少需要一个聚合指标或分组字段")

    plan = _build_query_plan(
        table,
        sa_table,
        filters=filters,
        filter_logic=filter_logic,
        sorts=None,
        include_trashed=False,
        db=db,
        user=user,
    )
    if plan.needs_post:
        raise ValueError("含 lookup 字段的筛选不支持服务端聚合，请改用普通字段筛选")

    with engine.connect() as conn:
        count_stmt = select(func.count(sa_table.c.id))
        if plan.final_where:
            count_stmt = count_stmt.where(*plan.final_where)
        matched = int(conn.execute(count_stmt).scalar() or 0)
        if matched > max_rows:
            raise ValueError(
                f"本次聚合命中 {matched} 行，超过上限 {max_rows} 行（AGGREGATE_MAX_ROWS），"
                "请补充普通字段筛选缩小范围后重试"
            )

        selected = [column for column, _name in group_columns] + [
            metric_func.label(alias) for alias, metric_func, _agg in metric_specs
        ]
        stmt = select(*selected)
        if plan.final_where:
            stmt = stmt.where(*plan.final_where)
        if group_columns:
            stmt = stmt.group_by(*[column for column, _name in group_columns])

        order_clause = _aggregate_order_clause(order_by, group_columns, metric_specs)
        if order_clause is not None:
            stmt = stmt.order_by(order_clause)
        stmt = stmt.limit(max(int(limit), 1))
        raw_rows = conn.execute(stmt).all()

        groups_stmt = (
            select(func.count()).select_from(
                select(*[column for column, _name in group_columns])
                .where(*plan.final_where)
                .group_by(*[column for column, _name in group_columns])
                .subquery()
            )
            if group_columns
            else None
        )
        total_groups = (
            int(conn.execute(groups_stmt).scalar() or 0) if groups_stmt is not None else (1 if matched else 0)
        )

    rows: list[dict[str, Any]] = []
    for raw in raw_rows:
        group_values = {name: raw[index] for index, (_column, name) in enumerate(group_columns)}
        metric_values = {alias: raw[len(group_columns) + index] for index, (alias, _f, _agg) in enumerate(metric_specs)}
        rows.append({"group": group_values, "metrics": metric_values})

    return {
        "rows": rows,
        "total_groups": total_groups,
        "matched_rows": matched,
        "group_by": [name for _column, name in group_columns],
        "metrics": [
            {"alias": alias, "agg": agg, "field": spec.get("field")}
            for (alias, _f, agg), spec in zip(metric_specs, metrics or [], strict=False)
        ],
    }


def _aggregate_order_clause(
    order_by: dict[str, Any] | None,
    group_columns: list[tuple[Any, str]],
    metric_specs: list[tuple[str, Any, str]],
) -> Any | None:
    """把 ``order_by`` 映射成 SQL 排序子句（按分组键或聚合结果）."""
    if not isinstance(order_by, dict):
        return None
    by = str(order_by.get("by") or "group")
    direction = str(order_by.get("direction") or "asc").lower()
    index = int(order_by.get("index") or 0)
    if by == "group":
        if index >= len(group_columns):
            raise ValueError("order_by.index 超出分组字段范围")
        target: Any = group_columns[index][0]
    else:
        if index >= len(metric_specs):
            raise ValueError("order_by.index 超出聚合指标范围")
        target = metric_specs[index][1]
    return target.desc() if direction == "desc" else target.asc()
