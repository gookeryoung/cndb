"""add_review_dispatch_columns — 维护任务的分发与审查（ADR 0229 P1 / P2）.

三张表补列，**全部可空或带默认**，存量零迁移（H13）：

``change_requests_changerequest`` / ``documents_changerequest`` 各 5 列：

- ``assignee_id``    指派人（FK accounts_user.id，删号置空；NULL = 未指派，回退派生规则）
- ``assigned_by_id`` 谁指派的（FK accounts_user.id，删号置空）
- ``assigned_at``    指派时间
- ``priority``       优先级（``low`` / ``normal`` / ``high``，默认 ``normal``）
- ``due_at``         期限（可空；**只做展示与超期摘要**，不阻断审批）

``documents_document`` 3 列：

- ``maintainer_id``       文档维护责任人（FK accounts_user.id，删号置空）
- ``review_cycle_days``   复审周期（可空 = 不参与复审；I5：不阻断任何写路径）
- ``last_reviewed_at``    上次复审时间（``mark-reviewed`` 写）

幂等：列已存在即跳过（全量建库后 stamp 回旧版重放的场景，与 ADR 0188 同范式）；
downgrade 删索引与列还原。SQLite 删列走 ``batch_alter_table``（H75）。
"""

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

revision: str = "d4964118e486"
down_revision: str | Sequence[str] | None = "7c1d2e3f4a5b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: 表 → (新增列定义, 需要建索引的列)
_TABLES: dict[str, tuple[tuple[tuple[str, sa.Column[Any]], ...], tuple[str, ...]]] = {
    "change_requests_changerequest": (
        (
            ("assignee_id", sa.Column("assignee_id", sa.Integer(), nullable=True)),
            ("assigned_by_id", sa.Column("assigned_by_id", sa.Integer(), nullable=True)),
            ("assigned_at", sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=True)),
            (
                "priority",
                sa.Column("priority", sa.String(length=8), nullable=False, server_default="normal"),
            ),
            ("due_at", sa.Column("due_at", sa.DateTime(timezone=True), nullable=True)),
        ),
        ("assignee_id",),
    ),
    "documents_changerequest": (
        (
            ("assignee_id", sa.Column("assignee_id", sa.Integer(), nullable=True)),
            ("assigned_by_id", sa.Column("assigned_by_id", sa.Integer(), nullable=True)),
            ("assigned_at", sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=True)),
            (
                "priority",
                sa.Column("priority", sa.String(length=8), nullable=False, server_default="normal"),
            ),
            ("due_at", sa.Column("due_at", sa.DateTime(timezone=True), nullable=True)),
        ),
        ("assignee_id",),
    ),
    "documents_document": (
        (
            ("maintainer_id", sa.Column("maintainer_id", sa.Integer(), nullable=True)),
            ("review_cycle_days", sa.Column("review_cycle_days", sa.Integer(), nullable=True)),
            ("last_reviewed_at", sa.Column("last_reviewed_at", sa.DateTime(timezone=True), nullable=True)),
        ),
        ("maintainer_id",),
    ),
}


def _column_names(table: str) -> set[str] | None:
    """表存在时返回列名集合；表不存在返回 None（残缺库升级时跳过）."""
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return None
    return {column["name"] for column in inspector.get_columns(table)}


def upgrade() -> None:
    """逐表补列（已存在则跳过）并补索引."""
    for table, (columns, indexed) in _TABLES.items():
        existing = _column_names(table)
        if existing is None:
            continue
        for name, column in columns:
            if name in existing:
                continue
            op.add_column(table, column)
        indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes(table)}
        for column in indexed:
            index_name = f"ix_{table}_{column}"
            if index_name not in indexes:
                op.create_index(index_name, table, [column])


def downgrade() -> None:
    """删索引与列，回到 ADR 0229 之前的库结构（列不存在时跳过）."""
    bind = op.get_bind()
    for table, (columns, indexed) in _TABLES.items():
        existing = _column_names(table)
        if existing is None:
            continue
        indexes = {index["name"] for index in sa.inspect(bind).get_indexes(table)}
        for column in indexed:
            index_name = f"ix_{table}_{column}"
            if index_name in indexes:
                op.drop_index(index_name, table_name=table)
        for name, _column in columns:
            if name not in existing:
                continue
            # SQLite 不支持裸 DROP COLUMN 的老版本走 batch；新版本两者皆可，统一用 batch 更稳（H75）
            with op.batch_alter_table(table) as batch:
                batch.drop_column(name)
