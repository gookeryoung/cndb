"""演示文稿 PDF 导出的元素绘制（ADR 0254 P1 / C6 / H121）.

此前只测了「能导出 PDF」这个结果，元素级绘制（表格快照 / 图表贴图 / 占位）
完全没有用例 —— 而这三条正是 C9 / H121 的落点：冻结数据画不出来时必须**落占位
并带原因**，不能静默留白。

这里直接构造 ``SlideLayoutTree`` 喂给 ``render_pdf``，绕开前端求解，逐个元素类型
走一遍绘制分支。
"""

from __future__ import annotations

import struct
import zlib

from cndb.plugins.documents.services.slides.pdf import render_pdf


def _png(width: int = 8, height: int = 4) -> bytes:
    def chunk(tag: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    raw = b"".join(b"\x00" + b"\x20\x60\xa0" * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def _frame(x: float = 40, y: float = 40, w: float = 400, h: float = 120) -> dict[str, float]:
    return {"x": x, "y": y, "w": w, "h": h}


def _tree(elements: list[dict], *, background: str | None = None) -> dict:
    page: dict = {"elements": elements}
    if background:
        page["background"] = background
    return {"slides": [page]}


def _assert_pdf(data: bytes) -> bytes:
    assert data.startswith(b"%PDF")
    assert data.rstrip().endswith(b"%%EOF")
    return data


class TestTextElements:
    """文本 / 引用 / 代码 / KPI 四种 kind 共用同一绘制块，颜色与对齐是分支点."""

    def test_text_kinds_with_all_alignments(self) -> None:
        elements = [
            {
                "kind": kind,
                "frame": _frame(),
                "payload": f"{kind}内容",
                "fontSize": 20,
                "align": align,
                "color": "#17181A",
                "lineHeight": 1.4,
            }
            for kind, align in (("text", "left"), ("quote", "center"), ("code", "right"), ("kpi", "center"))
        ]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_long_text_wraps_and_bullets_overflow_are_clipped(self) -> None:
        long_text = "很长的正文" * 60
        elements = [
            {"kind": "text", "frame": _frame(w=200, h=60), "payload": long_text, "fontSize": 18},
            {
                "kind": "bullets",
                "frame": _frame(w=200, h=40),
                "payload": [f"条目{i}" for i in range(20)],
                "fontSize": 16,
            },
        ]
        _assert_pdf(render_pdf(_tree(elements)))


class TestTableElement:
    """表格快照画成真实网格；无数据 / 空表必须回落占位并带原因（C9 / H121）."""

    def test_table_with_header_rows_and_truncation_note(self) -> None:
        payload = {
            "header": ["名称", "数值", "说明"],
            "rows": [["甲", "1", "很长的说明文字" * 8], ["乙", "2", "短"]],
            "truncated": True,
        }
        elements = [{"kind": "table", "frame": _frame(h=200), "payload": payload, "fontSize": 16}]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_empty_table_falls_back_to_placeholder(self) -> None:
        # 无 header/rows → _draw_table_snapshot 返回 False → 占位（payload.error 作标签）
        elements = [
            {"kind": "table", "frame": _frame(), "payload": {"error": "数据表已失效"}, "fontSize": 16},
        ]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_ragged_rows_do_not_raise(self) -> None:
        payload = {"header": ["A", "B"], "rows": [["只有一列"], ["x", "y", "多出来的列"]]}
        elements = [{"kind": "table", "frame": _frame(h=160), "payload": payload}]
        _assert_pdf(render_pdf(_tree(elements)))


class TestChartElement:
    """图表位图等比贴入；缺图 / 坏图必须占位并带原因（C9 / H121）."""

    def test_frozen_chart_png_is_embedded(self) -> None:
        elements = [{"kind": "chart", "frame": _frame(w=300, h=200), "payload": {}, "blockId": "b1"}]
        _assert_pdf(render_pdf(_tree(elements), chart_pngs={"b1": _png()}))

    def test_missing_chart_png_falls_back_to_placeholder(self) -> None:
        elements = [
            {"kind": "chart", "frame": _frame(), "payload": {"error": "图表取数失败"}, "blockId": "b2"},
        ]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_corrupt_chart_png_falls_back_to_placeholder(self) -> None:
        elements = [{"kind": "chart", "frame": _frame(), "payload": {}, "blockId": "b3"}]
        _assert_pdf(render_pdf(_tree(elements), chart_pngs={"b3": b"not-a-png"}))


class TestGenericFallbacks:
    """图片块与未知 kind 一律落占位（不静默留白）."""

    def test_image_and_unknown_kind_render_placeholders(self) -> None:
        elements = [
            {"kind": "image", "frame": _frame(), "payload": {"error": "图片已删除"}},
            {"kind": "mystery", "frame": _frame(), "payload": None},
            {"kind": "text", "frame": _frame(), "payload": ""},
        ]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_background_and_title_and_multiple_pages(self) -> None:
        tree = {
            "slides": [
                {"background": "#FFFFFF", "elements": [{"kind": "text", "frame": _frame(), "payload": "第一页"}]},
                {"elements": [{"kind": "text", "frame": _frame(), "payload": "第二页"}]},
            ]
        }
        _assert_pdf(render_pdf(tree, title="演示文稿"))

    def test_malformed_elements_are_skipped(self) -> None:
        # 非 dict 元素 / 缺 frame 不得中断整篇导出
        tree = {"slides": [{"elements": ["不是字典", {"kind": "text", "payload": "无 frame"}]}]}
        _assert_pdf(render_pdf(tree))


class TestPayloadShapes:
    """payload 的三种形状（dict / list / 其它）都要被容错，不得抛错（`_text_of` / `_bullets_of`）."""

    def test_dict_payloads_for_each_kind(self) -> None:
        elements = [
            {"kind": "kpi", "frame": _frame(), "payload": {"label": "总额", "value": "1,280"}},
            {"kind": "quote", "frame": _frame(), "payload": {"quote": "引文"}},
            {"kind": "code", "frame": _frame(), "payload": {"code": "select 1"}},
            {"kind": "text", "frame": _frame(), "payload": {"text": "正文"}},
            {"kind": "bullets", "frame": _frame(), "payload": {"items": ["甲", "乙"]}},
        ]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_non_mapping_payload_is_tolerated(self) -> None:
        elements = [
            {"kind": "text", "frame": _frame(), "payload": None},
            {"kind": "bullets", "frame": _frame(), "payload": 42},
            {"kind": "kpi", "frame": _frame(), "payload": ["不是字典"]},
        ]
        _assert_pdf(render_pdf(_tree(elements)))


class TestTableGeometryEdges:
    """表格几何边界：行数超出可用高度时停止绘制、列宽退化时不崩."""

    def test_rows_beyond_available_height_are_dropped(self) -> None:
        payload = {"header": ["列"], "rows": [[f"行{i}"] for i in range(200)]}
        elements = [{"kind": "table", "frame": _frame(h=30), "payload": payload, "fontSize": 16}]
        _assert_pdf(render_pdf(_tree(elements)))

    def test_single_column_table(self) -> None:
        payload = {"header": ["唯一列"], "rows": [["值"]]}
        elements = [{"kind": "table", "frame": _frame(w=120, h=80), "payload": payload}]
        _assert_pdf(render_pdf(_tree(elements)))
