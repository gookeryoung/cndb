"""工作区附件管理（需求 0174）.

附件物理位置 ``settings.UPLOAD_DIR/{workspace_id}``，归属记录在 ``files_fileowner``。
本模块只读扫描 + 孤儿回收：

- 列表：目录文件 + 归属文档标题，按 mtime 倒序；
- 体检：扫描工作区全部未删除文档的最新正文与 ``asset_file_key``，统计每个附件被引用次数；
  孤儿 = 文件存在、引用次数 0、且没有 ``FileOwner`` 记录（历史无归属但被引用的附件不误判）；
  冗余副本 = 同 size 同 SHA-256 的分组里存在被引用成员，其余零引用成员（需求 0200 C3）；
- 回收：删孤儿与冗余副本，默认 dry-run；删后同步清 ``FileOwner``（需求 0200 C5）。
"""

from __future__ import annotations

import re
import time
from collections import Counter
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.core.config import settings
from cndb.plugins.documents.models import Document
from cndb.plugins.documents.services.content import latest_version, load_content
from cndb.plugins.files.models import FileOwner
from cndb.plugins.files.services import (
    CONTENT_HASH_ALGO,
    forget_owner,
    resolve_workspace_file,
    sha256_of_file,
)

# 孤儿判定保护期：刚上传、尚未保存到正文的文件可能正在编辑中，24h 内不判孤儿
ORPHAN_MIN_AGE_SECONDS = 24 * 3600

# 站内文件引用：`file:<key>` 与 Obsidian/压缩包形态的 `assets/<key>`（key 为 uuid+后缀）
_FILE_REF_RE = re.compile(r"(?:file:|assets/)([A-Za-z0-9][A-Za-z0-9._-]{0,200})")


def _workspace_dir(workspace_id: int) -> Path:
    directory = settings.UPLOAD_DIR / str(workspace_id)
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _title_map(db: Session, document_ids: set[int]) -> dict[int, str]:
    if not document_ids:
        return {}
    rows = db.execute(select(Document.id, Document.title).where(Document.id.in_(document_ids))).all()
    return {int(row[0]): str(row[1]) for row in rows}


def list_workspace_attachments(
    db: Session,
    workspace_id: int,
    *,
    q: str = "",
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """附件列表（文件名 / 大小 / 归属文档 / 时间 / 内容指纹），按上传时间倒序分页.

    关键词 ``q`` 同时匹配文件名与内容指纹（ADR 0201 C6）：运维 / 客诉场景里
    用户手里往往只有一个哈希，能直接反查到附件。
    """
    files = [path for path in _workspace_dir(workspace_id).iterdir() if path.is_file()]
    keyword = q.strip().lower()
    owners = {
        owner.file_key: owner
        for owner in db.execute(select(FileOwner).where(FileOwner.workspace_id == workspace_id)).scalars()
    }
    if keyword:

        def _hit(path: Path) -> bool:
            if keyword in path.name.lower():
                return True
            owner = owners.get(path.name)
            return owner is not None and keyword in (owner.content_hash or "")

        files = [path for path in files if _hit(path)]
    files.sort(key=lambda path: path.stat().st_mtime, reverse=True)
    total = len(files)
    page = files[offset : offset + limit]
    # document_id 可空（文件未挂任何文档）：None 不参与标题查询，需显式收窄为 set[int]
    document_ids = {
        owner.document_id
        for path in page
        if (owner := owners.get(path.name)) is not None and owner.document_id is not None
    }
    titles = _title_map(db, document_ids)
    items = []
    for path in page:
        stat = path.stat()
        owner = owners.get(path.name)
        items.append(
            {
                "file_key": path.name,
                "name": path.name,
                "size": int(stat.st_size),
                "uploaded_at": int(stat.st_mtime),
                "document_id": owner.document_id if owner else None,
                "document_title": titles.get(owner.document_id) if owner and owner.document_id else None,
                "has_owner": owner is not None,
                # 内容指纹（ADR 0201）：NULL = 尚未计算，前端显示「未计算」而非伪值
                "content_hash": owner.content_hash if owner else None,
                "content_hash_algo": owner.content_hash_algo if owner else None,
            }
        )
    return {"items": items, "total": total}


def scan_workspace_attachments(db: Session, workspace_id: int) -> dict[str, Any]:
    """体检：统计附件引用次数并标记孤儿（只读，不删除）."""
    files = [path for path in _workspace_dir(workspace_id).iterdir() if path.is_file()]
    refs: Counter[str] = Counter()
    docs = (
        db.execute(
            select(Document).where(
                Document.workspace_id == workspace_id,
                Document.is_deleted == False,  # noqa: E712
            )
        )
        .scalars()
        .all()
    )
    for doc in docs:
        if doc.asset_file_key:
            refs[doc.asset_file_key] += 1
        if doc.is_folder:
            continue
        content = load_content(latest_version(db, doc.id), doc)
        for match in _FILE_REF_RE.finditer(content):
            refs[match.group(1)] += 1
    owners = {
        owner.file_key: owner
        for owner in db.execute(select(FileOwner).where(FileOwner.workspace_id == workspace_id)).scalars()
    }
    owner_keys = set(owners)

    redundant = _redundant_keys(files, refs, owners)

    items = []
    orphan_bytes = 0
    redundant_bytes = 0
    for path in files:
        stat = path.stat()
        size = int(stat.st_size)
        ref_count = int(refs.get(path.name, 0))
        old_enough = time.time() - stat.st_mtime >= ORPHAN_MIN_AGE_SECONDS
        orphan = ref_count == 0 and path.name not in owner_keys and old_enough
        if orphan:
            orphan_bytes += size
        is_redundant = path.name in redundant
        if is_redundant:
            redundant_bytes += size
        items.append(
            {
                "file_key": path.name,
                "name": path.name,
                "size": size,
                "ref_count": ref_count,
                "orphan": orphan,
                "redundant": is_redundant,
            }
        )
    items.sort(key=lambda item: (not item["orphan"], not item["redundant"], item["name"]))
    return {
        "items": items,
        "total": len(items),
        "orphan_count": sum(1 for item in items if item["orphan"]),
        "orphan_bytes": orphan_bytes,
        "redundant_count": sum(1 for item in items if item["redundant"]),
        "redundant_bytes": redundant_bytes,
    }


def _redundant_keys(
    files: list[Path],
    refs: Counter[str],
    owners: dict[str, FileOwner],
) -> set[str]:
    """冗余副本（需求 0200 C3）：同 size 同 SHA-256 的分组里存在被引用成员时，
    其余 ``ref_count == 0`` 的成员可回收.

    为什么不能靠「零引用」直接判：表格 image / attachment 字段的引用不进正文扫描，
    所以零引用不等于没人用（这也正是 ``orphan`` 仍要求「无 FileOwner」的原因）。
    这里只在「同内容已有一份在用」时判冗余，语义是「同一份字节多存了几遍」。

    指纹来源（ADR 0201 C7 / D6）：优先读持久化的 ``FileOwner.content_hash``，
    仅对空值文件现算——否则每次体检都要把整个工作区的附件重读一遍。
    """
    by_size: dict[int, list[Path]] = {}
    for path in files:
        try:
            by_size.setdefault(int(path.stat().st_size), []).append(path)
        except OSError:  # pragma: no cover - 并发删除时跳过
            continue
    redundant: set[str] = set()
    for bucket in by_size.values():
        if len(bucket) < 2:  # 同大小的文件不足两个，不可能有副本
            continue
        by_hash: dict[str, list[Path]] = {}
        for path in bucket:
            owner = owners.get(path.name)
            digest = owner.content_hash if owner and owner.content_hash_algo == CONTENT_HASH_ALGO else None
            if digest is None:
                try:
                    digest = sha256_of_file(path)
                except OSError:  # pragma: no cover
                    continue
            by_hash.setdefault(digest, []).append(path)
        for group in by_hash.values():
            if len(group) < 2:
                continue
            # 组内必须有一份在用（被正文或原件字段引用），否则整组交给 orphan 判定，
            # 不能因为「同内容」就把唯一一份在用文件算成冗余。
            if not any(int(refs.get(path.name, 0)) > 0 for path in group):
                continue
            redundant.update(path.name for path in group if int(refs.get(path.name, 0)) == 0)
    return redundant


def purge_orphan_attachments(db: Session, workspace_id: int, *, dry_run: bool = True) -> dict[str, Any]:
    """回收孤儿与冗余副本（默认 dry-run）.

    删除集 = ``orphan`` ∪ ``redundant``（需求 0200 C5）：孤儿是无归属且零引用，
    冗余副本是同内容已有一份在用、多存的那几份。删除后同步清 ``FileOwner``，
    避免留下指向已删文件的悬空归属记录。
    """
    report = scan_workspace_attachments(db, workspace_id)
    orphans = [item for item in report["items"] if item["orphan"]]
    redundants = [item for item in report["items"] if item["redundant"] and not item["orphan"]]
    targets = [*orphans, *redundants]
    removed = 0
    removed_bytes = 0
    removed_redundant = 0
    if not dry_run:
        for item in targets:
            path = resolve_workspace_file(workspace_id, item["file_key"])
            if not path.is_file():
                continue
            try:
                path.unlink()
            except OSError:  # pragma: no cover - 文件被占用时保留，交由下次体检
                continue
            # 归属记录跟着文件走：文件没了，指向它的 FileOwner 必须一起清掉
            forget_owner(db, item["file_key"])
            removed += 1
            removed_bytes += int(item["size"])
            if item["redundant"] and not item["orphan"]:
                removed_redundant += 1
    return {
        "dry_run": dry_run,
        "orphan_count": len(orphans),
        "orphan_bytes": int(report["orphan_bytes"]),
        "redundant_count": len(redundants),
        "redundant_bytes": int(report["redundant_bytes"]),
        "removed_files": removed,
        "removed_bytes": removed_bytes,
        "removed_redundant": removed_redundant,
    }


def compute_attachment_hash(db: Session, workspace_id: int, file_key: str) -> dict[str, Any]:
    """为单个附件补算 / 刷新内容指纹（ADR 0201 C8 懒回填）.

    幂等：已有哈希时直接返回，除非 ``force``；文件缺失抛错由路由层翻译。
    """
    from cndb.core.errors import NotFoundError

    owner = db.execute(
        select(FileOwner).where(FileOwner.workspace_id == workspace_id, FileOwner.file_key == file_key)
    ).scalar_one_or_none()
    if owner is None:
        raise NotFoundError("附件不存在或未登记归属")
    if owner.content_hash and owner.content_hash_algo == CONTENT_HASH_ALGO:
        return {
            "file_key": file_key,
            "content_hash": owner.content_hash,
            "content_hash_algo": owner.content_hash_algo,
            "recomputed": False,
        }
    path = resolve_workspace_file(workspace_id, file_key)
    if not path.is_file():
        raise NotFoundError("附件文件已丢失")
    digest = sha256_of_file(path)
    owner.content_hash = digest
    owner.content_hash_algo = CONTENT_HASH_ALGO
    db.commit()
    return {
        "file_key": file_key,
        "content_hash": digest,
        "content_hash_algo": CONTENT_HASH_ALGO,
        "recomputed": True,
    }
