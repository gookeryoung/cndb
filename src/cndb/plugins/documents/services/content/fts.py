"""全文检索索引同步（FTS5 主表与 trigram 影子表）（ADR 0180 D1）."""

from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from cndb.plugins.documents.kinds import KIND_BPMN, KIND_SCENE, KIND_SLIDES, kind_of
from cndb.plugins.documents.models import (
    Document,
)

logger = logging.getLogger("cndb.plugins.documents.services.content")


def sync_fts(db: Session, doc: Document, content: str) -> None:
    """将文档同步到 FTS5 索引（content 列截断到 64KB 防索引膨胀）.

    FTS5 虚拟表不支持标准 UPSERT，使用 INSERT OR REPLACE（自动删旧插新）。

    ADR 0203 C6：场景（白板）文档的 ``content`` 是场景 JSON，索引原文会让
    ``"type":"rectangle"`` 之类的结构键命中检索、并把整段 JSON 灌进索引。
    因此场景文档只索引标题 + 从 JSON 抽出的文本卡片内容（见
    :func:`scene_index_text`），判定唯一入口 ``kinds.kind_of``。
    """
    from cndb.plugins.documents.services.search import ensure_fts_schema

    ensure_fts_schema(db)
    indexed = _indexed_text(doc, content)
    params = {
        "doc_id": doc.id,
        "title": doc.title,
        "content": indexed[:65536],
        "summary": doc.summary[:2000],
        "author": doc.author,
    }
    db.execute(_fts_upsert_sql("documents_fts"), params)
    # trigram 影子表（0171）与主表同 rowid 同步维护；两表内容一致，分词器不同。
    db.execute(_fts_upsert_sql("documents_fts_tri"), params)


def _indexed_text(doc: Document, content: str) -> str:
    """检索用的正文字符串：文本体裁用原文，场景体裁只取文本卡片.

    正式流程图（ADR 0212 I3）不进全文索引原文——BPMN XML 检索出来既不可读也
    不可定位，与场景同理只按标题进检索，因此这里返回空串。
    """
    kind = kind_of(doc.content_type, doc.is_folder)
    if kind == KIND_BPMN:
        return ""
    if kind == KIND_SLIDES:
        # ADR 0254 D11：slides 进全文检索（讲稿 + 页文本），但不把 deck JSON
        # 的结构键灌进去（与场景同理，只抽可读文本）。
        return slides_index_text(content)
    if kind != KIND_SCENE:
        return content
    return scene_index_text(content)


def scene_index_text(content: str) -> str:
    """从场景 JSON 抽出可检索文本：仅 ``type == "text"`` 元素的 ``text`` 字段.

    解析失败返回空串（不抛错：索引失败不该阻断保存；坏数据由写路径的
    ``validate_scene`` 拦，这里只做兜底）。深度遍历以兼容分组的
    ``children`` 嵌套，并保留元素顺序（检索结果按文本卡片顺序可预测）。
    """
    import json

    try:
        payload = json.loads(content or "{}")
    except (ValueError, TypeError):
        return ""
    if not isinstance(payload, dict):
        return ""
    parts: list[str] = []
    for element in _iter_scene_elements(payload.get("elements")):
        if not isinstance(element, dict):
            continue
        if str(element.get("type") or "") != "text":
            continue
        text = str(element.get("text") or "").strip()
        if text:
            parts.append(text)
    return "\n".join(parts)


def slides_index_text(content: str) -> str:
    """从 deck JSON 抽出可检索文本：讲稿 + 各 block 的纯文本（ADR 0254 D11）.

    只取**用户看得见 / 说得出的文字**（讲稿、标题、正文、要点、引用、代码、KPI 标签），
    不把结构键（``kind`` / ``layout`` / ``slot``）灌进索引。解析失败返回空串：
    索引失败不阻断保存，坏数据由写路径的 schema 校验拦。
    """
    import json

    try:
        payload = json.loads(content or "{}")
    except (ValueError, TypeError):
        return ""
    if not isinstance(payload, dict):
        return ""
    parts: list[str] = []
    slides = payload.get("slides")
    if not isinstance(slides, list):
        return ""
    for slide in slides:
        if not isinstance(slide, dict):
            continue
        notes = str(slide.get("notes") or "").strip()
        if notes:
            parts.append(notes)
        blocks = slide.get("blocks")
        if not isinstance(blocks, list):
            continue
        for block in blocks:
            if not isinstance(block, dict):
                continue
            for field in ("text", "title", "caption", "quote", "label", "value", "code"):
                value = block.get(field)
                if isinstance(value, str) and value.strip():
                    parts.append(value.strip())
            items = block.get("items")
            if isinstance(items, list):
                parts.extend(str(item).strip() for item in items if str(item).strip())
    return "\n".join(parts)


def _iter_scene_elements(elements: object):
    """递归产出场景元素（容器元素的 ``children`` 可能嵌套文本卡片）."""
    if not isinstance(elements, (list, tuple)):
        return
    for element in elements:
        yield element
        if isinstance(element, dict):
            yield from _iter_scene_elements(element.get("children"))


def _fts_upsert_sql(table: str = "documents_fts"):
    from sqlalchemy import text

    # 表名来自本模块常量调用点，非用户输入；FTS 虚拟表名不接受 bind 参数。
    return text(
        f"""
        INSERT OR REPLACE INTO {table}(rowid, title, content, summary, author)
        VALUES (:doc_id, :title, :content, :summary, :author)
        """
    )


def _sync_fts_delete(db: Session, doc_id: int) -> None:
    """从 FTS5 索引移除文档：内容清空（FTS5 delete 命令需旧值，清空更简单可靠）."""
    empty = {"doc_id": doc_id, "title": "", "content": "", "summary": "", "author": ""}
    db.execute(_fts_upsert_sql("documents_fts"), empty)
    db.execute(_fts_upsert_sql("documents_fts_tri"), empty)
