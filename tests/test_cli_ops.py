"""``cndb ops`` 统一运维入口（需求 0205）.

覆盖：任务注册表 / ``--task`` 选择 / 阶段与写开关判定 / ``all`` 编排语义 /
单任务失败不中断 / skipped 语义 / 汇总与退出码 / JSON 信封 / CLI 分发。
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import pytest

from cndb.core.config import settings


def _ns(**kwargs: Any) -> argparse.Namespace:
    ns = argparse.Namespace()
    for key, value in kwargs.items():
        setattr(ns, key, value)
    return ns


def _ops_args(**kwargs: Any) -> argparse.Namespace:
    """构造一份完整的 ``cndb ops`` 参数（各阶段共用同一套选项）."""
    base = {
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
    return _ns(**base)


@pytest.fixture
def ops_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Any:
    """临时 SQLite 库（CLI 每次新建 engine，必须落在文件库上）."""
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from cndb.cli.ops.session import _import_all_plugin_models
    from cndb.models.base import Base

    _import_all_plugin_models()
    db_path = tmp_path / "ops.db"
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite:///{db_path}", raising=False)
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    session = sessionmaker(autocommit=False, autoflush=False, bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


# ══════════════════════════════════════════════════════════════
# 注册表
# ══════════════════════════════════════════════════════════════


class TestRegistry:
    def test_all_tasks_sorted_by_stage_then_name(self) -> None:
        from cndb.cli.ops import registry

        tasks = registry.all_tasks()
        keys = [(registry.STAGE_ORDER.index(task.stage), task.name) for task in tasks]
        assert keys == sorted(keys)
        assert len({task.key for task in tasks}) == len(tasks), "同名同阶段不得重复注册"

    def test_every_stage_has_tasks(self) -> None:
        from cndb.cli.ops import registry

        for stage in registry.STAGE_ORDER:
            assert registry.tasks_for(stage, include_opt_in=True), f"{stage} 阶段没有任务"

    def test_opt_in_tasks_hidden_by_default(self) -> None:
        """会联网 / 需要凭据 / 改写用户内容的任务不进裸命令与 all（C5）。"""
        from cndb.cli.ops import registry

        default_names = {task.name for stage in registry.STAGE_ORDER for task in registry.tasks_for(stage)}
        assert "datasource.run" not in default_names
        assert "design.parts" not in default_names
        assert "llm.connection" not in default_names
        # 但显式点名可以选到
        chosen = {task.name for task in registry.select("repair", ["design.parts"])}
        assert chosen == {"design.parts"}

    def test_select_returns_all_when_no_pattern(self) -> None:
        from cndb.cli.ops import registry

        assert registry.select("clean", None) == registry.tasks_for("clean")

    def test_select_supports_comma_and_wildcard(self) -> None:
        from cndb.cli.ops import registry

        names = {task.name for task in registry.select("check", ["documents.*"])}
        assert names == {"documents.storage", "documents.fts"}

        picked = {task.name for task in registry.select("clean", ["tables.trash,tables.audit"])}
        assert picked == {"tables.trash", "tables.audit"}

        assert len(registry.select("clean", ["*"])) == len(registry.tasks_for("clean"))

    def test_select_unknown_task_raises(self) -> None:
        from cndb.cli.ops import registry

        with pytest.raises(SystemExit, match="没有这些任务"):
            registry.select("clean", ["nope.nothing"])

    def test_select_lenient_mode_for_all(self) -> None:
        """``all`` 逐阶段选任务：一个模式只存在于部分阶段不是错误."""
        from cndb.cli.ops import registry

        assert registry.select("clean", ["documents.fts"], strict=False) == []


# ══════════════════════════════════════════════════════════════
# 写开关
# ══════════════════════════════════════════════════════════════


class TestResolveWrite:
    def test_check_never_writes(self) -> None:
        from cndb.cli.ops import registry, runner

        task = registry.tasks_for("check")[0]
        assert runner.resolve_write(task, _ops_args(apply=True)) is False

    def test_clean_needs_apply(self) -> None:
        from cndb.cli.ops import registry, runner

        task = registry.tasks_for("clean")[0]
        assert runner.resolve_write(task, _ops_args()) is False
        assert runner.resolve_write(task, _ops_args(apply=True)) is True

    def test_repair_writes_by_default(self) -> None:
        from cndb.cli.ops import registry, runner

        task = registry.tasks_for("repair")[0]
        assert runner.resolve_write(task, _ops_args()) is True

    def test_dry_run_beats_apply(self) -> None:
        from cndb.cli.ops import registry, runner

        task = registry.tasks_for("clean")[0]
        assert runner.resolve_write(task, _ops_args(apply=True, dry_run=True)) is False

    def test_fix_alias_behaves_like_apply(self) -> None:
        from cndb.cli.ops import registry, runner

        task = next(task for task in registry.tasks_for("clean") if task.destructive)
        assert runner.resolve_write(task, _ops_args(fix=True)) is True


# ══════════════════════════════════════════════════════════════
# 编排
# ══════════════════════════════════════════════════════════════


class TestBuildPlan:
    def test_single_stage(self) -> None:
        from cndb.cli.ops import registry, runner

        plan = runner.build_plan("check", None)
        assert [task.stage for task in plan] == ["check"] * len(plan)
        assert len(plan) == len(registry.tasks_for("check"))

    def test_all_excludes_tick(self) -> None:
        """C5：``ops all`` 永不包含 tick（它有租约 / 水位语义，混批量会重复调度）。"""
        from cndb.cli.ops import runner

        plan = runner.build_plan("all", None)
        assert plan, "all 至少要展开出任务"
        assert all(task.stage != "tick" for task in plan)
        assert {task.stage for task in plan} == {"check", "repair", "clean"}

    def test_all_respects_per_stage_patterns(self) -> None:
        from cndb.cli.ops import runner

        plan = runner.build_plan("all", {"clean": ["tables.trash"], "check": ["documents.fts"]})
        assert {(task.stage, task.name) for task in plan} == {
            ("check", "documents.fts"),
            ("clean", "tables.trash"),
        }

    def test_unknown_stage_raises(self) -> None:
        from cndb.cli.ops import runner

        with pytest.raises(SystemExit, match="未知阶段"):
            runner.build_plan("weird", None)


class TestRunTask:
    def test_failure_does_not_raise(self, ops_db) -> None:
        """单个任务抛异常 → 记 failed，供上层继续跑其余任务."""
        from cndb.cli.ops import registry, runner

        def boom(_ctx: Any) -> dict[str, Any]:
            raise RuntimeError("炸了")

        task = registry.TaskDef(name="boom", stage="check", summary="x", run=boom)
        result = runner.run_task(task, _ops_args(), db=ops_db)
        assert result["status"] == "failed"
        assert "炸了" in result["error"]
        assert result["report"] == {}

    def test_usage_error_recorded_as_failure(self, ops_db) -> None:
        from cndb.cli.ops import registry, runner

        def usage(_ctx: Any) -> dict[str, Any]:
            raise SystemExit("[error] 需要 --workspace")

        task = registry.TaskDef(name="usage", stage="clean", summary="x", run=usage, destructive=True)
        result = runner.run_task(task, _ops_args(), db=ops_db)
        assert result["status"] == "failed"
        assert "--workspace" in result["error"]

    def test_skip_task_is_not_failure(self, ops_db) -> None:
        from cndb.cli.ops import registry, runner

        def skip(_ctx: Any) -> dict[str, Any]:
            raise registry.SkipTask("没有 --workspace，跳过")

        task = registry.TaskDef(name="skip", stage="check", summary="x", run=skip)
        result = runner.run_task(task, _ops_args(), db=ops_db)
        assert result["status"] == "skipped"
        assert result["error"] == "没有 --workspace，跳过"

    def test_task_receives_stage_and_write_flag(self, ops_db) -> None:
        from cndb.cli.ops import registry, runner

        seen: dict[str, Any] = {}

        def capture(ctx: Any) -> dict[str, Any]:
            seen["stage"] = ctx.stage
            seen["write"] = ctx.write
            return {"summary": "ok"}

        task = registry.TaskDef(name="cap", stage="clean", summary="x", run=capture, destructive=True)
        runner.run_task(task, _ops_args(apply=True), db=ops_db)
        assert seen == {"stage": "clean", "write": True}


class TestRun:
    def test_failure_does_not_stop_remaining_tasks(self, ops_db, capsys) -> None:
        from cndb.cli.ops import registry, runner

        calls: list[str] = []

        def make(name: str, *, explode: bool = False):
            def run(_ctx: Any) -> dict[str, Any]:
                calls.append(name)
                if explode:
                    raise RuntimeError(name)
                return {"summary": name}

            return run

        bad = registry.TaskDef(name="a.bad", stage="check", summary="x", run=make("bad", explode=True))
        good = registry.TaskDef(name="b.good", stage="check", summary="x", run=make("good"))
        monkeypatch_plan = [bad, good]

        original = runner.build_plan
        runner.build_plan = lambda *_a, **_k: monkeypatch_plan  # type: ignore[assignment]
        try:
            results, code = runner.run("check", _ops_args(), db=ops_db)
        finally:
            runner.build_plan = original

        assert calls == ["bad", "good"]
        assert [item["status"] for item in results] == ["failed", "ok"]
        assert code == 1
        assert "✗ check:a.bad" in capsys.readouterr().err

    def test_empty_plan_exits_2(self, ops_db, capsys) -> None:
        """计划为空 = 用法错（防「拼错任务名却静默通过」）."""
        from cndb.cli.ops import runner

        original = runner.build_plan
        runner.build_plan = lambda *_a, **_k: []  # type: ignore[assignment]
        try:
            results, code = runner.run("check", _ops_args(), db=ops_db)
        finally:
            runner.build_plan = original

        assert results == []
        assert code == 2
        assert "没有可执行的任务" in capsys.readouterr().err


class TestExitCode:
    def _results(self, *statuses: str) -> list[dict[str, Any]]:
        return [
            {"name": f"t{index}", "stage": "check", "status": status, "report": {}}
            for index, status in enumerate(statuses)
        ]

    def test_ok_and_skipped_are_zero(self) -> None:
        from cndb.cli.ops import runner

        assert runner.exit_code(self._results("ok", "skipped"), _ops_args()) == 0

    def test_failed_is_one(self) -> None:
        from cndb.cli.ops import runner

        assert runner.exit_code(self._results("ok", "failed"), _ops_args()) == 1

    def test_empty_is_two(self) -> None:
        from cndb.cli.ops import runner

        assert runner.exit_code([], _ops_args()) == 2

    def test_fail_on_issues_uses_check_report(self) -> None:
        from cndb.cli.ops import runner

        results = [
            {
                "name": "check:tables.trash",
                "stage": "check",
                "status": "ok",
                "report": {"unknown_time": 3},
            }
        ]
        assert runner.exit_code(results, _ops_args()) == 0
        assert runner.exit_code(results, _ops_args(fail_on="issues")) == 1

    def test_fail_on_issues_ignores_non_check_stage(self) -> None:
        from cndb.cli.ops import runner

        results = [{"name": "clean:tables.trash", "stage": "clean", "status": "ok", "report": {"orphans": [1]}}]
        assert runner.exit_code(results, _ops_args(fail_on="issues")) == 0


# ══════════════════════════════════════════════════════════════
# 报告
# ══════════════════════════════════════════════════════════════


class TestReport:
    def _results(self) -> list[dict[str, Any]]:
        return [
            {
                "name": "documents.storage",
                "stage": "check",
                "status": "ok",
                "destructive": False,
                "duration_ms": 5,
                "report": {"summary": "引用 1 个，孤儿 0 个"},
            },
            {
                "name": "tables.trash",
                "stage": "clean",
                "status": "ok",
                "destructive": True,
                "duration_ms": 7,
                "report": {"summary": "到期 0 行"},
            },
            {
                "name": "workspaces.orphan-views",
                "stage": "clean",
                "status": "skipped",
                "destructive": True,
                "duration_ms": 0,
                "error": "需要 --workspace",
                "report": {},
            },
        ]

    def test_envelope_schema_and_counts(self) -> None:
        from cndb.cli.ops import report

        envelope = report.build_envelope("all", self._results(), _ops_args())
        assert envelope["schema"] == "cndb.ops/v1"
        assert envelope["summary"]["total"] == 3
        assert envelope["summary"]["ok"] == 2
        assert envelope["summary"]["skipped"] == 1
        assert envelope["summary"]["failed"] == 0
        # repair 会写库，dry_run 只表示「破坏性任务被 dry-run 挡下」
        assert envelope["dry_run"] is True

    def test_applied_flag(self) -> None:
        from cndb.cli.ops import report

        assert report.build_envelope("all", [], _ops_args(apply=True))["applied"] is True
        assert report.build_envelope("all", [], _ops_args(apply=True, dry_run=True))["applied"] is False

    def test_human_output_marks_destructive_and_skipped(self, capsys) -> None:
        from cndb.cli.ops import report

        report.print_human("all", self._results(), _ops_args())
        out = capsys.readouterr().out
        assert "[ops all] 3 个任务" in out
        assert "跳过 1" in out
        assert "clean:tables.trash *" in out
        assert "dry-run" in out

    def test_json_output_is_parseable(self, capsys) -> None:
        from cndb.cli.ops import report

        report.print_json("all", self._results(), _ops_args(json=True))
        payload = json.loads(capsys.readouterr().out)
        assert payload["schema"] == "cndb.ops/v1"
        assert [item["status"] for item in payload["tasks"]] == ["ok", "ok", "skipped"]


# ══════════════════════════════════════════════════════════════
# CLI 分发
# ══════════════════════════════════════════════════════════════


class TestOpsCommand:
    def test_missing_stage_exits_2(self, capsys) -> None:
        from cndb.cli.ops import ops_command

        with pytest.raises(SystemExit) as exc:
            ops_command(_ns(ops_cmd=None))
        assert exc.value.code == 2
        assert "缺少 ops 阶段" in capsys.readouterr().err

    def test_list_human(self, capsys) -> None:
        from cndb.cli.ops import ops_command

        ops_command(_ns(ops_cmd="list", json=False))
        out = capsys.readouterr().out
        for stage in ("check", "repair", "clean", "tick"):
            assert stage in out
        assert "documents.storage" in out
        assert "* = 会删除数据" in out

    def test_list_json(self, capsys) -> None:
        from cndb.cli.ops import ops_command

        ops_command(_ns(ops_cmd="list", json=True))
        payload = json.loads(capsys.readouterr().out)
        assert payload["schema"] == "cndb.ops/v1"
        names = {item["name"] for item in payload["tasks"]}
        assert {"documents.storage", "tables.trash", "workspaces.links"} <= names
        assert any(item["opt_in"] for item in payload["tasks"])

    def test_parser_registers_all_stages(self) -> None:
        from cndb.cli.ops import STAGES, register_ops_subparser

        parser = argparse.ArgumentParser(prog="cndb")
        sub = parser.add_subparsers(dest="command")
        register_ops_subparser(sub)
        for stage in STAGES:
            args = parser.parse_args(["ops", stage])
            assert args.command == "ops" and args.ops_cmd == stage

        parsed = parser.parse_args(
            ["ops", "all", "--task", "documents.fts", "--apply", "--yes", "--json", "--fail-on", "issues"]
        )
        assert parsed.task == ["documents.fts"]
        assert parsed.apply is True and parsed.yes is True and parsed.json is True
        assert parsed.fail_on == "issues"

    def test_resolve_patterns_plain_pattern_on_stage(self) -> None:
        from cndb.cli.ops import _resolve_patterns

        parsed = _resolve_patterns(_ns(ops_cmd="clean", task=["tables.trash"]))
        assert parsed == {"clean": ["tables.trash"]}

    def test_resolve_patterns_stage_prefix(self) -> None:
        from cndb.cli.ops import _resolve_patterns

        parsed = _resolve_patterns(_ns(ops_cmd="all", task=["clean:tables.trash", "check:documents.*"]))
        assert parsed == {"clean": ["tables.trash"], "check": ["documents.*"]}

    def test_resolve_patterns_plain_under_all_spreads_to_all_stages(self) -> None:
        from cndb.cli.ops import _resolve_patterns

        parsed = _resolve_patterns(_ns(ops_cmd="all", task=["tables.trash"]))
        assert parsed == {stage: ["tables.trash"] for stage in ("check", "repair", "clean")}

    def test_resolve_patterns_none(self) -> None:
        from cndb.cli.ops import _resolve_patterns

        assert _resolve_patterns(_ns(ops_cmd="check", task=None)) is None


class TestOpsEndToEnd:
    """真跑一遍（空库）：验证阶段串行、dry-run 默认、退出码与 JSON 契约."""

    def test_check_on_empty_db(self, ops_db, monkeypatch, capsys) -> None:
        """空库：FTS 虚拟表未初始化 → skipped 而不是失败（否则一键体检定然红）."""
        from cndb.cli.ops import ops_command

        monkeypatch.setattr("cndb.cli.ops.session.get_session", lambda: ops_db)

        with pytest.raises(SystemExit) as exc:
            ops_command(_ops_args(ops_cmd="check", task=["documents.fts"], json=True))
        assert exc.value.code == 0
        payload = json.loads(capsys.readouterr().out)
        assert payload["tasks"][0]["status"] == "skipped"
        assert "FTS 索引尚未初始化" in payload["tasks"][0]["error"]

    def test_all_is_dry_run_by_default(self, ops_db, monkeypatch, capsys) -> None:
        from cndb.cli.ops import ops_command

        monkeypatch.setattr("cndb.cli.ops.session.get_session", lambda: ops_db)

        with pytest.raises(SystemExit) as exc:
            ops_command(_ops_args(ops_cmd="all", task=["clean:tables.trash"], json=True))
        assert exc.value.code == 0
        payload = json.loads(capsys.readouterr().out)
        assert payload["dry_run"] is True
        assert payload["tasks"][0]["report"]["dry_run"] is True

    def test_all_interactive_confirm_declined(self, ops_db, monkeypatch, capsys) -> None:
        """TTY 下 ``--apply`` 必须确认；拒绝 → 不执行且退出码 1."""
        from cndb.cli.ops import ops_command

        monkeypatch.setattr("cndb.cli.ops.session.get_session", lambda: ops_db)
        monkeypatch.setattr("sys.stdin.isatty", lambda: True, raising=False)
        monkeypatch.setattr("builtins.input", lambda _prompt: "n")

        with pytest.raises(SystemExit) as exc:
            ops_command(_ops_args(ops_cmd="all", task=["clean:tables.trash"], apply=True))
        assert exc.value.code == 1
        assert "已取消" in capsys.readouterr().err

    def test_all_interactive_confirm_accepted(self, ops_db, monkeypatch) -> None:
        from cndb.cli.ops import ops_command

        monkeypatch.setattr("cndb.cli.ops.session.get_session", lambda: ops_db)
        monkeypatch.setattr("sys.stdin.isatty", lambda: True, raising=False)
        monkeypatch.setattr("builtins.input", lambda _prompt: "y")

        with pytest.raises(SystemExit) as exc:
            ops_command(_ops_args(ops_cmd="all", task=["clean:tables.trash"], apply=True, json=True))
        assert exc.value.code == 0
