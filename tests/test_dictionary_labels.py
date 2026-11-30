"""数据字典的「字段配置 → 人话」翻译层（ADR 0188 / `services/dictionary/labels.py`）.

为什么这层要单独钉：字典导出给业务 / 评审 / 合规看，每一句「人话」都从这几个纯函数出来，
而它们的分支极多（自动编号 / 条件必填 / 取值范围 / 关联派生）。分支没被测到时，
表现不是报错而是「文档里悄悄少了半句话」，所以这里按函数逐分支钉死输出文案。
纯函数、不读库：直接构造 `DataField`（未入库，只当数据载体）。
"""

from __future__ import annotations

from typing import Any

import pytest

from cndb.plugins.tables.models import DataField
from cndb.plugins.tables.services.dictionary import labels


def _field(field_type: str = "text", config: dict[str, Any] | None = None, default_value: Any = None) -> DataField:
    """构造一个未入库的字段载体（labels 层只读属性，不需要 session）."""
    return DataField(name="f", field_type=field_type, config=config or {}, default_value=default_value)


class TestFieldTypeLabel:
    """类型标签取 registry 的 `label`（唯一真相源），未知类型回退原值."""

    def test_known_type_uses_registry_label(self) -> None:
        assert labels.field_type_label("text") == "单行文本"
        assert labels.field_type_label("number") == "整数"
        assert labels.field_type_label("attachment") == "附件"

    def test_unknown_type_falls_back_to_raw_name(self) -> None:
        # 与前端 `?? type` 兜底同口径：不抛错，原值回显才不会让整篇字典导不出来
        assert labels.field_type_label("no_such_type") == "no_such_type"


class TestFieldTypeCategory:
    """类别名（basic / numeric / date / select / link / advanced）."""

    @pytest.mark.parametrize(
        ("field_type", "expected"),
        [
            ("text", "basic"),
            ("number", "numeric"),
            ("date", "date"),
            ("select", "select"),
            ("link", "link"),
            ("email", "advanced"),
        ],
    )
    def test_category_values(self, field_type: str, expected: str) -> None:
        assert labels.field_type_category(field_type) == expected

    def test_unknown_type_has_no_category(self) -> None:
        assert labels.field_type_category("no_such_type") == ""


class TestSensitivityLabel:
    """敏感级中文（空 / 脏值一律按「内部」，与 `FieldSensitivity.normalize` 同口径）."""

    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            ("public", "公开"),
            ("internal", "内部"),
            ("confidential", "机密"),
            (None, "内部"),
            ("", "内部"),
            ("top-secret", "内部"),
        ],
    )
    def test_label(self, value: str | None, expected: str) -> None:
        assert labels.sensitivity_label(value) == expected


class TestFormatDefaultValue:
    """默认值 → 可读文本（自动编号模式优先，其余按原值）."""

    def test_auto_increment_without_prefix_shows_raw_start_when_padding_off(self) -> None:
        field = _field(config={"default_mode": "auto_increment", "increment_padding": 0, "increment_start": 7})
        assert labels.format_default_value(field) == "自动编号（7 起，补零 0 位）"

    def test_auto_increment_pads_start_number(self) -> None:
        field = _field(
            config={
                "default_mode": "auto_increment",
                "increment_prefix": "PRJ-",
                "increment_padding": 4,
                "increment_start": 1,
            }
        )
        assert labels.format_default_value(field) == "自动编号（PRJ-0001 起，补零 4 位）"

    def test_auto_increment_defaults_when_config_sparse(self) -> None:
        # 只写了 default_mode：前缀空、补零 0、起始 1 —— 不 KeyError
        field = _field(config={"default_mode": "auto_increment"})
        assert labels.format_default_value(field) == "自动编号（1 起，补零 0 位）"

    @pytest.mark.parametrize("value", [None, ""])
    def test_missing_static_default_shows_placeholder(self, value: Any) -> None:
        assert labels.format_default_value(_field(default_value=value)) == labels.MISSING

    def test_list_default_joined_by_enumeration_comma(self) -> None:
        assert labels.format_default_value(_field(default_value=["A", "B"])) == "A、B"

    def test_empty_list_default_shows_placeholder(self) -> None:
        assert labels.format_default_value(_field(default_value=[])) == labels.MISSING

    def test_scalar_default_stringified(self) -> None:
        assert labels.format_default_value(_field(default_value=5)) == "5"


class TestFormatOptions:
    """枚举选项 → [{value, label, color, meaning}]（meaning 恒为占位）."""

    def test_non_list_options_are_empty(self) -> None:
        assert labels.format_options("A,B") == []

    def test_string_options_become_value_and_label(self) -> None:
        assert labels.format_options(["A"]) == [{"value": "A", "label": "A", "color": "", "meaning": labels.MISSING}]

    def test_dict_options_keep_label_value_and_color(self) -> None:
        options = [{"label": "已成交", "value": "won", "color": "#52c41a"}]
        assert labels.format_options(options) == [
            {"value": "won", "label": "已成交", "color": "#52c41a", "meaning": labels.MISSING}
        ]

    def test_option_without_value_falls_back_to_label(self) -> None:
        assert labels.format_options([{"label": "待定"}])[0]["value"] == "待定"

    def test_option_without_label_falls_back_to_value(self) -> None:
        assert labels.format_options([{"value": "draft"}])[0]["label"] == "draft"

    def test_unsupported_option_items_are_dropped(self) -> None:
        # 数字 / None 这类脏选项不是 dict 也不是 str：跳过，不让整篇字典崩掉
        assert labels.format_options([1, None, {"label": "A", "value": "A"}]) == [
            {"value": "A", "label": "A", "color": "", "meaning": labels.MISSING}
        ]


class TestFormatValidation:
    """校验规则 → 可读句子列表（空列表 = 无规则）."""

    def test_pattern_with_message(self) -> None:
        field = _field(config={"validation": {"pattern": "^A", "message": "只允许 A"}})
        assert labels.format_validation(field) == ["正则 ^A（不匹配提示：只允许 A）"]

    def test_pattern_without_message_has_no_suffix(self) -> None:
        field = _field(config={"validation": {"pattern": "^A", "message": ""}})
        assert labels.format_validation(field) == ["正则 ^A"]

    def test_empty_pattern_is_not_a_rule(self) -> None:
        assert labels.format_validation(_field(config={"validation": {"pattern": ""}})) == []

    @pytest.mark.parametrize("validation", ["^A", ["^A"], None])
    def test_non_dict_validation_ignored(self, validation: Any) -> None:
        assert labels.format_validation(_field(config={"validation": validation})) == []

    def test_required_when_with_scalar_value(self) -> None:
        field = _field(config={"required_when": {"field": "状态", "op": "eq", "value": "已完成"}})
        assert labels.format_validation(field) == ["条件必填：「状态」等于「已完成」 时本字段必填"]

    def test_required_when_with_list_value_joins_candidates(self) -> None:
        field = _field(config={"required_when": {"field": "类型", "op": "in", "value": ["A", "B"]}})
        assert labels.format_validation(field) == ["条件必填：「类型」属于「A、B」 时本字段必填"]

    def test_required_when_empty_operator_has_no_value_part(self) -> None:
        # is_empty / is_not_empty 不带目标值：多写一个「「None」」就是文档噪声
        field = _field(config={"required_when": {"field": "备注", "op": "is_empty"}})
        assert labels.format_validation(field) == ["条件必填：「备注」为空 时本字段必填"]

    def test_required_when_unknown_operator_falls_back_to_raw_op(self) -> None:
        field = _field(config={"required_when": {"field": "备注", "op": "matches"}})
        assert labels.format_validation(field) == ["条件必填：「备注」matches「None」 时本字段必填"]

    def test_required_when_defaults_to_eq(self) -> None:
        field = _field(config={"required_when": {"field": "状态", "value": "已完成"}})
        assert labels.format_validation(field) == ["条件必填：「状态」等于「已完成」 时本字段必填"]

    @pytest.mark.parametrize("required_when", [{}, {"field": ""}, "状态", None])
    def test_required_when_without_field_is_ignored(self, required_when: Any) -> None:
        assert labels.format_validation(_field(config={"required_when": required_when})) == []


class TestFormatValueRange:
    """取值范围 / 格式约束 → 一行文本（无约束返回占位）."""

    def test_min_and_max(self) -> None:
        assert labels.format_value_range(_field(config={"min": 1, "max": 100})) == "1 ~ 100"

    def test_min_only(self) -> None:
        assert labels.format_value_range(_field(config={"min": 0})) == "≥ 0"

    def test_max_only(self) -> None:
        assert labels.format_value_range(_field(config={"max": 9})) == "≤ 9"

    def test_decimals(self) -> None:
        assert labels.format_value_range(_field(field_type="float", config={"decimals": 2})) == "保留 2 位小数"

    @pytest.mark.parametrize("decimals", [0, -1, "2", None])
    def test_non_positive_or_non_int_decimals_ignored(self, decimals: Any) -> None:
        assert labels.format_value_range(_field(config={"decimals": decimals})) == labels.MISSING

    @pytest.mark.parametrize(
        ("mode", "expected"), [("on_create", "创建时填入当前时间"), ("on_update", "每次更新覆盖为当前时间")]
    )
    def test_auto_fill_labels(self, mode: str, expected: str) -> None:
        assert labels.format_value_range(_field(config={"auto_fill": mode})) == expected

    def test_unknown_auto_fill_ignored(self) -> None:
        assert labels.format_value_range(_field(config={"auto_fill": "monthly"})) == labels.MISSING

    def test_attachment_limits(self) -> None:
        field = _field(
            field_type="attachment",
            config={"max_size_mb": 5, "max_count": 3, "allowed_mime_types": ["application/pdf", "image/png"]},
        )
        assert labels.format_value_range(field) == "单文件 ≤ 5 MB；最多 3 个；允许类型 application/pdf、image/png"

    def test_attachment_without_size_still_lists_mimes(self) -> None:
        field = _field(field_type="image", config={"allowed_mime_types": ["image/png"], "max_count": 0})
        assert labels.format_value_range(field) == "允许类型 image/png"

    def test_empty_mime_list_ignored(self) -> None:
        assert (
            labels.format_value_range(_field(field_type="attachment", config={"allowed_mime_types": []}))
            == labels.MISSING
        )

    @pytest.mark.parametrize(
        ("field_type", "expected"), [("email", "邮箱格式"), ("url", "链接格式"), ("phone", "手机号格式")]
    )
    def test_format_only_types_fall_back_to_type_name(self, field_type: str, expected: str) -> None:
        assert labels.format_value_range(_field(field_type=field_type)) == expected

    def test_format_type_with_other_parts_does_not_add_type_name(self) -> None:
        field = _field(field_type="email", config={"max": 64})
        assert labels.format_value_range(field) == "≤ 64"

    def test_no_constraint_shows_placeholder(self) -> None:
        assert labels.format_value_range(_field()) == labels.MISSING


class TestFormatRelation:
    """关联 / 派生字段 → 可读描述（跨表 id 由调用方解析成名字）."""

    def test_link_describes_every_configured_target(self) -> None:
        field = _field(
            field_type="link",
            config={
                "target_table_id": 2,
                "display_field_id": 11,
                "match_field_id": 12,
                "reference_fields": [13, 14],
            },
        )
        text = labels.format_relation(field, {2: "客户"}, {11: "客户编号", 12: "客户名称", 13: "地区", 14: "行业"})
        assert text == "关联「客户」（多选）；显示字段「客户编号」；匹配字段「客户名称」；引用字段 地区、行业"

    def test_link_single_selection_and_unresolved_ids(self) -> None:
        # 表 / 字段被删或调用方没解析出来时回显 #id，不能静默省略（否则口径丢失）
        field = _field(field_type="link", config={"target_table_id": 7, "multiple": False, "reference_fields": ["raw"]})
        assert labels.format_relation(field, {}, {}) == "关联「#7」（单选）；引用字段 raw"

    def test_link_without_target_is_explicitly_unconfigured(self) -> None:
        assert labels.format_relation(_field(field_type="link", config={}), {}, {}) == "关联「未配置」（多选）"

    def test_lookup_describes_chain(self) -> None:
        field = _field(
            field_type="lookup", config={"source_table_id": 2, "source_field_id": 21, "via_link_field_id": 22}
        )
        text = labels.format_relation(field, {2: "订单"}, {21: "金额", 22: "所属客户"})
        assert text == "引用「订单」的「金额」（经「所属客户」）"

    def test_broken_lookup_says_reading_falls_back_to_empty(self) -> None:
        field = _field(field_type="lookup", config={"source_table_id": 9, "source_field_id": 90, "broken": True})
        assert (
            labels.format_relation(field, {}, {}) == "引用「#9」的「#90」（经「未知」）；源字段已失效（读取回退空值）"
        )

    def test_lookup_without_ids_is_unknown(self) -> None:
        assert (
            labels.format_relation(_field(field_type="lookup", config={}), {}, {})
            == "引用「未知」的「未知」（经「未知」）"
        )

    def test_formula_shows_expression(self) -> None:
        assert labels.format_relation(_field(field_type="formula", config={"formula": "a + b"}), {}, {}) == "公式 a + b"

    @pytest.mark.parametrize("formula", [None, "", 5])
    def test_formula_without_expression_shows_placeholder(self, formula: Any) -> None:
        assert (
            labels.format_relation(_field(field_type="formula", config={"formula": formula}), {}, {}) == labels.MISSING
        )

    def test_other_types_have_no_relation_text(self) -> None:
        assert labels.format_relation(_field(), {}, {}) == labels.MISSING


class TestFormatHiddenFor:
    """字段隐藏口径 → 可读文本."""

    def test_no_hidden_roles(self) -> None:
        assert labels.format_hidden_for([]) == "全部角色可见"

    def test_hidden_roles_joined(self) -> None:
        assert labels.format_hidden_for(["viewer", "editor"]) == "对 viewer、editor 隐藏"
