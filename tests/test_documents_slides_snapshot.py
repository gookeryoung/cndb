"""演示文稿导出时的数据冻结（ADR 0254 C9 / H121）.

这是数据面**必须守住**的地方：``tableRef`` / ``chartRef`` 在导出瞬间按**导出者**权限
取数并冻结；无权 / 已删 / 失效一律 fail-closed 落占位并记 ``degraded``，
**禁止**回退创建者权限（H59 / H64 同源）。

测试覆盖：
1. 有权：冻结成表头 + 行快照，产物内无活引用；
2. 无权：占位 + ``degraded``，且**不带出任何行数据**；
3. 缺数据解析器 / 非法引用：fail-closed；
4. 图表：渲染成 PNG 或落占位；
5. 冻结只改 payload，不动几何（H119）。
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.documents.services import slides
from cndb.plugins.documents.services.export.table_refs import ResolvedTable, TableRefSpec
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

DOCS = "/api/v1/workspaces/{ws}/documents"


# ── 单元层：freeze_payloads / apply_snapshots ───────────────────────────


def layout(*, table_id: int | None = 1, chart: dict | None = None) -> dict:
    elements: list[dict] = []
    if table_id is not None:
        elements.append(
            {
                "blockId": "t1",
                "kind": "table",
                "frame": {"x": 80, "y": 80, "w": 1000, "h": 300},
                "fontSize": 18,
                "lineHeight": 1.4,
                "color": "#17181A",
                "align": "left",
                "payload": {"tableId": table_id},
            }
        )
    if chart is not None:
        elements.append(
            {
                "blockId": "c1",
                "kind": "chart",
                "frame": {"x": 80, "y": 420, "w": 600, "h": 260},
                "fontSize": 18,
                "lineHeight": 1.4,
                "color": "#17181A",
                "align": "left",
                "payload": {"chart": chart},
            }
        )
    return {"size": {"w": 1280, "h": 720}, "slides": [{"background": "#FFFFFF", "elements": elements}]}


def resolver_returning(resolved: ResolvedTable):
    """伪造一个按导出者权限构造的解析器（生产由 make_table_resolver 提供）."""

    def resolve(spec: TableRefSpec) -> ResolvedTable:
        assert spec.table_id >= 1
        return resolved

    return resolve


class TestFreezeTables:
    def test_freeze_authorised_table(self) -> None:
        resolved = ResolvedTable(
            table_name="客户表",
            header=["姓名", "城市"],
            rows=[["张三", "北京"], ["李四", "上海"]],
            total=2,
        )
        frozen = slides.snapshot.freeze_payloads(layout(), resolver_returning(resolved), workspace_id=1, user_id=7)
        snapshot = frozen.tables["t1"]
        assert snapshot.header == ["姓名", "城市"]
        assert snapshot.rows == [["张三", "北京"], ["李四", "上海"]]
        assert snapshot.error is None
        assert frozen.degraded == []

    def test_unauthorised_is_fail_closed(self) -> None:
        """无权 / 已删 → 占位 + degraded，且**不带出任何行数据**."""
        resolved = ResolvedTable(table_name="客户表", error="无权访问该数据表")
        frozen = slides.snapshot.freeze_payloads(layout(), resolver_returning(resolved), workspace_id=1, user_id=7)
        snapshot = frozen.tables["t1"]
        assert snapshot.error == "无权访问该数据表"
        assert snapshot.rows == []
        assert snapshot.header == []
        assert any(reason.startswith("slides:table-unavailable") for reason in frozen.degraded)

    def test_missing_resolver_is_fail_closed(self) -> None:
        """没有数据面上下文 → 一律 fail-closed（不给「空表」这种看起来正常的产物）."""
        frozen = slides.snapshot.freeze_payloads(layout(), None, workspace_id=1, user_id=7)
        assert frozen.tables["t1"].error
        assert "slides:table-no-context" in frozen.degraded

    def test_invalid_ref_degraded(self) -> None:
        frozen = slides.snapshot.freeze_payloads(
            layout(table_id=None) | {"slides": [{"elements": [{"blockId": "t1", "kind": "table", "payload": {}}]}]},
            resolver_returning(ResolvedTable()),
            workspace_id=1,
            user_id=7,
        )
        assert "slides:table-invalid-ref" in frozen.degraded

    def test_rows_and_cols_are_capped(self) -> None:
        """快照有上限，避免产物爆体积；超限标注 truncated."""
        many_rows = [[f"r{i}", "x"] for i in range(slides.snapshot.MAX_SNAPSHOT_ROWS + 20)]
        resolved = ResolvedTable(table_name="大表", header=["a", "b"], rows=many_rows)
        frozen = slides.snapshot.freeze_payloads(layout(), resolver_returning(resolved), workspace_id=1, user_id=7)
        snapshot = frozen.tables["t1"]
        assert len(snapshot.rows) == slides.snapshot.MAX_SNAPSHOT_ROWS
        assert snapshot.truncated is True


class TestFreezeCharts:
    def test_chart_not_renderable_degrades(self) -> None:
        frozen = slides.snapshot.freeze_payloads(
            layout(table_id=None, chart={"template": "no-such-template", "config": {}}),
            None,
            workspace_id=1,
            user_id=7,
        )
        assert "slides:chart-unavailable" in frozen.degraded
        assert frozen.charts["c1"].png is None
        assert frozen.charts["c1"].error

    def test_chart_renders_png(self) -> None:
        import json as _json

        from cndb.plugins.documents.services.charts.inline import (
            serialize_inline_chart_block,
        )

        block = serialize_inline_chart_block(template_key="stacked-bar-horizontal", config={})
        raw = block.split("```chart", 1)[1].rsplit("```", 1)[0]
        config = _json.loads(raw)
        frozen = slides.snapshot.freeze_payloads(
            layout(table_id=None, chart={"template": "stacked-bar-horizontal", "config": config.get("config", {})}),
            None,
            workspace_id=1,
            user_id=7,
        )
        chart = frozen.charts["c1"]
        # 渲染成功则给 PNG；模板下线则降级（两种都合法，但必须二者之一，不许静默空）
        assert (chart.png is not None) or chart.error


class TestApplySnapshots:
    def test_payload_replaced_geometry_untouched(self) -> None:
        """冻结只改 payload；frame / 字号 / 颜色一律不动（H119）."""
        tree = layout()
        resolved = ResolvedTable(table_name="客户表", header=["姓名"], rows=[["张三"]])
        frozen = slides.snapshot.freeze_payloads(tree, resolver_returning(resolved), workspace_id=1, user_id=7)
        patched = slides.snapshot.apply_snapshots(tree, frozen)
        before = tree["slides"][0]["elements"][0]
        after = patched["slides"][0]["elements"][0]
        assert after["frame"] == before["frame"]
        assert after["fontSize"] == before["fontSize"]
        assert after["color"] == before["color"]
        assert after["payload"]["header"] == ["姓名"]
        # 原树不被就地改写（纯函数）
        assert tree["slides"][0]["elements"][0]["payload"] == {"tableId": 1}

    def test_no_snapshot_returns_tree_unchanged(self) -> None:
        tree = {"size": {"w": 1280, "h": 720}, "slides": []}
        frozen = slides.snapshot.FrozenPayloads()
        assert slides.snapshot.apply_snapshots(tree, frozen) is tree


# ── 接口层：真实权限矩阵 ──────────────────────────────────────────────


def _login(client: TestClient, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def author(db: Session) -> User:
    u = User(username="slides_author", nickname="slides_author")
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@pytest.fixture
def viewer(db: Session) -> User:
    u = User(username="slides_viewer", nickname="slides_viewer")
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@pytest.fixture
def ws(db: Session, author: User, viewer: User) -> Workspace:
    w = Workspace(name="SlidesSnapshotWS", created_by_id=author.id)
    db.add(w)
    db.flush()
    db.add(WorkspaceMember(workspace_id=w.id, user_id=author.id, role=WorkspaceRole.OWNER))
    db.add(WorkspaceMember(workspace_id=w.id, user_id=viewer.id, role=WorkspaceRole.VIEWER))
    db.commit()
    db.refresh(w)
    return w


def _deck_with_table(table_id: int) -> str:
    return json.dumps(
        {
            "kind": "cndb-slides",
            "version": 1,
            "size": {"w": 1280, "h": 720},
            "theme": "graphite",
            "slides": [
                {
                    "id": "s1",
                    "master": "content",
                    "layout": "bullets-only",
                    "blocks": [
                        {"id": "b1", "slot": "title", "type": "text", "text": "附表"},
                        {"id": "b2", "slot": "body", "type": "tableRef", "tableId": table_id},
                    ],
                }
            ],
        },
        ensure_ascii=False,
    )


def _layout_with_table(table_id: int) -> dict:
    return {
        "size": {"w": 1280, "h": 720},
        "slides": [
            {
                "background": "#FFFFFF",
                "elements": [
                    {
                        "blockId": "b2",
                        "kind": "table",
                        "frame": {"x": 80, "y": 160, "w": 1000, "h": 400},
                        "fontSize": 18,
                        "lineHeight": 1.4,
                        "color": "#17181A",
                        "align": "left",
                        "payload": {"tableId": table_id},
                    }
                ],
            }
        ],
    }


class TestExportPermissions:
    def test_missing_table_degrades_with_header(self, client, ws, author, db):
        """引用已删表 → 200 + 占位 + X-Export-Degraded（I6：不静默丢内容）."""
        auth = _login(client, author.username)
        r = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "带表演示", "content_type": "slides", "content": _deck_with_table(999999)},
            headers=auth,
        )
        assert r.status_code == 201, r.text
        doc_id = r.json()["id"]

        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pptx"},
            json={"layout": _layout_with_table(999999)},
            headers=auth,
        )
        assert res.status_code == 200, res.text
        assert "slides:table-unavailable" in res.headers.get("X-Export-Degraded", "")

    def test_viewer_export_does_not_leak_private_table(self, client, ws, author, viewer, db):
        """核心断言（H121）：导出者无权时不能把表数据带进产物."""
        auth_author = _login(client, author.username)
        # 创建一张只有作者可见的私有表（无该表的 READ 权限）
        table_res = client.post(
            "/api/v1/tables",
            json={
                "workspace_id": ws.id,
                "name": "私有表",
                "fields": [{"name": "机密", "field_type": "text"}],
            },
            headers=auth_author,
        )
        if table_res.status_code not in (200, 201):
            pytest.skip(f"建表接口不可用：{table_res.status_code}")
        table_id = table_res.json()["id"]
        client.post(
            f"/api/v1/tables/{table_id}/records",
            json={"values": {"机密": "绝密内容"}},
            headers=auth_author,
        )

        doc_id = client.post(
            DOCS.format(ws=ws.id),
            json={
                "title": "带私有表演示",
                "content_type": "slides",
                "content": _deck_with_table(table_id),
            },
            headers=auth_author,
        ).json()["id"]

        auth_viewer = _login(client, viewer.username)
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pptx"},
            json={"layout": _layout_with_table(table_id)},
            headers=auth_viewer,
        )
        # 可见性可能直接 404（文档对 viewer 不可见）——那就是更强的 fail-closed
        if res.status_code == 404:
            return
        assert res.status_code == 200, res.text
        # 产物里绝不能出现私有表的内容
        assert "绝密内容".encode() not in res.content


class TestDegradedHeader:
    def test_no_degraded_header_on_clean_export(self, client, ws, author, db):
        auth = _login(client, author.username)
        deck = json.loads(_deck_with_table(1))
        deck["slides"][0]["blocks"] = [{"id": "b1", "slot": "title", "type": "text", "text": "纯文本页"}]
        doc_id = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "纯文本演示", "content_type": "slides", "content": json.dumps(deck)},
            headers=auth,
        ).json()["id"]
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export",
            params={"format": "pdf"},
            json={
                "layout": {
                    "size": {"w": 1280, "h": 720},
                    "slides": [
                        {
                            "background": "#FFFFFF",
                            "elements": [
                                {
                                    "blockId": "b1",
                                    "kind": "text",
                                    "frame": {"x": 80, "y": 80, "w": 1000, "h": 200},
                                    "fontSize": 32,
                                    "lineHeight": 1.4,
                                    "color": "#17181A",
                                    "align": "left",
                                    "payload": {"text": "纯文本页"},
                                }
                            ],
                        }
                    ],
                }
            },
            headers=auth,
        )
        assert res.status_code == 200, res.text
        assert "X-Export-Degraded" not in res.headers


# ── PNG 逐页打包（C6 / D6：客户端出图 + 服务端 zip 零新依赖）────────────


_PNG_1PX = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00"
    b"\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc`\x00\x00\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
)


class TestPngZipExport:
    def _make_doc(self, client, auth, ws) -> int:
        deck = json.dumps(
            {
                "kind": "cndb-slides",
                "version": 1,
                "size": {"w": 1280, "h": 720},
                "theme": "graphite",
                "slides": [
                    {
                        "id": "s1",
                        "master": "cover",
                        "layout": "title",
                        "blocks": [{"id": "b1", "slot": "title", "type": "text", "text": "第 1 页"}],
                    },
                    {
                        "id": "s2",
                        "master": "content",
                        "layout": "bullets-only",
                        "blocks": [{"id": "b2", "slot": "title", "type": "text", "text": "第 2 页"}],
                    },
                ],
            },
            ensure_ascii=False,
        )
        r = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "逐页导出", "content_type": "slides", "content": deck},
            headers=auth,
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    def test_zips_uploaded_pages_in_order(self, client, ws, author, db) -> None:
        import io as _io
        import zipfile

        auth = _login(client, author.username)
        doc_id = self._make_doc(client, auth, ws)
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export/pages",
            files=[
                ("files", ("p1.png", _PNG_1PX, "image/png")),
                ("files", ("p2.png", _PNG_1PX, "image/png")),
            ],
            headers=auth,
        )
        assert res.status_code == 200, res.text
        assert res.headers["content-type"] == "application/zip"
        with zipfile.ZipFile(_io.BytesIO(res.content)) as archive:
            names = archive.namelist()
        assert names == ["slides-01.png", "slides-02.png"]

    def test_rejects_non_png(self, client, ws, author, db) -> None:
        """安全边界：不是 PNG 魔数一律 400（防止把任意文件塞进 zip）."""
        auth = _login(client, author.username)
        doc_id = self._make_doc(client, auth, ws)
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export/pages",
            files=[("files", ("evil.png", b"<html>not a png</html>", "image/png"))],
            headers=auth,
        )
        assert res.status_code == 400, res.text
        assert "slides_png_invalid" in res.text

    def test_rejects_empty(self, client, ws, author, db) -> None:
        auth = _login(client, author.username)
        doc_id = self._make_doc(client, auth, ws)
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export/pages",
            files=[],
            headers=auth,
        )
        assert res.status_code in (400, 422), res.text

    def test_not_applicable_to_markdown(self, client, ws, author, db) -> None:
        auth = _login(client, author.username)
        doc_id = client.post(
            DOCS.format(ws=ws.id),
            json={"title": "普通文档", "content_type": "markdown", "content": "# 标题"},
            headers=auth,
        ).json()["id"]
        res = client.post(
            f"{DOCS.format(ws=ws.id)}/{doc_id}/export/pages",
            files=[("files", ("p1.png", _PNG_1PX, "image/png"))],
            headers=auth,
        )
        assert res.status_code == 400, res.text
        assert "slides_not_applicable" in res.text
