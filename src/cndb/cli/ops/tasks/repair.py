"""阶段 repair：幂等重建 / 回填任务.

约定：重复执行结果一致，**不删除业务数据**；``ctx.write`` 为 False 时只报告不落库
（``--dry-run`` 一类的演练语义）。
"""

from __future__ import annotations

from typing import Any

from cndb.cli.ops.registry import TaskContext, register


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


__all__ = [
    "repair_documents_fts",
    "repair_files_hash",
    "repair_tables_doctor",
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
