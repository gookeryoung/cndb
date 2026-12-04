"""ADR 0215 P1：流程图模板内置库的只读端点与「从模板新建」服务端前提.

覆盖：

- 成员可读、结构 / 顺序稳定、``builtin`` 不被动态段吃掉（ADR 0185 踩过的 422 坑）；
- 非成员被拒（与文档读同口径，H64）；
- 无写端点（I1 / D6）；
- 模板正文可以直接用于 ``POST /documents``（``content_type=bpmn``）。
"""

from __future__ import annotations

from cndb.plugins.documents.services.bpmn_builtins import BUILTIN_BPMN_TEMPLATES

API = "/api/v1/workspaces/{wid}/documents"
BUILTIN = "/api/v1/workspaces/{wid}/document-bpmn-templates/builtin"


def _ws(client, auth, name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()["id"]


class TestBuiltinBpmnEndpoint:
    def test_member_can_read_builtin_library(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图模板-内置库")
        r = client.get(BUILTIN.format(wid=wid), headers=auth_headers)
        assert r.status_code == 200, r.text
        library = r.json()
        assert [c["key"] for c in library["categories"]] == [
            "process",
            "governance",
            "collaboration",
            "engineering",
            "people",
            "service",
        ]
        first = library["categories"][0]["templates"][0]
        assert first["key"] == "approval"
        assert first["ref"] == "builtin:approval"
        assert first["summary"] == "1 个流程"
        assert "BPMNDiagram" in first["bpmn_xml"]
        swimlane = next(t for c in library["categories"] for t in c["templates"] if t["key"] == "swimlane")
        assert "协作" in swimlane["summary"]
        # 15 套模板全部随库返回（前端一次请求即可渲染选择器）
        assert len([t for c in library["categories"] for t in c["templates"]]) == 15

    def test_builtin_route_not_shadowed_by_doc_id(self, client, auth_headers):
        wid = _ws(client, auth_headers, "流程图模板-路由")
        r = client.get(BUILTIN.format(wid=wid), headers=auth_headers)
        assert r.status_code == 200, r.text

    def test_non_member_is_rejected(self, client, auth_headers, db):
        wid = _ws(client, auth_headers, "流程图模板-非成员")
        from cndb.plugins.accounts.models import User

        user = User(username="bpmn-outsider", nickname="outsider")
        user.set_password("passw0rd")
        db.add(user)
        db.commit()
        login = client.post(
            "/api/v1/accounts/auth/login",
            json={"login": "bpmn-outsider", "password": "passw0rd"},
        )
        outsider = {"Authorization": f"Bearer {login.json()['access_token']}"}
        r = client.get(BUILTIN.format(wid=wid), headers=outsider)
        assert r.status_code in (403, 404), r.text

    def test_unknown_workspace_is_rejected(self, client, auth_headers):
        r = client.get(BUILTIN.format(wid=999999), headers=auth_headers)
        assert r.status_code in (403, 404), r.text

    def test_no_write_endpoints(self, client, auth_headers):
        """D6：本期不提供自定义流程图模板写端点."""
        wid = _ws(client, auth_headers, "流程图模板-无写")
        base = f"/api/v1/workspaces/{wid}/document-bpmn-templates"
        assert client.post(base, json={"name": "x"}, headers=auth_headers).status_code in (404, 405)
        assert client.delete(f"{base}/1", headers=auth_headers).status_code in (404, 405)


class TestCreateFromBuiltinBpmnTemplate:
    def test_every_builtin_template_can_create_a_document(self, client, auth_headers):
        """「从模板新建流程图」的服务端前提：正文直接落库，kind 仍是 bpmn."""
        wid = _ws(client, auth_headers, "流程图模板-新建")
        for key, template in BUILTIN_BPMN_TEMPLATES.items():
            r = client.post(
                API.format(wid=wid),
                json={"title": f"从模板新建-{key}", "content": template.bpmn_xml, "content_type": "bpmn"},
                headers=auth_headers,
            )
            assert r.status_code == 201, (key, r.text)
            body = r.json()
            assert body["content_type"] == "bpmn", key
            assert body["kind"] == "bpmn", key

    def test_created_document_keeps_diagram_di(self, client, auth_headers):
        """落库后的正文仍带图形信息（否则打开即「加载失败」，ADR 0214 C4）."""
        wid = _ws(client, auth_headers, "流程图模板-图形信息")
        template = BUILTIN_BPMN_TEMPLATES["approval"]
        created = client.post(
            API.format(wid=wid),
            json={"title": "审批流程-模板", "content": template.bpmn_xml, "content_type": "bpmn"},
            headers=auth_headers,
        )
        assert created.status_code == 201, created.text
        doc_id = created.json()["id"]
        read = client.get(f"/api/v1/workspaces/{wid}/documents/{doc_id}/content", headers=auth_headers)
        assert read.status_code == 200, read.text
        content = read.json()["content"]
        assert "BPMNDiagram" in content
        assert "BPMNPlane" in content
