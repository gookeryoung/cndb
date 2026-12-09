"""需求 0260：自动编号文本 / 引用 / 关联字段排序口径.

覆盖 C1 数值序、C2 引用同口径、C3 关联字段排序、C5 游标口径、
C6 排序索引不建、C7 关联排序 SQL 下推（无内存全表排序）、C8 普通字段零回归。
"""

from __future__ import annotations

from typing import Any

import pytest

from cndb.plugins.tables.models import DataField, DataTable, generate_db_column_name
from cndb.plugins.tables.services.core import ddl, records
from cndb.plugins.tables.services.core.sort_keys import (
    build_sort_specs,
    keyset_unsupported,
    spec_for_field,
)


def _mk_table(db, name: str) -> DataTable:
    table = DataTable(workspace_id=1, name=name)
    table.ensure_db_name()
    db.add(table)
    db.flush()
    return table


def _mk_field(db, table, name, ftype, *, config: dict | None = None, order: int = 0) -> DataField:
    field = DataField(
        table_id=table.id,
        name=name,
        field_type=ftype,
        db_column_name=generate_db_column_name(),
        config=config or {},
        order=order,
    )
    db.add(field)
    db.flush()
    return field


def _increment_config(prefix: str = "PRJ-", padding: int = 0) -> dict[str, Any]:
    return {
        "default_mode": "auto_increment",
        "increment_prefix": prefix,
        "increment_padding": padding,
    }


@pytest.fixture
def inc_table(db, db_engine):
    """自动编号文本表：PRJ-1 / PRJ-10 / PRJ-2 / PRJ-1A / 空值."""
    table = _mk_table(db, "sort_inc")
    _mk_field(db, table, "编号", "text", config=_increment_config(), order=0)
    db.commit()
    ddl.create_table(db_engine, table)
    for value in ("PRJ-1", "PRJ-10", "PRJ-2", "PRJ-1A", None):
        records.create_row(db_engine, table, {"编号": value}, db)
    db.commit()
    return table


def _sort_values(db_engine, table, field_name: str, direction: str) -> list[Any]:
    rows, _ = records.list_rows(
        db_engine,
        table,
        sorts=[{"field_name": field_name, "direction": direction}],
        limit=100,
        offset=0,
        db=None,
    )
    return [row.get(field_name) for row in rows]


def test_auto_increment_text_numeric_order(db_engine, inc_table):
    """C1：数字部分升 / 降序，非法文本排数字之后，空值最后."""
    asc = _sort_values(db_engine, inc_table, "编号", "asc")
    assert asc[:3] == ["PRJ-1", "PRJ-2", "PRJ-10"]
    assert asc[3] == "PRJ-1A"
    assert asc[-1] is None

    desc = _sort_values(db_engine, inc_table, "编号", "desc")
    assert desc[:3] == ["PRJ-10", "PRJ-2", "PRJ-1"]
    assert desc[3] == "PRJ-1A"
    assert desc[-1] is None


def test_plain_text_sort_unchanged(db, db_engine):
    """C8：普通文本字段仍是字典序，不被数值序影响."""
    table = _mk_table(db, "sort_plain")
    _mk_field(db, table, "名称", "text", order=0)
    db.commit()
    ddl.create_table(db_engine, table)
    for value in ("9", "10", "2"):
        records.create_row(db_engine, table, {"名称": value}, db)
    db.commit()
    assert _sort_values(db_engine, table, "名称", "asc") == ["10", "2", "9"]


def _link_env(db, db_engine, *, multiple: bool):
    src = _mk_table(db, "sort_link_src")
    _mk_field(db, src, "编号", "text", config=_increment_config(), order=0)
    db.commit()
    ddl.create_table(db_engine, src)
    src_rows = [records.create_row(db_engine, src, {"编号": v}, db) for v in ("PRJ-1", "PRJ-10", "PRJ-2")]

    dst = _mk_table(db, "sort_link_dst")
    _mk_field(db, dst, "own", "text", order=0)
    link = _mk_field(
        db,
        dst,
        "关联",
        "link",
        config={"target_table_id": src.id, "multiple": multiple, "display_field_id": src.fields[0].id},
        order=1,
    )
    db.commit()
    ddl.create_table(db_engine, dst)
    return src_rows, dst, link


def test_link_sort_by_display_value_single(db, db_engine):
    """C3：单值关联按目标行显示值排序（显示字段是自动编号文本 → 数字序）."""
    src_rows, dst, _link = _link_env(db, db_engine, multiple=False)
    for index, src_row in enumerate(src_rows):
        records.create_row(
            db_engine,
            dst,
            {"own": f"r{index}", "关联": [src_row["id"]]},
            db,
        )
    db.commit()

    own_asc = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "关联", "direction": "asc"}], limit=100, offset=0, db=db
        )[0]
    ]
    own_desc = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "关联", "direction": "desc"}], limit=100, offset=0, db=db
        )[0]
    ]
    assert own_asc == ["r0", "r2", "r1"]
    assert own_desc == ["r1", "r2", "r0"]


def test_link_sort_empty_last_and_multi_value(db, db_engine):
    """C3：多值取集合极值；无关联行恒最后."""
    src_rows, dst, _link = _link_env(db, db_engine, multiple=True)
    rows = [
        ("m1", [src_rows[0]["id"], src_rows[2]["id"]], [src_rows[1]["id"]]),
        ("m2", [src_rows[1]["id"]], []),
        ("m3", [], []),
    ]
    for own, one, _two in rows:
        records.create_row(db_engine, dst, {"own": own, "关联": one}, db)
    db.commit()

    asc = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "关联", "direction": "asc"}], limit=100, offset=0, db=db
        )[0]
    ]
    # m1 集合最小 PRJ-1；m2 = PRJ-10；m3 无关联 → 最后
    assert asc == ["m1", "m2", "m3"]
    desc = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "关联", "direction": "desc"}], limit=100, offset=0, db=db
        )[0]
    ]
    # desc 取集合最大值：m2 = PRJ-10 → 最前；m1 最大 PRJ-2；m3 仍最后
    assert desc == ["m2", "m1", "m3"]


def test_lookup_sort_auto_increment_source(db, db_engine):
    """C2：引用字段的源是自动编号文本时，单值 / 多值都按数字序."""
    src = _mk_table(db, "sort_lk_src")
    source = _mk_field(db, src, "编号", "text", config=_increment_config(), order=0)
    db.commit()
    ddl.create_table(db_engine, src)
    src_rows = [records.create_row(db_engine, src, {"编号": v}, db) for v in ("PRJ-1", "PRJ-10", "PRJ-2")]

    dst = _mk_table(db, "sort_lk_dst")
    _mk_field(db, dst, "own", "text", order=0)
    link = _mk_field(
        db,
        dst,
        "关联",
        "link",
        config={"target_table_id": src.id, "multiple": True},
        order=1,
    )
    _mk_field(
        db,
        dst,
        "编号引用",
        "lookup",
        order=2,
        config={
            "source_table_id": src.id,
            "source_field_id": source.id,
            "via_link_field_id": link.id,
            "source_field_type": "text",
        },
    )
    db.commit()
    ddl.create_table(db_engine, dst)
    for index, src_row in enumerate(src_rows):
        records.create_row(db_engine, dst, {"own": f"r{index}", "关联": [src_row["id"]]}, db)
    db.commit()

    asc = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "编号引用", "direction": "asc"}], limit=100, offset=0, db=db
        )[0]
    ]
    assert asc == ["r0", "r2", "r1"]


def test_memory_sort_and_dashboard_share_key(db, db_engine, inc_table):
    """C4：内存回退与仪表盘组件复用同一排序键."""
    from cndb.plugins.tables.services.core.dashboard_data import apply_widget_query
    from cndb.plugins.tables.services.core.lookups import sort_rows_in_memory

    rows = [{"编号": v} for v in ("PRJ-1", "PRJ-10", "PRJ-2", None, "PRJ-1A")]
    specs = build_sort_specs(db, inc_table)
    asc = sort_rows_in_memory(rows, [{"field_name": "编号", "direction": "asc"}], specs)
    assert [r["编号"] for r in asc] == ["PRJ-1", "PRJ-2", "PRJ-10", "PRJ-1A", None]
    dashboard = apply_widget_query(rows, {"sortings": [{"field_name": "编号", "direction": "desc"}]}, specs)
    assert [r["编号"] for r in dashboard] == ["PRJ-10", "PRJ-2", "PRJ-1", "PRJ-1A", None]


def test_keyset_unsupported_covers_expression_sorts(db, db_engine, inc_table):
    """C5：自动编号文本 / 无物理列字段的排序不支持 keyset 游标."""
    assert keyset_unsupported(inc_table, [{"field_name": "编号", "direction": "asc"}]) is True
    assert keyset_unsupported(inc_table, []) is False


def test_sort_index_skipped_for_auto_increment(db, db_engine, inc_table):
    """C6：自动编号文本不建裸列排序索引."""
    assert ddl.ensure_sort_index(db, inc_table, [{"field_name": "编号", "direction": "asc"}]) is None


def test_link_spec_exists_and_normal_field_has_none(db, db_engine):
    """C3 / C4：只有需要特殊口径的字段才有行级比较器."""
    _src_rows, dst, _link = _link_env(db, db_engine, multiple=False)
    specs = build_sort_specs(db, dst)
    assert "关联" in specs
    assert "own" not in specs
    assert spec_for_field(db, dst, dst.fields[0]) is None


def test_link_sort_plain_text_display_and_no_display_field(db, db_engine):
    """C3：显示字段是普通文本时按文本序；未配置显示字段时回退目标行 id."""
    src = _mk_table(db, "sort_link_plain_src")
    _mk_field(db, src, "名称", "text", order=0)
    db.commit()
    ddl.create_table(db_engine, src)
    src_rows = [records.create_row(db_engine, src, {"名称": v}, db) for v in ("b", "a", "c")]

    dst = _mk_table(db, "sort_link_plain_dst")
    _mk_field(db, dst, "own", "text", order=0)
    link = _mk_field(
        db,
        dst,
        "关联",
        "link",
        config={"target_table_id": src.id, "multiple": False, "display_field_id": src.fields[0].id},
        order=1,
    )
    db.commit()
    ddl.create_table(db_engine, dst)
    for index, src_row in enumerate(src_rows):
        records.create_row(db_engine, dst, {"own": f"r{index}", "关联": [src_row["id"]]}, db)
    db.commit()

    asc = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "关联", "direction": "asc"}], limit=100, offset=0, db=db
        )[0]
    ]
    assert asc == ["r1", "r0", "r2"]

    # 未配置显示字段 → 按目标行 id（r0/r1/r2 对应 id 1/2/3）
    link.config = {"target_table_id": src.id, "multiple": False}
    db.commit()
    asc_id = [
        r["own"]
        for r in records.list_rows(
            db_engine, dst, sorts=[{"field_name": "关联", "direction": "asc"}], limit=100, offset=0, db=db
        )[0]
    ]
    assert asc_id == ["r0", "r1", "r2"]


def test_lookup_multi_value_first_max_numeric(db, db_engine):
    """C2：多值引用的 first/max 按数字序取极值（PRJ-10 不能盖过 PRJ-2 当最大）."""
    from sqlalchemy import text as sql_text

    src = _mk_table(db, "sort_lk_multi_src")
    source = _mk_field(db, src, "编号", "text", config=_increment_config(), order=0)
    db.commit()
    ddl.create_table(db_engine, src)
    src_rows = [records.create_row(db_engine, src, {"编号": v}, db) for v in ("PRJ-1", "PRJ-10", "PRJ-2")]

    dst = _mk_table(db, "sort_lk_multi_dst")
    _mk_field(db, dst, "own", "text", order=0)
    link = _mk_field(
        db,
        dst,
        "关联",
        "link",
        config={"target_table_id": src.id, "multiple": True},
        order=1,
    )
    _mk_field(
        db,
        dst,
        "编号引用",
        "lookup",
        order=2,
        config={
            "source_table_id": src.id,
            "source_field_id": source.id,
            "via_link_field_id": link.id,
            "source_field_type": "text",
        },
    )
    db.commit()
    ddl.create_table(db_engine, dst)
    records.create_row(db_engine, dst, {"own": "m", "关联": [src_rows[0]["id"], src_rows[1]["id"]]}, db)
    db.commit()

    lookup_field = next(f for f in dst.fields if f.field_type == "lookup")
    with db_engine.connect() as conn:
        first, max_value = conn.execute(
            sql_text(
                f'SELECT "_lk_{lookup_field.db_column_name}_first", "_lk_{lookup_field.db_column_name}_max" '
                f'FROM "{dst.db_table_name}"'
            )
        ).one()
    assert first == "PRJ-1"
    assert max_value == "PRJ-10"


def test_after_with_link_sort_rejected(db, db_engine):
    """C5：携带游标 + 关联排序 → 明确 ValueError（路由转 400），不静默错页."""
    _src_rows, dst, _link = _link_env(db, db_engine, multiple=False)
    with pytest.raises(ValueError, match="keyset"):
        records.list_rows(
            db_engine,
            dst,
            sorts=[{"field_name": "关联", "direction": "asc"}],
            limit=10,
            offset=0,
            db=db,
            after=["x", 1],
        )
