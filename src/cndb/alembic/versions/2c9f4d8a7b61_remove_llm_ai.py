"""remove_llm_ai — 移除 LLM 与 AI 能力（LLM / AI 能力移除 P0）.

Revision ID: 2c9f4d8a7b61
Revises: b1643a751237
Create Date: 2026-12-09 00:00:00.000000

- 删除 ``llm_run``（调用留痕）与 ``llm_user_config``（个人大模型连接）；
- 把 ``provider='llm_prompt'`` 的同步任务置 ``enabled=false``（保留行与 request_spec 供审计）；
- downgrade 重建**空**表结构（数据不恢复，含密钥与留痕）。

幂等：表 / 索引 / 列不存在就跳过；任务表缺失时跳过停用。
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "2c9f4d8a7b61"
down_revision: str | Sequence[str] | None = "b1643a751237"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CONFIG_TABLE = "llm_user_config"
_RUN_TABLE = "llm_run"
_JOB_TABLE = "datasource_sync_job"

_CONFIG_USER_INDEX = f"ix_{_CONFIG_TABLE}_user_id"
_RUN_USER_INDEX = f"ix_{_RUN_TABLE}_user_id"
_RUN_WORKSPACE_INDEX = f"ix_{_RUN_TABLE}_workspace_id"
_RUN_ACTION_INDEX = f"ix_{_RUN_TABLE}_action"
_RUN_STATUS_INDEX = f"ix_{_RUN_TABLE}_status"
_RUN_CREATED_INDEX = f"ix_{_RUN_TABLE}_created_at"
_RUN_USER_CREATED_INDEX = f"ix_{_RUN_TABLE}_user_created"


def _table_exists(table: str) -> bool:
    return table in sa.inspect(op.get_bind()).get_table_names()


def _indexes(table: str) -> set[str]:
    insp = sa.inspect(op.get_bind())
    if table not in insp.get_table_names():
        return set()
    return {str(index["name"]) for index in insp.get_indexes(table) if index.get("name")}


def _create_config_table() -> None:
    op.create_table(
        _CONFIG_TABLE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("base_url", sa.String(length=512), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=False),
        sa.Column("api_key", sa.String(length=1024), nullable=False),
        sa.Column("system_prompt", sa.Text(), nullable=False),
    )
    op.create_index(_CONFIG_USER_INDEX, _CONFIG_TABLE, ["user_id"], unique=True)


def _create_run_table() -> None:
    op.create_table(
        _RUN_TABLE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("workspace_id", sa.Integer(), nullable=True),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False),
        sa.Column("completion_tokens", sa.Integer(), nullable=False),
        sa.Column("total_tokens", sa.Integer(), nullable=False),
        sa.Column("error", sa.Text(), nullable=False),
        sa.Column("detail", sa.JSON(), nullable=False),
    )
    op.create_index(_RUN_USER_INDEX, _RUN_TABLE, ["user_id"])
    op.create_index(_RUN_WORKSPACE_INDEX, _RUN_TABLE, ["workspace_id"])
    op.create_index(_RUN_ACTION_INDEX, _RUN_TABLE, ["action"])
    op.create_index(_RUN_STATUS_INDEX, _RUN_TABLE, ["status"])
    op.create_index(_RUN_CREATED_INDEX, _RUN_TABLE, ["created_at"])
    op.create_index(_RUN_USER_CREATED_INDEX, _RUN_TABLE, ["user_id", "created_at"])


def _disable_llm_jobs() -> None:
    if not _table_exists(_JOB_TABLE):
        return
    op.execute(
        sa.text(f"UPDATE {_JOB_TABLE} SET enabled = false WHERE provider = 'llm_prompt'")
    )


def upgrade() -> None:
    """停用 llm_prompt 任务 → 删索引 → 删两张表（缺表 / 已删跳过）."""
    _disable_llm_jobs()
    if _table_exists(_RUN_TABLE):
        for index_name in (
            _RUN_USER_INDEX,
            _RUN_WORKSPACE_INDEX,
            _RUN_ACTION_INDEX,
            _RUN_STATUS_INDEX,
            _RUN_CREATED_INDEX,
            _RUN_USER_CREATED_INDEX,
        ):
            if index_name in _indexes(_RUN_TABLE):
                op.drop_index(index_name, table_name=_RUN_TABLE)
        op.drop_table(_RUN_TABLE)
    if _table_exists(_CONFIG_TABLE):
        if _CONFIG_USER_INDEX in _indexes(_CONFIG_TABLE):
            op.drop_index(_CONFIG_USER_INDEX, table_name=_CONFIG_TABLE)
        op.drop_table(_CONFIG_TABLE)


def downgrade() -> None:
    """重建空表结构（数据不恢复；已停用的任务不重新启用）."""
    if not _table_exists(_CONFIG_TABLE):
        _create_config_table()
    if not _table_exists(_RUN_TABLE):
        _create_run_table()
