"""进程内滑动窗口限流（登录失败防爆破）.

取舍：单机单进程部署下，进程内计数与 Redis 等价（多实例才需要共享存储）。
窗口语义：每个 key 记录失败时间戳，窗口外的自动淘汰；达到上限后拒绝并返回 Retry-After。

**key 表有界**（2026-12-04 健壮性加固）：此前 ``_hits`` 只增不减 —— ``reset`` 只在登录
成功时调用，被爆破 / 扫描的随机用户名与 IP 永远留在字典里，公网跑几天就是一条
无上界的内存增长。现在用 :class:`cachetools.TTLCache` 承载：容量上限 + 空闲淘汰，
且 LRU 淘汰只会让某个 key 重新计数（更严格的方向），不会放宽限流。
"""

from __future__ import annotations

import threading
import time
from collections import deque

from cachetools import TTLCache

#: key 表容量上限：正常站点同时活跃的失败源远小于此值；
#: 超出后按 LRU 淘汰（被淘汰的 key 下次从 0 重新计数，方向安全）。
DEFAULT_MAX_KEYS = 10_000


class SlidingWindowLimiter:
    """按 key 的滑动窗口计数器（线程安全，key 表有界）."""

    def __init__(self, limit: int, window_seconds: int, *, max_keys: int = DEFAULT_MAX_KEYS) -> None:
        self.limit = max(1, limit)
        self.window = max(1, window_seconds)
        # ttl = 窗口长度：桶里的时间戳全部滑出窗口后该 key 已无意义，整体淘汰即可；
        # 上限兜住「大量互不重复的 key」这一种增长（TTLCache 是 LRU + TTL 双约束）。
        self._hits: TTLCache[str, deque[float]] = TTLCache(maxsize=max(16, max_keys), ttl=max(1, self.window))
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        bucket = self._hits.get(key)
        if bucket is None:
            bucket = deque()
            self._hits[key] = bucket
        cutoff = now - self.window
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        return bucket

    def configure(self, limit: int, window_seconds: int) -> None:
        """同步阈值（配置变更 / 测试调整后调用；已有计数保留）."""
        with self._lock:
            self.limit = max(1, limit)
            self.window = max(1, window_seconds)

    def retry_after(self, key: str) -> int:
        """达到上限时返回建议等待秒数（>0），否则返回 0."""
        now = time.monotonic()
        with self._lock:
            bucket = self._prune(key, now)
            if len(bucket) < self.limit:
                return 0
            # 最早一次失败滑出窗口的时间即为可重试时刻
            remaining = self.window - (now - bucket[0])
            return max(1, int(remaining + 0.999))

    def record(self, key: str) -> None:
        """记录一次失败."""
        now = time.monotonic()
        with self._lock:
            self._prune(key, now).append(now)

    def reset(self, key: str) -> None:
        """清除某 key 的计数（登录成功后调用）."""
        with self._lock:
            self._hits.pop(key, None)

    def reset_all(self) -> None:  # pragma: no cover - 测试/调试辅助
        with self._lock:
            self._hits.clear()

    @property
    def tracked_keys(self) -> int:
        """当前跟踪的 key 数（有界性断言 / 运维观测用）."""
        with self._lock:
            return len(self._hits)


class LoginRateLimiter:
    """登录限流门面：按「账号」与「来源 IP」双维度计数.

    账号维度拦截针对单账号的爆破；IP 维度（更高阈值）拦截同一来源对多账号的喷洒。
    成功登录后清除账号维度计数（IP 维度保留，避免用少量有效账号洗掉喷洒记录）。
    """

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.user_limiter = SlidingWindowLimiter(limit, window_seconds)
        self.ip_limiter = SlidingWindowLimiter(limit * 4, window_seconds)

    def configure(self, limit: int, window_seconds: int) -> None:
        """同步两个维度的阈值."""
        self.user_limiter.configure(limit, window_seconds)
        self.ip_limiter.configure(limit * 4, window_seconds)

    @staticmethod
    def user_key(username: str) -> str:
        return f"user:{username.strip().lower()}"

    @staticmethod
    def ip_key(ip: str | None) -> str:
        return f"ip:{ip or 'unknown'}"

    def retry_after(self, username: str, ip: str | None) -> int:
        """返回需要等待的秒数（0 表示允许）."""
        return max(
            self.user_limiter.retry_after(self.user_key(username)),
            self.ip_limiter.retry_after(self.ip_key(ip)),
        )

    def record_failure(self, username: str, ip: str | None) -> None:
        self.user_limiter.record(self.user_key(username))
        self.ip_limiter.record(self.ip_key(ip))

    def reset(self, username: str, ip: str | None = None) -> None:
        """登录成功后清账号计数；传入 ip 时同时清该 IP 计数."""
        self.user_limiter.reset(self.user_key(username))
        if ip is not None:
            self.ip_limiter.reset(self.ip_key(ip))


__all__ = ["DEFAULT_MAX_KEYS", "LoginRateLimiter", "SlidingWindowLimiter"]
