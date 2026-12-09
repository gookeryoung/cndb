"""remove_datasource_sync — 移除数据同步功能（数据同步功能移除 P0）.

Revision ID: 3f7a1c9e5b20
Revises: 5e2b7c9d1a34
Create Date: 2026-12-10 00:00:00.000000

- 删除 ``datasource_sync_run``（运行留痕）/ ``datasource_sync_job``（任务定义）/
  ``datasource_session``（凭证会话）三表及全部显式索引；
- downgrade 按最终形态重建**空**表结构与索引（数据不承诺恢复）。

幂等：表 / 索引不存在就跳过。历史迁移（``0a1b2c3d4e5f`` / ``1b2c3d4e5f60`` /
``c4d5e6f7a8b9`` / ``a9d4e8f1c2b6`` / ``19d835337b45`` / ``2a4c6e8f0b1d``）保留不动，
否则现存库的 ``alembic_version`` 会指向不存在的 revision。

物理表上由同步链路建的 ``ix_{table}_match_{sig}`` 索引**不在本迁移清理**（数据同步功能移除 D1）：
它们对人工导入的幂等匹配同样有效，孤儿回收走 ``cndb ops repair --task tables.indexes``。
"""

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3f7a1c9e5b20"
down_revision: str | Sequence[str] | None = "5e2b7c9d1a34"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RUN = "datasource_sync_run"
_JOB = "datasource_sync_job"
_SESSION = "datasource_session"

#: 删除顺序：先子表（run 引用 job）、再 job（引用 session）、最后 session
_DROP_ORDER = (_RUN, _JOB, _SESSION)


def _inspector() -> sa.engine.Inspector:
    return sa.inspect(op.get_bind())


def _table_exists(table: str) -> bool:
    return table in _inspector().get_table_names()


def _index_names(table: str) -> list[str]:
    if not _table_exists(table):
        return []
    insp = _inspector()
    return [str(index["name"]) for index in insp.get_indexes(table) if index.get("name")]


def _drop_table_with_indexes(table: str) -> None:
    """先逐个删索引再删表（SQLite 不支持删表时连带清理索引元数据）."""
    if not _table_exists(table):
        return
    for name in _index_names(table):
        with op.batch_alter_table(table) as batch:
            batch.drop_index(name)
    op.drop_table(table)


def _timestamps() -> list[sa.Column[Any]]:
    return [
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    """删除三张数据同步表（含显式索引，幂等）."""
    for table in _DROP_ORDER:
        _drop_table_with_indexes(table)


def downgrade() -> None:
    """重建三张空表（最终形态）与索引；数据不承诺恢复."""
    if not _table_exists(_SESSION):
        op.create_table(
            _SESSION,
            *_timestamps(),
            sa.Column(
                "workspace_id",
                sa.Integer(),
                sa.ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "created_by",
                sa.Integer(),
                sa.ForeignKey("accounts_user.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("name", sa.String(length=128), nullable=False),
            sa.Column("headers", sa.JSON(), nullable=False),
            sa.Column("secrets", sa.JSON(), nullable=False),
        )
        op.create_index(f"ix_{_SESSION}_workspace_id", _SESSION, ["workspace_id"])
        op.create_index(f"ix_{_SESSION}_created_by", _SESSION, ["created_by"])

    if not _table_exists(_JOB):
        op.create_table(
            _JOB,
            *_timestamps(),
            sa.Column(
                "workspace_id",
                sa.Integer(),
                sa.ForeignKey("workspaces_workspace.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "created_by",
                sa.Integer(),
                sa.ForeignKey("accounts_user.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("name", sa.String(length=128), nullable=False),
            sa.Column("direction", sa.String(length=16), nullable=False, server_default="pull"),
            sa.Column("provider", sa.String(length=32), nullable=False, server_default="http_json"),
            sa.Column(
                "table_id",
                sa.Integer(),
                sa.ForeignKey("tables_datatable.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column("request_spec", sa.JSON(), nullable=False),
            sa.Column("parser", sa.String(length=32), nullable=False, server_default="json"),
            sa.Column("push_spec", sa.JSON(), nullable=False, server_default="{}"),
            sa.Column("entrant_param", sa.String(length=64), nullable=True),
            sa.Column("entrant_keys", sa.JSON(), nullable=False),
            sa.Column("entrant_source", sa.JSON(), nullable=True),
            sa.Column("match_keys", sa.JSON(), nullable=False),
            sa.Column("field_mapping", sa.JSON(), nullable=False),
            sa.Column(
                "session_id",
                sa.Integer(),
                sa.ForeignKey(f"{_SESSION}.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("rate_limit_ms", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("cursor", sa.JSON(), nullable=False),
            sa.Column("schedule", sa.JSON(), nullable=False),
            sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_status", sa.String(length=16), nullable=False, server_default=""),
            sa.Column("lease_owner", sa.String(length=64), nullable=True),
            sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index(f"ix_{_JOB}_workspace_id", _JOB, ["workspace_id"])
        op.create_index(f"ix_{_JOB}_created_by", _JOB, ["created_by"])
        op.create_index(f"ix_{_JOB}_table_id", _JOB, ["table_id"])
        op.create_index(f"ix_{_JOB}_session_id", _JOB, ["session_id"])
        op.create_index(f"ix_{_JOB}_enabled", _JOB, ["enabled"])
        op.create_index(f"ix_{_JOB}_lease_until", _JOB, ["lease_until"])

    if not _table_exists(_RUN):
        op.create_table(
            _RUN,
            *_timestamps(),
            sa.Column(
                "job_id",
                sa.Integer(),
                sa.ForeignKey(f"{_JOB}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("status", sa.String(length=16), nullable=False, server_default="running"),
            sa.Column("trigger", sa.String(length=16), nullable=False, server_default="manual"),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("cursor_from", sa.String(length=64), nullable=False, server_default=""),
            sa.Column("cursor_to", sa.String(length=64), nullable=False, server_default=""),
            sa.Column("fetched", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("inserted", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("updated", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("skipped", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("progress_total", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("progress_done", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("progress_entrant", sa.String(length=64), nullable=False, server_default=""),
            sa.Column("error_message", sa.Text(), nullable=False, server_default=""),
            sa.Column("detail", sa.JSON(), nullable=False),
        )
        op.create_index(f"ix_{_RUN}_job_id", _RUN, ["job_id"])
        op.create_index(f"ix_{_RUN}_status", _RUN, ["status"])
