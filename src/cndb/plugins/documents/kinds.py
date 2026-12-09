"""文档体裁判定（ADR 0203 I1）：`content_type` → kind 的**唯一**入口.

现状（ADR 0203 Context #1）体裁语义散落在两个布尔上：``is_folder``（文件夹）与
``asset_file_key``（原件族）。新增体裁（白板 / 场景）时，任何一处漏判都会让新体裁
被文本管线误伤——例如场景 JSON 被当成 Markdown 解析出假 TOC、被 ``[[…]]`` 扫描造出
假边、被 ``/export?format=md`` 原样吐出去。

因此本模块是**唯一权威**：

- 读路径（write / fts / links / graph / serialize / export / public / search）
  一律经 :func:`kind_of` 取体裁，**禁止**再写裸 ``content_type == "…"`` 分支；
- 写路径另用 :func:`assert_writable_content_type` 白名单（I2：未知体裁不写）。

五类 kind 与能力矩阵（ADR 0203 §2，bpmn 见 ADR 0212）：

===========  ==============  ============  ==================  ==========
kind         正文可写       版本链        进双链 / 知识图谱   导出格式
===========  ==============  ============  ==================  ==========
``text``     是（Markdown）  是            是                  md / docx / pdf
``scene``    是（场景 JSON）  是            否                  png / svg / scene
``bpmn``     是（BPMN XML）   是            否                  xml（svg/png 在浏览器侧）
``asset``    否（只读原件）   否            否                  原件字节
``folder``   否（无正文）     否            否                  无
===========  ==============  ============  ==================  ==========
"""

from __future__ import annotations

from cndb.core.errors import BadRequestError
from cndb.plugins.documents.models import (
    ASSET_CONTENT_TYPES,
    CONTENT_TYPE_BPMN,
    CONTENT_TYPE_MARKDOWN,
    CONTENT_TYPE_SCENE,
    CONTENT_TYPE_SLIDES,
)

KIND_TEXT = "text"
KIND_SCENE = "scene"
#: 正式流程图（ADR 0212）：BPMN 2.0 XML，与白板同为「有正文、可重建、不进文本管线」。
KIND_BPMN = "bpmn"
#: 演示文稿（ADR 0254）：deck JSON，与白板 / 流程图同为「有正文、可重建」，
#: 但口径有差异——它**进全文检索**（标题 + 讲稿 + 页文本）、不进双链 / 图谱（D11）。
KIND_SLIDES = "slides"
KIND_ASSET = "asset"
KIND_FOLDER = "folder"

#: 允许走写路径的 content_type（I2：白名单，缺省与历史数据都是 markdown）
WRITABLE_CONTENT_TYPES: tuple[str, ...] = (
    CONTENT_TYPE_MARKDOWN,
    CONTENT_TYPE_SCENE,
    CONTENT_TYPE_BPMN,
    CONTENT_TYPE_SLIDES,
)


def normalize_content_type(content_type: str | None) -> str:
    """统一大小写与空白：``content_type`` 在历史数据里大小写混杂（前端测试已覆盖 ``IMAGE``）."""
    return (content_type or "").strip().lower()


def kind_of(content_type: str | None, is_folder: bool = False) -> str:
    """``content_type`` + ``is_folder`` → kind（唯一判定入口，ADR 0203 I1）.

    **读路径**语义：未知 ``content_type`` 回落 ``text``，保证历史数据行为与升级前一致
    （``test_documents_kind_matrix.py`` 锁死该回落）。写路径见
    :func:`assert_writable_content_type`——那里不会放过未知类型。
    """
    if is_folder:
        return KIND_FOLDER
    key = normalize_content_type(content_type)
    if key == CONTENT_TYPE_SCENE:
        return KIND_SCENE
    if key == CONTENT_TYPE_BPMN:
        return KIND_BPMN
    if key == CONTENT_TYPE_SLIDES:
        return KIND_SLIDES
    if key in ASSET_CONTENT_TYPES:
        return KIND_ASSET
    return KIND_TEXT


def is_text_writable(content_type: str | None) -> bool:
    """该 ``content_type`` 是否允许经 Markdown 写路径落库（不含 scene / bpmn / asset / folder）."""
    return normalize_content_type(content_type) == CONTENT_TYPE_MARKDOWN


def assert_writable_content_type(content_type: str | None) -> str:
    """写入口白名单校验（ADR 0203 I2）：返回归一化后的取值，非法即 400.

    白名单之外一律拒绝——宁可少一个入口，不可让未知体裁的数据写进版本链后
    被某个旧版前端当成 Markdown 打开并回写。
    """
    key = normalize_content_type(content_type)
    if key not in WRITABLE_CONTENT_TYPES:
        raise BadRequestError(f"不支持的文档类型: {content_type}")
    return key


def excluded_from_links() -> tuple[str, ...]:
    """不参与**双链 / 知识图谱 / 反链 / 引用**的 ``content_type``.

    用于 SQL 过滤：``Document.content_type.not_in(excluded_from_links())``。

    口径（ADR 0254 D9）：场景 / 流程图 / 演示文稿都不进链接面——它们的正文里没有
    可稳定寻址的跨文档锚点语义（场景是坐标、流程图是 XML、slides 是页内 block），
    硬扫只会产出指向不了的目标。原件族本就无正文，由 ``is_folder`` +
    ``asset_file_key`` 天然排除。
    """
    return (CONTENT_TYPE_SCENE, CONTENT_TYPE_BPMN, CONTENT_TYPE_SLIDES)


def excluded_from_fts() -> tuple[str, ...]:
    """不参与**全文索引原文**的 ``content_type``.

    与 :func:`excluded_from_links` 的差别就是演示文稿（ADR 0254 D11）：slides 的
    讲稿与页文本是有效检索面，必须进索引；而场景 JSON / BPMN XML 灌进索引既不可读
    也不可定位。

    注意这不是「SQL 过滤」口径——FTS 的正文化在
    ``services/content/fts.py::_indexed_text`` 按 kind 处理；本函数只用于需要
    「原文不可入索引」那一层的 SQL 过滤。
    """
    return (CONTENT_TYPE_SCENE, CONTENT_TYPE_BPMN)


__all__ = [
    "KIND_ASSET",
    "KIND_BPMN",
    "KIND_FOLDER",
    "KIND_SCENE",
    "KIND_SLIDES",
    "KIND_TEXT",
    "WRITABLE_CONTENT_TYPES",
    "assert_writable_content_type",
    "excluded_from_fts",
    "excluded_from_links",
    "is_text_writable",
    "kind_of",
    "normalize_content_type",
]
