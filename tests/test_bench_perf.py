"""`scripts/bench_perf.py` 的冒烟测试（ADR 0219 / 0221 的实测依据）.

**为什么给基准脚本写测试**：它不进 CI 门禁（跑一次要几十秒），所以它「悄悄坏掉」
的风险很高 —— 而它产出的数字正是「要不要建索引」这类决策的**唯一依据**。
一个退化的基准会让人得出错误结论（比没有基准更糟）。

这里只验证三件事（不验证绝对耗时，那依赖机器）：

1. 脚本能跑通并输出预期结构；
2. **索引收益 A/B 的判定逻辑正确**：可下推的 op 必须 `uses_index=True`，
   `LIKE` 系必须 `False`（这是 ADR 0221 白名单的实测依据）；
3. 每次采样用新连接（否则 SQLite 查询计划缓存会让 CREATE INDEX 不生效，
   `uses_index` 恒为 False —— 2026-12-06 踩过）。
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


class TestSummaryHelpers:
    def test_summarize_returns_percentiles(self) -> None:
        sys.path.insert(0, str(ROOT / "scripts"))
        import bench_perf

        row = bench_perf._summarize("x", [0.001, 0.002, 0.003, 0.004, 0.005])
        assert "p50_ms" in row
        assert "p95_ms" in row
        assert row["p50_ms"] > 0
        assert row["p95_ms"] >= row["p50_ms"]

    def test_env_info_reports_platform(self, tmp_path: Path) -> None:
        sys.path.insert(0, str(ROOT / "scripts"))
        import bench_perf

        info = bench_perf._env_info(tmp_path / "x.db")
        assert "python" in info or "sqlite" in info or "platform" in info


class TestIndexGainLogic:
    """索引收益判定的口径（ADR 0221 的核心断言）.

    直接构造一个最小 SQLite 库验证 `bench_index_gain` 的判定：
    `LIKE` 系建索引后必须被识别为「没用上索引」。
    """

    def test_like_does_not_use_index_but_range_does(self, tmp_path: Path) -> None:
        from sqlalchemy import create_engine, text

        engine = create_engine(f"sqlite:///{(tmp_path / 'idx.db').as_posix()}")
        with engine.begin() as conn:
            conn.exec_driver_sql("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER, s TEXT)")
            conn.exec_driver_sql(
                "INSERT INTO t (n, s) VALUES " + ",".join([f"({i}, 'name{i % 500}')" for i in range(5000)])
            )

        def plan_of(sql: str) -> str:
            with engine.connect() as conn:
                return " | ".join(str(r[-1]) for r in conn.execute(text("EXPLAIN QUERY PLAN " + sql)))

        range_sql = "SELECT * FROM t WHERE n >= 100 ORDER BY n LIMIT 50"
        like_head_sql = "SELECT * FROM t WHERE s LIKE 'name42%' LIMIT 50"
        like_any_sql = "SELECT * FROM t WHERE s LIKE '%name42%' LIMIT 50"

        before_range = plan_of(range_sql)
        before_head = plan_of(like_head_sql)
        before_any = plan_of(like_any_sql)
        assert "SCAN" in before_range.upper()

        with engine.begin() as conn:
            conn.exec_driver_sql("CREATE INDEX ix_n ON t(n)")
            conn.exec_driver_sql("CREATE INDEX ix_s ON t(s)")

        # 用新连接（池化连接会缓存查询计划，这是 bench_perf 里踩过的坑）
        fresh = create_engine(f"sqlite:///{(tmp_path / 'idx.db').as_posix()}")

        def fresh_plan(sql: str) -> str:
            with fresh.connect() as conn:
                return " | ".join(str(r[-1]) for r in conn.execute(text("EXPLAIN QUERY PLAN " + sql)))

        after_range = fresh_plan(range_sql)
        after_head = fresh_plan(like_head_sql)
        after_any = fresh_plan(like_any_sql)

        # 范围查询：索引生效
        assert "INDEX" in after_range.upper(), after_range
        # LIKE 前缀：SQLite 默认 case_sensitive_like=OFF → 仍走 SCAN（ADR 0221 D2 依据）
        assert "SCAN" in after_head.upper(), after_head
        # LIKE 任意位置：永远 SCAN
        assert "SCAN" in after_any.upper(), after_any
        assert "SCAN" in before_head.upper()
        assert "SCAN" in before_any.upper()
        fresh.dispose()
        engine.dispose()


@pytest.mark.slow
class TestScriptSmoke:
    """真跑一遍（标记 slow，不进快检）。"""

    def test_script_runs_and_emits_index_gain(self, tmp_path: Path) -> None:
        out = tmp_path / "perf.json"
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts" / "bench_perf.py"),
                "--rows",
                "5000",
                "--small-rows",
                "2000",
                "--targets",
                "200",
                "--import-rows",
                "200",
                "--skip-startup",
                "--repeats",
                "1",
                "--warm-repeats",
                "1",
                "--out",
                str(out),
            ],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=600,
            check=False,
        )
        assert result.returncode == 0, result.stderr[-2000:]
        assert out.exists()

        import json

        report = json.loads(out.read_text(encoding="utf-8"))
        assert "query_plans" in report
        assert "index_gain" in report
        cases = {item["case"]: item for item in report["index_gain"]}
        assert set(cases) == {"eq", "range+order", "starts_with", "contains"}
        # ADR 0221 的口径：LIKE 系建索引用不上
        assert cases["starts_with"]["uses_index"] is False
        assert cases["contains"]["uses_index"] is False
        # 范围+排序必须用上索引（这是 ADR 0221 白名单的正面证据）
        assert cases["range+order"]["uses_index"] is True
