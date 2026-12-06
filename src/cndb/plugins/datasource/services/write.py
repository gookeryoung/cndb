"""落表 —— 把归一后的行按 ``match_keys`` 幂等写入目标数据表.

复用 tables 的 ``Importer``（analyze → execute），因此校验、未知列策略、
行级写范围与审计口径与既有导入链路完全一致；本模块只负责把结果压成
``datasource_sync_run`` 需要的计数字段。

幂等由应用层「先查后写」保证（ADR 0006 已确认不引入复合唯一索引）：
同一 ``match_keys`` 组合重复运行只会更新既有行，不会新增重复行。

ADR 0034 D6 扩展：为目标表按 ``match_keys`` 建**非唯一**复合索引（幂等
``CREATE INDEX IF NOT EXISTS``）——千万行级大表上「先查后写」的批量 OR
查询没有索引会退化为全表扫描。非唯一不改变应用层幂等口径（0006 否决的
是唯一约束，普通索引只加速查找）。

多 job 分列写同一行时使用 ``partial=True``：只更新本次 job 实际提供的列，
未提供的列保持原值，避免不同周期/复权任务互相把对方的 JSON 列清空。

ADR 0019 扩展（仅 ``llm_prompt`` 链路会打开）：

- ``auto_add_fields``：目标空表时自动补字段（``unknown_cols_strategy="add_text_field"``）；
- ``auto_match_keys``：任务没配幂等键时从行数据推断，推断成功则按推断键做 upsert。
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import text

logger = logging.getLogger(__name__)

# 进程内已建索引缓存（ADR 0039 D5）：键 = (物理表名, 建索引的列名元组)。
# 流式落表每批都会调用 ensure_match_keys_index，重复执行 DDL + 提交属固定开销；
# 索引本身仍是 CREATE INDEX IF NOT EXISTS，多进程 / 重启各自首轮建一次，幂等无冲突。
_INDEXED_KEY_SETS: set[tuple[str, tuple[str, ...]]] = set()


@dataclass(slots=True)
class WriteOutcome:
    """一次落库的计数结果（对应 datasource_sync_run 的 fetched / inserted / updated / skipped）."""

    fetched: int = 0
    inserted: int = 0
    updated: int = 0
    skipped: int = 0
    failed_rows: int = 0
    # 本次自动新增的字段名（ADR 0019；非空表 / 非 llm_prompt 时为空）
    auto_fields: list[str] = field(default_factory=list)
    # 本次实际使用的幂等键（含自动推断结果，供 runner 回填 job.match_keys）
    match_keys: list[str] = field(default_factory=list)

    @property
    def changed(self) -> int:
        return self.inserted + self.updated


def upsert_rows(
    engine: Any,
    db: Any,
    table: Any,
    rows: Sequence[dict[str, Any]],
    *,
    match_keys: Sequence[str] = (),
    user: Any = None,
    auto_add_fields: bool = False,
    auto_match_keys: bool = False,
    light: bool = False,
) -> WriteOutcome:
    """按 ``match_keys`` 幂等落表.

    Args:
        engine: SQLAlchemy Engine（动态表写入用）。
        db: SQLAlchemy Session（字段元数据与 link 关联表用）。
        table: 目标 ``DataTable``。
        rows: 已归一的行（列名 = 目标字段名）。
        match_keys: 幂等键（目标字段名）；为空退化为纯追加。
        user: 触发同步的用户，用于行级写范围判定；定时任务传 ``None``。
        auto_add_fields: 目标表为空时自动补字段（ADR 0019；仅 llm_prompt 打开）。
        auto_match_keys: ``match_keys`` 为空时自动推断幂等键（ADR 0019）。
        light: 轻量落表（ADR 0035 D2）：跳过列画像 / 参考列推荐 / 清洗建议 /
            全表选项同步。校验、幂等匹配、未知列规划与写入结果不变。
            同时跳过同步链路不消费的预览构建，并复用校验产出的归一值
            （ADR 0037 / 原 0040 D5），逐格校验语义不变。
    """
    if not rows:
        return WriteOutcome()

    from cndb.plugins.datasource.services.auto_table import candidate_names, infer_match_keys
    from cndb.plugins.tables.services.importing.importer import Importer

    keys = [key for key in match_keys if key]
    ensure_match_keys_index(db, table, keys)
    importer = Importer(engine, db, table, user=user, partial=True)
    # content 占位为空串：行已解析好，走 rows 入口（与 import_api 的 JSON 数组导入同口径）
    analysis = importer.analyze("", rows=list(rows), match_keys=keys or None, light=light, preview=not light)

    # ── ADR 0019：自动幂等键 —— upsert 分类依赖 match_keys，推断出键后需重新 analyze ──
    if auto_match_keys and not keys:
        field_names = [item.name for item in table.active_fields()]
        inferred = infer_match_keys(rows, candidate_names(rows, field_names))
        if inferred:
            keys = inferred
            analysis = importer.analyze("", rows=list(rows), match_keys=keys, light=light, preview=not light)

    # 自动补字段必须走 execute 的 add_text_field 策略：由 Importer 建 DataField + DDL
    existing_names = {item.name for item in table.active_fields()}
    result = importer.execute(
        analysis=analysis,
        match_keys=keys or None,
        unknown_cols_strategy="add_text_field" if auto_add_fields else "drop",
        sync_options=not light,
        preview=not light,
    )
    auto_fields: list[str] = []
    if auto_add_fields:
        auto_fields = [item.name for item in table.active_fields() if item.name not in existing_names]

    report = result.report or {}
    outcome = WriteOutcome(
        fetched=len(rows),
        inserted=int(report.get("actually_created", 0) or 0),
        updated=int(report.get("actually_updated", 0) or 0),
        skipped=int(report.get("error_count", 0) or 0),
        failed_rows=len(result.failed_results),
        auto_fields=auto_fields,
        match_keys=list(keys),
    )
    logger.info(
        "数据源落表完成: fetched=%d inserted=%d updated=%d skipped=%d auto_fields=%s match_keys=%s",
        outcome.fetched,
        outcome.inserted,
        outcome.updated,
        outcome.skipped,
        outcome.auto_fields,
        outcome.match_keys,
    )
    return outcome


def ensure_match_keys_index(db: Any, table: Any, match_keys: Sequence[str]) -> None:
    """为目标表按 ``match_keys`` 建非唯一复合索引（幂等，ADR 0034 D6）.

    列序 = 幂等键声明顺序，列名取各 ``DataField.db_column_name``；
    缺字段的键跳过（auto 推断键尚未建列等场景），全部缺失则不建。

    进程内按 ``(物理表名, 列名元组)`` 缓存已建结果（ADR 0039 D5）：流式落表
    每批都会调用，重复 DDL 与提交是可避免的固定开销；缓存只活在本进程，
    重启或多进程各自首轮重建，``CREATE INDEX IF NOT EXISTS`` 保证幂等。

    **索引名必须带列签名**（ADR 0219 D3）：历史上索引名是常量
    ``ix_{table}_match``，配 ``IF NOT EXISTS`` 导致同一张表**只有第一个**
    match_keys 的索引能建起来，第二个开始静默失效 —— 新任务的幂等键没有索引，
    upsert 的「先查后写」退化成全表扫，且因为缓存已记「已建」，连日志都没有。

    数量受 ``MATCH_KEYS_INDEX_LIMIT`` 约束；超限时按「最近未使用」淘汰同来源索引，
    不触碰 lookup 索引（读路径前提，见 ``core/index_policy.py``）。
    """
    if not match_keys:
        return
    columns: list[str] = []
    fields = {item.name: item for item in table.active_fields()}
    for key in match_keys:
        item = fields.get(key)
        if item is not None:
            columns.append(item.db_column_name)
    if not columns:
        return
    table_name = str(table.db_table_name)
    cache_key = (table_name, tuple(columns))
    if cache_key in _INDEXED_KEY_SETS:
        return

    from cndb.plugins.tables.services.core.index_policy import (
        SOURCE_MATCH_KEYS,
        index_name_for,
        index_usage,
    )

    index_name = index_name_for(table_name, SOURCE_MATCH_KEYS, columns)
    # 上限判定（ADR 0219）：只在真的要新建索引时查一次现有索引，正常路径零额外开销
    _apply_eviction(db, table_name, SOURCE_MATCH_KEYS, index_name)

    column_sql = ", ".join(f'"{col}"' for col in columns)
    statement = text(f'CREATE INDEX IF NOT EXISTS "{index_name}" ON "{table_name}" ({column_sql})')
    db.execute(statement)
    db.commit()
    _INDEXED_KEY_SETS.add(cache_key)
    index_usage.touch(index_name)
    logger.debug("幂等键索引已就绪: %s (%s)", index_name, column_sql)


def _apply_eviction(db: Any, table_name: str, source: str, wanted_name: str) -> None:
    """按 ADR 0219 的上限策略淘汰索引（只在超出上限时才动 DDL）.

    读现有索引 + 判定 + 可能的 ``DROP INDEX`` 都收敛在这里，让
    ``ensure_match_keys_index`` 的主路径保持可读。任何异常都不能阻断写入：
    索引缺失只会让查询变慢，而写失败是数据问题。
    """
    from sqlalchemy import inspect as sa_inspect

    from cndb.plugins.tables.services.core.index_policy import (
        IndexInfo,
        classify_index_name,
        decide_eviction,
        index_usage,
        max_indexes_per_table,
    )

    try:
        engine = db.get_bind()
        existing_raw = sa_inspect(engine).get_indexes(table_name)
        infos = [
            IndexInfo(
                name=str(idx.get("name") or ""),
                columns=[str(col) for col in (idx.get("column_names") or [])],
                source=classify_index_name(str(idx.get("name") or "")),
                last_used=index_usage.last_used(str(idx.get("name") or "")),
            )
            for idx in existing_raw
            if idx.get("name")
        ]
        # 名称已是目标索引 → 无需判定（幂等重入）
        if any(item.name == wanted_name for item in infos):
            return
        # 只有达到任一上限才值得判定：避免每次建索引都算一遍 LRU
        from cndb.plugins.tables.services.core.index_policy import match_keys_index_limit

        source_count = sum(1 for item in infos if item.source == source)
        if len(infos) < max_indexes_per_table() and source_count < match_keys_index_limit():
            return
        decision = decide_eviction(infos, source)
        if decision.action == "reject":
            logger.info("跳过建索引 %s：%s", wanted_name, decision.reason)
            return
        for victim in decision.evict:
            db.execute(text(f'DROP INDEX IF EXISTS "{victim}"'))
            logger.info("索引 %s 已按 LRU 淘汰（%s）", victim, decision.reason)
        if decision.evict:
            db.commit()
    except Exception:
        # 诊断 / 淘汰失败不得影响写入：索引只是加速，不是正确性前提
        logger.debug("索引上限判定失败（忽略，继续建索引）", exc_info=True)


__all__ = ["WriteOutcome", "ensure_match_keys_index", "upsert_rows"]
