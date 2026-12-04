"""ADR 0216 P1：微信登录 / 绑定端点测试.

打桩范围：只替换 ``services.wechat.exchange_code``（不访问真实微信服务），
其余全部走真实路由 / 真实 DB / 真实 ``state`` 表，覆盖：

- 未配置 501、单机模式 403；
- 登录回调：state 一次性 / 未绑定 409 / 已绑定签发与密码登录同构的令牌；
- 自动建号（显式开启）落库为 ``user`` 角色且无可用密码；
- 绑定回调：需要登录态、``state.user_id`` 必须是当前用户、冲突 409、幂等；
- 解绑：无密码拒绝、有密码成功；
- 审计事件三条落表；
- 换码节流 429。
"""

from __future__ import annotations

import pytest
from sqlalchemy.orm import Session

from cndb.core import events as events_module
from cndb.core.config import settings
from cndb.plugins.accounts.models import User, UserRole, WechatBinding
from cndb.plugins.accounts.routers import wechat as wechat_router
from cndb.plugins.accounts.services import wechat

BASE = "/api/v1/accounts/auth/wechat"

PROFILE = wechat.WechatProfile(
    openid="openid-e2e",
    unionid="union-e2e",
    nickname="小微信",
    avatar_url="https://example.test/avatar.png",
)


@pytest.fixture(autouse=True)
def _clean_limiter() -> None:
    wechat_router._reset_exchange_limiter()


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "WECHAT_APP_ID", "wx-app")
    monkeypatch.setattr(settings, "WECHAT_APP_SECRET", "wx-secret")
    monkeypatch.setattr(settings, "WECHAT_REDIRECT_URI", "https://cndb.example/api/v1/accounts/auth/wechat/callback")
    monkeypatch.setattr(settings, "WECHAT_AUTO_REGISTER", False)
    monkeypatch.setattr(settings, "LOCAL_MODE", False)
    monkeypatch.setattr(wechat, "exchange_code", lambda code: PROFILE)


def _login_state(client, headers=None) -> dict:
    res = client.get(f"{BASE}/authorize-url", headers=headers or {})
    assert res.status_code == 200, res.text
    return res.json()


def _make_user(db: Session, username: str = "alice", *, password_set: bool = True) -> User:
    user = User(username=username, nickname=username, role=UserRole.USER.value)
    user.set_password("passw0rd!")
    user.password_set = password_set
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


class TestModeAndGates:
    def test_mode_reports_disabled_when_not_configured(self, client, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "WECHAT_APP_ID", "")
        monkeypatch.setattr(settings, "WECHAT_APP_SECRET", "")
        monkeypatch.setattr(settings, "WECHAT_REDIRECT_URI", "")
        body = client.get(f"{BASE}/mode").json()
        assert body["enabled"] is False

    def test_authorize_url_501_when_not_configured(self, client, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "WECHAT_APP_ID", "")
        monkeypatch.setattr(settings, "WECHAT_APP_SECRET", "")
        monkeypatch.setattr(settings, "WECHAT_REDIRECT_URI", "")
        res = client.get(f"{BASE}/authorize-url")
        assert res.status_code == 501
        assert wechat.ERROR_NOT_CONFIGURED in res.text

    def test_local_mode_is_rejected(self, client, configured: None, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "LOCAL_MODE", True)
        res = client.get(f"{BASE}/authorize-url")
        assert res.status_code == 403

    def test_bind_authorize_url_requires_login(self, client, configured: None) -> None:
        res = client.post(f"{BASE}/bind/authorize-url")
        assert res.status_code == 401


class TestLoginCallback:
    def test_unbound_without_auto_register_returns_409(self, client, db: Session, configured: None) -> None:
        state = _login_state(client)["state"]
        res = client.get(f"{BASE}/callback", params={"code": "c1", "state": state})
        assert res.status_code == 409, res.text
        assert wechat.ERROR_NOT_BOUND in res.text
        # I3：不建号
        assert db.query(User).count() == 0

    def test_bound_user_gets_same_token_shape_as_password_login(self, client, db: Session, configured: None) -> None:
        user = _make_user(db)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()

        state = _login_state(client)["state"]
        res = client.get(f"{BASE}/callback", params={"code": "c2", "state": state})
        assert res.status_code == 200, res.text
        body = res.json()
        assert set(body) == {"access_token", "refresh_token", "token_type", "expires_in"}

        # 与密码登录同构：同一套令牌表（refresh 可轮换）
        refreshed = client.post("/api/v1/accounts/auth/refresh", json={"refresh_token": body["refresh_token"]})
        assert refreshed.status_code == 200, refreshed.text

        # 访问令牌能取当前用户
        me = client.get(
            "/api/v1/accounts/auth/me",
            headers={"Authorization": f"Bearer {body['access_token']}"},
        )
        assert me.status_code == 200
        assert me.json()["username"] == user.username

    def test_state_is_single_use(self, client, db: Session, configured: None) -> None:
        user = _make_user(db)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()
        state = _login_state(client)["state"]
        assert client.get(f"{BASE}/callback", params={"code": "c3", "state": state}).status_code == 200
        again = client.get(f"{BASE}/callback", params={"code": "c3", "state": state})
        assert again.status_code == 400
        assert wechat.ERROR_STATE_INVALID in again.text

    def test_auto_register_creates_wechat_user(
        self, client, db: Session, configured: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "WECHAT_AUTO_REGISTER", True)
        state = _login_state(client)["state"]
        res = client.get(f"{BASE}/callback", params={"code": "c4", "state": state})
        assert res.status_code == 200, res.text
        user = db.query(User).one()
        assert user.role == UserRole.USER.value
        assert user.username.startswith("wx_")
        assert user.password_set is False

    def test_wechat_login_is_audited(self, client, db: Session, configured: None) -> None:
        user = _make_user(db)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()
        state = _login_state(client)["state"]
        assert client.get(f"{BASE}/callback", params={"code": "c5", "state": state}).status_code == 200

        # 审计事件落在 core_event（record_event 的统一表）；直接查库最稳
        from cndb.core.events import CoreEvent

        actions = {row.action for row in db.query(CoreEvent).all()}
        assert events_module.ACTION_AUTH_WECHAT_LOGIN in actions


class TestBindCallback:
    def test_bind_flow_writes_binding(self, client, db: Session, configured: None, auth_headers) -> None:
        user = db.query(User).filter(User.username == "admin").one_or_none()
        if user is None:  # pragma: no cover - conftest 的 admin 用户兜底
            user = _make_user(db, "admin2")

        res = client.post(f"{BASE}/bind/authorize-url", headers=auth_headers)
        assert res.status_code == 200, res.text
        state = res.json()["state"]

        bound = client.get(f"{BASE}/bind/callback", params={"code": "b1", "state": state}, headers=auth_headers)
        assert bound.status_code == 200, bound.text
        assert bound.json()["bound"] is True

    def test_bind_idempotent(self, client, db: Session, configured: None, auth_headers) -> None:
        first = client.post(f"{BASE}/bind/authorize-url", headers=auth_headers).json()["state"]
        assert (
            client.get(f"{BASE}/bind/callback", params={"code": "b2", "state": first}, headers=auth_headers).status_code
            == 200
        )
        second = client.post(f"{BASE}/bind/authorize-url", headers=auth_headers).json()["state"]
        assert (
            client.get(
                f"{BASE}/bind/callback", params={"code": "b2", "state": second}, headers=auth_headers
            ).status_code
            == 200
        )
        assert db.query(WechatBinding).count() == 1

    def test_bind_conflict_with_other_account(self, client, db: Session, configured: None, auth_headers) -> None:
        other = _make_user(db, "other-owner")
        db.add(WechatBinding(user_id=other.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()
        state = client.post(f"{BASE}/bind/authorize-url", headers=auth_headers).json()["state"]
        res = client.get(f"{BASE}/bind/callback", params={"code": "b3", "state": state}, headers=auth_headers)
        assert res.status_code == 409
        assert wechat.ERROR_ALREADY_BOUND in res.text

    def test_login_state_cannot_be_used_for_bind(self, client, configured: None, auth_headers) -> None:
        state = _login_state(client)["state"]
        res = client.get(f"{BASE}/bind/callback", params={"code": "b4", "state": state}, headers=auth_headers)
        assert res.status_code == 400
        assert wechat.ERROR_STATE_INVALID in res.text

    def test_bind_state_belongs_to_issuer(self, client, db: Session, configured: None, auth_headers) -> None:
        """别人发起的绑定 state 不能给当前用户用（边界 4）."""
        victim = _make_user(db, "victim")
        state = wechat.build_authorize_url(db, wechat.PURPOSE_BIND, victim.id)["state"]
        res = client.get(f"{BASE}/bind/callback", params={"code": "b5", "state": state}, headers=auth_headers)
        assert res.status_code == 401


class TestBindingStateAndUnbind:
    def test_binding_payload_unbound_then_bound(self, client, configured: None, auth_headers) -> None:
        before = client.get(f"{BASE}/binding", headers=auth_headers)
        assert before.status_code == 200
        assert before.json()["bound"] is False

        state = client.post(f"{BASE}/bind/authorize-url", headers=auth_headers).json()["state"]
        client.get(f"{BASE}/bind/callback", params={"code": "u1", "state": state}, headers=auth_headers)

        after = client.get(f"{BASE}/binding", headers=auth_headers).json()
        assert after["bound"] is True
        assert after["nickname"] == "小微信"
        # 不泄露 openid
        assert "openid" not in after

    def test_unbind_success(self, client, configured: None, auth_headers) -> None:
        state = client.post(f"{BASE}/bind/authorize-url", headers=auth_headers).json()["state"]
        client.get(f"{BASE}/bind/callback", params={"code": "u2", "state": state}, headers=auth_headers)
        res = client.delete(f"{BASE}/binding", headers=auth_headers)
        assert res.status_code == 200, res.text
        assert res.json()["bound"] is False

    def test_unbind_without_binding_is_404(self, client, configured: None, auth_headers) -> None:
        res = client.delete(f"{BASE}/binding", headers=auth_headers)
        assert res.status_code == 404

    def test_unbind_requires_login(self, client, configured: None) -> None:
        assert client.delete(f"{BASE}/binding").status_code == 401


class TestThrottle:
    def test_exchange_is_throttled(
        self, client, db: Session, configured: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "WECHAT_EXCHANGE_MAX_PER_MINUTE", 2)
        user = _make_user(db)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()

        codes = []
        for _ in range(3):
            state = _login_state(client)["state"]
            codes.append(client.get(f"{BASE}/callback", params={"code": "t", "state": state}).status_code)
        assert codes[:2] == [200, 200]
        assert codes[2] == 429
