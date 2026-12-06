"""物理表索引上限与淘汰判定（ADR 0219 P0）.

**问题**（2026-12-06 实测复现，见 ADR 0219「核心缺陷」）：

1. ``ensure_match_keys_index`` 的索引名是常量 ``ix_{table}_match``，配
   ``CREATE INDEX IF NOT EXISTS`` —— 同一张表先后被两个同步任务用**不同** match_keys
   写时，第二次因同名被静默跳过。新任务的幂等键**没有索引**，退化成全表扫，
   而且因为进程内缓存已记「已建」，连日志都没有。
2. 排序索引的槽位淘汰是「满了就淘汰槽位 1」，而槽位 1 是**创建最早**的那个，
   不是「最久没用」的 —— 热点视图的索引可能被冷门视图挤掉。

**做法**（不引依赖）：

- 索引名必须**带列签名**，让「不同 match_keys」得到不同索引（:func:`index_name_for`）；
- 上限集中在本模块判定（:func:`decide_eviction`），不在调用点各自散落阈值；
- 淘汰判据改为「最近未使用」（:class:`IndexUsage` 记录进程内访问时间）；
- **lookup 索引不参与淘汰**：它是 lookup 过滤 / 排序下推的前提，成本固定（单列）。

明确不做（ADR 0219 D1/D2）：不推断「哪列该建索引」，不做周期重建。
"""

from __future__ import annotations

import hashlib
import threading
import time
from dataclasses import dataclass, field
from typing import Literal

from cndb.core.config import settings

#: 索引来源分类。淘汰策略按来源区分：读路径索引受保护，写路径索引可回收。
SOURCE_MATCH_KEYS = "match_keys"
SOURCE_SORT = "sort"
SOURCE_LOOKUP = "lookup"
#: 过滤字段索引（ADR 0221）：用户实际用过的过滤条件按需建，写路径属性
SOURCE_FILTER = "filter"
SOURCE_OTHER = "other"

#: 不允许被淘汰的来源（读路径前提，且成本固定）
_PROTECTED_SOURCES = frozenset({SOURCE_LOOKUP})

#: 索引名前缀（与 ddl.py / write.py / filter_index.py 现有命名保持兼容）
_MATCH_KEYS_PREFIX = "ix_{table}_match"
_SORT_PREFIX = "ix_{table}_sort_"
_FILTER_PREFIX = "ix_{table}_filter"


def _column_signature(columns: list[str] | tuple[str, ...]) -> str:
    """列集合的稳定短签名（拼进索引名）.

    用哈希而非明文：长列名会把索引名撑爆；SQLite 对标识符长度没有硬限制，
    但可读性差且容易在日志里被截断。列序参与签名 —— ``(a, b)`` 与 ``(b, a)``
    是不同的索引（复合索引的最左前缀原则），不能合并。
    """
    raw = "|".join(str(col).strip().strip('"') for col in columns)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8]


def index_name_for(table_name: str, source: str, columns: list[str] | tuple[str, ...]) -> str:
    """生成索引名（**必须**带列签名，否则不同列会撞名，见模块 docstring 问题 1）.

    - ``match_keys`` → ``ix_{table}_match_{sig}``
    - ``sort``       → ``ix_{table}_sort_{sig}``（槽位由 ddl.py 追加，本函数不含槽位）
    - ``filter``     → ``ix_{table}_filter_{sig}``（ADR 0221）
    - 其他来源        → ``ix_{table}_{source}_{sig}``
    """
    sig = _column_signature(columns)
    if source == SOURCE_MATCH_KEYS:
        return f"{_MATCH_KEYS_PREFIX.format(table=table_name)}_{sig}"
    if source == SOURCE_SORT:
        return f"{_SORT_PREFIX.format(table=table_name)}_{sig}"
    if source == SOURCE_FILTER:
        return f"{_FILTER_PREFIX.format(table=table_name)}_{sig}"
    return f"ix_{table_name}_{source}_{sig}"


def classify_index_name(index_name: str) -> str:
    """从索引名反推来源（用于诊断任务枚举，无需额外元数据）.

    真实索引名样例（便于核对）：

    - ``ix_table_ab12_lk_field_34cd_first``（lookup，见 ``lookup_column_names``）
    - ``ix_table_ab12_match_2c54892c``（数据源幂等键）
    - ``ix_table_ab12_sort_1_1758190d``（视图排序，槽位 + 方向签名）
    """
    # 判定顺序有意义：**带来源标记的都先于裸 `_filter_` 判定**。
    #
    # 踩过的坑（2026-12-06 单测实证）：物理表名本身可能含 `_filter_`，例如
    # `t_filter` 表上的 lookup 索引 `ix_t_filter__lk_ref_first` —— 若按
    # `"_filter_" in name` 优先匹配，它会被误判成 filter 索引而参与过滤索引的
    # 配额与淘汰，于是「淘汰过滤索引」时可能删掉 lookup 索引，破坏读路径。
    #
    # 规则：`_lk_` / `_match_` / `_sort_` 是**来源专属**标记，先判；
    # `_filter_` 是唯一可能与表名撞车的，放最后。
    if "_lk_" in index_name:
        return SOURCE_LOOKUP
    if "_match_" in index_name:
        return SOURCE_MATCH_KEYS
    if "_sort_" in index_name:
        return SOURCE_SORT
    if "_filter_" in index_name:
        return SOURCE_FILTER
    return SOURCE_OTHER


@dataclass(slots=True)
class IndexInfo:
    """一个已存在的二级索引（诊断 / 淘汰判定用）."""

    name: str
    columns: list[str]
    source: str
    #: 最近一次被「用到」（命中调用）的 monotonic 时间；未知 = 0（最容易被淘汰）
    last_used: float = 0.0

    @property
    def protected(self) -> bool:
        return self.source in _PROTECTED_SOURCES


@dataclass(slots=True)
class Eviction:
    """淘汰判定的结果."""

    action: Literal["create", "evict_then_create", "reject"]
    evict: list[str] = field(default_factory=list)
    reason: str = ""


def max_indexes_per_table() -> int:
    """单表二级索引总数上限（含所有来源）."""
    return max(1, int(getattr(settings, "TABLE_MAX_INDEXES", 12)))


def match_keys_index_limit() -> int:
    """单表 match_keys 索引数量上限（写路径，可回收）."""
    return max(1, int(getattr(settings, "MATCH_KEYS_INDEX_LIMIT", 6)))


def sort_index_limit() -> int:
    """单表排序索引槽位上限（沿用 ddl.py 的历史值，ADR 0046 D4）."""
    return max(1, int(getattr(settings, "SORT_INDEX_LIMIT", 3)))


def filter_index_limit() -> int:
    """单表过滤字段索引上限（ADR 0221 D3）.

    一张表常见的过滤字段就几个；超过这个数说明用户在乱用过滤，
    继续建只会让写入变慢而查询收益递减。
    """
    return max(1, int(getattr(settings, "FILTER_INDEX_LIMIT", 4)))


def filter_index_min_rows() -> int:
    """表行数达到该值才值得建过滤索引（ADR 0221 I4）.

    小表全表扫本来就快（5000 行约 0.1 ms），建索引的成本大于收益。
    """
    return max(0, int(getattr(settings, "FILTER_INDEX_MIN_ROWS", 5000)))


def filter_index_enabled() -> bool:
    """过滤索引总开关（ADR 0221）."""
    return bool(getattr(settings, "FILTER_INDEX_ENABLED", True))


def _lru_first(candidates: list[IndexInfo]) -> IndexInfo | None:
    """最久未使用的那个（``last_used`` 小者优先；为 0 的优先淘汰）."""
    if not candidates:
        return None
    return min(candidates, key=lambda item: (item.last_used, item.name))


def decide_eviction(existing: list[IndexInfo], source: str) -> Eviction:
    """判定「要建一个新索引」时是否可行，以及要不要先淘汰.

    Args:
        existing: 该物理表**现有**的二级索引。
        source: 待建索引的来源（:data:`SOURCE_MATCH_KEYS` / :data:`SOURCE_SORT` / ...）。

    Returns:
        - ``create``：直接建，不需要淘汰；
        - ``evict_then_create``：先删除 ``evict`` 列出的索引，再建；
        - ``reject``：不可建（受保护索引占满且无可回收空间），``reason`` 说明原因。

    判定顺序（**先总量、后来源配额**）：

    1. 来源配额：``match_keys`` 单独限 6、``sort`` 限 3（槽位由调用方管理，这里只看数量）；
    2. 总量：单表二级索引 ≤ ``TABLE_MAX_INDEXES``；
    3. 淘汰候选只取**同来源**的索引 —— 不跨来源淘汰。理由：跨来源淘汰容易出现
       「为了建写索引而删掉读索引」的反向优化，而写索引的收益本就低于读索引。
    """
    same_source = [item for item in existing if item.source == source]

    quota = None
    if source == SOURCE_MATCH_KEYS:
        quota = match_keys_index_limit()
    elif source == SOURCE_SORT:
        quota = sort_index_limit()
    elif source == SOURCE_FILTER:
        quota = filter_index_limit()

    # 1) 来源配额已满 → 同来源内按 LRU 淘汰一个
    if quota is not None and len(same_source) >= quota:
        victim = _lru_first([item for item in same_source if not item.protected])
        if victim is None:
            return Eviction(
                action="reject",
                reason=f"{source} 索引已达上限 {quota}，且同来源索引均受保护，无法淘汰",
            )
        return Eviction(
            action="evict_then_create",
            evict=[victim.name],
            reason=f"{source} 索引达上限 {quota}，淘汰最久未用的 {victim.name}",
        )

    # 2) 总量上限 → 跨来源淘汰最久未用的**非保护**索引
    total_limit = max_indexes_per_table()
    if len(existing) >= total_limit:
        victim = _lru_first([item for item in existing if not item.protected])
        if victim is None:
            return Eviction(
                action="reject",
                reason=f"单表索引已达上限 {total_limit}，且全部为受保护索引（lookup 等）",
            )
        return Eviction(
            action="evict_then_create",
            evict=[victim.name],
            reason=f"单表索引达上限 {total_limit}，淘汰最久未用的 {victim.name}",
        )

    return Eviction(action="create")


class IndexUsage:
    """进程内「索引最近使用时间」登记（ADR 0219 D6：不落库）.

    为什么不落库：每次索引命中都写一次 usage 表，等于把读路径的优化变成写路径的
    负担 —— 与「减少写放大」的目标直接冲突。代价是重启后 ``last_used`` 归零，
    此时淘汰顺序退化为「按索引名」；运维可用 ``cndb ops repair --task tables.indexes``
    结合慢查询聚合人工判断（诊断任务会标注 ``last_used_known=False``）。
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._seen: dict[str, float] = {}

    def touch(self, index_name: str) -> None:
        with self._lock:
            self._seen[index_name] = time.monotonic()

    def last_used(self, index_name: str) -> float:
        with self._lock:
            return self._seen.get(index_name, 0.0)

    def annotate(self, infos: list[IndexInfo]) -> list[IndexInfo]:
        """给诊断结果补上 ``last_used``（不修改入参）."""
        with self._lock:
            seen = dict(self._seen)
        return [
            IndexInfo(
                name=item.name, columns=list(item.columns), source=item.source, last_used=seen.get(item.name, 0.0)
            )
            for item in infos
        ]

    def clear(self) -> None:  # pragma: no cover - 测试隔离用
        with self._lock:
            self._seen.clear()


#: 全局单例（进程内）
index_usage = IndexUsage()


__all__ = [
    "SOURCE_FILTER",
    "SOURCE_LOOKUP",
    "SOURCE_MATCH_KEYS",
    "SOURCE_OTHER",
    "SOURCE_SORT",
    "Eviction",
    "IndexInfo",
    "IndexUsage",
    "classify_index_name",
    "decide_eviction",
    "filter_index_enabled",
    "filter_index_limit",
    "filter_index_min_rows",
    "index_name_for",
    "index_usage",
    "match_keys_index_limit",
    "max_indexes_per_table",
    "sort_index_limit",
]
