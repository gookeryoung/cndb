"""白板沙箱子应用的静态产物 CORS 头（ADR 0203 D7 缺陷修复）.

为什么必须专门守：宿主 iframe 用 `sandbox="allow-scripts"`（**刻意不给**
`allow-same-origin`，否则子应用可触达宿主同源 DOM / cookie，沙箱失效），
浏览器因此把子应用放进**不透明 origin**，其 `Origin` 头是字符串 `"null"`。
代价是里面的 `<script>` / `<link rel=stylesheet>` 按 CORS 规则加载，
响应缺 `Access-Control-Allow-Origin` 就被直接拦掉——白板永远打不开。

这条链路只有真实浏览器才会踩到，所以这里断言的是「响应头口径」：
- `/scene/**` 必须带 `Access-Control-Allow-Origin: null`；
- 其它路径**不得**被顺手加上（否则等于把 CORS 开成全局，H36 口径被破坏）。
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from cndb.app import SCENE_APP_ACAO, app, is_scene_app_path

# ── 纯函数 ─────────────────────────────────────────────────


class TestIsSceneAppPath:
    """`/scene/` 前缀判定."""

    def test_scene_prefix(self) -> None:
        assert is_scene_app_path("/scene/index.html") is True
        assert is_scene_app_path("/scene/assets/index.css") is True
        assert is_scene_app_path("/scene/") is True

    def test_other_paths(self) -> None:
        # 主站产物、API、以及「只差一个字符」的路径都不算
        assert is_scene_app_path("/assets/index.js") is False
        assert is_scene_app_path("/api/health") is False
        assert is_scene_app_path("/scene") is False
        assert is_scene_app_path("/scene-app/index.js") is False
        assert is_scene_app_path("/w/1/documents/scene/index.html") is False

    def test_null_origin_constant(self) -> None:
        """必须字面量 `null`（不透明 origin），不能是 `*`."""
        assert SCENE_APP_ACAO == "null"


# ── 中间件行为（真实 app）─────────────────────────────────


class TestSceneAppCorsRegistration:
    """注册本身不得被「前端是否已构建」门禁（2026-11-30 CI 专属红的根因）."""

    def test_middleware_registered_without_frontend_build(self) -> None:
        """`_scene_app_cors` 必须无条件注册，不能藏在 `if _SPA_READY:` 里.

        踩坑现场：这段原先写在 `app.py` 的 `if _SPA_READY:` 块内（跟着 SPA fallback 一起）。
        本机 `src/cndb/static/` 已 build 所以永远绿；CI 的纯后端测试环境没有前端产物，
        整块不执行 → `/scene/**` 一个 CORS 头都不带，只有 `make test` 在 CI 上红。
        这里断言的是**注册动作**，不依赖静态文件是否存在，所以两种环境都能拦住回退。
        """
        import cndb.app as app_module

        dispatches = [m.kwargs.get("dispatch") for m in app.user_middleware]
        assert app_module._scene_app_cors in dispatches


class TestSceneAppCorsHeader:
    """真实 app 上验证头只落在 `/scene/` 前缀."""

    @staticmethod
    def _client() -> TestClient:
        return TestClient(app)

    def test_scene_asset_gets_header(self) -> None:
        client = self._client()
        r = client.get("/scene/index.html", headers={"origin": "null"})
        assert r.headers.get("access-control-allow-origin") == "null"
        assert r.headers.get("vary") == "Origin"

    def test_scene_missing_file_still_headers(self) -> None:
        """不存在的子应用资源也要带头：否则 404 被浏览器报成 CORS 错误，误导排查."""
        client = self._client()
        r = client.get("/scene/does-not-exist.js", headers={"origin": "null"})
        assert r.headers.get("access-control-allow-origin") == "null"

    def test_api_has_no_scene_header(self) -> None:
        """/api 走自己的 CORS 配置，不能被本中间件改成 `null`."""
        client = self._client()
        r = client.get("/api/health", headers={"origin": "http://localhost:5173"})
        header = r.headers.get("access-control-allow-origin")
        assert header != "null"

    def test_main_assets_have_no_scene_header(self) -> None:
        client = self._client()
        r = client.get("/assets/nonexistent.js", headers={"origin": "null"})
        assert r.headers.get("access-control-allow-origin") is None
