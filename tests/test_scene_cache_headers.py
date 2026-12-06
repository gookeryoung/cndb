"""白板子应用的 HTTP 缓存策略（ADR 0224）.

**背景**：`/scene/` 此前**完全没有 Cache-Control**（`_spa_fallback` 只处理
`/assets/` 与 `.html`），而它没有独立 `StaticFiles` 挂载，走的是 404 分支的
`FileResponse`。结果是**每次编辑白板都要重新下载入口 JS（br 354 KiB）并重新解析
1371 KiB** —— 这正是「每次进白板都要等」的直接原因。

本文件钉住三件事（都是安全属性）：

1. **入口永不长缓存**：`index.html` 若被长缓存，发版后用户仍跑旧引擎；
2. **带 hash 的产物必须长缓存**：否则白白放弃 120 个文件的缓存收益；
3. **主站 `/assets/` 行为不变**（回归）。
"""

from __future__ import annotations

from pathlib import Path

import pytest

from cndb.app import scene_cache_control


class TestSceneCacheControl:
    """`scene_cache_control` 的判定矩阵（纯函数，无需真实静态文件）."""

    def test_html_is_never_long_cached(self) -> None:
        """I2：入口 HTML 必须每次协商，否则发版后跑旧引擎。"""
        assert scene_cache_control("/scene/index.html") == "no-cache, must-revalidate"

    def test_legacy_entry_js_not_long_cached(self) -> None:
        """无 hash 的 `index.js`（ADR 0224 之前的形态）不能长缓存。"""
        assert scene_cache_control("/scene/index.js") == "no-cache, must-revalidate"

    def test_unhashed_css_not_long_cached(self) -> None:
        assert scene_cache_control("/scene/assets/index.css") == "no-cache, must-revalidate"

    @pytest.mark.parametrize(
        "path",
        [
            "/scene/assets/index-B5gx3LJK.js",
            "/scene/chunk-ar-SA-G6X2FPQ2-B-Uzmlm9.js",
            "/scene/chunk-subset-shared.chunk-DvQurJYh.js",
            "/scene/assets/index-Cg1OVnDy.css",
            "/scene/assets/font-AbCdEf12.woff2",
        ],
    )
    def test_hashed_assets_are_immutable(self, path: str) -> None:
        """带内容 hash → 内容永不变，一年缓存。"""
        assert scene_cache_control(path) == "public, max-age=31536000, immutable"

    def test_non_scene_path_returns_none(self) -> None:
        """其它路径不受影响（由既有分支处理）。"""
        assert scene_cache_control("/assets/x.js") is None
        assert scene_cache_control("/api/health") is None
        assert scene_cache_control("/") is None

    def test_scene_prefix_boundary(self) -> None:
        """`/scenefoo/` 不是白板路径（前缀必须以 `/scene/` 结尾）。"""
        assert scene_cache_control("/scenefoo/x-hash1234.js") is None

    def test_unknown_scene_file_degrades_to_no_cache(self) -> None:
        """既非入口也非 hash 命名 → 保守 no-cache（宁可不缓存，也不要发版不刷新）。"""
        assert scene_cache_control("/scene/manifest.json") == "no-cache"

    def test_short_suffix_is_not_treated_as_hash(self) -> None:
        """`-abc.js` 只有 3 位，不算 hash（防止把 index-like 名字误判成不可变）。"""
        assert scene_cache_control("/scene/assets/x-abc.js") == "no-cache"


class TestLiveHeaders:
    """真实请求上的响应头（需要前端已构建；CI 有产物时执行）。"""

    @staticmethod
    def _entry_paths() -> tuple[str, str, str] | None:
        root = Path(__file__).resolve().parents[1] / "src" / "cndb" / "static" / "scene"
        html_path = root / "index.html"
        if not html_path.is_file():
            return None
        import re

        html = html_path.read_text(encoding="utf-8")
        js = re.search(r'src="\.?/?([^"]+\.js)"', html)
        if not js:
            return None
        return str(root), js.group(1), html_path.read_text(encoding="utf-8")

    def test_entry_html_no_cache(self) -> None:
        from fastapi.testclient import TestClient

        from cndb.app import app

        client = TestClient(app)
        response = client.get("/scene/index.html")
        if response.status_code != 200:  # 无构建产物（纯后端测试环境）
            pytest.skip("无 /scene/ 构建产物")
        assert response.headers["cache-control"] == "no-cache, must-revalidate"

    def test_hashed_entry_js_immutable(self) -> None:
        """ADR 0224 D3：入口 JS 带 hash 后必须 immutable。

        这条同时守住「改 `entryFileNames` 但忘了同步缓存策略」的回归 ——
        那样入口会退回 no-cache，354 KiB br 每次都重下。
        """
        parsed = self._entry_paths()
        if parsed is None:
            pytest.skip("无 /scene/ 构建产物")
        _root, js, _html = parsed
        from fastapi.testclient import TestClient

        from cndb.app import app

        client = TestClient(app)
        response = client.get(f"/scene/{js}")
        if response.status_code != 200:
            pytest.skip("入口 JS 不可达")
        assert response.headers["cache-control"] == "public, max-age=31536000, immutable", (
            f"入口 {js} 未被长缓存 —— 检查 scene_cache_control 的 hash 判定"
        )


class TestMainSiteUnaffected:
    """回归：主站 `/assets/` 的缓存行为不变。"""

    def test_main_assets_rule_still_applies(self) -> None:
        """`scene_cache_control` 只认 `/scene/` 前缀，主站资产走既有分支。"""
        assert scene_cache_control("/assets/index-abc12345.js") is None


class TestSceneCompression:
    """`/scene/` 的压缩协商（2026-12-06 实测发现的问题）.

    `/scene/` 走 SPA fallback 的 `FileResponse`，而那是 `BaseHTTPMiddleware`
    直接 `return`，**不经过** `call_next` —— 于是绕过了协商式压缩中间件。
    实测表现：br 客户端能命中预压缩产物（362 KiB），但 **gzip 客户端拿到
    1371 KiB 裸文件**。这里钉住三条路径。
    """

    @staticmethod
    def _entry_js() -> str | None:
        root = Path(__file__).resolve().parents[1] / "src" / "cndb" / "static" / "scene"
        html = root / "index.html"
        if not html.is_file():
            return None
        import re

        m = re.search(r'src="\.?/?([^"]+\.js)"', html.read_text(encoding="utf-8"))
        return m.group(1) if m else None

    def test_br_client_gets_precompressed(self) -> None:
        js = self._entry_js()
        if js is None:
            pytest.skip("无 /scene/ 构建产物")
        from fastapi.testclient import TestClient

        from cndb.app import app

        response = TestClient(app).get(f"/scene/{js}", headers={"Accept-Encoding": "br"})
        if response.status_code != 200:
            pytest.skip("入口不可达")
        assert response.headers["content-encoding"] == "br"
        # Content-Length 必须是 `.br` 文件的大小（证明发的不是原文件）
        br_path = Path(__file__).resolve().parents[1] / "src" / "cndb" / "static" / "scene" / (js + ".br")
        if br_path.is_file():
            assert int(response.headers["content-length"]) == br_path.stat().st_size

    def test_gzip_client_gets_gzip_not_raw(self) -> None:
        """**这是实测发现的 bug**：gzip 客户端此前拿到 1371 KiB 裸文件。"""
        js = self._entry_js()
        if js is None:
            pytest.skip("无 /scene/ 构建产物")
        from fastapi.testclient import TestClient

        from cndb.app import app

        response = TestClient(app).get(f"/scene/{js}", headers={"Accept-Encoding": "gzip"})
        if response.status_code != 200:
            pytest.skip("入口不可达")
        assert response.headers.get("content-encoding") == "gzip", (
            "gzip 客户端未拿到压缩响应 —— /scene/ 又绕过了压缩回退"
        )
        raw_len = (Path(__file__).resolve().parents[1] / "src" / "cndb" / "static" / "scene" / js).stat().st_size
        assert int(response.headers["content-length"]) < raw_len

    def test_identity_gets_no_encoding(self) -> None:
        """客户端明确不要压缩时按语义发原文件（不能强行压）。"""
        js = self._entry_js()
        if js is None:
            pytest.skip("无 /scene/ 构建产物")
        from fastapi.testclient import TestClient

        from cndb.app import app

        response = TestClient(app).get(f"/scene/{js}", headers={"Accept-Encoding": "identity"})
        if response.status_code != 200:
            pytest.skip("入口不可达")
        assert response.headers.get("content-encoding") is None
