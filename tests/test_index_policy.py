"""索引上限与淘汰判定（ADR 0219 P0）.

覆盖四件事：

1. **正确性（本轮修的 bug）**：索引名必须带列签名 —— 否则「同表不同 match_keys
   只有第一个生效」，新任务的幂等键没有索引，upsert 退化成全表扫；
2. **上限判定**：来源配额（match_keys 6 / sort 3）先于总量（12）；
3. **淘汰判据是 LRU 不是 FIFO**：最久未使用的先淘汰，从未用过的优先；
4. **lookup 索引受保护**：它是 lookup 过滤 / 排序下推的前提，任何情况下不被淘汰。
"""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine, inspect, text

from cndb.core.config import settings
from cndb.plugins.tables.services.core.index_policy import (
    SOURCE_LOOKUP,
    SOURCE_MATCH_KEYS,
    SOURCE_OTHER,
    SOURCE_SORT,
    IndexInfo,
    IndexUsage,
    classify_index_name,
    decide_eviction,
    index_name_for,
    match_keys_index_limit,
    max_indexes_per_table,
    sort_index_limit,
)


class TestIndexNaming:
    """索引名必须携带列签名（ADR 0219 D3 的核心修复）."""

    def test_different_columns_get_different_names(self) -> None:
        """这是本轮修的真 bug：历史上索引名是常量 `ix_{table}_match`，
        配 `CREATE INDEX IF NOT EXISTS`，导致同表第二个 match_keys 静默失效。"""
        a = index_name_for("table_x", SOURCE_MATCH_KEYS, ["city"])
        b = index_name_for("table_x", SOURCE_MATCH_KEYS, ["ts"])
        assert a != b

    def test_column_order_matters(self) -> None:
        """复合索引的最左前缀原则：(a,b) 与 (b,a) 是两个不同的索引，不能合并。"""
        ab = index_name_for("table_x", SOURCE_MATCH_KEYS, ["a", "b"])
        ba = index_name_for("table_x", SOURCE_MATCH_KEYS, ["b", "a"])
        assert ab != ba

    def test_same_columns_are_stable(self) -> None:
        """同列表多次生成必须同名（否则每次写入都建新索引）。"""
        assert index_name_for("t", SOURCE_MATCH_KEYS, ["a", "b"]) == index_name_for("t", SOURCE_MATCH_KEYS, ["a", "b"])

    def test_quoted_and_unquoted_columns_equivalent(self) -> None:
        """调用点可能传入 `"col"` 形式（历史上 columns 就带引号），必须归一。"""
        assert index_name_for("t", SOURCE_MATCH_KEYS, ['"a"']) == index_name_for("t", SOURCE_MATCH_KEYS, ["a"])

    def test_prefix_encodes_source(self) -> None:
        match_keys = index_name_for("t", SOURCE_MATCH_KEYS, ["a"])
        sort = index_name_for("t", SOURCE_SORT, ["a"])
        assert "_match_" in match_keys
        assert "_sort_" in sort
        assert match_keys != sort

    def test_real_indexes_can_coexist_in_sqlite(self) -> None:
        """端到端：两个不同 match_keys 的索引必须都能建在同一个真实表上。"""
        engine = create_engine("sqlite://")
        name_a = index_name_for("table_e2e", SOURCE_MATCH_KEYS, ["city"])
        name_b = index_name_for("table_e2e", SOURCE_MATCH_KEYS, ["city", "ts"])
        with engine.begin() as conn:
            conn.execute(text('CREATE TABLE "table_e2e" (id INTEGER PRIMARY KEY, city TEXT, ts TEXT)'))
            conn.execute(text(f'CREATE INDEX IF NOT EXISTS "{name_a}" ON "table_e2e" ("city")'))
            conn.execute(text(f'CREATE INDEX IF NOT EXISTS "{name_b}" ON "table_e2e" ("city","ts")'))
        names = {idx["name"] for idx in inspect(engine).get_indexes("table_e2e")}
        assert {name_a, name_b} <= names


class TestClassify:
    def test_sources_are_recognised(self) -> None:
        assert classify_index_name("ix_t_match_abc12345") == SOURCE_MATCH_KEYS
        assert classify_index_name("ix_t_sort_1_abc12345") == SOURCE_SORT
        assert classify_index_name("ix_t_lk_col") == SOURCE_LOOKUP
        assert classify_index_name("ix_t_unknown_abc") == SOURCE_OTHER

    def test_roundtrip_for_generated_names(self) -> None:
        """生成的索引名必须能被反推回来源（诊断任务靠它分类）。"""
        assert classify_index_name(index_name_for("t", SOURCE_MATCH_KEYS, ["a"])) == SOURCE_MATCH_KEYS
        assert classify_index_name(index_name_for("t", SOURCE_SORT, ["a"])) == SOURCE_SORT


class TestLimits:
    def test_defaults(self) -> None:
        assert max_indexes_per_table() == 12
        assert match_keys_index_limit() == 6
        assert sort_index_limit() == 3

    def test_settings_override(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "TABLE_MAX_INDEXES", 20)
        monkeypatch.setattr(settings, "MATCH_KEYS_INDEX_LIMIT", 2)
        monkeypatch.setattr(settings, "SORT_INDEX_LIMIT", 5)
        assert max_indexes_per_table() == 20
        assert match_keys_index_limit() == 2
        assert sort_index_limit() == 5

    def test_limits_never_below_one(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """配置成 0 会让「建索引」直接拒绝，属误配 —— 兜底为 1。"""
        monkeypatch.setattr(settings, "TABLE_MAX_INDEXES", 0)
        monkeypatch.setattr(settings, "MATCH_KEYS_INDEX_LIMIT", -1)
        assert max_indexes_per_table() == 1
        assert match_keys_index_limit() == 1


def _idx(name: str, source: str, columns: list[str] | None = None, last_used: float = 0.0) -> IndexInfo:
    return IndexInfo(name=name, columns=columns or ["a"], source=source, last_used=last_used)


class TestDecideEviction:
    def test_create_when_room_available(self) -> None:
        decision = decide_eviction([_idx("ix_t_match_a", SOURCE_MATCH_KEYS)], SOURCE_MATCH_KEYS)
        assert decision.action == "create"
        assert decision.evict == []

    def test_match_keys_quota_evicts_lru(self) -> None:
        """match_keys 达 6 个时淘汰最久未用的那个（不是最早创建的）。"""
        existing = [_idx(f"ix_t_match_{i}", SOURCE_MATCH_KEYS, last_used=float(100 + i)) for i in range(6)]
        # 把第 3 个（索引 2）标成最久未用
        existing[2].last_used = 1.0
        decision = decide_eviction(existing, SOURCE_MATCH_KEYS)
        assert decision.action == "evict_then_create"
        assert decision.evict == ["ix_t_match_2"]

    def test_never_used_index_evicted_first(self) -> None:
        """last_used=0 表示「从没用过」，优先级高于任何有记录的索引。"""
        existing = [_idx(f"ix_t_match_{i}", SOURCE_MATCH_KEYS, last_used=float(100 + i)) for i in range(5)] + [
            _idx("ix_t_match_never", SOURCE_MATCH_KEYS, last_used=0.0)
        ]
        decision = decide_eviction(existing, SOURCE_MATCH_KEYS)
        assert decision.evict == ["ix_t_match_never"]

    def test_lookup_index_is_never_evicted(self) -> None:
        """lookup 索引是读路径前提，即使它最久未用也不能被淘汰。"""
        existing = [
            _idx("ix_t_lk_author", SOURCE_LOOKUP, last_used=0.0),
            _idx("ix_t_match_a", SOURCE_MATCH_KEYS, last_used=500.0),
        ] + [_idx(f"ix_t_match_{i}", SOURCE_MATCH_KEYS, last_used=float(100 + i)) for i in range(5)]
        decision = decide_eviction(existing, SOURCE_MATCH_KEYS)
        assert decision.action == "evict_then_create"
        assert "ix_t_lk_author" not in decision.evict

    def test_reject_when_no_evictable_index_left(self) -> None:
        """极端场景：总量已满且全是受保护索引 → 拒绝建，而不是挤掉读路径索引。"""
        existing = [_idx(f"ix_{i}", SOURCE_LOOKUP, last_used=float(i)) for i in range(12)]
        decision = decide_eviction(existing, SOURCE_MATCH_KEYS)
        assert decision.action == "reject"
        assert "受保护" in decision.reason

    def test_total_limit_evicts_across_sources(self) -> None:
        """总量达 12 时跨来源淘汰最久未用的非保护索引。"""
        existing = [_idx(f"ix_{i}", SOURCE_OTHER, last_used=float(100 + i)) for i in range(11)]
        existing.append(_idx("ix_old", SOURCE_OTHER, last_used=1.0))
        decision = decide_eviction(existing, SOURCE_OTHER)
        assert decision.action == "evict_then_create"
        assert decision.evict == ["ix_old"]

    def test_sort_quota_uses_own_limit(self) -> None:
        """排序索引配额是 3，比 match_keys 更紧。"""
        existing = [_idx(f"ix_t_sort_{i}", SOURCE_SORT, last_used=float(10 + i)) for i in range(3)]
        existing[0].last_used = 0.5
        decision = decide_eviction(existing, SOURCE_SORT)
        assert decision.action == "evict_then_create"
        assert decision.evict == ["ix_t_sort_0"]

    def test_source_quota_checked_before_total(self) -> None:
        """来源配额优先：即使总量还远没到 12，match_keys 满 6 也要淘汰。"""
        existing = [_idx(f"ix_t_match_{i}", SOURCE_MATCH_KEYS, last_used=float(10 + i)) for i in range(6)]
        assert len(existing) < max_indexes_per_table()
        decision = decide_eviction(existing, SOURCE_MATCH_KEYS)
        assert decision.action == "evict_then_create"

    def test_no_cross_source_eviction_for_quota(self) -> None:
        """match_keys 配额满时，不能去淘汰 sort / lookup 索引来腾地方。"""
        existing = [_idx(f"ix_t_match_{i}", SOURCE_MATCH_KEYS, last_used=float(10 + i)) for i in range(6)] + [
            _idx("ix_t_lk_x", SOURCE_LOOKUP, last_used=0.0)
        ]
        decision = decide_eviction(existing, SOURCE_MATCH_KEYS)
        assert decision.evict and all("match" in name for name in decision.evict)


class TestIndexUsage:
    def test_touch_updates_last_used(self) -> None:
        usage = IndexUsage()
        assert usage.last_used("ix_a") == 0.0
        usage.touch("ix_a")
        assert usage.last_used("ix_a") > 0.0

    def test_annotate_does_not_mutate_input(self) -> None:
        usage = IndexUsage()
        usage.touch("ix_a")
        original = [_idx("ix_a", SOURCE_MATCH_KEYS)]
        annotated = usage.annotate(original)
        assert annotated[0].last_used > 0.0
        assert original[0].last_used == 0.0, "annotate 不得修改入参（诊断是只读动作）"

    def test_unknown_index_reports_zero(self) -> None:
        """未知 = 从未使用，淘汰时优先级最高（这是刻意的默认值）。"""
        assert IndexUsage().last_used("ix_never_seen") == 0.0


class TestDropColumnClearsIndexes:
    """ADR 0219 D8：删列前必须清掉引用该列的索引.

    实测：SQLite 的 ``ALTER TABLE DROP COLUMN`` 遇到引用该列的索引会**直接报错**
    （``error in index ix_t_match after drop column``），用户看到 500「物理删列失败」。
    历史实现只清了 lookup 的索引，match_keys / 排序索引都漏了。
    """

    def test_indexes_referencing_column_are_dropped(self) -> None:
        from cndb.plugins.tables.services.core.ddl import _drop_indexes_covering_column

        engine = create_engine("sqlite://")
        with engine.begin() as conn:
            conn.execute(text('CREATE TABLE "t_drop" (id INTEGER PRIMARY KEY, a TEXT, b TEXT)'))
            conn.execute(text('CREATE INDEX "ix_t_drop_match_x" ON "t_drop" ("a")'))
            conn.execute(text('CREATE INDEX "ix_t_drop_sort_x" ON "t_drop" ("a", "b")'))
            conn.execute(text('CREATE INDEX "ix_t_drop_other" ON "t_drop" ("b")'))

        dropped = _drop_indexes_covering_column(engine, "t_drop", "a")
        assert set(dropped) == {"ix_t_drop_match_x", "ix_t_drop_sort_x"}

        # 关键：清完之后删列必须成功（修复前这里直接抛 OperationalError）
        with engine.begin() as conn:
            conn.execute(text('ALTER TABLE "t_drop" DROP COLUMN "a"'))
            remaining = {
                row[0]
                for row in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
                )
            }
        assert remaining == {"ix_t_drop_other"}

    def test_untouched_indexes_survive(self) -> None:
        from cndb.plugins.tables.services.core.ddl import _drop_indexes_covering_column

        engine = create_engine("sqlite://")
        with engine.begin() as conn:
            conn.execute(text('CREATE TABLE "t_keep" (id INTEGER PRIMARY KEY, a TEXT, b TEXT)'))
            conn.execute(text('CREATE INDEX "ix_t_keep_b" ON "t_keep" ("b")'))
        assert _drop_indexes_covering_column(engine, "t_keep", "a") == []
        with engine.begin() as conn:
            assert {i["name"] for i in inspect(conn).get_indexes("t_keep")} == {"ix_t_keep_b"}
