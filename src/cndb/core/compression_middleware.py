"""协商式压缩 ASGI 中间件（ADR 0220 P0）.

替代 FastAPI 的 :class:`GZipMiddleware`：保留 gzip 回退，新增 brotli。

**为什么不用 Starlette 的 GZipMiddleware**：它只认 gzip，且不支持「按 q 值在
br / gzip 之间选」。我们不想 fork 它（升级会带来 merge 成本），也不想只为
多一个编码就在外面套两层中间件（`Vary` 头会重复）。因此写一个结构对齐
Starlette 实现、只扩展编码选择的版本。

**兼容性承诺（ADR 0220 I1）**：客户端只声明 gzip 时，响应与替换前**逐字节等价** ——
这一点由 ``tests/test_compression.py`` 的接口测试钉住。
"""

from __future__ import annotations

import gzip
import logging

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from cndb.core.compression import compress_brotli, pick_encoding, should_compress

logger = logging.getLogger(__name__)


class NegotiatedCompressionMiddleware:
    """按 ``Accept-Encoding`` 在 brotli / gzip / 不压缩之间选择."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        minimum_size: int = 1024,
        excluded_paths: tuple[str, ...] = ("/assets/",),
        allow_brotli: bool = True,
    ) -> None:
        self.app = app
        self.minimum_size = minimum_size
        #: 静态资源由 :class:`BrotliStaticMiddleware` 处理（已预压缩），
        #: 这里跳过它们，避免「预压缩产物又被 gzip 一层」。
        self.excluded_paths = excluded_paths
        self.allow_brotli = allow_brotli

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        accept_encoding = headers.get("Accept-Encoding", "")
        encoding = pick_encoding(accept_encoding, allow_brotli=self.allow_brotli)
        if encoding is None:
            # 不压缩：仍要加 Vary，让缓存按编码区分（否则会把未压缩副本发给支持压缩的客户端）
            await self._send_uncompressed(scope, receive, send)
            return

        responder = _Responder(self.app, scope, receive, send, encoding=encoding, minimum_size=self.minimum_size)
        await responder.run()

    async def _send_uncompressed(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.add_vary_header("Accept-Encoding")
            await send(message)

        await self.app(scope, receive, send_wrapper)


class _Responder:
    """把下游响应体缓冲后压缩（只在「值得压缩」时缓冲）."""

    def __init__(
        self,
        app: ASGIApp,
        scope: Scope,
        receive: Receive,
        send: Send,
        *,
        encoding: str,
        minimum_size: int,
    ) -> None:
        self.app = app
        self.scope = scope
        self.receive = receive
        self.send = send
        self.encoding = encoding
        self.minimum_size = minimum_size
        self.start_message: Message | None = None
        self.body = bytearray()
        self.passthrough = False

    async def run(self) -> None:
        await self.app(self.scope, self.receive, self._send_with_buffer)

    async def _send_with_buffer(self, message: Message) -> None:
        if message["type"] == "http.response.start":
            self.start_message = message
            # 已经带 Content-Encoding 的响应（如预压缩静态文件）不再处理
            existing = Headers(raw=message.get("headers", [])).get("content-encoding")
            if existing:
                self.passthrough = True
            return
        if message["type"] != "http.response.body":
            await self.send(message)
            return
        if self.passthrough:
            if self.start_message is not None:
                await self.send(self.start_message)
                self.start_message = None
            await self.send(message)
            return

        self.body.extend(message.get("body", b""))
        if not message.get("more_body", False):
            await self._flush()

    async def _flush(self) -> None:
        start = self.start_message
        self.start_message = None
        if start is None:  # pragma: no cover - 异常顺序保护
            return

        headers = Headers(raw=start.get("headers", []))
        content_type = headers.get("content-type")
        headers_obj = MutableHeaders(raw=start.setdefault("headers", []))
        headers_obj.add_vary_header("Accept-Encoding")

        body = bytes(self.body)
        if not should_compress(
            len(body),
            content_type,
            minimum_size=self.minimum_size,
            path=self.scope.get("path", ""),
        ):
            start["headers"] = headers_obj.raw
            await self.send(start)
            await self.send({"type": "http.response.body", "body": body, "more_body": False})
            return

        encoded: bytes | None = None
        if self.encoding == "br":
            encoded = compress_brotli(body)
        if encoded is None:
            # brotli 不可用 / 失败 / 客户端只要 gzip → 回退 gzip
            try:
                encoded = gzip.compress(body, compresslevel=6)
                applied = "gzip"
            except Exception:  # pragma: no cover - gzip 几乎不会失败
                logger.debug("gzip 压缩失败，发送原始响应", exc_info=True)
                start["headers"] = headers_obj.raw
                await self.send(start)
                await self.send({"type": "http.response.body", "body": body, "more_body": False})
                return
        else:
            applied = "br"

        # 压缩后反而变大的极端情况（极小的可压缩内容）→ 发原样更划算
        if len(encoded) >= len(body):
            start["headers"] = headers_obj.raw
            await self.send(start)
            await self.send({"type": "http.response.body", "body": body, "more_body": False})
            return

        headers_obj["Content-Encoding"] = applied
        # Content-Length 必须清掉：压缩后长度变了，留着会让客户端截断
        if "content-length" in headers_obj:
            del headers_obj["content-length"]
        start["headers"] = headers_obj.raw
        await self.send(start)
        await self.send({"type": "http.response.body", "body": encoded, "more_body": False})


__all__ = ["NegotiatedCompressionMiddleware"]
