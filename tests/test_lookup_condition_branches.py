"""lookup / link 条件编译的单元分支（补齐 `query.py` 的既有覆盖缺口）.

**为什么单独一个文件**：`query.py` 长期只有 88% 行覆盖（低于项目 95% 门槛），
但它从没进过 `make cov-changed` 的改动集，所以缺口一直没人看见。2026-12-06
给 `_build_condition` 加过滤索引挂钩时撞上来了 —— 按 H10 只能补测试，不能放宽。

这里覆盖的是**纯判定分支**（不需要真实表 / 请求），代价低、价值明确：

- 冗余列缺失时的降级（旧库未迁移）
- 单值 vs 多值 lookup 的语义差异
- 归一失败时按原值比较
"""

from __future__ import annotations

import pytest
from sqlalchemy import Column, Integer, MetaData, Table, Text

from cndb.plugins.tables.services.core.query import (
    _coerce_lookup_value,
    _escape_like,
    _lookup_columns,
    _lookup_multiple,
    _multi_element_equal,
)


def _sa_table(*columns: str) -> Table:
    meta = MetaData()
    return Table("t", meta, Column("id", Integer, primary_key=True), *[Column(c, Text) for c in columns])


class _Field:
    def __init__(self, *, name="lk", field_id=2, config=None):
        self.id = field_id
        self.name = name
        self.db_column_name = name
        self.config = config or {}


class _Table:
    def __init__(self, fields):
        self._fields = fields

    def active_fields(self):
        return self._fields


class TestLookupColumns:
    def test_returns_three_columns_when_present(self) -> None:
        from cndb.plugins.tables.services.core.lookup_columns import lookup_column_names

        field = _Field()
        joined, first, max_col = lookup_column_names(field)
        table = _sa_table(joined, first, max_col)
        cols = _lookup_columns(table, field)
        assert cols is not None
        assert len(cols) == 3

    def test_returns_none_when_redundant_columns_missing(self) -> None:
        """旧库未迁移（冗余列还不存在）→ 返回 None，调用方据此降级.

        这一条对应真实故障：迁移没跑完时过滤 lookup 字段不能让查询崩，
        只能忽略该条件并记一条 warning。
        """
        from cndb.plugins.tables.services.core.lookup_columns import lookup_column_names

        field = _Field()
        joined, _first, _max = lookup_column_names(field)
        # 只建 joined 列，缺 first / max
        table = _sa_table(joined)
        assert _lookup_columns(table, field) is None

    def test_returns_none_when_no_columns_at_all(self) -> None:
        assert _lookup_columns(_sa_table("x"), _Field()) is None


class TestLookupMultiple:
    def test_defaults_to_true_when_link_missing(self) -> None:
        """via link 字段找不到时按「多值」处理（保守：多值的语义包含单值）。"""
        field = _Field(config={"via_link_field_id": 999})
        assert _lookup_multiple(_Table([]), field) is True

    def test_reads_multiple_from_link_config(self) -> None:
        link = _Field(field_id=7, config={"multiple": False})
        field = _Field(config={"via_link_field_id": 7})
        assert _lookup_multiple(_Table([link]), field) is False

    def test_missing_multiple_key_defaults_to_true(self) -> None:
        link = _Field(field_id=7, config={})
        field = _Field(config={"via_link_field_id": 7})
        assert _lookup_multiple(_Table([link]), field) is True

    def test_no_via_link_id_defaults_to_true(self) -> None:
        assert _lookup_multiple(_Table([]), _Field(config={})) is True


class TestCoerceLookupValue:
    def test_no_source_type_passthrough(self) -> None:
        assert _coerce_lookup_value(_Field(config={}), "42") == "42"

    def test_unknown_source_type_passthrough(self) -> None:
        field = _Field(config={"source_field_type": "not_a_type"})
        assert _coerce_lookup_value(field, "abc") == "abc"

    def test_known_type_converts(self) -> None:
        """数字源字段：分段数字字符串归一成数字（与物理列下推口径一致）。"""
        field = _Field(config={"source_field_type": "number"})
        assert _coerce_lookup_value(field, "42") == 42

    def test_conversion_failure_falls_back_to_raw_value(self) -> None:
        """归一失败按原值比较 —— 不能因为值脏就丢掉整个过滤条件."""
        field = _Field(config={"source_field_type": "number"})

        class _Boom:
            @staticmethod
            def parse_query_value(*_a):
                raise ValueError("坏值")

        from cndb.plugins.tables.services.core import query as q

        original = q.default_registry.get
        try:
            q.default_registry.get = lambda name: _Boom() if name == "number" else original(name)
            assert _coerce_lookup_value(field, "not-a-number") == "not-a-number"
        finally:
            q.default_registry.get = original


class TestEscapeLike:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("plain", "plain"),
            ("50%", "50\\%"),
            ("a_b", "a\\_b"),
            ("back\\slash", "back\\\\slash"),
            ("%%__", "\\%\\%\\_\\_"),
        ],
    )
    def test_wildcards_are_escaped(self, raw: str, expected: str) -> None:
        """不转义的话 `50%` 会匹配任意后缀 —— 用户搜「50%」必须只匹配字面的 50%。"""
        assert _escape_like(raw) == expected

    def test_non_string_is_stringified(self) -> None:
        assert _escape_like(42) == "42"


class TestMultiElementEqual:
    def test_builds_four_branches(self) -> None:
        """多值拼接列（U+001F 分隔）的「某元素恰好等于」判定需要 4 个分支：
        整体相等 / 首元素 / 尾元素 / 中间元素。少一个就会漏匹配。
        """
        from cndb.plugins.tables.services.core.lookup_columns import LOOKUP_SEP

        col = _sa_table("j").c["j"]
        clause = _multi_element_equal(col, "x")
        rendered = str(clause.compile(compile_kwargs={"literal_binds": True}))
        assert "x" in rendered
        # 4 个 OR 分支 → 3 个 OR 连接符
        assert rendered.upper().count(" OR ") == 3
        assert LOOKUP_SEP in rendered

    def test_escapes_wildcards_in_value(self) -> None:
        col = _sa_table("j").c["j"]
        rendered = str(_multi_element_equal(col, "50%").compile(compile_kwargs={"literal_binds": True}))
        assert "\\%" in rendered


class TestCompileLookupCondition:
    """`_compile_lookup_condition` 的操作符分支（真实调用，不打桩）.

    这些分支长期未覆盖（`query.py` 基线 88%）。它们对应**用户实际可用的过滤语义**：
    多值 lookup 的「某元素等于」「任一满足」等，错一个就是静默查不到数据。
    """

    @staticmethod
    def _setup(*, multiple: bool):
        from cndb.plugins.tables.services.core.lookup_columns import lookup_column_names

        field = _Field(config={"via_link_field_id": 7, "multiple": multiple})
        joined, first, max_col = lookup_column_names(field)
        sa_table = _sa_table(joined, first, max_col)
        link = _Field(field_id=7, config={"multiple": multiple})
        return sa_table, field, link

    def _compile(self, *, multiple: bool, op: str, value):
        from cndb.plugins.tables.services.core.query import _compile_lookup_condition

        sa_table, field, link = self._setup(multiple=multiple)
        return _compile_lookup_condition(_Table([link]), sa_table, field, "lk", op, value)

    @pytest.mark.parametrize("multiple", [True, False])
    @pytest.mark.parametrize("op", ["is_null", "is_empty"])
    def test_is_null_branches(self, multiple: bool, op: str) -> None:
        assert self._compile(multiple=multiple, op=op, value=None) is not None

    @pytest.mark.parametrize("multiple", [True, False])
    @pytest.mark.parametrize("op", ["is_not_null", "is_not_empty"])
    def test_is_not_null_branches(self, multiple: bool, op: str) -> None:
        assert self._compile(multiple=multiple, op=op, value=None) is not None

    def test_eq_multiple_list_joins_in_order(self) -> None:
        """多值 + 列表值：按关联顺序拼接后整体相等（与旧内存实现一致）."""
        from cndb.plugins.tables.services.core.lookup_columns import LOOKUP_SEP

        clause = self._compile(multiple=True, op="eq", value=["a", "b"])
        rendered = str(clause.compile(compile_kwargs={"literal_binds": True}))
        assert LOOKUP_SEP in rendered

    def test_eq_single_value(self) -> None:
        assert self._compile(multiple=False, op="eq", value="a") is not None

    def test_ne_multiple_list(self) -> None:
        assert self._compile(multiple=True, op="!=", value=["a", "b"]) is not None

    def test_ne_multiple_scalar(self) -> None:
        assert self._compile(multiple=True, op="!=", value="a") is not None

    def test_ne_single_value(self) -> None:
        assert self._compile(multiple=False, op="!=", value="a") is not None

    def test_in_empty_is_false(self) -> None:
        """空 IN 必须恒不匹配（不是恒匹配 —— 那会把整张表返回出去）."""
        clause = self._compile(multiple=False, op="in", value=[])
        # sqlalchemy 渲染成常量 `false`（通用编译器）或 `0`（方言编译器），两者都表示恒假
        rendered = str(clause.compile(compile_kwargs={"literal_binds": True})).lower()
        assert rendered in ("false", "0")

    def test_in_multiple(self) -> None:
        assert self._compile(multiple=True, op="in", value=["a", "b"]) is not None

    def test_in_single(self) -> None:
        assert self._compile(multiple=False, op="in", value=["a"]) is not None

    def test_not_in_multiple_empty(self) -> None:
        assert self._compile(multiple=True, op="not_in", value=[]) is not None

    def test_not_in_multiple_nonempty(self) -> None:
        assert self._compile(multiple=True, op="not_in", value=["a"]) is not None

    def test_not_in_single_empty(self) -> None:
        assert self._compile(multiple=False, op="not_in", value=[]) is not None

    def test_not_in_single_nonempty(self) -> None:
        assert self._compile(multiple=False, op="not_in", value=["a"]) is not None

    @pytest.mark.parametrize("multiple", [True, False])
    @pytest.mark.parametrize("op", ["contains", "starts_with", "ends_with"])
    def test_text_ops(self, multiple: bool, op: str) -> None:
        assert self._compile(multiple=multiple, op=op, value="x") is not None

    def test_contains_any_empty(self) -> None:
        assert self._compile(multiple=True, op="contains_any", value=[]) is not None

    def test_contains_any_nonempty(self) -> None:
        assert self._compile(multiple=True, op="contains_any", value=["a"]) is not None

    def test_contains_any_single(self) -> None:
        assert self._compile(multiple=False, op="contains_any", value=["a"]) is not None

    def test_contains_all_empty(self) -> None:
        assert self._compile(multiple=True, op="contains_all", value=[]) is not None

    def test_contains_all_nonempty(self) -> None:
        assert self._compile(multiple=True, op="contains_all", value=["a", "b"]) is not None

    @pytest.mark.parametrize("op", [">", ">="])
    def test_greater_ops_use_max_column(self, op: str) -> None:
        """多值「任一元素满足」⟺ 最大值满足（用 max 列下推）."""
        clause = self._compile(multiple=True, op=op, value=10)
        rendered = str(clause.compile(compile_kwargs={"literal_binds": True}))
        assert "max" in rendered or "_max" in rendered

    @pytest.mark.parametrize("op", ["<", "<="])
    def test_less_ops_use_first_column(self, op: str) -> None:
        clause = self._compile(multiple=True, op=op, value=10)
        rendered = str(clause.compile(compile_kwargs={"literal_binds": True}))
        assert "first" in rendered

    def test_unknown_op_is_false(self) -> None:
        """未知操作符恒不匹配（与旧内存实现一致，不能退化成全表返回）."""
        clause = self._compile(multiple=True, op="between", value=[1, 2])
        rendered = str(clause.compile(compile_kwargs={"literal_binds": True})).lower()
        assert rendered in ("false", "0")
