"""``cndb ops`` 的分支补强（需求 0205 收尾）.

只补主路径测试没走到的分支：报错解析（scope）、表格渲染兜底（report）、
``--task`` 空串与未知阶段、失败隔离的 session 回滚与自有 session 关闭、
lookup 单表失败、附件指纹的三类跳过、pipeline tick 任务体。
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from cndb.cli.ops.registry import TaskContext
from cndb.core.config import settings


@pytest.fixture
def branch_db(tmp_path: Path, monkeypatch) -> Session:
    from cndb.cli.ops.session import _import_all_plugin_models
    from cndb.models.base import Base

    _import_all_plugin_models()
    db_path = tmp_path / "ops_branch.db"
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite:///{db_path}")
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    session = sessionmaker(autocommit=False, autoflush=False, bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _ctx(db: Session, *, stage: str = "repair", write: bool = True, **options: Any) -> TaskContext:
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


def _ops_args(**kwargs: Any) -> argparse.Namespace:
    base: dict[str, Any] = {
        "task": None,
        "workspace": None,
        "table": None,
        "table_id": None,
        "days": None,
        "limit": None,
        "force": False,
        "batch_size": None,
        "apply": False,
        "dry_run": False,
        "yes": False,
        "fix": False,
        "json": False,
        "fail_on": "none",
        "workspace_id": None,
        "job_id": None,
        "user": None,
        "action": None,
        "status": None,
    }
    base.update(kwargs)
    return argparse.Namespace(**base)


def _workspace(db: Session, name: str = "分支工作区") -> Any:
    from cndb.plugins.workspaces.models import Workspace

    ws = Workspace(name=name)
    db.add(ws)
    db.commit()
    db.refresh(ws)
    return ws


# ══════════════════════════════════════════════════════════════
# scope：报错分支（名称不唯一 / 表名不唯一）
# ══════════════════════════════════════════════════════════════


class TestScopeErrors:
    def test_workspace_name_not_unique_lists_ids(self, branch_db) -> None:
        from cndb.cli.ops.scope import resolve_workspace
        from cndb.plugins.workspaces.models import Workspace

        for _ in range(2):
            branch_db.add(Workspace(name="重名工作区"))
        branch_db.commit()

        with pytest.raises(SystemExit) as exc:
            resolve_workspace(branch_db, "重名工作区")
        message = str(exc.value)
        assert "不唯一" in message
        assert "id:" in message  # 提示里带上候选 id，运维不用自己再查

    def test_table_name_not_unique_lists_ids(self, branch_db) -> None:
        from cndb.cli.ops.scope import resolve_table
        from cndb.plugins.tables.models import DataTable

        ws = _workspace(branch_db)
        for _ in range(2):
            table = DataTable(workspace_id=ws.id, name="重名表")
            table.ensure_db_name()
            branch_db.add(table)
        branch_db.commit()

        with pytest.raises(SystemExit) as exc:
            resolve_table(branch_db, ws.id, "重名表")
        assert "不唯一" in str(exc.value)

    def test_resolve_workspace_id_returns_none(self, branch_db) -> None:
        from cndb.cli.ops.scope import resolve_workspace_id

        assert resolve_workspace_id(branch_db, None) is None


# ══════════════════════════════════════════════════════════════
# registry：--table 缺 --workspace、空 pattern
# ══════════════════════════════════════════════════════════════


class TestScopeNeedsWorkspace:
    def test_table_without_workspace_exits(self, branch_db) -> None:
        from cndb.cli.ops.registry import TaskContext

        ctx = TaskContext(db=branch_db, args=argparse.Namespace(workspace=None, table="明细", table_id=None))
        with pytest.raises(SystemExit, match="--table 需要同时给出 --workspace"):
            ctx.scope()


class TestSelectEmptyPattern:
    def test_blank_patterns_fall_back_to_all(self) -> None:
        from cndb.cli.ops import registry

        # "--task ''" 或 "--task ," 解析后没有任何名字 → 视作全跑，不静默跑 0 个
        assert registry.select("clean", [""]) == registry.tasks_for("clean", include_opt_in=True)
        assert registry.select("clean", [",", " "]) == registry.tasks_for("clean", include_opt_in=True)


# ══════════════════════════════════════════════════════════════
# report：兜底渲染
# ══════════════════════════════════════════════════════════════


class TestReportFallbacks:
    def _result(self, **overrides: Any) -> dict[str, Any]:
        base = {
            "name": "documents.storage",
            "stage": "check",
            "status": "ok",
            "destructive": False,
            "duration_ms": 1,
            "report": {},
        }
        base.update(overrides)
        return base

    def test_detail_without_summary_says_done(self, capsys) -> None:
        from cndb.cli.ops import report

        report.print_human("check", [self._result(report={})], _ops_args())
        assert "完成" in capsys.readouterr().out

    def test_detail_with_non_string_summary_says_done(self, capsys) -> None:
        """``summary`` 不是字符串（任务写错类型）时不得炸，退回「完成」."""
        from cndb.cli.ops import report

        report.print_human("check", [self._result(report={"summary": {"nested": 1}})], _ops_args())
        assert "完成" in capsys.readouterr().out

    def test_failed_row_prints_error_line(self, capsys) -> None:
        from cndb.cli.ops import report

        report.print_human(
            "check",
            [self._result(status="failed", error="boom")],
            _ops_args(),
        )
        out = capsys.readouterr().out
        assert "✗" in out and "失败" in out
        assert "! boom" in out

    def test_unknown_status_mark_is_question_mark(self, capsys) -> None:
        from cndb.cli.ops import report

        report.print_human("check", [self._result(status="weird")], _ops_args())
        assert "?" in capsys.readouterr().out

    def test_echo_goes_to_stderr(self, capsys) -> None:
        from cndb.cli.ops import report

        report.echo("进度")
        captured = capsys.readouterr()
        assert captured.out == ""
        assert "进度" in captured.err

    def test_no_dry_run_footer_when_applied(self, capsys) -> None:
        from cndb.cli.ops import report

        destructive = self._result(name="tables.trash", stage="clean", destructive=True)
        report.print_human("clean", [destructive], _ops_args(apply=True))
        assert "dry-run" not in capsys.readouterr().out


# ══════════════════════════════════════════════════════════════
# runner：自有 session 关闭 / 回滚
# ══════════════════════════════════════════════════════════════


class TestRunnerSessionOwnership:
    def test_closes_session_it_opened(self, monkeypatch) -> None:
        from cndb.cli.ops import registry, runner

        closed: list[bool] = []

        class _Session:
            def close(self) -> None:
                closed.append(True)

            def rollback(self) -> None:  # pragma: no cover - 本用例不触发
                pass

        monkeypatch.setattr("cndb.cli.ops.session.get_session", _Session)
        task = registry.TaskDef(name="noop", stage="check", summary="x", run=lambda _ctx: {"summary": "ok"})
        result = runner.run_task(task, _ops_args())
        assert result["status"] == "ok"
        assert closed == [True], "任务不传 db 时应由 runner 关掉自己开的 session"

    def test_rolls_back_on_exception(self, branch_db) -> None:
        from cndb.cli.ops import registry, runner

        rolled: list[bool] = []

        class _Proxy:
            def __init__(self, db: Session) -> None:
                self._db = db

            def rollback(self) -> None:
                rolled.append(True)
                self._db.rollback()

            def __getattr__(self, item: str) -> Any:
                return getattr(self._db, item)

        def boom(_ctx: Any) -> dict[str, Any]:
            raise RuntimeError("bad")

        task = registry.TaskDef(name="boom", stage="repair", summary="x", run=boom)
        result = runner.run_task(task, _ops_args(), db=_Proxy(branch_db))
        assert result["status"] == "failed"
        assert rolled == [True], "异常后必须回滚，避免脏 session 影响后续任务"


# ══════════════════════════════════════════════════════════════
# __init__：未知阶段 / 空 task
# ══════════════════════════════════════════════════════════════


class TestOpsDispatchBranches:
    def test_unknown_stage_is_usage_error(self, monkeypatch) -> None:
        """``ops_cmd`` 不是已知阶段时按用法错退出（argparse 收窄之外的第二道门）."""
        from cndb.cli import ops

        with pytest.raises(SystemExit) as exc:
            ops.ops_command(_ops_args(ops_cmd="weird"))
        assert exc.value.code == 2

    def test_empty_task_pattern_means_all(self) -> None:
        from cndb.cli.ops import _resolve_patterns

        # `--task ""` → 无有效名字 → None（= 全跑），而不是空列表
        assert _resolve_patterns(_ops_args(ops_cmd="clean", task=[""])) is None
        assert _resolve_patterns(_ops_args(ops_cmd="all", task=[","])) is None

    def test_stage_prefix_for_other_stage_only(self) -> None:
        """``--task clean:x`` 在 check 子命令下不生效（不跨阶段误跑）."""
        from cndb.cli.ops import _resolve_patterns

        assert _resolve_patterns(_ops_args(ops_cmd="check", task=["clean:tables.trash"])) is None

    def test_list_with_empty_stage_group(self, monkeypatch, capsys) -> None:
        """某阶段没有任何任务时打印「（无）」而不是崩."""
        from cndb.cli import ops
        from cndb.cli.ops import registry, report

        original = registry.all_tasks
        monkeypatch.setattr(registry, "all_tasks", lambda: [t for t in original() if t.stage != "tick"])
        ops._print_list(registry, report, json_output=False)
        out = capsys.readouterr().out
        assert "（无）" in out


# ══════════════════════════════════════════════════════════════
# tasks/repair：lookup 单表失败 / files.hash 三类跳过
# ══════════════════════════════════════════════════════════════


class TestRepairLookupFailure:
    def test_single_table_failure_is_isolated(self, branch_db, monkeypatch) -> None:
        """一张表回填抛异常 → 记 failures 并 rollback，其余表照跑（不中断整轮）."""
        from cndb.cli.ops.tasks.repair import repair_tables_lookup
        from cndb.plugins.tables.models import DataField, DataTable

        ws = _workspace(branch_db)
        bad = DataTable(workspace_id=ws.id, name="坏表")
        bad.ensure_db_name()
        good = DataTable(workspace_id=ws.id, name="好表")
        good.ensure_db_name()
        branch_db.add_all([bad, good])
        branch_db.commit()
        for table in (bad, good):
            branch_db.add(
                DataField(
                    table_id=table.id, name="查找", field_type="lookup", db_column_name=f"_lk_{table.id}", order=0
                )
            )
        branch_db.commit()

        def fake_ensure(_engine, table):
            if table.name == "坏表":
                raise RuntimeError("DDL 失败")
            return False

        monkeypatch.setattr("cndb.plugins.tables.services.core.ddl.ensure_lookup_columns", fake_ensure)
        monkeypatch.setattr(
            "cndb.plugins.tables.services.core.lookup_sync.backfill_lookup_columns",
            lambda *_a, **_kw: 2,
        )

        payload = repair_tables_lookup(_ctx(branch_db, stage="repair", write=True))
        assert payload["failures"] == 1
        assert payload["processed_tables"] == 2
        errored = [item for item in payload["tables"] if "error" in item]
        assert errored, "失败单表必须出现在报告里"
        assert errored[0]["table"] == "坏表"
        assert "DDL 失败" in errored[0]["error"]
        ok = [item for item in payload["tables"] if "rows" in item]
        assert ok and ok[0]["rows"] == 2


class TestRepairFilesHashBranches:
    def _owner(self, db: Session, key: str) -> Any:
        from cndb.plugins.files.models import FileOwner

        ws = _workspace(db, f"指纹工作区-{key}")
        row = FileOwner(workspace_id=ws.id, file_key=key)
        db.add(row)
        db.commit()
        db.refresh(row)
        return row

    def test_missing_file_counted_not_fatal(self, branch_db) -> None:
        from cndb.cli.ops.tasks.repair import repair_files_hash

        self._owner(branch_db, "never-written.png")
        payload = repair_files_hash(_ctx(branch_db, stage="repair", write=True))
        assert payload["updated"] == 0
        assert payload["missing"] == ["never-written.png"]
        assert payload["missing_count"] == 1

    def test_resolve_error_recorded_as_failed(self, branch_db, monkeypatch) -> None:
        """路径解析抛异常（区目录缺失等）→ 记 failed，不中断其余行."""
        from cndb.cli.ops.tasks.repair import repair_files_hash

        self._owner(branch_db, "boom.png")

        def explode(_workspace_id: int, _key: str) -> Any:
            raise RuntimeError("解析失败")

        monkeypatch.setattr("cndb.plugins.files.services.resolve_workspace_file", explode)
        payload = repair_files_hash(_ctx(branch_db, stage="repair", write=True))
        assert payload["failed"][0]["file_key"] == "boom.png"
        assert "解析失败" in payload["failed"][0]["reason"]

    def test_force_and_limit_and_workspace_scope(self, branch_db) -> None:
        from cndb.cli.ops.tasks.repair import repair_files_hash

        row = self._owner(branch_db, "done.png")
        row.content_hash = "a" * 64
        branch_db.commit()

        # 默认只补空值 → 已有哈希的行不扫
        assert repair_files_hash(_ctx(branch_db, stage="repair", write=False))["scanned"] == 0
        # --force 重算全部
        assert repair_files_hash(_ctx(branch_db, stage="repair", write=False, force=True))["scanned"] == 1
        # --workspace 收窄 + --limit 限流
        scoped = _ctx(
            branch_db,
            stage="repair",
            write=False,
            force=True,
            workspace=str(row.workspace_id),
            limit=1,
        )
        assert repair_files_hash(scoped)["scanned"] == 1


# ══════════════════════════════════════════════════════════════
# tasks/check：--days 非法
# ══════════════════════════════════════════════════════════════


class TestCheckLlmRunsDays:
    def test_zero_days_rejected(self, branch_db) -> None:
        from cndb.cli.ops.tasks.check import check_llm_runs

        with pytest.raises(SystemExit, match="--days"):
            check_llm_runs(_ctx(branch_db, stage="check", write=False, days=0))

    def test_explicit_days_used(self, branch_db) -> None:
        from cndb.cli.ops.tasks.check import check_llm_runs

        assert check_llm_runs(_ctx(branch_db, stage="check", write=False, days=7))["days"] == 7


# ══════════════════════════════════════════════════════════════
# tasks/tick：pipeline
# ══════════════════════════════════════════════════════════════


class TestTickPipeline:
    def test_tick_reports_counts(self, branch_db, monkeypatch) -> None:
        from cndb.cli.ops.tasks.tick import tick_pipeline
        from cndb.plugins.pipeline.services import scheduler

        report = scheduler.PipelineTickReport(
            examined=3, executed=2, succeeded=1, failed=1, skipped_conflict=1, workflow_ids=[5]
        )
        seen: dict[str, Any] = {}

        def fake_tick(_db, *, now, limit, workspace_id):
            seen.update(limit=limit, workspace_id=workspace_id)
            return report

        monkeypatch.setattr(scheduler, "tick", fake_tick)
        payload = tick_pipeline(_ctx(branch_db, stage="tick", write=True, limit=7, workspace_id="3"))

        assert seen == {"limit": 7, "workspace_id": 3}, "字符串 workspace_id 要转成 int"
        assert payload["executed"] == 2
        assert "活跃运行跳过 1" in payload["summary"]

    def test_default_limit_used(self, branch_db, monkeypatch) -> None:
        from cndb.cli.ops.tasks.tick import tick_pipeline
        from cndb.plugins.pipeline.services import scheduler

        seen: dict[str, Any] = {}

        def fake_tick(_db, *, now, limit, workspace_id):
            seen.update(limit=limit, workspace_id=workspace_id)
            return scheduler.PipelineTickReport(examined=0, executed=0, succeeded=0)

        monkeypatch.setattr(scheduler, "tick", fake_tick)
        tick_pipeline(_ctx(branch_db, stage="tick", write=True, limit=None, workspace_id=None))
        assert seen == {"limit": scheduler.DEFAULT_TICK_LIMIT, "workspace_id": None}


# ══════════════════════════════════════════════════════════════
# 剩余分支：lookup 范围收窄 / 单用户解析 / 孤儿判定的成员过滤 / session 兜底
# ══════════════════════════════════════════════════════════════


class TestRepairLookupScope:
    def test_workspace_and_table_scope_narrow_query(self, branch_db) -> None:
        """``--workspace`` / ``--table`` 都要真正收窄查询（不只是回显）."""
        from cndb.cli.ops.tasks.repair import repair_tables_lookup
        from cndb.plugins.tables.models import DataField, DataTable

        ws_a = _workspace(branch_db, "范围A")
        ws_b = _workspace(branch_db, "范围B")
        tables = {}
        for ws, name in ((ws_a, "A表"), (ws_b, "B表")):
            table = DataTable(workspace_id=ws.id, name=name)
            table.ensure_db_name()
            branch_db.add(table)
            branch_db.commit()
            branch_db.add(
                DataField(
                    table_id=table.id, name="查找", field_type="lookup", db_column_name=f"_lk_{table.id}", order=0
                )
            )
            branch_db.commit()
            tables[name] = table

        by_ws = repair_tables_lookup(_ctx(branch_db, stage="repair", write=False, workspace="范围A"))
        assert [item["table"] for item in by_ws["tables"]] == ["A表"]

        by_table = repair_tables_lookup(_ctx(branch_db, stage="repair", write=False, workspace="范围A", table="A表"))
        assert [item["table"] for item in by_table["tables"]] == ["A表"]

        narrowed = repair_tables_lookup(_ctx(branch_db, stage="repair", write=False, workspace="范围B", table="B表"))
        assert narrowed["processed_tables"] == 1
        assert narrowed["tables"][0]["table_id"] == tables["B表"].id


class TestLlmUserResolution:
    def test_single_user_resolved_without_flag(self, branch_db, monkeypatch) -> None:
        from cndb.cli.ops.tasks.llm import check_llm_connection
        from cndb.plugins.accounts.models import User

        user = User(username="solo", nickname="solo")
        user.set_password("passw0rd")
        branch_db.add(user)
        branch_db.commit()

        from cndb.plugins.llm.services import client as llm_client
        from cndb.plugins.llm.services.connection import LlmConnection

        monkeypatch.setattr(
            "cndb.plugins.llm.services.connection.load_connection",
            lambda *_a, **_kw: LlmConnection(base_url="https://x", model="m", api_key="k", system_prompt=""),
        )
        monkeypatch.setattr(
            llm_client,
            "test_connection",
            lambda _c: llm_client.LlmConnectionResult(ok=True, latency_ms=1, model="m", message="ok"),
        )
        payload = check_llm_connection(_ctx(branch_db, stage="check", write=False, user=None))
        assert payload["user"] == "solo"


class TestOrphanMemberFilter:
    def test_member_owned_private_view_is_not_orphan(self, branch_db) -> None:
        """创建者仍在工作区 → 不进孤儿清单（§7-2 的正向面）."""
        from cndb.cli.ops.tasks.queries import find_orphan_views
        from cndb.plugins.accounts.models import User
        from cndb.plugins.tables.models import DataTable, DataView, ViewVisibility
        from cndb.plugins.workspaces.models import WorkspaceMember, WorkspaceRole

        ws = _workspace(branch_db, "成员过滤")
        user = User(username="still_here", nickname="still_here")
        user.set_password("passw0rd")
        branch_db.add(user)
        branch_db.commit()
        branch_db.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role=WorkspaceRole.VIEWER))
        table = DataTable(workspace_id=ws.id, name="表")
        table.ensure_db_name()
        branch_db.add(table)
        branch_db.commit()
        branch_db.add(
            DataView(
                table_id=table.id,
                name="在册用户视角",
                visibility=ViewVisibility.PRIVATE,
                owner_id=user.id,
                scope_key=user.id,
            )
        )
        branch_db.commit()

        assert find_orphan_views(branch_db, ws.id) == []


class TestSessionPragmaBranch:
    def test_sqlite_pragmas_registered(self, tmp_path: Path, monkeypatch) -> None:
        """SQLite 分支必须注册 pragma（否则并发下会偶发 database is locked）."""
        from cndb.cli.ops import session as ops_session

        calls: list[Any] = []
        monkeypatch.setattr("cndb.core.database.register_sqlite_pragmas", calls.append, raising=False)
        monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite:///{tmp_path / 'pragma.db'}")
        db = ops_session.get_session()
        try:
            assert calls, "SQLite URL 时应调用 register_sqlite_pragmas"
        finally:
            db.close()
