"""运行时形态判定（ADR 0218 P0）.

**问题**：``workers=1`` 是当前吞吐上限，但直接把 ``--workers`` 抬上去会**静默破坏**
四类「只在一个进程里成立」的假设：

1. 进程内 TTL+LRU 缓存（``core/cache.py``）—— 多 worker 各持一份，命中率约 1/N，
   写后读到旧值的窗口变大；
2. 进程内滑窗限流（``core/ratelimit.py``）—— 各算各的，实际阈值 × N，**防爆破失效**；
3. 线程登记表（``core/task_runner.py``）—— ``join_all`` 只等自己那份，同一后台任务
   会 N 份并发；
4. 进程内「同表写闸」（``tables/.../import_tasks.py``）—— 跨进程失效，同表并发导入
   不再互斥。

这类故障**不是崩**，而是阈值失效 / 任务重复 / 写闸失灵 —— 最难从现象反推原因。

**做法**（不引依赖、不改默认行为）：

- 提供**唯一**的运行时形态判定入口，避免各处各自判断 ``workers``；
- 「必须单实例」的组件登记在**代码常量**里（:func:`singleton_components`），
  新增此类组件时会被 code review 提醒登记 —— 放文档必然漂移，漂移后自检漏判；
- 启动期自检 :func:`check_runtime_safety` 在**显式请求多 worker** 时给出 WARNING
  （ADR 0218 D3：不拒绝启动，生产可用性与「带病运行」取前者，但要在启动日志与
  ``/api/health/ready`` 里都能看到代价）。

明确**不算**单实例的组件（区分「真单例」与「伪单例」的样例）：

- 导入任务的 DB 租约（``tables/services/importing/import_tasks.py``）—— 行级原子 UPDATE，
  本来就跨进程安全；
- 定时调度（``deploy/ops.sh`` cron → ``cndb ops tick``）—— 在 web 进程之外。
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass

from cndb.core.config import settings

logger = logging.getLogger(__name__)

#: 长任务处理形态（ADR 0218 D5 / P2）
LONG_TASK_MODE_INLINE = "inline"
LONG_TASK_MODE_DEFER = "defer"


@dataclass(frozen=True)
class SingletonComponent:
    """一个「只在一个进程里成立」的组件.

    :param name: 稳定标识（出现在日志 / 诊断端点，改动会影响前端展示，慎改）
    :param module: 代码落点（``文件:行`` 或模块路径），便于排障时直接跳过去
    :param consequence: 多 worker 下的具体后果 —— 必须写「会出什么事」而不是
        「不支持多 worker」，否则读日志的人无法判断影响面
    :param shared: True = 已改为跨进程共享（ADR 0227），多 worker 下**不再**是降级项；
        False = 允许每 worker 一份（只影响性能 / 观测精度，不影响正确性），
        必须在 ``/api/health/ready`` 的 ``degraded_components`` 里如实列出（H86）
    """

    name: str
    module: str
    consequence: str
    shared: bool = False


#: 「必须单实例」组件清单（ADR 0218 I3）。
#:
#: **新增后台线程 / 进程内全局状态时必须在此登记**，否则多 worker 自检会漏判。
#: 判定标准：该组件在多进程下是否会「各持一份且互不知情」，并因此产生
#: 阈值失效 / 重复执行 / 互斥失效三类后果之一。
_SINGLETON_COMPONENTS: tuple[SingletonComponent, ...] = (
    SingletonComponent(
        name="list_cache",
        module="cndb.core.cache",
        consequence="列表 / 元数据缓存各持一份，命中率约 1/N，写后读到旧值的窗口变大",
    ),
    SingletonComponent(
        name="ratelimit",
        shared=True,
        module="cndb.core.ratelimit",
        consequence="限流滑窗各算各的，实际阈值 × N，防爆破与防刷实际失效",
    ),
    SingletonComponent(
        name="background_threads",
        shared=True,
        module="cndb.core.task_runner",
        consequence="线程登记表各自独立，同一后台任务会 N 份并发执行",
    ),
    SingletonComponent(
        name="storage_refresher",
        shared=True,
        module="cndb.core.storage_refresh",
        consequence="存储用量快照定时线程起 N 份，重复统计并重复写库",
    ),
    SingletonComponent(
        name="fts_refresher",
        shared=True,
        module="cndb.core.fts_refresh",
        consequence="FTS 一致性校验定时线程起 N 份，重复校验（发现漂移时会重复全量重建）",
    ),
    SingletonComponent(
        name="help_figure_refresher",
        shared=True,
        module="cndb.plugins.help.services.figures.store",
        consequence="帮助图示后台重建线程起 N 份，重复构建 SVG 并重复写盘",
    ),
    SingletonComponent(
        name="table_write_gate",
        shared=True,
        module="cndb.plugins.tables.services.importing.import_tasks",
        consequence="导入的「同表写闸」是进程内的，跨进程失效，同表并发导入不再互斥",
    ),
    SingletonComponent(
        name="slow_query_registry",
        module="cndb.core.slow_query",
        consequence="慢查询聚合各持一份，管理台只能看到当前 worker 的部分统计",
    ),
)

#: worker 数的进程内覆写值（``None`` = 未设置，回落到环境变量 / 默认 1）。
#: 用单元素列表而非模块级标量：避免 ``global`` 语句（ruff PLW0603）。
_worker_override: list[int] = []

#: 启动入口写出的 worker 数环境变量名。
#:
#: 为什么需要环境变量：``uvicorn --workers N`` 用 spawn 起子进程，子进程**重新 import**
#: ``cndb.app:app``，父进程调过的 :func:`set_worker_count` 不会带过去。写进环境变量
#: 后子进程的 lifespan 自检与 ``/api/health/ready`` 也能看到真实 worker 数。
WORKERS_ENV = "CNDB_WORKERS"


def set_worker_count(count: int) -> None:
    """由启动入口（``cli/main.py`` 的 ``serve``）写入实际 worker 数.

    同时写入环境变量，使 ``uvicorn --workers`` spawn 出来的子进程也能读到
    （子进程无法继承父进程的模块级状态）。

    非 CLI 入口（uvicorn 直挂 ``app:app``、pytest、桌面端单机模式）不调用本函数，
    因此 :func:`worker_count` 保持默认 1 —— 与这些入口的真实形态一致。
    """
    effective = max(1, int(count))
    _worker_override[:] = [effective]
    os.environ[WORKERS_ENV] = str(effective)


def worker_count() -> int:
    """当前配置的 worker 数（≥1）."""
    if _worker_override:
        return _worker_override[0]
    raw = (os.environ.get(WORKERS_ENV) or "").strip()
    if raw.isdigit():
        return max(1, int(raw))
    return 1


def reset_worker_count() -> None:  # pragma: no cover - 测试隔离用
    """重置为默认单 worker（仅测试使用）."""
    _worker_override.clear()
    os.environ.pop(WORKERS_ENV, None)


def multi_worker_requested() -> bool:
    """是否**显式请求**多 worker（ADR 0218 D3）.

    「显式」= 同时满足：``workers > 1`` **且** ``CNDB_ALLOW_MULTI_WORKER=1``。
    只抬 ``--workers`` 而不设开关时，视为「误操作」，自检会明确指出来。
    """
    return worker_count() > 1 and bool(settings.ALLOW_MULTI_WORKER)


def singleton_components() -> tuple[SingletonComponent, ...]:
    """返回「必须单实例」组件清单（I3，供自检与诊断端点使用）."""
    return _SINGLETON_COMPONENTS


def long_task_mode() -> str:
    """长任务处理形态：``inline``（默认）或 ``defer``.

    ``defer`` 需要显式配置外置端点（:func:`long_task_endpoint`），否则启动期自检
    会发现并回落 ``inline``，避免「以为外置了实际还在进程内跑」。
    """
    mode = (settings.LONG_TASK_MODE or LONG_TASK_MODE_INLINE).strip().lower()
    if mode not in (LONG_TASK_MODE_INLINE, LONG_TASK_MODE_DEFER):
        return LONG_TASK_MODE_INLINE
    if mode == LONG_TASK_MODE_DEFER and not long_task_endpoint():
        return LONG_TASK_MODE_INLINE
    return mode


def long_task_endpoint() -> str:
    """外置长任务端点（空 = 未部署外置 worker）."""
    return (settings.LONG_TASK_ENDPOINT or "").strip()


def singleton_state() -> str:
    """单实例语义的当前状态：``ok`` / ``degraded`` / ``forced``.

    - ``ok``：单 worker，所有单实例假设成立；
    - ``degraded``：多 worker 但未授权（自检会 WARNING，组件已降级）；
    - ``forced``：多 worker 且显式授权（已知降级，用户接受代价）。
    """
    if worker_count() <= 1:
        return "ok"
    return "forced" if multi_worker_requested() else "degraded"


def degraded_components() -> list[str]:
    """多 worker 下「按设计每 worker 一份」的组件名（H86 / ADR 0227 D5）.

    只列**允许降级**的项（缓存、慢查询聚合）——它们不影响正确性，只影响命中率与观测精度。
    已跨进程共享的组件不在此列。多 worker 下本列表**不应为空**：空列表等于宣称
    「所有进程内状态都已共享」，会让排障者误判。
    """
    if worker_count() <= 1:
        return []
    return [c.name for c in _SINGLETON_COMPONENTS if not c.shared]


def check_runtime_safety() -> dict[str, object]:
    """启动期自检（ADR 0218 D3）.

    **不阻断启动**：按评审结论，多 worker 时打 WARNING 并在诊断端点暴露代价，
    由运维决定是否回退。返回值同时供 ``/api/health/ready`` 使用。

    Returns:
        ``{"workers", "singleton_state", "degraded_components", "warnings", "long_task_mode"}``
    """
    workers = worker_count()
    state = singleton_state()
    # ADR 0227 D1/D5：区分「已跨进程共享」与「允许各一份」。
    # 共享项在多 worker 下**不再是降级**；未共享项（缓存 / 慢查询）只影响性能与观测，
    # 但必须如实列出（H86：不得把允许降级的组件伪装成已共享）。
    unshared = [c for c in _SINGLETON_COMPONENTS if not c.shared]
    degraded = [c.name for c in unshared] if workers > 1 else []
    warnings: list[str] = []

    if workers > 1 and not multi_worker_requested():
        warnings.append(
            f"检测到 workers={workers} 但未设置 CNDB_ALLOW_MULTI_WORKER=1。"
            f"多 worker 下仍有 {len(unshared)} 类进程内状态各自独立（"
            + "、".join(c.name for c in unshared)
            + "），只影响缓存命中率与观测精度，不影响正确性。"
            "确认启用多 worker 请显式设置 CNDB_ALLOW_MULTI_WORKER=1。"
        )
    elif workers > 1:
        warnings.append(
            f"workers={workers}（已显式授权）。限流 / 写闸 / 定时任务已跨进程共享（ADR 0227）；"
            "以下组件按设计「每 worker 一份」，仅影响命中率与观测精度："
            + "、".join(degraded)
            + "。管理台诊断端点可看到实时状态。"
        )

    if (settings.LONG_TASK_MODE or "").strip().lower() == LONG_TASK_MODE_DEFER and not long_task_endpoint():
        warnings.append(
            "LONG_TASK_MODE=defer 但未配置 LONG_TASK_ENDPOINT，长任务已回落 inline（导出 / 导入仍在请求线程内执行）。"
        )
    for item in warnings:
        logger.warning("[runtime] %s", item)

    return {
        "workers": workers,
        "singleton_state": state,
        "degraded_components": degraded,
        "warnings": warnings,
        "long_task_mode": long_task_mode(),
        "long_task_endpoint": long_task_endpoint(),
    }


__all__ = [
    "LONG_TASK_MODE_DEFER",
    "LONG_TASK_MODE_INLINE",
    "WORKERS_ENV",
    "SingletonComponent",
    "check_runtime_safety",
    "long_task_endpoint",
    "long_task_mode",
    "multi_worker_requested",
    "reset_worker_count",
    "set_worker_count",
    "singleton_components",
    "singleton_state",
    "worker_count",
]
