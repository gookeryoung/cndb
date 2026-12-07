"""跨进程滑窗限流的 SQLite 存储（ADR 0227 D2 / H83）.

**为什么需要它**：`ratelimit.py` 的计数是进程内的。多 worker 下每个进程各持一份，
同一账号的失败次数被切成 N 份 → 实际阈值 × N，防爆破形同失效（ADR 0227 现状影响面 #1）。

**为什么落 SQLite 而不是 Redis**（ADR 0227 D6）：本项目是单机 SQLite 部署形态，
`make build` 打的是离线单文件分发包。引入 Redis 会让离线部署失效，而
`BEGIN IMMEDIATE` 的原子性对本场景已足够 —— 实测 4 进程 limit=30 恰好通过 30。

**性能边界**（H83 后半句）：单次判定约 2.6 ms。因此**只能用在「本来就要查库的端点」**
（登录 / 微信换码），**不得放进全局中间件** —— 那会给每个请求加 2.6 ms，读吞吐从
约 358/s 掉到约 280/s。

**降级**：SQLite 不可用（只读文件系统等）时由调用方回落到进程内实现，
并在启动日志如实告警（H86 的口径：降级不得伪装成已共享）。
"""

from __future__ import annotations

import contextlib
import logging
import time
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger(__name__)

#: 表名（与业务表分离，写锁持有时间极短）
TABLE = "core_ratelimit"

_DDL = (
    f'CREATE TABLE IF NOT EXISTS "{TABLE}" (  key   TEXT NOT NULL,  ts    REAL NOT NULL)',
    f'CREATE INDEX IF NOT EXISTS "ix_{TABLE}_key_ts" ON "{TABLE}" (key, ts)',
)

#: 过期行清理阈值：每次判定顺手清该 key 的过期行；另有低频全表清理防无界增长
_GC_EVERY_SECONDS = 600.0


@dataclass(frozen=True)
class Decision:
    """限流判定结果."""

    allowed: bool
    #: 已命中次数（判定时统计到的窗口内次数）
    hits: int
    #: allowed=False 时建议等待的秒数（>0）；allowed=True 时为 0
    retry_after: int


class SqliteSlidingWindowStore:
    """跨进程滑窗计数（原子判定 + 记录在同一事务内完成）."""

    def __init__(self, engine: Any) -> None:
        self._engine = engine
        self._last_gc = 0.0
        self._ready = False

    # ── 初始化 ────────────────────────────────────────────
    def ensure_schema(self) -> bool:
        """建表（幂等）。返回 False 表示 SQLite 不可用，调用方应降级."""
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
                "[ratelimit] 跨进程限流表初始化失败，限流退化为进程内（多 worker 下实际阈值会 ×N）",
                exc_info=True,
            )
            return False

    # ── 判定 ──────────────────────────────────────────────
    def check_and_record(self, key: str, limit: int, window_seconds: int) -> Decision:
        """原子地「清理过期 → 计数 → 未超限则记一笔」.

        用 ``BEGIN IMMEDIATE`` 先拿写锁，保证「判定与记录」不被其它进程插队 ——
        这正是跨进程精确性的来源（见 ADR 0227 Context 的实测）。
        """
        limit = max(1, limit)
        window = max(1, window_seconds)
        now = time.time()
        cutoff = now - window

        # `BEGIN IMMEDIATE` 由 driver 的 autocommit 关闭状态 + 下面第一个写语句隐式触发；
        # 显式声明是为了让「判 + 写」严格处在同一把写锁内（跨进程精确性来源）。
        with self._engine.connect() as conn:
            trans = conn.begin()
            with contextlib.suppress(Exception):
                # 非 SQLite 方言不支持该语句；SQLite 上它保证「判 + 写」同一把写锁
                conn.exec_driver_sql("BEGIN IMMEDIATE")
            try:
                conn.execute(
                    _sql(f'DELETE FROM "{TABLE}" WHERE key = :k AND ts < :c'),
                    {"k": key, "c": cutoff},
                )
                hits = int(
                    conn.execute(_sql(f'SELECT COUNT(*) FROM "{TABLE}" WHERE key = :k'), {"k": key}).scalar() or 0
                )
                allowed = hits < limit
                if allowed:
                    conn.execute(
                        _sql(f'INSERT INTO "{TABLE}" (key, ts) VALUES (:k, :t)'),
                        {"k": key, "t": now},
                    )
                trans.commit()
            except Exception:
                trans.rollback()
                raise

        retry_after = 0
        if not allowed:
            retry_after = self._retry_after(key, window, now)
        self._maybe_gc(now, window)
        return Decision(allowed=allowed, hits=hits, retry_after=retry_after)

    def retry_after(self, key: str, limit: int, window_seconds: int) -> int:
        """只查不记：返回建议等待秒数（0 表示未达上限）."""
        limit, window = max(1, limit), max(1, window_seconds)
        now = time.time()
        with self._engine.connect() as conn:
            hits = int(
                conn.execute(
                    _sql(f'SELECT COUNT(*) FROM "{TABLE}" WHERE key = :k AND ts >= :c'),
                    {"k": key, "c": now - window},
                ).scalar()
                or 0
            )
        if hits < limit:
            return 0
        return self._retry_after(key, window, now)

    def record(self, key: str, window_seconds: int) -> int:
        """只记一笔（调用方已单独判定过时用）。返回记录后该 key 的窗口内次数."""
        now = time.time()
        cutoff = now - max(1, window_seconds)
        with self._engine.begin() as conn:
            conn.execute(
                _sql(f'DELETE FROM "{TABLE}" WHERE key = :k AND ts < :c'),
                {"k": key, "c": cutoff},
            )
            conn.execute(_sql(f'INSERT INTO "{TABLE}" (key, ts) VALUES (:k, :t)'), {"k": key, "t": now})
            return int(conn.execute(_sql(f'SELECT COUNT(*) FROM "{TABLE}" WHERE key = :k'), {"k": key}).scalar() or 0)

    def reset(self, key: str) -> None:
        """清除某 key 的全部计数（登录成功后调用）."""
        with self._engine.begin() as conn:
            conn.execute(_sql(f'DELETE FROM "{TABLE}" WHERE key = :k'), {"k": key})

    def reset_all(self) -> None:
        """清空（测试隔离 / 运维重置）."""
        with self._engine.begin() as conn:
            conn.execute(_sql(f'DELETE FROM "{TABLE}"'))

    # ── 内部 ──────────────────────────────────────────────
    def _retry_after(self, key: str, window: int, now: float) -> int:
        """最早一次命中滑出窗口的时刻即可重试."""
        with self._engine.connect() as conn:
            oldest = conn.execute(_sql(f'SELECT MIN(ts) FROM "{TABLE}" WHERE key = :k'), {"k": key}).scalar()
        if oldest is None:
            return 1
        remaining = window - (now - float(oldest))
        return max(1, int(remaining + 0.999))

    def _maybe_gc(self, now: float, window: int) -> None:
        """低频全表清理：删掉所有过期行，防「大量互不重复 key」导致无界增长（H83 有界性）."""
        if now - self._last_gc < _GC_EVERY_SECONDS:
            return
        self._last_gc = now
        try:
            with self._engine.begin() as conn:
                conn.execute(_sql(f'DELETE FROM "{TABLE}" WHERE ts < :c'), {"c": now - window})
        except Exception:  # pragma: no cover - GC 失败不影响判定
            logger.debug("[ratelimit] 过期行清理失败，忽略", exc_info=True)

    @property
    def tracked_keys(self) -> int:
        """当前落库的 key 数（有界性断言 / 观测用）."""
        try:
            with self._engine.connect() as conn:
                return int(conn.execute(_sql(f'SELECT COUNT(DISTINCT key) FROM "{TABLE}"')).scalar() or 0)
        except Exception:  # pragma: no cover
            return -1


def _sql(text: str) -> Any:
    """延迟导入 text()（避免模块级依赖 sqlalchemy 的导入顺序问题）."""
    from sqlalchemy import text as _text

    return _text(text)


__all__ = ["TABLE", "Decision", "SqliteSlidingWindowStore"]
