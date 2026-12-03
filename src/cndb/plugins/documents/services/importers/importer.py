"""通用文件导入编排：预览（只读）与落库（文件夹 / 冲突 / 附件 / 权限）.

复用 Obsidian 通道的既有权衡：两段式 ``analyze`` → ``import``、冲突三策略、文件夹层级
递增去重、附件落盘 + 归属登记（ADR 0010 I2/I4/I5）。
"""

from __future__ import annotations

import logging
import posixpath
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from cndb.core.errors import BadRequestError
from cndb.plugins.documents.kinds import kind_of
from cndb.plugins.documents.models import (
    CHANGE_TYPE_IMPORT,
    CONTENT_TYPE_PPTX,
    DOC_STATUSES,
    Document,
)
from cndb.plugins.documents.services import content as content_service
from cndb.plugins.documents.services.obsidian import (
    CONFLICT_POLICIES,
    CONFLICT_RENAME,
    CONFLICT_SKIP,
    DETAIL_LIMIT,
    PREVIEW_LIMIT,
    RESULT_DOCS_LIMIT,
    _existing_child,
    _folder_chain,
    _next_title,
    _sibling_map,
    _validate_parent,
)
from cndb.plugins.files.models import FileOwner

from . import mhtml as mhtml_converter
from . import reader
from .errors import UnsupportedImport
from .formats import (
    ASSET_CONTENT_TYPES,
    DOCX_MODE_DEFAULT,
    DOCX_MODES,
    MHTML_MODE_DEFAULT,
    MHTML_MODES,
)
from .reader import ImportedDoc, UploadedItem

logger = logging.getLogger(__name__)


class _UploadStore:
    """本次导入的附件落盘器：写工作区上传目录 + 记录归属（图片按文档粒度绑定）."""

    def __init__(self, db: Session, workspace_id: int, user: Any, *, enabled: bool) -> None:
        self.db = db
        self.workspace_id = workspace_id
        self.user = user
        self.enabled = enabled
        self.written = 0
        self.bytes_written = 0
        self.asset_written = 0
        self.asset_bytes = 0
        #: 已落盘但尚未登记归属的文件：(key, 字节数, 是否原件, 内容指纹)
        self._pending: list[tuple[str, int, bool, str | None]] = []

    def store(self, data: bytes, name: str) -> str | None:
        """落盘一个内嵌图片，返回站点文件 key（未启用返回 None）."""
        if not self.enabled or not data:
            return None
        return self._write(data, name)

    def store_asset(self, data: bytes, name: str) -> str:
        """落盘原件（PDF / Office / 图片），返回站点文件 key.

        与 `import_attachments` 开关无关：原件是文档本体，必须落盘（ADR 0025 D4）。
        """
        key = self._write(data, name, asset=True)
        self.asset_written += 1
        self.asset_bytes += len(data)
        return key

    def _write(self, data: bytes, name: str, *, asset: bool = False) -> str:
        # 写盘统一走 files.services（ADR 0201 D3）：它同时给出内容指纹，
        # 待文档落库后连同归属一起写进 FileOwner。
        from cndb.plugins.files.services import write_workspace_file

        suffix = Path(name).suffix.lower()
        key, digest = write_workspace_file(self.workspace_id, data, suffix)
        self.written += 1
        self.bytes_written += len(data)
        self._pending.append((key, len(data), asset, digest))
        return key

    def bind_pending(self, document_id: int) -> None:
        """把自上次绑定以来落盘的附件登记到该文档（下载按文档权限校验）."""
        if not self._pending:
            return
        for key, _, _, digest in self._pending:
            self.db.add(
                FileOwner(
                    file_key=key,
                    workspace_id=self.workspace_id,
                    document_id=document_id,
                    uploaded_by_id=getattr(self.user, "id", None),
                    content_hash=digest,
                )
            )
        self._pending.clear()
        self.db.commit()

    def discard_pending(self) -> None:
        """丢弃本条已落盘但未登记的附件（逐条导入失败时清理，不留孤儿文件占配额）."""
        from cndb.plugins.files.services import remove_workspace_file

        for key, size, asset, _digest in self._pending:
            remove_workspace_file(self.workspace_id, key)
            self.written -= 1
            self.bytes_written -= size
            if asset:
                self.asset_written -= 1
                self.asset_bytes -= size
        self._pending.clear()

    def clear_pending(self) -> None:
        """清空待登记队列但不删文件（文档已提交、正文仍引用这些附件时用）.

        只用于「文档落库成功但登记归属失败」：文件必须保留，仅避免被后续文档误领。
        """
        self._pending.clear()


def _folder_groups(docs: Iterable[ImportedDoc]) -> set[tuple[str, ...]]:
    """所有文档所在目录（去重）。"""
    return {tuple(doc.path.split("/")[:-1]) for doc in docs}


def _preview_folders(
    siblings: dict[int, dict[str, Document]], root_key: int, folders: set[tuple[str, ...]]
) -> tuple[list[dict[str, Any]], dict[tuple[str, ...], int]]:
    """计算待建文件夹与「目录 → 节点 id」映射（新建的用负 id 占位）."""
    preview: list[dict[str, Any]] = []
    folder_ids: dict[tuple[str, ...], int] = {}
    for folder in sorted(folders, key=lambda f: (len(f), f)):
        parent = root_key
        for chain in _folder_chain(folder):
            if chain in folder_ids:
                parent = folder_ids[chain]
                continue
            existing = _existing_child(siblings, parent, chain[-1])
            if existing is not None and existing.is_folder:
                folder_ids[chain] = existing.id
                parent = existing.id
                continue
            fake = -(len(folder_ids) + 1)
            folder_ids[chain] = fake
            preview.append({"path": "/".join(chain), "title": chain[-1], "status": "new"})
            parent = fake
    return preview, folder_ids


def _expand_mhtml_resources(items: list[UploadedItem]) -> list[UploadedItem]:
    """OFF 态预扫描：把每个 MHTML 的图片素材追加为批次图片条目（ADR 0049 D4）.

    素材路径为 ``<md目录>/_assets/<素材名>``，走原件族路径落为 `_assets` 文件夹下的
    图片文档；坏例不在此处理（留给 ``convert_file`` 统一计 skipped）。
    """
    expanded = list(items)
    for item in items:
        if Path(item.path).suffix.lower() not in reader.MHTML_SUFFIXES:
            continue
        try:
            _, _, resources = mhtml_converter.parse_mhtml(item.data)
        except UnsupportedImport:
            continue
        folder = posixpath.dirname(item.path)
        for name, _, _, payload in resources:
            expanded.append(UploadedItem(path=posixpath.join(folder, mhtml_converter.ASSET_DIR, name), data=payload))
    return expanded


def _validate_mhtml_mode(mode: str) -> None:
    """MHTML 处理模式校验（0061 C1）：非法取值直接拒绝批次."""
    if mode not in MHTML_MODES:
        raise BadRequestError(f"不支持的 MHTML 处理模式：{mode}，可选 {'/'.join(MHTML_MODES)}")


def _validate_docx_mode(mode: str) -> None:
    """Word 处理模式校验（0087 C2）：非法取值直接拒绝批次."""
    if mode not in DOCX_MODES:
        raise BadRequestError(f"不支持的 Word 处理模式：{mode}，可选 {'/'.join(DOCX_MODES)}")


def analyze_files(
    db: Session,
    workspace_id: int,
    user: Any,
    items: list[UploadedItem],
    *,
    parent_id: int | None = None,
    image_sink: reader.ImageSink | None = None,
    mhtml_mode: str = MHTML_MODE_DEFAULT,
    docx_mode: str = DOCX_MODE_DEFAULT,
) -> dict[str, Any]:
    """解析批次并返回导入预览（不写任何数据）."""
    content_service.require_editor(db, workspace_id, user)
    _validate_parent(db, workspace_id, parent_id)
    _validate_mhtml_mode(mhtml_mode)
    _validate_docx_mode(docx_mode)
    reader.validate_batch(items)

    docs, skipped = reader.convert_batch(items, image_sink=image_sink, mhtml_mode=mhtml_mode, docx_mode=docx_mode)
    siblings = _sibling_map(db, workspace_id)
    root_key = parent_id or 0
    folders, folder_ids = _preview_folders(siblings, root_key, _folder_groups(docs))

    preview_items: list[dict[str, Any]] = []
    conflicts = 0
    for doc in sorted(docs, key=lambda d: d.path):
        folder = tuple(doc.path.split("/")[:-1])
        parent = folder_ids.get(folder, root_key)
        existing = None if parent < 0 else _existing_child(siblings, parent, doc.title)
        if existing is not None:
            conflicts += 1
        if len(preview_items) < PREVIEW_LIMIT:
            preview_items.append(
                {
                    "path": doc.path,
                    "title": doc.title,
                    "folder": "/".join(folder),
                    "suffix": doc.suffix,
                    "format": doc.content_type,
                    "is_asset": doc.asset,
                    "status": "conflict" if existing is not None else "new",
                    "existing_document_id": existing.id if existing is not None else None,
                    "warnings": doc.warnings[:5],
                }
            )

    warnings = [{"path": doc.path, "message": message} for doc in docs for message in doc.warnings]
    return {
        "total_files": len(items),
        "total_documents": len(docs),
        "total_folders": len(folders),
        "assets": sum(1 for doc in docs if doc.asset),
        "conflicts": conflicts,
        "skipped": skipped[:DETAIL_LIMIT],
        "warnings": warnings[:DETAIL_LIMIT],
        "folders": folders[:PREVIEW_LIMIT],
        "items": preview_items,
        "preview_truncated": len(preview_items) < len(docs),
    }


def _record_skip(stats: dict[str, Any], path: str, reason: str) -> None:
    """记一条跳过明细（明细上限 DETAIL_LIMIT，计数不封顶）."""
    stats["skipped"] += 1
    if len(stats["skipped_files"]) < DETAIL_LIMIT:
        stats["skipped_files"].append({"path": path, "reason": reason})


def import_files(
    db: Session,
    workspace_id: int,
    user: Any,
    items: list[UploadedItem],
    *,
    parent_id: int | None = None,
    conflict: str = CONFLICT_RENAME,
    status: str = "draft",
    import_attachments: bool = True,
    mhtml_mode: str = MHTML_MODE_DEFAULT,
    docx_mode: str = DOCX_MODE_DEFAULT,
) -> dict[str, Any]:
    """把上传的文件批次导入为文档树（文件夹 + 文档 + 附件）."""
    if conflict not in CONFLICT_POLICIES:
        raise BadRequestError(f"不支持的冲突策略：{conflict}，可选 {'/'.join(CONFLICT_POLICIES)}")
    if status not in DOC_STATUSES:
        raise BadRequestError(f"不支持的文档状态：{status}")
    _validate_mhtml_mode(mhtml_mode)
    _validate_docx_mode(docx_mode)

    content_service.require_editor(db, workspace_id, user)
    _validate_parent(db, workspace_id, parent_id)
    reader.validate_batch(items)

    store = _UploadStore(db, workspace_id, user, enabled=import_attachments)
    siblings = _sibling_map(db, workspace_id)
    root_key = parent_id or 0
    folder_ids: dict[tuple[str, ...], int] = {}
    created_folders = 0

    def ensure_folder(folder: tuple[str, ...]) -> int:
        nonlocal created_folders
        parent = root_key
        for chain in _folder_chain(folder):
            known = folder_ids.get(chain)
            if known is not None:
                parent = known
                continue
            existing = _existing_child(siblings, parent, chain[-1])
            if existing is not None and existing.is_folder:
                folder_ids[chain] = existing.id
                parent = existing.id
                continue
            order = len(siblings.get(parent, {}))
            title = _next_title(siblings, parent, chain[-1])
            created = content_service.create_document(
                db,
                workspace_id,
                user,
                title=title,
                is_folder=True,
                parent_id=(parent or None),
                status=status,
                sort_order=order,
            )
            folder_ids[chain] = created.id
            siblings.setdefault(parent, {})[title.strip().lower()] = created
            created_folders += 1
            parent = created.id
        return parent

    stats: dict[str, Any] = {
        "created": 0,
        "updated": 0,
        "skipped": 0,
        "folders_created": 0,
        "attachments": 0,
        "attachment_bytes": 0,
        "assets": 0,
        "documents": [],
        "skipped_files": [],
        "warnings": [],
    }
    # PPTX 原件在导入提交后入队服务端 PDF 转换（ADR 0129）；失败不影响导入结果
    pptx_doc_ids: list[int] = []

    if not import_attachments and mhtml_mode == "convert":
        # 关态 + 转换模式：素材展开为批次图片条目，落为 _assets 文件夹图片文档（ADR 0049 D4）；
        # archive 模式下 MHTML 是原件本体，不做素材展开（0061 C4）
        items = _expand_mhtml_resources(items)

    local_images = reader.build_local_image_index(items)
    for item in sorted(items, key=lambda entry: entry.path):
        try:
            doc = reader.convert_file(
                item,
                image_sink=store.store,
                local_images=local_images,
                mhtml_mode=mhtml_mode,
                docx_mode=docx_mode,
            )
        except UnsupportedImport as exc:
            # 转换中途失败前可能已落盘部分内嵌图片：本条不落库，必须一并清理，
            # 否则会残留孤儿文件，或被后续文档的 bind_pending 误登记（需求 0138 C3）
            store.discard_pending()
            _record_skip(stats, item.path, str(exc))
            continue

        for message in doc.warnings:
            if len(stats["warnings"]) < DETAIL_LIMIT:
                stats["warnings"].append({"path": item.path, "message": message})

        # 单条落库失败（磁盘/库异常）不得中断整批：回滚本条事务、清理未登记附件，
        # 记入 skipped_files，其余文件照常导入（多选导入的部分失败呈现）。
        saved: Document | None = None
        try:
            folder = tuple(doc.path.split("/")[:-1])
            parent = ensure_folder(folder)
            title = doc.title
            existing = _existing_child(siblings, parent, title)

            if existing is not None and existing.is_folder:
                title = _next_title(siblings, parent, title)
                existing = None
            elif existing is not None and conflict == CONFLICT_SKIP:
                # 本条不落库：转换期已落盘的内嵌图片同样要清理，避免串到后续文档
                store.discard_pending()
                _record_skip(stats, item.path, "同名文档已存在")
                continue
            elif existing is not None and conflict == CONFLICT_RENAME:
                title = _next_title(siblings, parent, title)
                existing = None

            if doc.asset:
                # 原件族：同名 Markdown 文档不被覆盖（避免把可编辑正文换成只读原件），按改名处理
                if existing is not None and existing.content_type not in ASSET_CONTENT_TYPES:
                    title = _next_title(siblings, parent, title)
                    existing = None
                saved = _save_asset(db, workspace_id, user, store, item, doc, existing, parent, title, status, siblings)
                outcome = "updated" if existing is not None else "created"
            elif existing is not None:
                # ADR 0203 I1：同名但体裁不同时按改名处理（与原件族同一策略，见上方分支）。
                # 判据必须走 kind_of 而不是裸 content_type 比较：每加一个新体裁
                # （0203 的白板、0212 的正式流程图）都要改一遍比较式，漏一处就是
                # 「导入同名 Markdown 把白板 / 流程图正文覆盖成文本」。
                if kind_of(doc.content_type) != kind_of(existing.content_type):
                    title = _next_title(siblings, parent, title)
                    existing = None
                    order = len(siblings.get(parent, {}))
                    saved = content_service.create_document(
                        db,
                        workspace_id,
                        user,
                        title=title,
                        content=doc.body,
                        parent_id=(parent or None),
                        status=status,
                        sort_order=order,
                        change_type=CHANGE_TYPE_IMPORT,
                        content_type=doc.content_type,
                    )
                    siblings.setdefault(parent, {})[title.strip().lower()] = saved
                    outcome = "created"
                else:
                    saved = content_service.update_content(
                        db,
                        workspace_id,
                        existing.id,
                        user,
                        content=doc.body,
                        change_summary="从文件导入覆盖",
                        change_type=CHANGE_TYPE_IMPORT,
                    )
                    outcome = "updated"
            else:
                order = len(siblings.get(parent, {}))
                saved = content_service.create_document(
                    db,
                    workspace_id,
                    user,
                    title=title,
                    content=doc.body,
                    parent_id=(parent or None),
                    status=status,
                    sort_order=order,
                    change_type=CHANGE_TYPE_IMPORT,
                    content_type=doc.content_type,
                )
                siblings.setdefault(parent, {})[title.strip().lower()] = saved
                outcome = "created"

            store.bind_pending(saved.id)
        except Exception as exc:  # 单条失败隔离，见上方说明
            db.rollback()
            if saved is None:
                # 文档尚未落库：本条落盘的附件都没人引用，直接清理
                store.discard_pending()
            else:
                # 文档已提交、正文仍引用这些附件：不能删文件，只清空待登记队列，
                # 否则会被后续文档的 bind_pending 误领
                store.clear_pending()
            logger.warning("文件导入落库失败 path=%s workspace_id=%s", item.path, workspace_id, exc_info=True)
            _record_skip(stats, item.path, f"导入失败：{str(exc) or exc.__class__.__name__}")
            continue

        stats[outcome] += 1
        if doc.asset:
            stats["assets"] += 1
            if saved.content_type == CONTENT_TYPE_PPTX:
                pptx_doc_ids.append(saved.id)
        if len(stats["documents"]) < RESULT_DOCS_LIMIT:
            stats["documents"].append(
                {"id": saved.id, "title": saved.title, "path": item.path, "format": saved.content_type}
            )

    stats["folders_created"] = created_folders
    stats["attachments"] = store.written - store.asset_written
    stats["attachment_bytes"] = store.bytes_written - store.asset_bytes
    stats["total"] = stats["created"] + stats["updated"] + stats["skipped"]

    if pptx_doc_ids:
        from cndb.plugins.documents.services.preview import pptx_pdf

        for doc_id in pptx_doc_ids:
            try:
                pptx_pdf.enqueue_pptx_pdf(workspace_id, doc_id, db=db)
            except Exception:  # pragma: no cover - 入队失败不得回滚导入
                logger.warning("PPTX PDF 入队失败 doc_id=%s workspace_id=%s", doc_id, workspace_id, exc_info=True)
    return stats


def _save_asset(
    db: Session,
    workspace_id: int,
    user: Any,
    store: _UploadStore,
    item: UploadedItem,
    doc: reader.ImportedDoc,
    existing: Document | None,
    parent: int,
    title: str,
    status: str,
    siblings: dict[int, dict[str, Document]],
) -> Document:
    """原件族落库：写原件 + 建/替换文档节点（复用既有身份证与归属登记）."""
    key = store.store_asset(item.data, item.path)
    size = len(item.data)
    if existing is not None:
        previous = existing.asset_file_key
        saved = content_service.replace_document_asset(
            db,
            workspace_id,
            existing.id,
            user,
            asset_file_key=key,
            asset_mime=doc.mime,
            content_size=size,
        )
        if previous and previous != key:
            _drop_previous_asset(db, workspace_id, previous)
        return saved

    order = len(siblings.get(parent, {}))
    saved = content_service.create_document(
        db,
        workspace_id,
        user,
        title=title,
        content="",
        parent_id=(parent or None),
        status=status,
        sort_order=order,
        change_type=CHANGE_TYPE_IMPORT,
        content_type=doc.content_type,
        asset_file_key=key,
        asset_mime=doc.mime,
        content_size=size,
    )
    siblings.setdefault(parent, {})[title.strip().lower()] = saved
    return saved


def _drop_previous_asset(db: Session, workspace_id: int, file_key: str) -> None:
    """覆盖导入后清理旧原件（文件 + 归属登记），避免孤儿占用存储配额."""
    from cndb.plugins.documents.services.preview import pptx_pdf
    from cndb.plugins.files.services import forget_owner, remove_workspace_file

    forget_owner(db, file_key)
    remove_workspace_file(workspace_id, file_key)
    # 原件 key 变化后旧衍生 PDF 必须同步失效（ADR 0129 I4）
    pptx_pdf.invalidate_pptx_pdf(workspace_id, file_key)


__all__ = ["analyze_files", "import_files"]
