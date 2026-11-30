"""数据表关联图聚合（需求 0187 P0）.

覆盖：节点 / 边结构、lookup 不建边、自关联不画自环改为节点徽标、
跨工作区与已删目标聚合为虚拟节点且不泄漏表名、
H64 可读表过滤（不可读的表不建节点也不做边端点）、
截断计数（truncated / edges_out_of_view）、
写路径缓存失效（建 / 删关联字段后立即读到新图）。
"""

from __future__ import annotations

API = "/api/v1/workspaces/{wid}/tables"
FIELDS = "/api/v1/workspaces/{wid}/tables/{tid}/fields"


def _ws(client, auth_headers, name: str) -> int:
    r = client.post("/api/v1/workspaces", json={"name": name}, headers=auth_headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _table(client, wid: int, auth, name: str) -> dict:
    r = client.post(API.format(wid=wid), json={"name": name}, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


def _link(client, wid: int, tid: int, auth, name: str, target: int, **extra) -> dict:
    payload = {"name": name, "field_type": "link", "config": {"target_table_id": target, **extra}}
    r = client.post(FIELDS.format(wid=wid, tid=tid), json=payload, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


def _graph(client, wid: int, auth, **params) -> dict:
    r = client.get(API.format(wid=wid) + "/link-graph", headers=auth, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _reset_cache():
    from cndb.plugins.tables.services.core.link_graph import reset_link_graph_cache

    reset_link_graph_cache()


class TestLinkGraphStructure:
    def test_nodes_and_edges(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图结构")
        project = _table(client, wid, auth_headers, "项目")
        task = _table(client, wid, auth_headers, "任务")
        field = _link(client, wid, task["id"], auth_headers, "所属项目", project["id"], multiple=True)
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        nodes = {n["id"]: n for n in payload["nodes"]}
        assert project["id"] in nodes and task["id"] in nodes
        assert nodes[project["id"]]["name"] == "项目"
        assert nodes[project["id"]]["in_degree"] == 1
        assert nodes[task["id"]]["out_degree"] == 1
        assert nodes[task["id"]]["self_loop"] is False
        assert payload["truncated"] is False
        assert payload["edges_out_of_view"] == 0

        edge = next(e for e in payload["edges"] if e["id"] == field["id"])
        assert edge["source"] == task["id"]
        assert edge["target"] == project["id"]
        assert edge["field_name"] == "所属项目"
        assert edge["multiple"] is True
        assert edge["target_state"] == "ok"
        # 真实表 id 恒为正，虚拟节点用负数
        assert all(n["id"] > 0 for n in payload["nodes"])

    def test_lookup_does_not_create_edge_but_counts_references(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图lookup")
        project = _table(client, wid, auth_headers, "项目")
        task = _table(client, wid, auth_headers, "任务")
        link = _link(client, wid, task["id"], auth_headers, "所属项目", project["id"], reference_fields=[])

        # 在目标表上一个可被引用的普通字段
        r = client.post(
            FIELDS.format(wid=wid, tid=project["id"]),
            json={"name": "项目名", "field_type": "text"},
            headers=auth_headers,
        )
        assert r.status_code == 201, r.text
        source_field = r.json()

        # 用 reference_fields 让 link 字段带出 1 个 lookup 引用字段
        r = client.patch(
            FIELDS.format(wid=wid, tid=task["id"]) + f"/{link['id']}",
            json={
                "config": {
                    "target_table_id": project["id"],
                    "multiple": True,
                    "reference_fields": [source_field["id"]],
                }
            },
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        link_edges = [e for e in payload["edges"] if e["field_name"] == "所属项目"]
        # lookup 是同一关系的投影列：只产生一条边，不会因为引用字段多画几条
        assert len(link_edges) == 1
        assert link_edges[0]["reference_field_count"] == 1
        assert all(e["source"] != e["target"] for e in payload["edges"])

    def test_self_link_marked_not_drawn(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图自关联")
        task = _table(client, wid, auth_headers, "任务")
        _link(client, wid, task["id"], auth_headers, "父任务", task["id"])
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        node = next(n for n in payload["nodes"] if n["id"] == task["id"])
        assert node["self_loop"] is True
        # 自环不进 edges（画自环没有信息量）
        assert payload["edges"] == []


class TestLinkGraphVisibility:
    def test_cross_workspace_target_aggregated_without_name(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图主区")
        other_wid = _ws(client, auth_headers, "关联图他区")
        external_table = _table(client, other_wid, auth_headers, "他区机密表")
        local = _table(client, wid, auth_headers, "本区表")
        _link(client, wid, local["id"], auth_headers, "外部来源", external_table["id"])
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        # 响应体不得出现他区表名（H17 / H53）
        assert "他区机密表" not in str(payload)
        virtual = [n for n in payload["nodes"] if n["virtual"]]
        assert len(virtual) == 1
        assert virtual[0]["id"] < 0
        edge = payload["edges"][0]
        assert edge["target"] == virtual[0]["id"]
        assert edge["target_state"] == "other_workspace"

    def test_trashed_target_aggregated(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图已删目标")
        target = _table(client, wid, auth_headers, "将被删除的表")
        local = _table(client, wid, auth_headers, "源表")
        _link(client, wid, local["id"], auth_headers, "指向已删", target["id"])
        r = client.delete(API.format(wid=wid) + f"/{target['id']}", headers=auth_headers)
        assert r.status_code == 204, r.text
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        assert all(n["id"] != target["id"] for n in payload["nodes"])
        edge = payload["edges"][0]
        assert edge["target_state"] == "trashed"
        assert edge["target"] < 0

    def test_table_without_read_permission_is_not_a_node(self, client, auth_headers, db):
        """H64：不可读的表既不建节点，也不作为边端点暴露."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.tables.models import TablePermission
        from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

        wid = _ws(client, auth_headers, "关联图权限")

        viewer = User(username="graph_viewer", nickname="graph_viewer")
        viewer.set_password("passw0rd")
        db.add(viewer)
        db.commit()
        db.add(WorkspaceMember(workspace_id=wid, user_id=viewer.id, role=WorkspaceRole.VIEWER))
        db.commit()

        visible = _table(client, wid, auth_headers, "公开表")
        secret = _table(client, wid, auth_headers, "私有表")
        # 私有表把读门槛提到 OWNER：viewer 读不到
        db.query(TablePermission).filter(TablePermission.table_id == secret["id"]).delete()
        db.add(TablePermission(table_id=secret["id"], read_role=WorkspaceRole.OWNER.value))
        db.commit()
        _link(client, wid, visible["id"], auth_headers, "指向私有表", secret["id"])

        r = client.post(
            "/api/v1/accounts/auth/login",
            json={"login": viewer.username, "password": "passw0rd"},
        )
        assert r.status_code == 200, r.text
        viewer_auth = {"Authorization": f"Bearer {r.json()['access_token']}"}
        _reset_cache()

        payload = _graph(client, wid, viewer_auth)
        ids = {n["id"] for n in payload["nodes"]}
        assert visible["id"] in ids
        assert secret["id"] not in ids
        assert secret["id"] not in {e["target"] for e in payload["edges"]}
        # 目标不可读 → 归入「已删除 / 不可访问」虚拟节点
        assert payload["edges"][0]["target_state"] == "restricted"
        # 虚拟节点不带任何表名（源表上的字段名是用户起的，属于可见信息，不算泄漏）
        virtual = next(n for n in payload["nodes"] if n["virtual"])
        assert virtual["name"] != secret["name"]

        # owner 视角可见真实节点与真实边
        _reset_cache()
        owner_payload = _graph(client, wid, auth_headers)
        assert secret["id"] in {n["id"] for n in owner_payload["nodes"]}
        assert secret["id"] in {e["target"] for e in owner_payload["edges"]}


class TestLinkGraphLimits:
    def test_truncation_and_edges_out_of_view(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图截断")
        hub = _table(client, wid, auth_headers, "中心")
        leaf = _table(client, wid, auth_headers, "叶子")
        _link(client, wid, hub["id"], auth_headers, "指向叶子", leaf["id"])
        _reset_cache()

        payload = _graph(client, wid, auth_headers, max_nodes=1)
        assert payload["truncated"] is True
        assert payload["total"] == 2
        assert len(payload["nodes"]) == 1
        # 叶子落在窗口外：边不画，但要计数（否则中心表看着像孤岛）
        assert payload["edges_out_of_view"] == 1
        assert payload["edges"] == []


class TestLinkGraphCacheInvalidation:
    def test_new_link_field_visible_immediately(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图失效")
        a = _table(client, wid, auth_headers, "甲")
        b = _table(client, wid, auth_headers, "乙")
        _reset_cache()

        # 先读一次把空图写进缓存
        assert _graph(client, wid, auth_headers)["edges"] == []

        field = _link(client, wid, a["id"], auth_headers, "指向乙", b["id"])
        # 不调用 reset：写路径必须自己失效，否则用户会以为「刚建的关联没生效」
        payload = _graph(client, wid, auth_headers)
        assert [e["id"] for e in payload["edges"]] == [field["id"]]

    def test_deleted_link_field_disappears_immediately(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图删除失效")
        a = _table(client, wid, auth_headers, "甲")
        b = _table(client, wid, auth_headers, "乙")
        field = _link(client, wid, a["id"], auth_headers, "指向乙", b["id"])
        _reset_cache()
        assert len(_graph(client, wid, auth_headers)["edges"]) == 1

        r = client.delete(FIELDS.format(wid=wid, tid=a["id"]) + f"/{field['id']}", headers=auth_headers)
        assert r.status_code == 204, r.text
        assert _graph(client, wid, auth_headers)["edges"] == []

    def test_group_create_and_reorder_invalidate_immediately(self, client, auth_headers):
        """C6：分组名 / 顺序进节点载荷，建组与重排也必须显式失效.

        回归：建组 / 重排两条写路径曾漏调 ``_invalidate_graph``，表现为
        「刚建 / 刚改名的分组在图上 30s 后才生效」——与「保存没生效」无法区分。
        """
        wid = _ws(client, auth_headers, "关联图分组失效")
        a = _table(client, wid, auth_headers, "甲")
        _reset_cache()

        # 先读一次把「甲 未分组」写进缓存
        assert _graph(client, wid, auth_headers)["nodes"][0]["group_name"] == ""

        r = client.post(f"/api/v1/workspaces/{wid}/table-groups", json={"name": "研发"}, headers=auth_headers)
        assert r.status_code == 201, r.text
        gid = r.json()["id"]

        # 表的 group_id 变更走 _invalidate_table_list_cache（已连带失效关联图）
        r = client.patch(API.format(wid=wid) + f"/{a['id']}", json={"group_id": gid}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert _graph(client, wid, auth_headers)["nodes"][0]["group_name"] == "研发"

        # 分组改名后必须立刻可见（分组 PATCH 已挂失效，这里守住回归）
        r = client.patch(
            f"/api/v1/workspaces/{wid}/table-groups/{gid}", json={"name": "研发中心"}, headers=auth_headers
        )
        assert r.status_code == 200, r.text
        assert _graph(client, wid, auth_headers)["nodes"][0]["group_name"] == "研发中心"

    def test_cache_is_scoped_per_workspace(self, client, auth_headers):
        wid_one = _ws(client, auth_headers, "关联图缓存一")
        wid_two = _ws(client, auth_headers, "关联图缓存二")
        _reset_cache()

        a = _table(client, wid_two, auth_headers, "甲")
        b = _table(client, wid_two, auth_headers, "乙")
        _graph(client, wid_two, auth_headers)

        # 在另一个工作区建关联不应污染本工作区的缓存条目
        c = _table(client, wid_one, auth_headers, "丙")
        d = _table(client, wid_one, auth_headers, "丁")
        _link(client, wid_one, c["id"], auth_headers, "指向丁", d["id"])
        _reset_cache()

        assert _graph(client, wid_one, auth_headers)["edges"] != []
        _link(client, wid_two, a["id"], auth_headers, "指向乙", b["id"])
        assert _graph(client, wid_two, auth_headers)["edges"] != []


class TestCanEditFlag:
    """P1 E5 / D8：编辑入口的能力位由后端算，前端只按位显隐."""

    def test_owner_sees_can_edit_true(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图能力位 owner")
        a = _table(client, wid, auth_headers, "甲")
        b = _table(client, wid, auth_headers, "乙")
        _link(client, wid, a["id"], auth_headers, "指向乙", b["id"])
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        nodes = {n["id"]: n for n in payload["nodes"]}
        assert nodes[a["id"]]["can_edit"] is True
        assert nodes[b["id"]]["can_edit"] is True
        assert payload["edges"][0]["can_edit"] is True

    def test_viewer_cannot_edit(self, client, auth_headers, db):
        """viewer 有 READ 但无 EDIT_SCHEMA：节点仍是节点，但编辑入口必须关闭."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

        wid = _ws(client, auth_headers, "关联图能力位 viewer")

        viewer = User(username="graph_edit_viewer", nickname="graph_edit_viewer")
        viewer.set_password("passw0rd")
        db.add(viewer)
        db.commit()
        db.add(WorkspaceMember(workspace_id=wid, user_id=viewer.id, role=WorkspaceRole.VIEWER))
        db.commit()

        a = _table(client, wid, auth_headers, "甲")
        b = _table(client, wid, auth_headers, "乙")
        _link(client, wid, a["id"], auth_headers, "指向乙", b["id"])

        r = client.post(
            "/api/v1/accounts/auth/login",
            json={"login": viewer.username, "password": "passw0rd"},
        )
        assert r.status_code == 200, r.text
        viewer_auth = {"Authorization": f"Bearer {r.json()['access_token']}"}
        _reset_cache()

        payload = _graph(client, wid, viewer_auth)
        assert payload["nodes"], "viewer 应能看到可读表节点"
        assert all(n["can_edit"] is False for n in payload["nodes"])
        assert all(e["can_edit"] is False for e in payload["edges"])

    def test_virtual_node_is_never_editable(self, client, auth_headers, db):
        """虚拟聚合节点没有对应的真实表，恒不可编辑."""
        from cndb.plugins.tables.models import DataTable

        wid = _ws(client, auth_headers, "关联图能力位虚拟")
        a = _table(client, wid, auth_headers, "甲")
        b = _table(client, wid, auth_headers, "乙")
        _link(client, wid, a["id"], auth_headers, "指向乙", b["id"])

        # 把目标表送进回收站 → 该边改连「已删除 / 不可访问」虚拟节点
        target = db.get(DataTable, b["id"])
        target.trashed = True
        db.commit()
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        virtual = next(n for n in payload["nodes"] if n["virtual"])
        assert virtual["can_edit"] is False
        assert payload["edges"][0]["target_state"] == "trashed"


class TestChangeTargetTableGuard:
    """P1 E2′ / D7：改关联目标表时，失效关联必须先给影响面并要求 force.

    实测背景（2026-11-28）：改目标表只更新 metadata，关联物理表的 target_row_id
    原样保留，读取侧静默回退为 `#1`——用户看不出数据已失效。
    """

    def _seed(self, client, auth_headers):
        wid = _ws(client, auth_headers, "改目标表拦截")
        a = _table(client, wid, auth_headers, "源表")
        b = _table(client, wid, auth_headers, "旧目标")
        c = _table(client, wid, auth_headers, "新目标")
        field = _link(client, wid, a["id"], auth_headers, "关联", b["id"])

        # 旧目标建 1 行，源表建 1 行并关联它
        r = client.post(
            f"/api/v1/workspaces/{wid}/tables/{b['id']}/records",
            json={"values": {}},
            headers=auth_headers,
        )
        assert r.status_code == 201, r.text
        target_row = r.json()["id"]
        r = client.post(
            f"/api/v1/workspaces/{wid}/tables/{a['id']}/records",
            json={"values": {"关联": [target_row]}},
            headers=auth_headers,
        )
        assert r.status_code == 201, r.text
        return wid, a, b, c, field

    def test_change_target_without_force_is_rejected(self, client, auth_headers):
        wid, a, _b, c, field = self._seed(client, auth_headers)

        r = client.patch(
            FIELDS.format(wid=wid, tid=a["id"]) + f"/{field['id']}",
            json={"config": {"target_table_id": c["id"], "multiple": True}},
            headers=auth_headers,
        )
        assert r.status_code == 400, r.text
        detail = r.json()["detail"]
        assert "失效" in detail
        assert "force" in detail

        # 被拒绝后配置不得变更
        fields = client.get(FIELDS.format(wid=wid, tid=a["id"]), headers=auth_headers).json()
        current = next(f for f in fields if f["id"] == field["id"])
        assert current["config"]["target_table_id"] == _b["id"]

    def test_change_target_with_force_clears_dangling(self, client, auth_headers):
        wid, a, _b, c, field = self._seed(client, auth_headers)

        r = client.patch(
            FIELDS.format(wid=wid, tid=a["id"]) + f"/{field['id']}",
            params={"force": True},
            json={"config": {"target_table_id": c["id"], "multiple": True}},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert r.json()["config"]["target_table_id"] == c["id"]

        # 失效关联被清理：源表行仍在，但该字段取值变空
        rows = client.get(f"/api/v1/workspaces/{wid}/tables/{a['id']}/records", headers=auth_headers).json()["rows"]
        assert len(rows) == 1, "源表主行不得被删除，只清理失效关联"
        assert not rows[0].get("关联"), f"失效关联应被清除，实际: {rows[0].get('关联')}"

    def test_change_target_without_dangling_needs_no_force(self, client, auth_headers):
        """没有任何关联数据时改目标表是安全操作，不该无谓拦截."""
        wid = _ws(client, auth_headers, "改目标表无数据")
        a = _table(client, wid, auth_headers, "源表")
        b = _table(client, wid, auth_headers, "旧目标")
        c = _table(client, wid, auth_headers, "新目标")
        field = _link(client, wid, a["id"], auth_headers, "关联", b["id"])

        r = client.patch(
            FIELDS.format(wid=wid, tid=a["id"]) + f"/{field['id']}",
            json={"config": {"target_table_id": c["id"], "multiple": True}},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        assert r.json()["config"]["target_table_id"] == c["id"]


# ── ADR 0209 P0：结构视图（字段明细 + 类型计数 + 基数）────────────────


SCHEMA = API + "/link-graph/schema"


def _schema(client, wid: int, auth, **params) -> dict:
    r = client.get(SCHEMA.format(wid=wid), headers=auth, params=params or None)
    assert r.status_code == 200, r.text
    return r.json()


def _plain(client, wid: int, tid: int, auth, name: str, field_type: str = "text", **extra) -> dict:
    payload = {"name": name, "field_type": field_type, **extra}
    r = client.post(FIELDS.format(wid=wid, tid=tid), json=payload, headers=auth)
    assert r.status_code == 201, r.text
    return r.json()


def _login(client, name: str) -> dict:
    r = client.post("/api/v1/accounts/auth/login", json={"login": name, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _add_member(db, user_id: int, wid: int) -> None:
    from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

    db.add(WorkspaceMember(workspace_id=wid, user_id=user_id, role=WorkspaceRole.VIEWER))
    db.commit()


def _make_user(db, username: str):
    from cndb.plugins.accounts.models import User

    user = User(username=username, nickname=username)
    user.set_password("passw0rd")
    db.add(user)
    db.commit()
    return user


class TestFieldTypeCounts:
    def test_counts_by_type_on_nodes(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图类型计数")
        project = _table(client, wid, auth_headers, "项目")
        task = _table(client, wid, auth_headers, "任务")
        _plain(client, wid, task["id"], auth_headers, "标题", "text")
        _plain(client, wid, task["id"], auth_headers, "工时", "number")
        _link(client, wid, task["id"], auth_headers, "所属项目", project["id"])
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        node = next(n for n in payload["nodes"] if n["id"] == task["id"])
        assert node["field_count"] == 3
        assert node["field_type_counts"] == {"text": 1, "number": 1, "link": 1}
        # 虚拟节点恒空计数（不暴露任何明细）
        for virtual in (n for n in payload["nodes"] if n["virtual"]):
            assert virtual["field_type_counts"] == {}


class TestLinkCardinality:
    def test_pure_function_three_branches(self):
        from cndb.plugins.tables.services.core.link_graph import link_cardinality

        assert link_cardinality(True, False) == "N:M"
        assert link_cardinality(True, True) == "N:M"
        assert link_cardinality(False, False) == "1:1"
        assert link_cardinality(False, True) == "1:N"

    def test_single_link_against_multi_inbound_is_one_to_many(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图基数 1N")
        project = _table(client, wid, auth_headers, "项目")
        task = _table(client, wid, auth_headers, "任务")
        # 任务 → 项目 单选；项目 → 任务 多选 ⇒ 任务侧视为 1:N
        single = _link(client, wid, task["id"], auth_headers, "所属项目", project["id"], multiple=False)
        _link(client, wid, project["id"], auth_headers, "任务清单", task["id"], multiple=True)
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        edge = next(e for e in payload["edges"] if e["id"] == single["id"])
        assert edge["cardinality"] == "1:N"

    def test_single_link_without_inbound_multi_is_one_to_one(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图基数 11")
        project = _table(client, wid, auth_headers, "项目")
        task = _table(client, wid, auth_headers, "任务")
        single = _link(client, wid, task["id"], auth_headers, "所属项目", project["id"], multiple=False)
        _reset_cache()

        payload = _graph(client, wid, auth_headers)
        edge = next(e for e in payload["edges"] if e["id"] == single["id"])
        assert edge["cardinality"] == "1:1"


class TestSchemaEndpoint:
    def _seed(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图结构视图")
        project = _table(client, wid, auth_headers, "项目")
        task = _table(client, wid, auth_headers, "任务")
        _plain(client, wid, project["id"], auth_headers, "项目名", "text")
        _plain(client, wid, task["id"], auth_headers, "标题", "text", required=True)
        _plain(client, wid, task["id"], auth_headers, "工时", "number")
        link = _link(client, wid, task["id"], auth_headers, "所属项目", project["id"], multiple=False)
        return wid, project, task, link

    def test_fields_listed_in_order_with_metadata(self, client, auth_headers):
        wid, project, task, link = self._seed(client, auth_headers)
        _reset_cache()

        payload = _schema(client, wid, auth_headers, table_ids=f"{project['id']},{task['id']}")
        assert payload["returned"] == 2
        assert payload["truncated"] is False
        tables = {t["id"]: t for t in payload["tables"]}

        # 卡片顺序与字段顺序：按 order / id
        assert [t["id"] for t in payload["tables"]] == [project["id"], task["id"]]
        names = [f["name"] for f in tables[task["id"]]["fields"]]
        assert names == ["标题", "工时", "所属项目"]
        assert tables[task["id"]]["field_total"] == 3
        assert tables[task["id"]]["truncated"] is False

        # 字段元数据：类型 / 必填 / 唯一 / 隐藏 / 顺序
        title = next(f for f in tables[task["id"]]["fields"] if f["name"] == "标题")
        assert title["field_type"] == "text"
        assert title["required"] is True
        assert title["is_unique"] is False
        assert title["hidden"] is False
        assert isinstance(title["order"], int)

        # link 字段带目标与引用计数
        link_field = next(f for f in tables[task["id"]]["fields"] if f["name"] == "所属项目")
        assert link_field["id"] == link["id"]
        assert link_field["link"]["target_table_id"] == project["id"]
        assert link_field["link"]["multiple"] is False
        assert link_field["link"]["target_visible"] is True
        assert link_field["link"]["reference_field_count"] == 0

        # 不输出物理实现（ADR 0209 I1）
        assert "db_column_name" not in link_field
        assert "config" not in link_field

    def test_lookup_and_formula_details(self, client, auth_headers):
        wid, project, task, link = self._seed(client, auth_headers)
        source_field = next(
            f
            for f in client.get(FIELDS.format(wid=wid, tid=project["id"]), headers=auth_headers).json()
            if f["name"] == "项目名"
        )
        r = client.patch(
            FIELDS.format(wid=wid, tid=task["id"]) + f"/{link['id']}",
            json={
                "config": {
                    "target_table_id": project["id"],
                    "multiple": False,
                    "reference_fields": [source_field["id"]],
                }
            },
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        _plain(
            client,
            wid,
            task["id"],
            auth_headers,
            "工时翻倍",
            "formula",
            config={"formula": "[工时] * 2", "decimals": 2},
        )
        _reset_cache()

        payload = _schema(client, wid, auth_headers, table_ids=str(task["id"]))
        fields = payload["tables"][0]["fields"]
        link_field = next(f for f in fields if f["name"] == "所属项目")
        # reference_fields 生成一个 lookup 投影字段，挂在 link 下被计数
        assert link_field["link"]["reference_field_count"] == 1

        lookup = next(f for f in fields if f["field_type"] == "lookup")
        assert lookup["lookup"]["via_link_field_id"] == link["id"]
        assert lookup["lookup"]["source_field_id"] == source_field["id"]
        assert lookup["lookup"]["broken"] is False

        formula = next(f for f in fields if f["field_type"] == "formula")
        assert formula["formula"] == {"decimals": 2}

    def test_role_hidden_fields_are_absent(self, client, auth_headers, db):
        """ADR 0209 D10 / I1：按角色隐藏的字段不出现在结构视图（H17 / H64）."""
        from cndb.plugins.tables.models import TablePermission

        wid, _project, task, _link_field = self._seed(client, auth_headers)
        db.add(TablePermission(table_id=task["id"], hidden_fields={"viewer": ["工时"]}))
        db.commit()

        viewer = _make_user(db, "graph_schema_viewer")
        _add_member(db, viewer.id, wid)
        viewer_auth = _login(client, viewer.username)
        _reset_cache()

        payload = _schema(client, wid, viewer_auth, table_ids=str(task["id"]))
        names = [f["name"] for f in payload["tables"][0]["fields"]]
        assert "工时" not in names
        assert "标题" in names
        # owner 视角仍然看得到
        _reset_cache()
        owner_payload = _schema(client, wid, auth_headers, table_ids=str(task["id"]))
        assert "工时" in [f["name"] for f in owner_payload["tables"][0]["fields"]]

    def test_unreadable_and_invalid_ids_are_skipped_silently(self, client, auth_headers, db):
        """不可读 / 不存在 / 非法 id 一律静默跳过，不报 404（不承认存在性）."""
        from cndb.plugins.tables.models import DataTable

        wid, project, _task, _link_field = self._seed(client, auth_headers)
        trashed = _table(client, wid, auth_headers, "回收站表")
        target = db.get(DataTable, trashed["id"])
        target.trashed = True
        db.commit()
        _reset_cache()

        payload = _schema(
            client,
            wid,
            auth_headers,
            table_ids=f"{project['id']}, {trashed['id']},abc,-5,999999",
        )
        assert [t["id"] for t in payload["tables"]] == [project["id"]]
        assert payload["requested"] == 3  # 999999 计入请求，-5 / abc 被丢弃
        assert payload["returned"] == 1

    def test_table_and_field_limits(self, client, auth_headers):
        from cndb.plugins.tables.services.core.link_graph import (
            LINK_SCHEMA_MAX_FIELDS,
            LINK_SCHEMA_MAX_TABLES,
        )

        wid = _ws(client, auth_headers, "关联图结构视图上限")
        first = _table(client, wid, auth_headers, "首表")
        for i in range(3):
            _table(client, wid, auth_headers, f"表{i}")
        _reset_cache()

        # 缺省：取可读表前 50 张，本夹具 4 张不截断
        payload = _schema(client, wid, auth_headers)
        assert payload["returned"] <= LINK_SCHEMA_MAX_TABLES
        assert payload["truncated"] is False

        # 请求超过上限：只取前 50 张并置 truncated
        ids = ",".join(str(i) for i in range(1, LINK_SCHEMA_MAX_TABLES + 3))
        payload = _schema(client, wid, auth_headers, table_ids=ids)
        assert payload["requested"] == LINK_SCHEMA_MAX_TABLES + 2
        assert payload["truncated"] is True
        assert payload["returned"] <= LINK_SCHEMA_MAX_TABLES

        # 单表字段未超上限时不标记
        assert LINK_SCHEMA_MAX_FIELDS >= 1
        payload = _schema(client, wid, auth_headers, table_ids=str(first["id"]))
        assert payload["tables"][0]["truncated"] is False

    def test_schema_cache_invalidated_by_field_write(self, client, auth_headers):
        """ADR 0209 D8：字段写路径后结构视图立即生效（与主图共用失效入口）."""
        wid, project, _task, _link_field = self._seed(client, auth_headers)
        _reset_cache()

        before = _schema(client, wid, auth_headers, table_ids=str(project["id"]))
        assert [f["name"] for f in before["tables"][0]["fields"]] == ["项目名"]

        _plain(client, wid, project["id"], auth_headers, "项目状态", "select", config={"options": []})
        after = _schema(client, wid, auth_headers, table_ids=str(project["id"]))
        assert [f["name"] for f in after["tables"][0]["fields"]] == ["项目名", "项目状态"]

    def test_schema_cache_is_per_user(self, client, auth_headers, db):
        """缓存键含用户身份：不同用户不能读到别人的裁剪结果."""
        from cndb.plugins.tables.models import TablePermission

        wid, _project, task, _link_field = self._seed(client, auth_headers)
        db.add(TablePermission(table_id=task["id"], hidden_fields={"viewer": ["标题"]}))
        db.commit()

        other = _make_user(db, "graph_schema_other")
        _add_member(db, other.id, wid)
        other_auth = _login(client, other.username)
        _reset_cache()

        owner_names = [
            f["name"] for f in _schema(client, wid, auth_headers, table_ids=str(task["id"]))["tables"][0]["fields"]
        ]
        other_names = [
            f["name"] for f in _schema(client, wid, other_auth, table_ids=str(task["id"]))["tables"][0]["fields"]
        ]
        assert "标题" in owner_names
        assert "标题" not in other_names

    def test_static_segment_registered_before_table_id(self, client, auth_headers):
        """`/link-graph/schema` 不得被当成 table_id 解析（否则 422）."""
        wid, _project, _task, _link_field = self._seed(client, auth_headers)
        r = client.get(SCHEMA.format(wid=wid), headers=auth_headers)
        assert r.status_code == 200, r.text
        assert "tables" in r.json()

    def test_requires_workspace_membership(self, client, auth_headers, db):
        """非工作区成员一律 403（H64 数据面单一判定）."""
        wid, _project, _task, _link_field = self._seed(client, auth_headers)
        outsider = _make_user(db, "graph_schema_outsider")
        outsider_auth = _login(client, outsider.username)
        r = client.get(SCHEMA.format(wid=wid), headers=outsider_auth)
        assert r.status_code in (403, 404), r.text


class TestSchemaCacheAndEdges:
    """结构视图的缓存命中 / 淘汰与配置异常分支（ADR 0209 D8）。"""

    def test_schema_cache_hit_returns_same_payload(self, client, auth_headers):
        wid = _ws(client, auth_headers, "结构视图缓存命中")
        table = _table(client, wid, auth_headers, "表甲")
        _plain(client, wid, table["id"], auth_headers, "名称", "text")
        _reset_cache()

        first = _schema(client, wid, auth_headers, table_ids=str(table["id"]))
        second = _schema(client, wid, auth_headers, table_ids=str(table["id"]))
        assert first == second

    def test_graph_cache_hit_returns_same_payload(self, client, auth_headers):
        wid = _ws(client, auth_headers, "关联图缓存命中")
        _table(client, wid, auth_headers, "表甲")
        _reset_cache()

        assert _graph(client, wid, auth_headers) == _graph(client, wid, auth_headers)

    def test_empty_workspace_schema_is_empty(self, client, auth_headers):
        wid = _ws(client, auth_headers, "结构视图空工作区")
        _reset_cache()

        payload = _schema(client, wid, auth_headers)
        assert payload == {"tables": [], "requested": 0, "returned": 0, "truncated": False}

    def test_schema_includes_group_name(self, client, auth_headers):
        wid = _ws(client, auth_headers, "结构视图分组名")
        table = _table(client, wid, auth_headers, "表甲")
        r = client.post(
            f"/api/v1/workspaces/{wid}/table-groups",
            json={"name": "研发组"},
            headers=auth_headers,
        )
        assert r.status_code in (200, 201), r.text
        group_id = r.json()["id"]
        r = client.patch(
            f"/api/v1/workspaces/{wid}/tables/{table['id']}",
            json={"group_id": group_id},
            headers=auth_headers,
        )
        assert r.status_code == 200, r.text
        _reset_cache()

        payload = _schema(client, wid, auth_headers, table_ids=str(table["id"]))
        assert payload["tables"][0]["group_id"] == group_id
        assert payload["tables"][0]["group_name"] == "研发组"

    def test_link_field_with_bad_target_config_is_tolerated(self, client, auth_headers, db):
        """config 里 target_table_id 不是整数时：主图跳过该边，结构视图给 None 而不是崩."""
        from cndb.plugins.tables.models import DataField

        wid = _ws(client, auth_headers, "结构视图坏目标")
        source = _table(client, wid, auth_headers, "源表")
        target = _table(client, wid, auth_headers, "目标表")
        field = _link(client, wid, source["id"], auth_headers, "关联", target["id"])

        # 直接改库制造脏配置（写接口会校验，这里模拟历史脏数据）
        row = db.get(DataField, field["id"])
        row.config = {"target_table_id": "not-an-int", "multiple": True}
        db.commit()
        _reset_cache()

        # 主图：目标不是整数 → 该 link 不建边（不抛错）
        payload = _graph(client, wid, auth_headers)
        assert all(e["id"] != field["id"] for e in payload["edges"])

        # 结构视图：字段仍在，link 明细给 None 目标
        schema = _schema(client, wid, auth_headers, table_ids=str(source["id"]))
        row_payload = next(f for f in schema["tables"][0]["fields"] if f["id"] == field["id"])
        assert row_payload["link"]["target_table_id"] is None
        assert row_payload["link"]["target_visible"] is False

    def test_cache_pruned_by_ttl_and_entry_cap(self, client, auth_headers, monkeypatch):
        """TTL 过期与条目上限两条清理分支都要能跑到（长跑进程不累积缓存）。"""
        from cndb.plugins.tables.services.core import link_graph as lg

        wid = _ws(client, auth_headers, "缓存清理")
        table = _table(client, wid, auth_headers, "表甲")
        _reset_cache()

        _schema(client, wid, auth_headers, table_ids=str(table["id"]))
        assert lg._link_schema_cache, "首次调用应写入结构视图缓存"

        # TTL 归零 ⇒ 下一次写入前把所有条目判过期清掉
        monkeypatch.setattr(lg, "_LINK_GRAPH_CACHE_TTL_SECONDS", 0.0)
        _schema(client, wid, auth_headers, table_ids=str(table["id"]))
        assert len(lg._link_schema_cache) == 1

        # 条目上限压到 1 ⇒ 再写第二条时淘汰最旧的
        monkeypatch.setattr(lg, "_LINK_GRAPH_CACHE_MAX_ENTRIES", 1)
        other = _table(client, wid, auth_headers, "表乙")
        _schema(client, wid, auth_headers, table_ids=str(other["id"]))
        assert len(lg._link_schema_cache) <= 1

        # 主图缓存同理（两条清理分支各自独立）
        monkeypatch.setattr(lg, "_LINK_GRAPH_CACHE_MAX_ENTRIES", 1)
        _graph(client, wid, auth_headers)
        assert len(lg._link_graph_cache) <= 1
        _reset_cache()
