"""drop_design_module — 移除设计模块的 8 张表并清洗 workspaces.modules（ADR 0211 P2）.

Revision ID: d0e1f2a3b4c5
Revises: c9d8e7f6a5b4
Create Date: 2026-12-02 10:00:00.000000

设计模块（结构 DSL / 3D 预览）整体下线，本迁移是**唯一**的破坏性动作：

1. ``workspaces_workspace.modules``：去掉 ``design``；清洗后为空 →

   ``["documents"]``（ADR 0211 D4：设计是内容型只读资源，回退文档最接近原意图）。
   幂等：不含 design 的行不动。
2. ``DROP TABLE``（按依赖逆序）：
   ``design_library_vendor`` → ``design_libraryref`` → ``design_library_version`` →
   ``design_library_module`` → ``design_designdraft`` → ``design_designref`` →
   ``design_designversion`` → ``design_design``。

历史迁移文件**一个都不删**（ADR 0211 D2）：现存库的 ``alembic_version`` 依赖那 5 个
revision id，删文件会让升级链路找不到节点。因此这里只做增量 drop。

``downgrade`` 按原 5 个迁移的最终结构重建 8 张**空表**（含索引 / 唯一约束 / FK），
保证迁移可回退、旧版本代码可启动；**数据不承诺恢复**（ADR 0211 D3 / I5）。

幂等：所有操作先 ``inspect`` 再执行，重复 upgrade / downgrade 均安全。
迁移内不 import 已删除的设计模型，表定义直接写在文件内。
"""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d0e1f2a3b4c5"
down_revision: str | Sequence[str] | None = "c9d8e7f6a5b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

logger = logging.getLogger("alembic.runtime.migration")

_WORKSPACE = "workspaces_workspace"
_DESIGN = "design_design"
_VERSION = "design_designversion"
_DRAFT = "design_designdraft"
_REF = "design_designref"
_LIB_MODULE = "design_library_module"
_LIB_VERSION = "design_library_version"
_LIB_REF = "design_libraryref"
_LIB_VENDOR = "design_library_vendor"

#: drop 顺序（被引用方在后）：vendor / ref 先于本体
_DROP_ORDER: tuple[str, ...] = (
    _LIB_VENDOR,
    _LIB_REF,
    _LIB_VERSION,
    _LIB_MODULE,
    _DRAFT,
    _REF,
    _VERSION,
    _DESIGN,
)

#: 仅 design 工作区的兜底模块（ADR 0211 D4）
_FALLBACK_MODULES: list[str] = ["documents"]

_TS = sa.text("(CURRENT_TIMESTAMP)")


def _inspector() -> sa.Inspector:
    return sa.inspect(op.get_bind())


def _table_exists(table: str) -> bool:
    return table in _inspector().get_table_names()


def _index_exists(index: str, table: str) -> bool:
    if not _table_exists(table):
        return False
    return index in {ix["name"] for ix in _inspector().get_indexes(table)}


def _create_index(index: str, table: str, columns: list[str]) -> None:
    if _table_exists(table) and not _index_exists(index, table):
        op.create_index(index, table, columns)


def _clean_workspace_modules() -> None:
    """去掉 ``workspaces.modules`` 里的 design；仅 design 的回退为 documents."""
    if not _table_exists(_WORKSPACE):
        return
    bind = op.get_bind()
    rows = bind.execute(sa.text(f"SELECT id, modules FROM {_WORKSPACE}")).all()  # nosec B608 - 常量表名
    for workspace_id, raw in rows:
        parsed: list[object] = []
        try:
            parsed = json.loads(raw) if isinstance(raw, str) else list(raw or [])
        except (TypeError, ValueError):
            logger.warning("[0211] workspace %s 的 modules 无法解析，按缺省处理", workspace_id)
            parsed = []
        values: list[str] = [str(item) for item in parsed] if isinstance(parsed, list) else []
        if "design" not in values:
            continue
        cleaned = [item for item in values if item != "design"]
        if not cleaned:
            cleaned = list(_FALLBACK_MODULES)
        bind.execute(
            sa.text(f"UPDATE {_WORKSPACE} SET modules = :modules WHERE id = :id"),  # nosec B608 - 常量表名
            {"modules": json.dumps(cleaned, ensure_ascii=False), "id": workspace_id},
        )


def upgrade() -> None:
    """清洗模块集合后按依赖逆序删表（幂等）."""
    _clean_workspace_modules()
    for table in _DROP_ORDER:
        if _table_exists(table):
            # 走裸 SQL 而非 op.drop_table：半成品库（最小夹具 / 恢复中途）里被引用的
            # workspaces_workspace 可能不存在，autoload 反射外键会抛 NoSuchTableError。
            op.execute(sa.text(f'DROP TABLE IF EXISTS "{table}"'))  # nosec B608 - 常量表名


def _can_rebuild() -> bool:
    """前置表齐备才重建：最小夹具 / 恢复中途的库缺 ``workspaces_workspace`` 或
    ``accounts_user``，此时建带外键的设计表会让后续历史迁移的 batch 反射报
    NoSuchTableError；这类库由启动期 create_all 按 ORM 元数据兜底建表。"""
    return _table_exists(_WORKSPACE) and _table_exists("accounts_user")


def downgrade() -> None:
    """重建 8 张空表（结构与原迁移最终态一致；数据不恢复）."""
    if not _can_rebuild():
        return
    _create_design()
    _create_design_version()
    _create_design_draft()
    _create_design_ref()
    _create_library_module()
    _create_library_version()
    _create_library_ref()
    _create_library_vendor()


def _create_design() -> None:
    if _table_exists(_DESIGN):
        return
    op.create_table(
        _DESIGN,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey(f"{_WORKSPACE}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("compiled", sa.JSON(), nullable=False),
        sa.Column("description", sa.String(length=500), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column(
            "created_by_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_by_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("kind", sa.String(length=16), nullable=False, server_default="assembly"),
        sa.Column("file_key", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("folder", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("dependencies", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("dependencies_stale", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("refactored_from_version", sa.Integer(), nullable=True),
        sa.UniqueConstraint("workspace_id", "folder", "title", name="uniq_design_design_folder_title"),
        sa.UniqueConstraint("workspace_id", "file_key", name="uniq_design_design_file_key"),
    )
    _create_index("ix_design_design_workspace_id", _DESIGN, ["workspace_id"])
    _create_index("ix_design_design_is_deleted", _DESIGN, ["is_deleted"])
    _create_index("ix_design_design_created_by_id", _DESIGN, ["created_by_id"])
    _create_index("ix_design_design_updated_by_id", _DESIGN, ["updated_by_id"])
    _create_index("ix_design_design_ws_updated", _DESIGN, ["workspace_id", "updated_at"])


def _create_design_version() -> None:
    if _table_exists(_VERSION):
        return
    op.create_table(
        _VERSION,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "design_id",
            sa.Integer(),
            sa.ForeignKey(f"{_DESIGN}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey(f"{_WORKSPACE}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("compiled", sa.JSON(), nullable=False),
        sa.Column("comment", sa.String(length=200), nullable=False),
        sa.Column(
            "created_by_id",
            sa.Integer(),
            sa.ForeignKey("accounts_user.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("dependencies", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("change_type", sa.String(length=20), nullable=False, server_default="manual"),
        sa.UniqueConstraint("design_id", "version_number", name="uniq_design_version_number"),
    )
    _create_index("ix_design_designversion_design_id", _VERSION, ["design_id"])
    _create_index("ix_design_designversion_workspace_id", _VERSION, ["workspace_id"])
    _create_index("ix_design_designversion_created_by_id", _VERSION, ["created_by_id"])
    _create_index("ix_design_designversion_ws_created", _VERSION, ["workspace_id", "created_at"])


def _create_design_draft() -> None:
    if _table_exists(_DRAFT):
        return
    op.create_table(
        _DRAFT,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("design_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False, server_default=""),
        sa.Column("content_size", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("content_hash", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("base_version_number", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.ForeignKeyConstraint(["design_id"], [f"{_DESIGN}.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["accounts_user.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("design_id", "user_id", name="uniq_design_draft_design_user"),
    )
    _create_index(f"ix_{_DRAFT}_design_id", _DRAFT, ["design_id"])
    _create_index(f"ix_{_DRAFT}_user_id", _DRAFT, ["user_id"])


def _create_design_ref() -> None:
    if _table_exists(_REF):
        return
    op.create_table(
        _REF,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "workspace_id",
            sa.Integer(),
            sa.ForeignKey(f"{_WORKSPACE}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "design_id",
            sa.Integer(),
            sa.ForeignKey(f"{_DESIGN}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "target_design_id",
            sa.Integer(),
            sa.ForeignKey(f"{_DESIGN}.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.UniqueConstraint("design_id", "target_design_id", name="uniq_design_ref_pair"),
    )
    _create_index("ix_design_designref_target", _REF, ["target_design_id"])
    _create_index("ix_design_designref_ws", _REF, ["workspace_id"])


def _create_library_module() -> None:
    if _table_exists(_LIB_MODULE):
        return
    op.create_table(
        _LIB_MODULE,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("module_key", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.String(length=500), nullable=False),
        sa.Column("visibility", sa.String(length=16), nullable=False),
        sa.Column("owner_workspace_id", sa.Integer(), nullable=True),
        sa.Column("source_design_id", sa.Integer(), nullable=True),
        sa.Column("is_archived", sa.Boolean(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("updated_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.ForeignKeyConstraint(["owner_workspace_id"], [f"{_WORKSPACE}.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["source_design_id"], [f"{_DESIGN}.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by_id"], ["accounts_user.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["updated_by_id"], ["accounts_user.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("module_key", name="uniq_design_library_module_key"),
    )
    _create_index("ix_design_library_module_visibility_updated", _LIB_MODULE, ["visibility", "updated_at"])
    _create_index("ix_design_library_module_owner", _LIB_MODULE, ["owner_workspace_id"])
    _create_index("ix_design_library_module_created_by_id", _LIB_MODULE, ["created_by_id"])
    _create_index("ix_design_library_module_updated_by_id", _LIB_MODULE, ["updated_by_id"])


def _create_library_version() -> None:
    if _table_exists(_LIB_VERSION):
        return
    op.create_table(
        _LIB_VERSION,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("module_id", sa.Integer(), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("content_hash", sa.String(length=64), nullable=False),
        sa.Column("bundle_hash", sa.String(length=64), nullable=False),
        sa.Column("comment", sa.String(length=200), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.ForeignKeyConstraint(["module_id"], [f"{_LIB_MODULE}.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_id"], ["accounts_user.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("module_id", "version_number", name="uniq_design_library_version"),
    )
    _create_index("ix_design_library_version_module_id", _LIB_VERSION, ["module_id"])
    _create_index("ix_design_library_version_created_by_id", _LIB_VERSION, ["created_by_id"])


def _create_library_ref() -> None:
    if _table_exists(_LIB_REF):
        return
    op.create_table(
        _LIB_REF,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("design_id", sa.Integer(), nullable=False),
        sa.Column("module_id", sa.Integer(), nullable=False),
        sa.Column("module_version_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.ForeignKeyConstraint(["workspace_id"], [f"{_WORKSPACE}.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["design_id"], [f"{_DESIGN}.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["module_id"], [f"{_LIB_MODULE}.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["module_version_id"], [f"{_LIB_VERSION}.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("design_id", "module_version_id", name="uniq_design_libraryref_pair"),
    )
    _create_index("ix_design_libraryref_module", _LIB_REF, ["module_id"])
    _create_index("ix_design_libraryref_ws", _LIB_REF, ["workspace_id"])


def _create_library_vendor() -> None:
    if _table_exists(_LIB_VENDOR):
        return
    op.create_table(
        _LIB_VENDOR,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("workspace_id", sa.Integer(), nullable=False),
        sa.Column("module_key", sa.String(length=64), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("content_hash", sa.String(length=64), nullable=False),
        sa.Column("bundle_hash", sa.String(length=64), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_TS),
        sa.ForeignKeyConstraint(["workspace_id"], [f"{_WORKSPACE}.id"], ondelete="CASCADE"),
        sa.UniqueConstraint(
            "workspace_id",
            "module_key",
            "version_number",
            "content_hash",
            name="uniq_design_library_vendor_snapshot",
        ),
    )
    _create_index("ix_design_library_vendor_ws", _LIB_VENDOR, ["workspace_id"])


__all__ = ["downgrade", "upgrade"]
