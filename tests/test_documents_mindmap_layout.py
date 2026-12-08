"""思维导图布局：两侧 golden fixtures 对拍（ADR 0256 I4，容差 0）.

``expected.json`` 是唯一裁判：前端 ``mindmapLayout.fixtures.test.ts`` 读同一份文件。
任何一侧改动导致坐标变化都必须同时更新它 —— 本模块只做**比对**，不生成期望值。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from cndb.plugins.documents.services.mindmap.layout import layout_mindmap
from cndb.plugins.documents.services.mindmap.spec import (
    KIND_LABELS,
    KINDS,
    MindmapStyle,
    mind_node_from_dict,
)

FIXTURE_DIR = (
    Path(__file__).resolve().parents[1]
    / "frontend"
    / "src"
    / "components"
    / "Document"
    / "__fixtures__"
    / "mindmapLayout"
)


def _load(name: str) -> dict:
    return json.loads((FIXTURE_DIR / name).read_text(encoding="utf-8"))


INPUTS = _load("inputs.json")["cases"]
EXPECTED = _load("expected.json")["cases"]


@pytest.mark.parametrize("case", INPUTS, ids=[case["id"] for case in INPUTS])
def test_layout_matches_expected_fixture(case: dict) -> None:
    """逐节点坐标与期望值一致（容差 0，含 degraded 与连线折点）."""
    root = mind_node_from_dict(case["root"])
    actual = layout_mindmap(root, MindmapStyle(kind=case["kind"], dir=case["dir"])).to_dict()
    assert actual == EXPECTED[case["id"]]


def test_every_fixture_case_has_expected_entry() -> None:
    """不留孤儿：fixtures 与期望值必须一一对应."""
    assert {case["id"] for case in INPUTS} == set(EXPECTED)


def test_kind_labels_cover_all_kinds() -> None:
    """7 类都要有中文名（面板与导出图注共用一份）."""
    assert set(KIND_LABELS) == set(KINDS)
    assert len(KINDS) == 7


def test_mindmap_kind_uses_radial_layout_on_server() -> None:
    """``mindmap`` 类别：服务端走放射布局（预览 Mermaid / 导出放射，ADR 0256 D8）.

    两侧只承诺内容与层级一致，**不承诺坐标一致** —— 前端对同类返回空结果
    （预览走 Mermaid），因此本类不进 golden fixtures。
    """
    root = mind_node_from_dict(
        {"text": "根", "children": [{"text": "A", "children": []}, {"text": "B", "children": []}]}
    )
    result = layout_mindmap(root, MindmapStyle(kind="mindmap"))
    assert {node.id for node in result.nodes} == {"0", "0.0", "0.1"}
    assert result.degraded == []
    # 放射：两个一级子节点在根的两侧（x 不同）
    children = [node for node in result.nodes if node.depth == 1]
    assert children[0].x != children[1].x


def test_over_limit_degrades_without_artifacts() -> None:
    """超限必须降级且不产出半幅图（I6 / D9）."""
    root = mind_node_from_dict({"text": "根", "children": [{"text": f"子{i}", "children": []} for i in range(301)]})
    result = layout_mindmap(root, MindmapStyle(kind="tree"))
    assert result.nodes == []
    assert result.degraded == ["too-many-nodes"]


def test_fishbone_deep_falls_back_to_tree() -> None:
    """肋深 > 2 层按 tree 重排并保留降级原因（需求方已接受，D9）."""
    root = mind_node_from_dict(
        {
            "text": "缺陷",
            "children": [
                {
                    "text": "人",
                    "children": [{"text": "子因", "children": [{"text": "孙因", "children": []}]}],
                }
            ],
        }
    )
    result = layout_mindmap(root, MindmapStyle(kind="fishbone"))
    assert result.degraded == ["fishbone-depth"]
    # 按 tree 布局：孙节点也在结果里（不丢内容）
    assert len(result.nodes) == 4
