"""引用查找字段（lookup）的实时值解析.

语义：lookup 字段通过本表的 link 字段（外键角色）关联到源表行，
读取源表某字段的值 —— 类似 SQL 多表关联后的投影列。

- 值实时查询、只读、不落物理列，源表更新零同步成本；
- link 字段 multiple=True 时输出聚合列表，否则输出首个关联行的值（无关联为 None）；
- 源字段/link 字段缺失（被删/进回收站/config.broken）时回退 None，不抛错。
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import nullcontext
from typing import TYPE_CHECKING, Any

from cndb.plugins.tables.models import DataField, DataTable

if TYPE_CHECKING:
    from sqlalchemy.engine import Connection, Engine
    from sqlalchemy.orm import Session

from sqlalchemy import select

from cndb.plugins.tables.services.core.links import load_links

logger = logging.getLogger(__name__)

LOOKUP_FIELD_TYPE = "lookup"


def is_lookup_field(field: DataField) -> bool:
    """判断字段是否为引用查找字段."""
    return field.field_type == LOOKUP_FIELD_TYPE


def lookup_fields(table: DataTable) -> list[DataField]:
    """返回表中全部未回收的 lookup 字段."""
    return [f for f in table.active_fields() if is_lookup_field(f)]


def _dependent_lookups(db: Session, source_field_id: int) -> list[DataField]:
    """返回全库引用了 source_field_id 的未回收 lookup 字段（跨表）."""
    candidates = (
        db.query(DataField)
        .filter(DataField.field_type == LOOKUP_FIELD_TYPE, DataField.trashed == False)  # noqa: E712
        .all()
    )
    return [f for f in candidates if (f.config or {}).get("source_field_id") == source_field_id]


def mark_dependent_lookups_broken(db: Session, source_field_id: int) -> int:
    """把引用了某源字段的全部 lookup 字段标记为 broken（源字段被删除时调用）.

    Returns:
        被标记的 lookup 字段数量.
    """
    marked = 0
    affected: list[DataField] = []
    for f in _dependent_lookups(db, source_field_id):
        config = f.config or {}
        if config.get("broken"):
            continue
        new_config = dict(config)
        new_config["broken"] = True
        f.config = new_config
        affected.append(f)
        marked += 1
    if marked:
        db.commit()
        logger.info("[lookups] 源字段 %d 失效，已标记 %d 个 lookup 字段为 broken", source_field_id, marked)
        _resync_after_config_change(db, affected)
    return marked


def sync_dependent_lookups_on_source_type_change(db: Session, source_field: DataField) -> int:
    """源字段类型变更后，同步所有引用它的 lookup 字段（跨表）.

    语义（与"引用字段跟随源字段类型"约定对齐）：
    - 新类型占用物理列（text/select/number 等）→ 值仍可读：刷新
      ``config.source_field_type`` 并清除 ``config.broken``（类型来回切换后自愈）；
    - 新类型无物理列（link/lookup）→ 值不可读：刷新类型并标记 ``broken``，
      读取回退 None，不抛错；
    - 仅刷新 ``source_field_id`` 匹配的 lookup，且仅写入确有变化的字段。

    Args:
        db: SQLAlchemy Session（本函数内 commit）.
        source_field: 已持久化的源字段（其 ``field_type`` 为最新类型）.

    Returns:
        实际发生 config 变更的 lookup 字段数量.
    """
    from cndb.plugins.tables.field_types import default_registry

    ft = default_registry.get(source_field.field_type)
    readable = ft is not None and ft.has_physical_column
    synced = 0
    affected: list[DataField] = []
    for f in _dependent_lookups(db, source_field.id):
        config = f.config or {}
        desired_type = source_field.field_type
        desired_broken = not readable
        if config.get("source_field_type") == desired_type and bool(config.get("broken")) == desired_broken:
            continue
        new_config = dict(config)
        new_config["source_field_type"] = desired_type
        new_config["broken"] = desired_broken
        f.config = new_config
        affected.append(f)
        synced += 1
    if synced:
        db.commit()
        logger.info(
            "[lookups] 源字段 %d 类型改为 %s，已同步 %d 个 lookup 字段（broken=%s）",
            source_field.id,
            source_field.field_type,
            synced,
            not readable,
        )
        _resync_after_config_change(db, affected)
    return synced


def _resync_after_config_change(db: Session, fields: list[DataField]) -> None:
    """源字段 / lookup 配置变化后重算冗余列（ADR 0131）；失败不阻塞主流程."""
    from cndb.plugins.tables.services.core.lookup_sync import resync_lookup_fields

    try:
        resync_lookup_fields(db.get_bind().engine, db, fields)
    except Exception:  # pragma: no cover - 回填失败时读取仍可用（下推值可能滞后）
        logger.warning("[lookups] lookup 冗余列重算失败，请在空闲时执行回填", exc_info=True)


def attach_lookup_values(
    engine: Engine,
    table: DataTable,
    rows: list[dict[str, Any]],
    db: Session | None = None,
    conn: Connection | None = None,
    links_cache: dict[int, dict[int, list[int]]] | None = None,
) -> list[dict[str, Any]]:
    """为行响应附加 lookup 字段的实时解析值；无 lookup 字段或空结果时原样返回.

    db 为 None 时无法解析源表元数据，lookup 字段回退 None。
    所有 lookup 字段的读取共用一个连接（``conn`` 传入则复用调用方的，否则本函数自开）。
    ``links_cache`` 复用同一请求内已加载的关联映射（与 attach_links 共享）。
    """
    fields = lookup_fields(table)
    if not fields or not rows or db is None:
        return rows

    row_ids = [int(row["id"]) for row in rows]
    with nullcontext(conn) if conn is not None else engine.connect() as active:
        for field in fields:
            config = field.config or {}
            values_by_row = _resolve_lookup_values(
                engine, db, table, config, row_ids, conn=active, links_cache=links_cache
            )
            for row in rows:
                row[str(field.name)] = values_by_row.get(int(row["id"]))
    return rows


def _resolve_lookup_values(
    engine: Engine,
    db: Session,
    table: DataTable,
    config: dict[str, Any],
    row_ids: list[int],
    conn: Connection | None = None,
    links_cache: dict[int, dict[int, list[int]]] | None = None,
) -> dict[int, Any]:
    """解析一批行的 lookup 值：row_id -> 聚合列表 / 标量 / None."""
    # 失效回退：config.broken 或配置缺失
    if config.get("broken"):
        return {}

    link_field = _find_link_field(table, config.get("via_link_field_id"))
    source_field = _find_source_field(db, config)
    if link_field is None or source_field is None:
        return {}

    multiple = bool((link_field.config or {}).get("multiple", True))
    mapping = links_cache.get(link_field.id) if links_cache is not None else None
    if mapping is None:
        mapping = load_links(engine, link_field, row_ids, conn=conn)
        if links_cache is not None:
            links_cache[link_field.id] = mapping
    if not mapping:
        return {}

    all_targets = [tid for ids in mapping.values() for tid in ids]
    source_values = _read_source_values(engine, source_field, all_targets, conn=conn)
    if source_values is None:
        return {}

    result: dict[int, Any] = {}
    for row_id in row_ids:
        target_ids = mapping.get(row_id, [])
        values = [source_values[tid] for tid in target_ids if tid in source_values]
        if multiple:
            result[row_id] = values
        else:
            result[row_id] = values[0] if values else None
    return result


def lookup_field_names(table: DataTable) -> set[str]:
    """返回表中全部未回收 lookup 字段的名称集合（用户可见名）."""
    return {f.name for f in lookup_fields(table)}


_GROUP_KEYS = ("__or__", "__and__", "__query_or__")


def _group_items(value: Any) -> list[dict[str, Any]]:
    """把嵌套分组的值归一为标准条件列表（支持 list 或 dict 形式）."""
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, dict):
        items: list[dict[str, Any]] = []
        for key, val in value.items():
            if key in ("__or__", "__and__"):
                items.append({key: val})
            elif isinstance(val, dict) and "op" in val and "value" in val:
                items.append({"field_name": key, **val})
            else:
                items.append({"field_name": key, "op": "=", "value": val})
        return items
    return []


def _contains_lookup(names: set[str], value: Any) -> bool:
    """递归判断条件子树中是否含 lookup 字段条件."""
    for item in _group_items(value):
        for group_key in _GROUP_KEYS:
            if group_key in item:
                if _contains_lookup(names, item[group_key]):
                    return True
                break
        else:
            if (item.get("field_name") or item.get("field")) in names:
                return True
    return False


def split_lookup_filters(
    table: DataTable,
    filters: Any,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """把过滤条件拆为 (SQL 端条件, lookup 内存条件).

    递归处理：含 lookup 条件的嵌套分组（__or__/__and__）整体留在内存侧
    （含组内物理列条件，由 match_row_filters 统一求值）；纯物理条件的
    子树留在 SQL 端下推。
    filters 为 None 或 dict 时原样交给 SQL 端（由调用方归一）。
    """
    if not isinstance(filters, list) or not filters:
        return filters, []
    names = lookup_field_names(table)
    if not names:
        return filters, []
    sql_items: list[dict[str, Any]] = []
    lookup_items: list[dict[str, Any]] = []
    for item in filters:
        if not isinstance(item, dict):
            sql_items.append(item)
            continue
        for group_key in _GROUP_KEYS:
            if group_key in item:
                (lookup_items if _contains_lookup(names, item[group_key]) else sql_items).append(item)
                break
        else:
            field_name = item.get("field_name") or item.get("field")
            if field_name in names:
                lookup_items.append(item)
            else:
                sql_items.append(item)
    return sql_items, lookup_items


def match_lookup_value(value: Any, op: str, expected: Any) -> bool:
    """对已解析的 lookup 行值做内存条件匹配.

    行值可能是聚合列表（multiple link）、标量或 None（无关联）。
    """
    op = (op or "=").lower()
    vals: list[Any] = value if isinstance(value, list) else [value] if value is not None else []

    if op in ("is_empty", "is_null"):
        return not vals
    if op in ("is_not_empty", "is_not_null"):
        return bool(vals)
    if op in ("=", "eq"):
        return value == expected
    if op in ("!=", "neq"):
        return value != expected
    if op == "in":
        return value in list(expected or [])
    if op == "not_in":
        return value not in list(expected or [])
    if op == "contains":
        return any(str(expected) in str(v) for v in vals)
    if op == "starts_with":
        return any(str(v).startswith(str(expected)) for v in vals)
    if op == "ends_with":
        return any(str(v).endswith(str(expected)) for v in vals)
    if op == "contains_any":
        return any(v in list(expected or []) for v in vals)
    if op == "contains_all":
        return all(e in vals for e in (expected or []))
    if op == ">":
        return any(v is not None and v > expected for v in vals)
    if op == ">=":
        return any(v is not None and v >= expected for v in vals)
    if op == "<":
        return any(v is not None and v < expected for v in vals)
    if op == "<=":
        return any(v is not None and v <= expected for v in vals)
    logger.warning("lookup 过滤不支持操作符 %s，按不匹配处理", op)
    return False


def _match_physical_value(value: Any, op: str, expected: Any) -> bool:
    """对物理列行值做内存条件匹配（语义与 query._build_condition 的 SQL 端一致）.

    类型不可直接比较时回退字符串比较；无法求值的操作符按不匹配处理。
    """
    op = (op or "=").lower()
    if op in ("is_empty",):
        return value is None or value == ""
    if op in ("is_not_empty",):
        return not (value is None or value == "")
    if op in ("is_null",):
        return value is None
    if op in ("is_not_null",):
        return value is not None
    if value is None:
        return False
    if op in ("=", "eq"):
        return value == expected
    if op in ("!=", "neq"):
        return value != expected
    if op == "in":
        return value in list(expected or [])
    if op == "not_in":
        return value not in list(expected or [])
    if op == "contains":
        return str(expected) in str(value)
    if op == "starts_with":
        return str(value).startswith(str(expected))
    if op == "ends_with":
        return str(value).endswith(str(expected))
    if op == "contains_any":
        return any(str(v) in str(value) for v in (expected or []))
    if op == "contains_all":
        return all(str(v) in str(value) for v in (expected or []))
    if op in (">", ">=", "<", "<="):
        try:
            if op == ">":
                return value > expected
            if op == ">=":
                return value >= expected
            if op == "<":
                return value < expected
            return value <= expected
        except TypeError:
            try:
                s1, s2 = str(value), str(expected)
                return s1 > s2 if op == ">" else s1 >= s2 if op == ">=" else s1 < s2 if op == "<" else s1 <= s2
            except Exception:  # 防御性：无法比较即不匹配
                return False
    if op in ("between", "date_range"):
        if not isinstance(expected, (list, tuple)) or len(expected) != 2:
            return False
        start_val, end_val = expected
        return _match_physical_value(value, ">=", start_val) and _match_physical_value(value, "<=", end_val)
    logger.warning("内存过滤不支持操作符 %s，按不匹配处理", op)
    return False


def _match_link_value(value: Any, op: str, expected: Any) -> bool:
    """对 attach 后的 link 行值（[{id, value}] 摘要列表）做内存条件匹配."""
    op = (op or "=").lower()
    ids: list[Any] = (
        [d.get("id") for d in value if isinstance(d, dict) and d.get("id") is not None]
        if isinstance(value, list)
        else []
    )
    if op in ("is_null", "is_empty"):
        return not ids
    if op in ("is_not_null", "is_not_empty"):
        return bool(ids)
    if op in ("has_any",):
        try:
            id_set = {int(i) for i in ids}
            return any(int(t) in id_set for t in (expected or []))
        except (TypeError, ValueError):
            return False
    if op in ("has_all",):
        try:
            id_set = {int(i) for i in ids}
            return all(int(t) in id_set for t in (expected or []))
        except (TypeError, ValueError):
            return False
    logger.warning("link 字段内存过滤不支持操作符 %s，按不匹配处理", op)
    return False


def build_row_filter_matcher(
    table: DataTable,
    filters: Any,
    logic: str = "AND",
) -> Callable[[dict[str, Any]], bool]:
    """预计算字段分类，返回可复用的行过滤判定函数.

    批量内存过滤（lookup 条件走 needs_post 时）会在一批行上反复求值，
    字段分类（lookup / link 名称集合）与嵌套分组解析只做一次，
    避免每行重复扫描 active_fields。
    """
    names = lookup_field_names(table)
    link_names = {f.name for f in table.active_fields() if f.field_type == "link"}

    def _eval(items: list[dict[str, Any]], group_logic: str, row: dict[str, Any]) -> bool:
        all_mode = str(group_logic).upper() != "OR"
        results: list[bool] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            for group_key, group_logic_key in (("__or__", "OR"), ("__and__", "AND"), ("__query_or__", "OR")):
                if group_key in item:
                    results.append(_eval(_group_items(item[group_key]), group_logic_key, row))
                    break
            else:
                field_name = item.get("field_name") or item.get("field")
                op = str(item.get("op") or item.get("operator") or "=")
                expected = item.get("value")
                if field_name in names:
                    results.append(match_lookup_value(row.get(str(field_name)), op, expected))
                elif field_name in link_names:
                    results.append(_match_link_value(row.get(str(field_name)), op, expected))
                else:
                    results.append(_match_physical_value(row.get(str(field_name)), op, expected))
        if not results:
            return True
        return all(results) if all_mode else any(results)

    grouped = _group_items(filters) if not isinstance(filters, list) else [i for i in filters if isinstance(i, dict)]

    def _match_row(row: dict[str, Any]) -> bool:
        return _eval(grouped, logic, row)

    return _match_row


def match_row_filters(
    table: DataTable,
    row: dict[str, Any],
    filters: Any,
    logic: str = "AND",
) -> bool:
    """对已 attach 的行递归求值过滤条件（lookup / 物理列 / link 混合，支持嵌套分组）.

    语义与 SQL 端编译（query.compile_filters）对齐：
    - lookup 叶子走 match_lookup_value（聚合列表语义）；
    - 物理列叶子走 _match_physical_value；
    - link 叶子走 _match_link_value（is_null/has_any/has_all）；
    - __or__ / __and__ / __query_or__ 嵌套分组递归求值。
    """
    return build_row_filter_matcher(table, filters, logic)(row)


def _lookup_sort_rank(value: Any, is_desc: bool = False) -> Any:
    """把 lookup 行值转为排序键：None 恒最后；列表按方向取极值（asc 取最小、desc 取最大）."""
    if value is None:
        return None
    if isinstance(value, list):
        if not value:
            return None
        return max(value, key=str) if is_desc else min(value, key=str)
    return value


def sort_rows_in_memory(
    rows: list[dict[str, Any]],
    sorts: list[dict[str, str]],
    specs: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """按 sorts 列表顺序对已解析行做内存排序（物理列与 lookup 字段通用）.

    ``specs`` 是字段名 → 行级比较器（``sort_keys.build_sort_specs``）：自动编号
    文本 / 引用 / 关联字段按统一排序键比较（需求 0260）；未命中的字段沿用
    既有比较（None 恒最后、类型不可比时回退字符串）。
    """
    import functools

    specs = specs or {}
    specs_list: list[tuple[str, bool]] = []
    for s in sorts or []:
        if not isinstance(s, dict):
            continue
        field_name = s.get("field_name") or s.get("field")
        if not field_name:
            continue
        direction = (s.get("direction") or s.get("dir") or "asc").lower()
        specs_list.append((field_name, direction == "desc"))
    if not specs_list:
        return rows

    def _cmp(r1: dict[str, Any], r2: dict[str, Any]) -> int:
        for field_name, is_desc in specs_list:
            spec = specs.get(field_name)
            if spec is not None:
                c = spec.compare_rows(r1.get(field_name), r2.get(field_name), is_desc)
                if c:
                    return c
                continue
            k1 = _lookup_sort_rank(r1.get(field_name), is_desc)
            k2 = _lookup_sort_rank(r2.get(field_name), is_desc)
            if k1 is None and k2 is None:
                continue
            if k1 is None:
                return 1  # None 恒最后，不随方向反转
            if k2 is None:
                return -1
            if k1 == k2:
                continue
            try:
                c = -1 if k1 < k2 else 1
            except TypeError:
                c = -1 if str(k1) < str(k2) else 1
            return -c if is_desc else c
        return 0

    return sorted(rows, key=functools.cmp_to_key(_cmp))


def _find_link_field(table: DataTable, via_link_field_id: Any) -> DataField | None:
    """在本表中查找 via_link_field_id 对应的未回收 link 字段."""
    if not isinstance(via_link_field_id, int):
        return None
    return next(
        (f for f in table.active_fields() if f.id == via_link_field_id and f.field_type == "link"),
        None,
    )


def _find_source_field(db: Session, config: dict[str, Any]) -> DataField | None:
    """解析 config 指向的源字段（不存在或已回收返回 None）."""
    source_field_id = config.get("source_field_id")
    if not isinstance(source_field_id, int):
        return None
    f = db.get(DataField, source_field_id)
    if f is None or f.trashed:
        return None
    return f


def _read_source_values(
    engine: Engine,
    source_field: DataField,
    target_row_ids: list[int],
    conn: Connection | None = None,
) -> dict[int, Any] | None:
    """从源物理表批量读取字段值：源行 id -> 值；物理表 / 字段缺失时返回 None.

    走 ``get_reflected_table`` 的 engine 级缓存（DDL 变更会主动失效），
    避免每个 lookup 字段每次请求都用 ``inspect(engine)`` 额外开 3 个连接做存在性检查。
    """
    from cndb.plugins.tables.services.core.ddl import get_reflected_table

    source_table = source_field.table
    if source_table is None:
        return None
    try:
        sa_table = get_reflected_table(engine, source_table.db_table_name)
    except RuntimeError:
        return None
    col = sa_table.c.get(source_field.db_column_name)
    if col is None:
        return None
    # 软删目标行与"不存在"同口径（ADR 0139 C6 / I2）：link 摘要与 lookup 显示值都不再指向它，
    # 否则行进回收站后消费方仍显示旧值，与按 `_lk_*` 下推的过滤 / 排序 / COUNT 互相矛盾。
    stmt = select(sa_table.c.id, col).where(sa_table.c.id.in_(list(target_row_ids)))
    if hasattr(sa_table.c, "_trashed"):
        stmt = stmt.where(sa_table.c._trashed.is_(False))
    with nullcontext(conn) if conn is not None else engine.connect() as active:
        rows = active.execute(stmt).all()
    return {int(r[0]): r[1] for r in rows}


__all__ = [
    "LOOKUP_FIELD_TYPE",
    "attach_lookup_values",
    "is_lookup_field",
    "lookup_field_names",
    "lookup_fields",
    "mark_dependent_lookups_broken",
    "match_lookup_value",
    "match_row_filters",
    "sort_rows_in_memory",
    "split_lookup_filters",
    "sync_dependent_lookups_on_source_type_change",
]
