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


# ══════════════════════════════════════════════════════════════
# repair: tables.indexes（ADR 0219 P1）
# ══════════════════════════════════════════════════════════════


class TestRepairTablesIndexes:
    """索引诊断任务 —— dry-run 只读、write 清孤儿、体量字段诚实。

    孤儿索引 = 引用了**已不存在的列**的索引。它在 SQLite 下会让后续 INSERT 直接
    失败（不是「不生效」），所以要能被发现并清理。
    """

    def test_dry_run_reports_without_dropping(self, ops_db) -> None:
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        engine = ops_db.get_bind()
        with engine.begin() as conn:
            conn.exec_driver_sql(
                f'CREATE INDEX "ix_{table.db_table_name}_match_abc12345" ON "{table.db_table_name}" ("id")'
            )

        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))

        assert payload["dry_run"] is True
        assert payload["scanned_tables"] >= 1
        assert payload["dropped"] == []
        entry = next(item for item in payload["tables"] if item["table"] == table.db_table_name)
        names = {idx["name"] for idx in entry["indexes"]}
        assert f"ix_{table.db_table_name}_match_abc12345" in names

    def test_index_metadata_is_classified(self, ops_db) -> None:
        """来源分类让运维能分辨「读路径索引」与「写路径索引」。"""
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        engine = ops_db.get_bind()
        with engine.begin() as conn:
            conn.exec_driver_sql(
                f'CREATE INDEX "ix_{table.db_table_name}_match_aaaabbbb" ON "{table.db_table_name}" ("id")'
            )
            conn.exec_driver_sql(
                f'CREATE INDEX "ix_{table.db_table_name}_sort_9_ccccdddd" ON "{table.db_table_name}" ("id")'
            )

        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))
        entry = next(item for item in payload["tables"] if item["table"] == table.db_table_name)
        by_name = {idx["name"]: idx for idx in entry["indexes"]}
        assert by_name[f"ix_{table.db_table_name}_match_aaaabbbb"]["source"] == "match_keys"
        assert by_name[f"ix_{table.db_table_name}_sort_9_ccccdddd"]["source"] == "sort"

    def test_orphan_detection_logic(self) -> None:
        """孤儿判定本身：索引列不在表的列集合里就算孤儿.

        SQLite 在实践中几乎不会留下真孤儿（``ALTER TABLE DROP COLUMN`` 遇到引用
        该列的索引会直接报错，而不是留下坏索引），所以这里直接测判定逻辑，
        不去伪造 ``sqlite_master`` —— 伪造出来的状态在生产中不存在，
        测它就等于测一个假场景。
        """
        from cndb.cli.ops.tasks.repair import _orphan_columns

        assert _orphan_columns(["a", "b"], {"a", "b"}) == []
        assert _orphan_columns(["a", "gone"], {"a", "b"}) == ["gone"]

    def test_orphan_index_is_reported_and_dropped(self, ops_db, monkeypatch) -> None:
        """发现孤儿 → dry-run 只报告；--write 时清掉.

        通过 patch 让「物理列集合」少一列来模拟孤儿（真实发生的场景是旧版本遗留：
        历史 ``drop_column`` 没清索引时，某些 SQLite 版本会容忍并留下坏索引）。
        """
        from cndb.cli.ops.tasks import repair as repair_module
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        engine = ops_db.get_bind()
        index_name = f"ix_{table.db_table_name}_legacy_bad"
        with engine.begin() as conn:
            conn.exec_driver_sql(f'ALTER TABLE "{table.db_table_name}" ADD COLUMN "legacy_col" TEXT')
            conn.exec_driver_sql(f'CREATE INDEX "{index_name}" ON "{table.db_table_name}" ("legacy_col")')

        # 模拟「该列在元数据里已不存在」：让列集合里剔掉 legacy_col
        real_orphan_columns = repair_module._orphan_columns
        monkeypatch.setattr(
            repair_module,
            "_orphan_columns",
            lambda cols, existing: real_orphan_columns(cols, existing - {"legacy_col"}),
        )

        dry = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))
        entry = next(item for item in dry["tables"] if item["table"] == table.db_table_name)
        orphan = next(idx for idx in entry["indexes"] if idx["name"] == index_name)
        assert orphan["orphan"] is True
        assert orphan["orphan_columns"] == ["legacy_col"]
        assert dry["orphan_indexes"] >= 1
        assert dry["dropped"] == []

        applied = repair_tables_indexes(_ctx(ops_db, stage="repair", write=True))
        assert index_name in applied["dropped"]
        with engine.begin() as conn:
            remaining = {
                r[0]
                for r in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
                )
            }
        assert index_name not in remaining

    def test_bytes_field_is_honest_about_availability(self, ops_db) -> None:
        """`dbstat` 不可用时给 None + estimated=True，不猜数字。"""
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))
        assert "dbstat_available" in payload
        for item in payload["tables"]:
            for idx in item.get("indexes", []):
                if payload["dbstat_available"]:
                    assert "bytes" in idx
                else:
                    assert idx["bytes"] is None
                    assert idx["estimated"] is True

    def test_scope_narrows_tables(self, ops_db) -> None:
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False, workspace=ws.id, table=table.id))
        assert [item["table"] for item in payload["tables"]] == [table.db_table_name]

    def test_summary_says_how_to_clean(self, ops_db) -> None:
        """dry-run 摘要要给出下一步动作，否则运维不知道 orphan 怎么处理。"""
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))
        assert "dry-run" in payload["summary"]

    def test_table_reflection_error_is_reported_not_raised(self, ops_db, monkeypatch) -> None:
        """单表反射失败只记一条 error，不让整次运维任务崩掉."""
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)

        class _BrokenInspector:
            def get_columns(self, _name):
                raise RuntimeError("反射失败")

            def get_indexes(self, _name):
                raise RuntimeError("反射失败")

        monkeypatch.setattr("sqlalchemy.inspect", lambda _engine: _BrokenInspector())

        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))
        entry = next(item for item in payload["tables"] if item["table"] == table.db_table_name)
        assert "error" in entry
        assert payload["orphan_indexes"] == 0

    def test_dbstat_unavailable_falls_back_to_estimated(self, ops_db, monkeypatch) -> None:
        """`dbstat` 未编译时给 None + estimated，不猜字节数."""
        import cndb.cli.ops.tasks.repair as repair_module

        monkeypatch.setattr(repair_module, "_dbstat_available", lambda _engine: False)
        ws = _workspace(ops_db)
        _table(ops_db, ws)
        payload = repair_module.repair_tables_indexes(_ctx(ops_db, stage="repair", write=False))
        assert payload["dbstat_available"] is False
        for item in payload["tables"]:
            for idx in item.get("indexes", []):
                assert idx["bytes"] is None
                assert idx["estimated"] is True

    def test_drop_failure_is_logged_not_raised(self, ops_db, monkeypatch) -> None:
        """单个索引清理失败不能中断整批（其余孤儿仍要清）."""
        import cndb.cli.ops.tasks.repair as repair_module
        from cndb.cli.ops.tasks.repair import repair_tables_indexes

        ws = _workspace(ops_db)
        table = _table(ops_db, ws)
        engine = ops_db.get_bind()
        index_name = f"ix_{table.db_table_name}_legacy_bad2"
        with engine.begin() as conn:
            conn.exec_driver_sql(f'ALTER TABLE "{table.db_table_name}" ADD COLUMN "legacy_col2" TEXT')
            conn.exec_driver_sql(f'CREATE INDEX "{index_name}" ON "{table.db_table_name}" ("legacy_col2")')

        real = repair_module._orphan_columns
        monkeypatch.setattr(repair_module, "_orphan_columns", lambda c, e: real(c, e - {"legacy_col2"}))
        # 让 DROP 抛错（模拟权限 / 锁）
        real_begin = engine.begin

        class _FailingCtx:
            def __enter__(self):
                raise RuntimeError("drop 失败")

            def __exit__(self, *exc):
                return False

        def _failing_begin():
            return _FailingCtx()

        monkeypatch.setattr(engine, "begin", _failing_begin)
        payload = repair_tables_indexes(_ctx(ops_db, stage="repair", write=True))
        assert payload["dropped"] == []
        monkeypatch.setattr(engine, "begin", real_begin)

    def test_dbstat_helpers_degrade_on_error(self, ops_db) -> None:
        """`dbstat` 查询失败时返回 False / None，不抛."""
        import cndb.cli.ops.tasks.repair as repair_module

        class _BadEngine:
            def connect(self):
                raise RuntimeError("连不上")

        assert repair_module._dbstat_available(_BadEngine()) is False
        assert repair_module._index_bytes(_BadEngine(), "ix_x") is None
