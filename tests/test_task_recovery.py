"""中断任务回收（2026-12-04 健壮性加固）.

三个进程内后台任务（导入 / 治理 / 流水线运行）在容器重建时都会被直接杀掉；
导入早已有回收，这里补齐另外两处，并钉住三条口径：

1. 未完成状态一律收敛为 ``failed``（不删除业务数据）；
2. ``error_message`` 必须说清「为什么中断 + 怎么办」（前端只展示这个字段）；
3. 回收后**同表可以再建治理任务**（``ACTIVE_STATUSES`` 不再被僵尸行占住）——
   这是该缺陷的真实用户可见后果。
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from cndb.core.task_recovery import (
    reclaim_all_on_startup,
    reclaim_governance_tasks,
    reclaim_pipeline_runs,
)
from cndb.plugins.tables.models import DataTable, GovernanceTask
from cndb.plugins.tables.services.governance.tasks import create_governance_task


def _owner(db: Session):
    """建一个最小用户（不依赖全局 fixture 里的 admin 是否已存在）."""
    from cndb.plugins.accounts.models import User, UserRole

    user = User(username="recovery_owner", nickname="owner", role=UserRole.USER.value)
    user.set_password("passw0rd!")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _table(db: Session, owner) -> DataTable:
    table = DataTable(workspace_id=1, owner_id=owner.id, name="治理表", description="", order=0)
    table.ensure_db_name()
    db.add(table)
    db.commit()
    db.refresh(table)
    return table


class TestGovernanceRecovery:
    def test_running_task_is_marked_failed(self, db: Session, auth_headers) -> None:
        owner = _owner(db)
        table = _table(db, owner)
        task = GovernanceTask(table_id=table.id, kind="detect", status="running", progress=40)
        db.add(task)
        db.commit()

        assert reclaim_governance_tasks(db) == 1
        db.refresh(task)
        assert task.status == "failed"
        assert "中断" in task.error_message
        assert "重新发起" in task.error_message

    def test_recovery_frees_the_table_for_new_tasks(self, db: Session) -> None:
        """真实后果回归：僵尸 running 行会让该表永远建不了新治理任务."""
        import pytest

        from cndb.plugins.tables.services.governance.tasks import GovernanceTaskError

        owner = _owner(db)
        table = _table(db, owner)
        db.add(GovernanceTask(table_id=table.id, kind="detect", status="running", progress=10))
        db.commit()

        # 恢复前：被「已有进行中的治理任务」挡住
        with pytest.raises(GovernanceTaskError):
            create_governance_task(db, table=table, user_id=owner.id, kind="detect", config={})

        reclaim_governance_tasks(db)

        # 恢复后：可以正常再建
        created = create_governance_task(db, table=table, user_id=owner.id, kind="detect", config={})
        assert created.id is not None

    def test_terminal_tasks_are_left_alone(self, db: Session) -> None:
        owner = _owner(db)
        table = _table(db, owner)
        done = GovernanceTask(table_id=table.id, kind="detect", status="done", progress=100)
        db.add(done)
        db.commit()

        assert reclaim_governance_tasks(db) == 0
        db.refresh(done)
        assert done.status == "done"


class TestPipelineRecovery:
    def test_pending_and_running_runs_are_marked_failed(self, db: Session) -> None:
        from cndb.plugins.pipeline.models import (
            RUN_STATUS_FAILED,
            RUN_STATUS_PENDING,
            RUN_STATUS_RUNNING,
            PipelineRun,
        )

        pending = PipelineRun(workflow_id=1, workspace_id=1, status=RUN_STATUS_PENDING)
        running = PipelineRun(workflow_id=1, workspace_id=1, status=RUN_STATUS_RUNNING)
        db.add_all([pending, running])
        db.commit()

        assert reclaim_pipeline_runs(db) == 2
        for run in (pending, running):
            db.refresh(run)
            assert run.status == RUN_STATUS_FAILED
            assert "中断" in run.error_message
            assert run.stats.get("interrupted") is True


class TestStartupEntry:
    def test_reclaim_all_reports_counts(self, db: Session, monkeypatch) -> None:
        """``reclaim_all_on_startup`` 必须走独立 session 且返回各项条数."""
        owner = _owner(db)
        table = _table(db, owner)
        db.add(GovernanceTask(table_id=table.id, kind="detect", status="running", progress=5))
        db.commit()

        import cndb.core.database as database_mod

        monkeypatch.setattr(database_mod, "SessionLocal", lambda: _NoCloseSession(db))
        payload = reclaim_all_on_startup()
        assert payload["governance"] == 1
        assert payload["pipeline"] == 0


class _NoCloseSession:
    """包装真实 session：回收逻辑会 close()，但不能把测试用 session 关掉."""

    def __init__(self, inner: Session) -> None:
        self._inner = inner

    def __getattr__(self, name: str):
        return getattr(self._inner, name)

    def close(self) -> None:
        return None
