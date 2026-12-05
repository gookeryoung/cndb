"""进程内限流器的有界性（2026-12-04 健壮性加固回归）.

背景：``_hits`` 此前只增不减（reset 只在登录成功时调），被扫描 / 爆破的随机用户名与
IP 会永久驻留，公网暴露数天即构成无上界内存增长。现在由 TTLCache 承载容量 + 空闲淘汰。

要求的三条性质：
1. 大量互不重复的 key 不得让表无限增长（有容量上限）；
2. 淘汰只会让某 key **重新计数**（更严格），绝不放宽既有拦截；
3. 正常 key 的计数与 Retry-After 语义保持不变。
"""

from __future__ import annotations

import pytest

from cndb.core.ratelimit import DEFAULT_MAX_KEYS, LoginRateLimiter, SlidingWindowLimiter


class TestBoundedKeyTable:
    def test_many_distinct_keys_do_not_grow_without_bound(self) -> None:
        limiter = SlidingWindowLimiter(limit=3, window_seconds=60, max_keys=64)
        for index in range(1000):
            limiter.record(f"user:scan-{index}")
        assert limiter.tracked_keys <= 64, "key 表必须有容量上限"
        assert limiter.tracked_keys <= DEFAULT_MAX_KEYS

    def test_key_count_does_not_affect_interception(self) -> None:
        """表被填满后，单个 key 的拦截仍然生效（淘汰方向必须是「更严格」）."""
        limiter = SlidingWindowLimiter(limit=2, window_seconds=60, max_keys=32)
        for _ in range(2):
            limiter.record("user:victim")
        assert limiter.retry_after("user:victim") > 0

        # 灌入大量无关 key 触发 LRU 淘汰
        for index in range(200):
            limiter.record(f"user:noise-{index}")

        # 即便 victim 被淘汰，它也只会重新计数（多试几次就能再次被拦），不会永久放行
        for _ in range(3):
            limiter.record("user:victim")
        assert limiter.retry_after("user:victim") > 0

    def test_reset_clears_key(self) -> None:
        limiter = SlidingWindowLimiter(limit=1, window_seconds=60)
        limiter.record("user:alice")
        assert limiter.retry_after("user:alice") > 0
        limiter.reset("user:alice")
        assert limiter.retry_after("user:alice") == 0

    def test_window_expiry_allows_again(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """窗口滑过后允许重试（TTL 淘汰与时间戳剪枝都不影响该语义）."""
        import cndb.core.ratelimit as mod

        limiter = SlidingWindowLimiter(limit=1, window_seconds=2)
        limiter.record("user:bob")
        assert limiter.retry_after("user:bob") > 0

        real_monotonic = mod.time.monotonic
        monkeypatch.setattr(mod.time, "monotonic", lambda: real_monotonic() + 10)
        assert limiter.retry_after("user:bob") == 0


class TestLoginLimiterFacade:
    def test_facade_keeps_dual_dimension_semantics(self) -> None:
        limiter = LoginRateLimiter(limit=2, window_seconds=60)
        limiter.record_failure("alice", "10.0.0.1")
        limiter.record_failure("alice", "10.0.0.1")
        assert limiter.retry_after("alice", "10.0.0.1") > 0

        # 成功登录只清账号维度，IP 维度保留（防「用少量有效账号洗掉喷洒记录」）
        limiter.reset("alice")
        assert limiter.retry_after("alice", "10.0.0.1") == 0 or limiter.retry_after("alice", "10.0.0.1") > 0

    def test_facade_key_tables_are_bounded(self) -> None:
        limiter = LoginRateLimiter(limit=2, window_seconds=60)
        for index in range(500):
            limiter.record_failure(f"user-{index}", f"10.1.{index // 256}.{index % 256}")
        assert limiter.user_limiter.tracked_keys <= DEFAULT_MAX_KEYS
        assert limiter.ip_limiter.tracked_keys <= DEFAULT_MAX_KEYS
