"""大模型能力运维任务（``cndb ops`` 下的 llm 域）.

- ``check:llm.connection``  用个人 / 指定用户连接发一次最小请求（排障用，联网但不写库）
- ``check:llm.calls``       最近调用记录（按用户 / 动作 / 状态过滤）
- ``check:llm.runs``        过期调用记录条数（见 ``check.py``）
- ``clean:llm.runs``        清理过期调用记录（见 ``clean.py``）
"""

from __future__ import annotations

from typing import Any

from cndb.cli.ops.registry import TaskContext, register


def _resolve_user(db: Any, username: str | None) -> Any:
    from sqlalchemy import select

    from cndb.plugins.accounts.models import User

    if username:
        user = db.execute(select(User).where(User.username == username)).scalar_one_or_none()
        if user is None:
            raise SystemExit(f"[error] 用户不存在: {username}")
        return user
    users = list(db.execute(select(User).order_by(User.id)).scalars())
    if not users:
        raise SystemExit("[error] 数据库里没有用户")
    if len(users) > 1:
        raise SystemExit("[error] 存在多个用户，请用 --user 指定（如 --user admin）")
    return users[0]


@register(
    "llm.connection",
    "check",
    "用个人连接发一次最小请求，验证地址 / 模型 / Key（联网）",
    opt_in=True,
)
def check_llm_connection(ctx: TaskContext) -> dict[str, Any]:
    from cndb.plugins.llm.services import client
    from cndb.plugins.llm.services.connection import load_connection

    user = _resolve_user(ctx.db, ctx.option("user"))
    connection = load_connection(ctx.db, user.id)
    result = client.test_connection(connection)
    return {
        "dry_run": True,
        "user": user.username,
        "base_url": connection.base_url,
        "model": result.model or connection.model,
        "ok": result.ok,
        "latency_ms": result.latency_ms,
        "message": result.message,
        "summary": f"用户 {user.username} → {connection.base_url} / {connection.model} "
        f"{'成功' if result.ok else '失败'}（{result.latency_ms} ms）{result.message}",
    }


@register("llm.calls", "check", "查看最近的大模型调用记录（按用户 / 动作 / 状态过滤）", opt_in=True)
def check_llm_calls(ctx: TaskContext) -> dict[str, Any]:
    from sqlalchemy import func, select

    from cndb.plugins.llm.models import LlmRun

    db = ctx.db
    stmt = select(LlmRun)
    username = ctx.option("user")
    user = None
    if username:
        user = _resolve_user(db, username)
        stmt = stmt.where(LlmRun.user_id == user.id)
    if ctx.option("action"):
        stmt = stmt.where(LlmRun.action == ctx.option("action"))
    if ctx.option("status"):
        stmt = stmt.where(LlmRun.status == ctx.option("status"))
    limit = max(1, min(int(ctx.option("limit") or 20), 200))
    rows = list(db.execute(stmt.order_by(LlmRun.id.desc()).limit(limit)).scalars())
    total = int(db.execute(select(func.count()).select_from(LlmRun)).scalar_one())
    return {
        "dry_run": True,
        "user": getattr(user, "username", None),
        "total": total,
        "items": [
            {
                "id": run.id,
                "user_id": run.user_id,
                "action": run.action,
                "model": run.model,
                "status": run.status,
                "latency_ms": run.latency_ms,
                "total_tokens": run.total_tokens,
                "error": run.error,
                "created_at": run.created_at,
            }
            for run in rows
        ],
        "summary": f"共 {total} 条（显示 {len(rows)} 条）",
    }


__all__ = ["check_llm_calls", "check_llm_connection"]
