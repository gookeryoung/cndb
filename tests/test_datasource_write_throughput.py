"""datasource ADR 0039：落库写吞吐优化的等价性 / 固定开销单测.

覆盖：

- 批大小 10,000 与 5,000 分片写入结果等价（行集合与插入计数一致）；
- ``ensure_match_keys_index`` 进程内只执行一次 DDL 与提交，索引真实存在；
- ``on_batch`` 落库计数与窗口游标同批推进；落库失败时不推进游标。
"""

from __future__ import annotations

import datetime as dt
from typing import Any

import pytest
from sqlalchemy import MetaData, select, text
from sqlalchemy.orm import Session

from cndb.plugins.datasource.models import DatasourceSyncJob, DatasourceSyncRun
from cndb.plugins.datasource.services import runner, write
from cndb.plugins.datasource.services.cursor import CursorConfig
from cndb.plugins.datasource.services.runner import _StreamingState
from cndb.plugins.datasource.services.write import upsert_rows
from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core import ddl

UTC = dt.UTC
NOW = dt.datetime(2026, 10, 26, 8, 0, tzinfo=UTC)
WINDOW = {"strategy": "date", "field": "日期"}


def _make_sync_table(session: Session, engine: Any, name: str = "同步宽表") -> DataTable:
    """「同步宽表」表：代码 / 日期 / 收盘 三列（幂等键 = 代码 + 日期）."""
    table = DataTable(workspace_id=1, name=name)
    table.ensure_db_name()
    session.add(table)
    session.commit()
    session.refresh(table)
    for order, (field_name, field_type) in enumerate((("代码", "text"), ("日期", "date"), ("收盘", "float"))):
        field = DataField(table_id=table.id, name=field_name, field_type=field_type, order=order)
        field.ensure_db_name()
        session.add(field)
    session.commit()
    session.refresh(table)
    ddl.create_table(engine, table)
    return table


def _read_rows(engine: Any, table: DataTable) -> list[dict[str, Any]]:
    """读回物理表内容（按代码、日期排序便于比较）."""
    metadata = MetaData()
    sa_table = ddl.build_sa_table(metadata, table)
    fields = [item for item in table.active_fields() if item.db_column_name]
    columns = [sa_table.c[item.db_column_name] for item in fields]
    with engine.connect() as conn:
        raw = conn.execute(select(*columns).order_by(*columns[:2])).all()
    return [{item.name: value for item, value in zip(fields, row, strict=True)} for row in raw]


def _daily_rows(count: int) -> list[dict[str, Any]]:
    """构造 count 行日线（代码轮换 4 个、日期逐日递增，保证幂等键唯一）."""
    rows: list[dict[str, Any]] = []
    start = dt.date(2026, 1, 1)
    for index in range(count):
        rows.append(
            {
                "代码": f"sh6005{index % 4:02d}",
                "日期": (start + dt.timedelta(days=index // 4)).isoformat(),
                "收盘": 1500.0 + index,
            }
        )
    return rows


class TestBatchSizeEquivalence:
    def test_single_batch_matches_split_batches(self, db: Session, db_engine):
        """一次 2,000 行 vs 4 批 500 行：行集合与写入计数等价（ADR 0039 D4 / I1）."""
        rows = _daily_rows(2000)
        keys = ["代码", "日期"]

        whole_table = _make_sync_table(db, db_engine, name="同步宽表（整批）")
        whole = upsert_rows(db_engine, db, whole_table, rows, match_keys=keys, light=True)

        split_table = _make_sync_table(db, db_engine, name="同步宽表（分片）")
        inserted = updated = 0
        for offset in range(0, len(rows), 500):
            outcome = upsert_rows(db_engine, db, split_table, rows[offset : offset + 500], match_keys=keys, light=True)
            inserted += outcome.inserted
            updated += outcome.updated

        assert (whole.inserted, whole.updated) == (2000, 0)
        assert (inserted, updated) == (whole.inserted, whole.updated)
        assert _read_rows(db_engine, whole_table) == _read_rows(db_engine, split_table)
        assert len(_read_rows(db_engine, split_table)) == 2000


class TestMatchKeysIndexCached:
    def test_repeated_calls_create_index_once(self, db: Session, db_engine, monkeypatch):
        """同表同键连续调用只执行一次 DDL 与提交，且索引真实存在（ADR 0039 D5）."""
        table = _make_sync_table(db, db_engine, name="同步宽表（索引缓存）")
        monkeypatch.setattr(write, "_INDEXED_KEY_SETS", set())

        statements: list[str] = []
        commits: list[int] = []
        original_execute = db.execute
        original_commit = db.commit

        def spy_execute(statement: Any, *args: Any, **kwargs: Any):
            statements.append(str(statement))
            return original_execute(statement, *args, **kwargs)

        def spy_commit(*args: Any, **kwargs: Any):
            commits.append(1)
            return original_commit(*args, **kwargs)

        monkeypatch.setattr(db, "execute", spy_execute)
        monkeypatch.setattr(db, "commit", spy_commit)

        write.ensure_match_keys_index(db, table, ["代码", "日期"])
        write.ensure_match_keys_index(db, table, ["代码", "日期"])
        write.ensure_match_keys_index(db, table, ["代码", "日期"])

        ddl_calls = [statement for statement in statements if "CREATE INDEX" in statement]
        assert len(ddl_calls) == 1
        assert len(commits) == 1

        with db_engine.connect() as conn:
            index_names = {row[1] for row in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))}
        # ADR 0219 D3：索引名必须带列签名（历史是常量 `ix_{table}_match`，导致同表
        # 第二个 match_keys 静默失效）。这里断言「有且仅有一个 match 索引且带签名」。
        match_indexes = [name for name in index_names if name.startswith(f"ix_{table.db_table_name}_match_")]
        assert len(match_indexes) == 1, index_names

    def test_different_match_keys_get_separate_indexes(self, db: Session, db_engine, monkeypatch):
        """ADR 0219 D3 的核心回归：不同 match_keys 必须各建一个索引.

        历史实现用常量索引名 + `CREATE INDEX IF NOT EXISTS`，第二个 match_keys 的
        建索引语句因同名被静默跳过 —— 新任务的幂等键没有索引，upsert 的
        「先查后写」退化成全表扫，而且因为进程内缓存已记「已建」，连日志都没有。
        """
        table = _make_sync_table(db, db_engine, name="同步宽表（多幂等键）")
        monkeypatch.setattr(write, "_INDEXED_KEY_SETS", set())

        write.ensure_match_keys_index(db, table, ["代码"])
        write.ensure_match_keys_index(db, table, ["代码", "日期"])

        with db_engine.connect() as conn:
            index_names = {row[1] for row in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))}
        match_indexes = [name for name in index_names if name.startswith(f"ix_{table.db_table_name}_match_")]
        assert len(match_indexes) == 2, f"两套 match_keys 必须各有索引，实际: {index_names}"

    def test_upsert_after_cached_index_still_writes(self, db: Session, db_engine, monkeypatch):
        """索引命中缓存后落表照常工作（不因跳过 DDL 影响幂等匹配）."""
        table = _make_sync_table(db, db_engine, name="同步宽表（缓存后落表）")
        monkeypatch.setattr(write, "_INDEXED_KEY_SETS", set())

        first = upsert_rows(db_engine, db, table, _daily_rows(10), match_keys=["代码", "日期"], light=True)
        second = upsert_rows(db_engine, db, table, _daily_rows(10), match_keys=["代码", "日期"], light=True)

        assert (first.inserted, first.updated) == (10, 0)
        assert (second.inserted, second.updated) == (0, 10)


def _make_job(db: Session, table: DataTable) -> DatasourceSyncJob:
    job = DatasourceSyncJob(
        workspace_id=1,
        name="日线窗口",
        provider="http_json",
        table_id=table.id,
        request_spec={"url_template": "https://api.example.com/k?sym={symbol}&end={end}"},
        parser="json",
        entrant_param="symbol",
        entrant_keys=["sh600519"],
        match_keys=["代码", "日期"],
        field_mapping={
            "symbol": {"name": "代码", "field_type": "text"},
            "日期": {"name": "日期", "field_type": "date"},
            "close": {"name": "收盘", "field_type": "float"},
        },
        cursor=dict(WINDOW),
        schedule={"mode": "manual"},
        enabled=True,
        last_status="",
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def _make_run(db: Session, job: DatasourceSyncJob) -> DatasourceSyncRun:
    run = DatasourceSyncRun(job_id=job.id, status="running", trigger="manual", started_at=NOW)
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


def _state(db: Session, job: DatasourceSyncJob, run: DatasourceSyncRun) -> _StreamingState:
    return _StreamingState(
        db,
        job,
        CursorConfig(**WINDOW),
        user=None,
        lease=None,
        run=run,
    )


class TestBatchCommitAggregation:
    def test_on_batch_persists_counts_and_advances_cursor(self, db: Session, db_engine):
        """整批：落库计数与窗口游标在同一个 on_batch 回调里落地（批间一次提交）."""
        table = _make_sync_table(db, db_engine, name="同步宽表（整批提交）")
        job = _make_job(db, table)
        run = _make_run(db, job)
        state = _state(db, job, run)

        assert state.cursor_to == ""
        state.on_batch([{"代码": "sh600519", "日期": "2026-09-01", "收盘": 1500.0}])

        db.expire_all()
        persisted = db.get(DatasourceSyncRun, run.id)
        assert persisted is not None
        assert (persisted.fetched, persisted.inserted, persisted.skipped) == (1, 1, 0)
        # 窗口游标只向更晚前移（与 advance 语义一致）
        assert state.cursor_to == "2026-09-01"

        state.on_batch([{"代码": "sh600519", "日期": "2026-08-31", "收盘": 1490.0}])
        assert state.cursor_to == "2026-09-01"

    def test_failed_persist_does_not_advance_cursor(self, db: Session, db_engine, monkeypatch):
        """落库抛错时 on_batch 外抛且游标不推进（重跑覆盖失败行）."""
        table = _make_sync_table(db, db_engine, name="同步宽表（落库失败）")
        job = _make_job(db, table)
        state = _state(db, job, _make_run(db, job))

        def boom(*args: Any, **kwargs: Any):
            raise RuntimeError("落库失败")

        monkeypatch.setattr(runner, "_persist_rows", boom)
        with pytest.raises(RuntimeError, match="落库失败"):
            state.on_batch([{"代码": "sh600519", "日期": "2026-09-01", "收盘": 1500.0}])

        assert state.cursor_to == ""


class TestMatchKeysIndexEviction:
    """ADR 0219 P0：match_keys 索引达上限时按 LRU 淘汰（不碰 lookup 索引）."""

    def test_no_eviction_when_under_limit(self, db: Session, db_engine, monkeypatch):
        """未超限时**零额外 DDL** —— 这是「默认行为不变」的判定依据。"""
        table = _make_sync_table(db, db_engine, name="同步宽表（未超限）")
        monkeypatch.setattr(write, "_INDEXED_KEY_SETS", set())
        with db_engine.connect() as conn:
            before = {r[1] for r in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))}

        write.ensure_match_keys_index(db, table, ["代码"])

        with db_engine.connect() as conn:
            after = {r[1] for r in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))}
        assert len(after) == len(before) + 1, "未超限时只应新增一个索引，不淘汰任何东西"

    def test_evicts_lru_when_quota_reached(self, db: Session, db_engine, monkeypatch):
        """match_keys 达 6 个后，第 7 个触发淘汰最久未用的（不是最早创建的）。"""
        from cndb.plugins.tables.services.core.index_policy import index_usage

        table = _make_sync_table(db, db_engine, name="同步宽表（配额满）")
        monkeypatch.setattr(write, "_INDEXED_KEY_SETS", set())

        # 直接构造两个 match_keys 索引，再把其中一个标成「最久未用」
        write.ensure_match_keys_index(db, table, ["代码"])
        write.ensure_match_keys_index(db, table, ["日期"])
        with db_engine.connect() as conn:
            names = [r[1] for r in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))]
        match_names = [n for n in names if n.startswith(f"ix_{table.db_table_name}_match_")]
        assert len(match_names) == 2
        # 让第一个看起来很久没用，第二个很新
        stale = match_names[0]
        with index_usage._lock:
            index_usage._seen[stale] = 0.0
            index_usage._seen[match_names[1]] = 10**9

        from cndb.core.config import settings as real_settings

        monkeypatch.setattr(real_settings, "MATCH_KEYS_INDEX_LIMIT", 2)

        write.ensure_match_keys_index(db, table, ["代码", "日期"])
        with db_engine.connect() as conn:
            after = [r[1] for r in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))]
        match_after = [n for n in after if n.startswith(f"ix_{table.db_table_name}_match_")]
        assert len(match_after) <= 3, after
        # 被淘汰的应该是那个「最久未用」的
        assert stale not in match_after, f"最久未用的 {stale} 应被淘汰，实际: {match_after}"

    def test_eviction_failure_does_not_block_write(self, db: Session, db_engine, monkeypatch):
        """淘汰判定出错时仍要建索引 —— 索引只是加速，不是写正确性的前提."""
        table = _make_sync_table(db, db_engine, name="同步宽表（判定出错）")
        monkeypatch.setattr(write, "_INDEXED_KEY_SETS", set())

        def boom(*_args, **_kwargs):
            raise RuntimeError("反射失败")

        monkeypatch.setattr("sqlalchemy.inspect", boom)

        # 不抛异常即为通过（内部吞掉并 debug 记录）
        write.ensure_match_keys_index(db, table, ["代码"])
        with db_engine.connect() as conn:
            names = [r[1] for r in conn.execute(text(f'PRAGMA index_list("{table.db_table_name}")'))]
        assert any(n.startswith(f"ix_{table.db_table_name}_match_") for n in names)
