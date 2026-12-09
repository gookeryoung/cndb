"""行号列（序号列）识别 —— 导入时避免与视图合成序号列重复.

需求卡片：``docs/requirements/0263-import-row-index-column.md``（C1 / C2 / C3 / C4 / C8）。
"""

from __future__ import annotations

import io
import json
import re
from pathlib import Path

import pytest

from cndb.plugins.tables.models import DataTable
from cndb.plugins.tables.services.transfer.row_index_column import (
    NAME_MISSING_CONFIDENCE,
    ROW_INDEX_NAMES,
    detect_from_rows,
    detect_row_index_columns,
    is_row_index_name,
    normalize_name,
)

# ── 名称白名单：后端唯一真相源 ↔ 前端副本一致性（C8） ──────

_FRONTEND_FILE = (
    Path(__file__).resolve().parents[1] / "frontend" / "src" / "pages" / "grid" / "cells" / "rowIndexColumn.ts"
)


def _frontend_names() -> list[str]:
    """从 ``rowIndexColumn.ts`` 抽出 ``ROW_INDEX_NAMES`` 字面量."""
    text = _FRONTEND_FILE.read_text(encoding="utf-8")
    match = re.search(r"export const ROW_INDEX_NAMES[^=]*=\s*\[(.*?)\]", text, re.S)
    assert match, "rowIndexColumn.ts 里找不到 ROW_INDEX_NAMES"
    return re.findall(r"'([^']*)'", match.group(1))


class TestNameListParity:
    def test_frontend_copy_matches_backend(self):
        """只改一侧（后端常量 / 前端副本）会让本测试变红（C8）."""
        assert _frontend_names() == list(ROW_INDEX_NAMES)

    def test_names_normalized_for_lookup(self):
        assert normalize_name("第 序号:") == "第序号"
        assert normalize_name(" No. ") == "no."
        assert normalize_name("No：") == "no"
        assert is_row_index_name("  序号 ")
        assert is_row_index_name("NO.")
        assert is_row_index_name("#")
        assert not is_row_index_name("项目序号")
        assert not is_row_index_name("姓名")


# ── 判定矩阵（C2） ────────────────────────────────


def _rows_for(name: str, values: list[object]) -> list[dict]:
    return [{name: v} for v in values]


class TestDetectRowIndexColumns:
    def test_name_and_sequence_is_default_skip(self):
        rows = _rows_for("序号", [1, 2, 3, 4])
        found = detect_row_index_columns(["序号", "姓名"], rows)
        assert [c.name for c in found] == ["序号"]
        col = found[0]
        assert col.reason == "name+sequence"
        assert col.default_skip is True
        assert col.confidence > NAME_MISSING_CONFIDENCE

    def test_broken_sequence_not_flagged(self):
        # A01/A02 式业务编号：名称命中但值不连续 → 不标记
        assert detect_row_index_columns(["序号"], _rows_for("序号", ["A01", "A02", "A03"])) == []

    def test_gap_in_sequence_not_flagged(self):
        assert detect_row_index_columns(["序号"], _rows_for("序号", [1, 2, 4, 5])) == []

    def test_duplicate_values_not_flagged(self):
        assert detect_row_index_columns(["序号"], _rows_for("序号", [1, 1, 2, 3])) == []

    def test_string_numbers_accepted(self):
        found = detect_row_index_columns(["序号"], _rows_for("序号", ["1", "2", "3"]))
        assert len(found) == 1 and found[0].default_skip

    def test_too_few_rows_not_flagged(self):
        assert detect_row_index_columns(["序号"], _rows_for("序号", [1, 2])) == []

    def test_high_null_ratio_not_flagged(self):
        values = [1, 2, 3, None, None, None, 7, 8, 9, 10]
        assert detect_row_index_columns(["序号"], _rows_for("序号", values)) == []

    def test_sequence_only_is_hint_not_default_skip(self):
        """值恰好 1..N 但名称未命中 → 只提示，默认不跳过（宁少跳不误杀）."""
        found = detect_row_index_columns(["score"], _rows_for("score", [1, 2, 3, 4]))
        assert len(found) == 1
        assert found[0].reason == "sequence"
        assert found[0].default_skip is False
        assert found[0].confidence <= NAME_MISSING_CONFIDENCE

    def test_business_numbering_kept(self):
        """「编号」值不连续（业务单据号）→ 不标记."""
        assert detect_row_index_columns(["编号"], _rows_for("编号", ["XM-001", "XM-002", "XM-003"])) == []

    def test_no_rows_returns_empty(self):
        assert detect_row_index_columns(["序号"], []) == []

    def test_detect_from_rows_uses_row_keys(self):
        """已有表链路：列名来自数据行本身（file_columns 可能为空）."""
        rows = [{"序号": 1, "姓名": "甲"}, {"序号": 2, "姓名": "乙"}, {"序号": 3, "姓名": "丙"}]
        found = detect_from_rows(rows, headers=[])
        assert [c.name for c in found] == ["序号"]

    def test_scan_limit_keeps_cost_bounded(self):
        rows = _rows_for("序号", list(range(1, 5000)))
        found = detect_row_index_columns(["序号"], rows)
        assert len(found) == 1
        assert found[0].sample_count <= 200

    def test_to_dict_shape(self):
        found = detect_row_index_columns(["序号"], _rows_for("序号", [1, 2, 3]))
        payload = found[0].to_dict()
        assert set(payload) == {"name", "reason", "confidence", "sample_count", "default_skip"}
        json.dumps(payload)  # 必须可 JSON 序列化（进 ImportTask.validation_report）


# ── API 链路（C3） ────────────────────────────────


@pytest.fixture
def ws_auth(client, db):
    from cndb.plugins.accounts.models import User
    from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

    session = db
    u = User(username="row_index_user", nickname="Row Index User")
    u.set_password("passw0rd")
    session.add(u)
    session.flush()

    ws = Workspace(name="RowIndexWS", created_by_id=u.id)
    session.add(ws)
    session.flush()
    session.add(WorkspaceMember(workspace_id=ws.id, user_id=u.id, role=WorkspaceRole.OWNER))
    session.commit()

    r = client.post(
        "/api/v1/accounts/auth/login",
        json={"login": "row_index_user", "password": "passw0rd"},
    )
    token = r.json()["access_token"]
    return ws.id, {"Authorization": f"Bearer {token}"}


_CSV = "序号,姓名,分数\n1,甲,90\n2,乙,85\n3,丙,70\n"


class TestAnalyzeExposesRowIndexColumns:
    def test_analyze_returns_skip_columns(self, client, ws_auth):
        ws_id, auth = ws_auth
        r = client.post(
            f"/api/v1/workspaces/{ws_id}/import-file/analyze",
            files={"file": ("data.csv", io.BytesIO(_CSV.encode()), "text/csv")},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["skip_columns"] == ["序号"]
        assert body["row_index_columns"][0]["name"] == "序号"
        assert body["row_index_columns"][0]["default_skip"] is True

    def test_analyze_without_row_index_column(self, client, ws_auth):
        ws_id, auth = ws_auth
        csv_text = "姓名,分数\n甲,90\n乙,85\n"
        r = client.post(
            f"/api/v1/workspaces/{ws_id}/import-file/analyze",
            files={"file": ("data.csv", io.BytesIO(csv_text.encode()), "text/csv")},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        assert r.json()["skip_columns"] == []


class TestCreateSkipsRowIndexColumn:
    def test_skip_columns_drops_field_and_values(self, client, ws_auth, db):
        ws_id, auth = ws_auth
        r = client.post(
            f"/api/v1/workspaces/{ws_id}/import-file",
            files={"file": ("data.csv", io.BytesIO(_CSV.encode()), "text/csv")},
            data={"table_name": "跳序号表", "skip_columns": json.dumps(["序号"])},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["imported_rows"] == 3

        dt = db.query(DataTable).filter(DataTable.id == body["table_id"]).one()
        names = [f.name for f in dt.active_fields()]
        assert names == ["姓名", "分数"]

    def test_create_keeps_column_when_not_skipped(self, client, ws_auth, db):
        ws_id, auth = ws_auth
        r = client.post(
            f"/api/v1/workspaces/{ws_id}/import-file",
            files={"file": ("data.csv", io.BytesIO(_CSV.encode()), "text/csv")},
            data={"table_name": "保留序号表"},
            headers=auth,
        )
        assert r.status_code == 200, r.text
        dt = db.query(DataTable).filter(DataTable.id == r.json()["table_id"]).one()
        assert [f.name for f in dt.active_fields()] == ["序号", "姓名", "分数"]

    def test_skip_columns_bad_json_returns_400(self, client, ws_auth):
        ws_id, auth = ws_auth
        r = client.post(
            f"/api/v1/workspaces/{ws_id}/import-file",
            files={"file": ("data.csv", io.BytesIO(_CSV.encode()), "text/csv")},
            data={"table_name": "坏参数表", "skip_columns": "{not json"},
            headers=auth,
        )
        assert r.status_code == 400
        assert "skip_columns" in r.json()["detail"]

    def test_skip_all_columns_rejected(self, client, ws_auth):
        ws_id, auth = ws_auth
        csv_text = "序号\n1\n2\n3\n"
        r = client.post(
            f"/api/v1/workspaces/{ws_id}/import-file",
            files={"file": ("only.csv", io.BytesIO(csv_text.encode()), "text/csv")},
            data={"table_name": "空表", "skip_columns": json.dumps(["序号"])},
            headers=auth,
        )
        assert r.status_code == 400


# ── 已有表链路（C4）：报告暴露行号列，前端据此预置 dropped_columns ──


class TestExistingTableReport:
    def _table(self, client, auth_headers) -> tuple[int, int]:
        ws = client.post("/api/v1/workspaces", json={"name": "row-index-existing"}, headers=auth_headers).json()
        table = client.post(
            f"/api/v1/workspaces/{ws['id']}/tables",
            json={"name": "已有表", "description": ""},
            headers=auth_headers,
        ).json()
        order = 1
        for name in ("姓名", "分数"):
            resp = client.post(
                f"/api/v1/workspaces/{ws['id']}/tables/{table['id']}/fields",
                json={"name": name, "field_type": "text", "order": order},
                headers=auth_headers,
            )
            assert resp.status_code in (200, 201), resp.text
            order += 1
        return int(ws["id"]), int(table["id"])

    def test_report_lists_row_index_column(self, client, auth_headers):
        ws_id, table_id = self._table(client, auth_headers)
        base = f"/api/v1/workspaces/{ws_id}/tables/{table_id}"
        task = client.post(
            f"{base}/import/analyze",
            files={"file": ("data.csv", _CSV.encode(), "text/csv")},
            data={"unknown_cols_strategy": "add_text_field"},
            headers=auth_headers,
        ).json()
        detail = client.get(f"{base}/import/async/{task['task_id']}", headers=auth_headers).json()
        assert detail["status"] == "pending_confirm", detail
        cols = detail["validation_report"]["row_index_columns"]
        assert [c["name"] for c in cols] == ["序号"]
        assert cols[0]["default_skip"] is True

    def test_dropped_columns_keeps_table_clean(self, client, auth_headers, db):
        """前端把行号列预置进 dropped_columns 后，确认导入不会新建「序号」字段."""
        ws_id, table_id = self._table(client, auth_headers)
        base = f"/api/v1/workspaces/{ws_id}/tables/{table_id}"
        task = client.post(
            f"{base}/import/analyze",
            files={"file": ("data.csv", _CSV.encode(), "text/csv")},
            data={"unknown_cols_strategy": "add_text_field"},
            headers=auth_headers,
        ).json()
        task_id = task["task_id"]
        assert client.get(f"{base}/import/async/{task_id}", headers=auth_headers).json()["status"] == "pending_confirm"

        resp = client.post(
            f"{base}/import/{task_id}/confirm",
            params={
                "unknown_cols_strategy": "add_text_field",
                "dropped_columns": json.dumps(["序号"]),
            },
            headers=auth_headers,
        )
        assert resp.status_code == 200, resp.text

        detail = client.get(f"{base}/import/async/{task_id}", headers=auth_headers).json()
        assert detail["status"] == "done", detail.get("error_message")
        dt = db.query(DataTable).filter(DataTable.id == table_id).one()
        names = [f.name for f in dt.active_fields()]
        assert "序号" not in names
