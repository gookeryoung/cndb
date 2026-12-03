"""迁移 a6e7f8b9c0d1（table_graph_node）回归测试（需求 0187 P2 / H13）.

本迁移新建 ``tables_graphnode``（一张表在图上的手工坐标 + 备注）。约束与既有迁移同类：

- 幂等：create_all 时代旧库可能已有该表（全量建库后 stamp 回旧版重放）；
- 存量零迁移：纯新增表，不触碰任何既有表；
- downgrade 可还原：删表；
- **唯一约束是 (workspace_id, table_id)**：同一张表在一个工作区只有一份标注；
- **坐标可空**：``NULL`` = 跟随自动布局，``(0, 0)`` = 用户钉住原点，两者必须区分。
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

from alembic import command

from cndb.core.migrations import _build_config, upgrade_to_head

PRE_REVISION = "d0e1f2a3b4c5"  # 本迁移之前的 head（ADR 0211 P2 移除设计模块）
TABLE = "tables_graphnode"


def _columns(db_path: Path, table: str) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}  # nosec B608 - 测试内部常量表名
    finally:
        conn.close()


def _tables(db_path: Path) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        rows = conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    finally:
        conn.close()
    return {str(r[0]) for r in rows}


def _indexes(db_path: Path, table: str) -> dict[str, bool]:
    conn = sqlite3.connect(str(db_path))
    try:
        rows = conn.execute(f"PRAGMA index_list({table})").fetchall()  # nosec B608
    finally:
        conn.close()
    return {str(row[1]): bool(row[2]) for row in rows}


def _unique_index_columns(db_path: Path, table: str) -> list[tuple[str, ...]]:
    """返回表上所有唯一索引覆盖的列组合.

    SQLite 给表内 UNIQUE 约束建的是自动索引（名字形如
    ``sqlite_autoindex_<table>_<n>``），不沿用 SQLAlchemy 里给的约束名，
    所以断言必须按「列组合」判，而不是按名字判。
    """
    conn = sqlite3.connect(str(db_path))
    try:
        combos: list[tuple[str, ...]] = []
        for name, unique in _indexes(db_path, table).items():
            if not unique:
                continue
            rows = conn.execute(f"PRAGMA index_info({name})").fetchall()  # nosec B608
            combos.append(tuple(str(r[2]) for r in rows))
    finally:
        conn.close()
    return combos


def test_upgrade_creates_table_with_expected_shape(tmp_path: Path) -> None:
    """升级后表存在，列齐全，唯一索引落在 (workspace_id, table_id)."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    command.upgrade(_build_config(url), PRE_REVISION)
    assert TABLE not in _tables(db_path)

    upgrade_to_head(url)

    assert TABLE in _tables(db_path)
    assert _columns(db_path, TABLE) >= {"id", "workspace_id", "table_id", "x", "y", "note", "created_at", "updated_at"}
    assert ("workspace_id", "table_id") in _unique_index_columns(db_path, TABLE)


def test_null_coordinate_and_origin_are_distinct(tmp_path: Path) -> None:
    """坐标可空：(0, 0) 与 NULL 必须是两种可区分的状态."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    upgrade_to_head(url)

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "INSERT INTO tables_graphnode (workspace_id, table_id, x, y, note) VALUES (1, 10, NULL, NULL, '跟随布局')"
        )
        conn.execute(
            "INSERT INTO tables_graphnode (workspace_id, table_id, x, y, note) VALUES (1, 11, 0, 0, '钉在原点')"
        )
        conn.commit()
        rows = conn.execute("SELECT table_id, x, y FROM tables_graphnode ORDER BY table_id").fetchall()
    finally:
        conn.close()

    assert rows[0] == (10, None, None)
    assert rows[1] == (11, 0.0, 0.0)


def test_unique_constraint_is_per_workspace_and_table(tmp_path: Path) -> None:
    """同一 (workspace_id, table_id) 不能写两行；不同工作区可以."""
    import sqlite3 as _sqlite3

    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    upgrade_to_head(url)

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("INSERT INTO tables_graphnode (workspace_id, table_id, x, y, note) VALUES (1, 10, 1, 2, '')")
        conn.commit()
        try:
            conn.execute("INSERT INTO tables_graphnode (workspace_id, table_id, x, y, note) VALUES (1, 10, 3, 4, '')")
            conn.commit()
        except _sqlite3.IntegrityError:
            pass
        else:  # pragma: no cover - 约束失效才会走到
            raise AssertionError("(workspace_id, table_id) 唯一约束失效")

        # 换成另一个工作区则合法
        conn.execute("INSERT INTO tables_graphnode (workspace_id, table_id, x, y, note) VALUES (2, 10, 3, 4, '')")
        conn.commit()
        count = conn.execute("SELECT COUNT(*) FROM tables_graphnode").fetchone()[0]
    finally:
        conn.close()
    assert count == 2


def test_upgrade_is_idempotent_when_table_already_exists(tmp_path: Path) -> None:
    """表已存在（create_all 建库后 stamp 回旧版）时重放不报错."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    command.upgrade(_build_config(url), "head")

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("UPDATE alembic_version SET version_num = :v", {"v": PRE_REVISION})
        conn.commit()
    finally:
        conn.close()

    upgrade_to_head(url)  # 重放：表已存在必须跳过
    assert TABLE in _tables(db_path)


def test_downgrade_drops_table(tmp_path: Path) -> None:
    """downgrade 可还原：删表."""
    db_path = tmp_path / "old.db"
    url = f"sqlite:///{db_path.as_posix()}"
    command.upgrade(_build_config(url), "head")
    command.downgrade(_build_config(url), PRE_REVISION)

    assert TABLE not in _tables(db_path)
