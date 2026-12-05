"""中断任务回收（2026-12-04 健壮性加固）—— 补齐 import_tasks 之外的进程内后台任务.

问题：导入任务早就有 ``reclaim_interrupted_tasks``（启动 / 关闭 / 查询时把停滞任务
标成 failed 并给出可读原因），但另外两处同类任务没有等价兜底：

- **治理任务**（``tables_governancetask``，去重检测 / 合并 / 清洗）：跑在
  ``core.task_runner`` 的进程内线程里，容器重建会把它直接带走 → 行永远停在
  ``running``，而 ``ACTIVE_STATUSES`` 又把它当「进行中」→ 该表**再也建不了新治理任务**；
- **流水线运行**（``pipeline_run``，``pending`` / ``running``）：同上，前端会一直显示
  「运行中」，且同一工作流的并发闸门也可能被占住。

设计取舍：
- 只在**启动时**统一执行（``stall_threshold=0``）：上一进程已消失，这些行不可能再有人推进；
- 语义与 import_tasks 保持一致：``status=failed`` + 可读的 ``error_message``（说清原因与怎么办），
  不删除任何业务数据；
- 全部 best-effort：回收失败只记日志，绝不阻塞启动。

为什么不用队列：单机 SQLite 部署里引 Redis/arq 是纯增运维成本；先把「进程被杀后状态
自愈」这件低成本高收益的事做掉（见 BACKLOG「批次 3」的并发模型决策）。
"""

from __future__ import annotations

import logging

from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

#: 治理任务的活跃状态（与 services/governance/tasks.py 的 ACTIVE_STATUSES 同源口径）
_GOVERNANCE_ACTIVE = ("pending", "running")
#: 流水线运行的未完成状态（与 plugins/pipeline/models.py 的 RUN_STATUS_* 对齐）
_PIPELINE_ACTIVE = ("pending", "running")

_INTERRUPTED_GOVERNANCE = (
    "任务在执行期间被中断（服务重启 / 容器重建导致后台线程被终止）。"
    "本表已不再有进行中的任务，可直接重新发起；若反复出现，请查看服务日志。"
)
_INTERRUPTED_PIPELINE = (
    "运行在执行期间被中断（服务重启 / 容器重建导致后台线程被终止）。"
    "结果未完整落库，请重新触发；已写入的部分数据不做回滚。"
)


def reclaim_governance_tasks(db: Session) -> int:
    """把仍在 pending/running 的治理任务标记为 failed（返回处理条数）."""
    from cndb.plugins.tables.models import GovernanceTask

    rows = db.query(GovernanceTask).filter(GovernanceTask.status.in_(_GOVERNANCE_ACTIVE)).all()
    for task in rows:
        task.status = "failed"
        task.error_message = _INTERRUPTED_GOVERNANCE
        if not task.progress:
            task.progress = 100
    if rows:
        db.commit()
        logger.warning("启动时回收 %d 个被中断的治理任务（已标记失败）", len(rows))
    return len(rows)


def reclaim_pipeline_runs(db: Session) -> int:
    """把仍在 pending/running 的流水线运行标记为 failed（返回处理条数）."""
    from cndb.plugins.pipeline.models import RUN_STATUS_FAILED, PipelineRun

    rows = db.query(PipelineRun).filter(PipelineRun.status.in_(_PIPELINE_ACTIVE)).all()
    for run in rows:
        run.status = RUN_STATUS_FAILED
        run.error_message = _INTERRUPTED_PIPELINE
        # 该模型没有 finished_at 列（运行时长记在 stats.duration_ms）；不要凭空加列，
        # 排障口径以「中断」为结论、不伪造耗时数字。
        if isinstance(run.stats, dict):
            run.stats = {**run.stats, "interrupted": True}
    if rows:
        db.commit()
        logger.warning("启动时回收 %d 个被中断的流水线运行（已标记失败）", len(rows))
    return len(rows)


def reclaim_all_on_startup() -> dict[str, int]:
    """启动时统一回收（import / 治理 / 流水线），best-effort，返回各项条数."""
    result = {"governance": 0, "pipeline": 0}
    try:
        from cndb.core.database import SessionLocal

        session = SessionLocal()
        try:
            result["governance"] = reclaim_governance_tasks(session)
            result["pipeline"] = reclaim_pipeline_runs(session)
        finally:
            session.close()
    except Exception:
        logger.warning("启动时回收中断任务失败（忽略，不影响启动）", exc_info=True)
    return result


__all__ = [
    "reclaim_all_on_startup",
    "reclaim_governance_tasks",
    "reclaim_pipeline_runs",
]
