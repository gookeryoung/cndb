"""过滤字段自动索引的端到端行为（ADR 0221 P1）.

这个文件测的是「接入点」而不是判定逻辑（判定在 `test_filter_index.py`）：

1. 真实走 `list_rows` → 后台线程真的把索引建出来；
2. `contains` 走完全程后**没有任何**索引被建（I1 的端到端断言）；
3. 建索引失败时查询照常成功（I2 的端到端断言）；
4. 索引建好后同样查询**结果不变**（正确性不能被优化影响）。
"""

from __future__ import annotations

import time

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

from cndb.core.config import settings
from cndb.models.base import Base
from cndb.plugins.tables.services.core import ddl, filter_index, records


@pytest.fixture
def env(tmp_path, monkeypatch: pytest.MonkeyPatch):
    """构造一张 6000 行的真实动态表（高于 FILTER_INDEX_MIN_ROWS）."""
    from cndb.cli.ops.session import _import_all_plugin_models

    _import_all_plugin_models()
    engine = create_engine(f"sqlite:///{tmp_path / 'f.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()

    from cndb.plugins.tables.models import DataField, DataTable
    from cndb.plugins.workspaces.models import Workspace

    ws = Workspace(name="idx")
    db.add(ws)
    db.commit()
    db.refresh(ws)
    table = DataTable(workspace_id=ws.id, name="idx")
    table.ensure_db_name()
    db.add(table)
    db.commit()
    db.refresh(table)
    for col, ftype in (("name", "text"), ("amount", "number")):
        db.add(DataField(table_id=table.id, name=col, field_type=ftype, db_column_name=col))
    db.commit()
    db.refresh(table)
    ddl.create_table(engine, table)
    with engine.begin() as conn:
        conn.execute(
            text(
                f'INSERT INTO "{table.db_table_name}" (name, amount) VALUES '
                + ",".join([f"('row{i % 300}', {i})" for i in range(6000)])
            )
        )
    db.refresh(table)

    monkeypatch.setattr(settings, "FILTER_INDEX_ENABLED", True)
    monkeypatch.setattr(settings, "FILTER_INDEX_MIN_ROWS", 5000)
    filter_index.reset_schedule_cache()
    yield engine, db, table
    filter_index.reset_schedule_cache()
    db.close()


def _filter(indexes: list[dict]) -> list[str]:
    return [idx["name"] for idx in indexes if "_filter_" in idx["name"]]


class TestEndToEnd:
    def test_index_created_after_filter_query(self, env) -> None:
        """真实走一遍 list_rows，后台线程应当把索引建出来。"""
        engine, db, table = env
        before = _filter(inspect(engine).get_indexes(table.db_table_name))
        assert before == []

        records.list_rows(engine, table, filters=[{"field_name": "amount", "op": "=", "value": 123}], db=db)

        # 后台线程 → 轮询等待（不睡固定时长，避免慢机器 flaky）
        deadline = time.time() + 5
        while time.time() < deadline:
            if _filter(inspect(engine).get_indexes(table.db_table_name)):
                break
            time.sleep(0.05)
        after = _filter(inspect(engine).get_indexes(table.db_table_name))
        assert len(after) == 1, f"应建出 1 个过滤索引，实际 {after}"

    def test_contains_creates_no_index(self, env) -> None:
        """I1 端到端：`contains` 全程不建任何索引（实测建了也用不上）。"""
        engine, db, table = env
        records.list_rows(engine, table, filters=[{"field_name": "name", "op": "contains", "value": "row1"}], db=db)
        time.sleep(0.3)  # 给后台线程足够时间证明「它也没有偷偷建」
        assert _filter(inspect(engine).get_indexes(table.db_table_name)) == []

    def test_query_result_unchanged_with_index(self, env) -> None:
        """优化不能改变语义：建索引前后同一查询的返回必须一致。"""
        engine, db, table = env
        kwargs = {"filters": [{"field_name": "amount", "op": ">=", "value": 3000}], "limit": 20, "db": db}
        first, first_total = records.list_rows(engine, table, **kwargs)

        # 主动把索引建出来（不等后台）
        filter_index.create_filter_index(engine, table.db_table_name, "amount")
        second, second_total = records.list_rows(engine, table, **kwargs)

        assert first_total == second_total
        assert [r["id"] for r in first] == [r["id"] for r in second]

    def test_index_build_failure_does_not_break_query(self, env, monkeypatch: pytest.MonkeyPatch) -> None:
        """I2 端到端：DDL 抛错时查询仍返回正确结果."""
        engine, db, table = env

        def boom(*_a, **_kw):
            raise RuntimeError("DDL 锁表")

        monkeypatch.setattr(filter_index, "create_filter_index", boom)
        # 不应抛异常
        rows, total = records.list_rows(
            engine, table, filters=[{"field_name": "amount", "op": "=", "value": 100}], db=db
        )
        assert total > 0
        assert all(r["amount"] == 100 for r in rows)

    def test_small_table_not_indexed(self, env, monkeypatch: pytest.MonkeyPatch) -> None:
        """低于阈值的表不建索引（I4）."""
        engine, db, table = env
        monkeypatch.setattr(settings, "FILTER_INDEX_MIN_ROWS", 1_000_000)
        filter_index.reset_schedule_cache()

        records.list_rows(engine, table, filters=[{"field_name": "amount", "op": "=", "value": 7}], db=db)
        time.sleep(0.3)
        assert _filter(inspect(engine).get_indexes(table.db_table_name)) == []

    def test_nested_filter_group_is_walked(self, env) -> None:
        """嵌套 OR 组里的可下推条件也要触发（不能只看顶层）。"""
        engine, db, table = env
        filters = [
            {
                "__or__": [
                    {"field_name": "amount", "op": "=", "value": 1},
                    {"field_name": "amount", "op": "=", "value": 2},
                ]
            }
        ]
        records.list_rows(engine, table, filters=filters, db=db)
        deadline = time.time() + 5
        while time.time() < deadline:
            if _filter(inspect(engine).get_indexes(table.db_table_name)):
                break
            time.sleep(0.05)
        assert len(_filter(inspect(engine).get_indexes(table.db_table_name))) == 1

    def test_lookup_index_not_touched_by_filter_eviction(self, env) -> None:
        """过滤索引的淘汰不能动 lookup 索引（分类 bug 的端到端守卫）."""
        engine, _db, table = env
        with engine.begin() as conn:
            conn.execute(
                text(f'CREATE INDEX "ix_{table.db_table_name}_lk_x_first" ON "{table.db_table_name}" ("name")')
            )

        # 连续建满过滤索引（超过 4 个上限）
        for column in ("name", "amount", "id", "name"):
            filter_index.create_filter_index(engine, table.db_table_name, column)

        names = {idx["name"] for idx in inspect(engine).get_indexes(table.db_table_name)}
        assert f"ix_{table.db_table_name}_lk_x_first" in names, "lookup 索引被误删"
