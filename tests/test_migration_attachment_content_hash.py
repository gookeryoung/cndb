"""迁移 c9d8e7f6a5b4（attachment_content_hash）回归测试（ADR 0201 C1/C2 / H13）.

本迁移为 `files_fileowner` 补两列内容指纹。约束与既有迁移同类：

- 幂等：create_all 时代旧库可能已含这些列（全量建库后 stamp 回旧版重放）；
- 存量零迁移：旧行 `content_hash` 读出为 NULL（「未计算」），行为与升级前一致；
- downgrade 可还原：逆序删索引与列；
- **索引非唯一**：同内容多份是合法状态（ADR 0201 D2 / I2）。
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

from alembic import command

from cndb.core.migrations import _build_config, upgrade_to_head

PRE_REVISION = "a7b8c9d0e1f2"  # 本迁移之前的 head（ADR 0188 P0-P2）
NEW_COLUMNS = {"content_hash", "content_hash_algo"}
INDEX_NAME = "ix_files_fileowner_ws_content_hash"


def _columns(db_path: Path, table: str) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}  # nosec B608 - 测试内部常量表名
    finally:
        conn.close()


def _indexes(db_path: Path, table: str) -> dict[str, bool]:
    """返回 {索引名: 是否唯一}."""
    conn = sqlite3.connect(str(db_path))
    try:
        rows = conn.execute(f"PRAGMA index_list({table})").fetchall()  # nosec B608
    finally:
        conn.close()
    # PRAGMA index_list 列：seq / name / unique / origin / partial
    return {str(row[1]): bool(row[2]) for row in rows}


def test_upgrade_adds_hash_columns_and_non_unique_index(tmp_path: Path) -> None:
    """升级后两列存在，索引非唯一，且存量行读出为空."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    command.upgrade(_build_config(url), PRE_REVISION)
    assert not NEW_COLUMNS & _columns(db_path, "files_fileowner")

    # 旧行（升级前写入）：验证升级后读出 NULL
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("INSERT INTO files_fileowner (file_key, workspace_id) VALUES ('legacy.png', 1)")
        conn.commit()
    finally:
        conn.close()

    upgrade_to_head(url)

    assert _columns(db_path, "files_fileowner") >= NEW_COLUMNS
    indexes = _indexes(db_path, "files_fileowner")
    assert INDEX_NAME in indexes
    # 同内容多份合法 → 绝不能是唯一索引
    assert indexes[INDEX_NAME] is False

    conn = sqlite3.connect(str(db_path))
    try:
        row = conn.execute(
            "SELECT content_hash, content_hash_algo FROM files_fileowner WHERE file_key = 'legacy.png'"
        ).fetchone()
    finally:
        conn.close()
    assert row[0] is None
    assert row[1] == "sha256"


def test_upgrade_is_idempotent_when_columns_already_exist(tmp_path: Path) -> None:
    """列已存在（create_all 建库后 stamp 回旧版）时重放不报错."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    command.upgrade(_build_config(url), "head")
    assert _columns(db_path, "files_fileowner") >= NEW_COLUMNS

    # 回退版本戳但不删列，模拟「schema 已有列、alembic_version 落后」
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("UPDATE alembic_version SET version_num = :v", {"v": PRE_REVISION})
        conn.commit()
    finally:
        conn.close()

    upgrade_to_head(url)  # 重放迁移：列已存在必须跳过
    assert _columns(db_path, "files_fileowner") >= NEW_COLUMNS


def test_downgrade_removes_columns_and_index(tmp_path: Path) -> None:
    """downgrade 可还原：删索引与两列."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    command.upgrade(_build_config(url), "head")
    command.downgrade(_build_config(url), PRE_REVISION)

    columns = _columns(db_path, "files_fileowner")
    assert "content_hash" not in columns
    assert "content_hash_algo" not in columns
    assert INDEX_NAME not in _indexes(db_path, "files_fileowner")
