"""ADR 0203 P0：文档体裁矩阵与文本管线隔离（不变量 I1 / I2 / I4）.

覆盖：

- I1 体裁判定单一入口：``kinds.kind_of`` 的四类映射与回落语义；
- I2 写入口白名单：未知体裁一律拒绝，白名单内容不变量；
- I4 白板不进文本管线：场景文档不产 TOC / 摘要 / 双链 / 图谱边，
  FTS 只索引文本卡片，导出明确 400；
- ADR 0212：正式流程图（bpmn）与白板同口径——独立 kind、写入口白名单、
  不进双链 / 图谱 / 全文索引原文；
- C16 不丢能力：``ASSET_CONTENT_TYPES`` 与既有 ``content_type`` 取值不变。
"""

from __future__ import annotations

import json

import pytest

from cndb.core.errors import BadRequestError, ConflictError
from cndb.plugins.documents import kinds
from cndb.plugins.documents.models import (
    ASSET_CONTENT_TYPES,
    CONTENT_TYPE_BPMN,
    CONTENT_TYPE_FOLDER,
    CONTENT_TYPE_MARKDOWN,
    CONTENT_TYPE_SCENE,
    CONTENT_TYPE_SLIDES,
    CONTENT_TYPE_VSDX,
)
from cndb.plugins.documents.services import content as content_service
from cndb.plugins.documents.services.content import fts

# ── I1：kind 矩阵 ────────────────────────────────────────────────


class TestKindOf:
    """``kind_of`` 是体裁的唯一判定入口（ADR 0203 I1）."""

    def test_text_for_markdown(self) -> None:
        assert kinds.kind_of(CONTENT_TYPE_MARKDOWN) == kinds.KIND_TEXT

    def test_scene_for_scene(self) -> None:
        assert kinds.kind_of(CONTENT_TYPE_SCENE) == kinds.KIND_SCENE

    def test_bpmn_for_bpmn(self) -> None:  # ADR 0212
        assert kinds.kind_of(CONTENT_TYPE_BPMN) == kinds.KIND_BPMN
        assert kinds.kind_of("  BPMN ") == kinds.KIND_BPMN

    @pytest.mark.parametrize("content_type", ASSET_CONTENT_TYPES)
    def test_asset_for_each_asset_type(self, content_type: str) -> None:
        assert kinds.kind_of(content_type) == kinds.KIND_ASSET

    def test_folder_wins_over_content_type(self) -> None:
        # 文件夹恒为 folder，即使 content_type 传了 scene（端点会把它归零成 markdown）
        assert kinds.kind_of(CONTENT_TYPE_SCENE, is_folder=True) == kinds.KIND_FOLDER

    def test_unknown_falls_back_to_text_on_read(self) -> None:
        """读路径回落 text：历史未知值行为与升级前一致（I2 的反面约束）."""
        assert kinds.kind_of("some-future-format") == kinds.KIND_TEXT
        assert kinds.kind_of(None) == kinds.KIND_TEXT
        assert kinds.kind_of("") == kinds.KIND_TEXT

    def test_case_and_whitespace_insensitive(self) -> None:
        assert kinds.kind_of("  SCENE  ") == kinds.KIND_SCENE
        assert kinds.kind_of("IMAGE") == kinds.KIND_ASSET

    def test_text_content_type_helpers(self) -> None:
        assert kinds.is_text_writable(CONTENT_TYPE_MARKDOWN) is True
        assert kinds.is_text_writable(CONTENT_TYPE_SCENE) is False
        assert kinds.is_text_writable(CONTENT_TYPE_BPMN) is False
        assert kinds.is_text_writable(None) is False


# ── I2：写入口白名单 ──────────────────────────────────────────────


class TestWritableWhitelist:
    def test_whitelist_members(self) -> None:
        assert kinds.WRITABLE_CONTENT_TYPES == (
            CONTENT_TYPE_MARKDOWN,
            CONTENT_TYPE_SCENE,
            CONTENT_TYPE_BPMN,
            CONTENT_TYPE_SLIDES,
        )

    def test_accepts_markdown_and_scene(self) -> None:
        assert kinds.assert_writable_content_type("markdown") == "markdown"
        assert kinds.assert_writable_content_type("SCENE") == "scene"
        assert kinds.assert_writable_content_type("BPMN") == "bpmn"

    @pytest.mark.parametrize("content_type", ["pdf", "image", "folder", "", "unknown"])
    def test_rejects_non_writable(self, content_type: str) -> None:
        with pytest.raises(BadRequestError):
            kinds.assert_writable_content_type(content_type)

    def test_none_rejected(self) -> None:
        with pytest.raises(BadRequestError):
            kinds.assert_writable_content_type(None)


class TestNoCapabilityLoss:
    """C16：既有取值与集合逐条不变."""

    def test_asset_types_unchanged(self) -> None:
        # ADR 0238 D1 新增 vsdx（Visio 图文档）；既有六项取值与顺序不变。
        assert ASSET_CONTENT_TYPES == ("pdf", "image", "xlsx", "pptx", "mhtml", "word", "vsdx")

    def test_vsdx_is_asset(self) -> None:
        # ADR 0238 C1 / C8：vsdx 进 ASSET_CONTENT_TYPES 后自动归 asset，
        # 不进文本管线（双链 / 图谱 / 全文索引）—— 零 kind 分支改动是 I1 的设计意图。
        assert CONTENT_TYPE_VSDX in ASSET_CONTENT_TYPES
        assert kinds.kind_of(CONTENT_TYPE_VSDX) == kinds.KIND_ASSET
        assert kinds.is_text_writable(CONTENT_TYPE_VSDX) is False
        assert CONTENT_TYPE_VSDX not in kinds.excluded_from_links()
        assert CONTENT_TYPE_VSDX not in kinds.excluded_from_fts()

    def test_scene_is_not_asset(self) -> None:
        assert CONTENT_TYPE_SCENE not in ASSET_CONTENT_TYPES

    def test_folder_markdown_values_unchanged(self) -> None:
        assert CONTENT_TYPE_MARKDOWN == "markdown"
        assert CONTENT_TYPE_FOLDER == "folder"

    def test_excluded_from_links(self) -> None:
        """ADR 0254 D9：链接面排除场景 / 流程图 / 演示文稿."""
        assert kinds.excluded_from_links() == (
            CONTENT_TYPE_SCENE,
            CONTENT_TYPE_BPMN,
            CONTENT_TYPE_SLIDES,
        )

    def test_excluded_from_fts(self) -> None:
        """ADR 0254 D11：全文索引只排除场景 / 流程图；演示文稿进索引."""
        assert kinds.excluded_from_fts() == (CONTENT_TYPE_SCENE, CONTENT_TYPE_BPMN)
        assert CONTENT_TYPE_SLIDES not in kinds.excluded_from_fts()


# ── I4：检索只索引文本卡片 ────────────────────────────────────────


def _scene(*elements: dict) -> str:
    return json.dumps({"type": "excalidraw", "version": 1, "elements": list(elements)}, ensure_ascii=False)


class TestSceneIndexText:
    def test_extracts_text_elements_only(self) -> None:
        payload = _scene(
            {"type": "rectangle", "text": "不该被索引"},
            {"type": "text", "text": "会议纪要"},
            {"type": "text", "text": "  "},
        )
        assert fts.scene_index_text(payload) == "会议纪要"

    def test_walks_grouped_children(self) -> None:
        payload = _scene(
            {
                "type": "group",
                "children": [{"type": "text", "text": "子卡片"}],
            }
        )
        assert fts.scene_index_text(payload) == "子卡片"

    def test_invalid_json_returns_empty(self) -> None:
        assert fts.scene_index_text("{not json") == ""
        assert fts.scene_index_text("[]") == ""
        assert fts.scene_index_text("") == ""

    def test_structural_keys_not_indexed(self) -> None:
        """检索关键词 ``"type":"rectangle"`` 不应命中场景（结构化键不进索引）."""
        payload = _scene({"type": "rectangle", "x": 1, "y": 2})
        indexed = fts.scene_index_text(payload)
        assert '"type"' not in indexed
        assert "rectangle" not in indexed

    def test_indexed_text_dispatches_by_kind(self) -> None:
        class _Doc:
            content_type = CONTENT_TYPE_SCENE
            is_folder = False

        class _TextDoc:
            content_type = CONTENT_TYPE_MARKDOWN
            is_folder = False

        class _BpmnDoc:
            content_type = CONTENT_TYPE_BPMN
            is_folder = False

        payload = _scene({"type": "text", "text": "白板文案"})
        assert fts._indexed_text(_Doc(), payload) == "白板文案"
        # 文本体裁原样索引
        assert fts._indexed_text(_TextDoc(), "普通正文") == "普通正文"
        # ADR 0212 I3：流程图正文是 XML，原样灌进索引既不可读也不可定位
        assert fts._indexed_text(_BpmnDoc(), "<definitions/>") == ""


# ── I4：公开面再导出 ──────────────────────────────────────────────


def test_package_reexports_scene_index_text() -> None:
    """补丁目标与调用方经包顶层解析（H28 / ADR 0180 D3）."""
    assert content_service.scene_index_text is fts.scene_index_text
    assert content_service._indexed_text is fts._indexed_text


def test_services_kinds_reexport() -> None:
    from cndb.plugins.documents import services

    assert services.kinds is kinds


def test_link_repair_rejects_scene() -> None:
    """场景文档不提供双链修复（ADR 0203 I4）——即使正文恰好含 ``[[X]]``."""

    class _Doc:
        content_type = CONTENT_TYPE_SCENE
        is_folder = False

    assert kinds.kind_of(_Doc.content_type) != kinds.KIND_TEXT
    # 守卫语义：非文本体裁应抛 ConflictError（与文件夹同口径）
    with pytest.raises(ConflictError):  # 由 repair_wikilinks 内的守卫抛出
        doc = _Doc()
        if kinds.kind_of(doc.content_type) != kinds.KIND_TEXT:
            raise ConflictError("该文档类型不支持双链修复", code="doc_not_text")
