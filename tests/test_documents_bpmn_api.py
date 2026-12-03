"""ADR 0212 P1 接口层：正式流程图（bpmn）体裁的写入口、校验与导出边界.

覆盖 P1 承诺（ADR 0212 C1–C7 / I1–I5 / D2 / D5 / D6 / D7）：

- 创建：``content_type=bpmn`` 可创建；白名单外的类型仍 400；
- 校验：非 XML / 非 BPMN 根 / 缺 process 与 collaboration / 含 DOCTYPE 或
  ENTITY / 超 2 MiB 一律 400，且**不建文档行**（坏数据不留痕迹）；
- 更新：``PUT …/content`` 走同一校验；
- 文本管线隔离（I3）：不产 TOC / 摘要，不进全文索引原文；
- 导出（D7）：``xml`` 出 ``.bpmn``；``md`` / ``docx`` / ``pdf`` / ``svg`` /
  ``png`` 一律 400 ``diagram_not_exportable``；非流程图文档要 ``xml`` 得
  ``diagram_not_applicable``；
- 不丢能力：Markdown 与白板行为逐条不变。
"""

from __future__ import annotations

API = "/api/v1/workspaces/{wid}/documents"

BPMN_NS = "http://www.omg.org/spec/BPMN/20100524/MODEL"


def _ws(client, auth, name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _diagram(*body: str) -> str:
    """最小合法 BPMN 2.0 文档；``body`` 是 ``definitions`` 的子元素片段."""
    inner = "".join(body) or '<process id="Process_1" isExecutable="false" />'
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<definitions xmlns="{BPMN_NS}" id="Definitions_1">{inner}</definitions>'
    )


def _create(client, auth, wid: int, title: str, content: str = "", **extra) -> dict:
    body = {"title": title, "content": content, **extra}
    r = client.post(API.format(wid=wid), json=body, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


class TestBpmnCreate:
    def test_create_bpmn_document(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-创建")
        doc = _create(client, auth_headers, wid, "请假流程", _diagram(), content_type="bpmn")
        assert doc["content_type"] == "bpmn"
        assert doc["kind"] == "bpmn"
        assert doc["is_folder"] is False
        # I3：流程图不产 TOC / 摘要
        assert doc["toc_json"] == []
        assert doc["summary"] == ""

    def test_accepts_collaboration_with_pools(self, client, auth_headers):
        """池 / 泳道用 collaboration 表达，也是合法根内容（D5）."""
        wid = _ws(client, auth_headers, "流程图-协作")
        content = _diagram(
            '<collaboration id="Collaboration_1">'
            '<participant id="Participant_1" processRef="Process_1" />'
            "</collaboration>",
            '<process id="Process_1" isExecutable="false" />',
        )
        doc = _create(client, auth_headers, wid, "跨部门流程", content, content_type="bpmn")
        assert doc["kind"] == "bpmn"

    def test_content_survives_roundtrip(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-往返")
        content = _diagram()
        doc = _create(client, auth_headers, wid, "往返", content, content_type="bpmn")
        detail = client.get(f"{API.format(wid=wid)}/{doc['id']}/content", headers=auth_headers)
        assert detail.status_code == 200, detail.text
        assert detail.json()["content"] == content
        assert detail.json()["kind"] == "bpmn"

    def test_bpmn_does_not_bind_export_template(self, client, auth_headers):
        """流程图不走 docx / pdf 渲染，绑排版模板无意义（与白板同口径）."""
        wid = _ws(client, auth_headers, "流程图-模板绑定")
        doc = _create(
            client,
            auth_headers,
            wid,
            "带模板的流程图",
            _diagram(),
            content_type="bpmn",
            export_template_ref="builtin:research",
        )
        assert doc["export_template_ref"] is None

    def test_markdown_default_unchanged(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-默认不变")
        doc = _create(client, auth_headers, wid, "普通文档", "# 标题\n\n正文段落")
        assert doc["content_type"] == "markdown"
        assert doc["kind"] == "text"
        assert doc["toc_json"]
        assert doc["summary"] == "正文段落"


class TestBpmnValidation:
    """D5 / D6：服务端是权威裁判，前端校验可绕过."""

    def _expect_reject(self, client, auth, wid: int, content: str) -> None:
        r = client.post(
            API.format(wid=wid),
            json={"title": "坏的流程图", "content": content, "content_type": "bpmn"},
            headers=auth,
        )
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "diagram_invalid"

    def test_rejects_non_xml(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-非XML")
        self._expect_reject(client, auth_headers, wid, "not xml at all")

    def test_rejects_wrong_root(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-错根")
        self._expect_reject(client, auth_headers, wid, '<html xmlns="http://www.w3.org/1999/xhtml" />')

    def test_rejects_definitions_without_process(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-空定义")
        self._expect_reject(
            client,
            auth_headers,
            wid,
            f'<?xml version="1.0"?><definitions xmlns="{BPMN_NS}" id="D1" />',
        )

    def test_rejects_doctype(self, client, auth_headers):
        """D6：拒绝 DOCTYPE（外部实体的入口）."""
        wid = _ws(client, auth_headers, "流程图-DOCTYPE")
        content = (
            '<?xml version="1.0"?>\n'
            '<!DOCTYPE definitions [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>\n'
            f'<definitions xmlns="{BPMN_NS}" id="D1"><process id="P1" />&xxe;</definitions>'
        )
        self._expect_reject(client, auth_headers, wid, content)

    def test_rejects_entity_declaration(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-实体")
        content = (
            '<?xml version="1.0"?>\n'
            '<!DOCTYPE definitions [<!ENTITY boom "boom">]>\n'
            f'<definitions xmlns="{BPMN_NS}" id="D1"><process id="P1" />&boom;</definitions>'
        )
        self._expect_reject(client, auth_headers, wid, content)

    def test_bad_create_leaves_no_document(self, client, auth_headers):
        """坏数据不留痕迹：建行之前校验，库里不该出现该标题."""
        wid = _ws(client, auth_headers, "流程图-无痕")
        r = client.post(
            API.format(wid=wid),
            json={"title": "不该存在", "content": "nope", "content_type": "bpmn"},
            headers=auth_headers,
        )
        assert r.status_code == 400
        listing = client.get(API.format(wid=wid), headers=auth_headers)
        assert listing.status_code == 200, listing.text
        titles = [item["title"] for item in listing.json()["items"]]
        assert "不该存在" not in titles

    def test_update_content_uses_same_validation(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-更新校验")
        doc = _create(client, auth_headers, wid, "可改", _diagram(), content_type="bpmn")
        r = client.put(
            f"{API.format(wid=wid)}/{doc['id']}/content",
            json={"content": "<broken", "base_updated_at": doc["updated_at"]},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "diagram_invalid"
        # 原文仍在（拒绝写入不产生新版本）
        detail = client.get(f"{API.format(wid=wid)}/{doc['id']}/content", headers=auth_headers)
        assert detail.json()["content"] == _diagram()

    def test_update_accepts_valid_bpmn(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-更新成功")
        doc = _create(client, auth_headers, wid, "可改2", _diagram(), content_type="bpmn")
        updated = _diagram('<process id="Process_2" isExecutable="false" />')
        r = client.put(
            f"{API.format(wid=wid)}/{doc['id']}/content",
            json={"content": updated, "base_updated_at": doc["updated_at"]},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        detail = client.get(f"{API.format(wid=wid)}/{doc['id']}/content", headers=auth_headers)
        assert detail.json()["content"] == updated


class TestBpmnExport:
    """D7：服务端只出 BPMN XML，其余格式显式拒绝."""

    def test_exports_xml(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-导出XML")
        content = _diagram()
        doc = _create(client, auth_headers, wid, "导出我", content, content_type="bpmn")
        r = client.get(
            f"{API.format(wid=wid)}/{doc['id']}/export",
            params={"format": "xml"},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert r.content.decode("utf-8") == content
        assert "attachment" in r.headers["content-disposition"]
        assert ".bpmn" in r.headers["content-disposition"]

    def test_xml_alias_bpmn(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-别名")
        doc = _create(client, auth_headers, wid, "别名导出", _diagram(), content_type="bpmn")
        r = client.get(
            f"{API.format(wid=wid)}/{doc['id']}/export",
            params={"format": "bpmn20"},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert ".bpmn" in r.headers["content-disposition"]

    def test_text_formats_rejected(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-拒绝文本")
        doc = _create(client, auth_headers, wid, "不能出 md", _diagram(), content_type="bpmn")
        for fmt in ("md", "docx", "pdf"):
            r = client.get(
                f"{API.format(wid=wid)}/{doc['id']}/export",
                params={"format": fmt},
                headers=auth_headers,
            )
            assert r.status_code == 400, (fmt, r.text)
            assert r.json()["code"] == "diagram_not_exportable"

    def test_raster_formats_rejected_server_side(self, client, auth_headers):
        """SVG / PNG 由浏览器侧查看器渲染，服务端不臆造渲染能力."""
        wid = _ws(client, auth_headers, "流程图-拒绝位图")
        doc = _create(client, auth_headers, wid, "不能出 png", _diagram(), content_type="bpmn")
        for fmt in ("svg", "png"):
            r = client.get(
                f"{API.format(wid=wid)}/{doc['id']}/export",
                params={"format": fmt},
                headers=auth_headers,
            )
            assert r.status_code == 400, (fmt, r.text)
            assert r.json()["code"] == "diagram_not_exportable"

    def test_text_document_rejects_diagram_format(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-反向")
        doc = _create(client, auth_headers, wid, "普通文档", "# 标题")
        r = client.get(
            f"{API.format(wid=wid)}/{doc['id']}/export",
            params={"format": "xml"},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "diagram_not_applicable"

    def test_scene_document_rejects_diagram_format(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-白板反向")
        import json as _json

        scene = _json.dumps({"type": "excalidraw", "version": 1, "elements": []})
        doc = _create(client, auth_headers, wid, "白板", scene, content_type="scene")
        r = client.get(
            f"{API.format(wid=wid)}/{doc['id']}/export",
            params={"format": "xml"},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "diagram_not_applicable"

    def test_markdown_export_unchanged(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-md不变")
        doc = _create(client, auth_headers, wid, "普通文档2", "# 标题\n\n正文段落")
        r = client.get(
            f"{API.format(wid=wid)}/{doc['id']}/export",
            params={"format": "md"},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert "正文段落" in r.text


class TestBpmnTextPipelineIsolation:
    """I3：流程图不进全文索引原文、不产摘要，搜索只按标题."""

    def test_not_indexed_by_body(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-检索隔离")
        content = _diagram('<process id="Process_1" isExecutable="false" name="绝密关键词不能搜到" />')
        _create(client, auth_headers, wid, "流程图标题", content, content_type="bpmn")
        # 正文里的词搜不到（正文未进索引）
        r = client.get(
            f"{API.format(wid=wid)}/search",
            params={"q": "绝密关键词不能搜到"},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []
        # 标题仍可搜到
        r = client.get(
            f"{API.format(wid=wid)}/search",
            params={"q": "流程图标题"},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert [item["title"] for item in r.json()["items"]] == ["流程图标题"]


class TestBpmnChangeRequestDiff:
    """ADR 0212 D9：流程图的修改申请走元素级摘要（``diagram`` 键），不是逐行 diff."""

    def test_diff_uses_element_summary(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-申请摘要")
        doc = _create(
            client,
            auth_headers,
            wid,
            "审批流程",
            _diagram('<process id="Process_1" isExecutable="false"><task id="Task_1" name="审批" /></process>'),
            content_type="bpmn",
            status="published",
        )
        cr = client.post(
            f"/api/v1/workspaces/{wid}/document-change-requests",
            json={
                "document_id": doc["id"],
                "content": _diagram(
                    '<process id="Process_1" isExecutable="false">'
                    '<task id="Task_1" name="复核" />'
                    '<task id="Task_2" name="归档" />'
                    "</process>"
                ),
                "base_version_number": 1,
                "change_summary": "改名 + 加节点",
            },
            headers=auth_headers,
        )
        assert cr.status_code in (200, 201), cr.text
        cr_id = cr.json()["id"]

        r = client.get(f"/api/v1/workspaces/{wid}/document-change-requests/{cr_id}", headers=auth_headers)
        assert r.status_code == 200, r.text
        detail = r.json()
        # 元素级载荷存在，且不是 unified diff 的行号统计
        assert detail["diff"]["diagram"] is not None
        assert detail["diff"]["diagram"]["renamed"] == 1
        assert detail["diff"]["diagram"]["added"] == 1
        assert detail["diff"]["added"] == 0
        assert detail["diff"]["removed"] == 0
        assert "流程图元素" in detail["diff"]["diff"]
        assert "场景" not in detail["diff"]["diff"]


class TestBpmnImportConflict:
    """同名导入不许跨体裁覆盖（ADR 0203 I1 / 0212 I1）: bpmn 与 markdown 不同体裁."""

    def test_import_markdown_with_same_name_does_not_overwrite_bpmn(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图-导入同名")
        doc = _create(client, auth_headers, wid, "同名", _diagram(), content_type="bpmn")

        # 必须显式 overwrite：默认 rename 分支会在体裁判定之前就把同名项改名，绕开这段逻辑
        r = client.post(
            f"/api/v1/workspaces/{wid}/documents/import/files",
            # 正文不能带一级标题：否则标题取自 H1，同名冲突根本不成立，用例会假绿
            files=[("files", ("同名.md", "无冲突时会被覆盖的正文".encode(), "text/markdown"))],
            data={"conflict": "overwrite"},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["created"] == 1
        assert body["documents"][0]["id"] != doc["id"], "同名不同体裁必须改名新增，不能覆盖"

        original = client.get(f"{API.format(wid=wid)}/{doc['id']}/content", headers=auth_headers)
        assert original.status_code == 200, original.text
        assert original.json()["kind"] == "bpmn"
        assert "definitions" in original.json()["content"]
