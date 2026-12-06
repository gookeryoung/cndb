"""内容协商压缩（ADR 0220 P0）.

取代 FastAPI 自带的 :class:`GZipMiddleware`，在保留 gzip 的同时支持 Brotli。

**为什么默认 q5 而不是 q11**（实测，`index-*.js` 618 KiB）：

===========  ==========  ==========
级别          体积        耗时
===========  ==========  ==========
gzip-6       205,629 B   13.82 ms
brotli-q5    192,309 B   9.03 ms
brotli-q11   173,508 B   617.77 ms
===========  ==========  ==========

q5 **同时**比 gzip-6 更小且更快，在线路能稳定赢；q11 慢 68 倍，在
``workers=1``（ADR 0218）下会把单进程打死。q11 只用于构建期离线预压缩
（``scripts/precompress_static.py``）。

**不压缩的格式**：已压缩格式（png / jpg / woff2 / pdf / zip …）再压几乎无收益，
但照样烧 CPU。按扩展名与 Content-Type 双判，任一命中即跳过。
"""

from __future__ import annotations

import logging
from collections.abc import Iterable

try:  # pragma: no cover - 依赖在 pyproject 里，缺失属环境损坏
    import brotlicffi as _brotli
except ImportError:  # pragma: no cover
    _brotli = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

#: 在线压缩的 Brotli 质量（见模块 docstring 的实测对比）
BROTLI_ONLINE_QUALITY = 5

#: 小于该字节数的响应不压缩（与既有 GZipMiddleware 口径一致）
MINIMUM_SIZE = 1024

#: 已压缩格式的扩展名：再压几乎无收益
PRECOMPRESSED_EXTENSIONS = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".avif",
        ".ico",
        ".bmp",
        ".woff",
        ".woff2",
        ".ttf",
        ".otf",
        ".eot",
        ".pdf",
        ".zip",
        ".gz",
        ".br",
        ".7z",
        ".rar",
        ".xz",
        ".zst",
        ".mp3",
        ".mp4",
        ".webm",
        ".ogg",
        ".wav",
        ".flac",
        ".xlsx",
        ".docx",
        ".pptx",
        ".wasm",
    }
)

#: 已压缩格式的 Content-Type 前缀 / 片段
PRECOMPRESSED_CONTENT_TYPES = (
    "image/",
    "video/",
    "audio/",
    "font/",
    "application/zip",
    "application/gzip",
    "application/pdf",
    "application/wasm",
    "application/vnd.openxmlformats-officedocument",
)


def brotli_available() -> bool:
    """运行环境是否具备 brotli 能力（``brotlicffi`` 未装时自动退化为纯 gzip）."""
    return _brotli is not None


def compress_brotli(data: bytes, quality: int = BROTLI_ONLINE_QUALITY) -> bytes | None:
    """brotli 压缩；不可用或失败时返回 ``None``（调用方回退到 gzip）."""
    if _brotli is None:
        return None
    try:
        return _brotli.compress(data, quality=quality)
    except Exception:  # pragma: no cover - 压缩库异常不得影响响应
        logger.debug("brotli 压缩失败，回退 gzip", exc_info=True)
        return None


def _parse_accept_encoding(value: str) -> dict[str, float]:
    """解析 ``Accept-Encoding`` 为 ``{编码: q值}``（缺失 q 视为 1.0）."""
    result: dict[str, float] = {}
    for part in value.split(","):
        item = part.strip()
        if not item:
            continue
        pieces = item.split(";")
        name = pieces[0].strip().lower()
        if not name:
            continue
        quality = 1.0
        for param in pieces[1:]:
            param = param.strip()
            if not param.startswith("q="):
                continue
            try:
                quality = float(param[2:])
            except ValueError:
                quality = 0.0
        result[name] = quality
    return result


def pick_encoding(
    accept_encoding: str | None,
    *,
    has_precompressed: bool = False,
    allow_brotli: bool = True,
) -> str | None:
    """选择响应编码：``"br"`` / ``"gzip"`` / ``None``（不压缩）.

    规则（按优先级）：

    1. 客户端声明的 ``br`` 且 q > 0，**且**（服务端有预压缩产物 **或** 允许在线压缩）
       —— 但只有当 br 的 q 值不劣于 gzip 时才选 br；
    2. 否则 ``gzip`` 且 q > 0；
    3. 否则不压缩。

    ``q=0`` 表示**明确拒绝**该编码（HTTP 语义），必须尊重 —— 这是
    「客户端说不要 br 却收到 br」这类事故的唯一防线。
    """
    if not accept_encoding:
        return None
    parsed = _parse_accept_encoding(accept_encoding)
    # `*` 表示「其余任意编码」，但显式声明的编码优先
    star = parsed.get("*", 0.0)

    br_q = parsed.get("br", star)
    gzip_q = parsed.get("gzip", star)

    # br 明确劣于 gzip 时不选（尊重客户端的偏好排序）
    if allow_brotli and br_q > 0 and br_q >= gzip_q and (has_precompressed or brotli_available()):
        return "br"
    if gzip_q > 0:
        return "gzip"
    return None


def is_precompressed_format(path: str, content_type: str | None) -> bool:
    """是否属于「已压缩格式」（不该再压）.

    扩展名与 Content-Type **双判**：扩展名可能缺失（如无后缀的 API 路径），
    Content-Type 也可能不准（如 ``application/octet-stream`` 承载 js）。
    """
    lower_path = path.lower()
    for ext in PRECOMPRESSED_EXTENSIONS:
        if lower_path.endswith(ext):
            return True
    if content_type:
        lowered = content_type.lower()
        if any(lowered.startswith(prefix) for prefix in PRECOMPRESSED_CONTENT_TYPES):
            return True
    return False


def should_compress(
    body_size: int,
    content_type: str | None,
    *,
    minimum_size: int = MINIMUM_SIZE,
    already_encoded: bool = False,
    excluded_paths: Iterable[str] = (),
    path: str = "",
) -> bool:
    """是否值得压缩这个响应（体积 / 类型 / 已编码 / 排除清单）."""
    if already_encoded or body_size < minimum_size:
        return False
    for excluded in excluded_paths:
        if path.startswith(excluded):
            return False
    return not is_precompressed_format(path, content_type)


__all__ = [
    "BROTLI_ONLINE_QUALITY",
    "MINIMUM_SIZE",
    "PRECOMPRESSED_CONTENT_TYPES",
    "PRECOMPRESSED_EXTENSIONS",
    "brotli_available",
    "compress_brotli",
    "is_precompressed_format",
    "pick_encoding",
    "should_compress",
]
