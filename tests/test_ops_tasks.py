"""``cndb ops`` 各阶段任务的行为测试（需求 0205）：check / clean / repair / views.

重点覆盖「参数整形 + 调用既有 service + 报告摘要」这一层 —— 业务判定在
``plugins/**/services`` 已各有专测，这里只钉住运维入口的语义（dry-run / apply /
范围解析 / 跳过）。
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from cndb.cli.ops.registry import SkipTask, TaskContext
from cndb.core.config import settings


@pytest.fixture
def ops_db(tmp_path: Path, monkeypatch) -> Session:
    from cndb.cli.ops.session import _import_all_plugin_models
    from cndb.models.base import Base

    _import_all_plugin_models()
    db_path = tmp_path / "ops_tasks.db"
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite:///{db_path}")
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    session = sessionmaker(autocommit=False, autoflush=False, bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _ctx(db: Session, *, stage: str = "check", write: bool = False, **options: Any) -> TaskContext:
    base: dict[str, Any] = {
        "stage": stage,
        "write": write,
        "workspace": None,
        "table": None,
        "table_id": None,
        "days": None,
        "limit": None,
        "force": False,
        "batch_size": None,
        "apply": False,
        "dry_run": False,
        "fix": False,
        "yes": False,
        "json": True,
        "fail_on": "none",
        "workspace_id": None,
        "job_id": None,
        "user": None,
        "action": None,
        "status": None,
    }
    base.update(options)
    return TaskContext(db=db, args=argparse.Namespace(**base))


def _workspace(db: Session, name: str = "运维工作区") -> Any:
    from cndb.plugins.workspaces.models import Workspace

    ws = Workspace(name=name)
    db.add(ws)
    db.commit()
    db.refresh(ws)
    return ws


def _table(db: Session, ws: Any, name: str = "明细") -> Any:
    from cndb.plugins.tables.models import DataTable
    from cndb.plugins.tables.services.core import ddl

    table = DataTable(workspace_id=ws.id, name=name)
    table.ensure_db_name()
    db.add(table)
    db.commit()
    db.refresh(table)
    ddl.create_table(db.get_bind(), table)  # doctor 会反射物理表，必须真建
    return table


# ══════════════════════════════════════════════════════════════
# check
# ══════════════════════════════════════════════════════════════


class TestCheckDocumentsStorage:
    def test_reports_orphans_without_deleting(self, ops_db, tmp_path, monkeypatch):
        from cndb.cli.ops.tasks.check import check_documents_storage
        from cndb.plugins.documents.services import storage

        root = tmp_path / "docs"
        (root / "9").mkdir(parents=True)
        orphan = root / "9" / "v1.md.gz"
        orphan.write_bytes(b"orphan")
        monkeypatch.setattr(storage.content_service, "_DOCS_DIR", root, raising=False)

        payload = check_documents_storage(_ctx(ops_db))
        assert payload["dry_run"] is True
        assert orphan.is_file(), "体检不得删文件"
        assert "孤儿" in payload["summary"]


class TestCheckDocumentsFts:
    def test_skips_when_fts_not_initialized(self, ops_db):
        from cndb.cli.ops.tasks.check import check_documents_fts

        with pytest.raises(SkipTask, match="FTS 索引尚未初始化"):
            check_documents_fts(_ctx(ops_db))

    def test_reports_consistency_when_initialized(self, ops_db):
        from sqlalchemy import text

        from cndb.cli.ops.tasks.check import check_documents_fts
        from cndb.plugins.documents.services.search import ensure_fts_schema

        ensure_fts_schema(ops_db)
        payload = check_documents_fts(_ctx(ops_db))
        assert payload["dry_run"] is True
        assert payload["consistent"] is True
        assert "一致" in payload["summary"]
        _ = ops_db.execute(text("select 1"))


class TestCheckTablesTrash:
    def test_counts_expired_without_deleting(self, ops_db):
        from cndb.cli.ops.tasks.check import check_tables_trash

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = check_tables_trash(_ctx(ops_db, days=30))
        assert payload["dry_run"] is True
        assert payload["days"] == 30
        assert "到期 0 行" in payload["summary"]


class TestCheckTablesDoctor:
    def test_scoped_by_workspace_name(self, ops_db):
        from cndb.cli.ops.tasks.check import check_tables_doctor

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = check_tables_doctor(_ctx(ops_db, workspace="运维工作区"))
        assert payload["tables_scanned"] == 1
        assert payload["fix"] is False


# ══════════════════════════════════════════════════════════════
# clean
# ══════════════════════════════════════════════════════════════


class TestCleanDocumentsStorage:
    def test_apply_deletes_orphans(self, ops_db, tmp_path, monkeypatch):
        from cndb.cli.ops.tasks.clean import clean_documents_storage
        from cndb.plugins.documents.services import storage

        root = tmp_path / "docs"
        (root / "9").mkdir(parents=True)
        orphan = root / "9" / "v1.md.gz"
        orphan.write_bytes(b"orphan")
        monkeypatch.setattr(storage.content_service, "_DOCS_DIR", root, raising=False)

        dry = clean_documents_storage(_ctx(ops_db, stage="clean", write=False))
        assert dry["dry_run"] is True
        assert orphan.is_file()

        real = clean_documents_storage(_ctx(ops_db, stage="clean", write=True))
        assert real["removed_files"] == 1
        assert not orphan.exists()


class TestCleanTablesTrash:
    def test_dry_run_vs_apply(self, ops_db):
        from cndb.cli.ops.tasks.clean import clean_tables_trash

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        dry = clean_tables_trash(_ctx(ops_db, stage="clean", write=False, days=30))
        assert dry["dry_run"] is True
        assert "未删除" in dry["summary"]

        real = clean_tables_trash(_ctx(ops_db, stage="clean", write=True, days=30))
        assert real["dry_run"] is False
        assert "已清理" in real["summary"]

    def test_scope_by_workspace(self, ops_db):
        from cndb.cli.ops.tasks.clean import clean_tables_trash

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        payload = clean_tables_trash(
            _ctx(ops_db, stage="clean", write=False, days=30, workspace=str(ws.id), table=str(table.id))
        )
        assert payload["dry_run"] is True


class TestCleanTablesAudit:
    def test_dry_run_and_apply(self, ops_db):
        from cndb.cli.ops.tasks.clean import clean_tables_audit

        dry = clean_tables_audit(_ctx(ops_db, stage="clean", write=False, days=180))
        assert dry["dry_run"] is True
        assert "dry-run" in dry["summary"]

        real = clean_tables_audit(_ctx(ops_db, stage="clean", write=True, days=180))
        assert real["dry_run"] is False
        assert "已删除" in real["summary"]

    def test_retention_disabled_message(self, ops_db):
        from cndb.cli.ops.tasks.clean import clean_tables_audit

        payload = clean_tables_audit(_ctx(ops_db, stage="clean", write=False, days=0))
        assert "保留期已关闭" in payload["summary"]


# ══════════════════════════════════════════════════════════════
# repair
# ══════════════════════════════════════════════════════════════


class TestRepairDocumentsFts:
    def test_dry_run_counts_would_rebuild(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_documents_fts
        from cndb.plugins.documents.services.search import ensure_fts_schema

        ensure_fts_schema(ops_db)
        payload = repair_documents_fts(_ctx(ops_db, stage="repair", write=False))
        assert payload["dry_run"] is True
        assert "would_rebuild" in payload

    def test_apply_rebuilds(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_documents_fts

        payload = repair_documents_fts(_ctx(ops_db, stage="repair", write=True))
        assert payload["dry_run"] is False
        assert payload["rebuilt"] == 0


class TestRepairTablesDoctor:
    def test_dry_run_is_read_only(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_tables_doctor

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = repair_tables_doctor(_ctx(ops_db, stage="repair", write=False))
        assert payload["dry_run"] is True
        assert payload["fix"] is False

    def test_apply_sets_fix(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_tables_doctor

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = repair_tables_doctor(_ctx(ops_db, stage="repair", write=True))
        assert payload["fix"] is True
        assert "修复" in payload["summary"]


class TestRepairTablesLookup:
    def test_dry_run_lists_tables_with_lookup(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_tables_lookup
        from cndb.plugins.tables.models import DataField

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        ops_db.add(DataField(table_id=table.id, name="查找", field_type="lookup", db_column_name="_lk_x", order=0))
        ops_db.commit()

        payload = repair_tables_lookup(_ctx(ops_db, stage="repair", write=False))
        assert payload["dry_run"] is True
        assert payload["processed_tables"] == 1

    def test_apply_backfills(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_tables_lookup

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = repair_tables_lookup(_ctx(ops_db, stage="repair", write=True))
        assert payload["dry_run"] is False
        assert payload["failures"] == 0


class TestRepairFilesHash:
    def test_dry_run_reports_pending(self, ops_db):
        from cndb.cli.ops.tasks.repair import repair_files_hash
        from cndb.plugins.files.models import FileOwner

        ws = _workspace(ops_db)
        ops_db.add(FileOwner(workspace_id=ws.id, file_key="a.png"))
        ops_db.commit()

        payload = repair_files_hash(_ctx(ops_db, stage="repair", write=False))
        assert payload["dry_run"] is True
        assert payload["scanned"] == 1


# ══════════════════════════════════════════════════════════════
# views（孤儿视图：需要 --workspace）
# ══════════════════════════════════════════════════════════════


class TestOrphanViews:
    def _orphan(self, db: Session) -> tuple[Any, Any]:
        from cndb.plugins.tables.models import DataView, ViewVisibility

        ws = _workspace(db, "视图工作区")
        table = _table(db, ws)
        view = DataView(
            table_id=table.id,
            name="离职视角",
            visibility=ViewVisibility.PRIVATE,
            owner_id=None,
            scope_key=0,
        )
        db.add(view)
        db.commit()
        return ws, view

    def test_check_requires_workspace(self, ops_db):
        from cndb.cli.ops.tasks.views import check_workspace_orphan_views

        with pytest.raises(SkipTask, match="--workspace"):
            check_workspace_orphan_views(_ctx(ops_db, stage="check", write=False))

    def test_check_lists_orphans(self, ops_db):
        from cndb.cli.ops.tasks.views import check_workspace_orphan_views

        ws, view = self._orphan(ops_db)
        payload = check_workspace_orphan_views(_ctx(ops_db, stage="check", write=False, workspace=str(ws.id)))
        assert payload["dry_run"] is True
        assert [item["id"] for item in payload["orphans"]] == [view.id]
        assert ops_db.get(type(view), view.id) is not None, "体检不得删"

    def test_clean_dry_run_keeps_rows(self, ops_db):
        from cndb.cli.ops.tasks.views import clean_workspace_orphan_views

        ws, view = self._orphan(ops_db)
        payload = clean_workspace_orphan_views(_ctx(ops_db, stage="clean", write=False, workspace=str(ws.id)))
        assert payload["dry_run"] is True
        assert payload["removed"] == []
        assert ops_db.get(type(view), view.id) is not None

    def test_clean_apply_deletes(self, ops_db):
        from cndb.cli.ops.tasks.views import clean_workspace_orphan_views

        ws, view = self._orphan(ops_db)
        payload = clean_workspace_orphan_views(_ctx(ops_db, stage="clean", write=True, workspace=str(ws.id)))
        assert payload["removed"] == [view.id]
        assert ops_db.get(type(view), view.id) is None

    def test_table_scope_by_name(self, ops_db):
        from cndb.cli.ops.tasks.views import check_workspace_orphan_views

        _ws, _view = self._orphan(ops_db)
        payload = check_workspace_orphan_views(
            _ctx(ops_db, stage="check", write=False, workspace="视图工作区", table="明细")
        )
        assert len(payload["orphans"]) == 1

    def test_missing_table_name_exits(self, ops_db):
        from cndb.cli.ops.tasks.views import check_workspace_orphan_views

        ws, _view = self._orphan(ops_db)
        with pytest.raises(SystemExit, match="不存在数据表名称"):
            check_workspace_orphan_views(_ctx(ops_db, stage="check", write=False, workspace=str(ws.id), table="没有"))


class TestDatabaseOptimize:
    """`database.optimize`（2026-12-05 性能批次）：optimize + WAL 截断，幂等。

    WAL 会随写入膨胀（本地实测 2.4 MB 主库曾带 683 KB WAL），而 ``PRAGMA optimize``
    要扫索引统计、不适合放在请求路径或每次启动 —— 两者都是「按天跑一次」的运维动作。
    """

    def test_dry_run_reports_without_writing(self, ops_db: Session) -> None:
        from cndb.cli.ops.tasks.repair import repair_database_optimize

        report = repair_database_optimize(_ctx(ops_db, stage="repair", write=False))
        assert report["dry_run"] is True
        # dry-run 必须给出体量，便于判断「要不要真跑」
        assert "db_bytes" in report and "wal_bytes" in report
        assert "dry-run" in report["summary"]

    def test_apply_optimizes_and_truncates_wal(self, ops_db: Session) -> None:
        from cndb.cli.ops.tasks.repair import repair_database_optimize

        report = repair_database_optimize(_ctx(ops_db, stage="repair", write=True))
        assert report["dry_run"] is False
        assert report["optimized"] is True
        # checkpoint 在写锁忙时会返回 False（那时摘要要说明「忙，未截断」），两者都是合法结果
        assert isinstance(report["wal_truncated"], bool)
        assert report["wal_bytes_after"] <= max(report["wal_bytes_before"], 0)
        assert report["summary"]

    def test_is_idempotent(self, ops_db: Session) -> None:
        """重复执行结果稳定（可安全放进 cron）."""
        from cndb.cli.ops.tasks.repair import repair_database_optimize

        first = repair_database_optimize(_ctx(ops_db, stage="repair", write=True))
        second = repair_database_optimize(_ctx(ops_db, stage="repair", write=True))
        assert first["optimized"] == second["optimized"] is True


class TestWalSizeBytes:
    def test_reads_sizes_for_file_db(self, tmp_path: Path) -> None:
        from cndb.core.database import wal_size_bytes

        db_path = tmp_path / "size.db"
        engine = create_engine(f"sqlite:///{db_path}")
        try:
            sizes = wal_size_bytes(engine)
        finally:
            engine.dispose()
        assert sizes["db_bytes"] >= 0
        assert sizes["wal_bytes"] >= 0

    def test_memory_db_returns_zero(self) -> None:
        from cndb.core.database import wal_size_bytes

        engine = create_engine("sqlite:///:memory:")
        try:
            assert wal_size_bytes(engine) == {"db_bytes": 0, "wal_bytes": 0}
        finally:
            engine.dispose()

    def test_non_sqlite_returns_zero(self) -> None:
        """非 SQLite 方言不该抛错（运维任务可能跑在 Postgres 上）."""
        from unittest.mock import MagicMock

        from cndb.core.database import wal_size_bytes

        engine = MagicMock()
        engine.dialect.name = "postgresql"
        assert wal_size_bytes(engine) == {"db_bytes": 0, "wal_bytes": 0}
