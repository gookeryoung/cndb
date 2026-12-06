"""阶段 repair：幂等重建 / 回填任务.

约定：重复执行结果一致，**不删除业务数据**；``ctx.write`` 为 False 时只报告不落库
（``--dry-run`` 一类的演练语义）。
"""

from __future__ import annotations

import logging
from typing import Any

from cndb.cli.ops.registry import TaskContext, register

logger = logging.getLogger(__name__)


@register("documents.fts", "repair", "全量重建文档 FTS 主表 + trigram 影子表", destructive=False)
def repair_documents_fts(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.documents.services.search import ensure_fts_schema, rebuild_fts_index

    if not ctx.write:
        from cndb.plugins.documents.services.search import verify_fts_index

        counts = verify_fts_index(ctx.db).as_dict()["counts"]
        would = counts["missing"] + counts["orphan"] + counts["mismatch"]
        return {
            "dry_run": True,
            "would_rebuild": would,
            "summary": f"dry-run：{would} 篇需要重建（去掉 --dry-run 执行）",
        }
    ensure_fts_schema(ctx.db)
    count = rebuild_fts_index(ctx.db)
    return {"dry_run": False, "rebuilt": count, "summary": f"已重建 {count} 篇文档的 FTS 索引"}


@register(
    "tables.doctor", "repair", "修复数据表脏数据（孤儿关联 / 失效 lookup / 孤儿排序索引）", scope=("workspace", "table")
)
def repair_tables_doctor(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.tables.services.core.table_doctor import diagnose

    workspace_id, table_id = ctx.scope()
    payload = diagnose(
        ctx.db,
        workspace_id=workspace_id,
        table_id=table_id,
        fix=ctx.write,
        days=ctx.option("days"),
    )
    mode = "修复" if payload["fix"] else "体检（dry-run）"
    return {**payload, "dry_run": not payload["fix"], "summary": f"{mode}：问题 {payload['issues']} 处"}


@register("tables.lookup", "repair", "补齐并回填 lookup 冗余列（幂等）", scope=("workspace", "table"))
def repair_tables_lookup(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.tables.models import DataTable
    from cndb.plugins.tables.services.core.ddl import ensure_lookup_columns
    from cndb.plugins.tables.services.core.lookup_sync import backfill_lookup_columns

    db = ctx.db
    engine = db.get_bind().engine
    query = db.query(DataTable).filter(DataTable.trashed == False)  # noqa: E712
    workspace_id, table_id = ctx.scope()
    if workspace_id is not None:
        query = query.filter(DataTable.workspace_id == workspace_id)
    if table_id is not None:
        query = query.filter(DataTable.id == table_id)

    tables = [t for t in query.order_by(DataTable.id).all() if any(f.field_type == "lookup" for f in t.active_fields())]
    if not ctx.write:
        return {
            "dry_run": True,
            "processed_tables": len(tables),
            "tables": [{"table_id": t.id, "table": t.name} for t in tables],
            "summary": f"dry-run：{len(tables)} 张表含 lookup 字段（去掉 --dry-run 回填）",
        }

    results: list[dict[str, Any]] = []
    failures = 0
    for table in tables:
        try:
            changed = ensure_lookup_columns(engine, table)
            rows = backfill_lookup_columns(engine, table, db=db, batch_size=ctx.option("batch_size"))
            results.append({"table_id": table.id, "table": table.name, "rows": rows, "columns_created": bool(changed)})
        except Exception as exc:  # 单表失败不阻塞其余表，最终以非 0 退出
            failures += 1
            db.rollback()
            results.append({"table_id": table.id, "table": table.name, "error": str(exc)})
    return {
        "dry_run": False,
        "tables": results,
        "failures": failures,
        "processed_tables": len(tables),
        "summary": f"处理 {len(tables)} 张表，失败 {failures} 张",
    }


@register("files.hash", "repair", "为缺内容指纹的附件补算 SHA-256（可重入）", scope=("workspace",))
def repair_files_hash(ctx: TaskContext) -> dict[str, Any]:
    from sqlalchemy import select

    from cndb.plugins.files.models import FileOwner
    from cndb.plugins.files.services import CONTENT_HASH_ALGO, resolve_workspace_file, sha256_of_file

    db = ctx.db
    stmt = select(FileOwner)
    workspace_id, _ = ctx.scope()
    if workspace_id is not None:
        stmt = stmt.where(FileOwner.workspace_id == workspace_id)
    if not ctx.option("force"):
        stmt = stmt.where(FileOwner.content_hash.is_(None))
    limit = ctx.option("limit")
    if limit:
        stmt = stmt.limit(int(limit))
    rows = db.execute(stmt).scalars().all()

    if not ctx.write:
        return {
            "dry_run": True,
            "scanned": len(rows),
            "summary": f"dry-run：待补算 {len(rows)} 条（去掉 --dry-run 写入）",
        }

    updated = 0
    missing: list[str] = []
    failed: list[dict[str, str]] = []
    for row in rows:
        try:
            path = resolve_workspace_file(row.workspace_id, row.file_key)
        except Exception as exc:
            failed.append({"file_key": row.file_key, "reason": str(exc)})
            continue
        if not path.is_file():
            missing.append(row.file_key)
            continue
        try:
            row.content_hash = sha256_of_file(path)
            row.content_hash_algo = CONTENT_HASH_ALGO
            updated += 1
        except OSError as exc:  # pragma: no cover - 读失败只记明细
            failed.append({"file_key": row.file_key, "reason": str(exc)})
    db.commit()
    return {
        "dry_run": False,
        "scanned": len(rows),
        "updated": updated,
        "missing": missing,
        "missing_count": len(missing),
        "failed": failed,
        "force": bool(ctx.option("force")),
        "summary": f"扫描 {len(rows)} 条，补算 {updated} 条（缺失 {len(missing)}，失败 {len(failed)}）",
    }


@register(
    "tables.indexes",
    "repair",
    "列出物理表索引（来源 / 列 / 体量 / 孤儿），--write 时清理孤儿索引",
    scope=("workspace", "table"),
    opt_in=True,
    notes="默认只读（dry-run）；孤儿 = 引用了已不存在的列的索引。清理后查询仍正确，只是少一个索引。",
)
def repair_tables_indexes(ctx: TaskContext) -> dict[str, Any]:
    """索引诊断与孤儿清理（ADR 0219 P1）.

    回答运维最常问的三个问题：

    1. 这张表现在有几个索引？分别是什么来源（lookup / match_keys / sort / 其他）？
    2. 哪个是没人用的？（``last_used`` 来自进程内登记，**重启后归零**，
       此时 ``last_used_known=False``，判断要结合慢查询聚合而不是只看这个字段）
    3. 有没有孤儿索引？（引用了已被删除的列 —— 这类索引会让后续 ``INSERT`` 报错）

    体量用 ``dbstat`` 虚表（SQLite ≥3.8.7 内置）；该虚表未编译时退化为
    ``estimated=True`` 且不给字节数，**不猜** —— 猜错的数字比没有数字更误导。
    """
    from sqlalchemy import inspect as sa_inspect
    from sqlalchemy import text as sa_text

    from cndb.plugins.tables.services.core.index_policy import (
        classify_index_name,
        index_usage,
        max_indexes_per_table,
    )

    db = ctx.db
    engine = db.get_bind().engine
    is_sqlite = getattr(getattr(engine, "dialect", None), "name", "") == "sqlite"

    table_names = _target_physical_tables(ctx)
    results: list[dict[str, Any]] = []
    total_orphans = 0
    dropped: list[str] = []

    inspector = sa_inspect(engine)
    dbstat_available = _dbstat_available(engine) if is_sqlite else False

    for table_name in table_names:
        try:
            columns = {str(col["name"]) for col in inspector.get_columns(table_name)}
            indexes = inspector.get_indexes(table_name)
        except Exception as exc:
            results.append({"table": table_name, "error": str(exc)})
            continue

        entries: list[dict[str, Any]] = []
        for idx in indexes:
            name = str(idx.get("name") or "")
            cols = [str(col) for col in (idx.get("column_names") or [])]
            orphans = _orphan_columns(cols, columns)
            last_used = index_usage.last_used(name)
            entry: dict[str, Any] = {
                "name": name,
                "columns": cols,
                "source": classify_index_name(name),
                "orphan": bool(orphans),
                "orphan_columns": orphans,
                "last_used_known": last_used > 0.0,
            }
            if dbstat_available:
                entry["bytes"] = _index_bytes(engine, name)
            else:
                entry["bytes"] = None
                entry["estimated"] = True
            entries.append(entry)
            if orphans:
                total_orphans += 1

        results.append(
            {
                "table": table_name,
                "index_count": len(entries),
                "over_limit": len(entries) > max_indexes_per_table(),
                "indexes": entries,
            }
        )

    if ctx.write and total_orphans:
        for item in results:
            for entry in item.get("indexes", []):
                if not entry.get("orphan"):
                    continue
                try:
                    with engine.begin() as conn:
                        conn.execute(sa_text(f'DROP INDEX IF EXISTS "{entry["name"]}"'))
                    dropped.append(entry["name"])
                except Exception as exc:  # 单索引失败不阻塞其余
                    logger.warning("清理孤儿索引 %s 失败: %s", entry["name"], exc)

    payload: dict[str, Any] = {
        "dry_run": not ctx.write,
        "dbstat_available": dbstat_available,
        "tables": results,
        "scanned_tables": len(results),
        "orphan_indexes": total_orphans,
        "dropped": dropped,
    }
    if not ctx.write:
        payload["summary"] = f"dry-run：扫描 {len(results)} 张表，{total_orphans} 个孤儿索引" + (
            "（加 --write 清理）" if total_orphans else ""
        )
    else:
        payload["summary"] = f"扫描 {len(results)} 张表，清理 {len(dropped)} 个孤儿索引（共发现 {total_orphans} 个）"
    return payload


def _orphan_columns(index_columns: list[str], table_columns: set[str]) -> list[str]:
    """索引里引用了**表中不存在**的列（孤儿索引的判定核心）.

    抽成独立函数是为了可单独测试：真实数据库里几乎造不出孤儿索引
    （SQLite 的 ``DROP COLUMN`` 遇到引用该列的索引会直接报错，不会留下坏索引），
    但历史版本遗留 / 手工 DDL 仍可能产生，因此判定逻辑必须可靠。
    """
    return [col for col in index_columns if col not in table_columns]


def _target_physical_tables(ctx: TaskContext) -> list[str]:
    """本次要扫描的物理表名（受 ``--workspace`` / ``--table`` 收窄）."""
    from cndb.plugins.tables.models import DataTable

    db = ctx.db
    query = db.query(DataTable).filter(DataTable.trashed == False)  # noqa: E712
    workspace_id, table_id = ctx.scope()
    if workspace_id is not None:
        query = query.filter(DataTable.workspace_id == workspace_id)
    if table_id is not None:
        query = query.filter(DataTable.id == table_id)
    return [str(t.db_table_name) for t in query.order_by(DataTable.id).all()]


def _dbstat_available(engine: Any) -> bool:
    """``dbstat`` 虚表是否可用（部分发行版编译时未包含）."""
    try:
        with engine.connect() as conn:
            conn.exec_driver_sql("SELECT count(*) FROM dbstat LIMIT 1").fetchone()
        return True
    except Exception:
        return False


def _index_bytes(engine: Any, index_name: str) -> int | None:
    """单个索引占用的字节数（``dbstat``）；失败返回 ``None`` 而不是猜."""
    try:
        with engine.connect() as conn:
            row = conn.exec_driver_sql(
                "SELECT COALESCE(SUM(pgsize), 0) FROM dbstat WHERE name = ?", (index_name,)
            ).fetchone()
        return int(row[0]) if row else None
    except Exception:
        return None


__all__ = [
    "repair_documents_fts",
    "repair_files_hash",
    "repair_tables_doctor",
    "repair_tables_indexes",
    "repair_tables_lookup",
]


@register(
    "database.optimize",
    "repair",
    "SQLite 查询计划统计刷新 + WAL 截断（幂等，不删业务数据）",
    scope=("root",),
    notes="kubectl/docker exec 里也可直接跑：cndb ops repair --task database.optimize",
)
def repair_database_optimize(ctx: TaskContext) -> dict[str, Any]:
    """让 SQLite 自更新统计并对 WAL 做收尾（2026-12-05 性能批次）.

    为什么是运维任务而不是每次启动都跑：

    - ``PRAGMA optimize`` 在长时间运行的库上收益明显（大表过滤 / 排序会改用更好的计划），
      但它本身要扫部分索引统计，**不适合放在请求路径或每次启动**；
    - ``wal_checkpoint(TRUNCATE)`` 会把 WAL 落回主库并把 -wal 文件截回 0，避免 WAL 随写入
      无限膨胀（本地实测：2.4 MB 主库曾带 683 KB WAL）。写锁竞争时它返回 busy 而不报错，
      因此必须读返回值判断，不能假设成功。

    两者都幂等，可以放进 cron（``deploy/ops.sh`` 里按天跑一次即可）。
    """
    from cndb.core.database import checkpoint_wal, wal_size_bytes

    engine = ctx.db.get_bind().engine
    if getattr(getattr(engine, "dialect", None), "name", "") != "sqlite":
        return {"skipped": True, "reason": "非 SQLite 方言，PRAGMA optimize 不适用"}

    if not ctx.write:
        # dry-run：只报告当前 WAL 体量与是否可优化，不做任何写操作
        sizes = wal_size_bytes(engine)
        return {
            "dry_run": True,
            **sizes,
            "summary": f"dry-run：WAL {sizes['wal_bytes']} 字节，可执行 optimize + checkpoint(TRUNCATE)",
        }

    with engine.connect() as conn:
        # PRAGMA optimize 无返回行；传分析阈值让它自己决定是否 ANALYZE
        conn.exec_driver_sql("PRAGMA optimize=0x10002")
    optimized = True
    before = wal_size_bytes(engine)
    truncated = checkpoint_wal(engine, mode="TRUNCATE")
    after = wal_size_bytes(engine)
    return {
        "dry_run": False,
        "optimized": optimized,
        "wal_truncated": truncated,
        "wal_bytes_before": before["wal_bytes"],
        "wal_bytes_after": after["wal_bytes"],
        "summary": (
            f"查询计划统计已刷新；WAL {before['wal_bytes']} → {after['wal_bytes']} 字节"
            f"（{'已截断' if truncated else '忙，未截断'}）"
        ),
    }
