"""add_table_graph_node —— 关联图节点标注表（需求 0187 P2）.

Revision ID: a6e7f8b9c0d1
Revises: z4a5b6c7d8e9
Create Date: 2026-12-03 11:40:00.000000

- ``tables_graphnode``：一张表在关联图上的手工坐标（``x`` / ``y``）与备注（``note``）；
- ``(workspace_id, table_id)`` 唯一：同一张表在一个工作区里只有一份标注；
- 坐标可空：``NULL`` = 跟随自动布局，「钉在原点」是合法坐标 ``(0, 0)``，两者语义不同。

纯新增表，存量零迁移；upgrade 幂等（表已存在跳过），downgrade 幂等删表。
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a6e7f8b9c0d1"
down_revision: str | Sequence[str] | None = "d0e1f2a3b4c5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "tables_graphnode"


def _table_exists(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    """建关联图标注表（幂等：已存在跳过）."""
    if _table_exists(_TABLE):
        return
    op.create_table(
        _TABLE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "table_id",
            sa.Integer(),
            sa.ForeignKey("tables_datatable.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("x", sa.Float(), nullable=True),
        sa.Column("y", sa.Float(), nullable=True),
        sa.Column("note", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("workspace_id", "table_id", name="uq_tables_graphnode_ws_table"),
    )
    op.create_index("ix_tables_graphnode_workspace_id", _TABLE, ["workspace_id"])
    op.create_index("ix_tables_graphnode_table_id", _TABLE, ["table_id"])


def downgrade() -> None:
    """删标注表（幂等：不存在跳过）."""
    if _table_exists(_TABLE):
        op.drop_table(_TABLE)
