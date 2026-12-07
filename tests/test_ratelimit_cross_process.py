"""跨进程限流（ADR 0227 D2 / H83）.

**核心断言**：多 worker 下限流必须跨进程精确 —— 进程内计数在 N 个 worker 下等于
阈值 × N，防爆破形同失效。这里用**真实多进程**验证，不用假的多实例。
"""

from __future__ import annotations

import multiprocessing as mp
import time
from pathlib import Path

import pytest
from sqlalchemy import create_engine

from cndb.core.ratelimit import LoginRateLimiter, SlidingWindowLimiter
from cndb.core.ratelimit_store import SqliteSlidingWindowStore


def _store(tmp_path: Path, name: str) -> SqliteSlidingWindowStore:
    engine = create_engine(f"sqlite:///{tmp_path / name}", connect_args={"check_same_thread": False})
    store = SqliteSlidingWindowStore(engine)
    assert store.ensure_schema()
    return store


class TestSchema:
    def test_ensure_schema_is_idempotent(self, tmp_path: Path) -> None:
        engine = create_engine(f"sqlite:///{tmp_path / 'a.db'}")
        store = SqliteSlidingWindowStore(engine)
        assert store.ensure_schema() is True
        assert store.ensure_schema() is True  # 再调一次不报错

    def test_ensure_schema_returns_false_on_broken_engine(self) -> None:
        """SQLite 不可用时返回 False（调用方据此降级，而不是崩）."""
        from sqlalchemy import create_engine as ce

        # 指向一个不存在的目录 → 建表必失败
        engine = ce("sqlite:////nonexistent-dir-xyz/a.db")
        store = SqliteSlidingWindowStore(engine)
        assert store.ensure_schema() is False


class TestSingleProcessSemantics:
    """窗口 / 上限语义必须与进程内实现一致."""

    def test_limit_enforced(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "s.db")
        for i in range(3):
            d = store.check_and_record("k", limit=3, window_seconds=60)
            assert d.allowed, f"第 {i + 1} 次应通过"
            assert d.hits == i
        d = store.check_and_record("k", limit=3, window_seconds=60)
        assert not d.allowed, "第 4 次应拒绝"
        assert d.retry_after >= 1

    def test_window_expiry_allows_again(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "w.db")
        assert store.check_and_record("k", limit=1, window_seconds=1).allowed
        assert not store.check_and_record("k", limit=1, window_seconds=1).allowed
        time.sleep(1.1)  # 窗口滑过后应重新允许
        assert store.check_and_record("k", limit=1, window_seconds=1).allowed

    def test_reset_clears_key(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "r.db")
        store.check_and_record("k", limit=1, window_seconds=60)
        assert not store.check_and_record("k", limit=1, window_seconds=60).allowed
        store.reset("k")
        assert store.check_and_record("k", limit=1, window_seconds=60).allowed

    def test_keys_are_isolated(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "i.db")
        store.check_and_record("a", limit=1, window_seconds=60)
        assert store.check_and_record("b", limit=1, window_seconds=60).allowed


class TestSlidingWindowLimiterIntegration:
    """`SlidingWindowLimiter` 走跨进程后端时行为不变."""

    def test_retry_after_and_record(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "lim.db")
        lim = SlidingWindowLimiter(2, 60, store=store)
        assert lim.retry_after("k") == 0
        lim.record("k")
        assert lim.retry_after("k") == 0
        lim.record("k")
        assert lim.retry_after("k") >= 1  # 达上限
        lim.reset("k")
        assert lim.retry_after("k") == 0

    def test_login_limiter_dual_dimension(self, tmp_path: Path) -> None:
        """账号维度与 IP 维度共享 store，但 key 前缀不同 → 互不干扰."""
        store = _store(tmp_path, "login.db")
        lim = LoginRateLimiter(2, 60, store=store)
        lim.record_failure("bob", "1.1.1.1")
        lim.record_failure("bob", "1.1.1.1")
        assert lim.retry_after("bob", "1.1.1.1") >= 1, "账号维度应达上限"
        assert lim.retry_after("alice", "1.1.1.1") == 0, "别的账号不受影响"
        # IP 维度阈值是账号的 4 倍，2 次失败未达上限
        assert lim.user_limiter.retry_after("user:bob") >= 1


# ── 真实多进程：这是本文件存在的理由 ───────────────────────────
def _mp_worker(args: tuple[str, int, int, int]) -> int:
    """子进程：对同一 key 尝试 n 次，返回被允许的次数."""
    db_path, key, n, limit = args
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    store = SqliteSlidingWindowStore(engine)
    store.ensure_schema()
    allowed = 0
    for _ in range(n):
        if store.check_and_record(key, limit=limit, window_seconds=300).allowed:
            allowed += 1
    engine.dispose()
    return allowed


class TestCrossProcess:
    def test_limit_is_exact_across_processes(self, tmp_path: Path) -> None:
        """**核心回归**：4 进程各试 50 次、limit=30 → 恰好通过 30 次.

        进程内实现下这里会是 30×4=120（每进程各自计数），防爆破失效。
        """
        db = tmp_path / "mp.db"
        engine = create_engine(f"sqlite:///{db}")
        SqliteSlidingWindowStore(engine).ensure_schema()
        engine.dispose()

        limit, per_proc, procs = 30, 50, 4
        with mp.get_context("spawn").Pool(procs) as pool:
            results = pool.map(_mp_worker, [(str(db), "shared", per_proc, limit)] * procs)

        total = sum(results)
        assert total == limit, (
            f"跨进程限流不精确：限 {limit} 实际通过 {total}（各进程 {results}）—— "
            "计数没有共享，多 worker 下防爆破会失效"
        )


class TestBoundedness:
    """H83 顺带要求：key 表有界（大量互不重复 key 不得无界增长）."""

    def test_tracked_keys_reports_count(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "b.db")
        for i in range(5):
            store.check_and_record(f"k{i}", limit=5, window_seconds=60)
        assert store.tracked_keys == 5

    @pytest.mark.slow
    def test_gc_removes_expired_rows(self, tmp_path: Path) -> None:
        store = _store(tmp_path, "gc.db")
        store.check_and_record("old", limit=5, window_seconds=1)
        # 强制触发 GC（把上次 GC 时间推远）
        store._last_gc = 0.0
        time.sleep(1.1)
        store.check_and_record("fresh", limit=5, window_seconds=1)
        # 过期行被全表清理后，"old" 不再跟踪
        assert store.tracked_keys <= 1
