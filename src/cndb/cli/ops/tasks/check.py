"""阶段 check：只读体检任务.

约定：``check`` 阶段**永不写库**（不建表、不修复、不删除）；返回的报告里
``dry_run`` 恒为 True，便于 ``ops all`` 汇总时统一渲染。
"""

from __future__ import annotations

from typing import Any

from cndb.cli.ops.registry import SkipTask, TaskContext, register


@register("documents.storage", "check", "文档外存孤儿文件体检（不删除）", scope=("root",))
def check_documents_storage(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.documents.services.storage import purge_external_orphans

    report = purge_external_orphans(ctx.db, dry_run=True)
    orphans = [{"path": str(item.path), "size": item.size, "reason": item.reason} for item in report.orphan_files]
    return {
        "dry_run": True,
        "root": str(report.root),
        "referenced_files": report.referenced_files,
        "missing_files": [str(path) for path in report.missing_files],
        "orphans": orphans,
        "orphan_bytes": report.orphan_bytes,
        "summary": (
            f"引用 {report.referenced_files} 个，孤儿 {len(orphans)} 个（{report.orphan_bytes} 字节），"
            f"丢失 {len(report.missing_files)} 个"
        ),
    }


@register("documents.fts", "check", "文档 FTS 主表 + trigram 影子表一致性校验")
def check_documents_fts(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.documents.services.search import verify_fts_index

    # FTS 是虚拟表，`Base.metadata.create_all` 不会建；未初始化时报跳过而不是失败
    # （全新库 / 未启用搜索的库属正常状态，不该让一键体检恒红）。
    if not _fts_ready(ctx.db):
        raise SkipTask("FTS 索引尚未初始化（首次写入文档正文后自动创建），已跳过")

    payload = verify_fts_index(ctx.db).as_dict()
    counts = payload["counts"]
    return {
        "dry_run": True,
        **payload,
        "summary": (
            f"{'一致' if payload['consistent'] else '不一致'}："
            f"missing={counts['missing']} orphan={counts['orphan']} mismatch={counts['mismatch']}"
        ),
    }


@register("tables.doctor", "check", "数据表脏数据体检（孤儿关联 / 失效 lookup / 孤儿排序索引 / 回收站）")
def check_tables_doctor(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.tables.services.core.table_doctor import diagnose

    workspace_id, table_id = ctx.scope()
    payload = diagnose(
        ctx.db,
        workspace_id=workspace_id,
        table_id=table_id,
        fix=False,
        days=ctx.option("days"),
    )
    return {**payload, "summary": f"体检 {payload['tables_scanned']} 张表，问题 {payload['issues']} 处"}


@register("tables.trash", "check", "回收站体积与可清理行数（不删除）")
def check_tables_trash(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.tables.services.core.rows_retention import purge_expired_rows

    workspace_id, table_id = ctx.scope()
    payload = purge_expired_rows(
        ctx.db,
        days=ctx.option("days"),
        dry_run=True,
        workspace_id=workspace_id,
        table_id=table_id,
    )
    expired = sum(item["expired"] for item in payload["tables"])
    return {
        **payload,
        "summary": f"保留期 {payload['days']} 天，到期 {expired} 行，时间未知 {payload['unknown_time']} 行",
    }


@register("llm.runs", "check", "大模型调用记录过期条数（不删除）")
def check_llm_runs(ctx: TaskContext) -> dict[str, Any]:
    import datetime as dt

    from sqlalchemy import func, select

    from cndb.core.config import settings
    from cndb.plugins.llm.models import LlmRun

    # ``days=0`` 是「非法」而不是「取缺省」：必须按 None 判定，不能用 or
    days = int(settings.LLM_RUN_RETENTION_DAYS if ctx.option("days") is None else ctx.option("days"))
    if days < 1:
        raise SystemExit("[error] --days 必须 >= 1")
    cutoff = dt.datetime.now(dt.UTC) - dt.timedelta(days=days)
    stale = select(LlmRun.id).where(LlmRun.created_at < cutoff)
    matched = int(ctx.db.execute(select(func.count()).select_from(stale.subquery())).scalar_one())
    total = int(ctx.db.execute(select(func.count()).select_from(LlmRun)).scalar_one())
    return {
        "days": days,
        "cutoff": cutoff.isoformat(),
        "total": total,
        "matched": matched,
        "summary": f"保留 {days} 天，共 {total} 条，过期 {matched} 条",
    }


def _fts_ready(db: Any) -> bool:
    """FTS 主表是否已存在（虚拟表不在 ORM metadata 里）."""
    from sqlalchemy import inspect

    return bool(inspect(db.get_bind()).has_table("documents_fts"))


__all__ = [
    "check_documents_fts",
    "check_documents_storage",
    "check_llm_runs",
    "check_tables_doctor",
    "check_tables_trash",
]
