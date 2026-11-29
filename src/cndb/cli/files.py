"""cndb files 子命令 —— 附件运维（内容指纹补算）.

子命令：
- rehash  为 ``content_hash`` 为空的历史附件补算 SHA-256（ADR 0201 C8）

CLI 是运维侧工具，调用者已具备服务端文件系统访问权限，等价于超级管理员。
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from sqlalchemy.orm import Session


def _get_session() -> Session:
    """按当前 settings.DATABASE_URL 打开一个 DB session（与 ``cndb docs`` 同口径）."""
    from sqlalchemy import create_engine, inspect
    from sqlalchemy.orm import sessionmaker

    # 注册全部插件模型：ORM relationship 需要 User / Team 等类同时在册，
    # 只导入 files 会触发「'User' failed to locate a name」。
    import cndb.plugins.accounts.models
    import cndb.plugins.documents.models
    import cndb.plugins.files.models
    import cndb.plugins.tables.models
    import cndb.plugins.workspaces.models  # noqa: F401
    from cndb.core.config import settings
    from cndb.core.database import register_sqlite_pragmas
    from cndb.models.base import Base

    connect_args: dict[str, Any] = {"check_same_thread": False} if "sqlite" in settings.DATABASE_URL else {}
    engine = create_engine(settings.DATABASE_URL, connect_args=connect_args, echo=settings.DEBUG)
    if "sqlite" in settings.DATABASE_URL:
        register_sqlite_pragmas(engine)
    if not inspect(engine).has_table("files_fileowner"):
        Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def cmd_rehash(args: argparse.Namespace, db: Session | None = None) -> dict[str, Any]:
    """为 ``content_hash IS NULL`` 的附件补算内容指纹（ADR 0201 C8）.

    可重入：只处理空值行，重复执行不会重算已有哈希；``--limit`` 限流便于分批跑；
    ``--force`` 重算全部（用于极端情况下纠正不一致）。文件缺失的行跳过并计入 ``missing``。
    """
    from sqlalchemy import select

    from cndb.plugins.files.models import FileOwner
    from cndb.plugins.files.services import CONTENT_HASH_ALGO, resolve_workspace_file, sha256_of_file

    owned = db is None
    db = db if db is not None else _get_session()
    try:
        stmt = select(FileOwner)
        if getattr(args, "workspace", None) is not None:
            stmt = stmt.where(FileOwner.workspace_id == int(args.workspace))
        if not getattr(args, "force", False):
            stmt = stmt.where(FileOwner.content_hash.is_(None))
        limit = getattr(args, "limit", None)
        if limit:
            stmt = stmt.limit(int(limit))
        rows = db.execute(stmt).scalars().all()

        updated = 0
        missing: list[str] = []
        failed: list[dict[str, str]] = []
        for row in rows:
            try:
                path = resolve_workspace_file(row.workspace_id, row.file_key)
            except Exception as exc:
                failed.append({"file_key": row.file_key, "reason": str(exc)})
                continue
            if not path.is_file():
                missing.append(row.file_key)
                continue
            try:
                row.content_hash = sha256_of_file(path)
                row.content_hash_algo = CONTENT_HASH_ALGO
                updated += 1
            except OSError as exc:  # pragma: no cover - 读失败只记明细
                failed.append({"file_key": row.file_key, "reason": str(exc)})
        db.commit()
        return {
            "scanned": len(rows),
            "updated": updated,
            "missing": missing,
            "missing_count": len(missing),
            "failed": failed,
            "force": bool(getattr(args, "force", False)),
        }
    finally:
        if owned:
            db.close()


def register_files_subparser(sub: Any) -> None:
    """向顶层 ArgumentParser 注册 `cndb files` 子命令组."""
    p_files = sub.add_parser("files", help="附件运维（rehash：补算内容指纹）")
    files_sub = p_files.add_subparsers(dest="files_cmd")

    p_rehash = files_sub.add_parser("rehash", help="为缺内容指纹的附件补算 SHA-256（可重入）")
    p_rehash.add_argument("--workspace", type=int, default=None, help="只处理指定工作区")
    p_rehash.add_argument("--limit", type=int, default=None, help="本次最多处理多少条（分批跑）")
    p_rehash.add_argument("--force", action="store_true", help="重算全部（含已有哈希）")
    p_rehash.add_argument("--json", action="store_true", help="以 JSON 输出报告")


def files_command(args: argparse.Namespace) -> None:
    """分发 ``cndb files <sub>``."""
    cmd = getattr(args, "files_cmd", None)
    if cmd is None:
        print("[error] 缺少 files 子命令，可用: rehash", file=sys.stderr)
        sys.exit(2)
    if cmd == "rehash":
        payload = cmd_rehash(args)
        if getattr(args, "json", False):
            print(json.dumps(payload, ensure_ascii=False, indent=2))
        else:
            print(
                f"[files rehash] 扫描 {payload['scanned']} 条，补算 {payload['updated']} 条"
                f"（文件缺失 {payload['missing_count']} 条，失败 {len(payload['failed'])} 条）"
            )
        return
    print(f"[error] 未知 files 子命令: {cmd}", file=sys.stderr)
    sys.exit(2)


__all__ = ["cmd_rehash", "files_command", "register_files_subparser"]
