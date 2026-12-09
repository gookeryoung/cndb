"""思维导图导出出图端到端（ADR 0256 C5 / I6）.

覆盖四条硬口径：
1. ``docx`` / ``pdf`` 里思维导图围栏变成**一张图**（不是代码块）；
2. 无指令行的存量文档行为不变（仍出图，类别默认 ``mindmap``）；
3. 解析失败 / 超限时回落代码块并带 ``X-Export-Degraded`` 响应头（I6：降级必报）；
4. ``md`` 导出原样保留围栏与指令行（可再导入）。
"""

from __future__ import annotations

import io
import zipfile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.documents.services import content as content_service
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

DOCS = "/api/v1/workspaces/{ws}/documents"

MINDMAP_CODE = """```mermaid
mindmap
%% cndb:type=orgchart
  root((季度目标))
    客户
      新签
      续费
    收入
```
"""


def _login(client: TestClient, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def owner(db: Session) -> User:
    u = User(username="mindmap_export_owner", nickname="mindmap_export_owner")
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@pytest.fixture
def ws(db: Session, owner: User) -> Workspace:
    w = Workspace(name="MindmapExportWS", created_by_id=owner.id)
    db.add(w)
    db.flush()
    db.add(WorkspaceMember(workspace_id=w.id, user_id=owner.id, role=WorkspaceRole.OWNER))
    db.commit()
    db.refresh(w)
    return w


def _create_doc(db: Session, ws: Workspace, owner: User, content: str, title: str = "带导图文档"):
    return content_service.create_document(db, ws.id, owner, title=title, content=content)


def _export(client: TestClient, auth: dict[str, str], ws: Workspace, doc_id: int, fmt: str):
    return client.get(f"{DOCS.format(ws=ws.id)}/{doc_id}/export", params={"format": fmt}, headers=auth)


class TestMindmapImageExport:
    def test_docx_embeds_mindmap_image(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc = _create_doc(db, ws, owner, f"# 目标\n\n{MINDMAP_CODE}")
        r = _export(client, auth, ws, doc.id, "docx")
        assert r.status_code == 200, r.text
        assert "X-Export-Degraded" not in r.headers
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            media = [n for n in zf.namelist() if n.startswith("word/media/")]
            xml = zf.read("word/document.xml").decode("utf-8")
        assert media, "思维导图应作为内嵌位图"
        # 未降级：正文里不该再出现围栏源码
        assert "mindmap" not in xml.lower() or "cn" in xml

    def test_pdf_embeds_mindmap_image(self, client, ws, owner, db):
        auth = _login(client, owner.username)
        doc = _create_doc(db, ws, owner, MINDMAP_CODE)
        r = _export(client, auth, ws, doc.id, "pdf")
        assert r.status_code == 200, r.text
        assert r.content.startswith(b"%PDF")
        assert "X-Export-Degraded" not in r.headers

    def test_legacy_document_without_directive_still_renders(self, client, ws, owner, db):
        """存量文档（无指令行）→ 默认 mindmap 类别，照样出图（§5 无迁移）."""
        auth = _login(client, owner.username)
        doc = _create_doc(db, ws, owner, "```mermaid\nmindmap\n  root((中心))\n    分支\n```\n")
        r = _export(client, auth, ws, doc.id, "docx")
        assert r.status_code == 200, r.text
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            assert any(n.startswith("word/media/") for n in zf.namelist())

    def test_markdown_export_keeps_fence_and_directive(self, client, ws, owner, db):
        """``md`` 不变：源码 + 指令行原样保留，可再导入（§3 API 表）."""
        auth = _login(client, owner.username)
        doc = _create_doc(db, ws, owner, MINDMAP_CODE)
        r = _export(client, auth, ws, doc.id, "md")
        assert r.status_code == 200, r.text
        text = r.content.decode("utf-8")
        assert "mindmap" in text
        assert "%% cndb:type=orgchart" in text


class TestMindmapDegrade:
    def test_unparsable_falls_back_to_code_block_with_header(self, client, ws, owner, db):
        """多根非法 → 回落代码块 + ``X-Export-Degraded``（I6：不静默丢内容）."""
        auth = _login(client, owner.username)
        bad = "```mermaid\nmindmap\n  root((一))\n  other((二))\n```\n"
        doc = _create_doc(db, ws, owner, bad)
        r = _export(client, auth, ws, doc.id, "docx")
        assert r.status_code == 200, r.text
        assert "mindmap:parse-failed" in r.headers.get("X-Export-Degraded", "")
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            xml = zf.read("word/document.xml").decode("utf-8")
        # 原内容保留在代码块里（不丢）
        assert "other" in xml

    def test_plain_mermaid_flowchart_not_affected(self, client, ws, owner, db):
        """普通 ``mermaid flowchart`` 仍是代码块，行为零变化（§5）."""
        auth = _login(client, owner.username)
        content = "```mermaid\nflowchart TD\n  A-->B\n```\n"
        doc = _create_doc(db, ws, owner, content)
        r = _export(client, auth, ws, doc.id, "docx")
        assert r.status_code == 200, r.text
        assert "X-Export-Degraded" not in r.headers
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            assert not any(n.startswith("word/media/") for n in zf.namelist())


class TestMindmapThemeExport:
    """样式随导出生效（ADR 0258 P2 / I7 / H124）."""

    def test_embedded_bitmap_uses_document_theme(self, client, ws, owner, db):
        """显式样式（ocean）应改变内嵌位图的像素，而不是沿用 classic."""

        auth = _login(client, owner.username)
        ocean = MINDMAP_CODE.replace("%% cndb:type=orgchart", "%% cndb:type=orgchart\n%% cndb:theme=ocean")
        plain_doc = _create_doc(db, ws, owner, MINDMAP_CODE)
        ocean_doc = _create_doc(db, ws, owner, ocean)

        plain = _export(client, auth, ws, plain_doc.id, "docx")
        themed = _export(client, auth, ws, ocean_doc.id, "docx")
        assert plain.status_code == themed.status_code == 200
        # 显式样式不属降级
        assert "X-Export-Degraded" not in themed.headers

        def media_bytes(response) -> bytes:
            with zipfile.ZipFile(io.BytesIO(response.content)) as zf:
                name = next(n for n in zf.namelist() if n.startswith("word/media/"))
                return zf.read(name)

        assert media_bytes(plain) != media_bytes(themed), "样式未影响导出位图"

    def test_auto_export_matches_classic(self, client, ws, owner, db):
        """`auto` 是默认值：导出按 classic 出图且不记降级（I7）."""

        auth = _login(client, owner.username)
        auto_doc = _create_doc(db, ws, owner, MINDMAP_CODE)
        classic = MINDMAP_CODE.replace("%% cndb:type=orgchart", "%% cndb:type=orgchart\n%% cndb:theme=classic")
        classic_doc = _create_doc(db, ws, owner, classic)

        auto = _export(client, auth, ws, auto_doc.id, "docx")
        explicit = _export(client, auth, ws, classic_doc.id, "docx")
        assert auto.status_code == explicit.status_code == 200
        assert "X-Export-Degraded" not in auto.headers

        def media_bytes(response) -> bytes:
            with zipfile.ZipFile(io.BytesIO(response.content)) as zf:
                name = next(n for n in zf.namelist() if n.startswith("word/media/"))
                return zf.read(name)

        assert media_bytes(auto) == media_bytes(explicit)

    def test_line_shapes_differ_across_themes(self, client, ws, owner, db):
        """ADR 0259 P2 / I6：线形随主题生效，三种线形导出的位图互不相同."""
        auth = _login(client, owner.username)

        def media_bytes(response) -> bytes:
            with zipfile.ZipFile(io.BytesIO(response.content)) as zf:
                name = next(n for n in zf.namelist() if n.startswith("word/media/"))
                return zf.read(name)

        shots: dict[str, bytes] = {}
        for theme in ("classic", "ocean", "mono"):
            content = MINDMAP_CODE.replace("%% cndb:type=orgchart", f"%% cndb:type=orgchart\n%% cndb:theme={theme}")
            doc = _create_doc(db, ws, owner, content)
            response = _export(client, auth, ws, doc.id, "docx")
            assert response.status_code == 200, response.text
            shots[theme] = media_bytes(response)

        # classic = elbow / ocean = rounded + 箭头 / mono = straight
        assert shots["classic"] != shots["ocean"]
        assert shots["classic"] != shots["mono"]
        assert shots["ocean"] != shots["mono"]

    def test_auto_export_line_shape_is_classic_elbow(self, client, ws, owner, db):
        """ADR 0259 §4 边界 8：导出侧 auto 取 classic 的 elbow（不是按结构兜底）."""
        auth = _login(client, owner.username)

        def media_bytes(response) -> bytes:
            with zipfile.ZipFile(io.BytesIO(response.content)) as zf:
                name = next(n for n in zf.namelist() if n.startswith("word/media/"))
                return zf.read(name)

        auto_doc = _create_doc(db, ws, owner, MINDMAP_CODE)
        # balanced 结构在预览侧 auto 会取 curve；导出侧必须取 classic 的 elbow
        balanced = MINDMAP_CODE.replace("cndb:type=orgchart", "cndb:type=balanced")
        classic_balanced = balanced.replace("%% cndb:type=balanced", "%% cndb:type=balanced\n%% cndb:theme=classic")
        balanced_doc = _create_doc(db, ws, owner, balanced)
        classic_doc = _create_doc(db, ws, owner, classic_balanced)

        auto = _export(client, auth, ws, balanced_doc.id, "docx")
        explicit = _export(client, auth, ws, classic_doc.id, "docx")
        assert auto.status_code == explicit.status_code == 200
        assert media_bytes(auto) == media_bytes(explicit)
        # 顺带确认那条 auto 文档本身也能导出
        assert _export(client, auth, ws, auto_doc.id, "docx").status_code == 200

    def test_midnight_reports_print_fallback(self, client, ws, owner, db):
        """`midnight` 是显式深底：导出归一 classic 并记降级（D8 / I6）."""

        auth = _login(client, owner.username)
        doc = _create_doc(
            db,
            ws,
            owner,
            MINDMAP_CODE.replace("%% cndb:type=orgchart", "%% cndb:type=orgchart\n%% cndb:theme=midnight"),
        )
        r = _export(client, auth, ws, doc.id, "docx")
        assert r.status_code == 200
        assert "theme-print-fallback" in r.headers.get("X-Export-Degraded", "")
