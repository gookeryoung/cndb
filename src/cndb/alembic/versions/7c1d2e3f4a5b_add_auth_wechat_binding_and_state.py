"""add_auth_wechat_binding_and_state —— 微信登录与账号绑定的两张表（ADR 0216 P0）.

Revision ID: 7c1d2e3f4a5b
Revises: a6e7f8b9c0d1
Create Date: 2026-12-04 11:00:00.000000

- ``auth_wechat_binding``：账号 ↔ 微信身份（一个 openid 只能绑一个账号；一个账号最多一条）；
  **不建 ``session_key`` 列**（ADR 0216 I5：微信侧令牌不落库）；
- ``auth_wechat_state``：OAuth ``state``（一次性 / 10 分钟 / 绑定用途与用户），
  落库而非内存，保证多副本下「用过即废」。

纯新增表，存量零迁移；upgrade / downgrade 均幂等（表存在/不存在都跳过）。
不复用历史上已下线的 ``wechat_accounts`` 表（ADR 0216 D7）。
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7c1d2e3f4a5b"
down_revision: str | Sequence[str] | None = "a6e7f8b9c0d1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BINDING = "auth_wechat_binding"
_STATE = "auth_wechat_state"


def _table_exists(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _column_exists(table: str, column: str) -> bool:
    """表不存在时返回 False（旧库 / 空库上 `accounts_user` 可能还没建）."""
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return False
    return any(col["name"] == column for col in inspector.get_columns(table))


def upgrade() -> None:
    """建绑定表与 state 表（幂等：已存在跳过）."""
    if not _table_exists(_BINDING):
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
        op.create_index("ix_auth_wechat_binding_user_id", _BINDING, ["user_id"])
        op.create_index("ix_auth_wechat_binding_unionid", _BINDING, ["unionid"])

    # accounts_user.password_set（ADR 0216 I4）：存量用户视为「已设过密码」。
    # 表不存在时跳过（由启动 create_all / 更早的建表迁移兜底），否则 alembic 在
    # 「先跑到某条历史迁移」的旧库重放链上会撞 NoSuchTableError
    if _table_exists("accounts_user") and not _column_exists("accounts_user", "password_set"):
        with op.batch_alter_table("accounts_user") as batch:
            batch.add_column(
                sa.Column("password_set", sa.Boolean(), nullable=False, server_default=sa.true())
            )

    if not _table_exists(_STATE):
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
        op.create_index("ix_auth_wechat_state_user_id", _STATE, ["user_id"])


def downgrade() -> None:
    """删两张表与新增列（幂等：不存在跳过）."""
    if _table_exists(_STATE):
        op.drop_table(_STATE)
    if _table_exists(_BINDING):
        op.drop_table(_BINDING)
    if _column_exists("accounts_user", "password_set"):
        with op.batch_alter_table("accounts_user") as batch:
            batch.drop_column("password_set")
