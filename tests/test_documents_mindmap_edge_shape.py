"""思维导图连线线形：双侧镜像对拍（ADR 0259 I2 / P2）.

``__fixtures__/edgeShape/`` 是唯一裁判：前端 ``edgeShape.fixtures.test.ts`` 读同一批
文件。本模块只**比对**，不生成期望值。

另外三条独立断言（不依赖 fixture）：
1. `elbow` 对 tidy-tree 必须与 `LayoutResult.edges[].path` **逐点相等**（I2 / I3 关键）；
2. `fishbone` 一律 `native`（I5：斜肋不能被通用重塑画歪）；
3. 布局零改动（I1 / H125）：同一 deck 在有 / 无线形模块参与下 `LayoutResult` 相等。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from cndb.plugins.documents.services.mindmap.edge_shape import (
    SHAPE_CURVE,
    SHAPE_ELBOW,
    SHAPE_NATIVE,
    SHAPE_ROUNDED,
    SHAPE_STRAIGHT,
    EdgeShapeContext,
    clamp_line_width,
    resolve_line_shape,
    round_half_up,
    shape_edges,
)
from cndb.plugins.documents.services.mindmap.layout import (
    LayoutEdge,
    LayoutNode,
    layout_mindmap,
)
from cndb.plugins.documents.services.mindmap.spec import MindmapStyle, MindNode, mind_node_from_dict
from cndb.plugins.documents.services.mindmap.theme import mindmap_paint

FIXTURE_DIR = (
    Path(__file__).resolve().parents[1] / "frontend" / "src" / "components" / "Document" / "__fixtures__" / "edgeShape"
)


def _load(name: str) -> dict:
    return json.loads((FIXTURE_DIR / name).read_text(encoding="utf-8"))


INPUTS = _load("inputs.json")["cases"]
EXPECTED = _load("expected.json")


def _nodes(case: dict) -> list[LayoutNode]:
    return [
        LayoutNode(
            id=node["id"],
            lines=list(node["lines"]),
            x=node["x"],
            y=node["y"],
            w=node["w"],
            h=node["h"],
            depth=node["depth"],
        )
        for node in case["nodes"]
    ]


def _edges(case: dict) -> list[LayoutEdge]:
    return [
        LayoutEdge(from_=edge["from"], to=edge["to"], path=[tuple(p) for p in edge["path"]]) for edge in case["edges"]
    ]


def _ctx(case: dict) -> EdgeShapeContext:
    return EdgeShapeContext(
        kind=case["kind"],
        dir=case["dir"],
        line_width=float(case["lineWidth"]),
        arrow=case["arrow"],
        corner_radius=float(case["cornerRadius"]),
    )


@pytest.mark.parametrize("case", INPUTS, ids=[case["id"] for case in INPUTS])
def test_shaped_edges_match_fixture(case: dict) -> None:
    """与前端重塑结果逐点一致（容差 0）."""
    actual = [edge.to_dict() for edge in shape_edges(_nodes(case), _edges(case), case["shape"], _ctx(case))]
    assert actual == EXPECTED[case["id"]]


def test_fixture_cases_have_expected_entries() -> None:
    assert {case["id"] for case in INPUTS} == set(EXPECTED)


# ── elbow 精确重建 tidy-tree（I2 / I3） ──────────────────────────────


def _sample_tree() -> MindNode:
    return mind_node_from_dict(
        {
            "text": "根",
            "children": [
                {"text": "A", "children": [{"text": "A1", "children": []}]},
                {"text": "B", "children": []},
            ],
        }
    )


@pytest.mark.parametrize(
    ("kind", "direction"),
    [
        ("orgchart", None),
        ("tree", None),
        ("brace", None),
        ("logic", "lr"),
        ("logic", "td"),
        ("logic", "rl"),
        ("logic", "bu"),
    ],
)
def test_elbow_rebuilds_tidy_tree_paths_exactly(kind: str, direction: str | None) -> None:
    """`elbow` 必须与布局折线**逐点相等**（不是近似）."""
    result = layout_mindmap(_sample_tree(), MindmapStyle(kind=kind, dir=direction))
    shaped = shape_edges(
        list(result.nodes),
        list(result.edges),
        SHAPE_ELBOW,
        EdgeShapeContext(kind=kind, dir=direction),
    )
    assert len(shaped) == len(result.edges)
    for index, edge in enumerate(shaped):
        assert edge.path == list(result.edges[index].path)


def test_straight_and_curve_keep_layout_anchors() -> None:
    """`straight` / `curve` 的端点必须与布局首末点一致（锚点口径）."""
    result = layout_mindmap(_sample_tree(), MindmapStyle(kind="logic", dir="lr"))
    for shape in (SHAPE_STRAIGHT, SHAPE_CURVE):
        shaped = shape_edges(
            list(result.nodes),
            list(result.edges),
            shape,
            EdgeShapeContext(kind="logic", dir="lr"),
        )
        for index, edge in enumerate(shaped):
            original = result.edges[index].path
            assert edge.path[0] == original[0]
            assert edge.path[-1] == original[-1]


# ── 判定顺序 / 例外 ──────────────────────────────────────────────────


def test_fishbone_is_always_native() -> None:
    """I5：鱼骨斜肋不参与通用重塑（线宽 / 箭头仍生效）."""
    for theme in ("auto", "classic", "ocean", "mono"):
        assert resolve_line_shape("fishbone", mindmap_paint(theme)) == SHAPE_NATIVE


def test_theme_shape_wins_over_structure_default() -> None:
    assert resolve_line_shape("logic", mindmap_paint("mono")) == SHAPE_STRAIGHT
    assert resolve_line_shape("balanced", mindmap_paint("classic")) == SHAPE_ELBOW
    assert resolve_line_shape("tree", mindmap_paint("ocean")) == SHAPE_ROUNDED


def test_auto_theme_resolves_to_classic_on_export() -> None:
    """ADR 0259 §4 边界 8：导出侧 auto 取 classic 的 elbow（不是按结构兜底）."""
    assert resolve_line_shape("balanced", mindmap_paint("auto")) == SHAPE_ELBOW


def test_native_keeps_layout_points() -> None:
    result = layout_mindmap(_sample_tree(), MindmapStyle(kind="fishbone"))
    shaped = shape_edges(
        list(result.nodes),
        list(result.edges),
        SHAPE_NATIVE,
        EdgeShapeContext(kind="fishbone"),
    )
    for index, edge in enumerate(shaped):
        assert edge.path == list(result.edges[index].path)


# ── 线宽 / 取整 ──────────────────────────────────────────────────────


def test_clamp_line_width() -> None:
    assert clamp_line_width(0.2) == 1.0
    assert clamp_line_width(9) == 2.4
    assert clamp_line_width(1.8) == 1.8
    assert clamp_line_width(float("nan")) == 1.4
    assert clamp_line_width(None) == 1.4


def test_round_half_up_is_not_bankers_rounding() -> None:
    assert round(0.5) == 0
    assert round_half_up(0.5) == 1
    assert round(2.5) == 2
    assert round_half_up(2.5) == 3


# ── 退化边 / 确定性 ──────────────────────────────────────────────────


def test_degenerate_path_has_no_arrow() -> None:
    nodes = [LayoutNode(id="0", lines=["a"], x=0, y=0, w=10, h=10, depth=0)]
    shaped = shape_edges(
        nodes,
        [LayoutEdge(from_="0", to="1", path=[(10.0, 10.0), (10.0, 10.0)])],
        SHAPE_NATIVE,
        EdgeShapeContext(kind="logic", dir="lr", arrow="end"),
    )
    assert shaped[0].path == [(10, 10)]
    assert shaped[0].arrow_head is None


def test_missing_nodes_fall_back_to_layout_points() -> None:
    shaped = shape_edges(
        [],
        [LayoutEdge(from_="a", to="b", path=[(0.0, 0.0), (10.0, 10.0)])],
        SHAPE_ELBOW,
        EdgeShapeContext(kind="logic", dir="lr"),
    )
    assert shaped[0].path == [(0, 0), (10, 10)]


def test_deterministic() -> None:
    case = INPUTS[0]
    first = [edge.to_dict() for edge in shape_edges(_nodes(case), _edges(case), case["shape"], _ctx(case))]
    second = [edge.to_dict() for edge in shape_edges(_nodes(case), _edges(case), case["shape"], _ctx(case))]
    assert first == second


def test_layout_is_untouched_by_shaping() -> None:
    """I1 / H125：布局产物与是否做线形重塑无关（重塑是纯函数，不回写）."""
    result = layout_mindmap(_sample_tree(), MindmapStyle(kind="orgchart"))
    before = result.to_dict()
    shape_edges(
        list(result.nodes),
        list(result.edges),
        SHAPE_ROUNDED,
        EdgeShapeContext(kind="orgchart", corner_radius=6),
    )
    assert result.to_dict() == before


# ── 分支补齐（覆盖率门禁）：夹取异常 / 退化几何 / 零长段 ────────────────


def test_clamp_line_width_handles_unparsable_values() -> None:
    """非数字字符串走 `except` 分支（主题表被外部改坏时不崩）."""
    assert clamp_line_width("abc") == 1.4  # type: ignore[arg-type]
    assert clamp_line_width("1.8") == 1.8  # type: ignore[arg-type]


def test_rounded_skips_zero_radius_corner() -> None:
    """相邻段长度为 0 时该角不生成圆弧（`radius <= 0` 分支）."""
    nodes = [
        LayoutNode(id="0", lines=["a"], x=0, y=0, w=10, h=10, depth=0),
        LayoutNode(id="1", lines=["b"], x=10, y=0, w=10, h=10, depth=1),
    ]
    # 三点折线且中间点与末点重合 → 第二个角的两段之一长度为 0
    shaped = shape_edges(
        nodes,
        [LayoutEdge(from_="0", to="1", path=[(0.0, 0.0), (5.0, 0.0), (5.0, 0.0), (10.0, 0.0)])],
        SHAPE_ROUNDED,
        EdgeShapeContext(kind="logic", dir="lr", corner_radius=6),
    )
    assert shaped  # 不抛错即可，形状退化由去重兜住


def test_arrow_head_returns_none_for_zero_length_segment() -> None:
    shaped = shape_edges(
        [LayoutNode(id="0", lines=["a"], x=0, y=0, w=10, h=10, depth=0)],
        [LayoutEdge(from_="0", to="1", path=[(5.0, 5.0), (5.0, 5.0), (5.0, 5.0)])],
        SHAPE_NATIVE,
        EdgeShapeContext(kind="logic", dir="lr", arrow="end"),
    )
    assert shaped[0].arrow_head is None


def test_move_toward_zero_length_returns_origin() -> None:
    from cndb.plugins.documents.services.mindmap.edge_shape import _move_toward

    assert _move_toward((1.0, 2.0), (1.0, 2.0), 5.0) == (1.0, 2.0)


class TestRenderBranches:
    """`mindmap/render.py` 的缺省涂装 / 空布局 / 括号装饰 / 空文本分支."""

    def test_empty_layout_returns_blank_canvas(self) -> None:
        from cndb.plugins.documents.services.mindmap.layout import LayoutResult
        from cndb.plugins.documents.services.mindmap.render import layout_to_document

        document = layout_to_document(LayoutResult())
        assert document.elements == []

    def test_default_paint_when_omitted(self) -> None:
        from cndb.plugins.documents.services.mindmap.render import layout_to_document

        result = layout_mindmap(_sample_tree(), MindmapStyle(kind="orgchart"))
        # 不传 paint → 走 classic 兜底
        assert layout_to_document(result).elements

    def test_brace_nodes_draw_decoration(self) -> None:
        from cndb.plugins.documents.services.mindmap.render import layout_to_document

        result = layout_mindmap(_sample_tree(), MindmapStyle(kind="brace"))
        assert any(node.brace for node in result.nodes)
        elements = layout_to_document(result, kind="brace", direction=None).elements
        # 括号装饰 = 额外的竖线段
        assert len([item for item in elements if item.kind == "line"]) > len(result.edges)

    def test_blank_node_lines_are_skipped(self) -> None:
        from cndb.plugins.documents.services.mindmap.layout import LayoutNode, LayoutResult
        from cndb.plugins.documents.services.mindmap.render import layout_to_document

        result = LayoutResult(
            width=200,
            height=100,
            nodes=[
                LayoutNode(id="0", lines=["", "有字"], x=0, y=0, w=100, h=40, depth=0),
            ],
            edges=[],
        )
        texts = [item.content for item in layout_to_document(result).elements if item.kind == "text"]
        assert texts == ["有字"]

    def test_arrow_drawn_for_shaped_edges(self) -> None:
        from cndb.plugins.documents.services.mindmap.render import layout_to_document
        from cndb.plugins.documents.services.mindmap.theme import export_paint

        result = layout_mindmap(_sample_tree(), MindmapStyle(kind="orgchart"))
        paint, _reason = export_paint("ocean")
        elements = layout_to_document(result, paint=paint, kind="orgchart").elements
        # ocean 主题带箭头 → 会出现填充 path（三角形）
        assert any(item.kind == "path" for item in elements)
