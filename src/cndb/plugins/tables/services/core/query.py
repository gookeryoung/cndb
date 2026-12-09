"""查询编译 —— 把前端传来的 filter/sort 规则转为 SQLAlchemy where/order_by.

前端过滤条件格式：
[
    {"field_name": "age", "op": ">", "value": 18},
    {"field_name": "status", "op": "in", "value": ["active", "pending"]},
    {"field_name": "name", "op": "contains", "value": "张"},
]

filter_logic: "AND" | "OR" 控制多条件组合.

支持的操作符（op）：
- = / eq          等于
- != / neq        不等于
- > / gte / lt    比较
- in              值在列表中
- contains        文本包含
- starts_with     文本前缀
- ends_with       文本后缀
- is_empty        空值/空串
- is_not_empty    非空
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import String, Table, Text, and_, exists, false, func, or_, select, type_coerce
from sqlalchemy import column as sa_column
from sqlalchemy import table as sa_table_fn
from sqlalchemy.types import NullType

from cndb.plugins.tables.field_types import default_registry
from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core.lookup_columns import LOOKUP_SEP, lookup_column_names

logger = logging.getLogger(__name__)


# ── lookup 冗余列下推（ADR 0131）────────────────────


def _lookup_columns(sa_table: Table, field: DataField) -> tuple[Any, Any, Any] | None:
    """返回 (joined, first, max) 物理列；冗余列缺失（旧库未迁移）返回 None."""
    joined, first, max_col = lookup_column_names(field)
    cols = (sa_table.c.get(joined), sa_table.c.get(first), sa_table.c.get(max_col))
    if any(col is None for col in cols):
        return None
    return cols  # type: ignore[return-value]


def _lookup_multiple(table: DataTable, field: DataField) -> bool:
    """lookup 的 via link 字段是否多值（决定 joined 列的聚合语义）."""
    via_id = (field.config or {}).get("via_link_field_id")
    link = next((f for f in table.active_fields() if f.id == via_id), None)
    return bool(((link.config or {}) if link is not None else {}).get("multiple", True))


def _coerce_lookup_value(field: DataField, value: Any) -> Any:
    """按源字段类型归一筛选值（分段数字字符串 → 数字，与物理列下推口径一致）."""
    source_type = (field.config or {}).get("source_field_type")
    ft = default_registry.get(source_type) if source_type else None
    if ft is None:
        return value
    try:
        return ft.parse_query_value(value, {})
    except Exception:  # 防御性：归一失败按原值比较
        return value


def _escape_like(text: Any) -> str:
    """转义 LIKE 通配符（配合 escape='\\' 使用，避免 % / _ 被当作模式）."""
    return str(text).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _multi_element_equal(col: Any, text: str) -> Any:
    """多值拼接列中「存在某个元素恰好等于 text」的 SQL 条件."""
    escaped = _escape_like(text)
    sep = LOOKUP_SEP
    return or_(
        col == text,
        col.like(f"{escaped}{sep}%", escape="\\"),
        col.like(f"%{sep}{escaped}", escape="\\"),
        col.like(f"%{sep}{escaped}{sep}%", escape="\\"),
    )


def _compile_lookup_condition(
    table: DataTable,
    sa_table: Table,
    field: DataField,
    field_name: str,
    op: str,
    value: Any,
) -> Any:
    """把 lookup 条件编译为对冗余列的 SQL 条件（语义对齐旧内存实现）."""
    cols = _lookup_columns(sa_table, field)
    if cols is None:
        logger.warning("lookup 冗余列缺失，忽略过滤字段 %s（请执行迁移 / 回填）", field_name)
        return None
    joined, first, max_col = cols
    # BLOB 列的类型处理器只认 bytes；用 type_coerce 把比较 / 绑定侧改为无处理器类型，
    # 由 SQLite 按存储类做原生比较（不产生 CAST，排序 / 比较语义不变）
    joined = type_coerce(joined, NullType())
    first = type_coerce(first, NullType())
    max_col = type_coerce(max_col, NullType())
    multiple = _lookup_multiple(table, field)
    op_lower = (op or "=").lower()

    def _element_equals(text: str) -> Any:
        return _multi_element_equal(joined, text) if multiple else joined == text

    if op_lower in ("is_empty", "is_null"):
        if multiple:
            return or_(joined.is_(None), joined == "")
        return joined.is_(None)
    if op_lower in ("is_not_empty", "is_not_null"):
        if multiple:
            return and_(joined.isnot(None), joined != "")
        return joined.isnot(None)

    if op_lower in ("=", "eq"):
        if multiple and isinstance(value, (list, tuple)):
            # 多值 + 列表：与旧实现一致，按「关联顺序拼接后整体相等」比较
            return joined == LOOKUP_SEP.join(str(v) for v in value)
        if multiple:
            return _element_equals(str(value))
        return joined == _coerce_lookup_value(field, value)
    if op_lower in ("!=", "neq"):
        if multiple and isinstance(value, (list, tuple)):
            condition = joined != LOOKUP_SEP.join(str(v) for v in value)
        elif multiple:
            condition = ~_element_equals(str(value))
        else:
            condition = joined != _coerce_lookup_value(field, value)
        # Python 侧 None != x 为 True，SQL 的 NULL 比较为 NULL：显式补 NULL 分支
        return or_(joined.is_(None), condition)

    if op_lower == "in":
        values = list(value or [])
        if not values:
            return false()
        if multiple:
            return or_(*[_element_equals(str(v)) for v in values])
        return joined.in_([_coerce_lookup_value(field, v) for v in values])
    if op_lower == "not_in":
        values = list(value or [])
        if multiple:
            condition = ~or_(*[_element_equals(str(v)) for v in values]) if values else false()
            return or_(joined.is_(None), condition)
        if not values:
            return joined.isnot(None)
        return or_(joined.is_(None), ~joined.in_([_coerce_lookup_value(field, v) for v in values]))

    if op_lower == "contains":
        return joined.contains(str(value))
    if op_lower == "starts_with":
        text = str(value)
        if multiple:
            return or_(joined.startswith(text), joined.contains(f"{LOOKUP_SEP}{text}"))
        return joined.startswith(text)
    if op_lower == "ends_with":
        text = str(value)
        if multiple:
            return or_(joined.endswith(text), joined.contains(f"{text}{LOOKUP_SEP}"))
        return joined.endswith(text)
    if op_lower == "contains_any":
        values = list(value or [])
        if not values:
            return false()
        if multiple:
            return or_(*[_element_equals(str(v)) for v in values])
        return joined.in_([_coerce_lookup_value(field, v) for v in values])
    if op_lower == "contains_all":
        values = list(value or [])
        if not values:
            return false()
        return and_(*[_element_equals(str(v)) for v in values])

    if op_lower in (">", ">="):
        # 多值语义「任一元素满足」⟺ 最大值满足
        expected = _coerce_lookup_value(field, value)
        return max_col > expected if op_lower == ">" else max_col >= expected
    if op_lower in ("<", "<="):
        expected = _coerce_lookup_value(field, value)
        return first < expected if op_lower == "<" else first <= expected

    # 旧内存实现不支持 between/date_range 与未知操作符（恒不匹配），保持结果一致
    logger.warning("lookup 过滤不支持操作符 %s，按不匹配处理", op)
    return false()


# ── 操作符表 ──────────────────────────────────────────


def _is_link_field(table: DataTable, field_name: str) -> DataField | None:
    """若字段为 link 关联字段则返回字段对象，否则 None.

    仅 link 类型走 EXISTS 子查询路径；lookup 等其他无物理列类型
    由 records.list_rows 在 attach 后做内存过滤/排序。
    """
    field_map: dict[str, DataField] = {f.name: f for f in table.fields if not f.trashed}
    f = field_map.get(field_name)
    if f is None:
        return None
    if f.field_type == "link":
        return f
    return None


def _compile_link_condition(
    sa_table: Table,
    field: DataField,
    field_name: str,
    op: str,
    value: Any,
) -> Any:
    """编译关联字段的过滤条件为 EXISTS 子查询（is_null/has_any/has_all，其余拒绝）."""
    op_lower = op.lower()
    if op_lower not in ("is_null", "has_any", "has_all"):
        raise ValueError(f"关联字段仅支持 is_null/has_any/has_all 过滤: {field_name}")

    link_table = sa_table_fn(
        field.link_table_name,
        sa_column("row_id"),
        sa_column("target_row_id"),
    )
    exists_base = select(1).select_from(link_table).where(link_table.c.row_id == sa_table.c.id)

    if op_lower == "is_null":
        return ~exists(exists_base)

    ids = value
    ft = default_registry.get(field.field_type)
    if ft is not None:
        ids = ft.parse_query_value(value, field.config)
    if not isinstance(ids, (list, tuple)) or not ids:
        raise ValueError(f"has_any/has_all 的值必须是非空 id 集合: {field_name}")

    if op_lower == "has_any":
        return exists(exists_base.where(link_table.c.target_row_id.in_([int(i) for i in ids])))
    # has_all：逐 id EXISTS 后 AND 组合
    return and_(*[exists(exists_base.where(link_table.c.target_row_id == int(i))) for i in ids])


def _is_pure_date_string(value: Any) -> bool:
    """判断过滤值是否为纯日期字符串（'YYYY-MM-DD'，不含时间部分）.

    datetime 字段 + 纯日期值时需转换为整天范围，避免 '2026-09-28 14:30:00'
    这类带时间的存储值在字符串比较时无法命中 '2026-09-28'。
    """
    if not isinstance(value, str):
        return False
    import re as _re

    return bool(_re.fullmatch(r"\d{4}-\d{2}-\d{2}", value))


def _datetime_day_span(value: str) -> tuple[str, str]:
    """把纯日期字符串拆成当天的起止边界.

    返回 (day_start, next_day_start)，闭开区间 [day_start, next_day_start)
    对应当天的全部时刻。
    """
    from datetime import date, timedelta

    parts = value.split("-")
    d = date(int(parts[0]), int(parts[1]), int(parts[2]))
    next_day = d + timedelta(days=1)
    return f"{d.isoformat()} 00:00:00", f"{next_day.isoformat()} 00:00:00"


def _build_condition(
    table: DataTable,
    sa_table: Table,
    field_name: str,
    op: str,
    value: Any,
    *,
    engine: Any = None,
) -> Any:
    """把 {field_name, op, value} 转为 SQLAlchemy column expression.

    field_name 是用户可见名（DataField.name），内部映射到 db_column_name.

    ``engine`` 传入时顺手触发「过滤字段索引」判定（ADR 0221）：判定极快、
    非阻塞、失败静默，因此可以放在这条热路径上。
    """

    clause = _build_condition_clause(table, sa_table, field_name, op, value)
    if clause is not None and engine is not None:
        _maybe_index_for_filter(engine, table, field_name, op)
    return clause


def _maybe_index_for_filter(engine: Any, table: DataTable, field_name: str, op: str) -> None:
    """触发过滤字段索引判定（ADR 0221）；**任何异常都不得冒泡**.

    索引缺失只会让查询变慢，绝不能让查询失败 —— 这是本函数的唯一契约。
    """
    try:
        from cndb.plugins.tables.services.core.filter_index import maybe_schedule_index

        fields = {f.name: f for f in table.active_fields()}
        field = fields.get(field_name)
        if field is None:
            return
        maybe_schedule_index(engine, table, field_name, field, op)
    except Exception:
        logger.debug("过滤索引判定异常（忽略，不影响查询）", exc_info=True)


def _build_condition_clause(
    table: DataTable,
    sa_table: Table,
    field_name: str,
    op: str,
    value: Any,
) -> Any:
    """实际的条件编译（拆出来是为了让 :func:`_build_condition` 有唯一出口挂钩索引判定）."""
    field_map: dict[str, DataField] = {f.name: f for f in table.fields}
    f = field_map.get(field_name)
    if f is None:
        logger.warning("未知过滤字段 %s，跳过", field_name)
        return None

    link_field = _is_link_field(table, field_name)
    if link_field is not None:
        return _compile_link_condition(sa_table, link_field, field_name, op, value)
    if f.field_type == "lookup":
        return _compile_lookup_condition(table, sa_table, f, field_name, op, value)
    if op.lower() in ("has_any", "has_all"):
        raise ValueError(f"has_any/has_all 仅支持关联字段: {field_name}")

    col = getattr(sa_table.c, f.db_column_name, None)
    if col is None:
        logger.warning("物理列 %s 不存在，跳过", f.db_column_name)
        return None

    op_lower = op.lower()

    # 过滤值类型归一钩子：布尔字段把 '是'/'1'/'true' 等字符串值域归一为真实布尔，
    # 避免字符串直接与 1/0 物理列比较永远不命中（其余类型 parse_query_value 为恒等）
    _ft = default_registry.get(f.field_type)
    if _ft is not None:
        value = _ft.parse_query_value(value, f.config)

    # datetime 字段 + 纯日期值 → 把比较操作符转为整天范围，避免时间部分干扰
    # （SQLite DATETIME 类型存的是带时间的字符串，'2026-09-28 14:30:00'
    #   直接和 '2026-09-28' 比较会不匹配）
    _is_dt = f.field_type in ("datetime", "DateTime")
    if _is_dt and _is_pure_date_string(value) and op_lower in ("=", "eq", "!=", "neq", ">", ">=", "<", "<="):
        day_start, next_day_start = _datetime_day_span(value)
        if op_lower in ("=", "eq"):
            return and_(col >= day_start, col < next_day_start)
        if op_lower in ("!=", "neq"):
            return or_(col < day_start, col >= next_day_start)
        if op_lower == ">":
            # 晚于当天（不含当天）→ 次日 00:00:00 之后
            return col >= next_day_start
        if op_lower == ">=":
            # 晚于或等于当天 → 当天 00:00:00 之后
            return col >= day_start
        if op_lower == "<":
            # 早于当天（不含当天）→ 当天 00:00:00 之前
            return col < day_start
        if op_lower == "<=":
            # 早于或等于当天 → 次日 00:00:00 之前（即整天范围）
            return col < next_day_start

    if op_lower in ("=", "eq"):
        return col == value
    if op_lower in ("!=", "neq"):
        return col != value
    if op_lower == ">":
        return col > value
    if op_lower == ">=":
        return col >= value
    if op_lower == "<":
        return col < value
    if op_lower == "<=":
        return col <= value
    if op_lower == "in":
        if not isinstance(value, (list, tuple)):
            raise ValueError(f"in 操作符需要 list/tuple 值，收到 {type(value).__name__}")
        return col.in_(list(value))
    if op_lower == "not_in":
        if not isinstance(value, (list, tuple)):
            raise ValueError("not_in 操作符需要 list/tuple 值")
        return ~col.in_(list(value))
    if op_lower == "contains":
        return col.contains(value)
    if op_lower == "starts_with":
        return col.startswith(value)
    if op_lower == "ends_with":
        return col.endswith(value)
    if op_lower == "is_empty":
        return or_(col.is_(None), col == "")
    if op_lower == "is_not_empty":
        return and_(col.isnot(None), col != "")
    if op_lower == "is_null":
        return col.is_(None)
    if op_lower == "is_not_null":
        return col.isnot(None)
    # multiselect 专用：逗号分隔字符串的包含判断
    # - contains_any: 值中包含列表任一（任一匹配即 true）
    # - contains_all: 值中包含列表全部
    # - exactly: 值精确等于某个字符串（逗号分隔整体匹配）
    if op_lower == "contains_any":
        if not isinstance(value, (list, tuple)):
            raise ValueError("contains_any 需要 list/tuple 值")
        # col LIKE '%val1%' OR col LIKE '%val2%' ...
        return or_(*[col.contains(str(v)) for v in value]) if value else None
    if op_lower == "contains_all":
        if not isinstance(value, (list, tuple)):
            raise ValueError("contains_all 需要 list/tuple 值")
        return and_(*[col.contains(str(v)) for v in value]) if value else None
    # date range: 值为 [start, end]，两端闭区间
    if op_lower in ("between", "date_range"):
        if not isinstance(value, (list, tuple)) or len(value) != 2:
            raise ValueError(f"{op_lower} 需要 [start, end] 二元组")
        start_val, end_val = value
        return and_(col >= start_val, col <= end_val)

    raise ValueError(f"未知操作符: {op}")


# ── 入口函数 ─────────────────────────────────────────


def searchable_text_fields(table: DataTable) -> list[DataField]:
    """参与 ``$query`` / ``__query__`` 关键词搜索的字段（单一口径）.

    只收「有物理列且 SQLAlchemy 类型是 String / Text」的非回收字段；link / attachment /
    lookup / formula 等无物理列或非文本类型一律不算。检索层也用同一份判定提前短路
    （没有可搜字段的表不可能有行命中）。
    """
    fields: list[DataField] = []
    for f in table.fields:
        if f.trashed:
            continue
        ft = default_registry.get(f.field_type)
        if ft is None or not ft.has_physical_column:
            continue
        if ft.sqlalchemy_type in (String, Text):
            fields.append(f)
    return fields


def _normalize_filters(
    table: DataTable,
    filters: Any,
) -> list[dict[str, Any]]:
    """把 dict / list 统一归一成 list[dict[str, Any]].

    接受三种形状：
    1. list[dict]       —— 已经是标准格式，直接返回.
    2. dict {k: v}      —— 每个条目视为 {field_name: k, op: "=", value: v}.
    3. dict 含 $query   —— $query 值对所有文本字段做 OR contains 匹配.
    """
    if filters is None:
        return []

    # 已是 list
    if isinstance(filters, list):
        result: list[dict[str, Any]] = []
        for item in filters:
            if isinstance(item, dict):
                result.append(item)
            else:
                logger.warning("忽略非 dict filter 项: %r", item)
        return result

    # dict 形式
    if isinstance(filters, dict):
        normalized: list[dict[str, Any]] = []
        for key, value in filters.items():
            # 特殊操作符 $query / __query__: 对所有可搜索文本字段做 OR contains
            if key in ("$query", "__query__"):
                text_fields = searchable_text_fields(table)
                if text_fields and value:
                    contains_list: list[dict[str, Any]] = [
                        {"field_name": f.name, "op": "contains", "value": value} for f in text_fields
                    ]
                    # 用 OR 逻辑 —— 通过 marker key __query_or__ 提示 compile_filters
                    normalized.append({"__query_or__": contains_list})
                continue

            # 嵌套分组 key: __or__ / __and__ —— 原样保留，值可以是 list[dict] 或 dict
            if key in ("__or__", "__and__"):
                normalized.append({key: value})
                continue

            # 值本身是 dict，视为 {field_name, op, value} 或 {op: ..., value: ...}
            if isinstance(value, dict) and "op" in value and "value" in value:
                normalized.append({"field_name": key, **value})
            # 常规形式: {field_name: value} → {field_name, op: "=", value}
            else:
                normalized.append({"field_name": key, "op": "=", "value": value})
        return normalized

    logger.warning("filters 类型不支持: %r", type(filters))
    return []


def _compile_filter_item(
    table: DataTable,
    sa_table: Table,
    flt: dict[str, Any],
) -> Any | None:
    """编译单个 filter dict（支持递归处理 __or__ / __and__ 嵌套组）."""
    # __or__ / __and__ 嵌套组
    if "__or__" in flt:
        return _compile_group(table, sa_table, flt["__or__"], logic="OR")
    if "__and__" in flt:
        return _compile_group(table, sa_table, flt["__and__"], logic="AND")

    # $query 展开的 OR 组
    if "__query_or__" in flt:
        return _compile_group(table, sa_table, flt["__query_or__"], logic="OR")

    field_name = flt.get("field_name") or flt.get("field")
    if not field_name:
        return None
    op = flt.get("op") or flt.get("operator") or "="
    value = flt.get("value")

    # list 形式里 __query__ / $query —— 对所有可搜索文本字段做 OR contains
    if field_name in ("__query__", "$query"):
        text_fields = searchable_text_fields(table)
        if text_fields and value:
            contains_list: list[dict[str, Any]] = [
                {"field_name": f.name, "op": "contains", "value": value} for f in text_fields
            ]
            return _compile_group(table, sa_table, contains_list, logic="OR")
        return None

    return _build_condition(table, sa_table, field_name, op, value)


def _compile_group(
    table: DataTable,
    sa_table: Table,
    items: Any,
    logic: str,
) -> Any | None:
    """编译一组条件，用指定逻辑连接."""
    if not items:
        return None
    if isinstance(items, dict):
        items = _normalize_filters(table, items)
    sub_clauses: list[Any] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        clause = _compile_filter_item(table, sa_table, item)
        if clause is not None:
            sub_clauses.append(clause)
    if not sub_clauses:
        return None
    if len(sub_clauses) == 1:
        return sub_clauses[0]
    return or_(*sub_clauses) if logic.upper() == "OR" else and_(*sub_clauses)


def compile_filters(
    table: DataTable,
    sa_table: Table,
    filters: Any,
    logic: str = "AND",
) -> Any | None:
    """编译过滤条件，返回单个 SQLAlchemy where clause（或 None 表示无有效条件）.

    filters 支持：
    - list[dict]: 标准格式
    - dict {k: v}: 简易格式
    - dict 含 $query / __query__: 全局关键词搜索
    - dict 含 __or__ / __and__: 嵌套分组（值为 list[dict] 或 dict）
    """
    normalized = _normalize_filters(table, filters)
    return _compile_group(table, sa_table, normalized, logic=logic)


def _link_order_clauses(
    sa_table: Table,
    field: DataField,
    direction: str,
    engine: Any,
    db: Any,
) -> list[Any] | None:
    """关联字段排序键：按目标行显示值聚合（需求 0260 C3）.

    单值 / 多值统一走「MIN（asc）/ MAX（desc）」标量子查询；无关联、目标行已软删
    一律为 NULL，配合 ``raw IS NULL`` 升序把空值排到最后。目标显示字段是自动编号
    文本时，再叠加数字部分聚合，保证 ``PRJ-10`` 不排在 ``PRJ-2`` 前面。
    """
    from cndb.plugins.tables.services.core.links import _get_sa_table_by_name, _target_data_table
    from cndb.plugins.tables.services.core.sort_keys import auto_increment_config, auto_increment_number

    if engine is None or db is None:
        return None
    target = _target_data_table(db, field)
    if target is None:
        return None
    try:
        target_sa = _get_sa_table_by_name(engine, target.db_table_name)
    except RuntimeError:
        return None

    display_id = (field.config or {}).get("display_field_id")
    display = db.get(DataField, display_id) if isinstance(display_id, int) else None
    if display is not None and (display.trashed or display.table_id != target.id):
        display = None
    display_cfg = auto_increment_config(display) if display is not None else None
    if display is not None and display.db_column_name in target_sa.c:
        display_col = target_sa.c[display.db_column_name]
    else:
        display_col = target_sa.c.id

    link_table = sa_table_fn(
        field.link_table_name,
        sa_column("row_id"),
        sa_column("target_row_id"),
    )
    joined = link_table.join(target_sa, link_table.c.target_row_id == target_sa.c.id)
    conditions = [link_table.c.row_id == sa_table.c.id]
    if hasattr(target_sa.c, "_trashed"):
        conditions.append(target_sa.c._trashed.is_(False))

    aggregate = func.max if direction == "desc" else func.min
    raw_key = select(aggregate(display_col)).select_from(joined).where(and_(*conditions)).scalar_subquery()
    clauses: list[Any] = [raw_key.is_(None)]
    if display_cfg is not None:
        number_key = (
            select(aggregate(auto_increment_number(display_col, display_cfg.increment_prefix)))
            .select_from(joined)
            .where(and_(*conditions))
            .scalar_subquery()
        )
        clauses.extend([number_key.is_(None), number_key.desc() if direction == "desc" else number_key.asc()])
    clauses.append(raw_key.desc() if direction == "desc" else raw_key.asc())
    return clauses


def compile_sorts(
    table: DataTable,
    sa_table: Table,
    sorts: list[dict[str, str]],
    *,
    engine: Any = None,
    db: Any = None,
) -> list[Any]:
    """编译排序条件，返回 SQLAlchemy order_by expression 列表.

    排序键口径（需求 0260）：
    - 自动编号文本 → 数字部分升 / 降序，非法值与空值的落位见 ``sort_keys``；
    - lookup → 冗余列套用源字段的排序键（源为自动编号文本时按数字序）；
    - link → 目标显示值聚合（需要 ``engine`` + ``db``，缺失时跳过并告警）。

    单个 sort 项解析失败时跳过而非让整个查询崩溃，保证分页等
    基础功能不被坏数据阻断.
    """
    from cndb.plugins.tables.services.core.sort_keys import (
        auto_increment_config,
        auto_increment_order_clauses,
        lookup_source_field,
    )

    field_map: dict[str, DataField] = {f.name: f for f in table.fields}
    order_clauses: list[Any] = []
    expression_sort = False

    for s in sorts or []:
        if not isinstance(s, dict):
            logger.warning("跳过非 dict sort 项: %r", s)
            continue
        field_name = s.get("field_name") or s.get("field")
        if not field_name:
            continue
        direction = (s.get("direction") or s.get("dir") or "asc").lower()

        f = field_map.get(field_name)
        if f is None:
            logger.warning("未知排序字段 %s，跳过", field_name)
            continue

        if f.field_type == "link":
            clauses = _link_order_clauses(sa_table, f, direction, engine, db)
            if clauses is None:
                logger.warning("关联字段 %s 排序无法下推（缺 engine/db 或目标表不可读），跳过", field_name)
                continue
            order_clauses.extend(clauses)
            expression_sort = True
            continue

        if f.field_type == "lookup":
            # lookup 排序下推到冗余列：asc 取最小解析值、desc 取最大解析值，None 恒最后
            cols = _lookup_columns(sa_table, f)
            if cols is None:
                logger.warning("lookup 冗余列缺失，跳过排序字段 %s（请执行迁移 / 回填）", field_name)
                continue
            sort_col = cols[2] if direction == "desc" else cols[1]
            source = lookup_source_field(db, f)
            source_cfg = auto_increment_config(source) if source is not None else None
            if source_cfg is not None:
                order_clauses.extend(auto_increment_order_clauses(sort_col, source_cfg.increment_prefix, direction))
                expression_sort = True
                continue
            try:
                order_clauses.append(
                    sort_col.desc().nulls_last() if direction == "desc" else sort_col.asc().nulls_last()
                )
            except Exception as exc:  # pragma: no cover - 防御性
                logger.warning("lookup 排序列构建失败 field=%s: %s", field_name, exc)
            continue

        col = getattr(sa_table.c, f.db_column_name, None)
        if col is None:
            logger.warning("排序列 %s 不存在，跳过", f.db_column_name)
            continue

        cfg = auto_increment_config(f)
        if cfg is not None:
            order_clauses.extend(auto_increment_order_clauses(col, cfg.increment_prefix, direction))
            expression_sort = True
            continue

        try:
            order_clauses.append(col.desc() if direction == "desc" else col.asc())
        except Exception as exc:  # pragma: no cover - 防御性
            logger.warning("排序列构建失败 field=%s: %s", field_name, exc)

    if expression_sort:
        # 同键按 id 升序兜底，避免翻页时行序漂移；普通字段排序保持既有生成结果。
        order_clauses.append(sa_table.c.id.asc())
    return order_clauses


def count_rows(_table: DataTable, sa_table: Table, where_clauses: list[Any]) -> Any:
    """编译 COUNT 查询（由 records.list_rows 间接调用；此处提供独立入口供外部使用）."""
    query = select(func.count(sa_table.c.id))
    if where_clauses:
        query = query.where(*where_clauses)
    return query


__all__ = [
    "compile_filters",
    "compile_sorts",
    "count_rows",
]
