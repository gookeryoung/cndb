"""衍生 PDF 的旁车元数据（ADR 0240 P0）.

为什么要有它：``GET /asset/pdf`` 每次 200 都要用 ``pypdf`` 解析整份 PDF 才拿得到
``X-Page-Count``，而页数只是一个展示用的数字。把它随 PDF 一起落盘，读路径就不再
付这次全文档解析。

口径：

- **可丢弃**：旁车缺失 / 损坏 / 版本不匹配一律视为「没有旁车」，由读路径惰性重建；
  缓存目录被清空只影响性能，不影响可用性（ADR 0240 I2）。
- **不可信**：旁车内容只当缓存，读取时用 ``workspace_id`` / ``asset_file_key`` /
  ``cache_version`` 三项交叉校验，任一不符即忽略——原件被覆盖导入换了 key 后，
  旧旁车不会被误用到新原件上。
- **原子**：与 PDF 同一套 ``.part`` + ``os.replace``，读方永远看不到半成品。
"""

from __future__ import annotations

import json
import time
from contextlib import suppress
from dataclasses import asdict, dataclass
from pathlib import Path

#: 旁车 schema 版本；字段增删才递增（与 ``CONVERTER_CACHE_VERSION`` 是两件事）
META_SCHEMA_VERSION = 1

#: 旁车后缀：``<原件 key>.pdf`` → ``<原件 key>.meta.json``
META_SUFFIX = ".meta.json"


@dataclass(frozen=True)
class PdfCacheMeta:
    """一份衍生 PDF 的元数据（页数只是展示增强，可为 ``None``）."""

    schema: int
    cache_version: str
    workspace_id: int
    asset_file_key: str
    page_count: int | None
    bytes: int
    generated_at: float


def meta_path(pdf_path: Path) -> Path:
    """旁车路径：与 PDF 同目录同名，仅换后缀（不新增目录层级）."""
    return pdf_path.with_name(f"{pdf_path.name}{META_SUFFIX}")


def count_pdf_pages(pdf_path: Path) -> int | None:
    """解析 PDF 总页数；失败返回 ``None``.

    页数只服务放映层的「3 / 7」，解析失败不该让预览失败（ADR 0238 C6 的既有口径）。
    """
    try:
        from pypdf import PdfReader

        return len(PdfReader(str(pdf_path)).pages)
    except Exception:  # pragma: no cover - 损坏 / 加密 PDF 属极端情况
        return None


def load_meta(
    pdf_path: Path,
    *,
    workspace_id: int,
    asset_file_key: str,
    cache_version: str,
) -> PdfCacheMeta | None:
    """读取并校验旁车；缺失 / 损坏 / 任意一项不匹配返回 ``None``."""
    try:
        raw = json.loads(meta_path(pdf_path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(raw, dict):
        return None
    try:
        meta = PdfCacheMeta(
            schema=int(raw["schema"]),
            cache_version=str(raw["cache_version"]),
            workspace_id=int(raw["workspace_id"]),
            asset_file_key=str(raw["asset_file_key"]),
            page_count=None if raw.get("page_count") is None else int(raw["page_count"]),
            bytes=int(raw["bytes"]),
            generated_at=float(raw["generated_at"]),
        )
    except (KeyError, TypeError, ValueError):
        return None
    if meta.schema != META_SCHEMA_VERSION:
        return None
    if meta.cache_version != cache_version:
        return None
    if meta.workspace_id != workspace_id or meta.asset_file_key != asset_file_key:
        return None
    return meta


def build_meta(
    pdf_path: Path,
    *,
    workspace_id: int,
    asset_file_key: str,
    cache_version: str,
    page_count: int | None = None,
) -> PdfCacheMeta:
    """按当前 PDF 现算旁车并尽力写盘（写失败不影响返回值）."""
    try:
        size = pdf_path.stat().st_size
    except OSError:  # pragma: no cover - 竞态删除
        size = 0
    meta = PdfCacheMeta(
        schema=META_SCHEMA_VERSION,
        cache_version=cache_version,
        workspace_id=workspace_id,
        asset_file_key=asset_file_key,
        page_count=count_pdf_pages(pdf_path) if page_count is None else page_count,
        bytes=size,
        generated_at=time.time(),
    )
    # 只读 / 满盘时旁车写不进去，但命中判定的返回值仍然可用（I2：自愈、不阻断）
    with suppress(OSError):
        _atomic_write_text(meta_path(pdf_path), json.dumps(asdict(meta), ensure_ascii=False))
    return meta


def delete_meta(pdf_path: Path) -> None:
    """删除旁车（PDF 被移除 / 失效时同步调用）."""
    with suppress(OSError):
        meta_path(pdf_path).unlink(missing_ok=True)


def _atomic_write_text(path: Path, text: str) -> None:
    """先写 ``.part`` 再原子替换，与 PDF 的写入方式一致."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f"{path.name}.part")
    try:
        temp.write_text(text, encoding="utf-8")
        temp.replace(path)
    finally:
        with suppress(OSError):
            temp.unlink(missing_ok=True)


__all__ = [
    "META_SCHEMA_VERSION",
    "META_SUFFIX",
    "PdfCacheMeta",
    "build_meta",
    "count_pdf_pages",
    "delete_meta",
    "load_meta",
    "meta_path",
]
