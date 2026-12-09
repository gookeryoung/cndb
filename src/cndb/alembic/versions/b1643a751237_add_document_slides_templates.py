"""add_document_slides_templates — 演示文稿模板表（ADR 0254 P2 / C12）.

新增 ``documents_slidestemplate``：工作区级自定义 deck 骨架（「另存为模板」的产物）。
与内置库（代码常量）分工：内置库只读随发版走，本表随工作区备份往返。

**存量零迁移**：新表无存量数据；downgrade 直接删表。
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "b1643a751237"
down_revision: Union[str, Sequence[str], None] = "d4964118e486"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "documents_slidestemplate"


def _has_table() -> bool:
    """全量建库后再 stamp 回旧版重放迁移的测试场景，表已存在则跳过（幂等）."""
    return _TABLE in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _has_table():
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
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("description", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("icon", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("deck_json", sa.Text(), nullable=False, server_default=""),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_by_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("workspace_id", "name", name="uq_documents_slidestemplate_ws_name"),
    )
    op.create_index(
        "ix_documents_slidestemplate_ws_sort",
        _TABLE,
        ["workspace_id", "sort_order"],
    )


def downgrade() -> None:
    if not _has_table():
        return
    op.drop_index("ix_documents_slidestemplate_ws_sort", table_name=_TABLE)
    op.drop_table(_TABLE)
