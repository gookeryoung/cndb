"""跨进程租约：写闸互斥 + 定时任务去重（ADR 0227 D3/D4 / H84/H85）.

**为什么必须用真实多进程**：单进程内测不出「两个 worker 各持一把锁」这个缺陷 ——
那正是多 worker 下数据损坏的成因。这里用 `mp.get_context("spawn")` 起真进程。
"""

from __future__ import annotations

import multiprocessing as mp
import time
from pathlib import Path

import pytest
from sqlalchemy import create_engine

from cndb.core.singleton_lease import SqliteLeaseStore


def _store(path: Path | str, name: str = "lease.db") -> SqliteLeaseStore:
    engine = create_engine(
        f"sqlite:///{path if isinstance(path, str) else path / name}", connect_args={"check_same_thread": False}
    )
    store = SqliteLeaseStore(engine)
    assert store.ensure_schema()
    return store


class TestSchema:
    def test_ensure_schema_idempotent(self, tmp_path: Path) -> None:
        engine = create_engine(f"sqlite:///{tmp_path / 'a.db'}")
        store = SqliteLeaseStore(engine)
        assert store.ensure_schema() is True
        assert store.ensure_schema() is True

    def test_broken_engine_returns_false(self) -> None:
        engine = create_engine("sqlite:////nonexistent-dir-xyz/a.db")
        assert SqliteLeaseStore(engine).ensure_schema() is False


class TestWriteGate:
    """H84：同一 resource 只允许一个持有者."""

    def test_same_process_second_acquire_fails(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_gate(1, ttl_seconds=60, owner="a")
        assert not store.acquire_gate(1, ttl_seconds=60, owner="b"), "第二个持有者应被拒"

    def test_different_resources_independent(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_gate(1, ttl_seconds=60, owner="a")
        assert store.acquire_gate(2, ttl_seconds=60, owner="a"), "不同资源应互不影响"

    def test_release_allows_reacquire(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_gate(1, ttl_seconds=60, owner="a")
        store.release_gate(1, owner="a")
        assert store.acquire_gate(1, ttl_seconds=60, owner="b")

    def test_release_only_by_owner(self, tmp_path: Path) -> None:
        """**关键**：非持有者 release 不得删掉他人的租约（否则互斥形同失效）."""
        store = _store(tmp_path)
        assert store.acquire_gate(1, ttl_seconds=60, owner="owner-a")
        store.release_gate(1, owner="intruder")
        assert not store.acquire_gate(1, ttl_seconds=60, owner="b"), "他人租约被误删了"

    def test_expired_lease_can_be_taken_over(self, tmp_path: Path) -> None:
        """TTL 是进程被强杀后的唯一出路 —— 否则该表永久不可导入（H84）."""
        store = _store(tmp_path)
        assert store.acquire_gate(1, ttl_seconds=0.05, owner="dead-process")
        time.sleep(0.1)
        assert store.acquire_gate(1, ttl_seconds=60, owner="new-process"), "过期租约应可接管"

    def test_gate_context_raises_when_held(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_gate(1, ttl_seconds=60, owner="other")
        with pytest.raises(RuntimeError, match="仍在执行"), store.gate(1, ttl_seconds=60):
            pass

    def test_gate_context_releases_on_exit(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        with store.gate(1, ttl_seconds=60):
            pass
        with store.gate(1, ttl_seconds=60):
            pass  # 能再次进入 = 已释放

    def test_gate_context_releases_on_exception(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        with pytest.raises(ValueError), store.gate(1, ttl_seconds=60):
            raise ValueError("boom")
        with store.gate(1, ttl_seconds=60):
            pass


class TestTaskLease:
    """H85：同一轮定时任务只跑一次."""

    def test_acquire_and_release(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_lease("fts", ttl_seconds=60, owner="a")
        assert not store.acquire_lease("fts", ttl_seconds=60, owner="b"), "同一轮应被拒"
        store.release_lease("fts", owner="a")
        assert store.acquire_lease("fts", ttl_seconds=60, owner="b"), "释放后应可获取"

    def test_expiry_allows_next_round(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_lease("fts", ttl_seconds=0.05, owner="a")
        time.sleep(0.1)
        assert store.acquire_lease("fts", ttl_seconds=60, owner="b"), "过期后下一轮应能获取"

    def test_release_only_by_owner(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_lease("fts", ttl_seconds=60, owner="a")
        store.release_lease("fts", owner="intruder")
        assert not store.acquire_lease("fts", ttl_seconds=60, owner="b")

    def test_different_names_independent(self, tmp_path: Path) -> None:
        store = _store(tmp_path)
        assert store.acquire_lease("fts", ttl_seconds=60, owner="a")
        assert store.acquire_lease("storage", ttl_seconds=60, owner="a")


# ── 真实多进程 ────────────────────────────────────────────────
def _mp_try_gate(args: tuple[str, int]) -> bool:
    db_path, resource_id = args
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    store = SqliteLeaseStore(engine)
    store.ensure_schema()
    got = store.acquire_gate(resource_id, ttl_seconds=60)
    if got:
        time.sleep(0.3)  # 模拟导入耗时
        store.release_gate(resource_id)
    engine.dispose()
    return got


class TestCrossProcess:
    def test_only_one_process_acquires_same_gate(self, tmp_path: Path) -> None:
        """**核心回归**：4 进程抢同一表 → 恰好 1 个成功.

        进程内实现下 4 个进程会**全部**成功（各自一把锁），同表并发导入 → 数据损坏。
        """
        db = tmp_path / "mp_gate.db"
        engine = create_engine(f"sqlite:///{db}")
        SqliteLeaseStore(engine).ensure_schema()
        engine.dispose()

        with mp.get_context("spawn").Pool(4) as pool:
            results = pool.map(_mp_try_gate, [(str(db), 42)] * 4)

        winners = sum(1 for r in results if r)
        assert winners == 1, (
            f"跨进程写闸失效：{winners} 个进程同时占到同一张表的写闸（应为 1）—— 同表并发导入会导致数据损坏"
        )

    def test_different_tables_across_processes(self, tmp_path: Path) -> None:
        """不同表之间不应互相阻塞."""
        db = tmp_path / "mp_multi.db"
        engine = create_engine(f"sqlite:///{db}")
        SqliteLeaseStore(engine).ensure_schema()
        engine.dispose()
        with mp.get_context("spawn").Pool(4) as pool:
            results = pool.map(_mp_try_gate, [(str(db), i) for i in range(4)])
        assert sum(1 for r in results if r) == 4, "不同表的写闸被错误地互斥了"
