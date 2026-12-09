"""remove_wechat_login — 取消微信登录与账号绑定（ADR 0262 P0）.

Revision ID: 5e2b7c9d1a34
Revises: 2c9f4d8a7b61
Create Date: 2026-12-09 00:00:00.000000

- 删除 ``auth_wechat_binding``（账号 ↔ 微信身份）与 ``auth_wechat_state``（OAuth state）；
- 删除 ``accounts_user.password_set``：该列唯一读者是「解绑须保留至少一种登录方式」的守卫，
  功能取消后无读者；
- downgrade 重建**空**表结构与列（数据不恢复）。

幂等：表 / 索引 / 列不存在就跳过；upgrade / downgrade 均可重复执行。
两表从未进工作区备份（``plugins/workspaces/services/backup_io.py`` 无引用），
旧备份按缺键容忍，无需备份侧兼容改动。
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5e2b7c9d1a34"
down_revision: str | Sequence[str] | None = "2c9f4d8a7b61"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BINDING = "auth_wechat_binding"
_STATE = "auth_wechat_state"
_USER = "accounts_user"

_BINDING_USER_INDEX = f"ix_{_BINDING}_user_id"
_BINDING_UNIONID_INDEX = f"ix_{_BINDING}_unionid"
_STATE_USER_INDEX = f"ix_{_STATE}_user_id"


def _table_exists(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _column_exists(table: str, column: str) -> bool:
    """表不存在时返回 False（旧库 / 空库上 ``accounts_user`` 可能还没建）."""
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return False
    return any(col["name"] == column for col in inspector.get_columns(table))


def _indexes(table: str) -> set[str]:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return set()
    return {str(index["name"]) for index in inspector.get_indexes(table) if index.get("name")}


def _create_binding_table() -> None:
    op.create_table(
        _BINDING,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("openid", sa.String(length=64), nullable=False),
        sa.Column("unionid", sa.String(length=64), nullable=True),
        sa.Column("nickname", sa.String(length=128), nullable=True),
        sa.Column("avatar_url", sa.String(length=512), nullable=True),
        sa.Column("source", sa.String(length=16), nullable=False, server_default="bind"),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", name="uq_auth_wechat_binding_user"),
        sa.UniqueConstraint("openid", name="uq_auth_wechat_binding_openid"),
    )
    op.create_index(_BINDING_USER_INDEX, _BINDING, ["user_id"])
    op.create_index(_BINDING_UNIONID_INDEX, _BINDING, ["unionid"])


def _create_state_table() -> None:
    op.create_table(
        _STATE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("state", sa.String(length=64), nullable=False),
        sa.Column("purpose", sa.String(length=16), nullable=False),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("state", name="uq_auth_wechat_state_state"),
    )
    op.create_index(_STATE_USER_INDEX, _STATE, ["user_id"])


def upgrade() -> None:
    """删两表（先删索引）与 ``accounts_user.password_set`` 列（缺则跳过）."""
    for table, indexes in ((_STATE, (_STATE_USER_INDEX,)), (_BINDING, (_BINDING_USER_INDEX, _BINDING_UNIONID_INDEX))):
        if not _table_exists(table):
            continue
        existing = _indexes(table)
        for index_name in indexes:
            if index_name in existing:
                op.drop_index(index_name, table_name=table)
        op.drop_table(table)

    if _column_exists(_USER, "password_set"):
        with op.batch_alter_table(_USER) as batch:
            batch.drop_column("password_set")


def downgrade() -> None:
    """重建空表结构与 ``password_set`` 列（数据不恢复）."""
    if not _table_exists(_BINDING):
        _create_binding_table()
    if not _table_exists(_STATE):
        _create_state_table()
    if _table_exists(_USER) and not _column_exists(_USER, "password_set"):
        with op.batch_alter_table(_USER) as batch:
            batch.add_column(
                sa.Column("password_set", sa.Boolean(), nullable=False, server_default=sa.true())
            )
