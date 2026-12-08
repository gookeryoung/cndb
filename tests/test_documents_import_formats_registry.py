"""导入格式注册表单测（ADR 0025 / ADR 0238 D1）.

`formats.py` 是扩展名 → 处理方式的**唯一注册表**：`reader` 的白名单与
`importer` 的落库分派都读它。新增格式只改这一处，因此这里钉住三件不变量：

  · 注册表与 `SUPPORTED_SUFFIXES` 同步（漏同步 = 文件能选但导入 400）；
  · `.vsd` / `.vsdx` 同归 `vsdx` 体裁（同 `.ppt`/`.pptx` 先例）；
  · 体裁取值用中性格式名（ADR 0203 D14），不出现产品名 `visio`。
"""

from __future__ import annotations

import pytest

from cndb.plugins.documents.models import (
    ASSET_CONTENT_TYPES,
    CONTENT_TYPE_PPTX,
    CONTENT_TYPE_VSDX,
)
from cndb.plugins.documents.services.importers.formats import (
    ASSET_FORMATS,
    MAX_ASSET_BYTES,
    SUPPORTED_SUFFIXES,
)


class TestRegistryConsistency:
    def test_every_asset_suffix_is_supported(self) -> None:
        # 注册表里的后缀必须出现在全量白名单，否则文件选择器收得下、导入却 400
        for suffix in ASSET_FORMATS:
            assert suffix in SUPPORTED_SUFFIXES, suffix

    def test_every_asset_content_type_is_asset_kind(self) -> None:
        for suffix, fmt in ASSET_FORMATS.items():
            assert fmt.content_type in ASSET_CONTENT_TYPES, suffix

    def test_mime_is_non_empty(self) -> None:
        for suffix, fmt in ASSET_FORMATS.items():
            assert fmt.mime, suffix
            assert "/" in fmt.mime, f"{suffix} 的 MIME 不合法: {fmt.mime}"


class TestVisioFormats:
    """ADR 0238 D1 / D7：`.vsd` 与 `.vsdx` 同归 vsdx 体裁。"""

    @pytest.mark.parametrize("suffix", [".vsdx", ".vsd"])
    def test_visio_suffixes_registered(self, suffix: str) -> None:
        assert suffix in ASSET_FORMATS
        assert suffix in SUPPORTED_SUFFIXES

    @pytest.mark.parametrize("suffix", [".vsdx", ".vsd"])
    def test_visio_content_type_is_vsdx(self, suffix: str) -> None:
        # 旧二进制 `.vsd` 与 OOXML `.vsdx` 能力相同，同归一类（同 .ppt/.pptx 先例）
        assert ASSET_FORMATS[suffix].content_type == CONTENT_TYPE_VSDX

    def test_visio_content_type_uses_neutral_format_name(self) -> None:
        # ADR 0203 D14：体裁取值用中性格式名而非第三方产品名
        assert CONTENT_TYPE_VSDX == "vsdx"
        assert CONTENT_TYPE_VSDX != "visio"

    def test_visio_mime_is_visio_drawing(self) -> None:
        for suffix in (".vsdx", ".vsd"):
            assert ASSET_FORMATS[suffix].mime == "application/vnd.ms-visio.drawing"

    def test_pptx_unchanged(self) -> None:
        # ADR 0238 是纯增量：既有 PPTX 两条映射不得变动
        assert ASSET_FORMATS[".pptx"].content_type == CONTENT_TYPE_PPTX
        assert ASSET_FORMATS[".ppt"].content_type == CONTENT_TYPE_PPTX


class TestSizeLimit:
    def test_visio_shares_asset_size_limit(self) -> None:
        """ADR 0238 C10：沿用 32 MB，不为 Visio 单独放宽."""
        assert MAX_ASSET_BYTES == 32 * 1024 * 1024
