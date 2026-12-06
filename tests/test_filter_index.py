"""过滤字段自动索引（ADR 0221）.

覆盖四件事：

1. **白名单（I1，硬边界）**：只有能下推的 op 建索引；`LIKE` 系实测 0 收益，
   必须**明确**为 False —— 防止后来人为「一致性」把它们加进来；
2. **小表跳过（I4）**：行数低于阈值不建；
3. **上限与淘汰（I3）**：4 个/表 + LRU，且不淘汰 lookup 索引；
4. **失败无害（I2）**：建索引抛错时查询照常成功。

实测依据（ADR 0221，50,000 行）：等值 99× / 范围排序 20× / `LIKE` 系 **0×**（仍 SCAN）。
"""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine, inspect, text

from cndb.core.config import settings
from cndb.plugins.tables.services.core import filter_index
from cndb.plugins.tables.services.core.filter_index import (
    INDEXABLE_OPS,
    create_filter_index,
    is_indexable_op,
    maybe_schedule_index,
    normalize_op_family,
    reset_schedule_cache,
    should_create_index,
)
from cndb.plugins.tables.services.core.index_policy import (
    SOURCE_FILTER,
    SOURCE_LOOKUP,
    SOURCE_MATCH_KEYS,
    SOURCE_SORT,
    index_name_for,
)


@pytest.fixture(autouse=True)
def _clean(monkeypatch: pytest.MonkeyPatch):
    reset_schedule_cache()
    monkeypatch.setattr(settings, "FILTER_INDEX_ENABLED", True)
    monkeypatch.setattr(settings, "FILTER_INDEX_MIN_ROWS", 5000)
    monkeypatch.setattr(settings, "FILTER_INDEX_LIMIT", 4)
    yield
    reset_schedule_cache()


@pytest.fixture
def engine():
    eng = create_engine("sqlite://")
    with eng.begin() as conn:
        conn.execute(text('CREATE TABLE "t_filter" (id INTEGER PRIMARY KEY, s TEXT, n INTEGER)'))
        # 灌 6000 行（高于默认阈值 5000）
        conn.execute(
            text('INSERT INTO "t_filter" (s, n) VALUES ' + ",".join([f"('name{i % 500}', {i})" for i in range(6000)]))
        )
    return eng


class _Field:
    def __init__(self, name: str, column: str | None = None):
        self.name = name
        self.db_column_name = column if column is not None else name


class _Table:
    def __init__(self, name: str = "t_filter", table_id: int = 1):
        self.id = table_id
        self.db_table_name = name

    def active_fields(self):
        return [_Field("s"), _Field("n")]


class TestWhitelist:
    """I1：白名单只收能下推的 op."""

    @pytest.mark.parametrize(
        "op",
        ["=", "eq", "!=", "neq", ">", ">=", "<", "<=", "in", "not_in", "between", "date_range"],
    )
    def test_pushable_ops_are_indexable(self, op: str) -> None:
        assert is_indexable_op(op) is True

    @pytest.mark.parametrize(
        "op",
        [
            # 实测：SQLite 默认 case_sensitive_like=OFF → LIKE 用不上索引，建了纯写放大
            "contains",
            "starts_with",
            "ends_with",
            "is_null",
            "is_not_null",
            "is_empty",
            "is_not_empty",
            "contains_any",
            "contains_all",
            "exactly",
            "has_any",
            "has_all",
            "unknown_op",
            "",
        ],
    )
    def test_like_family_and_null_ops_are_not_indexable(self, op: str) -> None:
        assert is_indexable_op(op) is False

    def test_case_and_whitespace_insensitive(self) -> None:
        assert is_indexable_op("  EQ  ") is True
        assert is_indexable_op(" Contains ") is False

    def test_whitelist_is_exactly_the_documented_set(self) -> None:
        """白名单不能悄悄变大 —— 加一个 op 必须有实测依据。"""
        assert (
            frozenset({"=", "eq", "!=", "neq", ">", ">=", "<", "<=", "in", "not_in", "between", "date_range"})
            == INDEXABLE_OPS
        )


class TestOpFamily:
    def test_equivalents_collapse(self) -> None:
        assert normalize_op_family("=") == normalize_op_family("eq")
        assert normalize_op_family("!=") == normalize_op_family("neq")

    def test_range_ops_share_family(self) -> None:
        assert len({normalize_op_family(op) for op in (">", ">=", "<", "<=")}) == 1

    def test_distinct_families_differ(self) -> None:
        families = {normalize_op_family(op) for op in ("eq", "ne", "range", "in", "between")}
        assert len(families) == 5


class TestIndexNaming:
    def test_filter_names_are_distinct_per_column(self) -> None:
        a = index_name_for("t", SOURCE_FILTER, ["s"])
        b = index_name_for("t", SOURCE_FILTER, ["n"])
        assert a != b
        assert "_filter_" in a

    def test_filter_name_differs_from_other_sources(self) -> None:
        assert index_name_for("t", SOURCE_FILTER, ["a"]) != index_name_for("t", SOURCE_SORT, ["a"])


class TestShouldCreateIndex:
    def test_small_table_skipped(self, engine) -> None:
        """I4：小表全扫本来就快（实测 5000 行约 0.1 ms），建索引成本大于收益。"""
        ok, reason = should_create_index(engine, "t_filter", "n", "=", row_count=100)
        assert ok is False
        assert "行" in reason

    def test_large_table_allowed(self, engine) -> None:
        ok, _reason = should_create_index(engine, "t_filter", "n", "=", row_count=6000)
        assert ok is True

    def test_like_op_skipped_even_on_large_table(self, engine) -> None:
        ok, reason = should_create_index(engine, "t_filter", "s", "contains", row_count=6000)
        assert ok is False
        assert "无法利用索引" in reason

    def test_disabled_setting_skips_all(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "FILTER_INDEX_ENABLED", False)
        ok, reason = should_create_index(engine, "t_filter", "n", "=", row_count=6000)
        assert ok is False
        assert "关闭" in reason

    def test_missing_column_skipped(self, engine) -> None:
        ok, _reason = should_create_index(engine, "t_filter", "", "=", row_count=6000)
        assert ok is False

    def test_high_cardinality_ne_skipped(self, engine) -> None:
        """`!=` 在高基数字段上选择性太好 → 索引反而更慢（ADR 0221 §6）。

        6000 行里 `n` 有 6000 个不同值 → 超过默认 100 的阈值 → 应跳过。
        """
        ok, reason = should_create_index(engine, "t_filter", "n", "!=", row_count=6000)
        assert ok is False
        assert "基数" in reason

    def test_low_cardinality_ne_allowed(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """低基数字段（< 100 个不同值）建 `!=` 索引是划算的。

        测试里 `s` 有 500 个不同值（超过默认 100），所以显式把阈值抬高来验证
        「低基数允许」这一分支 —— 否则测到的是高基数抑制，不是本用例的意图。
        """
        monkeypatch.setattr(filter_index, "DEFAULT_MAX_CARDINALITY", 1000)
        ok, _reason = should_create_index(engine, "t_filter", "s", "!=", row_count=6000)
        assert ok is True

    def test_cardinality_threshold_boundary(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """恰好在上限内允许、超出即跳过（边界明确，避免「差一个值」的歧义）。"""
        # s 有 500 个不同值
        monkeypatch.setattr(filter_index, "DEFAULT_MAX_CARDINALITY", 500)
        ok_at, _ = should_create_index(engine, "t_filter", "s", "!=", row_count=6000)
        assert ok_at is True
        monkeypatch.setattr(filter_index, "DEFAULT_MAX_CARDINALITY", 499)
        ok_over, reason = should_create_index(engine, "t_filter", "s", "!=", row_count=6000)
        assert ok_over is False
        assert "基数" in reason


class TestMaybeSchedule:
    def test_dispatches_for_indexable_op(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        dispatched: list[str] = []
        monkeypatch.setattr(filter_index, "_dispatch", lambda _e, _t, col: dispatched.append(col))

        maybe_schedule_index(engine, _Table(), "n", _Field("n"), "=", row_count=6000)
        assert dispatched == ["n"]

    def test_no_dispatch_for_contains(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """I1 的端到端断言：contains 绝不触发建索引。"""
        dispatched: list[str] = []
        monkeypatch.setattr(filter_index, "_dispatch", lambda _e, _t, col: dispatched.append(col))

        maybe_schedule_index(engine, _Table(), "s", _Field("s"), "contains", row_count=6000)
        assert dispatched == []

    def test_same_column_dispatched_once(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """每次查询都判定一次，但同 (表, 列) 只投递一次（否则每行请求都开线程）。"""
        dispatched: list[str] = []
        monkeypatch.setattr(filter_index, "_dispatch", lambda _e, _t, col: dispatched.append(col))

        table = _Table()
        for _ in range(5):
            maybe_schedule_index(engine, table, "n", _Field("n"), "=", row_count=6000)
        assert dispatched == ["n"]

    def test_never_raises(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """I2：判定链任何异常都不能冒泡到查询路径。"""

        def boom(*_a, **_kw):
            raise RuntimeError("炸了")

        monkeypatch.setattr(filter_index, "_table_row_count", boom)
        maybe_schedule_index(engine, _Table(), "n", _Field("n"), "=")  # 不抛即通过

    def test_disabled_makes_no_dispatch(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "FILTER_INDEX_ENABLED", False)
        dispatched: list[str] = []
        monkeypatch.setattr(filter_index, "_dispatch", lambda _e, _t, col: dispatched.append(col))
        maybe_schedule_index(engine, _Table(), "n", _Field("n"), "=", row_count=6000)
        assert dispatched == []


class TestCreateIndex:
    def test_creates_index_on_column(self, engine) -> None:
        name = create_filter_index(engine, "t_filter", "n")
        assert name is not None
        indexes = {idx["name"] for idx in inspect(engine).get_indexes("t_filter")}
        assert name in indexes

    def test_idempotent(self, engine) -> None:
        first = create_filter_index(engine, "t_filter", "n")
        second = create_filter_index(engine, "t_filter", "n")
        assert first == second
        count = sum(1 for idx in inspect(engine).get_indexes("t_filter") if "_filter_" in idx["name"])
        assert count == 1

    def test_repeated_calls_do_not_raise(self, engine) -> None:
        for _ in range(3):
            create_filter_index(engine, "t_filter", "s")
        assert sum(1 for i in inspect(engine).get_indexes("t_filter") if "_filter_" in i["name"]) == 1

    def test_evicts_lru_when_limit_reached(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """I3：4 个/表上限；超了淘汰最久未用的**过滤**索引，不碰 lookup。"""
        monkeypatch.setattr(settings, "FILTER_INDEX_LIMIT", 2)
        from cndb.plugins.tables.services.core.index_policy import index_usage

        # 先造一个 lookup 索引（不能被淘汰）
        with engine.begin() as conn:
            conn.execute(text('CREATE INDEX "ix_t_filter__lk_ref_first" ON "t_filter" ("s")'))

        first = create_filter_index(engine, "t_filter", "s")
        assert first is not None
        # 让第一个看起来很久没用
        with index_usage._lock:
            index_usage._seen[first] = 0.0
        second = create_filter_index(engine, "t_filter", "n")
        assert second is not None
        # 再建第三个 → 达到上限 2，应淘汰最久未用的 first
        create_filter_index(engine, "t_filter", "id")

        names = {idx["name"] for idx in inspect(engine).get_indexes("t_filter")}
        filters = [n for n in names if "_filter_" in n and "_lk_" not in n]
        assert len(filters) <= 2, names
        assert first not in names, f"最久未用的 {first} 应被淘汰，实际 {names}"
        assert "ix_t_filter__lk_ref_first" in names, "lookup 索引不得被淘汰"

    def test_failure_returns_none_not_raise(self, engine, monkeypatch: pytest.MonkeyPatch) -> None:
        """I2：DDL 失败不能让调用方崩（后台线程里也一样）。"""

        class _BadEngine:
            def begin(self):
                raise RuntimeError("锁表")

            def connect(self):
                raise RuntimeError("连不上")

        # 反射也失败 → 直接返回 None
        assert create_filter_index(_BadEngine(), "t_filter", "n") is None


class TestIndexPolicyIntegration:
    def test_filter_quota_is_separate(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import filter_index_limit

        assert filter_index_limit() == 4

    def test_filter_source_classified(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import classify_index_name

        assert classify_index_name("ix_t_filter_abc12345") == SOURCE_FILTER

    def test_filter_protected_set_excludes_it(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import IndexInfo, decide_eviction

        existing = [
            IndexInfo(name=f"ix_t_filter_{i}", columns=["c"], source=SOURCE_FILTER, last_used=float(i))
            for i in range(4)
        ]
        decision = decide_eviction(existing, SOURCE_FILTER)
        assert decision.action == "evict_then_create"
        # 淘汰最久未用的那个
        assert decision.evict == ["ix_t_filter_0"]

    def test_lookup_never_evicted_for_filter_quota(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import IndexInfo, decide_eviction

        existing = [
            IndexInfo(name="ix_t_lk_x", columns=["c"], source=SOURCE_LOOKUP, last_used=0.0),
        ] + [
            IndexInfo(name=f"ix_t_filter_{i}", columns=["c"], source=SOURCE_FILTER, last_used=float(10 + i))
            for i in range(4)
        ]
        decision = decide_eviction(existing, SOURCE_FILTER)
        assert "ix_t_lk_x" not in decision.evict


class TestClassifyRegression:
    """索引来源分类的回归（2026-12-06 单测抓到的真 bug）.

    物理表名本身可能含 `_filter_`（例如表叫 `t_filter`），此时该表上的 lookup
    索引名是 `ix_t_filter__lk_ref_first`。若分类只看「名字里有没有 `_filter_`」，
    它会被误判成 filter 索引，进而参与过滤索引的配额与 LRU 淘汰 ——
    **淘汰过滤索引时可能删掉 lookup 索引**，直接破坏读路径。
    """

    def test_lookup_on_table_named_filter_stays_lookup(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import classify_index_name

        assert classify_index_name("ix_t_filter__lk_ref_first") == SOURCE_LOOKUP

    def test_filter_index_on_table_named_filter(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import classify_index_name

        assert classify_index_name("ix_t_filter_filter_d1854cae") == SOURCE_FILTER

    def test_match_and_sort_on_table_named_filter(self) -> None:
        from cndb.plugins.tables.services.core.index_policy import classify_index_name

        assert classify_index_name("ix_t_filter_match_abc12345") == SOURCE_MATCH_KEYS
        assert classify_index_name("ix_t_filter_sort_1_abc12345") == SOURCE_SORT


class TestDegradedBranches:
    """降级分支：每一条都对应「线上出问题时的表现」，必须有测试守着."""

    def test_cardinality_query_failure_skips_conservatively(self, engine, monkeypatch) -> None:
        """读不到基数时**保守跳过** —— 宁可不建，也不要在错字段上写放大."""

        class _BadConn:
            def exec_driver_sql(self, *_a):
                raise RuntimeError("查询失败")

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

        class _BadEngine:
            def connect(self):
                return _BadConn()

        assert filter_index._should_skip_for_cardinality(_BadEngine(), "t", "c", "ne") is True

    def test_missing_table_name_skipped(self, engine, monkeypatch) -> None:
        """没有物理表名就无处建索引（防御性：表尚未建物理表）."""
        dispatched: list[str] = []
        monkeypatch.setattr(filter_index, "_dispatch", lambda *_a: dispatched.append("x"))

        class _NoNameTable:
            db_table_name = ""

        maybe_schedule_index(engine, _NoNameTable(), "n", _Field("n"), "=", row_count=6000)
        assert dispatched == []

    def test_row_count_failure_is_handled(self, engine) -> None:
        """计数失败返回 None（调用方据此跳过阈值判定，不阻断）."""

        class _BadEngine:
            def connect(self):
                raise RuntimeError("连不上")

        assert filter_index._table_row_count(_BadEngine(), _Table()) is None

    def test_existing_index_returns_early(self, engine) -> None:
        """索引已存在时直接返回 True（幂等重入，不重复判定配额）."""
        from cndb.plugins.tables.services.core.index_policy import IndexInfo

        wanted = index_name_for("t", SOURCE_FILTER, ["n"])
        existing = [IndexInfo(name=wanted, columns=["n"], source=SOURCE_FILTER)]
        assert filter_index._apply_eviction(engine, wanted, existing) is True

    def test_reject_returns_false(self, engine, monkeypatch) -> None:
        """配额满且全是受保护索引 → 拒绝建（不挤掉读路径索引）."""
        from cndb.plugins.tables.services.core.index_policy import IndexInfo

        existing = [IndexInfo(name=f"ix_lk_{i}", columns=["c"], source=SOURCE_LOOKUP) for i in range(12)]
        assert filter_index._apply_eviction(engine, "ix_t_filter_new", existing) is False

    def test_eviction_drop_failure_is_tolerated(self, engine, monkeypatch) -> None:
        """淘汰 DROP 失败不能让建索引流程崩（记 debug 后继续尝试）."""
        from cndb.plugins.tables.services.core.index_policy import IndexInfo

        existing = [
            IndexInfo(name=f"ix_t_filter_{i}", columns=["c"], source=SOURCE_FILTER, last_used=float(i))
            for i in range(4)
        ]

        class _BadBegin:
            def __enter__(self):
                raise RuntimeError("DROP 失败")

            def __exit__(self, *_):
                return False

        class _Engine:
            def begin(self):
                return _BadBegin()

        # 不抛即通过（内部吞掉后仍返回 True 让调用方尝试建索引）
        assert filter_index._apply_eviction(_Engine(), "ix_t_filter_new", existing) is True

    def test_under_limits_returns_true_without_eviction(self, engine) -> None:
        """未达任何上限时不淘汰，直接允许建."""
        from cndb.plugins.tables.services.core.index_policy import IndexInfo

        existing = [IndexInfo(name="ix_a", columns=["c"], source=SOURCE_SORT)]
        assert filter_index._apply_eviction(engine, "ix_t_filter_x", existing) is True


class TestQueryPathGuard:
    """`query._maybe_index_for_filter` 的守卫（查询热路径，绝不能抛）."""

    def test_unknown_field_is_ignored(self, engine) -> None:
        from cndb.plugins.tables.services.core.query import _maybe_index_for_filter

        class _T:
            def active_fields(self):
                return []

        _maybe_index_for_filter(engine, _T(), "nope", "=")  # 不抛即通过

    def test_import_failure_is_ignored(self, engine, monkeypatch) -> None:
        from cndb.plugins.tables.services.core import query as q

        class _T:
            def active_fields(self):
                raise RuntimeError("炸了")

        q._maybe_index_for_filter(engine, _T(), "n", "=")  # 不抛即通过

    def test_engine_none_skips(self) -> None:
        from cndb.plugins.tables.services.core.query import _maybe_index_for_filter

        _maybe_index_for_filter(None, None, "n", "=")
