"""attachment_content_hash — 附件内容指纹（ADR 0201 P0）.

给 ``files_fileowner`` 增两列：

- ``content_hash``      VARCHAR(64) NULL —— 小写 hex SHA-256；NULL = 尚未计算；
- ``content_hash_algo`` VARCHAR(16) NOT NULL DEFAULT 'sha256' —— 预留算法升级。

设计口径（ADR 0201 D1/D2）：

- 哈希是**属性**不是标识：``file_key`` 仍是定位与权限边界的唯一依据，
  哈希只用于判等 / 展示 / 缓存校验 / 审计，不参与任何权限判定；
- 同内容多份是**合法状态**（同一份字节可能因分属不同行 / 不同文档必须存两份，
  见需求 0200 C7），因此 ``(workspace_id, content_hash)`` 只是普通索引，**非唯一**。

幂等：列 / 索引存在即跳过（全量建库后 stamp 回旧版重放的场景）；downgrade 删索引与两列。
存量零迁移（H13）：只改 schema、不扫盘；``content_hash`` 全为 NULL，
由 ``cndb files rehash`` 与附件页懒回填补算。
"""

from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c9d8e7f6a5b4"
down_revision: str | Sequence[str] | None = "a7b8c9d0e1f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "files_fileowner"
_INDEX = "ix_files_fileowner_ws_content_hash"

_COLUMNS: tuple[tuple[str, sa.Column[Any]], ...] = (
    ("content_hash", sa.Column("content_hash", sa.String(length=64), nullable=True)),
    (
        "content_hash_algo",
        sa.Column("content_hash_algo", sa.String(length=16), nullable=False, server_default="sha256"),
    ),
)


def _columns(table: str) -> set[str] | None:
    """表存在时返回列名集合；表不存在返回 None（残缺库升级时跳过）."""
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return None
    return {column["name"] for column in inspector.get_columns(table)}


def _index_names(table: str) -> set[str]:
    # 反射出的 name 类型是可空的（方言差异），显式收窄，避免污染 set[str]
    return {str(index["name"]) for index in sa.inspect(op.get_bind()).get_indexes(table)}


def upgrade() -> None:
    """补两列与一个非唯一索引（均已存在时跳过）."""
    columns = _columns(_TABLE)
    if columns is None:
        return
    for name, column in _COLUMNS:
        if name not in columns:
            op.add_column(_TABLE, column)
    if _INDEX not in _index_names(_TABLE):
        op.create_index(_INDEX, _TABLE, ["workspace_id", "content_hash"])


def downgrade() -> None:
    """删索引与两列（可还原）."""
    columns = _columns(_TABLE)
    if columns is None:
        return
    if _INDEX in _index_names(_TABLE):
        op.drop_index(_INDEX, table_name=_TABLE)
    for name, _column in _COLUMNS:
        if name in columns:
            op.drop_column(_TABLE, name)
