"""files 插件服务：归属记录 + 下载/删除的权限校验.

校验口径（与"文件跟随其宿主"一致）：

==================  ==========================================================
归属                 校验
==================  ==========================================================
table_id (+row_id)  对表有 ``TableAction.READ``；若记录 row_id，还要该行在
                    行级过滤范围内（表所有者/超管按既有豁免规则）
document_id         文档对调用者可见（未发布 → 仅创建者/所有者）
无记录（历史文件）   仅工作区成员（保持既有能力，键不可猜）
==================  ==========================================================
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from cndb.core.config import settings
from cndb.core.errors import BadRequestError, NotFoundError, PermissionDeniedError
from cndb.plugins.accounts.models import User
from cndb.plugins.files.models import FileOwner


def record_owner(
    db: Session,
    *,
    file_key: str,
    workspace_id: int,
    table_id: int | None = None,
    row_id: int | None = None,
    document_id: int | None = None,
    uploaded_by_id: int | None = None,
) -> FileOwner:
    """登记文件归属（幂等：同 key 覆盖）."""
    row = db.query(FileOwner).filter(FileOwner.file_key == file_key).first()
    if row is None:
        row = FileOwner(file_key=file_key, workspace_id=workspace_id)
        db.add(row)
    row.workspace_id = workspace_id
    row.table_id = table_id
    row.row_id = row_id
    row.document_id = document_id
    row.uploaded_by_id = uploaded_by_id
    db.commit()
    return row


def owner_of(db: Session, file_key: str) -> FileOwner | None:
    return db.query(FileOwner).filter(FileOwner.file_key == file_key).first()


def resolve_workspace_file(workspace_id: int, file_key: str) -> Path:
    """把 file_key 还原为工作区上传目录内的路径（唯一路径校验实现，非法 key 抛 400）."""
    if not file_key or len(file_key) > 255:
        raise BadRequestError("非法的文件标识符")
    if ".." in file_key or "/" in file_key or "\\" in file_key or file_key.startswith("."):
        raise BadRequestError("非法的文件标识符")
    work_dir = settings.UPLOAD_DIR / str(workspace_id)
    work_dir.mkdir(parents=True, exist_ok=True)
    path = work_dir / file_key
    resolved = path.resolve()
    root = work_dir.resolve()
    # 前缀校验：字符串拼接在 Windows 反斜杠路径下会误判越界，统一用 is_relative_to
    if resolved != root and not resolved.is_relative_to(root):
        raise BadRequestError("非法的文件标识符")
    return path


# ─────────── 附件内容去重（需求 0200） ───────────
#
# 背景：上传一律生成新 uuid key，文档里「替换图片」= 重新上传，于是同内容文件
# 会以不同 key 反复落盘；而附件体检的孤儿判定要求「无 FileOwner」（保护表格
# image / attachment 字段的附件），导致被替换掉的旧文件既不算孤儿也无人引用。
#
# 这里只做「同内容复用已有 key」：不引入内容寻址存储、不改表结构，哈希现算。

# 单次上传最多比对多少个同 size 候选；超过则放弃去重直接新建，避免大工作区 IO 抖动
CONTENT_DEDUP_MAX_CANDIDATES = 50

# 0 字节文件无区分度，不参与去重（否则所有空文件会被合并成一份）
CONTENT_DEDUP_MIN_BYTES = 1


def sha256_of_file(path: Path) -> str:
    """按块计算文件 SHA-256（大文件不整读进内存）."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def find_duplicate_key(
    db: Session,
    workspace_id: int,
    data: bytes,
    *,
    table_id: int | None = None,
    row_id: int | None = None,
    document_id: int | None = None,
) -> tuple[str, str] | None:
    """在**本工作区**目录里查找与 ``data`` 内容完全相同、且归属上下文一致的已有文件.

    Returns:
        ``(file_key, sha256)``：命中；``None``：未命中或不值得比对。

    口径（需求 0200 C2/C7）：
    - 只在同 ``size`` 的候选里比对（不同大小不可能相同）；
    - 候选数超过 ``CONTENT_DEDUP_MAX_CANDIDATES`` 直接放弃，宁慢不误；
    - 空文件不参与（``CONTENT_DEDUP_MIN_BYTES``）；
    - 查找范围限定本工作区目录，绝不跨工作区复用（避免越权读别人文件）；
    - **归属上下文必须完全一致才复用**：``files_fileowner`` 是下载 / 删除的权限判定
      依据，把「属于 A 行 / A 文档」的文件复用给「B 行 / B 文档」会让权限按错误宿主
      校验（行级过滤表上的两行附件会被合并成一份），因此宁可多存一份也不改写归属。
    """
    size = len(data)
    if size < CONTENT_DEDUP_MIN_BYTES:
        return None
    directory = settings.UPLOAD_DIR / str(workspace_id)
    if not directory.is_dir():
        return None
    candidates = [path for path in directory.iterdir() if path.is_file() and path.stat().st_size == size]
    if not candidates or len(candidates) > CONTENT_DEDUP_MAX_CANDIDATES:
        return None
    target = hashlib.sha256(data).hexdigest()
    for path in sorted(candidates, key=lambda p: p.name):
        try:
            if sha256_of_file(path) != target:
                continue
        except OSError:  # pragma: no cover - 读失败就当未命中
            continue
        owner = owner_of(db, path.name)
        if owner is None or owner.workspace_id != workspace_id:
            continue
        if (owner.table_id, owner.row_id, owner.document_id) != (table_id, row_id, document_id):
            continue
        return path.name, target
    return None


def forget_owner(db: Session, file_key: str) -> None:
    row = owner_of(db, file_key)
    if row is not None:
        db.delete(row)
        db.commit()


def remove_workspace_file(workspace_id: int, file_key: str) -> bool:
    """删除工作区上传目录中的文件（非法 key / 已不存在 / 占用时返回 False，不抛错）."""
    try:
        path = resolve_workspace_file(workspace_id, file_key)
    except BadRequestError:
        return False
    if not path.is_file():
        return False
    try:
        path.unlink()
    except OSError:  # pragma: no cover - 文件被占用时保留，交由后续清理
        return False
    return True


def assert_can_access(db: Session, *, workspace_id: int, file_key: str, user: User) -> None:
    """按归属校验访问权；无归属记录时视为工作区级文件（调用方已校验成员身份）."""
    owner = owner_of(db, file_key)
    if owner is None or owner.workspace_id != workspace_id:
        return

    if owner.table_id is not None:
        from cndb.plugins.tables.services.core.access import TableAction, get_table_or_404
        from cndb.plugins.tables.services.core.records import get_row

        table = get_table_or_404(owner.table_id, workspace_id, db, user=user, action=TableAction.READ)
        if owner.row_id is not None:
            # 行级过滤挡掉的行，其附件同样不可读（所有者/超管按 row_filters_bypass 豁免）
            row = get_row(db.get_bind(), table, owner.row_id, db=db, user=user)
            if row is None:
                raise NotFoundError("附件不存在或已被清理")
        return

    if owner.document_id is not None:
        from cndb.plugins.documents.services import visibility

        visibility.get_visible_document_or_404(db, workspace_id, owner.document_id, user)
        return

    # 仅有工作区归属：成员身份已由调用方校验
    return


def assert_can_attach_table(db: Session, *, table_id: int, workspace_id: int, user: User) -> Any:
    """上传到某张表时的前置校验（需要可写该表的数据）."""
    from cndb.plugins.tables.services.core.access import TableAction, get_table_or_404

    return get_table_or_404(table_id, workspace_id, db, user=user, action=TableAction.EDIT_RECORDS)


def assert_can_attach_document(db: Session, *, document_id: int, workspace_id: int, user: User) -> Any:
    """上传到某份文档时的前置校验（可见 + 可直接写内容）.

    已发布文档的查看者走"修改申请"流程（保存转 202），而上传附件没有对应的申请形态，
    因此这里要求"可直接写"：创建者 / 工作区编辑者+ / 所有者。
    未发布文档对普通成员不可见，可见性校验会先行 404。
    """
    from cndb.plugins.documents.services import visibility
    from cndb.plugins.workspaces.models import Workspace, WorkspaceRole
    from cndb.plugins.workspaces.permissions import workspace_data_role

    doc = visibility.get_visible_document_or_404(db, workspace_id, document_id, user)
    if doc.created_by_id == user.id:
        return doc
    if visibility.is_document_admin(db, workspace_id, user):
        return doc
    ws = db.get(Workspace, workspace_id)
    if ws is not None and workspace_data_role(user, ws, db) in (WorkspaceRole.OWNER, WorkspaceRole.EDITOR):
        return doc
    raise PermissionDeniedError("无权向该文档上传附件（只读或需走修改申请）")


__all__ = [
    "CONTENT_DEDUP_MAX_CANDIDATES",
    "CONTENT_DEDUP_MIN_BYTES",
    "assert_can_access",
    "assert_can_attach_document",
    "assert_can_attach_table",
    "find_duplicate_key",
    "forget_owner",
    "owner_of",
    "record_owner",
    "remove_workspace_file",
    "resolve_workspace_file",
    "sha256_of_file",
]
