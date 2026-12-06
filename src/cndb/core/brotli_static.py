"""静态资源 Brotli 预压缩产物服务（ADR 0220 P1）.

**行为**：请求路径以 ``/assets/`` 开头、客户端 ``Accept-Encoding`` 接受 ``br``、
且同目录存在 ``<path>.br`` → 直接返回该文件并设 ``Content-Encoding: br``。

**回退**：任何一项不满足就原样交给下游（既有 ``StaticFiles``，其行为与今天一致）。
这是 ADR 0220 I1 的落点 —— **不支持 br 的客户端永远拿不到 ``.br``**，
且回退路径就是今天线上跑的那条路径，不存在「新写一条少人走的代码」。

**不现场压缩**：``.br`` 缺失时**不**临时压缩（I2）—— 预压缩的意义就是让
请求期零 CPU；缺产物说明构建步骤没跑，应该让门禁报红而不是在线上补。
"""

from __future__ import annotations

import logging
from pathlib import Path

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Receive, Scope, Send

from cndb.core.compression import pick_encoding

logger = logging.getLogger(__name__)

#: 预压缩文件的响应 Content-Type（与源文件一致；这里只覆盖最常见的文本类）
CONTENT_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".html": "text/html; charset=utf-8",
    ".xml": "application/xml",
    ".txt": "text/plain; charset=utf-8",
    ".map": "application/json",
}

#: 走本中间件的路径前缀
ASSET_PREFIX = "/assets/"
#: 白板子应用前缀（ADR 0224；同样需要 `.br` 变体，否则会按原文件传输）
SCENE_PREFIX = "/scene/"


class BrotliStaticMiddleware:
    """为静态前缀（``/assets/`` 与 ``/scene/``）提供 ``.br`` 变体（存在才用）.

    **`/scene/` 为什么要一起处理**（2026-12-06 实测）：白板子应用没有独立
    `StaticFiles` 挂载，走 SPA fallback 的 `FileResponse`，因而**绕过了压缩中间件**
    —— 实测 `/scene/assets/index-*.js` 的 `Content-Encoding` 是 `None`，
    意味着 354 KiB（br）的入口实际按 **1371 KiB 原文件**传输。这比缓存缺失
    （ADR 0224）影响更大，属同一处遗漏的两个面。
    """

    def __init__(
        self,
        app: ASGIApp,
        *,
        static_root: Path,
        prefixes: tuple[str, ...] = (ASSET_PREFIX, SCENE_PREFIX),
    ) -> None:
        self.app = app
        self.static_root = static_root
        self.prefixes = prefixes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") not in ("GET", "HEAD"):
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        prefix = next((p for p in self.prefixes if path.startswith(p)), None)
        if prefix is None:
            await self.app(scope, receive, send)
            return

        # Range 请求：分段读取需要处理偏移，预压缩产物不参与（透传原始文件）
        if Headers(scope=scope).get("range"):
            await self.app(scope, receive, send)
            return

        accept_encoding = Headers(scope=scope).get("Accept-Encoding", "")
        if pick_encoding(accept_encoding) != "br":
            await self.app(scope, receive, send)
            return

        source = self._resolve(path, prefix)
        if source is None:
            await self.app(scope, receive, send)
            return
        compressed = source.with_suffix(source.suffix + ".br")
        if not compressed.is_file():
            # 预压缩产物缺失：**不现场压**（ADR 0220 I2），交给既有回退路径
            await self.app(scope, receive, send)
            return

        await self._serve(scope, send, source_path=path, compressed_path=compressed)

    def _resolve(self, request_path: str, prefix: str) -> Path | None:
        """把 URL 路径映射到磁盘文件；越界 / 非目标类型返回 ``None``.

        映射规则（URL 去掉前缀后，与磁盘布局对齐）：

        - ``/assets/x.js``      → ``<static>/assets/x.js``
        - ``/scene/x.js``       → ``<static>/scene/x.js``（子应用根下的 chunk）
        - ``/scene/assets/x.js``→ ``<static>/scene/assets/x.js``
        """
        relative = request_path[len(prefix) :]
        if not relative or ".." in relative:
            return None
        # 前缀去掉首尾斜杠作为磁盘子目录名：`/assets/` → `assets`，`/scene/` → `scene`
        base = self.static_root / prefix.strip("/")
        candidate = (base / relative).resolve()
        try:
            candidate.relative_to(base.resolve())
        except ValueError:
            # 路径穿越（编码后的 ../）：不处理，交给下游拒绝
            return None
        if not candidate.is_file():
            return None
        return candidate

    async def _serve(self, scope: Scope, send: Send, *, source_path: str, compressed_path: Path) -> None:
        suffix = Path(source_path).suffix.lower()
        content_type = CONTENT_TYPES.get(suffix, "application/octet-stream")
        data = compressed_path.read_bytes()
        headers = MutableHeaders()
        headers["Content-Type"] = content_type
        headers["Content-Encoding"] = "br"
        headers["Content-Length"] = str(len(data))
        headers["Vary"] = "Accept-Encoding"
        # 静态资源带内容哈希 → 可长缓存（与既有 StaticFiles + nginx 口径一致）
        headers["Cache-Control"] = "public, max-age=31536000, immutable"
        await send(
            {
                "type": "http.response.start",
                "status": 200,
                "headers": headers.raw,
            }
        )
        if scope.get("method") == "HEAD":
            await send({"type": "http.response.body", "body": b"", "more_body": False})
            return
        await send({"type": "http.response.body", "body": data, "more_body": False})


__all__ = ["ASSET_PREFIX", "CONTENT_TYPES", "SCENE_PREFIX", "BrotliStaticMiddleware"]
