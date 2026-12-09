"""阶段 clean：不可逆回收任务.

约定：**默认 dry-run，``--apply`` 才真删**。``ops all`` 默认只跑到 dry-run，运维确认后
再带 ``--apply``（非交互场景可加 ``--yes`` 跳过确认）。

每一项都标注 ``destructive=True``，``ops list`` / ``ops all`` 汇总里会显式标出。
"""

from __future__ import annotations

from typing import Any

from cndb.cli.ops.registry import TaskContext, register


@register("documents.storage", "clean", "删除文档外存孤儿文件并清理空目录", destructive=True)
def clean_documents_storage(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.documents.services.storage import purge_external_orphans

    report = purge_external_orphans(ctx.db, dry_run=not ctx.write)
    orphans = [{"path": str(item.path), "size": item.size, "reason": item.reason} for item in report.orphan_files]
    payload: dict[str, Any] = {
        "dry_run": report.dry_run,
        "root": str(report.root),
        "referenced_files": report.referenced_files,
        "orphans": orphans,
        "orphan_bytes": report.orphan_bytes,
        "removed_files": report.removed_files,
        "removed_dirs": report.removed_dirs,
    }
    payload["summary"] = f"孤儿 {len(orphans)} 个（{report.orphan_bytes} 字节），" + (
        "dry-run，未删除"
        if report.dry_run
        else f"已删除 {report.removed_files} 个文件 / {report.removed_dirs} 个空目录"
    )
    return payload


@register("tables.trash", "clean", "按保留期物理清理回收站里的行", destructive=True, scope=("workspace", "table"))
def clean_tables_trash(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.tables.services.core.rows_retention import purge_expired_rows

    workspace_id, table_id = ctx.scope()
    payload = purge_expired_rows(
        ctx.db,
        days=ctx.option("days"),
        dry_run=not ctx.write,
        workspace_id=workspace_id,
        table_id=table_id,
    )
    expired = sum(item["expired"] for item in payload["tables"])
    purged = sum(item["purged"] for item in payload["tables"])
    payload["summary"] = f"保留期 {payload['days']} 天，到期 {expired} 行，" + (
        "dry-run，未删除" if payload["dry_run"] else f"已清理 {purged} 行"
    )
    return payload


@register("tables.audit", "clean", "按保留期清理审计日志与统一事件流", destructive=True)
def clean_tables_audit(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.tables.services.core.audit_retention import purge_old_audit

    payload = purge_old_audit(ctx.db, days=ctx.option("days"), dry_run=not ctx.write)
    if payload["days"] <= 0:
        return {**payload, "summary": "保留期已关闭（AUDIT_RETENTION_DAYS <= 0），未做清理"}
    payload["summary"] = (
        f"保留期 {payload['days']} 天，审计 {payload['audit_deleted']} 行 / 事件 {payload['events_deleted']} 行"
        + ("（dry-run）" if payload["dry_run"] else "（已删除）")
    )
    return payload


__all__ = [
    "clean_documents_storage",
    "clean_tables_audit",
    "clean_tables_trash",
]
