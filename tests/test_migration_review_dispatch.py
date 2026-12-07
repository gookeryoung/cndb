"""迁移回归：d4964118e486（add_review_dispatch_columns，ADR 0229 P1/P2）.

三张表补列，全部可空或带默认（H13 存量零迁移）：

- `change_requests_changerequest` / `documents_changerequest`：assignee_id / assigned_by_id /
  assigned_at / priority / due_at
- `documents_document`：maintainer_id / review_cycle_days / last_reviewed_at

钉住三件事：
1. upgrade 后列存在（含 `priority` 的 `normal` 默认值）；
2. upgrade 幂等（列已存在时跳过，不报 duplicate column）；
3. downgrade 后列消失（H75：drop 迁移可回退）。
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

from alembic import command
from alembic.script import ScriptDirectory

from cndb.core.migrations import _build_config

REVISION = "d4964118e486"
PREVIOUS = "7c1d2e3f4a5b"

CR_TABLE = "change_requests_changerequest"
DCR_TABLE = "documents_changerequest"
DOC_TABLE = "documents_document"

CR_COLUMNS = {"assignee_id", "assigned_by_id", "assigned_at", "priority", "due_at"}
DOC_COLUMNS = {"maintainer_id", "review_cycle_days", "last_reviewed_at"}


def _columns(db_path: Path, table: str) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}  # nosec B608 - 测试内部常量表名
    finally:
        conn.close()


def _upgrade(url: str, revision: str) -> None:
    command.upgrade(_build_config(url), revision)


def _downgrade(url: str, revision: str) -> None:
    command.downgrade(_build_config(url), revision)


def test_revision_is_in_chain() -> None:
    """迁移必须在 alembic 链上且 down_revision 指向上一版（防止断裂 / 双 head）。"""
    cfg = _build_config("sqlite:///:memory:")
    script = ScriptDirectory.from_config(cfg)
    revision = script.get_revision(REVISION)
    assert revision is not None
    assert revision.down_revision == PREVIOUS
    # 只有一个 head
    assert len(script.get_heads()) == 1


def test_upgrade_adds_columns_and_downgrade_removes(tmp_path: Path) -> None:
    db_path = tmp_path / "review.db"
    url = f"sqlite:///{db_path.as_posix()}"

    _upgrade(url, PREVIOUS)
    for table, columns in ((CR_TABLE, CR_COLUMNS), (DCR_TABLE, CR_COLUMNS), (DOC_TABLE, DOC_COLUMNS)):
        assert not (columns & _columns(db_path, table)), f"{table} 升级前不应有这些列"

    _upgrade(url, REVISION)
    for table, columns in ((CR_TABLE, CR_COLUMNS), (DCR_TABLE, CR_COLUMNS), (DOC_TABLE, DOC_COLUMNS)):
        assert columns <= _columns(db_path, table), f"{table} 升级后缺列"

    # priority 的默认值必须真的落库（旧行读出 normal，而不是空串）
    conn = sqlite3.connect(str(db_path))
    try:
        default = next(
            row[4]
            for row in conn.execute(f"PRAGMA table_info({CR_TABLE})").fetchall()
            if row[1] == "priority"  # nosec B608
        )
    finally:
        conn.close()
    # SQLite 的 PRAGMA 把 server_default 原样返回（带引号）
    assert default.strip("'\"") == "normal"

    _downgrade(url, PREVIOUS)
    for table, columns in ((CR_TABLE, CR_COLUMNS), (DCR_TABLE, CR_COLUMNS), (DOC_TABLE, DOC_COLUMNS)):
        assert not (columns & _columns(db_path, table)), f"{table} 降级后仍残留新列"


def test_upgrade_is_idempotent_when_columns_preexist(tmp_path: Path) -> None:
    """create_all 时代旧库已含这些列 → 再 upgrade 不报 duplicate column."""
    db_path = tmp_path / "preexisting.db"
    url = f"sqlite:///{db_path.as_posix()}"
    _upgrade(url, PREVIOUS)
    # 手工补两列，模拟 ORM create_all 已建过
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(f"ALTER TABLE {CR_TABLE} ADD COLUMN assignee_id INTEGER")  # nosec B608
        conn.execute(f"ALTER TABLE {DOC_TABLE} ADD COLUMN maintainer_id INTEGER")  # nosec B608
        conn.commit()
    finally:
        conn.close()

    _upgrade(url, REVISION)  # 不抛异常即通过

    assert _columns(db_path, CR_TABLE) >= CR_COLUMNS
    assert _columns(db_path, DOC_TABLE) >= DOC_COLUMNS
