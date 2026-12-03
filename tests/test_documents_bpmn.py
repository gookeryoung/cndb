"""ADR 0212 P1：正式流程图服务的判定层测试（上限 / 校验 / 导出薄层）.

覆盖 D5（服务端权威校验）、D6（禁外部实体、2 MiB 上限）、D7（导出格式口径）。
写路径与接口层由 ``test_documents_bpmn_api.py`` 覆盖。
"""

from __future__ import annotations

import pytest

from cndb.plugins.documents.services import bpmn
from cndb.plugins.documents.services.bpmn import export as bpmn_export
from cndb.plugins.documents.services.bpmn import limits, validate

BPMN_NS = "http://www.omg.org/spec/BPMN/20100524/MODEL"


def _diagram(*body: str) -> str:
    inner = "".join(body) or '<process id="Process_1" isExecutable="false" />'
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<definitions xmlns="{BPMN_NS}" id="Definitions_1">{inner}</definitions>'
    )


# ── 校验 ──────────────────────────────────────────────────────────


class TestValidateDiagram:
    def test_accepts_minimal_process(self) -> None:
        doc = bpmn.validate_diagram(_diagram())
        assert doc.processes == ("Process_1",)
        assert doc.collaborations == ()
        assert doc.is_collaboration is False

    def test_accepts_collaboration(self) -> None:
        content = _diagram(
            '<collaboration id="Collaboration_1">'
            '<participant id="Participant_1" processRef="Process_1" />'
            "</collaboration>",
            '<process id="Process_1" isExecutable="false" />',
        )
        doc = bpmn.validate_diagram(content)
        assert doc.collaborations == ("Collaboration_1",)
        assert doc.is_collaboration is True

    def test_accepts_prefixed_namespace(self) -> None:
        """外部工具常见 ``bpmn:definitions`` 前缀写法，同样合法."""
        content = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<bpmn:definitions xmlns:bpmn="{BPMN_NS}" id="D1">'
            '<bpmn:process id="P1" isExecutable="false" />'
            "</bpmn:definitions>"
        )
        assert bpmn.validate_diagram(content).processes == ("P1",)

    def test_accepts_bpmndi_extension(self) -> None:
        """带 DI（图形布局）的完整文档必须通过——编辑器保存的就是这种."""
        content = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<definitions xmlns="{BPMN_NS}"'
            ' xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"'
            ' xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"'
            ' xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="D1">'
            '<process id="P1" isExecutable="false" />'
            '<bpmndi:BPMNDiagram id="BPMNDiagram_1"><bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="P1" />'
            "</bpmndi:BPMNDiagram>"
            "</definitions>"
        )
        assert bpmn.validate_diagram(content).processes == ("P1",)

    def test_rejects_non_xml(self) -> None:
        with pytest.raises(bpmn.DiagramError) as exc:
            bpmn.validate_diagram("hello")
        assert exc.value.diagram_code == validate.ERROR_INVALID
        assert exc.value.code == "diagram_invalid"
        assert exc.value.status_code == 400

    def test_rejects_empty(self) -> None:
        with pytest.raises(bpmn.DiagramError):
            bpmn.validate_diagram("")

    def test_rejects_wrong_root(self) -> None:
        with pytest.raises(bpmn.DiagramError):
            bpmn.validate_diagram("<html><body /></html>")

    def test_rejects_foreign_namespace_root(self) -> None:
        """根名对了但命名空间不对：不能当成 BPMN 收下."""
        with pytest.raises(bpmn.DiagramError):
            bpmn.validate_diagram('<definitions xmlns="https://example.com/not-bpmn" id="D1"><process /></definitions>')

    def test_rejects_definitions_without_process_or_collaboration(self) -> None:
        with pytest.raises(bpmn.DiagramError) as exc:
            bpmn.validate_diagram(_diagram("") if False else f'<definitions xmlns="{BPMN_NS}" id="D1" />')
        assert exc.value.diagram_code == validate.ERROR_INVALID

    def test_rejects_doctype(self) -> None:
        content = (
            '<?xml version="1.0"?>'
            '<!DOCTYPE definitions [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'
            f'<definitions xmlns="{BPMN_NS}" id="D1"><process id="P1" />&xxe;</definitions>'
        )
        with pytest.raises(bpmn.DiagramError) as exc:
            bpmn.validate_diagram(content)
        assert exc.value.diagram_code == validate.ERROR_INVALID
        assert "DOCTYPE" in (exc.value.detail or "") or "实体" in (exc.value.detail or "")

    def test_rejects_entity_declaration(self) -> None:
        content = (
            '<?xml version="1.0"?>'
            '<!DOCTYPE definitions [<!ENTITY boom "boom">]>'
            f'<definitions xmlns="{BPMN_NS}" id="D1"><process id="P1" />&boom;</definitions>'
        )
        with pytest.raises(bpmn.DiagramError):
            bpmn.validate_diagram(content)

    def test_rejects_lowercase_doctype_marker(self) -> None:
        """标记比对不区分大小写：``<!doctype`` 一样要拦."""
        content = (
            '<?xml version="1.0"?>'
            "<!doctype definitions>"
            f'<definitions xmlns="{BPMN_NS}" id="D1"><process id="P1" /></definitions>'
        )
        with pytest.raises(bpmn.DiagramError):
            bpmn.validate_diagram(content)

    def test_rejects_oversize_with_413(self) -> None:
        """体积先于解析判定（便宜到贵），且是 413 而非 400."""
        big = _diagram() + " " * (limits.MAX_DIAGRAM_BYTES + 1)
        with pytest.raises(bpmn.DiagramError) as exc:
            bpmn.validate_diagram(big)
        assert exc.value.diagram_code == validate.ERROR_TOO_LARGE
        assert exc.value.status_code == 413
        assert exc.value.code == "diagram_too_large"

    def test_ensure_diagram_is_thin_wrapper(self) -> None:
        bpmn.ensure_diagram(_diagram())
        with pytest.raises(bpmn.DiagramError):
            bpmn.ensure_diagram("nope")


class TestDiagramSummary:
    def test_process_counts(self) -> None:
        summary = bpmn.diagram_summary(_diagram())
        assert "1" in summary
        assert "流程" in summary

    def test_collaboration_summary(self) -> None:
        content = _diagram(
            '<collaboration id="C1"><participant id="Pt1" processRef="Process_1" /></collaboration>',
            '<process id="Process_1" isExecutable="false" />',
        )
        assert "协作" in bpmn.diagram_summary(content)

    def test_invalid_returns_empty(self) -> None:
        assert bpmn.diagram_summary("not xml") == ""


# ── 导出薄层 ──────────────────────────────────────────────────────


class TestExportFormats:
    def test_normalize_aliases(self) -> None:
        assert bpmn.normalize_diagram_format("xml") == bpmn_export.FORMAT_XML
        assert bpmn.normalize_diagram_format("BPMN") == bpmn_export.FORMAT_XML
        assert bpmn.normalize_diagram_format(" bpmn20 ") == bpmn_export.FORMAT_XML

    def test_svg_png_not_server_side(self) -> None:
        """SVG / PNG 在浏览器侧渲染：服务端不认这两个格式名（D7）。

        这里刻意断言 ``None``：``svg`` / ``png`` 同时是白板的导出格式，
        流程图侧也认会抢走白板的格式分派（见 ``export._ALIASES`` 注释）。
        """
        assert bpmn.normalize_diagram_format("svg") is None
        assert bpmn.normalize_diagram_format("png") is None
        assert bpmn_export.FORMAT_SVG in bpmn_export.CLIENT_SIDE_FORMATS
        assert bpmn_export.FORMAT_PNG in bpmn_export.CLIENT_SIDE_FORMATS

    def test_unknown_returns_none(self) -> None:
        assert bpmn.normalize_diagram_format("docx") is None
        assert bpmn.normalize_diagram_format(None) is None
        assert bpmn.normalize_diagram_format("") is None

    def test_supported_formats_is_xml_only(self) -> None:
        assert bpmn.SUPPORTED_DIAGRAM_FORMATS == (bpmn_export.FORMAT_XML,)

    def test_export_diagram_returns_utf8_bytes(self) -> None:
        content = _diagram()
        payload = bpmn.export_diagram(content, bpmn_export.FORMAT_XML)
        assert isinstance(payload, bytes)
        assert payload.decode("utf-8") == content

    def test_export_diagram_rejects_client_side_format(self) -> None:
        with pytest.raises(ValueError):
            bpmn.export_diagram(_diagram(), bpmn_export.FORMAT_PNG)

    def test_content_type_and_extension(self) -> None:
        assert bpmn.export_content_type(bpmn_export.FORMAT_XML) == "application/xml"
        assert bpmn.export_extension(bpmn_export.FORMAT_XML) == "bpmn"

    def test_filename_sanitizes(self) -> None:
        assert bpmn.export_filename("流程/图 1", bpmn_export.FORMAT_XML) == "流程_图 1.bpmn"
        assert bpmn.export_filename("   ", bpmn_export.FORMAT_XML) == "diagram.bpmn"
        assert bpmn.export_filename("", bpmn_export.FORMAT_XML) == "diagram.bpmn"

    def test_limits_constants(self) -> None:
        assert limits.MAX_DIAGRAM_BYTES == 2 * 1024 * 1024
        assert limits.BPMN_MODEL_NS == BPMN_NS
        assert "<!DOCTYPE" in limits.FORBIDDEN_XML_MARKERS
        assert "<!ENTITY" in limits.FORBIDDEN_XML_MARKERS

    def test_package_reexports(self) -> None:
        assert bpmn.validate_diagram is validate.validate_diagram
        assert bpmn.export_diagram is bpmn_export.export_diagram


# ── 修改申请元素级摘要（ADR 0212 D9 / P2）──────────────────────────


def _with_shapes(*shapes: str) -> str:
    """带 DI 段的完整流程图：``shapes`` 为若干 ``<bpmndi:BPMNShape .../>`` 片段."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<definitions xmlns="{BPMN_NS}" '
        'xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" '
        'xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" '
        'id="Definitions_1" targetNamespace="http://cndb.example/bpmn">'
        '<process id="Process_1" isExecutable="false">'
        '<task id="Task_1" name="审批" />'
        '<task id="Task_2" name="归档" />'
        "</process>"
        '<bpmndi:BPMNDiagram id="BPMNDiagram_1">'
        '<bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1">'
        f"{''.join(shapes)}"
        "</bpmndi:BPMNPlane>"
        "</bpmndi:BPMNDiagram>"
        "</definitions>"
    )


_DI_1 = '<bpmndi:BPMNShape id="Task_1_di" bpmnElement="Task_1"><dc:Bounds x="100" y="100" width="100" height="80" /></bpmndi:BPMNShape>'
_DI_2 = '<bpmndi:BPMNShape id="Task_2_di" bpmnElement="Task_2"><dc:Bounds x="300" y="100" width="100" height="80" /></bpmndi:BPMNShape>'


class TestDiagramDiff:
    def test_identical_diagrams_have_no_change(self) -> None:
        content = _with_shapes(_DI_1, _DI_2)
        diff = bpmn.compare_diagram_elements(content, content)
        assert diff.changed is False
        assert diff.summary() == "流程图无变化"
        assert diff.to_payload()["name_changes"] == []

    def test_detects_added_element(self) -> None:
        # 注意 ``_diagram`` 的 body 非空时不会自动补默认 process，这里显式带上
        process = '<process id="Process_1" isExecutable="false">'
        before = _diagram(process + "</process>")
        after = _diagram(process + '<task id="Task_9" name="新增节点" /></process>')
        diff = bpmn.compare_diagram_elements(before, after)
        assert diff.added == 1
        assert diff.removed == 0
        assert "新增 1" in diff.summary()

    def test_detects_removed_element(self) -> None:
        before = _diagram('<task id="Task_1" name="甲" />', '<task id="Task_2" name="乙" />')
        after = _diagram('<task id="Task_1" name="甲" />')
        diff = bpmn.compare_diagram_elements(before, after)
        assert diff.removed == 1
        assert "删除 1" in diff.summary()

    def test_detects_rename_with_preview(self) -> None:
        before = _diagram('<task id="Task_1" name="审批" />')
        after = _diagram('<task id="Task_1" name="复核" />')
        diff = bpmn.compare_diagram_elements(before, after)
        assert diff.renamed == 1
        assert diff.name_changes[0].element_id == "Task_1"
        assert diff.name_changes[0].before == "审批"
        assert diff.name_changes[0].after == "复核"
        assert "重命名 1" in diff.summary()

    def test_detects_move_beyond_threshold(self) -> None:
        before = _with_shapes(_DI_1)
        moved = _DI_1.replace('x="100" y="100"', 'x="180" y="100"')
        after = _with_shapes(moved)
        diff = bpmn.compare_diagram_elements(before, after)
        assert diff.moved == 1
        assert "移动 1" in diff.summary()

    def test_ignores_jitter_below_threshold(self) -> None:
        before = _with_shapes(_DI_1)
        nudged = _DI_1.replace('x="100" y="100"', 'x="101" y="100.5"')
        after = _with_shapes(nudged)
        assert bpmn.compare_diagram_elements(before, after).moved == 0

    def test_unparsable_content_degrades_to_empty(self) -> None:
        diff = bpmn.compare_diagram_elements("{bad", _diagram())
        assert diff.removed == 0 and diff.added >= 0
        assert bpmn.compare_diagram_elements("{bad", "{bad").changed is False

    def test_payload_shape(self) -> None:
        before = _diagram('<task id="Task_1" name="审批" />')
        after = _diagram('<task id="Task_1" name="复核" />')
        payload = bpmn.compare_diagram_elements(before, after).to_payload()
        assert payload["changed"] is True
        assert payload["renamed"] == 1
        assert payload["name_changes"][0]["element_id"] == "Task_1"
        assert "summary" in payload
