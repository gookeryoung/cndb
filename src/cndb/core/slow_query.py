"""慢查询聚合统计（2026-12-05 性能批次）.

问题：``core/database.py`` 只在超过阈值时打一条 warning 日志。单机部署下**没有日志聚合**，
于是「哪个 SQL 最慢、慢了几次、是不是同一个语句反复慢」只能靠人肉翻日志 —— 这正是
0.6.0 之前定位慢接口的主要成本。

做法（不引库、不落库）：

- 进程内维护「归一化语句 → 统计」的有界表（复用 :class:`cachetools.TTLCache` 的容量 + 空闲
  淘汰，与 ``core/ratelimit.py`` 同一取舍）；
- 归一化只做**参数抹平**（把字面量常量替换成 ``?``），避免每行数据都变成一个 key；
- 对外暴露 Top-N（按总耗时）与总量指标，供 ``/api/health/ready`` 之外的诊断端点读取；
- 统计本身要极便宜：只在**超过阈值**的语句上累加，正常查询零开销。

为什么不做全量统计（所有语句都计数）：那会给每条 SQL 加两次字典操作，而真正的排障信号
只在高耗时语句里；全量计数还会让「快但高频」的语句长期占据 Top-N，掩盖真实慢点。
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass, field

from cachetools import TTLCache

#: 有界表容量：单进程同时「慢过」的不同语句形态远小于此值
DEFAULT_MAX_ENTRIES = 256
#: 同一语句的耗时样本保留条数（只保留最大值与最近值，不需要全量样本）
MAX_SAMPLES = 5

#: 字面量常量归一化：数字 / 字符串 / 占位列表，统一成 ``?``，让同构语句聚成一个 key
_NUMBER_RE = re.compile(r"\b\d+(?:\.\d+)?\b")
_STRING_RE = re.compile(r"'(?:[^'\\]|\\.)*'")
_IN_LIST_RE = re.compile(r"\?[\s,?]*\?")


def normalize_statement(statement: str) -> str:
    """把 SQL 归一化成「语句形态」（抹掉字面量与 IN 列表长度差异）.

    只用于聚合 key，不用于回放或审计；因此宁可粗一点：
    数字 → ``?``、字符串字面量 → ``?``、连续占位符（``?, ?, ?``）→ ``?``、
    折叠多余空白。
    """
    text = _STRING_RE.sub("?", statement)
    text = _NUMBER_RE.sub("?", text)
    text = _IN_LIST_RE.sub("?", text)
    return " ".join(text.split())[:300]


@dataclass
class QueryStats:
    """单条「语句形态」的累计统计."""

    statement: str
    count: int = 0
    total_seconds: float = 0.0
    max_seconds: float = 0.0
    last_seconds: float = 0.0
    last_seen: float = field(default_factory=time.monotonic)

    @property
    def avg_seconds(self) -> float:
        return (self.total_seconds / self.count) if self.count else 0.0

    def as_dict(self) -> dict[str, object]:
        return {
            "statement": self.statement,
            "count": self.count,
            "total_ms": round(self.total_seconds * 1000, 1),
            "avg_ms": round(self.avg_seconds * 1000, 1),
            "max_ms": round(self.max_seconds * 1000, 1),
            "last_ms": round(self.last_seconds * 1000, 1),
        }


def _MAX_KEY(stats: QueryStats) -> float:
    return stats.max_seconds


def _TOTAL_KEY(stats: QueryStats) -> float:
    return stats.total_seconds


class SlowQueryRegistry:
    """进程内慢查询聚合表（线程安全、有界）."""

    def __init__(self, *, max_entries: int = DEFAULT_MAX_ENTRIES, ttl_seconds: float = 3600.0) -> None:
        self._entries: TTLCache[str, QueryStats] = TTLCache(maxsize=max(8, max_entries), ttl=max(60.0, ttl_seconds))
        self._lock = threading.Lock()
        # 全局计数：即使语句形态被淘汰，「慢过多少次、总慢多久」仍然可读
        self.total_slow = 0
        self.total_seconds = 0.0
        self.evictions = 0

    def record(self, statement: str, elapsed: float) -> None:
        """记录一次超阈值的 SQL（只在慢查询路径调用，正常查询零开销）."""
        key = normalize_statement(statement)
        with self._lock:
            stats = self._entries.get(key)
            if stats is None:
                if len(self._entries) >= self._entries.maxsize:
                    self.evictions += 1
                stats = QueryStats(statement=key)
                self._entries[key] = stats
            stats.count += 1
            stats.total_seconds += elapsed
            stats.last_seconds = elapsed
            stats.last_seen = time.monotonic()
            stats.max_seconds = max(stats.max_seconds, elapsed)
            self.total_slow += 1
            self.total_seconds += elapsed

    def top(self, limit: int = 10, *, order: str = "total") -> list[dict[str, object]]:
        """按总耗时（默认）或最大值取 Top-N."""
        with self._lock:
            rows = list(self._entries.values())
        key = _MAX_KEY if order == "max" else _TOTAL_KEY
        rows.sort(key=key, reverse=True)
        return [row.as_dict() for row in rows[: max(1, limit)]]

    def snapshot(self, limit: int = 10) -> dict[str, object]:
        """诊断端点载荷：总量指标 + Top-N（按总耗时）。"""
        with self._lock:
            tracked = len(self._entries)
            total_slow = self.total_slow
            total_seconds = self.total_seconds
            evictions = self.evictions
        return {
            "total_slow_queries": total_slow,
            "total_slow_ms": round(total_seconds * 1000, 1),
            "tracked_statements": tracked,
            "evictions": evictions,
            "top": self.top(limit),
        }

    def reset(self) -> None:  # pragma: no cover - 测试 / 运维重启用
        with self._lock:
            self._entries.clear()
            self.total_slow = 0
            self.total_seconds = 0.0
            self.evictions = 0


#: 进程级单例（database.py 的慢查询钩子直接写这里）
slow_queries = SlowQueryRegistry()


__all__ = [
    "DEFAULT_MAX_ENTRIES",
    "MAX_SAMPLES",
    "QueryStats",
    "SlowQueryRegistry",
    "normalize_statement",
    "slow_queries",
]
