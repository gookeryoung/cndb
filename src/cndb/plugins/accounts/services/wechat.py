"""微信登录 / 绑定服务（ADR 0216 P0）—— 唯一的微信身份判定入口.

职责边界（ADR 0216 D1 / D2）：

- 只做「微信身份 ↔ 账号」的换算：拼授权 URL、消费 ``state``、换码拿 profile、
  解析出 ``User``、写入 / 删除绑定；
- **不签发令牌**：登录成功后的令牌由路由层调用既有 ``session_service.issue_pair``，
  与密码登录完全同构（I1：不新增会话旁路）；
- **不落库微信侧令牌**：``session_key`` / 微信 ``access_token`` 一律不持久化、不入日志（I5）。

安全口径（C6）：

- ``state`` 落库（``auth_wechat_state``）：一次性、``WECHAT_STATE_TTL_SECONDS`` 有效期、
  与 ``purpose`` / ``user_id`` 绑定；消费用条件更新保证并发下只有一个请求成功；
- ``code`` 只用于一次换码，不入库；换码按 IP 节流（防爆破）；
- 未绑定默认 409（I3 / D3），只有显式开启 ``WECHAT_AUTO_REGISTER`` 才建号；
- 解绑前检查「至少保留一种登录方式」（I4 / D5）。
"""

from __future__ import annotations

import json
import logging
import secrets
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from cndb.core.config import settings
from cndb.core.errors import BadRequestError, UnauthorizedError
from cndb.plugins.accounts.models import User, UserRole, WechatBinding, WechatState

logger = logging.getLogger(__name__)

#: 微信开放平台端点（网站应用扫码）
AUTHORIZE_URL = "https://open.weixin.qq.com/connect/qrconnect"
TOKEN_URL = "https://api.weixin.qq.com/sns/oauth2/access_token"
USERINFO_URL = "https://api.weixin.qq.com/sns/userinfo"

#: 授权用途
PURPOSE_LOGIN = "login"
PURPOSE_BIND = "bind"

#: 绑定来源（写入 ``auth_wechat_binding.source``）
SOURCE_BIND = "bind"
SOURCE_AUTO_REGISTER = "auto_register"

#: 错误码（与前端文案一一对应）
ERROR_NOT_CONFIGURED = "wechat_not_configured"
ERROR_STATE_INVALID = "wechat_state_invalid"
ERROR_EXCHANGE_FAILED = "wechat_exchange_failed"
ERROR_NOT_BOUND = "wechat_not_bound"
ERROR_ALREADY_BOUND = "wechat_already_bound"
ERROR_LAST_CREDENTIAL = "last_credential"
ERROR_RATE_LIMITED = "wechat_rate_limited"

#: 请求微信接口的超时（秒）：回调在用户等待路径上，必须有界
HTTP_TIMEOUT_SECONDS = 8


class WechatError(BadRequestError):
    """微信流程的统一异常（带 ``wechat_*`` 错误码）."""

    def __init__(self, code: str, detail: str | None = None, *, status_code: int | None = None) -> None:
        super().__init__(detail or code, code=code, status_code=status_code or 400)
        self.wechat_code = code


@dataclass(frozen=True)
class WechatProfile:
    """换码得到的微信身份（只保留业务需要的字段）."""

    openid: str
    unionid: str | None
    nickname: str | None
    avatar_url: str | None


# ── 配置 ─────────────────────────────────────────────────────────


def is_configured() -> bool:
    """三项配置齐全才算启用（C7：任一缺失即功能关闭）."""
    return bool(settings.WECHAT_APP_ID and settings.WECHAT_APP_SECRET and settings.WECHAT_REDIRECT_URI)


def mode_payload() -> dict[str, Any]:
    """前端探测用：不含任何密钥，只说明功能是否开启与是否自动建号."""
    return {
        "enabled": is_configured(),
        "auto_register": bool(settings.WECHAT_AUTO_REGISTER),
        # redirect_uri 用于前端提前发现配置错误（不是敏感信息）
        "redirect_uri": settings.WECHAT_REDIRECT_URI if is_configured() else "",
    }


def require_configured() -> None:
    """未配置时拒绝：501 而不是 500，便于运维区分「没配」与「配错了」."""
    if not is_configured():
        raise WechatError(
            ERROR_NOT_CONFIGURED, "未配置微信登录（WECHAT_APP_ID / SECRET / REDIRECT_URI）", status_code=501
        )


# ── state ────────────────────────────────────────────────────────


def issue_state(db: Session, purpose: str, user_id: int | None = None) -> str:
    """生成并落库一次性 ``state``；``bind`` 用途必须带 ``user_id``（C3 / C6）."""
    if purpose not in (PURPOSE_LOGIN, PURPOSE_BIND):
        raise WechatError(ERROR_STATE_INVALID, f"未知的授权用途：{purpose}")
    if purpose == PURPOSE_BIND and user_id is None:
        raise UnauthorizedError("绑定微信需要先登录")

    state = secrets.token_urlsafe(24)
    expires = datetime.now(UTC) + timedelta(seconds=max(60, settings.WECHAT_STATE_TTL_SECONDS))
    db.add(WechatState(state=state, purpose=purpose, user_id=user_id, expires_at=expires))
    # 顺手清理过期记录：表很小，但无限增长会拖慢唯一索引
    db.query(WechatState).filter(WechatState.expires_at < datetime.now(UTC)).delete(synchronize_session=False)
    db.commit()
    return state


def build_authorize_url(db: Session, purpose: str, user_id: int | None = None) -> dict[str, Any]:
    """返回 ``{authorize_url, state}``：前端据此渲染二维码 / 跳转."""
    require_configured()
    state = issue_state(db, purpose, user_id)
    query = urllib.parse.urlencode(
        {
            "appid": settings.WECHAT_APP_ID,
            "redirect_uri": settings.WECHAT_REDIRECT_URI,
            "response_type": "code",
            "scope": "snsapi_login",
            "state": state,
        }
    )
    return {"authorize_url": f"{AUTHORIZE_URL}?{query}#wechat_redirect", "state": state}


def consume_state(db: Session, state: str, purpose: str) -> WechatState:
    """原子消费 ``state``：一次性 / 未过期 / 用途一致（并发下只有一个请求成功）."""
    if not state:
        raise WechatError(ERROR_STATE_INVALID, "缺少状态参数")
    now = datetime.now(UTC)
    # CursorResult 才带 rowcount：用 cast 让类型检查器按 DML 结果处理
    result = cast(
        "CursorResult[Any]",
        db.execute(
            update(WechatState)
            .where(
                WechatState.state == state,
                WechatState.purpose == purpose,
                WechatState.used_at.is_(None),
                WechatState.expires_at > now,
            )
            .values(used_at=now)
        ),
    )
    updated = result.rowcount
    db.commit()
    if not updated:
        raise WechatError(ERROR_STATE_INVALID, "授权状态无效或已过期，请重新扫码")

    row = db.execute(select(WechatState).where(WechatState.state == state)).scalar_one_or_none()
    if row is None:  # pragma: no cover - 并发删除兜底
        raise WechatError(ERROR_STATE_INVALID, "授权状态无效或已过期，请重新扫码")
    return row


# ── 换码 ─────────────────────────────────────────────────────────


def _http_get_json(url: str) -> dict[str, Any]:
    """带超时的 GET + JSON 解析（不记录 URL：其中含 code / secret）."""
    try:
        with urllib.request.urlopen(url, timeout=HTTP_TIMEOUT_SECONDS) as resp:  # nosec B310 - 固定微信官方域名
            raw = resp.read().decode("utf-8")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        logger.warning("微信接口请求失败：%s", type(exc).__name__)
        raise WechatError(ERROR_EXCHANGE_FAILED, "连接微信服务失败，请稍后重试", status_code=502) from exc
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        logger.warning("微信接口返回非 JSON")
        raise WechatError(ERROR_EXCHANGE_FAILED, "微信服务返回异常，请稍后重试", status_code=502) from exc
    if not isinstance(payload, dict):
        raise WechatError(ERROR_EXCHANGE_FAILED, "微信服务返回异常，请稍后重试", status_code=502)
    return payload


def exchange_code(code: str) -> WechatProfile:
    """用 ``code`` 换 ``openid`` 并取用户资料；失败统一 400/502（不透出微信原始 errcode）."""
    if not code:
        raise WechatError(ERROR_EXCHANGE_FAILED, "缺少授权码")

    token_query = urllib.parse.urlencode(
        {
            "appid": settings.WECHAT_APP_ID,
            "secret": settings.WECHAT_APP_SECRET,
            "code": code,
            "grant_type": "authorization_code",
        }
    )
    token = _http_get_json(f"{TOKEN_URL}?{token_query}")
    openid = token.get("openid")
    if not openid or token.get("errcode"):
        # errcode / errmsg 可能含配置错误线索，但**不写日志**（可能含 openid）
        logger.warning("微信换码失败：errcode=%s", token.get("errcode"))
        raise WechatError(ERROR_EXCHANGE_FAILED, "微信授权失败，请重新扫码")

    profile: dict[str, Any] = {}
    access_token = token.get("access_token")
    if isinstance(access_token, str) and access_token:
        info_query = urllib.parse.urlencode({"access_token": access_token, "openid": openid})
        try:
            info = _http_get_json(f"{USERINFO_URL}?{info_query}")
        except WechatError:
            # 资料拿不到不阻断登录：昵称 / 头像只是展示字段
            info: dict[str, Any] = {}
        if not info.get("errcode"):
            profile = info

    return WechatProfile(
        openid=str(openid),
        unionid=(str(profile["unionid"]) if profile.get("unionid") else token.get("unionid")),
        nickname=(str(profile["nickname"]) if profile.get("nickname") else None),
        avatar_url=(str(profile["headimgurl"]) if profile.get("headimgurl") else None),
    )


# ── 解析 / 绑定 ──────────────────────────────────────────────────


def _random_username(db: Session) -> str:
    """``wx_<12 位 hex>``，冲突重试；与 ``_ensure_unique`` 同一唯一性口径（D9）."""
    for _ in range(3):
        candidate = f"wx_{secrets.token_hex(6)}"
        if db.query(User).filter(User.username == candidate).first() is None:
            return candidate
    # 三次都撞（概率 ~0）：退化为更长后缀，宁可长也不重
    return f"wx_{secrets.token_hex(12)}"


def _create_auto_user(db: Session, profile: WechatProfile) -> User:
    """自动建号（仅 ``WECHAT_AUTO_REGISTER=true``，C2 / I3 / D9）.

    角色恒为 ``user``（禁止三员 / 超管）；密码写一个**不可用**的随机哈希：
    用户从未见过明文，因此不能用密码登录，只能通过微信登录或之后在设置里设密码。
    """
    user = User(
        username=_random_username(db),
        email=None,
        nickname=profile.nickname or "微信用户",
        role=UserRole.USER.value,
    )
    user.set_password(secrets.token_urlsafe(32))
    # 用户不知道这串随机明文 → 不算「可用的登录方式」（I4）
    user.password_set = False
    db.add(user)
    db.flush()
    return user


def _touch_profile(binding: WechatBinding, profile: WechatProfile) -> None:
    """刷新昵称 / 头像（微信侧资料变更），``created_at`` 不变（边界 7）."""
    if profile.nickname:
        binding.nickname = profile.nickname
    if profile.avatar_url:
        binding.avatar_url = profile.avatar_url
    if profile.unionid:
        binding.unionid = profile.unionid


def resolve_login(db: Session, profile: WechatProfile) -> User:
    """微信身份 → 账号；未绑定且未开自动建号 → 409（I3 / D3）."""
    binding = db.execute(select(WechatBinding).where(WechatBinding.openid == profile.openid)).scalar_one_or_none()
    if binding is not None:
        user = db.get(User, binding.user_id)
        if user is None or not user.is_active:
            # 账号被删除 / 停用：绑定行已级联删除；停用按「不可登录」处理，与密码登录同口径
            raise WechatError(ERROR_NOT_BOUND, "该微信绑定的账号已停用，请联系管理员", status_code=409)
        _touch_profile(binding, profile)
        binding.last_login_at = datetime.now(UTC)
        db.commit()
        return user

    if not settings.WECHAT_AUTO_REGISTER:
        raise WechatError(
            ERROR_NOT_BOUND,
            "该微信未绑定任何账号，请先用账号密码登录后在「个人设置 → 账号安全」里绑定微信",
            status_code=409,
        )

    user = _create_auto_user(db, profile)
    db.add(
        WechatBinding(
            user_id=user.id,
            openid=profile.openid,
            unionid=profile.unionid,
            nickname=profile.nickname,
            avatar_url=profile.avatar_url,
            source=SOURCE_AUTO_REGISTER,
            last_login_at=datetime.now(UTC),
        )
    )
    try:
        db.commit()
    except IntegrityError as exc:  # 并发首登：另一个请求已建号并绑定
        db.rollback()
        existing = db.execute(select(WechatBinding).where(WechatBinding.openid == profile.openid)).scalar_one_or_none()
        if existing is None:
            raise WechatError(ERROR_EXCHANGE_FAILED, "创建账号失败，请重试") from exc
        return db.get(User, existing.user_id)  # type: ignore[return-value]
    db.refresh(user)
    return user


def bind(db: Session, user: User, profile: WechatProfile) -> WechatBinding:
    """把微信绑到当前用户；幂等；已被他人占用 → 409（C3 / D4 / I2）."""
    existing = db.execute(select(WechatBinding).where(WechatBinding.openid == profile.openid)).scalar_one_or_none()
    if existing is not None:
        if existing.user_id == user.id:
            _touch_profile(existing, profile)
            db.commit()
            return existing
        raise WechatError(ERROR_ALREADY_BOUND, "该微信已绑定其他账号", status_code=409)

    mine = db.execute(select(WechatBinding).where(WechatBinding.user_id == user.id)).scalar_one_or_none()
    if mine is not None:
        # I2：一个账号只绑一个微信
        raise WechatError(ERROR_ALREADY_BOUND, "当前账号已绑定其他微信，请先解绑", status_code=409)

    binding = WechatBinding(
        user_id=user.id,
        openid=profile.openid,
        unionid=profile.unionid,
        nickname=profile.nickname,
        avatar_url=profile.avatar_url,
        source=SOURCE_BIND,
    )
    db.add(binding)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise WechatError(ERROR_ALREADY_BOUND, "该微信已绑定其他账号", status_code=409) from exc
    db.refresh(binding)
    return binding


def has_usable_password(user: User) -> bool:
    """用户是否还有「可用的密码登录方式」（I4）.

    判据是显式列 ``password_set``，不是猜哈希强度：微信自动建号写入的随机明文
    用户从未见过，等价于「没有密码」；只有用户自己设过密码才算数。
    """
    return bool(getattr(user, "password_set", True))


def unbind(db: Session, user: User) -> None:
    """解绑当前用户的微信；无密码来源时拒绝（I4 / D5）."""
    binding = db.execute(select(WechatBinding).where(WechatBinding.user_id == user.id)).scalar_one_or_none()
    if binding is None:
        raise WechatError(ERROR_NOT_BOUND, "当前账号未绑定微信", status_code=404)
    if not has_usable_password(user):
        raise WechatError(
            ERROR_LAST_CREDENTIAL,
            "该账号由微信自动创建且尚未设置密码，解绑后将无法登录；请先在「用户资料」设置密码",
        )
    db.delete(binding)
    db.commit()


def binding_payload(db: Session, user: User) -> dict[str, Any]:
    """当前用户的绑定状态（未绑定返回 ``{bound: false}``）."""
    binding = db.execute(select(WechatBinding).where(WechatBinding.user_id == user.id)).scalar_one_or_none()
    if binding is None:
        return {"bound": False, "enabled": is_configured()}
    return {
        "bound": True,
        "enabled": is_configured(),
        "nickname": binding.nickname or "",
        "avatar_url": binding.avatar_url or "",
        "source": binding.source,
        "bound_at": binding.created_at.isoformat() if binding.created_at else None,
        "last_login_at": binding.last_login_at.isoformat() if binding.last_login_at else None,
    }


__all__ = [
    "ERROR_ALREADY_BOUND",
    "ERROR_EXCHANGE_FAILED",
    "ERROR_LAST_CREDENTIAL",
    "ERROR_NOT_BOUND",
    "ERROR_NOT_CONFIGURED",
    "ERROR_RATE_LIMITED",
    "ERROR_STATE_INVALID",
    "PURPOSE_BIND",
    "PURPOSE_LOGIN",
    "SOURCE_AUTO_REGISTER",
    "SOURCE_BIND",
    "WechatError",
    "WechatProfile",
    "bind",
    "binding_payload",
    "build_authorize_url",
    "consume_state",
    "exchange_code",
    "is_configured",
    "mode_payload",
    "require_configured",
    "resolve_login",
    "unbind",
]
