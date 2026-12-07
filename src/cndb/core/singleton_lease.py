"""跨进程单例租约（ADR 0227 D3/D4 / H84 / H85）.

**解决什么**：多 worker 下进程内的锁与定时线程各有一份 —— 同表导入不再互斥（数据损坏风险），
三个定时 refresher 起 N 份（重复统计、重复写库）。本模块用 SQLite 单行租约让跨进程互斥成为可能。

**与 `datasource/scheduler.py` 的关系**：那里已有「DB 行级原子 UPDATE」的租约先例。本模块把
同一套路抽成通用实现，避免出现第五份手写版本（H84/H85 要求统一口径）。

**必须有 TTL**（H84）：进程被强杀时租约不会自己消失。没有 TTL，那张表会**永久不可导入**；
有了 TTL，过期后可被下一个进程接管。TTL 必须显著大于单轮执行时间（建议 ≥ 3 倍）。

**为什么是 `BEGIN IMMEDIATE`**：租约的「查是否被占 + 占用」必须原子。用延迟事务的话，
两个进程可能同时读到「空闲」然后都插入 —— 实测（ADR 0227 Context）4 进程抢同一表只有 1 个成功，
正是靠这一点。
"""

from __future__ import annotations

import contextlib
import logging
import os
import socket
import time
import uuid
from typing import Any

logger = logging.getLogger(__name__)

#: 写闸表（同表导入互斥）
GATE_TABLE = "core_table_write_gate"
#: 定时任务租约表（同一轮刷新只跑一次）
LEASE_TABLE = "core_singleton_lease"

_DDL = (
    f'CREATE TABLE IF NOT EXISTS "{GATE_TABLE}" ('
    "  resource_id INTEGER PRIMARY KEY,"
    "  owner       TEXT NOT NULL,"
    "  expires_at  REAL NOT NULL"
    ")",
    f'CREATE TABLE IF NOT EXISTS "{LEASE_TABLE}" ('
    "  name        TEXT PRIMARY KEY,"
    "  owner       TEXT NOT NULL,"
    "  expires_at  REAL NOT NULL"
    ")",
)


def _make_owner() -> str:
    """本进程的标识：主机名 + pid + 随机后缀（同进程内稳定，便于按 owner 释放）."""
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"


#: 模块级常量（不修改，故无需 global）
_OWNER = _make_owner()


def _process_owner() -> str:
    return _OWNER


def _sql(text: str) -> Any:
    from sqlalchemy import text as _text

    return _text(text)


class SqliteLeaseStore:
    """跨进程租约存储（写闸 + 定时任务去重共用）."""

    def __init__(self, engine: Any) -> None:
        self._engine = engine
        self._ready = False

    def ensure_schema(self) -> bool:
        """建表（幂等）。False = SQLite 不可用，调用方应退回进程内实现."""
        if self._ready:
            return True
        try:
            with self._engine.begin() as conn:
                for stmt in _DDL:
                    conn.exec_driver_sql(stmt)
            self._ready = True
            return True
        except Exception:
            logger.warning(
                "[lease] 跨进程租约表初始化失败，退回进程内实现（多 worker 下互斥/去重会失效）",
                exc_info=True,
            )
            return False

    # ── 写闸（H84）：同一 resource_id 只允许一个持有者 ───────────────
    def acquire_gate(self, resource_id: int, *, ttl_seconds: float, owner: str | None = None) -> bool:
        """尝试占用资源的写闸。返回 True = 占到；False = 已被他人占用且未过期.

        **过期判定只看租约自己的 ``expires_at``**，不看本次调用的 ``ttl_seconds`` ——
        否则「上一轮用 5 分钟 TTL 占下、本轮传 60 秒」会把未过期的租约误判成过期（反之亦然）。
        """
        owner = owner or _process_owner()
        now = time.time()
        with self._engine.connect() as conn:
            trans = conn.begin()
            try:
                with contextlib.suppress(Exception):
                    conn.exec_driver_sql("BEGIN IMMEDIATE")
                # 过期租约可被接管（进程被强杀后的唯一出路）
                conn.execute(
                    _sql(f'DELETE FROM "{GATE_TABLE}" WHERE resource_id = :r AND expires_at < :t'),
                    {"r": resource_id, "t": now},
                )
                held = conn.execute(
                    _sql(f'SELECT owner FROM "{GATE_TABLE}" WHERE resource_id = :r'),
                    {"r": resource_id},
                ).first()
                if held is not None:
                    trans.commit()
                    return False
                conn.execute(
                    _sql(f'INSERT INTO "{GATE_TABLE}" (resource_id, owner, expires_at) VALUES (:r, :o, :e)'),
                    {"r": resource_id, "o": owner, "e": now + ttl_seconds},
                )
                trans.commit()
                return True
            except Exception:
                trans.rollback()
                raise

    def release_gate(self, resource_id: int, *, owner: str | None = None) -> None:
        """释放写闸。**按 owner 删除**：避免误删已被他人接管的租约（H84）."""
        owner = owner or _process_owner()
        with self._engine.begin() as conn:
            conn.execute(
                _sql(f'DELETE FROM "{GATE_TABLE}" WHERE resource_id = :r AND owner = :o'),
                {"r": resource_id, "o": owner},
            )

    @contextlib.contextmanager
    def gate(self, resource_id: int, *, ttl_seconds: float, owner: str | None = None):
        """写闸上下文；占用失败抛 RuntimeError（可操作性报错，与现有语义一致）."""
        if not self.acquire_gate(resource_id, ttl_seconds=ttl_seconds, owner=owner):
            raise RuntimeError(
                f"数据表 {resource_id} 上一次导入的线程仍在执行写入（可能在其他 worker 上），已拒绝本次导入；"
                "请稍后重试；若长时间不释放，请等待租约过期或重启应用"
            )
        try:
            yield
        finally:
            self.release_gate(resource_id, owner=owner)

    # ── 定时任务租约（H85）：同一轮只允许一个进程执行 ───────────────
    def acquire_lease(self, name: str, *, ttl_seconds: float, owner: str | None = None) -> bool:
        """尝试获取定时任务租约。False = 别的进程正在跑这一轮（调用方应跳过本轮）."""
        owner = owner or _process_owner()
        now = time.time()
        with self._engine.connect() as conn:
            trans = conn.begin()
            try:
                with contextlib.suppress(Exception):
                    conn.exec_driver_sql("BEGIN IMMEDIATE")
                conn.execute(
                    _sql(f'DELETE FROM "{LEASE_TABLE}" WHERE name = :n AND expires_at < :t'),
                    {"n": name, "t": now},
                )
                held = conn.execute(_sql(f'SELECT owner FROM "{LEASE_TABLE}" WHERE name = :n'), {"n": name}).first()
                if held is not None:
                    trans.commit()
                    return False
                conn.execute(
                    _sql(f'INSERT INTO "{LEASE_TABLE}" (name, owner, expires_at) VALUES (:n, :o, :e)'),
                    {"n": name, "o": owner, "e": now + ttl_seconds},
                )
                trans.commit()
                return True
            except Exception:
                trans.rollback()
                raise

    def release_lease(self, name: str, *, owner: str | None = None) -> None:
        """释放租约（按 owner，避免误删他人已接管的租约）."""
        owner = owner or _process_owner()
        with self._engine.begin() as conn:
            conn.execute(
                _sql(f'DELETE FROM "{LEASE_TABLE}" WHERE name = :n AND owner = :o'),
                {"n": name, "o": owner},
            )


# ── 定时任务去重的调用辅助（H85）─────────────────────────────

#: 懒加载的全局租约 store（None = 不可用，调用方应照常执行并如实告警）
_global_store_box: list[Any] = []


def get_lease_store() -> SqliteLeaseStore | None:
    """取全局租约 store（按当前 engine）；SQLite 不可用返回 None（降级：每 worker 都跑）."""
    from cndb.core.database import engine

    if _global_store_box and _global_store_box[0] is engine:
        return _global_store_box[1]
    store: SqliteLeaseStore | None = None
    try:
        candidate = SqliteLeaseStore(engine)
        store = candidate if candidate.ensure_schema() else None
    except Exception:  # pragma: no cover - 初始化失败即降级
        logger.warning("[lease] 全局租约初始化异常，退回「每 worker 各跑一份」", exc_info=True)
        store = None
    _global_store_box[:] = [engine, store]
    return store


@contextlib.contextmanager
def single_flight(name: str, *, ttl_seconds: float):
    """同一轮定时任务只让一个进程执行（H85）.

    用法::

        with single_flight("storage-refresh", ttl_seconds=120) as acquired:
            if not acquired:
                return          # 别的 worker 正在跑这一轮，跳过
            do_the_work()

    **拿不到租约时是「跳过本轮」而不是阻塞等待** —— 定时任务晚一轮无所谓，
    阻塞会让线程堆积。租约不可用时 `acquired` 恒为 True（每 worker 都跑），
    这正是降级路径，须由 `/api/health/ready` 的 ``degraded_components`` 如实标注。
    """
    store = get_lease_store()
    if store is None:
        yield True
        return
    if not store.acquire_lease(name, ttl_seconds=ttl_seconds):
        yield False
        return
    try:
        yield True
    finally:
        store.release_lease(name)


__all__ = [
    "GATE_TABLE",
    "LEASE_TABLE",
    "SqliteLeaseStore",
    "get_lease_store",
    "single_flight",
]
