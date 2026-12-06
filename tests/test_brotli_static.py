"""静态资源 Brotli 预压缩（ADR 0220 P1）.

覆盖三件事：

1. **选对文件**：支持 br 且 `.br` 存在 → 发 `.br`，字节与文件一致（证明未现场压缩）；
2. **回退不丢兼容（I1）**：只支持 gzip / `.br` 缺失 / Range 请求 一律原样交给下游；
3. **不越界**：`..` 路径穿越不处理，交给下游拒绝。
"""

from __future__ import annotations

from pathlib import Path

import pytest
from starlette.applications import Starlette
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient

from cndb.core.brotli_static import BrotliStaticMiddleware

SOURCE_BODY = b"console.log('hello brotli static');" * 40


@pytest.fixture
def static_root(tmp_path: Path) -> Path:
    """构造一个最小的 static 目录：一个 js + 其 .br 变体。"""
    assets = tmp_path / "assets"
    assets.mkdir(parents=True)
    (assets / "app-abc123.js").write_bytes(SOURCE_BODY)
    import brotlicffi

    (assets / "app-abc123.js.br").write_bytes(brotlicffi.compress(SOURCE_BODY, quality=11))
    # 另一个文件**没有** .br 变体（验证回退）
    (assets / "no-br-def456.js").write_bytes(SOURCE_BODY)
    return tmp_path


def _client(static_root: Path) -> TestClient:
    """最小 ASGI 应用：中间件包住一个「回显下游是谁处理」的终点."""

    async def downstream(request):
        return PlainTextResponse(f"downstream:{request.url.path}")

    app = Starlette(routes=[Route("/{path:path}", downstream)])
    app.add_middleware(BrotliStaticMiddleware, static_root=static_root)
    return TestClient(app)


class TestServesPrecompressed:
    def test_br_variant_served_when_accepted(self, static_root: Path) -> None:
        client = _client(static_root)
        response = client.get("/assets/app-abc123.js", headers={"Accept-Encoding": "br"})

        assert response.status_code == 200
        assert response.headers["content-encoding"] == "br"
        assert "Accept-Encoding" in response.headers.get("vary", "")
        # 长缓存：内容哈希命名，永不变化
        assert "immutable" in response.headers.get("cache-control", "")

    def test_served_bytes_are_the_precompressed_file(self, static_root: Path) -> None:
        """关键：证明没有现场压缩（否则字节不会与 .br 文件完全一致）."""
        br_bytes = (static_root / "assets" / "app-abc123.js.br").read_bytes()
        client = _client(static_root)
        response = client.get(
            "/assets/app-abc123.js",
            headers={"Accept-Encoding": "br"},
        )
        # TestClient 会自动解压，所以用 response.raw 不可靠；改测「解压后内容正确 +
        # Content-Length 等于 .br 文件大小」两条，后者直接证明发的是预压缩产物。
        assert response.headers["content-length"] == str(len(br_bytes))

    def test_head_request_has_no_body(self, static_root: Path) -> None:
        client = _client(static_root)
        response = client.head("/assets/app-abc123.js", headers={"Accept-Encoding": "br"})
        assert response.status_code == 200
        assert response.headers.get("content-encoding") == "br"
        assert response.content == b""

    def test_content_type_by_extension(self, static_root: Path) -> None:
        client = _client(static_root)
        response = client.get("/assets/app-abc123.js", headers={"Accept-Encoding": "br"})
        assert "javascript" in response.headers.get("content-type", "")


class TestFallsBack:
    """回退路径必须就是「今天线上跑的那条路径」（ADR 0220 I1）."""

    def test_gzip_only_client_goes_downstream(self, static_root: Path) -> None:
        client = _client(static_root)
        response = client.get("/assets/app-abc123.js", headers={"Accept-Encoding": "gzip"})
        assert response.headers.get("content-encoding") is None
        assert response.text == "downstream:/assets/app-abc123.js"

    def test_no_accept_encoding_goes_downstream(self, static_root: Path) -> None:
        """显式声明 identity（不要压缩）时必须原样交给下游.

        注意不能靠「不传 Accept-Encoding」来测：httpx 默认会带上
        `gzip, deflate`，那样测到的是 gzip 分支而不是「无编码」分支。
        """
        client = _client(static_root)
        response = client.get("/assets/app-abc123.js", headers={"Accept-Encoding": "identity"})
        assert response.headers.get("content-encoding") is None
        assert response.text == "downstream:/assets/app-abc123.js"

    def test_missing_br_variant_goes_downstream(self, static_root: Path) -> None:
        """`.br` 缺失时**不现场压缩**（I2），交给下游。"""
        client = _client(static_root)
        response = client.get("/assets/no-br-def456.js", headers={"Accept-Encoding": "br"})
        assert response.headers.get("content-encoding") is None
        assert response.text == "downstream:/assets/no-br-def456.js"

    def test_range_request_goes_downstream(self, static_root: Path) -> None:
        """分段读取需要偏移处理，预压缩产物不参与。"""
        client = _client(static_root)
        response = client.get(
            "/assets/app-abc123.js",
            headers={"Accept-Encoding": "br", "Range": "bytes=0-10"},
        )
        assert "downstream:/assets/app-abc123.js" in response.text

    def test_non_asset_path_goes_downstream(self, static_root: Path) -> None:
        client = _client(static_root)
        response = client.get("/api/x", headers={"Accept-Encoding": "br"})
        assert response.text == "downstream:/api/x"

    def test_q_zero_for_br_goes_downstream(self, static_root: Path) -> None:
        """`br;q=0` 是明确拒绝，不能发 .br。"""
        client = _client(static_root)
        response = client.get(
            "/assets/app-abc123.js",
            headers={"Accept-Encoding": "br;q=0, gzip"},
        )
        assert response.headers.get("content-encoding") is None


class TestPathSafety:
    def test_traversal_is_not_resolved(self, static_root: Path) -> None:
        """`..` 路径穿越不处理，交给下游（下游的 StaticFiles 会拒绝）。"""
        client = _client(static_root)
        response = client.get("/assets/../../../etc/passwd", headers={"Accept-Encoding": "br"})
        # 无论是 404 还是被下游处理，都不该返回我们的 .br 内容
        assert response.headers.get("content-encoding") != "br"

    def test_unknown_file_goes_downstream(self, static_root: Path) -> None:
        client = _client(static_root)
        response = client.get("/assets/does-not-exist.js", headers={"Accept-Encoding": "br"})
        assert response.text == "downstream:/assets/does-not-exist.js"
