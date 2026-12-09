"""数据同步下线迁移 3f7a1c9e5b20 往返测试（ADR 0264 C2 / I4）.

覆盖：upgrade 删三表与索引 / downgrade 重建当前形态 / 再 upgrade 幂等 /
``Base.metadata`` 不再含三表。
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

from alembic import command

from cndb.core.migrations import _build_config

#: 本迁移（删三表）
REVISION = "3f7a1c9e5b20"
#: 迁移前一个版本（三表仍在）
PREVIOUS = "5e2b7c9d1a34"

JOB_TABLE = "datasource_sync_job"
RUN_TABLE = "datasource_sync_run"
SESSION_TABLE = "datasource_session"
TABLES = (JOB_TABLE, RUN_TABLE, SESSION_TABLE)

JOB_INDEXES = {
    f"ix_{JOB_TABLE}_workspace_id",
    f"ix_{JOB_TABLE}_created_by",
    f"ix_{JOB_TABLE}_table_id",
    f"ix_{JOB_TABLE}_session_id",
    f"ix_{JOB_TABLE}_enabled",
    f"ix_{JOB_TABLE}_lease_until",
}
RUN_INDEXES = {f"ix_{RUN_TABLE}_job_id", f"ix_{RUN_TABLE}_status"}
SESSION_INDEXES = {f"ix_{SESSION_TABLE}_workspace_id", f"ix_{SESSION_TABLE}_created_by"}


def _upgrade(url: str, revision: str = REVISION) -> None:
    command.upgrade(_build_config(url), revision)


def _downgrade(url: str, revision: str) -> None:
    command.downgrade(_build_config(url), revision)


def _tables(db_path: Path) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    finally:
        conn.close()


def _indexes(db_path: Path, table: str) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[1] for row in conn.execute(f"PRAGMA index_list({table})").fetchall()}  # nosec B608 - 测试内部常量
    finally:
        conn.close()


def _columns(db_path: Path, table: str) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}  # nosec B608 - 测试内部常量
    finally:
        conn.close()


class TestRemoveDatasourceSyncMigration:
    def test_upgrade_drops_three_tables(self, tmp_path: Path):
        db_path = tmp_path / "drop.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url, PREVIOUS)
        assert set(TABLES) <= _tables(db_path)

        _upgrade(url)
        remaining = _tables(db_path)
        for table in TABLES:
            assert table not in remaining, table

    def test_downgrade_restores_tables_and_indexes(self, tmp_path: Path):
        db_path = tmp_path / "round.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, PREVIOUS)

        tables = _tables(db_path)
        for table in TABLES:
            assert table in tables, table
        assert _indexes(db_path, JOB_TABLE) >= JOB_INDEXES
        assert _indexes(db_path, RUN_TABLE) >= RUN_INDEXES
        assert _indexes(db_path, SESSION_TABLE) >= SESSION_INDEXES

    def test_downgrade_schema_columns(self, tmp_path: Path):
        db_path = tmp_path / "cols.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, PREVIOUS)

        # 关键列存在（不逐列穷举模型：模型已删，这里守「能装回旧数据形态」）
        assert {"id", "workspace_id", "name", "headers", "secrets"} <= _columns(db_path, SESSION_TABLE)
        assert {
            "id",
            "workspace_id",
            "name",
            "direction",
            "provider",
            "table_id",
            "request_spec",
            "push_spec",
            "cursor",
            "schedule",
            "enabled",
            "lease_owner",
            "lease_until",
        } <= _columns(db_path, JOB_TABLE)
        assert {"id", "job_id", "status", "trigger", "started_at", "detail"} <= _columns(db_path, RUN_TABLE)

    def test_reupgrade_is_idempotent(self, tmp_path: Path):
        db_path = tmp_path / "idem.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, PREVIOUS)
        _upgrade(url)
        remaining = _tables(db_path)
        for table in TABLES:
            assert table not in remaining, table

    def test_metadata_has_no_datasource_tables(self):
        """删模型后 ``Base.metadata`` 不应再有这三张表（导出 / 建库都不再产生）."""
        import cndb.core.events
        import cndb.plugins.accounts.models
        import cndb.plugins.tables.models
        import cndb.plugins.workspaces.models  # noqa: F401
        from cndb.models.base import Base

        for table in TABLES:
            assert table not in Base.metadata.tables, table
