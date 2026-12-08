"""Word 原件 PDF 预览的接口层契约（ADR 0249 P1）.

守三件事：

- **H111 / I5 不依赖转换容器**：``PPTX_PDF_CONVERTER_URL`` 为空（默认）时，
  Word 的 ``/asset/pdf`` 仍然返 200，而不是像 PPTX 那样落到 ``disabled``。
  这是本需求相对既有链路的**新增能力**，退化即回归。
- **`.doc` 不纳入**（D10）：旧版二进制格式仍拒。
- **降级不阻断**（C1 / I1）：生成失败返 422，前端据此回落简化 HTML，不弹错误。
"""

from __future__ import annotations

import io

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.core.config import settings
from cndb.plugins.accounts.models import User
from cndb.plugins.documents.services.preview import docx_pdf, pptx_pdf
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

DOCS = "/api/v1/workspaces/{ws}/documents"
IMPORT = DOCS + "/import/files"
WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _docx_bytes(text: str = "正文") -> bytes:
    from docx import Document

    document = Document()
    document.add_heading("标题一", level=1)
    document.add_paragraph(text)
    document.add_paragraph("条目", style="List Bullet")
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "字段"
    table.cell(0, 1).text = "取值"
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


@pytest.fixture(autouse=True)
def _cache_dir(monkeypatch, tmp_path):
    pptx_pdf.reset_state()
    monkeypatch.setattr(settings, "CACHE_DIR", tmp_path / "cache")
    # 关键：**不配置**转换器（默认空）—— 用来证明 Word 不依赖 pdf-worker
    monkeypatch.setattr(settings, "PPTX_PDF_CONVERTER_URL", "")
    yield
    pptx_pdf.reset_state()


@pytest.fixture
def workspace(db: Session, auth_headers) -> Workspace:
    owner = db.execute(select(User).where(User.username == "testuser")).scalar_one()
    workspace = Workspace(name="Word PDF 预览", created_by_id=owner.id)
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=owner.id, role=WorkspaceRole.OWNER))
    db.commit()
    db.refresh(workspace)
    return workspace


def _import_word(client, ws_id: int, auth, name: str = "说明.docx", data: bytes | None = None) -> dict:
    payload = data if data is not None else _docx_bytes()
    response = client.post(
        IMPORT.format(ws=ws_id),
        files=[("files", (name, payload, WORD_MIME))],
        data={"paths": name, "docx_mode": "archive"},
        headers=auth,
    )
    assert response.status_code in (200, 201), response.text
    return response.json()


class TestWordPdfWithoutWorker:
    def test_pdf_available_even_when_converter_disabled(self, client, workspace, auth_headers) -> None:
        """H111 / I5：未部署 pdf-worker 时 Word 仍能出保真 PDF."""
        assert not settings.PPTX_PDF_CONVERTER_URL
        imported = _import_word(client, workspace.id, auth_headers)
        doc_id = imported["documents"][0]["id"]

        status = client.get(DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/pdf/status", headers=auth_headers)
        assert status.status_code == 200, status.text
        assert status.json()["state"] == "ready", "Word 不应因未配置 worker 而 disabled"

        response = client.get(DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/pdf", headers=auth_headers)
        assert response.status_code == 200, response.text
        assert response.content.startswith(b"%PDF-")
        assert response.headers["content-type"] == "application/pdf"

    def test_etag_allows_304(self, client, workspace, auth_headers) -> None:
        imported = _import_word(client, workspace.id, auth_headers)
        doc_id = imported["documents"][0]["id"]
        url = DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/pdf"
        first = client.get(url, headers=auth_headers)
        etag = first.headers["ETag"]
        second = client.get(url, headers={**auth_headers, "If-None-Match": etag})
        assert second.status_code == 304


class TestLegacyDocRejected:
    def test_legacy_doc_mime_is_unsupported(self, client, db: Session, workspace, auth_headers) -> None:
        """D10：`.doc` 不纳入（版式还原不可靠，纳入会变成新的失真源）."""
        from cndb.plugins.documents.models import Document

        imported = _import_word(client, workspace.id, auth_headers)
        doc_id = imported["documents"][0]["id"]
        doc = db.get(Document, doc_id)
        doc.asset_mime = "application/msword"
        db.commit()

        status = client.get(DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/pdf/status", headers=auth_headers)
        assert status.json()["state"] == "unsupported"
        response = client.get(DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/pdf", headers=auth_headers)
        assert response.status_code == 409


class TestDegradation:
    def test_corrupt_docx_falls_back_not_crashes(self, client, workspace, auth_headers) -> None:
        """C1：生成失败返 422，前端据此回落简化 HTML（不阻断阅读）."""
        imported = _import_word(client, workspace.id, auth_headers, name="坏.docx", data=b"not-a-zip")
        doc_id = imported["documents"][0]["id"]
        response = client.get(DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/pdf", headers=auth_headers)
        assert response.status_code == 422
        assert response.json()["code"] == "pdf_conversion_failed"

    def test_html_preview_still_works(self, client, workspace, auth_headers) -> None:
        imported = _import_word(client, workspace.id, auth_headers)
        doc_id = imported["documents"][0]["id"]
        response = client.get(DOCS.format(ws=workspace.id) + f"/{doc_id}/asset/preview", headers=auth_headers)
        assert response.status_code == 200
        assert "sandbox" in response.headers["Content-Security-Policy"]
        assert "正文" in response.text


class TestNoNewDependency:
    def test_renderer_uses_existing_deps_only(self) -> None:
        """H107 / I1：零镜像增量的结构守卫（新增重型依赖时该用例不一定会红，
        但把「docx 渲染不经过 pdf-worker」写成断言，能防止后续有人把路径改回去）."""
        import inspect
        import re

        source = inspect.getsource(docx_pdf)
        # docstring / 注释里会提到这些名字（说明「为什么不用」），只检查真实代码
        code = re.sub(r'"""[\s\S]*?"""', "", source)
        code = re.sub(r"#[^\n]*", "", code)
        assert "pdf_converter" not in code, "Word 的 PDF 生成不得依赖远程转换器（H111）"
        assert "soffice" not in code, "Word 的 PDF 生成不得依赖 LibreOffice（H107）"
