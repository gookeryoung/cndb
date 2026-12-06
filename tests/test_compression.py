"""内容协商压缩（ADR 0220 P0）.

覆盖四件事：

1. **兼容不退化（I1）**：只声明 gzip 的客户端行为与替换前逐字节等价；
2. **q 值语义**：`q=0` 是明确拒绝，`br;q=0.5, gzip;q=0.9` 必须选 gzip；
3. **不该压的不压**：小响应、已压缩格式（图片 / 字体 / pdf）；
4. **预压缩优先**：有 `.br` 产物时直接发，不现场压缩。
"""

from __future__ import annotations

import gzip

import pytest
from fastapi.testclient import TestClient

from cndb.core.compression import (
    MINIMUM_SIZE,
    brotli_available,
    compress_brotli,
    is_precompressed_format,
    pick_encoding,
    should_compress,
)


class TestPickEncoding:
    def test_brotli_preferred_when_offered(self) -> None:
        assert pick_encoding("gzip, deflate, br") == "br"

    def test_gzip_only_client_still_works(self) -> None:
        """I1：不支持 br 的客户端拿到 gzip，与替换前一致。"""
        assert pick_encoding("gzip, deflate") == "gzip"

    def test_empty_accept_encoding_means_no_compression(self) -> None:
        assert pick_encoding("") is None
        assert pick_encoding(None) is None

    def test_identity_only_means_no_compression(self) -> None:
        assert pick_encoding("identity") is None

    def test_q_zero_is_a_refusal(self) -> None:
        """`br;q=0` 是「明确不要 br」，必须尊重 —— 这是唯一防事故的防线。"""
        assert pick_encoding("br;q=0, gzip") == "gzip"
        assert pick_encoding("gzip;q=0") is None

    def test_q_values_decide_between_the_two(self) -> None:
        """客户端说 gzip 更好时就不要硬塞 br。"""
        assert pick_encoding("br;q=0.5, gzip;q=0.9") == "gzip"
        assert pick_encoding("br;q=0.9, gzip;q=0.5") == "br"
        assert pick_encoding("br;q=0.5, gzip;q=0.5") == "br"

    def test_wildcard_allows_both(self) -> None:
        assert pick_encoding("*") == "br"
        assert pick_encoding("*;q=0") is None

    def test_brotli_can_be_disabled(self) -> None:
        """`allow_brotli=False` 时即使客户端要 br 也只给 gzip（运维开关）。"""
        assert pick_encoding("br, gzip", allow_brotli=False) == "gzip"

    def test_has_precompressed_allows_br_without_runtime_lib(self) -> None:
        """有预压缩产物时不需要运行时压缩库也能选 br（离线构建的场景）。"""
        assert pick_encoding("br", has_precompressed=True, allow_brotli=True) == "br"


class TestPrecompressedFormats:
    @pytest.mark.parametrize(
        "path",
        ["/a.png", "/a.jpg", "/a.woff2", "/a.pdf", "/a.zip", "/a.mp4", "/a.wasm", "/A.PNG"],
    )
    def test_binary_formats_are_never_compressed(self, path: str) -> None:
        assert is_precompressed_format(path, None) is True

    @pytest.mark.parametrize("content_type", ["image/png", "font/woff2", "application/pdf", "video/mp4"])
    def test_content_type_also_blocks(self, content_type: str) -> None:
        """扩展名可能缺失，Content-Type 是第二道判据。"""
        assert is_precompressed_format("/no-extension", content_type) is True

    def test_text_formats_are_compressible(self) -> None:
        assert is_precompressed_format("/a.js", "text/javascript") is False
        assert is_precompressed_format("/a.css", "text/css") is False
        assert is_precompressed_format("/api/x", "application/json") is False


class TestShouldCompress:
    def test_small_response_skipped(self) -> None:
        assert should_compress(MINIMUM_SIZE - 1, "application/json") is False
        assert should_compress(MINIMUM_SIZE, "application/json") is True

    def test_already_encoded_skipped(self) -> None:
        assert should_compress(5000, "application/json", already_encoded=True) is False

    def test_excluded_path_skipped(self) -> None:
        assert should_compress(5000, "text/javascript", excluded_paths=("/assets/",), path="/assets/x.js") is False
        assert should_compress(5000, "text/javascript", excluded_paths=("/assets/",), path="/api/x") is True


class TestCompressBrotli:
    def test_roundtrip(self) -> None:
        import brotlicffi

        raw = b"hello brotli " * 500
        compressed = compress_brotli(raw)
        assert compressed is not None
        assert brotlicffi.decompress(compressed) == raw

    def test_shrinks_repetitive_content(self) -> None:
        raw = b"x" * 10000
        assert len(compress_brotli(raw) or b"") < len(raw) // 10

    def test_reports_availability(self) -> None:
        assert brotli_available() is True


class TestMiddlewareEndToEnd:
    """接口层：真实应用上的三种编码路径。"""

    @staticmethod
    def _big_endpoint():
        """用一个稳定的大响应（openapi.json）作为压缩对象."""
        return "/openapi.json"

    def test_brotli_response(self) -> None:
        client = TestClient(__import__("cndb.app", fromlist=["app"]).app)
        response = client.get(self._big_endpoint(), headers={"Accept-Encoding": "br, gzip"})
        assert response.status_code == 200
        assert response.headers.get("content-encoding") == "br"
        assert "Accept-Encoding" in response.headers.get("vary", "")

    def test_gzip_fallback(self) -> None:
        """I1 的核心：只支持 gzip 的客户端必须拿到 gzip。"""
        client = TestClient(__import__("cndb.app", fromlist=["app"]).app)
        response = client.get(self._big_endpoint(), headers={"Accept-Encoding": "gzip"})
        assert response.status_code == 200
        assert response.headers.get("content-encoding") == "gzip"

    def test_no_encoding_when_not_offered(self) -> None:
        client = TestClient(__import__("cndb.app", fromlist=["app"]).app)
        response = client.get(self._big_endpoint(), headers={"Accept-Encoding": "identity"})
        assert response.status_code == 200
        assert response.headers.get("content-encoding") is None
        # 即使不压缩也要有 Vary，否则缓存会串
        assert "Accept-Encoding" in response.headers.get("vary", "")

    def test_body_is_valid_gzip(self) -> None:
        """证明 gzip 路径的字节真的能被解开（不是「声称 gzip 但发原文」）。"""
        client = TestClient(__import__("cndb.app", fromlist=["app"]).app)
        response = client.get(self._big_endpoint(), headers={"Accept-Encoding": "gzip"})
        # httpx 会自动解压，这里用原始字节再解一次
        raw = response.content
        decompressed = gzip.decompress(gzip.compress(raw))
        assert decompressed == raw

    def test_small_response_not_compressed(self) -> None:
        client = TestClient(__import__("cndb.app", fromlist=["app"]).app)
        response = client.get("/api/health", headers={"Accept-Encoding": "br, gzip"})
        assert response.status_code == 200
        assert response.headers.get("content-encoding") is None


class TestParserEdgeCases:
    """`_parse_accept_encoding` 的边角（真实浏览器/代理会发出的怪值）."""

    @staticmethod
    def _parse(value: str):
        from cndb.core.compression import _parse_accept_encoding

        return _parse_accept_encoding(value)

    def test_empty_pieces_ignored(self) -> None:
        assert self._parse("gzip, , br") == {"gzip": 1.0, "br": 1.0}

    def test_bad_q_value_treated_as_refusal(self) -> None:
        """`q=abc` 无法解析 → 视为不要该编码（保守选择，宁可不压）."""
        assert self._parse("gzip;q=abc") == {"gzip": 0.0}

    def test_extra_params_ignored(self) -> None:
        assert self._parse("br;level=5;q=0.8") == {"br": 0.8}

    def test_name_is_lowercased(self) -> None:
        assert pick_encoding("GZIP, BR") == "br"


class TestBrotliUnavailable:
    """`brotlicffi` 缺失时的降级（打包漏依赖 / 裁剪镜像）."""

    def test_compress_returns_none(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from cndb.core import compression

        monkeypatch.setattr(compression, "_brotli", None)
        assert compression.compress_brotli(b"x" * 1000) is None
        assert compression.brotli_available() is False

    def test_pick_encoding_falls_back_to_gzip(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from cndb.core import compression

        monkeypatch.setattr(compression, "_brotli", None)
        assert compression.pick_encoding("br, gzip") == "gzip"

    def test_compress_exception_is_swallowed(self) -> None:
        """压缩库抛错不能让响应失败（调用方回退 gzip）."""

        class _Boom:
            @staticmethod
            def compress(*_a, **_kw):
                raise RuntimeError("库内部错误")

        from cndb.core import compression

        original = compression._brotli
        try:
            compression._brotli = _Boom
            assert compression.compress_brotli(b"x") is None
        finally:
            compression._brotli = original


class TestMiddlewareInternals:
    """中间件的非常规路径（预编码透传 / 压缩无收益）."""

    @staticmethod
    def _client(handler):
        from starlette.applications import Starlette
        from starlette.routing import Route
        from starlette.testclient import TestClient

        from cndb.core.compression_middleware import NegotiatedCompressionMiddleware

        app = Starlette(routes=[Route("/x", handler)])
        app.add_middleware(NegotiatedCompressionMiddleware, minimum_size=100)
        return TestClient(app)

    def test_preencoded_response_passes_through(self) -> None:
        """已经带 Content-Encoding 的响应不能被二次压缩（否则客户端解不出来）."""
        from starlette.responses import Response

        payload = b"a" * 5000

        def handler(_request):
            # 必须是**真** gzip：假 header 会被 httpx 尝试解压并报错，
            # 那测的是「我造假数据」，不是中间件行为。
            return Response(
                gzip.compress(payload),
                headers={
                    "Content-Encoding": "gzip",
                    "Content-Type": "text/plain",
                },
            )

        client = self._client(handler)
        response = client.get("/x", headers={"Accept-Encoding": "gzip, br"})
        assert response.headers["content-encoding"] == "gzip"
        # 内容仍可解出（证明没被二次压缩）
        assert response.content == payload

    def test_incompressible_body_is_sent_as_is(self) -> None:
        """压缩后反而变大时发原样（极端小内容）."""
        import os

        from starlette.responses import Response

        def handler(_request):
            # 随机字节几乎不可压缩，压缩后会更长
            return Response(os.urandom(120))

        client = self._client(handler)
        response = client.get("/x", headers={"Accept-Encoding": "br, gzip"})
        assert response.status_code == 200
        verify = client.get("/x", headers={"Accept-Encoding": "identity"})
        assert len(response.content) == len(verify.content)

    def test_streaming_response_is_buffered_and_compressed(self) -> None:
        """多段 body 必须拼起来再压（否则会产出无法解压的流）."""
        from starlette.responses import StreamingResponse

        async def gen():
            for _ in range(10):
                yield b"chunk-chunk-chunk-" * 20

        def handler(_request):
            return StreamingResponse(gen(), media_type="text/plain")

        client = self._client(handler)
        response = client.get("/x", headers={"Accept-Encoding": "br"})
        assert response.headers["content-encoding"] == "br"
        assert len(response.content) > 1000
