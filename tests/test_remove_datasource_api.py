"""数据同步下线后的接口面（ADR 0264 C1 / C3 / C7）.

锁定口径：
- ``/api/v1/workspaces/{wid}/datasource/*`` 全部 404（不保留 410 / 空壳路由）；
- ``/api/plugins`` 不再出现 datasource 插件；
- 工作区详情 / 列表的功能矩阵少一个 ``datasource`` 键；
- 工作区导入响应不再带 ``imported_sync_jobs``；
- ``/analytics/datasources``（ADR 0158 工作区链接清单）不受影响，仍 200。
"""

from __future__ import annotations

import pytest

WS = "/api/v1/workspaces"
DATASOURCE = "/api/v1/workspaces/{wid}/datasource"
ANALYTICS = "/api/v1/workspaces/{wid}/analytics"

#: 已删除的 14 个端点（方法, 相对路径）
REMOVED_ENDPOINTS = [
    ("GET", "/providers"),
    ("GET", "/sync-jobs"),
    ("POST", "/sync-jobs"),
    ("GET", "/sync-jobs/1"),
    ("PUT", "/sync-jobs/1"),
    ("DELETE", "/sync-jobs/1"),
    ("POST", "/sync-jobs/1/run"),
    ("POST", "/sync-jobs/1/preview"),
    ("GET", "/sync-jobs/1/runs"),
    ("GET", "/sessions"),
    ("POST", "/sessions"),
    ("PUT", "/sessions/1"),
    ("DELETE", "/sessions/1"),
    ("GET", "/domain-templates"),
]


@pytest.fixture
def workspace(client, auth_headers):
    """建一个含数据表模块的工作区，返回 id."""
    r = client.post(
        f"{WS}",
        json={"name": "同步下线验证", "modules": ["tables"]},
        headers=auth_headers,
    )
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


class TestDatasourceEndpointsGone:
    @pytest.mark.parametrize(("method", "path"), REMOVED_ENDPOINTS)
    def test_endpoint_404(self, client, auth_headers, workspace, method: str, path: str):
        r = client.request(
            method,
            f"{DATASOURCE.format(wid=workspace)}{path}",
            headers=auth_headers,
            json={} if method in {"POST", "PUT"} else None,
        )
        assert r.status_code == 404, f"{method} {path} → {r.status_code}"

    def test_plugin_not_listed(self, client, auth_headers):
        r = client.get("/api/plugins", headers=auth_headers)
        assert r.status_code == 200, r.text
        names = {item.get("name") for item in r.json().get("plugins", r.json()) or []}
        assert "datasource" not in names


class TestFeatureMatrix:
    def test_resolve_features_has_no_datasource(self):
        """后端功能矩阵唯一入口不再产出 ``datasource`` 键（C3）."""
        from cndb.plugins.workspaces.modules import resolve_features

        features = resolve_features(["tables"])
        assert "datasource" not in features
        assert features == {"tables": True, "documents": False, "analytics": True, "quality": True}

    def test_workspace_detail_still_returns_modules(self, client, auth_headers, workspace):
        """工作区详情按 ``modules`` 回传（派生功能由前端 workspaceModulesFeatures 算）."""
        r = client.get(f"{WS}/{workspace}", headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.json()["modules"] == ["tables"]

    def test_analytics_datasources_unchanged(self, client, auth_headers, workspace):
        """ADR 0158 的工作区链接数据源清单与数据同步无关，不受影响."""
        r = client.get(f"{ANALYTICS.format(wid=workspace)}/datasources", headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert "tables" in body and "links" in body


class TestImportResponseShape:
    def test_import_response_has_no_sync_jobs_field(self):
        """``WorkspaceImportResponse`` 已无 ``imported_sync_jobs`` 字段（C7）."""
        from cndb.plugins.workspaces.schemas import WorkspaceImportResponse

        assert "imported_sync_jobs" not in WorkspaceImportResponse.model_fields

    def test_backup_version_unchanged(self):
        """备份版本号不升（ADR 0264 D8 / I5）."""
        from cndb.plugins.workspaces.services.workspace_backup import BACKUP_VERSION, CHUNKED_BACKUP_VERSION

        assert BACKUP_VERSION == "15"
        assert CHUNKED_BACKUP_VERSION == "17"
