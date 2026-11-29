"""数据同步与大模型运维任务（``cndb ops`` 的 datasource / llm 域，需求 0205）.

策略与 ``test_cli_ops.py`` 一致：直接调用任务函数，临时 SQLite + monkeypatch 管线，
不真实联网。
"""

from __future__ import annotations

import argparse
import datetime as dt
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from cndb.cli.ops.registry import TaskContext
from cndb.core.config import settings
from cndb.plugins.accounts.models import User
from cndb.plugins.datasource.models import DatasourceSyncJob, DatasourceSyncRun
from cndb.plugins.datasource.services import runner
from cndb.plugins.datasource.services.normalize import NormalizeResult
from cndb.plugins.datasource.services.pipeline import FetchFailure, PipelineOutcome
from cndb.plugins.llm.models import LlmRun, LlmUserConfig


@pytest.fixture
def cli_db(tmp_path: Path, monkeypatch) -> Session:
    import cndb.plugins.accounts.models
    import cndb.plugins.datasource.models
    import cndb.plugins.llm.models
    import cndb.plugins.tables.models
    import cndb.plugins.workspaces.models  # noqa: F401
    from cndb.models.base import Base

    db_path = tmp_path / "cli_ops_ds.db"
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite:///{db_path}")
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    session = sessionmaker(autocommit=False, autoflush=False, bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _ctx(db: Session, *, write: bool = True, **options: Any) -> TaskContext:
    base: dict[str, Any] = {
        "stage": "tick",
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


def _add_job(db: Session, **overrides: object) -> DatasourceSyncJob:
    payload: dict[str, object] = {
        "workspace_id": 1,
        "name": "天气同步",
        "provider": "http_json",
        "request_spec": {"url_template": "https://api.example.com/w", "paging": {"mode": "none"}},
        "parser": "json",
        "entrant_keys": [],
        "match_keys": [],
        "field_mapping": {},
        "cursor": {"strategy": "none"},
        "schedule": {"mode": "interval", "seconds": 60},
        "enabled": True,
        "last_status": "",
    }
    payload.update(overrides)
    job = DatasourceSyncJob(**payload)  # type: ignore[arg-type]
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


@pytest.fixture
def fake_pipeline(monkeypatch):
    rows = [{"city": "北京", "temp": 30.0}]

    def fake(
        job,
        *,
        provider=None,
        fetch=None,
        rate_limit_ms=0,
        sleep=None,
        on_batch=None,
        batch_size=5000,
        progress=None,
    ):
        normalize = NormalizeResult(rows=list(rows))
        if on_batch is not None:
            on_batch([dict(row) for row in rows])
        return PipelineOutcome(rows=list(rows), plans=1, succeeded=1, failures=[], normalize=normalize)

    monkeypatch.setattr(runner, "run_pipeline", fake)
    return rows


@pytest.fixture
def failing_pipeline(monkeypatch):
    def fake(
        job,
        *,
        provider=None,
        fetch=None,
        rate_limit_ms=0,
        sleep=None,
        on_batch=None,
        batch_size=5000,
        progress=None,
    ):
        normalize = NormalizeResult(rows=[])
        outcome = PipelineOutcome(rows=[], plans=1, succeeded=0, failures=[], normalize=normalize)
        outcome.failures.append(FetchFailure(label="single", error="HTTP 500"))
        return outcome

    monkeypatch.setattr(runner, "run_pipeline", fake)


# ══════════════════════════════════════════════════════════════
# datasource
# ══════════════════════════════════════════════════════════════


class TestDatasourceJobs:
    def test_lists_jobs(self, cli_db):
        from cndb.cli.ops.tasks.datasource import check_datasource_jobs

        _add_job(cli_db, name="A")
        payload = check_datasource_jobs(_ctx(cli_db, workspace_id=None))
        assert payload["total"] == 1
        assert payload["jobs"][0]["name"] == "A"
        assert "共 1 个任务" in payload["summary"]

    def test_workspace_filter_and_disabled_state(self, cli_db):
        from cndb.cli.ops.tasks.datasource import check_datasource_jobs

        _add_job(cli_db, workspace_id=1, schedule={"mode": "manual"})
        _add_job(cli_db, workspace_id=2, enabled=False)
        assert check_datasource_jobs(_ctx(cli_db, workspace_id=2))["total"] == 1
        payload = check_datasource_jobs(_ctx(cli_db, workspace_id=2))
        assert payload["jobs"][0]["enabled"] is False


class TestDatasourceRun:
    def test_run_single_job(self, cli_db, fake_pipeline):
        from cndb.cli.ops.tasks.datasource import repair_datasource_run

        job = _add_job(cli_db)
        payload = repair_datasource_run(_ctx(cli_db, job_id=job.id))
        assert payload["total"] == 1
        assert payload["failed"] == 0
        assert payload["results"][0]["status"] == "success"
        assert cli_db.query(DatasourceSyncRun).count() == 1

    def test_run_all_enabled_only(self, cli_db, fake_pipeline):
        from cndb.cli.ops.tasks.datasource import repair_datasource_run

        _add_job(cli_db)
        _add_job(cli_db, enabled=False)
        assert repair_datasource_run(_ctx(cli_db, job_id=None))["total"] == 1

    def test_dry_run_does_not_write(self, cli_db, fake_pipeline):
        from cndb.cli.ops.tasks.datasource import repair_datasource_run

        job = _add_job(cli_db)
        payload = repair_datasource_run(_ctx(cli_db, write=False, job_id=job.id, limit=5))
        assert payload["dry_run"] is True
        assert payload["results"][0]["dry_run"] is True
        assert payload["results"][0]["total"] == 1
        assert cli_db.query(DatasourceSyncRun).count() == 0

    def test_missing_job_exits(self, cli_db):
        from cndb.cli.ops.tasks.datasource import repair_datasource_run

        with pytest.raises(SystemExit):
            repair_datasource_run(_ctx(cli_db, job_id=999))

    def test_failed_run_counted(self, cli_db, failing_pipeline):
        from cndb.cli.ops.tasks.datasource import repair_datasource_run

        _add_job(cli_db)
        payload = repair_datasource_run(_ctx(cli_db, job_id=None))
        assert payload["failed"] == 1
        assert "失败 1 个" in payload["summary"]

    def test_skips_when_leased(self, cli_db, fake_pipeline):
        from cndb.cli.ops.tasks.datasource import repair_datasource_run
        from cndb.plugins.datasource.services.scheduler import acquire_lease

        job = _add_job(cli_db)
        assert acquire_lease(cli_db, job.id, "other", now=dt.datetime.now(dt.UTC))
        payload = repair_datasource_run(_ctx(cli_db, job_id=job.id))
        assert payload["results"][0]["skipped"] == "租约已被占用"


class TestDatasourceTick:
    def test_tick_executes_due(self, cli_db, fake_pipeline):
        from cndb.cli.ops.tasks.tick import tick_datasource_sync

        _add_job(cli_db)
        payload = tick_datasource_sync(_ctx(cli_db, limit=10))
        assert payload["executed"] == 1
        assert payload["succeeded"] == 1
        assert "到期 1" in payload["summary"]

    def test_tick_workspace_scope(self, cli_db, fake_pipeline):
        from cndb.cli.ops.tasks.tick import tick_datasource_sync

        _add_job(cli_db, workspace_id=7)
        payload = tick_datasource_sync(_ctx(cli_db, limit=10, workspace_id=7))
        assert payload["executed"] == 1
        empty = tick_datasource_sync(_ctx(cli_db, limit=10, workspace_id=8))
        assert empty["executed"] == 0


# ══════════════════════════════════════════════════════════════
# llm
# ══════════════════════════════════════════════════════════════


def _add_user(db: Session, username: str = "llm_cli_user") -> User:
    user = User(username=username, nickname=username)
    user.set_password("passw0rd")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


class TestLlmCalls:
    def test_lists_and_filters(self, cli_db):
        from cndb.cli.ops.tasks.llm import check_llm_calls

        user = _add_user(cli_db)
        cli_db.add_all(
            [
                LlmRun(user_id=user.id, action="document.polish", status="success", model="m", total_tokens=10),
                LlmRun(user_id=user.id, action="table.fill_field", status="failed", model="m", total_tokens=0),
            ]
        )
        cli_db.commit()

        payload = check_llm_calls(_ctx(cli_db, user="llm_cli_user", limit=10))
        assert payload["total"] == 2
        assert {item["action"] for item in payload["items"]} == {"document.polish", "table.fill_field"}

        failed = check_llm_calls(_ctx(cli_db, status="failed", limit=10))
        assert len(failed["items"]) == 1
        assert failed["items"][0]["action"] == "table.fill_field"

    def test_action_filter_and_limit_clamp(self, cli_db):
        from cndb.cli.ops.tasks.llm import check_llm_calls

        user = _add_user(cli_db)
        cli_db.add(LlmRun(user_id=user.id, action="document.polish", status="success", model="m"))
        cli_db.commit()
        payload = check_llm_calls(_ctx(cli_db, action="document.polish", limit=9999))
        assert len(payload["items"]) == 1

    def test_no_user_flag_lists_all_users(self, cli_db):
        """不给 ``--user`` 时不解析用户：跨用户列出全部（与旧 cmd_runs 同口径）."""
        from cndb.cli.ops.tasks.llm import check_llm_calls

        u1 = _add_user(cli_db, "u1")
        u2 = _add_user(cli_db, "u2")
        cli_db.add_all(
            [
                LlmRun(user_id=u1.id, action="a", status="success", model="m"),
                LlmRun(user_id=u2.id, action="b", status="success", model="m"),
            ]
        )
        cli_db.commit()
        payload = check_llm_calls(_ctx(cli_db, user=None, limit=5))
        assert payload["user"] is None
        assert len(payload["items"]) == 2

    def test_connection_needs_resolvable_user(self, cli_db):
        """``llm.connection`` 才解析用户：多用户 / 零用户时要求显式 ``--user``."""
        from cndb.cli.ops.tasks.llm import check_llm_connection

        with pytest.raises(SystemExit, match="没有用户"):
            check_llm_connection(_ctx(cli_db, user=None))

        _add_user(cli_db, "u1")
        _add_user(cli_db, "u2")
        with pytest.raises(SystemExit, match="多个用户"):
            check_llm_connection(_ctx(cli_db, user=None))

    def test_unknown_user_exits(self, cli_db):
        from cndb.cli.ops.tasks.llm import check_llm_calls

        _add_user(cli_db)
        with pytest.raises(SystemExit, match="用户不存在"):
            check_llm_calls(_ctx(cli_db, user="nobody", limit=5))


class TestLlmRunsCheckAndClean:
    def test_check_counts_expired(self, cli_db):
        from cndb.cli.ops.tasks.check import check_llm_runs

        user = _add_user(cli_db)
        old = dt.datetime.now(dt.UTC) - dt.timedelta(days=200)
        cli_db.add_all(
            [
                LlmRun(user_id=user.id, action="document.polish", status="success", model="m", created_at=old),
                LlmRun(user_id=user.id, action="document.polish", status="success", model="m"),
            ]
        )
        cli_db.commit()

        payload = check_llm_runs(_ctx(cli_db, days=90))
        assert payload["matched"] == 1
        assert payload["total"] == 2
        assert cli_db.query(LlmRun).count() == 2, "体检不得删库"

    def test_clean_dry_run_then_delete(self, cli_db):
        from cndb.cli.ops.tasks.clean import clean_llm_runs

        user = _add_user(cli_db)
        old = dt.datetime.now(dt.UTC) - dt.timedelta(days=200)
        cli_db.add_all(
            [
                LlmRun(user_id=user.id, action="document.polish", status="success", model="m", created_at=old),
                LlmRun(user_id=user.id, action="document.polish", status="success", model="m"),
            ]
        )
        cli_db.commit()

        dry = clean_llm_runs(_ctx(cli_db, write=False, days=90))
        assert dry["matched"] == 1
        assert dry["deleted"] == 0
        assert cli_db.query(LlmRun).count() == 2

        real = clean_llm_runs(_ctx(cli_db, write=True, days=90))
        assert real["deleted"] == 1
        assert cli_db.query(LlmRun).count() == 1

    def test_days_must_be_positive(self, cli_db):
        from cndb.cli.ops.tasks.clean import clean_llm_runs

        with pytest.raises(SystemExit, match="--days"):
            clean_llm_runs(_ctx(cli_db, write=False, days=0))


class TestLlmConnection:
    def test_reports_connection_result(self, cli_db, monkeypatch):
        from cndb.cli.ops.tasks.llm import check_llm_connection

        user = _add_user(cli_db)
        cli_db.add(
            LlmUserConfig(
                user_id=user.id,
                base_url="https://llm.example.com",
                model="model-a",
                api_key="enc:v1:fake",
                system_prompt="",
            )
        )
        cli_db.commit()

        from cndb.plugins.llm.services import client as llm_client

        monkeypatch.setattr(
            llm_client,
            "test_connection",
            lambda _connection: llm_client.LlmConnectionResult(
                ok=True, latency_ms=12, model="model-a", message="连通成功"
            ),
        )
        payload = check_llm_connection(_ctx(cli_db, user="llm_cli_user"))
        assert payload["ok"] is True
        assert payload["latency_ms"] == 12
        assert payload["model"] == "model-a"
        assert "成功" in payload["summary"]

    def test_missing_user_stops(self, cli_db):
        from cndb.cli.ops.tasks.llm import check_llm_connection

        with pytest.raises(SystemExit):
            check_llm_connection(_ctx(cli_db, user="nobody"))
