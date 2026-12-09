"""datasource M2：迁移 0a1b2c3d4e5f 往返测试（建表 / 幂等 / downgrade）."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from alembic import command

from cndb.core.migrations import _build_config

REVISION = "2a4c6e8f0b1d"  # 当前 head（ADR 0104：删除按标的回补水位表）
PREVIOUS = "e7f8a9b0c1d2"
SYNC_REVISION = "0a1b2c3d4e5f"
JOB_TABLE = "datasource_sync_job"
RUN_TABLE = "datasource_sync_run"
SESSION_TABLE = "datasource_session"
# ADR 0034：按标的回补水位表 + 任务标的动态来源列
ENTRANT_CURSOR_REVISION = "a9d4e8f1c2b6"
ENTRANT_CURSOR_TABLE = "datasource_entrant_cursor"
# ADR 0037：运行记录请求级进度列
RUN_PROGRESS_REVISION = "c4d5e6f7a8b9"
RUN_PROGRESS_DOWN = "a9d4e8f1c2b6"
RUN_PROGRESS_COLUMNS = {"progress_total", "progress_done", "progress_entrant"}
# ADR 0019：大模型连接（工作区级 → 个人级，当前提交基线 head 是 5e6f7a8b9c01）
LLM_CONFIG_REVISION = "5e6f7a8b9c01"
LLM_CONFIG_DOWN = "2c3d4e5f6a70"
LLM_CONFIG_TABLE = "datasource_llm_config"
USER_LLM_REVISION = "6a7b8c9d0e1f"
USER_LLM_TABLE = "datasource_user_llm_config"
# ADR 0261：移除 LLM 与 AI 能力（删两张表）
REMOVE_LLM_REVISION = "2c9f4d8a7b61"
REMOVE_LLM_DOWN = "b1643a751237"
LLM_RUN_TABLE = "llm_run"
LLM_USER_TABLE = "llm_user_config"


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


def _unique_indexes(db_path: Path, table: str) -> dict[str, int]:
    """PRAGMA index_list：索引名 → unique 标志（1=唯一索引）."""
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[1]: int(row[2]) for row in conn.execute(f"PRAGMA index_list({table})").fetchall()}  # nosec B608 - 测试内部常量
    finally:
        conn.close()


def _columns(db_path: Path, table: str) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}  # nosec B608 - 测试内部常量
    finally:
        conn.close()


class TestMigration:
    def test_upgrade_creates_tables_and_indexes(self, tmp_path: Path):
        db_path = tmp_path / "mig.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)

        tables = _tables(db_path)
        assert {JOB_TABLE, RUN_TABLE} <= tables
        assert f"ix_{JOB_TABLE}_workspace_id" in _indexes(db_path, JOB_TABLE)
        assert f"ix_{JOB_TABLE}_lease_until" in _indexes(db_path, JOB_TABLE)
        assert f"ix_{RUN_TABLE}_job_id" in _indexes(db_path, RUN_TABLE)

    def test_schema_matches_models(self, tmp_path: Path):
        from cndb.plugins.datasource.models import DatasourceSyncJob, DatasourceSyncRun

        db_path = tmp_path / "mig_model.db"
        _upgrade(f"sqlite:///{db_path}")
        assert _columns(db_path, JOB_TABLE) == {column.name for column in DatasourceSyncJob.__table__.columns}
        assert _columns(db_path, RUN_TABLE) == {column.name for column in DatasourceSyncRun.__table__.columns}

    def test_downgrade_removes_tables(self, tmp_path: Path):
        db_path = tmp_path / "mig_down.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, PREVIOUS)
        tables = _tables(db_path)
        assert JOB_TABLE not in tables
        assert RUN_TABLE not in tables

    def test_reupgrade_after_downgrade(self, tmp_path: Path):
        db_path = tmp_path / "mig_round.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, PREVIOUS)
        _upgrade(url)
        assert {JOB_TABLE, RUN_TABLE} <= _tables(db_path)

    def test_upgrade_idempotent_when_tables_exist(self, tmp_path: Path):
        """create_all 时代已建过表的库：stamp 到上一版再 upgrade，迁移跳过建表不报错."""
        from sqlalchemy import create_engine

        import cndb.core.events
        import cndb.plugins.accounts.models
        import cndb.plugins.datasource.models
        import cndb.plugins.tables.models
        import cndb.plugins.workspaces.models  # noqa: F401
        from cndb.models.base import Base

        db_path = tmp_path / "mig_idempotent.db"
        url = f"sqlite:///{db_path}"
        engine = create_engine(url)
        Base.metadata.create_all(engine)
        engine.dispose()

        command.stamp(_build_config(url), PREVIOUS)
        _upgrade(url)
        assert {JOB_TABLE, RUN_TABLE} <= _tables(db_path)


class TestSessionMigration:
    def test_upgrade_adds_session_table_and_job_columns(self, tmp_path: Path):
        db_path = tmp_path / "mig_session.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)

        assert SESSION_TABLE in _tables(db_path)
        job_columns = _columns(db_path, JOB_TABLE)
        assert {"session_id", "rate_limit_ms"} <= job_columns
        assert f"ix_{JOB_TABLE}_session_id" in _indexes(db_path, JOB_TABLE)

    def test_schema_matches_models(self, tmp_path: Path):
        from cndb.plugins.datasource.models import DatasourceSession

        db_path = tmp_path / "mig_session_model.db"
        _upgrade(f"sqlite:///{db_path}")
        assert _columns(db_path, SESSION_TABLE) == {column.name for column in DatasourceSession.__table__.columns}

    def test_downgrade_removes_session_artifacts(self, tmp_path: Path):
        db_path = tmp_path / "mig_session_down.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, SYNC_REVISION)

        assert SESSION_TABLE not in _tables(db_path)
        job_columns = _columns(db_path, JOB_TABLE)
        assert "session_id" not in job_columns
        assert "rate_limit_ms" not in job_columns

    def test_upgrade_idempotent_after_create_all(self, tmp_path: Path):
        from sqlalchemy import create_engine

        import cndb.core.events
        import cndb.plugins.accounts.models
        import cndb.plugins.datasource.models
        import cndb.plugins.tables.models
        import cndb.plugins.workspaces.models  # noqa: F401
        from cndb.models.base import Base

        db_path = tmp_path / "mig_session_idempotent.db"
        url = f"sqlite:///{db_path}"
        engine = create_engine(url)
        Base.metadata.create_all(engine)
        engine.dispose()

        command.stamp(_build_config(url), SYNC_REVISION)
        _upgrade(url)
        assert SESSION_TABLE in _tables(db_path)


class TestEntrantCursorDropMigration:
    """ADR 0104：``datasource_entrant_cursor`` 随回补能力一并 drop（drop / 重建 / 幂等）."""

    def test_head_drops_table_and_keeps_job_column(self, tmp_path: Path):
        db_path = tmp_path / "mig_entrant_cursor.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url, ENTRANT_CURSOR_REVISION)

        assert ENTRANT_CURSOR_TABLE in _tables(db_path)
        assert "entrant_source" in _columns(db_path, JOB_TABLE)

        _upgrade(url)
        assert ENTRANT_CURSOR_TABLE not in _tables(db_path)
        # 动态标的来源列仍在（仅删回补水位表）
        assert "entrant_source" in _columns(db_path, JOB_TABLE)

    def test_downgrade_recreates_empty_table(self, tmp_path: Path):
        db_path = tmp_path / "mig_entrant_cursor_down.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        assert ENTRANT_CURSOR_TABLE not in _tables(db_path)

        _downgrade(url, ENTRANT_CURSOR_REVISION)
        assert ENTRANT_CURSOR_TABLE in _tables(db_path)
        assert f"ix_{ENTRANT_CURSOR_TABLE}_job_id" in _indexes(db_path, ENTRANT_CURSOR_TABLE)
        uniques = _unique_indexes(db_path, ENTRANT_CURSOR_TABLE)
        assert uniques.get(f"uq_{ENTRANT_CURSOR_TABLE}_job_entrant") == 1

    def test_reupgrade_after_downgrade(self, tmp_path: Path):
        db_path = tmp_path / "mig_entrant_cursor_round.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url)
        _downgrade(url, ENTRANT_CURSOR_REVISION)
        _upgrade(url)
        assert ENTRANT_CURSOR_TABLE not in _tables(db_path)

    def test_upgrade_idempotent_when_table_absent(self, tmp_path: Path):
        """create_all 时代已无该表：stamp 到上一版再 upgrade，drop 跳过不报错."""
        from sqlalchemy import create_engine

        import cndb.core.events
        import cndb.plugins.accounts.models
        import cndb.plugins.datasource.models
        import cndb.plugins.tables.models
        import cndb.plugins.workspaces.models  # noqa: F401
        from cndb.models.base import Base

        db_path = tmp_path / "mig_entrant_cursor_idempotent.db"
        url = f"sqlite:///{db_path}"
        engine = create_engine(url)
        Base.metadata.create_all(engine)
        engine.dispose()

        command.stamp(_build_config(url), ENTRANT_CURSOR_REVISION)
        _upgrade(url)
        assert ENTRANT_CURSOR_TABLE not in _tables(db_path)


class TestRunProgressMigration:
    """ADR 0037 D4：运行记录进度列（加列 / downgrade / 幂等）."""

    def test_upgrade_adds_progress_columns(self, tmp_path: Path):
        db_path = tmp_path / "mig_run_progress.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url, RUN_PROGRESS_REVISION)

        assert _columns(db_path, RUN_TABLE) >= RUN_PROGRESS_COLUMNS

    def test_schema_matches_models(self, tmp_path: Path):
        from cndb.plugins.datasource.models import DatasourceSyncRun

        db_path = tmp_path / "mig_run_progress_model.db"
        _upgrade(f"sqlite:///{db_path}", RUN_PROGRESS_REVISION)
        assert _columns(db_path, RUN_TABLE) == {column.name for column in DatasourceSyncRun.__table__.columns}

    def test_downgrade_removes_progress_columns(self, tmp_path: Path):
        db_path = tmp_path / "mig_run_progress_down.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url, RUN_PROGRESS_REVISION)
        _downgrade(url, RUN_PROGRESS_DOWN)

        assert not (RUN_PROGRESS_COLUMNS & _columns(db_path, RUN_TABLE))

    def test_reupgrade_after_downgrade(self, tmp_path: Path):
        db_path = tmp_path / "mig_run_progress_round.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url, RUN_PROGRESS_REVISION)
        _downgrade(url, RUN_PROGRESS_DOWN)
        _upgrade(url, RUN_PROGRESS_REVISION)
        assert _columns(db_path, RUN_TABLE) >= RUN_PROGRESS_COLUMNS

    def test_upgrade_idempotent_after_create_all(self, tmp_path: Path):
        """create_all 时代已建过新列的库：stamp 到上一版再 upgrade，迁移跳过加列不报错."""
        from sqlalchemy import create_engine

        import cndb.core.events
        import cndb.plugins.accounts.models
        import cndb.plugins.datasource.models
        import cndb.plugins.tables.models
        import cndb.plugins.workspaces.models  # noqa: F401
        from cndb.models.base import Base

        db_path = tmp_path / "mig_run_progress_idempotent.db"
        url = f"sqlite:///{db_path}"
        engine = create_engine(url)
        Base.metadata.create_all(engine)
        engine.dispose()

        command.stamp(_build_config(url), RUN_PROGRESS_DOWN)
        _upgrade(url, RUN_PROGRESS_REVISION)
        assert _columns(db_path, RUN_TABLE) >= RUN_PROGRESS_COLUMNS


class TestRemoveLlmMigration:
    """ADR 0261：upgrade 删两张 LLM 表；downgrade 重建空表."""

    def test_upgrade_drops_llm_tables(self, tmp_path: Path):
        db_path = tmp_path / "rm_llm.db"
        _upgrade(f"sqlite:///{db_path}", REMOVE_LLM_REVISION)
        tables = _tables(db_path)
        assert LLM_RUN_TABLE not in tables
        assert LLM_USER_TABLE not in tables

    def test_downgrade_recreates_empty_tables(self, tmp_path: Path):
        db_path = tmp_path / "rm_llm_down.db"
        url = f"sqlite:///{db_path}"
        _upgrade(url, REMOVE_LLM_REVISION)
        command.downgrade(_build_config(url), REMOVE_LLM_DOWN)
        tables = _tables(db_path)
        assert LLM_RUN_TABLE in tables
        assert LLM_USER_TABLE in tables
        assert "api_key" in _columns(db_path, LLM_USER_TABLE)
        assert "prompt_tokens" in _columns(db_path, LLM_RUN_TABLE)
