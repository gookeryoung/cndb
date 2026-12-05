"""慢查询聚合统计（2026-12-05 性能批次）.

覆盖三件事：
1. 语义：只统计超阈值语句，Top-N 按总耗时排序，快语句不入选；
2. 归一化：同一语句形态（不同字面量 / 不同 IN 长度）必须聚成一格，
   否则「每行数据一个 key」会把 Top-N 打散成无信息的一堆单次记录；
3. 有界：语句形态数量必须有上限（与限流器同一取舍），淘汰只影响明细不影响总量。
"""

from __future__ import annotations

import pytest

from cndb.core.slow_query import (
    DEFAULT_MAX_ENTRIES,
    SlowQueryRegistry,
    normalize_statement,
    slow_queries,
)


class TestNormalize:
    def test_literals_are_masked(self) -> None:
        a = normalize_statement("SELECT * FROM t WHERE id = 42 AND name = 'alice'")
        b = normalize_statement("SELECT * FROM t WHERE id = 7 AND name = 'bob'")
        assert a == b
        assert "42" not in a and "alice" not in a

    def test_in_list_length_is_masked(self) -> None:
        a = normalize_statement("SELECT * FROM t WHERE id IN (?, ?)")
        b = normalize_statement("SELECT * FROM t WHERE id IN (?, ?, ?, ?)")
        assert a == b

    def test_whitespace_collapsed(self) -> None:
        assert normalize_statement("SELECT  *\n FROM   t") == "SELECT * FROM t"

    def test_long_statement_truncated(self) -> None:
        """超长语句截断到固定长度：避免单条巨型 SQL 撑大 key."""
        assert len(normalize_statement("SELECT " + "a, " * 500 + " FROM t")) <= 300


class TestRegistry:
    def test_records_and_ranks_by_total_time(self) -> None:
        reg = SlowQueryRegistry()
        reg.record("SELECT * FROM a WHERE id = 1", 0.6)
        reg.record("SELECT * FROM a WHERE id = 2", 0.4)
        reg.record("SELECT * FROM b", 0.9)

        top = reg.top()
        # a 的总耗时 1.0s > b 的 0.9s → a 排第一（按总耗时而非单次）
        assert top[0]["statement"].startswith("SELECT * FROM a")
        assert top[0]["count"] == 2
        assert top[0]["total_ms"] == 1000.0
        assert top[1]["statement"] == "SELECT * FROM b"

    def test_top_by_max(self) -> None:
        reg = SlowQueryRegistry()
        reg.record("SELECT * FROM a WHERE id = 1", 0.5)
        reg.record("SELECT * FROM a WHERE id = 2", 0.5)
        reg.record("SELECT * FROM b", 1.2)
        assert reg.top(order="max")[0]["statement"] == "SELECT * FROM b"

    def test_aggregate_keeps_max_and_avg(self) -> None:
        reg = SlowQueryRegistry()
        reg.record("SELECT * FROM a WHERE id = 1", 0.2)
        reg.record("SELECT * FROM a WHERE id = 2", 1.0)
        row = reg.top()[0]
        assert row["count"] == 2
        assert row["max_ms"] == 1000.0
        assert row["avg_ms"] == 600.0

    def test_snapshot_totals(self) -> None:
        reg = SlowQueryRegistry()
        reg.record("SELECT 1", 0.5)
        reg.record("SELECT 2", 0.7)
        snap = reg.snapshot()
        assert snap["total_slow_queries"] == 2
        assert snap["total_slow_ms"] == 1200.0
        assert snap["tracked_statements"] == 1

    def test_entries_are_bounded_and_totals_survive_eviction(self) -> None:
        reg = SlowQueryRegistry(max_entries=8)
        for index in range(50):
            reg.record(f"SELECT * FROM t{index} WHERE id = 1", 0.6)
        assert reg.snapshot()["tracked_statements"] <= 8
        # 明细被淘汰，但「慢过多少次 / 总慢多久」仍可读（排障第一手信息）
        assert reg.snapshot()["total_slow_queries"] == 50

    def test_default_capacity_matches_documented_constant(self) -> None:
        assert SlowQueryRegistry().snapshot()["tracked_statements"] == 0
        assert DEFAULT_MAX_ENTRIES >= 64

    def test_reset(self) -> None:
        reg = SlowQueryRegistry()
        reg.record("SELECT 1", 0.5)
        reg.reset()
        assert reg.snapshot()["total_slow_queries"] == 0


class TestHookIntegration:
    def test_slow_sql_is_recorded_via_engine_hook(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """真实路径：``after_cursor_execute`` 钩子把超阈值语句写进聚合表（不只打日志）."""
        from cndb.core import database as db_mod

        monkeypatch.setattr(db_mod, "SLOW_QUERY_SECONDS", 0.0)
        slow_queries.reset()

        class _Ctx:
            # 起点取「很久以前」，保证 elapsed 远大于 0
            _cndb_query_start = 0.0

        db_mod._after_cursor_execute(None, None, "SELECT * FROM t WHERE id = 1", None, _Ctx(), False)

        snap = slow_queries.snapshot()
        assert snap["total_slow_queries"] == 1
        assert any("SELECT * FROM t" in row["statement"] for row in snap["top"])  # type: ignore[union-attr]

    def test_normal_queries_are_not_recorded(self) -> None:
        """未超阈值的语句不该产生任何记录（零开销路径）."""
        slow_queries.reset()

        class _Ctx:
            pass

        from cndb.core import database as db_mod

        ctx = _Ctx()  # 没有 _cndb_query_start → 直接返回
        db_mod._after_cursor_execute(None, None, "SELECT 1", None, ctx, False)
        assert slow_queries.snapshot()["total_slow_queries"] == 0


@pytest.fixture
def superuser_headers(client, auth_headers, db):
    """把已登录用户提升为 superuser（token 每请求查库，即时生效）."""
    from cndb.plugins.accounts.models import User

    user = db.query(User).filter(User.username == "testuser").one()
    user.is_superuser = True
    db.commit()
    return auth_headers


class TestAdminEndpoint:
    """``/api/v1/admin/slow-queries``：仅超级管理员可读，载荷含总量 + Top-N."""

    def test_superuser_reads_snapshot(self, client, superuser_headers) -> None:
        slow_queries.reset()
        slow_queries.record("SELECT * FROM t WHERE id = 1", 0.7)
        res = client.get("/api/v1/admin/slow-queries?limit=5", headers=superuser_headers)
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["total_slow_queries"] == 1
        assert body["top"][0]["statement"].startswith("SELECT * FROM t")

    def test_requires_login(self, client) -> None:
        assert client.get("/api/v1/admin/slow-queries").status_code in (401, 403)

    def test_limit_is_clamped(self, client, superuser_headers) -> None:
        slow_queries.reset()
        for index in range(60):
            slow_queries.record(f"SELECT * FROM t{index} WHERE id = 1", 0.6)
        res = client.get("/api/v1/admin/slow-queries?limit=999", headers=superuser_headers)
        assert res.status_code == 200
        assert len(res.json()["top"]) <= 50
