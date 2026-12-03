"""关联图节点标注：手工坐标与备注（需求 0187 P2）.

覆盖：坐标 / 备注的读写往返、缺省字段保持原值、显式 null 清掉坐标、
清除标注、500 字上限、坐标上限、无 EDIT_SCHEMA 时 403、
图聚合结果里带上 x / y / note、写后缓存立即失效（不用等 30s TTL）、
以及归档备份往返（``table_graph_nodes`` 键 + 表 id 重映射）。
"""

from __future__ import annotations

import io

from fastapi.testclient import TestClient

API = "/api/v1/workspaces/{wid}/tables"
WS = "/api/v1/workspaces"


def _ws(client, auth_headers, name: str) -> int:
    r = client.post(WS, json={"name": name}, headers=auth_headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _table(client, wid: int, auth, name: str) -> dict:
    r = client.post(API.format(wid=wid), json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


def _graph(client, wid: int, auth, **params) -> dict:
    r = client.get(API.format(wid=wid) + "/link-graph", headers=auth, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _put(client, wid: int, tid: int, auth, **payload):
    return client.put(API.format(wid=wid) + f"/link-graph/nodes/{tid}", json=payload, headers=auth)


def _annotation(payload: dict, tid: int) -> dict:
    for node in payload["nodes"]:
        if node["id"] == tid:
            return node
    raise AssertionError(f"节点 {tid} 不在图里")


def _reset_cache():
    from cndb.plugins.tables.services.core.link_graph import reset_link_graph_cache

    reset_link_graph_cache()


class TestAnnotationWriteRead:
    def test_node_has_neutral_defaults_without_annotation(self, client, auth_headers):
        """没标注过时三个字段是中性默认，不是缺键（前端不必做存在性判断）."""
        wid = _ws(client, auth_headers, "标注默认值")
        table = _table(client, wid, auth_headers, "订单")
        _reset_cache()

        node = _annotation(_graph(client, wid, auth_headers), table["id"])
        assert node["x"] is None
        assert node["y"] is None
        assert node["note"] == ""

    def test_put_then_graph_reads_back(self, client, auth_headers):
        wid = _ws(client, auth_headers, "标注往返")
        table = _table(client, wid, auth_headers, "客户")
        _reset_cache()
        # 先读一次把旧结果塞进缓存，验证写路径会立刻失效（不等 30s TTL）
        assert _annotation(_graph(client, wid, auth_headers), table["id"])["x"] is None

        r = _put(client, wid, table["id"], auth_headers, x=120.5, y=-40.25, note="这张表是客户主数据")
        assert r.status_code == 200, r.text
        assert r.json() == {"x": 120.5, "y": -40.25, "note": "这张表是客户主数据"}

        node = _annotation(_graph(client, wid, auth_headers), table["id"])
        assert node["x"] == 120.5
        assert node["y"] == -40.25
        assert node["note"] == "这张表是客户主数据"

    def test_origin_is_a_real_coordinate(self, client, auth_headers):
        """(0, 0) 是「钉在原点」，与「跟随自动布局」(null) 必须区分开."""
        wid = _ws(client, auth_headers, "标注原点")
        table = _table(client, wid, auth_headers, "指标")
        _reset_cache()

        assert _put(client, wid, table["id"], auth_headers, x=0, y=0).status_code == 200
        node = _annotation(_graph(client, wid, auth_headers), table["id"])
        assert node["x"] == 0
        assert node["y"] == 0
        assert node["x"] is not None

    def test_omitted_field_keeps_previous_value(self, client, auth_headers):
        """只提交 x / y（拖拽场景）时不能把备注顺手清空."""
        wid = _ws(client, auth_headers, "标注部分更新")
        table = _table(client, wid, auth_headers, "发票")
        _reset_cache()

        _put(client, wid, table["id"], auth_headers, x=1.0, y=2.0, note="先写备注")
        r = _put(client, wid, table["id"], auth_headers, x=9.0, y=8.0)
        assert r.status_code == 200, r.text
        assert r.json()["note"] == "先写备注", "缺省字段应保持原值"
        assert r.json()["x"] == 9.0

    def test_explicit_null_unpins(self, client, auth_headers):
        """显式传 null = 取消钉住，回到自动布局."""
        wid = _ws(client, auth_headers, "标注取消钉住")
        table = _table(client, wid, auth_headers, "合同")
        _reset_cache()

        _put(client, wid, table["id"], auth_headers, x=5, y=6, note="旁注")
        r = _put(client, wid, table["id"], auth_headers, x=None, y=None)
        assert r.status_code == 200, r.text
        assert r.json()["x"] is None
        assert r.json()["y"] is None

    def test_delete_clears_annotation(self, client, auth_headers):
        wid = _ws(client, auth_headers, "标注清除")
        table = _table(client, wid, auth_headers, "库存")
        _reset_cache()

        _put(client, wid, table["id"], auth_headers, x=3, y=4, note="要清掉")
        r = client.delete(API.format(wid=wid) + f"/link-graph/nodes/{table['id']}", headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.json() == {"x": None, "y": None, "note": ""}

        node = _annotation(_graph(client, wid, auth_headers), table["id"])
        assert node["x"] is None and node["note"] == ""

    def test_annotation_survives_repeated_writes(self, client, auth_headers):
        """反复写不产生重复行（唯一约束兜住）."""
        wid = _ws(client, auth_headers, "标注幂等")
        table = _table(client, wid, auth_headers, "价格")
        for i in range(3):
            r = _put(client, wid, table["id"], auth_headers, x=float(i), y=float(i), note=f"第{i}次")
            assert r.status_code == 200, r.text
        _reset_cache()
        assert _annotation(_graph(client, wid, auth_headers), table["id"])["note"] == "第2次"


class TestAnnotationValidation:
    def test_note_over_limit_is_rejected(self, client, auth_headers):
        wid = _ws(client, auth_headers, "标注超长")
        table = _table(client, wid, auth_headers, "长备注")
        r = _put(client, wid, table["id"], auth_headers, note="字" * 501)
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "graph_note_too_long"

    def test_note_at_limit_is_accepted(self, client, auth_headers):
        wid = _ws(client, auth_headers, "标注正好满")
        table = _table(client, wid, auth_headers, "满备注")
        r = _put(client, wid, table["id"], auth_headers, note="字" * 500)
        assert r.status_code == 200, r.text
        assert len(r.json()["note"]) == 500

    def test_coord_over_limit_is_rejected(self, client, auth_headers):
        wid = _ws(client, auth_headers, "标注坐标越界")
        table = _table(client, wid, auth_headers, "远坐标")
        r = _put(client, wid, table["id"], auth_headers, x=1e7, y=0)
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "graph_coord_out_of_range"

    def test_unknown_table_is_404_like(self, client, auth_headers):
        wid = _ws(client, auth_headers, "标注表不存在")
        r = _put(client, wid, 999999, auth_headers, x=1, y=1)
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "graph_table_not_found"

    def test_other_workspace_table_is_rejected(self, client, auth_headers):
        """跨工作区的表 id 不能拿来写标注."""
        wid_a = _ws(client, auth_headers, "标注跨区 A")
        wid_b = _ws(client, auth_headers, "标注跨区 B")
        other = _table(client, wid_b, auth_headers, "别人的表")
        r = _put(client, wid_a, other["id"], auth_headers, x=1, y=1)
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "graph_table_not_found"

    def test_viewer_cannot_annotate(self, client, auth_headers, db):
        """viewer 只读：能看图，不能改坐标 / 备注."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

        wid = _ws(client, auth_headers, "标注只读成员")
        table = _table(client, wid, auth_headers, "只读表")

        viewer = User(username="graph_note_viewer", nickname="graph_note_viewer")
        viewer.set_password("passw0rd")
        db.add(viewer)
        db.commit()
        db.add(WorkspaceMember(workspace_id=wid, user_id=viewer.id, role=WorkspaceRole.VIEWER))
        db.commit()
        r = client.post("/api/v1/accounts/auth/login", json={"login": viewer.username, "password": "passw0rd"})
        assert r.status_code == 200, r.text
        viewer_auth = {"Authorization": f"Bearer {r.json()['access_token']}"}

        _reset_cache()
        assert _graph(client, wid, viewer_auth)["nodes"], "viewer 应能看图"
        r = _put(client, wid, table["id"], viewer_auth, x=1, y=1, note="我不该能写")
        assert r.status_code == 403, r.text
        assert r.json()["code"] == "graph_table_forbidden"
        r = client.delete(API.format(wid=wid) + f"/link-graph/nodes/{table['id']}", headers=viewer_auth)
        assert r.status_code == 403, r.text


class TestAnnotationBackup:
    def test_archive_roundtrip_keeps_annotation(self, client: TestClient, auth_headers):
        """归档恢复后坐标与备注还在，且挂在**新**的表 id 上（不是备份里的旧 id）."""
        wid = _ws(client, auth_headers, "标注备份源")
        table = _table(client, wid, auth_headers, "客户")
        old_id = table["id"]
        assert _put(client, wid, old_id, auth_headers, x=11.0, y=22.0, note="备份要带走").status_code == 200

        exported = client.get(f"{WS}/{wid}/export/archive", headers=auth_headers)
        assert exported.status_code == 200, exported.text
        restored = client.post(
            f"{WS}/{wid}/restore",
            files={"file": ("backup.tar.gz", io.BytesIO(exported.content), "application/gzip")},
            headers=auth_headers,
        )
        assert restored.status_code == 200, restored.text
        assert restored.json()["errors"] == [], restored.json()["errors"]

        _reset_cache()
        tables = [t for t in client.get(API.format(wid=wid), headers=auth_headers).json() if t["name"] == "客户"]
        assert len(tables) == 1
        new_id = tables[0]["id"]
        node = _annotation(_graph(client, wid, auth_headers), new_id)
        assert node["x"] == 11.0
        assert node["y"] == 22.0
        assert node["note"] == "备份要带走"

    def test_archive_payload_contains_annotations(self, client, auth_headers):
        """归档内 backup.json 带 ``table_graph_nodes``；v8 JSON 出口不带该键."""
        wid = _ws(client, auth_headers, "标注备份结构")
        table = _table(client, wid, auth_headers, "指标")
        _put(client, wid, table["id"], auth_headers, x=1.5, y=2.5, note="结构校验")

        v8 = client.get(f"{WS}/{wid}/export", headers=auth_headers).json()
        assert "table_graph_nodes" not in v8, "v8 出口不该有 0187 P2 的新键"

        import tempfile
        from pathlib import Path

        from cndb.plugins.workspaces.services.workspace_backup import parse_workspace_archive

        raw = client.get(f"{WS}/{wid}/export/archive", headers=auth_headers).content
        with tempfile.NamedTemporaryFile(suffix=".tar.gz", delete=False) as fh:
            fh.write(raw)
            path = Path(fh.name)
        archive = parse_workspace_archive(path)
        try:
            nodes = archive.backup["table_graph_nodes"]
            assert len(nodes) == 1
            assert nodes[0]["table_id"] == table["id"]
            assert nodes[0]["x"] == 1.5
            assert nodes[0]["note"] == "结构校验"
        finally:
            archive.cleanup()
            path.unlink(missing_ok=True)

    def test_old_backup_without_key_is_tolerated(self, client, auth_headers):
        """旧包没有 ``table_graph_nodes`` 键时按「无标注」导入，不报错."""
        wid = _ws(client, auth_headers, "标注旧包兼容")
        _table(client, wid, auth_headers, "旧表")

        payload = client.get(f"{WS}/{wid}/export", headers=auth_headers).json()
        payload.pop("table_graph_nodes", None)
        r = client.post(f"{WS}/{wid}/import", json={"json_data": payload}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.json()["errors"] == [], r.json()["errors"]
