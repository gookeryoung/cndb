"""过滤字段自动索引（ADR 0221）.

**问题**：用户在界面上随手加的过滤条件**完全没有索引**。表长大后（50k 行实测）
任意过滤都是全表扫，表现为「越用越慢」。而项目里已有的三类索引（视图排序 /
数据源幂等键 / lookup 冗余列）都不覆盖这条路。

**实测收益**（SQLite，50,000 行，见 ADR 0221）：

    WHERE n >= 100 AND n < 200 ORDER BY n   无索引 1.01 ms → 有索引 0.05 ms（20×）
    WHERE s = 'name42'                      无索引 0.99 ms → 有索引 0.01 ms（99×）
    WHERE s LIKE 'name42%'                  无索引 1.58 ms → 有索引 1.59 ms（0×，仍 SCAN）

**设计要点**：

1. **白名单制**（:func:`is_indexable_op`）：只有能下推的 op 才建索引。
   ``LIKE`` 系（``contains`` / ``starts_with`` / ``ends_with``）在 SQLite 默认
   collation 下**用不上索引**（实测仍 SCAN），建了就是纯写放大，必须排除。
2. **后台惰性**（:func:`maybe_schedule_index`）：请求线程只做判定与投递，
   立即返回。同步 DDL 会把一次快查询拖成慢查询（可能锁表）。
3. **小表跳过**：行数低于 ``FILTER_INDEX_MIN_ROWS``（默认 5000）不建 ——
   小表全扫本来就快，建索引成本大于收益。
4. **上限与淘汰**：复用 ADR 0219 的 ``decide_eviction``（4 个/表 + LRU），
   永不淘汰 lookup 索引。

失败一律静默：**索引缺失只是慢，不是错**。任何异常都不得影响查询本身。
"""

from __future__ import annotations

import logging
import threading
from typing import Any

from sqlalchemy import text

from cndb.plugins.tables.services.core.index_policy import (
    SOURCE_FILTER,
    IndexInfo,
    classify_index_name,
    decide_eviction,
    filter_index_enabled,
    filter_index_limit,
    filter_index_min_rows,
    index_name_for,
    index_usage,
    max_indexes_per_table,
)

logger = logging.getLogger(__name__)

#: 能利用 B-Tree 索引下推的操作符（ADR 0221 I1）.
#:
#: **不要**为了「一致性」把 ``contains`` / ``starts_with`` / ``ends_with`` 加进来：
#: 实测它们建索引后 SQLite 仍走 SCAN（``case_sensitive_like`` 默认关闭），
#: 加进来只会让每次写入都多维护一个永远不被使用的索引。
INDEXABLE_OPS = frozenset({"=", "eq", "!=", "neq", ">", ">=", "<", "<=", "in", "not_in", "between", "date_range"})

#: 需要额外「基数抑制」的操作符（!= 在低选择性字段上建了反而更慢）
_CARDINALITY_SENSITIVE_OPS = frozenset({"!=", "neq", "not_in"})

#: 该字段 distinct 值超过此数时不建 != 索引（选择性太好 → 退回全扫更快）
DEFAULT_MAX_CARDINALITY = 100

#: 进程内已投递 / 已跳过缓存：键 = (物理表名, 列名, 操作符族)。避免每行请求都判定。
_SCHEDULED: set[tuple[str, str]] = set()
_PENDING_LOCK = threading.Lock()


def is_indexable_op(op: str) -> bool:
    """该操作符能否利用索引（ADR 0221 白名单）."""
    return (op or "").strip().lower() in INDEXABLE_OPS


def normalize_op_family(op: str) -> str:
    """把等价操作符归一到同一族（``eq`` 与 ``=`` 建同一个索引）."""
    lowered = (op or "").strip().lower()
    if lowered in ("=", "eq"):
        return "eq"
    if lowered in ("!=", "neq"):
        return "ne"
    if lowered in (">", ">=", "<", "<="):
        return "range"
    if lowered in ("in", "not_in"):
        return "in"
    if lowered in ("between", "date_range"):
        return "between"
    return lowered or "unknown"


def reset_schedule_cache() -> None:  # pragma: no cover - 测试隔离用
    with _PENDING_LOCK:
        _SCHEDULED.clear()


def _should_skip_for_cardinality(engine: Any, table_name: str, column: str, op_family: str) -> bool:
    """``!=`` / ``not_in`` 在低选择性字段上建索引反而更慢（ADR 0221 §6）.

    判定成本是一次 ``COUNT(DISTINCT col)``；只在「本来就要建索引」的路径上执行，
    且每 (表, 列) 只执行一次（结果由 ``_SCHEDULED`` 缓存覆盖）。

    取不到时**保守跳过**（宁可慢一点，也不要在错误的字段上写放大）。
    """
    if op_family not in {"ne", "in"}:
        return False
    try:
        with engine.connect() as conn:
            distinct = conn.exec_driver_sql(f'SELECT COUNT(DISTINCT "{column}") FROM "{table_name}"').scalar()
        return int(distinct or 0) > DEFAULT_MAX_CARDINALITY
    except Exception:
        logger.debug("读取 %s.%s 基数失败，跳过索引", table_name, column, exc_info=True)
        return True


def _existing_indexes(engine: Any, table_name: str) -> list[IndexInfo] | None:
    """读取该表现有索引（失败返回 ``None``，调用方据此跳过）."""
    from sqlalchemy import inspect as sa_inspect

    try:
        raw = sa_inspect(engine).get_indexes(table_name)
    except Exception:
        logger.debug("反射 %s 的索引失败，跳过过滤索引", table_name, exc_info=True)
        return None
    return [
        IndexInfo(
            name=str(idx.get("name") or ""),
            columns=[str(col) for col in (idx.get("column_names") or [])],
            source=classify_index_name(str(idx.get("name") or "")),
            last_used=index_usage.last_used(str(idx.get("name") or "")),
        )
        for idx in raw
        if idx.get("name")
    ]


def _apply_eviction(engine: Any, wanted: str, existing: list[IndexInfo]) -> bool:
    """按 ADR 0219 的上限策略腾位置；返回 ``True`` 表示可以建."""
    if any(item.name == wanted for item in existing):
        return True  # 已存在
    filter_count = sum(1 for item in existing if item.source == SOURCE_FILTER)
    if len(existing) < max_indexes_per_table() and filter_count < filter_index_limit():
        return True
    decision = decide_eviction(existing, SOURCE_FILTER)
    if decision.action == "reject":
        logger.info("跳过过滤索引 %s：%s", wanted, decision.reason)
        return False
    for victim in decision.evict:
        try:
            with engine.begin() as conn:
                conn.execute(text(f'DROP INDEX IF EXISTS "{victim}"'))
            logger.info("过滤索引 %s 淘汰了 %s（%s）", wanted, victim, decision.reason)
        except Exception:
            logger.debug("淘汰索引 %s 失败（继续尝试建新索引）", victim, exc_info=True)
    return True


def should_create_index(
    engine: Any,
    table_name: str,
    column: str,
    op: str,
    *,
    row_count: int | None = None,
) -> tuple[bool, str]:
    """判定「是否该为这个过滤条件建索引」；返回 ``(是否建, 原因)``.

    这是个**纯判定**函数（除了读一次行数 / 基数），不产生任何副作用，
    便于单测覆盖完整矩阵。真正建索引由 :func:`maybe_schedule_index` 负责。
    """
    if not filter_index_enabled():
        return False, "过滤索引已关闭（FILTER_INDEX_ENABLED=false）"
    if not is_indexable_op(op):
        return False, f"操作符 {op} 无法利用索引（ADR 0221 白名单外）"
    if not column:
        return False, "字段无物理列"

    min_rows = filter_index_min_rows()
    if row_count is not None and row_count < min_rows:
        return False, f"表仅 {row_count} 行（阈值 {min_rows}），全表扫更快"

    if _should_skip_for_cardinality(engine, table_name, column, normalize_op_family(op)):
        return False, "字段基数过高，!= 类条件下索引反而更慢"

    return True, "可建"


def maybe_schedule_index(
    engine: Any,
    table: Any,
    field_name: str,
    field: Any,
    op: str,
    *,
    row_count: int | None = None,
) -> None:
    """判定并在后台投递「为过滤条件建索引」（ADR 0221 I2）.

    **本函数必须极快且永不抛异常**：它在查询编译路径上被调用，任何延迟或异常
    都会直接变成用户可见的慢查询 / 500。
    """
    try:
        if not filter_index_enabled():
            return
        if not is_indexable_op(op):
            return
        column = getattr(field, "db_column_name", None)
        if not column:
            return
        table_name = str(getattr(table, "db_table_name", "") or "")
        if not table_name:
            return

        cache_key = (table_name, str(column))
        with _PENDING_LOCK:
            if cache_key in _SCHEDULED:
                return

        if row_count is None:
            row_count = _table_row_count(engine, table)
        ok, reason = should_create_index(engine, table_name, str(column), op, row_count=row_count)
        with _PENDING_LOCK:
            _SCHEDULED.add(cache_key)
        if not ok:
            logger.debug("跳过过滤索引 %s.%s：%s", table_name, column, reason)
            return

        _dispatch(engine, table_name, str(column))
        logger.info("已投递过滤索引：%s(%s)（字段 %s，操作符 %s）", table_name, column, field_name, op)
    except Exception:
        # 判定失败绝不影响查询本身（索引缺失只是慢）
        logger.debug("过滤索引判定失败（忽略）", exc_info=True)


def _table_row_count(engine: Any, table: Any) -> int | None:
    """读表行数；失败返回 ``None``.

    用 ``COUNT(*)`` 而不是 SQLite 的 ``MAX(id)`` 估算：软删除行与 id 空洞会让
    估算偏小，进而**错误跳过**该建的索引。COUNT(*) 实测 50k 行仅 0.03 ms
    （ADR 0221 实测），且每 (表, 列) 只执行一次（由 ``_SCHEDULED`` 缓存覆盖）。
    """
    try:
        with engine.connect() as conn:
            return int(conn.exec_driver_sql(f'SELECT COUNT(*) FROM "{table.db_table_name}"').scalar() or 0)
    except Exception:
        logger.debug("读取 %s 行数失败（跳过阈值判定）", getattr(table, "db_table_name", "?"), exc_info=True)
        return None


def _dispatch(engine: Any, table_name: str, column: str) -> None:
    """把建索引动作投递到后台线程（请求线程立即返回）."""
    from cndb.core.task_runner import spawn

    def _job() -> None:
        # 后台线程的返回值无人消费，且 `spawn` 的签名要求 `() -> None`。
        # 这里必须再兜一层 try：`create_filter_index` 内部已尽量吞异常，但任何
        # 逃逸到线程顶层的异常会触发 `PytestUnhandledThreadExceptionWarning`
        # （生产里则是 stderr 裸堆栈），而索引失败本就不该惊动任何人。
        try:
            create_filter_index(engine, table_name, column)
        except Exception:  # pragma: no cover - 防御性兜底
            logger.debug("过滤索引后台任务异常（忽略）", exc_info=True)

    spawn(f"filter-index:{table_name}.{column}", _job)


def create_filter_index(engine: Any, table_name: str, column: str) -> str | None:
    """真正建索引（在后台线程里执行）；返回索引名，跳过时返回 ``None``.

    ``CREATE INDEX IF NOT EXISTS`` 保证幂等（多 worker / 重启各自投递也不会冲突）。
    """
    wanted = index_name_for(table_name, SOURCE_FILTER, [column])
    existing = _existing_indexes(engine, table_name)
    if existing is None:
        return None
    if any(item.name == wanted for item in existing):
        index_usage.touch(wanted)
        return wanted
    if not _apply_eviction(engine, wanted, existing):
        return None
    try:
        with engine.begin() as conn:
            conn.execute(text(f'CREATE INDEX IF NOT EXISTS "{wanted}" ON "{table_name}" ("{column}")'))
    except Exception:
        logger.warning("建过滤索引 %s 失败（查询仍可用，只是慢）", wanted, exc_info=True)
        return None
    index_usage.touch(wanted)
    logger.info("过滤索引已创建：%s ON %s(%s)", wanted, table_name, column)
    return wanted


__all__ = [
    "DEFAULT_MAX_CARDINALITY",
    "INDEXABLE_OPS",
    "create_filter_index",
    "is_indexable_op",
    "maybe_schedule_index",
    "normalize_op_family",
    "reset_schedule_cache",
    "should_create_index",
]
