"""微信登录 / 绑定路由（ADR 0216 P1）.

七个端点（ADR 0216 §3）：

- ``GET  /auth/wechat/mode``                  功能探测（是否启用 / 是否自动建号）
- ``GET  /auth/wechat/authorize-url``         登录用途授权 URL（无需登录态）
- ``POST /auth/wechat/bind/authorize-url``    绑定用途授权 URL（**需登录态**）
- ``GET  /auth/wechat/callback``              登录回调 → 既有 TokenResponse
- ``GET  /auth/wechat/bind/callback``         绑定回调（需登录态，且 state.user_id 必须是当前用户）
- ``GET  /auth/wechat/binding``               当前用户绑定状态
- ``DELETE /auth/wechat/binding``             解绑（保留至少一种登录方式）

设计要点：

- 令牌签发复用 ``session_service.issue_pair``（I1：与密码登录同构，不走旁路）；
- 单机模式（``LOCAL_MODE``）一律 403，与注册 / 登录同口径；
- 换码按 IP 节流（防 code 爆破），与密码登录失败限流相互独立。
"""

from __future__ import annotations

from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from cndb.api.deps import get_current_user
from cndb.core.config import settings
from cndb.core.database import get_db
from cndb.core.errors import TooManyRequestsError, UnauthorizedError
from cndb.core.events import (
    ACTION_AUTH_WECHAT_BIND,
    ACTION_AUTH_WECHAT_LOGIN,
    ACTION_AUTH_WECHAT_UNBIND,
    TARGET_USER,
    record_event,
)
from cndb.core.ratelimit import SlidingWindowLimiter
from cndb.plugins.accounts.models import User
from cndb.plugins.accounts.schemas.auth import TokenResponse
from cndb.plugins.accounts.services import sessions as session_service
from cndb.plugins.accounts.services import wechat as wechat_service

router = APIRouter(prefix="/auth/wechat", tags=["auth"])

# 换码节流（进程内滑窗）：同一 IP 每分钟最多换码 N 次
_exchange_limiter = SlidingWindowLimiter(settings.WECHAT_EXCHANGE_MAX_PER_MINUTE, 60)


def _reset_exchange_limiter() -> None:
    """重置换码节流计数（测试隔离用）."""
    _exchange_limiter.reset_all()


def _require_network_mode(action: str) -> None:
    """单机模式禁用微信登录 / 绑定（与注册 / 登录同口径）."""
    if settings.LOCAL_MODE:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"单机模式已禁用{action}")


def _require_user(request: Request, db: Session) -> User:
    """绑定相关端点需要登录态；未登录 401（而不是 403，便于前端跳登录页）."""
    current = get_current_user(request, db)
    if current is None:
        raise UnauthorizedError("请先登录后再绑定微信")
    return cast(User, current)


def _throttle_exchange(ip: str | None) -> None:
    """换码节流：超限返回 429 + Retry-After（不泄露具体阈值语义）."""
    key = ip or "unknown"
    _exchange_limiter.configure(settings.WECHAT_EXCHANGE_MAX_PER_MINUTE, 60)
    retry_after = _exchange_limiter.retry_after(key)
    if retry_after:
        raise TooManyRequestsError(
            f"操作过于频繁，请在 {retry_after} 秒后重试",
            retry_after=retry_after,
        )
    _exchange_limiter.record(key)


@router.get("/mode")
def wechat_mode() -> dict[str, Any]:
    """功能探测：前端据此决定是否渲染微信入口（未配置时整块不渲染，C7）."""
    return wechat_service.mode_payload()


@router.get("/authorize-url")
def wechat_authorize_url(
    db: Annotated[Session, Depends(get_db)],
    purpose: str = wechat_service.PURPOSE_LOGIN,
) -> dict[str, Any]:
    """登录用途授权 URL；``purpose=bind`` 请改用带登录态的 POST 端点."""
    _require_network_mode("微信登录")
    wechat_service.require_configured()
    if purpose != wechat_service.PURPOSE_LOGIN:
        raise HTTPException(status_code=400, detail="绑定用途请调用 POST /auth/wechat/bind/authorize-url")
    return wechat_service.build_authorize_url(db, wechat_service.PURPOSE_LOGIN)


@router.post("/bind/authorize-url")
def wechat_bind_authorize_url(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """绑定用途授权 URL（需登录态；``state`` 绑定当前用户，C3）."""
    _require_network_mode("微信绑定")
    user = _require_user(request, db)
    wechat_service.require_configured()
    return wechat_service.build_authorize_url(db, wechat_service.PURPOSE_BIND, user.id)


@router.get("/callback")
def wechat_callback(
    request: Request,
    code: str,
    state: str,
    db: Annotated[Session, Depends(get_db)],
) -> TokenResponse:
    """登录回调：state → 换码 → 解析账号 → 签发令牌（与密码登录同构，I1）.

    未绑定时返回 409 ``wechat_not_bound``，前端据此回跳登录页并显示绑定引导（C4）。
    """
    _require_network_mode("微信登录")
    wechat_service.require_configured()
    ip = request.client.host if request.client else None
    _throttle_exchange(ip)

    wechat_service.consume_state(db, state, wechat_service.PURPOSE_LOGIN)
    profile = wechat_service.exchange_code(code)
    user = wechat_service.resolve_login(db, profile)

    record_event(
        db,
        ACTION_AUTH_WECHAT_LOGIN,
        summary=f"微信登录：{user.username}",
        target_type=TARGET_USER,
        target_id=user.id,
        actor_id=user.id,
        actor_name=user.username,
        detail={"ip": ip, "user_agent": request.headers.get("user-agent"), "openid_bound": True},
    )
    pair = session_service.issue_pair(db, user, user_agent=request.headers.get("user-agent"))
    return TokenResponse(**pair.as_dict())


@router.get("/bind/callback")
def wechat_bind_callback(
    request: Request,
    code: str,
    state: str,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """绑定回调：``state.user_id`` 必须等于当前用户（防止把别人的微信绑到自己名下，边界 4）."""
    _require_network_mode("微信绑定")
    user = _require_user(request, db)
    wechat_service.require_configured()
    ip = request.client.host if request.client else None
    _throttle_exchange(ip)

    row = wechat_service.consume_state(db, state, wechat_service.PURPOSE_BIND)
    if row.user_id != user.id:
        raise UnauthorizedError("该授权状态不属于当前账号，请重新发起绑定")

    profile = wechat_service.exchange_code(code)
    wechat_service.bind(db, user, profile)
    record_event(
        db,
        ACTION_AUTH_WECHAT_BIND,
        summary=f"绑定微信：{user.username}",
        target_type=TARGET_USER,
        target_id=user.id,
        actor_id=user.id,
        actor_name=user.username,
        detail={"ip": ip},
    )
    return wechat_service.binding_payload(db, user)


@router.get("/binding")
def wechat_binding(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """当前用户的绑定状态（未绑定返回 ``{bound: false}``，供设置页渲染入口，C4）."""
    user = _require_user(request, db)
    return wechat_service.binding_payload(db, user)


@router.delete("/binding")
def wechat_unbind(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """解绑当前用户的微信（I4 / D5：无密码的自建号拒绝解绑）."""
    _require_network_mode("微信解绑")
    user = _require_user(request, db)
    wechat_service.unbind(db, user)
    record_event(
        db,
        ACTION_AUTH_WECHAT_UNBIND,
        summary=f"解绑微信：{user.username}",
        target_type=TARGET_USER,
        target_id=user.id,
        actor_id=user.id,
        actor_name=user.username,
        detail={"ip": request.client.host if request.client else None},
    )
    return wechat_service.binding_payload(db, user)
