"""动态 DDL 引擎 —— SQLAlchemy Core 驱动的物理表管理.

核心职责：
1. 根据 DataTable metadata + DataField 列表构建 SQLAlchemy Table 对象（sa.Table）
2. 在目标数据库执行 CREATE TABLE / ALTER TABLE / DROP TABLE
3. 处理 SQLite / PostgreSQL 的 DDL 差异（SQLite 不原生支持 DROP COLUMN）

不使用 Alembic 管理动态物理表（Alembic 只管元数据表）；
动态物理表完全由本模块在运行时直接执行 DDL.
"""

from __future__ import annotations

import hashlib
import logging
from typing import TYPE_CHECKING, Any
from weakref import WeakKeyDictionary

from sqlalchemy import (
    Column,
    Integer,
    MetaData,
    Table,
    UniqueConstraint,
    create_engine,
    inspect,
    text,
)
from sqlalchemy.exc import InvalidRequestError

from cndb.plugins.tables.field_types import default_registry
from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core.lookup_columns import lookup_column_names

if TYPE_CHECKING:
    from collections.abc import Iterable

logger = logging.getLogger(__name__)


def _lookup_column_type() -> Any:
    """lookup 冗余列类型：SQLite 用 BLOB（无亲和性，保类型排序），PostgreSQL 用 TEXT."""
    from sqlalchemy import LargeBinary, Text

    from cndb.core.config import settings

    if str(settings.DATABASE_URL).startswith("postgresql"):
        return Text()
    return LargeBinary()


# ── sa.Table 反射缓存 ─────────────────────────────────


# 缓存结构：engine（弱引用）→ {物理表名: sa.Table}。
# 键用 engine 弱引用：测试中每个临时 engine 各持独立缓存，engine 回收后缓存自动释放。
_sa_table_cache: WeakKeyDictionary[Any, dict[str, Table]] = WeakKeyDictionary()

# 已确认具备 ``_rev`` 列的表（(id(engine), 物理表名)）：避免每次读写都 inspect（ADR 0140）
_versioned_tables: set[tuple[int, str]] = set()


def get_reflected_table(engine: Any, db_table_name: str, *, missing_message: str | None = None) -> Table:
    """反射获取物理表 sa.Table，带 engine 级缓存.

    同一 engine 下同名表复用同一 Table 对象，避免每次行 CRUD / list_rows
    都向数据库发出反射查询。物理 DDL 变更后须调用 invalidate_reflected_table。

    Args:
        engine: SQLAlchemy Engine.
        db_table_name: 物理表名.
        missing_message: 表不存在时 RuntimeError 的文案；缺省为通用文案.

    Raises:
        RuntimeError: 物理表不存在（指向 DDL 未执行的编程错误）.
    """
    per_engine = _sa_table_cache.get(engine)
    if per_engine is None:
        per_engine = {}
        _sa_table_cache[engine] = per_engine
    cached = per_engine.get(db_table_name)
    if cached is not None:
        return cached

    metadata = MetaData()
    try:
        metadata.reflect(bind=engine, only=[db_table_name])
    except InvalidRequestError as exc:
        # 反射不到目标表（only 模式）统一转为 RuntimeError，保持既有错误语义
        raise RuntimeError(missing_message or f"物理表 {db_table_name} 不存在") from exc
    if db_table_name not in metadata.tables:
        raise RuntimeError(missing_message or f"物理表 {db_table_name} 不存在")
    sa_table = metadata.tables[db_table_name]
    per_engine[db_table_name] = sa_table
    return sa_table


def invalidate_reflected_table(db_table_name: str | None = None) -> None:
    """物理 DDL 变更后失效反射缓存.

    Args:
        db_table_name: 待失效的物理表名；None 时清空所有引擎的全部缓存.
    """
    for per_engine in list(_sa_table_cache.values()):
        if db_table_name is None:
            per_engine.clear()
        else:
            per_engine.pop(db_table_name, None)


# ── sa.Table 构建 ─────────────────────────────────────


def build_sa_table(
    metadata: MetaData,
    table: DataTable,
    fields: Iterable[DataField] | None = None,
    *,
    include_trashed: bool = False,
    extra_columns: Iterable[Column[Any]] | None = None,
) -> Table:
    """从 DataTable metadata + DataField 列表构建 SQLAlchemy Table 对象（不在 DB 中执行 DDL）.

    生成的物理表包含：
    - id 主键（自增 Integer）
    - 每个 DataField 对应的 Column（由 field_types 解释）
    - created_at / updated_at（可选，若业务侧不需要可传 extra_columns 覆盖）
    - 软删除标记: _trashed (Boolean) + _trashed_at (DateTime nullable)

    Args:
        metadata: SQLAlchemy MetaData（用于注册 Table）.
        table: DataTable 元数据对象.
        fields: 字段列表；None 时用 table.active_fields().
        include_trashed: 是否包含已进回收站的字段.
        extra_columns: 额外补充的 Column（如 created_at/updated_at）.
    """
    cols: list[Column[Any]] = [Column("id", Integer, primary_key=True, autoincrement=True)]

    if fields is None:
        fields = table.fields

    for f in fields:
        if not include_trashed and f.trashed:
            continue
        ft = default_registry.get(f.field_type)
        if ft is None:
            logger.warning("未知字段类型 %s，跳过字段 %s", f.field_type, f.name)
            continue
        if not ft.has_physical_column:
            continue
        col = ft.make_column(f.db_column_name, nullable=not f.required)
        cols.append(col)

    # lookup 冗余列（ADR 0131）：拼接值 + 最小值 + 最大值，用于过滤/排序/分页下推 SQL
    for f in fields:
        if f.trashed or f.field_type != "lookup":
            continue
        joined, first, max_col = lookup_column_names(f)
        cols.append(Column(joined, _lookup_column_type()))
        cols.append(Column(first, _lookup_column_type()))
        cols.append(Column(max_col, _lookup_column_type()))

    # 软删除字段
    from sqlalchemy import Boolean
    from sqlalchemy import DateTime as SA_DateTime

    cols.append(Column("_trashed", Boolean, nullable=False, server_default="0"))
    cols.append(Column("_trashed_at", SA_DateTime(timezone=True), nullable=True))
    # 行版本（ADR 0140）：直编并发的乐观锁载体，用户不可见（只通过 `_etag` 暴露）
    cols.append(Column("_rev", Integer, nullable=False, server_default="0"))

    if extra_columns:
        cols.extend(extra_columns)

    return Table(table.db_table_name, metadata, *cols, extend_existing=True)


# ── 物理表存在性检查 ─────────────────────────────────


def table_exists(engine: Any, db_table_name: str) -> bool:
    """检查数据库中是否存在指定物理表."""
    insp = inspect(engine)
    return db_table_name in insp.get_table_names()


def column_exists(engine: Any, db_table_name: str, column_name: str) -> bool:
    """检查物理表是否存在指定列；表不存在时返回 False.

    用于识别历史 DDL 失败残留（有字段 metadata、无物理列）的场景，让删除等
    幂等操作可以继续执行而不是卡在「no such column」。
    """
    if not table_exists(engine, db_table_name):
        return False
    return column_name in {col["name"] for col in inspect(engine).get_columns(db_table_name)}


def table_has_rows(engine: Any, db_table_name: str) -> bool:
    """检查物理表是否存在任意行（含软删除行，物理 NOT NULL 对全表生效）；表不存在返回 False."""
    if not table_exists(engine, db_table_name):
        return False
    with engine.connect() as conn:
        return conn.execute(text(f'SELECT 1 FROM "{db_table_name}" LIMIT 1')).first() is not None  # nosec B608


# ── CREATE TABLE ─────────────────────────────────────


def create_table(engine: Any, table: DataTable) -> None:
    """在数据库中创建物理表（幂等：已存在则跳过），link 字段同步创建关联表."""
    if table_exists(engine, table.db_table_name):
        logger.debug("物理表已存在，跳过 CREATE TABLE: %s", table.db_table_name)
    else:
        metadata = MetaData()
        sa_table = build_sa_table(metadata, table)
        metadata.create_all(engine)
        invalidate_reflected_table(table.db_table_name)
        logger.info("物理表已创建: %s（%d 个字段）", table.db_table_name, len(sa_table.columns) - 1)

    for field in table.active_fields():
        if field.field_type == "link":
            create_link_table(engine, field)
    # 兼容存量表：create_table 也会在升级/导入路径被调用，补齐缺失的 lookup 冗余列与索引
    ensure_lookup_columns(engine, table)


def ensure_lookup_columns(
    engine: Any,
    table: DataTable,
    fields: Iterable[DataField] | None = None,
    *,
    conn: Any = None,
) -> bool:
    """幂等补齐 lookup 冗余列与排序索引（ADR 0131）.

    - 只处理未回收的 lookup 字段；
    - 传 ``conn`` 时复用调用方事务（迁移/批量同步），否则自开事务；
    - 返回是否发生了 DDL 变更。
    """
    targets = [
        f
        for f in (fields if fields is not None else table.active_fields())
        if f.field_type == "lookup" and not f.trashed
    ]
    if not targets:
        return False

    active = conn if conn is not None else engine
    dialect = getattr(active, "dialect", None) or engine.dialect
    col_type = _lookup_column_type().compile(dialect)
    existing = {c["name"] for c in inspect(active).get_columns(table.db_table_name)}
    changed = False
    statements: list[str] = []
    for f in targets:
        joined, first, max_col = lookup_column_names(f)
        for name in (joined, first, max_col):
            if name in existing:
                continue
            statements.append(f'ALTER TABLE "{table.db_table_name}" ADD COLUMN "{name}" {col_type}')
            existing.add(name)
            changed = True
        idx_name = f"ix_{table.db_table_name}_{first}"
        statements.append(f'CREATE INDEX IF NOT EXISTS "{idx_name}" ON "{table.db_table_name}" ("{first}")')

    if not statements:
        return False

    def _run(active_conn: Any) -> None:
        for sql in statements:
            active_conn.execute(text(sql))

    if conn is not None:
        _run(conn)
    else:
        with engine.begin() as active_conn:
            _run(active_conn)
    invalidate_reflected_table(table.db_table_name)
    logger.info("物理表 %s 补齐 lookup 冗余列（%d 个 lookup 字段）", table.db_table_name, len(targets))
    return changed


# ── ALTER TABLE: ADD COLUMN ─────────────────────────


def ensure_row_version_column(engine: Any, table: DataTable) -> bool:
    """幂等补齐行版本列 ``_rev``（ADR 0140 P0）：旧库按需懒补，新表由 ddl_create 建出.

    - 同一 engine 下同一表只 inspect 一次（模块级缓存），命中后直接返回；
    - 返回是否发生了 DDL 变更。
    """
    key = (id(engine), table.db_table_name)
    if key in _versioned_tables:
        return False
    existing = {c["name"] for c in inspect(engine).get_columns(table.db_table_name)}
    changed = False
    if "_rev" not in existing:
        sql = f'ALTER TABLE "{table.db_table_name}" ADD COLUMN "_rev" INTEGER NOT NULL DEFAULT 0'
        with engine.begin() as active_conn:
            active_conn.execute(text(sql))
        invalidate_reflected_table(table.db_table_name)
        changed = True
        logger.info("物理表 %s 补齐行版本列 _rev（ADR 0140）", table.db_table_name)
    _versioned_tables.add(key)
    return changed


def add_column(engine: Any, table: DataTable, field: DataField) -> None:
    """为物理表新增一列；link 字段改为创建关联物理表.

    策略：
    - PostgreSQL 等：直接 ALTER TABLE ADD COLUMN
    - SQLite：SQLite 3.35+ (2021-03-12) 支持 ALTER TABLE ADD COLUMN
      但不支持 AFTER 子句，新列自动追加到表尾
    """
    ft = default_registry.get(field.field_type)
    if ft is None:
        raise ValueError(f"未知字段类型: {field.field_type}")

    if not ft.has_physical_column:
        # link 需关联表；lookup 需冗余列；formula 等其余虚拟字段不产生物理结构
        if field.field_type == "link":
            create_link_table(engine, field)
        elif field.field_type == "lookup":
            ensure_lookup_columns(engine, table, fields=[field])
        return

    col = ft.make_column(field.db_column_name, nullable=not field.required)

    # 构建列定义字符串
    col_def = f'"{col.name}" {col.type.compile(engine.dialect)}'
    if not col.nullable:
        col_def += " NOT NULL"
    if col.default is not None:
        col_def += f" DEFAULT {col.default}"

    sql = f'ALTER TABLE "{table.db_table_name}" ADD COLUMN {col_def}'
    with engine.begin() as conn:
        conn.execute(text(sql))
    invalidate_reflected_table(table.db_table_name)
    logger.info("物理表 %s 新增列: %s (%s)", table.db_table_name, field.db_column_name, field.name)


# ── ALTER TABLE: DROP COLUMN ────────────────────────


def drop_column(engine: Any, table: DataTable, field: DataField) -> None:
    """从物理表删除一列；link 字段改为删除关联物理表.

    SQLite 兼容策略：
    - SQLite 3.35+ 支持 ALTER TABLE DROP COLUMN，直接用
    - 更老版本：需要重建表（读取现有 schema → 建新表 → 迁移数据 → 删旧表 → 重命名）
      此函数暂只支持 3.35+，低版本场景由上游捕获异常后升级驱动处理
    """
    ft = default_registry.get(field.field_type)
    if ft is not None and not ft.has_physical_column:
        if field.field_type == "link":
            drop_link_table(engine, field)
        elif field.field_type == "lookup":
            joined, first, max_col = lookup_column_names(field)
            existing = {c["name"] for c in inspect(engine).get_columns(table.db_table_name)}
            with engine.begin() as conn:
                conn.execute(text(f'DROP INDEX IF EXISTS "ix_{table.db_table_name}_{first}"'))
                for name in (joined, first, max_col):
                    if name in existing:
                        conn.execute(text(f'ALTER TABLE "{table.db_table_name}" DROP COLUMN "{name}"'))
            invalidate_reflected_table(table.db_table_name)
        return

    # ADR 0219 D8：**必须先删引用该列的索引**，否则 SQLite 直接报错
    # （实测：`error in index ix_t_match after drop column`），用户删字段得到 500。
    # 历史实现只清了 lookup 的索引，match_keys / 排序索引都漏了。
    _drop_indexes_covering_column(engine, table.db_table_name, field.db_column_name)
    sql = f'ALTER TABLE "{table.db_table_name}" DROP COLUMN "{field.db_column_name}"'
    with engine.begin() as conn:
        conn.execute(text(sql))
    invalidate_reflected_table(table.db_table_name)
    logger.info("物理表 %s 删除列: %s", table.db_table_name, field.db_column_name)


def _drop_indexes_covering_column(engine: Any, table_name: str, column_name: str) -> list[str]:
    """删除所有引用 ``column_name`` 的索引（ADR 0219 D8）；返回被删的索引名.

    SQLite 的 ``ALTER TABLE ... DROP COLUMN`` 在遇到「索引引用了该列」时会**直接报错**
    而不是自动清理，因此删列前必须显式 ``DROP INDEX``。这里统一处理，避免每类索引
    （lookup / match_keys / sort）各自维护一份遗漏清单。

    只看 SQLite 的 ``PRAGMA index_list`` + ``index_info``，不依赖 SQLAlchemy 反射缓存
    （反射缓存可能在本次请求内已过期，导致漏删）。
    """
    dropped: list[str] = []
    try:
        with engine.begin() as conn:
            rows = conn.exec_driver_sql(f'PRAGMA index_list("{table_name}")').fetchall()
            for row in rows:
                index_name = str(row[1])
                columns = [
                    str(info[2]) for info in conn.exec_driver_sql(f'PRAGMA index_info("{index_name}")').fetchall()
                ]
                if column_name not in columns:
                    continue
                conn.exec_driver_sql(f'DROP INDEX IF EXISTS "{index_name}"')
                dropped.append(index_name)
    except Exception:
        # 删列是主操作；索引清理失败时把错误留给 ALTER TABLE 暴露（信息更完整）
        logger.debug("清理列 %s 上的索引失败（继续删列）", column_name, exc_info=True)
        return dropped
    if dropped:
        logger.info("删列 %s 前清理索引: %s", column_name, ", ".join(dropped))
    return dropped


# ── 关联物理表（link 字段的多对多存储） ───────────────


def create_link_table(engine: Any, field: DataField) -> None:
    """创建关联字段的关联物理表：(row_id, target_row_id) 多对多，唯一约束防重复关联."""
    name = field.link_table_name
    if table_exists(engine, name):
        logger.debug("关联物理表已存在，跳过创建: %s", name)
        return
    metadata = MetaData()
    Table(
        name,
        metadata,
        Column("id", Integer, primary_key=True, autoincrement=True),
        Column("row_id", Integer, nullable=False, index=True),
        Column("target_row_id", Integer, nullable=False, index=True),
        UniqueConstraint("row_id", "target_row_id", name=f"uniq_{name}"),
    )
    metadata.create_all(engine)
    invalidate_reflected_table(name)
    logger.info("关联物理表已创建: %s（字段 %s）", name, field.name)


def drop_link_table(engine: Any, field: DataField) -> None:
    """删除关联字段的关联物理表."""
    drop_table(engine, field.link_table_name)


# ── DROP TABLE ───────────────────────────────────────


def drop_table(engine: Any, db_table_name: str) -> None:
    """删除物理表（幂等：不存在则跳过）."""
    if not table_exists(engine, db_table_name):
        logger.debug("物理表不存在，跳过 DROP TABLE: %s", db_table_name)
        return
    with engine.begin() as conn:
        conn.execute(text(f'DROP TABLE IF EXISTS "{db_table_name}"'))
    invalidate_reflected_table(db_table_name)
    logger.info("物理表已删除: %s", db_table_name)


# ── is_unique 物理唯一索引 ────────────────────────────


def _unique_index_name(table_name: str, column_name: str) -> str:
    """唯一索引命名：idx_uniq_{table}_{col}（截断到 SQLite 64 字符限制内）."""
    raw = f"idx_u_{table_name}_{column_name}"
    if len(raw) > 60:
        raw = raw[:57] + ".."
    return raw


def add_unique_constraint(engine: Any, table: DataTable, field: DataField) -> None:
    """为字段创建物理唯一索引（SQLite / PostgreSQL 通用）.

    已存在则跳过（幂等）；数据冲突时抛异常由上层处理.
    """
    ft = default_registry.get(field.field_type)
    if ft is None or not ft.has_physical_column:
        # link 等无物理列字段不支持唯一约束
        logger.debug("字段 %s 无物理列，跳过唯一约束", field.name)
        return

    idx_name = _unique_index_name(table.db_table_name, field.db_column_name)
    insp = inspect(engine)
    existing_idx_names = {idx["name"] for idx in insp.get_indexes(table.db_table_name)}
    if idx_name in existing_idx_names:
        logger.debug("唯一索引 %s 已存在，跳过", idx_name)
        return

    sql = f'CREATE UNIQUE INDEX "{idx_name}" ON "{table.db_table_name}" ("{field.db_column_name}")'
    with engine.begin() as conn:
        conn.execute(text(sql))
    logger.info("唯一索引已创建: %s (%s.%s)", idx_name, table.db_table_name, field.db_column_name)


def drop_unique_constraint(engine: Any, table: DataTable, field: DataField) -> None:
    """移除字段的物理唯一索引（幂等：不存在则跳过）."""
    ft = default_registry.get(field.field_type)
    if ft is None or not ft.has_physical_column:
        return

    idx_name = _unique_index_name(table.db_table_name, field.db_column_name)
    insp = inspect(engine)
    existing_idx_names = {idx["name"] for idx in insp.get_indexes(table.db_table_name)}
    if idx_name not in existing_idx_names:
        logger.debug("唯一索引 %s 不存在，跳过删除", idx_name)
        return

    sql = f'DROP INDEX IF EXISTS "{idx_name}"'
    with engine.begin() as conn:
        conn.execute(text(sql))
    logger.info("唯一索引已删除: %s", idx_name)


# ── 数据巡检（字段变更保存前预检） ─────────────────────


def find_null_rows(engine: Any, table: DataTable, field: DataField, limit: int = 20) -> list[int]:
    """返回该物理列值为 NULL 的行 id 列表（含软删行，物理 NOT NULL 对全表生效）.

    用于把字段设为必填前的数据预检；物理表不存在或字段无物理列时返回空列表.
    """
    ft = default_registry.get(field.field_type)
    if ft is None or not ft.has_physical_column:
        return []
    if not table_exists(engine, table.db_table_name):
        return []

    sql = text(
        f'SELECT id FROM "{table.db_table_name}" WHERE "{field.db_column_name}" IS NULL ORDER BY id LIMIT :limit'  # nosec B608 - 标识符来自内部元数据
    )
    with engine.connect() as conn:
        rows = conn.execute(sql, {"limit": limit}).all()
    return [int(r[0]) for r in rows]


def find_duplicate_values(
    engine: Any, table: DataTable, field: DataField, limit: int = 10
) -> list[tuple[Any, list[int]]]:
    """返回 (重复值, 行 id 列表) 列表；NULL 不参与判重（唯一索引允许多个 NULL）.

    用于启用唯一约束前的数据预检；物理表不存在或字段无物理列时返回空列表.
    """
    ft = default_registry.get(field.field_type)
    if ft is None or not ft.has_physical_column:
        return []
    if not table_exists(engine, table.db_table_name):
        return []

    sql = text(
        f'SELECT "{field.db_column_name}", GROUP_CONCAT(id) FROM "{table.db_table_name}" '  # nosec B608 - 标识符来自内部元数据
        f'WHERE "{field.db_column_name}" IS NOT NULL '
        f'GROUP BY "{field.db_column_name}" HAVING COUNT(*) > 1 ORDER BY MIN(id) LIMIT :limit'
    )
    with engine.connect() as conn:
        rows = conn.execute(sql, {"limit": limit}).all()

    result: list[tuple[Any, list[int]]] = []
    for value, ids_raw in rows:
        ids = [int(x) for x in str(ids_raw).split(",") if x]
        result.append((value, ids))
    return result


# ── 列变更检测与物理重建 ──────────────────────────────


def _not_null_placeholder(col_type: Any) -> str:
    """按 SQLAlchemy 列类型推导 ADD COLUMN NOT NULL 时的 DDL 合规默认值字面量.

    数值/布尔用 0，其余（字符串/日期等）用空串；仅作 SQLite DDL 合规占位。
    """
    try:
        py_type = col_type.python_type
    except (NotImplementedError, TypeError):
        return "''"
    if py_type in (int, float, bool):
        return "0"
    return "''"


def _column_needs_rebuild(old_field: DataField, new_field: DataField) -> bool:
    """判断字段变更是否需要物理列重建.

    以下变更需要重建：
    - field_type 改变（SQLAlchemy 类型或长度可能变了）
    - required 从 False 改为 True（SQLite 不支持 ALTER COLUMN）

    任一侧字段无物理列（link/lookup 等关联族字段）时不重建，仅 metadata 层生效.
    """
    ft_old = default_registry.get(old_field.field_type)
    ft_new = default_registry.get(new_field.field_type)
    if ft_old is None or ft_new is None or not ft_old.has_physical_column or not ft_new.has_physical_column:
        return False
    return old_field.field_type != new_field.field_type or (
        old_field.required != new_field.required and new_field.required
    )


def rebuild_column(engine: Any, table: DataTable, old_field: DataField, new_field: DataField) -> None:
    """SQLite 兼容的列重建：rename → create → copy → drop → rename.

    步骤：
    1. 把旧列改名为 _{col}_bak
    2. 用新定义 ADD COLUMN 新列（原列名）
    3. 把旧列数据复制到新列（做必要的类型转换）
    4. DROP COLUMN 旧列（备份列）

    PostgreSQL 等支持 ALTER COLUMN 的引擎暂不走此路径（add_column 直接 ADD 即可）。
    """
    ft_old = default_registry.get(old_field.field_type)
    ft_new = default_registry.get(new_field.field_type)
    if ft_old is None or not ft_old.has_physical_column:
        raise ValueError(f"旧字段 {old_field.name} 无物理列，无法重建")
    if ft_new is None or not ft_new.has_physical_column:
        raise ValueError(f"新字段 {new_field.name} 无物理列，无法重建")

    old_col = old_field.db_column_name
    new_col = new_field.db_column_name
    bak_col = f"{old_col}_bak"

    col = ft_new.make_column(new_col, nullable=not new_field.required)
    col_def = f'"{col.name}" {col.type.compile(engine.dialect)}'
    if not col.nullable:
        col_def += " NOT NULL"
        # SQLite 约束：ADD COLUMN 的 NOT NULL 列必须带非 NULL 默认值，否则直接报错。
        # 应用层 required 校验保证实际写入总是提供值，此默认值仅为 DDL 合规占位，
        # 仅在未来 INSERT 缺省该列时兜底生效（copy 步骤会覆盖所有存量行）。
        col_def += f" DEFAULT {_not_null_placeholder(col.type)}"

    with engine.begin() as conn:
        # 1. rename old → bak
        conn.execute(text(f'ALTER TABLE "{table.db_table_name}" RENAME COLUMN "{old_col}" TO "{bak_col}"'))
        # 2. add new
        conn.execute(text(f'ALTER TABLE "{table.db_table_name}" ADD COLUMN {col_def}'))
        # 3. copy data（做宽松类型转换：CASE WHEN）
        conn.execute(
            text(
                f'UPDATE "{table.db_table_name}" SET "{new_col}" = CAST("{bak_col}" AS {col.type.compile(engine.dialect)}) '  # nosec B608 - 标识符来自内部元数据
                f'WHERE "{bak_col}" IS NOT NULL'
            )
        )
        # 4. drop bak column
        try:
            conn.execute(text(f'ALTER TABLE "{table.db_table_name}" DROP COLUMN "{bak_col}"'))
        except Exception as exc:  # pragma: no cover - 低版本 SQLite 兜底
            logger.warning("删除备份列 %s 失败（低版本 SQLite？）: %s", bak_col, exc)

    invalidate_reflected_table(table.db_table_name)
    logger.info(
        "物理列已重建: %s.%s (%s → %s)",
        table.db_table_name,
        new_col,
        old_field.field_type,
        new_field.field_type,
    )


# ── 视图排序索引（ADR 0046 D4） ──────────────────────

#: 每张物理表最多保留的视图排序索引数量（超出按槽位 1→3 循环淘汰）
SORT_INDEX_LIMIT = 3

#: 进程内已建结果缓存：{(物理表名, ((列, 方向), ...))}
_sort_indexed: set[tuple[str, tuple[tuple[str, str], ...]]] = set()

_SORT_INDEX_PREFIX = "ix_{table}_sort_"


def _sort_index_base(table_name: str) -> str:
    return _SORT_INDEX_PREFIX.format(table=table_name)


def _sort_signature(columns: list[tuple[str, str]]) -> str:
    """列 + 方向签名（拼进索引名）：不同列 / 不同方向必须得到不同签名.

    哈希而非明文，避免长列名把索引名撑爆；SQLite 索引元数据不保留方向，靠名字区分。
    """
    raw = "|".join(f"{col}:{direction}" for col, direction in columns)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8]


def ensure_sort_index(
    db: Any,
    table: DataTable,
    sorts: Iterable[Any] | None,
) -> str | None:
    """按视图 ``sortings`` 的「字段 + 方向」建复合索引（幂等，ADR 0046 D4）.

    列序 = sortings 声明顺序，方向逐列声明 ASC / DESC，尾部补 ``id ASC`` 做分页 tie-break。
    命名 ``ix_{物理表}_sort_{槽位}_{方向签名}``：方向签名让「同列不同方向」不会误复用；
    槽位 1..3 循环复用，满 3 个后淘汰槽位 1 再建。

    - lookup / 无物理列的排序项（URL 级联列等）无法建索引 → 直接跳过；
    - 进程内按 ``(物理表名, ((列, 方向), ...))`` 缓存已建结果（同 ensure_match_keys_index），
      重启后由 ``IF NOT EXISTS`` 保证幂等。

    Returns:
        新建或已存在的索引名；不适用时返回 ``None``。
    """
    items = [s for s in (sorts or []) if isinstance(s, dict)]
    if not items:
        return None

    fields = {f.name: f for f in table.active_fields()}
    columns: list[tuple[str, str]] = []
    for item in items:
        name = item.get("field_name") or item.get("field")
        field = fields.get(str(name)) if name else None
        if field is None:
            return None
        ft = default_registry.get(field.field_type)
        if ft is None or not ft.has_physical_column:
            return None
        # 自动编号文本的排序键是数字表达式（需求 0260），裸列索引用不上，不建。
        from cndb.plugins.tables.services.core.sort_keys import is_auto_increment_text

        if is_auto_increment_text(field):
            return None
        direction = "desc" if str(item.get("direction", "asc")).lower() == "desc" else "asc"
        columns.append((str(field.db_column_name), direction))
    if not columns:
        return None

    key = (str(table.db_table_name), tuple(columns))
    if key in _sort_indexed:
        return None

    table_name = str(table.db_table_name)
    base = _sort_index_base(table_name)
    sig = _sort_signature(columns)
    engine = db.get_bind()

    insp = inspect(engine)
    expected_cols = [col for col, _d in columns] + ["id"]
    existing: dict[int, str] = {}
    for idx in insp.get_indexes(table_name):
        idx_name = str(idx.get("name") or "")
        if not idx_name.startswith(base):
            continue
        # 列序列完全一致 → 该排序已有索引（方向不在元数据里，靠名字签名已区分）
        if list(idx.get("column_names") or []) == expected_cols and idx_name.endswith(f"_{sig}"):
            _sort_indexed.add(key)
            return idx_name
        slot = idx_name[len(base) :].split("_", 1)[0]
        if slot.isdigit():
            existing[int(slot)] = idx_name

    slot = next((n for n in range(1, SORT_INDEX_LIMIT + 1) if n not in existing), None)
    if slot is None:
        # 槽位已满：按「最近未使用」淘汰（ADR 0219 D3）。
        # 历史实现是固定淘汰槽位 1（= 创建最早的那个），会让冷门视图的索引
        # 挤掉热点视图的索引 —— 热点查询反而退化成全表扫。
        from cndb.plugins.tables.services.core.index_policy import index_usage

        victim_slot = min(
            existing,
            key=lambda n: (index_usage.last_used(existing[n]), n),
        )
        slot = victim_slot
        with engine.begin() as conn:
            conn.execute(text(f'DROP INDEX IF EXISTS "{existing[slot]}"'))
        logger.info("排序索引槽位已满，淘汰最久未用的槽位 %s（%s）", slot, existing[slot])

    index_name = f"{base}{slot}_{sig}"
    column_sql = ", ".join(f'"{col}" {"DESC" if d == "desc" else "ASC"}' for col, d in columns)
    statement = text(f'CREATE INDEX IF NOT EXISTS "{index_name}" ON "{table_name}" ({column_sql}, "id" ASC)')
    with engine.begin() as conn:
        conn.execute(statement)
    _sort_indexed.add(key)
    from cndb.plugins.tables.services.core.index_policy import index_usage

    index_usage.touch(index_name)
    logger.info("视图排序索引已创建: %s (%s)", index_name, column_sql)
    return index_name


# ── 快速入口（从 engine 字符串创建 engine） ────────────


def get_engine(database_url: str) -> Any:
    """创建 SQLAlchemy Engine（统一入口，集中 connect_args 处理）."""
    if database_url.startswith("sqlite"):
        return create_engine(database_url, connect_args={"check_same_thread": False})
    return create_engine(database_url)


__all__ = [
    "_column_needs_rebuild",
    "add_column",
    "add_unique_constraint",
    "build_sa_table",
    "column_exists",
    "create_link_table",
    "create_table",
    "drop_column",
    "drop_link_table",
    "drop_table",
    "drop_unique_constraint",
    "ensure_row_version_column",
    "ensure_sort_index",
    "find_duplicate_values",
    "find_null_rows",
    "get_engine",
    "get_reflected_table",
    "invalidate_reflected_table",
    "rebuild_column",
    "table_exists",
    "table_has_rows",
]
