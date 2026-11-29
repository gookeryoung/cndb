"""数据同步任务（``cndb ops`` 下的同步域）.

- ``check:datasource.jobs``   列出同步任务与上次运行状态（只读排障）
- ``repair:datasource.run``   立即执行（``--job-id`` 指定一条，缺省全部启用；``--dry-run`` = 只抓不落库预览）
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from cndb.cli.ops.registry import TaskContext, register


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


@register("datasource.jobs", "check", "列出同步任务与上次运行状态（只读）", scope=("workspace",))
def check_datasource_jobs(ctx: TaskContext) -> dict[str, Any]:
    from sqlalchemy import select

    from cndb.plugins.datasource.models import DatasourceSyncJob

    stmt = select(DatasourceSyncJob).order_by(DatasourceSyncJob.id)
    workspace_id = ctx.option("workspace_id")
    if workspace_id is not None:
        stmt = stmt.where(DatasourceSyncJob.workspace_id == int(workspace_id))
    jobs = list(ctx.db.execute(stmt).scalars())
    return {
        "total": len(jobs),
        "jobs": [
            {
                "id": job.id,
                "workspace_id": job.workspace_id,
                "name": job.name,
                "provider": job.provider,
                "table_id": job.table_id,
                "enabled": job.enabled,
                "schedule": job.schedule,
                "last_run_at": job.last_run_at.isoformat() if job.last_run_at else None,
                "last_status": job.last_status,
                "cursor": job.cursor,
            }
            for job in jobs
        ],
        "summary": f"共 {len(jobs)} 个任务（启用 {sum(1 for job in jobs if job.enabled)}）",
    }


@register("datasource.run", "repair", "立即执行同步任务（--dry-run = 只抓不落库预览）", opt_in=True)
def repair_datasource_run(ctx: TaskContext) -> dict[str, Any]:
    from sqlalchemy import select

    from cndb.plugins.datasource.models import DatasourceSession, DatasourceSyncJob, RunStatus, RunTrigger
    from cndb.plugins.datasource.services.runner import execute_job, preview_job
    from cndb.plugins.datasource.services.scheduler import (
        LEASE_TTL_SECONDS,
        acquire_lease,
        default_owner,
        release_lease,
    )

    db = ctx.db
    owner = default_owner()
    job_id = ctx.option("job_id")
    if job_id:
        job = db.get(DatasourceSyncJob, int(job_id))
        if job is None:
            raise SystemExit(f"[error] 同步任务不存在: {job_id}")
        jobs = [job]
    else:
        jobs = list(db.execute(select(DatasourceSyncJob).where(DatasourceSyncJob.enabled.is_(True))).scalars())

    results: list[dict[str, Any]] = []
    for job in jobs:
        if not ctx.write:  # --dry-run：只抓不落库，也不推游标
            session = db.get(DatasourceSession, job.session_id) if job.session_id else None
            preview = preview_job(job, limit=int(ctx.option("limit") or 20), session=session, db=db)
            results.append(
                {
                    "job_id": job.id,
                    "name": job.name,
                    "dry_run": True,
                    "status": preview.status,
                    "total": preview.total,
                    "columns": preview.columns,
                    "failures": preview.failures,
                    "suggested_match_keys": preview.suggested_match_keys,
                }
            )
            continue

        if not acquire_lease(db, job.id, owner, now=_now(), ttl_seconds=LEASE_TTL_SECONDS):
            results.append({"job_id": job.id, "name": job.name, "skipped": "租约已被占用"})
            continue
        try:
            execution = execute_job(db, job, trigger=RunTrigger.CLI)
            run = execution.run
            results.append(
                {
                    "job_id": job.id,
                    "name": job.name,
                    "run_id": run.id,
                    "status": run.status,
                    "fetched": run.fetched,
                    "inserted": run.inserted,
                    "updated": run.updated,
                    "skipped_rows": run.skipped,
                    "cursor_from": execution.cursor_from,
                    "cursor_to": execution.cursor_to,
                    "error": run.error_message,
                }
            )
        finally:
            release_lease(db, job.id, owner)

    failed = [item for item in results if item.get("status") == RunStatus.FAILED.value]
    return {
        "dry_run": not ctx.write,
        "total": len(results),
        "failed": len(failed),
        "results": results,
        "summary": f"执行 {len(results)} 个任务，失败 {len(failed)} 个" + ("（dry-run）" if not ctx.write else ""),
    }


__all__ = ["check_datasource_jobs", "repair_datasource_run"]
