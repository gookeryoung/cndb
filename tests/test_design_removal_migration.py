"""ADR 0211 P2：drop_design_module 迁移往返（8 表删除 / 重建 + modules 清洗）.

覆盖：
- upgrade 删 8 张 ``design_*`` 表并清洗 ``workspaces.modules``（去掉 design，
  仅 design 回退 ``documents``）；
- downgrade 重建 8 张空表（结构与原迁移最终态一致，旧版本代码可启动）；
- 两侧均可重复执行（幂等）。
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest
from alembic import command

from cndb.core.migrations import _build_config

REVISION = "d0e1f2a3b4c5"
PREVIOUS = "c9d8e7f6a5b4"
TABLE = "workspaces_workspace"

DESIGN_TABLES = (
    "design_design",
    "design_designversion",
    "design_designdraft",
    "design_designref",
    "design_library_module",
    "design_library_version",
    "design_libraryref",
    "design_library_vendor",
)


def _tables(db_path: Path) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        return {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    finally:
        conn.close()


def _insert_workspace(db_path: Path, name: str, modules: list[str]) -> None:
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            f"INSERT INTO {TABLE} (name, description, visibility, tags, allow_edit, modules, created_at, updated_at) "  # nosec B608
            "VALUES (?, '', 'member', '[]', 1, ?, datetime('now'), datetime('now'))",
            (name, json.dumps(modules)),
        )
        conn.commit()
    finally:
        conn.close()


def _modules(db_path: Path) -> dict[str, list[str]]:
    conn = sqlite3.connect(str(db_path))
    try:
        rows = conn.execute(f"SELECT name, modules FROM {TABLE}").fetchall()  # nosec B608 - 测试内部常量
        return {name: json.loads(value) for name, value in rows}
    finally:
        conn.close()


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    path = tmp_path / "design_removal.db"
    url = f"sqlite:///{path}"
    command.upgrade(_build_config(url), PREVIOUS)
    return path


def _url(db_path: Path) -> str:
    return f"sqlite:///{db_path}"


class TestDropDesignModuleUpgrade:
    def test_upgrade_drops_all_design_tables(self, db_path: Path) -> None:
        # 前置：上一版迁移后 8 张表都在
        assert set(DESIGN_TABLES) <= _tables(db_path)
        command.upgrade(_build_config(_url(db_path)), REVISION)
        remaining = _tables(db_path)
        assert not (set(DESIGN_TABLES) & remaining), sorted(set(DESIGN_TABLES) & remaining)

    def test_upgrade_cleans_workspace_modules(self, db_path: Path) -> None:
        _insert_workspace(db_path, "双模块加设计", ["tables", "documents", "design"])
        _insert_workspace(db_path, "仅设计", ["design"])
        _insert_workspace(db_path, "无设计", ["tables"])

        command.upgrade(_build_config(_url(db_path)), REVISION)

        modules = _modules(db_path)
        assert modules["双模块加设计"] == ["tables", "documents"]
        assert modules["仅设计"] == ["documents"], "仅 design 落 documents（D4）"
        assert modules["无设计"] == ["tables"], "不含 design 的行不动"

    def test_upgrade_idempotent(self, db_path: Path) -> None:
        url = _url(db_path)
        _insert_workspace(db_path, "重复升级", ["documents", "design"])
        command.upgrade(_build_config(url), REVISION)
        command.upgrade(_build_config(url), REVISION)
        assert not (set(DESIGN_TABLES) & _tables(db_path))
        assert _modules(db_path)["重复升级"] == ["documents"]


class TestDropDesignModuleDowngrade:
    def test_downgrade_recreates_empty_tables(self, db_path: Path) -> None:
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.downgrade(_build_config(url), PREVIOUS)

        tables = _tables(db_path)
        assert set(DESIGN_TABLES) <= tables

        conn = sqlite3.connect(str(db_path))
        try:
            for table in DESIGN_TABLES:
                count = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]  # nosec B608 - 常量表名
                assert count == 0, f"{table} 应为空表（数据不承诺恢复）"
        finally:
            conn.close()

    def test_roundtrip_upgrade_again(self, db_path: Path) -> None:
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.downgrade(_build_config(url), PREVIOUS)
        command.upgrade(_build_config(url), REVISION)
        assert not (set(DESIGN_TABLES) & _tables(db_path))

    def test_downgrade_keeps_rebuilt_schema_usable(self, db_path: Path) -> None:
        """重建后结构与原迁移一致：可写入一行并读回（旧版本代码可启动的前提）."""
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.downgrade(_build_config(url), PREVIOUS)

        conn = sqlite3.connect(str(db_path))
        try:
            conn.execute(
                "INSERT INTO design_design (workspace_id, title, content, compiled, description, is_deleted,"
                " kind, file_key, folder, dependencies, dependencies_stale, created_at, updated_at)"
                " VALUES (1, '法兰板', 'box(size = [1, 1, 1])', '{}', '', 0, 'part', 'part-1', '', '[]', 0,"
                " datetime('now'), datetime('now'))"
            )
            conn.commit()
            row = conn.execute("SELECT title, kind, file_key FROM design_design").fetchone()
            assert row == ("法兰板", "part", "part-1")
        finally:
            conn.close()
