"""排序键口径（需求 0260）—— 自动编号文本 / 引用 / 关联字段的单一排序定义.

三个缺陷的公共根因是「排序键 = 物理列原值」：

- 自动编号文本（``PRJ-1 / PRJ-2 / PRJ-10``）按字典序排；
- 引用（lookup）字段的 ``_lk_*`` 冗余列同样按文本比较；
- 关联（link）字段没有物理列，排序被直接跳过。

本模块提供三件东西，供 SQL 下推 / 内存回退 / 仪表盘组件三条读路径共用：

1. :class:`_AutoIncrementNumber` —— SQL 侧「自动编号数字部分」表达式（SQLite /
   PostgreSQL 各自编译），非匹配值为 NULL，便于把非法值排在数字值之后；
2. :func:`auto_increment_order_clauses` —— 文本字段的完整 ORDER BY 键序列
   （空值恒最后 → 数字值 → 非法文本）；
3. :class:`ScalarKey` / :func:`build_sort_specs` —— 内存侧同口径比较器。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from sqlalchemy import Integer
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.expression import ColumnElement

from cndb.plugins.tables.field_types.text import TextFieldConfig
from cndb.plugins.tables.models import DataField

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

    from cndb.plugins.tables.models import DataTable

__all__ = [
    "RowSortSpec",
    "ScalarKey",
    "auto_increment_config",
    "auto_increment_order_clauses",
    "build_sort_specs",
    "is_auto_increment_text",
    "keyset_unsupported",
    "lookup_source_field",
    "parse_increment_number",
    "spec_for_field",
    "value_key_for_field",
]


# ── 解析口径（与 next_increment_value 同源）────────────────


def auto_increment_config(field: DataField) -> TextFieldConfig | None:
    """字段启用自动编号时返回其配置，否则 None."""
    if field.field_type != "text":
        return None
    cfg = TextFieldConfig(**(field.config or {}))
    return cfg if cfg.default_mode == "auto_increment" else None


def is_auto_increment_text(field: DataField) -> bool:
    return auto_increment_config(field) is not None


def parse_increment_number(value: Any, prefix: str) -> int | None:
    """``前缀 + 纯数字`` 全匹配时返回数字，否则 None（与建行推算同一正则）."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    match = re.fullmatch(re.escape(prefix) + r"(\d+)", text)
    return int(match.group(1)) if match else None


# ── SQL 表达式 ─────────────────────────────────────────


class _AutoIncrementNumber(ColumnElement[Any]):
    """列值的「自动编号数字部分」：匹配 ``前缀+数字`` 返回整数，否则 NULL."""

    inherit_cache = True
    type = Integer()

    def __init__(self, col: Any, prefix: str) -> None:
        self.col = col
        self.prefix = prefix
        super().__init__()

    def _traverse(self) -> tuple[Any, ...]:  # pragma: no cover - SQLAlchemy 内部
        return (self.col, self.prefix)


@compiles(_AutoIncrementNumber, "sqlite")
def _compile_auto_increment_sqlite(element: _AutoIncrementNumber, compiler: Any, **kw: Any) -> str:
    col = compiler.process(element.col, **kw)
    trimmed = f"trim({col})"
    prefix = element.prefix.replace("'", "''")
    start = len(element.prefix) + 1
    return (
        f"(CASE WHEN substr({trimmed}, 1, {len(element.prefix)}) = '{prefix}'"
        f" AND length({trimmed}) >= {start}"
        f" AND substr({trimmed}, {start}) NOT GLOB '*[^0-9]*'"
        f" THEN CAST(substr({trimmed}, {start}) AS INTEGER) ELSE NULL END)"
    )


@compiles(_AutoIncrementNumber, "postgresql")
def _compile_auto_increment_postgresql(element: _AutoIncrementNumber, compiler: Any, **kw: Any) -> str:
    col = compiler.process(element.col, **kw)
    trimmed = f"btrim({col})"
    pattern = re.escape(element.prefix) + r"[0-9]+"
    return (
        f"(CASE WHEN {trimmed} ~ '^{pattern}$'"
        f" THEN CAST(substr({trimmed}, {len(element.prefix) + 1}) AS BIGINT) ELSE NULL END)"
    )


@compiles(_AutoIncrementNumber)
def _compile_auto_increment_default(element: _AutoIncrementNumber, compiler: Any, **kw: Any) -> str:
    # 其它方言（含测试用的 SQLite 别名）走 SQLite 语法；不支持时由调用方跳过排序。
    return _compile_auto_increment_sqlite(element, compiler, **kw)


def auto_increment_number(col: Any, prefix: str) -> Any:
    """返回可下推的「数字部分」表达式（对外暴露，供 lookup / link 排序复用）."""
    return _AutoIncrementNumber(col, prefix)


def auto_increment_order_clauses(col: Any, prefix: str, direction: str) -> list[Any]:
    """自动编号文本列的 ORDER BY 键序列.

    空值恒最后（``col IS NULL`` 升序即非空在前）；数字值在前、非法文本在后
    （``num IS NULL`` 升序）；同键按原文、再按调用方追加的 ``id``。
    """
    num = auto_increment_number(col, prefix)
    clauses: list[Any] = [col.is_(None), num.is_(None)]
    if direction == "desc":
        clauses.extend([num.desc(), col.desc()])
    else:
        clauses.extend([num.asc(), col.asc()])
    return clauses


# ── 内存侧比较器 ───────────────────────────────────────


class ScalarKey:
    """内存侧标量排序键（与 SQL 表达式同口径）.

    ``prefix=None`` 表示普通值（不解析数字）；自动编号文本必须带前缀。
    """

    __slots__ = ("prefix",)

    def __init__(self, prefix: str | None) -> None:
        self.prefix = prefix

    def rank(self, value: Any) -> tuple[int, int, int, str]:
        if value is None:
            return (1, 1, 0, "")
        text = str(value).strip()
        if not text:
            return (1, 1, 0, text)
        if self.prefix is not None:
            number = parse_increment_number(text, self.prefix)
            if number is None:
                return (0, 1, 0, text)
            return (0, 0, number, text)
        return (0, 0, 0, text)

    def compare(self, a: Any, b: Any, desc: bool = False) -> int:
        ra, rb = self.rank(a), self.rank(b)
        if ra[0] != rb[0]:  # 空值恒最后
            return 1 if ra[0] else -1
        if ra[1] != rb[1]:  # 数字值在非法文本之前
            return 1 if ra[1] else -1
        if self.prefix is not None and ra[1] == 0:
            c = _cmp(ra[2], rb[2]) or _cmp(ra[3], rb[3])
        else:
            c = _cmp(ra[3], rb[3])
        return -c if desc else c


def _cmp(a: Any, b: Any) -> int:
    if a == b:
        return 0
    return -1 if a < b else 1


class RowSortSpec:
    """字段级比较器：单值直接比较，多值按方向取集合极值（asc 最小 / desc 最大）."""

    __slots__ = ("key", "multi", "transform")

    def __init__(self, key: ScalarKey, multi: bool = False, transform: Any = None) -> None:
        self.key = key
        self.multi = multi
        self.transform = transform

    def pick(self, value: Any, desc: bool) -> Any:
        if self.transform is not None:
            value = self.transform(value)
        if not self.multi:
            return value
        if not isinstance(value, list):
            return value
        items = [v for v in value if v is not None]
        if not items:
            return None
        ordered = sorted(
            items,
            key=lambda v: (
                self.key.rank(v),
                str(v),
            ),
        )
        return ordered[-1] if desc else ordered[0]

    def compare_rows(self, a: Any, b: Any, desc: bool = False) -> int:
        return self.key.compare(self.pick(a, desc), self.pick(b, desc), desc)


def _lookup_value_list(value: Any) -> Any:
    """lookup 行值：多值为列表，单值为标量；空列表视同空值."""
    if isinstance(value, list) and not value:
        return None
    return value


def _lookup_value_list(value: Any) -> Any:
    """lookup 行值：多值为列表，单值为标量；空列表视同空值."""
    if isinstance(value, list) and not value:
        return None
    return value


def _link_value_list(value: Any) -> Any:
    """link 行值：attach 后是 ``[{"id","value","match"}]``，取显示值再聚合."""
    if isinstance(value, list):
        if not value:
            return None
        out: list[Any] = []
        for item in value:
            if isinstance(item, dict):
                out.append(item.get("value"))
            else:
                out.append(item)
        return out
    if isinstance(value, dict):
        return value.get("value")
    return value


def lookup_source_field(db: Session | None, field: DataField) -> DataField | None:
    if db is None:
        return None
    source_id = (field.config or {}).get("source_field_id")
    if not isinstance(source_id, int):
        return None
    source = db.get(DataField, source_id)
    if source is None or source.trashed:
        return None
    return source


def _link_display_field(db: Session | None, field: DataField) -> DataField | None:
    if db is None:
        return None
    display_id = (field.config or {}).get("display_field_id")
    if not isinstance(display_id, int):
        return None
    target_id = (field.config or {}).get("target_table_id")
    display = db.get(DataField, display_id)
    if display is None or display.trashed:
        return None
    if target_id is not None and display.table_id != target_id:
        return None
    return display


def value_key_for_field(db: Session | None, field: DataField) -> ScalarKey | None:
    """字段的标量排序键；普通字段返回 None（沿用各路径既有比较）."""
    cfg = auto_increment_config(field)
    if cfg is not None:
        return ScalarKey(cfg.increment_prefix)
    if field.field_type == "lookup":
        source = lookup_source_field(db, field)
        source_cfg = auto_increment_config(source) if source is not None else None
        return ScalarKey(source_cfg.increment_prefix) if source_cfg is not None else None
    if field.field_type == "link":
        display = _link_display_field(db, field)
        display_cfg = auto_increment_config(display) if display is not None else None
        return ScalarKey(display_cfg.increment_prefix) if display_cfg is not None else None
    return None


def spec_for_field(db: Session | None, table: DataTable, field: DataField) -> RowSortSpec | None:
    """构建字段的行级比较器；无特殊口径时返回 None."""
    key = value_key_for_field(db, field)
    if key is None:
        return None
    if field.field_type == "lookup":
        via_id = (field.config or {}).get("via_link_field_id")
        link = next((f for f in table.active_fields() if f.id == via_id), None)
        multi = bool(((link.config or {}) if link is not None else {}).get("multiple", True))
        return RowSortSpec(key, multi, transform=_lookup_value_list)
    if field.field_type == "link":
        multi = bool((field.config or {}).get("multiple", True))
        return RowSortSpec(key, multi, transform=_link_value_list)
    return RowSortSpec(key, False)


def build_sort_specs(db: Session | None, table: DataTable) -> dict[str, RowSortSpec]:
    """字段名 → 行级比较器（仅含需要特殊口径的字段）."""
    specs: dict[str, RowSortSpec] = {}
    for field in table.active_fields():
        spec = spec_for_field(db, table, field)
        if spec is not None:
            specs[field.name] = spec
    return specs


def keyset_unsupported(table: DataTable, sorts: list[dict[str, Any]] | None) -> bool:
    """该排序链是否不支持 keyset 游标（需求 0260 C5）.

    覆盖三种「排序键不是物理列原值」的情况：无物理列的 link / lookup、
    以及自动编号文本的表达式排序。调用方据此不下发 ``next_cursor``，
    前端按 offset 翻页（避免下一页 400 或按错误键定位）。
    """
    from cndb.plugins.tables.field_types import default_registry

    field_map = {f.name: f for f in table.active_fields()}
    for item in sorts or []:
        if not isinstance(item, dict):
            continue
        name = item.get("field_name") or item.get("field")
        field = field_map.get(str(name)) if name else None
        if field is None:
            continue
        ft = default_registry.get(field.field_type)
        if ft is None or not ft.has_physical_column:
            return True
        if is_auto_increment_text(field):
            return True
    return False
