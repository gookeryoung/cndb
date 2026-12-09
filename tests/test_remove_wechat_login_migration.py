"""ADR 0262：remove_wechat_login 迁移往返（删 2 表 + 1 列 / 重建 + 幂等）.

覆盖：
- upgrade 删除 ``auth_wechat_binding`` / ``auth_wechat_state`` 与
  ``accounts_user.password_set``；
- downgrade 重建两张空表与列（数据不承诺恢复，列默认 true）；
- 两侧均可重复执行（幂等）。
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from alembic import command

from cndb.core.migrations import _build_config

REVISION = "5e2b7c9d1a34"
PREVIOUS = "2c9f4d8a7b61"
USER_TABLE = "accounts_user"
WECHAT_TABLES = ("auth_wechat_binding", "auth_wechat_state")


def _url(db_path: Path) -> str:
    return f"sqlite:///{db_path}"


def _tables(db_path: Path) -> set[str]:
    con = sqlite3.connect(str(db_path))
    try:
        return {name for (name,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    finally:
        con.close()


def _columns(db_path: Path, table: str) -> set[str]:
    con = sqlite3.connect(str(db_path))
    try:
        return {row[1] for row in con.execute(f"PRAGMA table_info({table})")}  # nosec B608 - 常量表名
    finally:
        con.close()


def _indexes(db_path: Path, table: str) -> set[str]:
    con = sqlite3.connect(str(db_path))
    try:
        return {row[1] for row in con.execute(f"PRAGMA index_list({table})")}  # nosec B608 - 常量表名
    finally:
        con.close()


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    path = tmp_path / "wechat_removal.db"
    command.upgrade(_build_config(_url(path)), PREVIOUS)
    return path


class TestRemoveWechatLoginUpgrade:
    def test_upgrade_drops_tables_and_column(self, db_path: Path) -> None:
        # 前置：上一版迁移后两表与列都在
        assert set(WECHAT_TABLES) <= _tables(db_path)
        assert "password_set" in _columns(db_path, USER_TABLE)

        command.upgrade(_build_config(_url(db_path)), REVISION)

        remaining = _tables(db_path)
        assert not (set(WECHAT_TABLES) & remaining), sorted(set(WECHAT_TABLES) & remaining)
        assert "password_set" not in _columns(db_path, USER_TABLE)

    def test_upgrade_idempotent(self, db_path: Path) -> None:
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.upgrade(_build_config(url), REVISION)
        assert not (set(WECHAT_TABLES) & _tables(db_path))
        assert "password_set" not in _columns(db_path, USER_TABLE)


class TestRemoveWechatLoginDowngrade:
    def test_downgrade_recreates_empty_tables_and_column(self, db_path: Path) -> None:
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.downgrade(_build_config(url), PREVIOUS)

        assert set(WECHAT_TABLES) <= _tables(db_path)
        assert "password_set" in _columns(db_path, USER_TABLE)
        # 索引随表重建
        assert {"ix_auth_wechat_binding_user_id", "ix_auth_wechat_binding_unionid"} <= _indexes(
            db_path, "auth_wechat_binding"
        )
        assert "ix_auth_wechat_state_user_id" in _indexes(db_path, "auth_wechat_state")

        con = sqlite3.connect(str(db_path))
        try:
            for table in WECHAT_TABLES:
                count = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]  # nosec B608 - 常量表名
                assert count == 0, f"{table} 应为空表（数据不承诺恢复）"
        finally:
            con.close()

    def test_downgrade_column_defaults_true(self, db_path: Path) -> None:
        """重建的 ``password_set`` 默认 true：存量用户视为已设过密码（旧版本代码可启动）."""
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.downgrade(_build_config(url), PREVIOUS)

        con = sqlite3.connect(str(db_path))
        try:
            con.execute(
                f"INSERT INTO {USER_TABLE} (username, nickname, hashed_password, is_active, is_superuser, "
                "token_version, role, preferences, created_at, updated_at) "
                "VALUES ('u', '', 'x', 1, 0, 0, 'user', '{}', datetime('now'), datetime('now'))"
            )
            value = con.execute(f"SELECT password_set FROM {USER_TABLE}").fetchone()[0]  # nosec B608 - 常量表名
            assert value == 1
        finally:
            con.close()

    def test_roundtrip_upgrade_again(self, db_path: Path) -> None:
        url = _url(db_path)
        command.upgrade(_build_config(url), REVISION)
        command.downgrade(_build_config(url), PREVIOUS)
        command.upgrade(_build_config(url), REVISION)
        assert not (set(WECHAT_TABLES) & _tables(db_path))
        assert "password_set" not in _columns(db_path, USER_TABLE)
