"""ADR 0216 P0：微信登录 / 绑定的判定层单测.

覆盖口径（全部是服务层纯逻辑，不打外网）：

- ``state`` 一次性 / 过期 / 用途不匹配 / 并发只成功一次（C6 / D6）；
- ``resolve_login`` 三分支：已绑定 / 未绑定 + 自动建号关（409）/ 开（建号）；
- 自动建号：username 前缀与唯一性、角色恒 ``user``、``password_set=False``（I3 / D9）；
- ``bind`` 幂等 / 已被他人占用 409 / 账号已绑他人 409（I2 / D4）；
- ``unbind`` 的 ``last_credential`` 检查（I4 / D5）；
- ``session_key`` 不在模型列里（I5）；
- 未配置时 ``require_configured`` 抛 501（C7）。
"""

from __future__ import annotations

import urllib.error
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.orm import Session

from cndb.core.config import settings
from cndb.plugins.accounts.models import User, UserRole, WechatBinding, WechatState
from cndb.plugins.accounts.services import wechat

PROFILE = wechat.WechatProfile(
    openid="openid-alice",
    unionid="union-alice",
    nickname="Alice",
    avatar_url="https://example.test/a.png",
)


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch) -> None:
    """配置齐全（默认关闭自动建号）."""
    monkeypatch.setattr(settings, "WECHAT_APP_ID", "wx-app")
    monkeypatch.setattr(settings, "WECHAT_APP_SECRET", "wx-secret")
    monkeypatch.setattr(settings, "WECHAT_REDIRECT_URI", "https://cndb.example/api/v1/accounts/auth/wechat/callback")
    monkeypatch.setattr(settings, "WECHAT_AUTO_REGISTER", False)


def _user(db: Session, username: str = "alice", *, password_set: bool = True) -> User:
    user = User(username=username, nickname=username, role=UserRole.USER.value)
    user.set_password("passw0rd!")
    user.password_set = password_set
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


class TestConfigGate:
    def test_not_configured_reports_501(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "WECHAT_APP_ID", "")
        monkeypatch.setattr(settings, "WECHAT_APP_SECRET", "")
        monkeypatch.setattr(settings, "WECHAT_REDIRECT_URI", "")
        assert wechat.is_configured() is False
        with pytest.raises(wechat.WechatError) as exc:
            wechat.require_configured()
        assert exc.value.status_code == 501
        assert exc.value.wechat_code == wechat.ERROR_NOT_CONFIGURED

    def test_mode_payload_hides_secrets(self, configured: None) -> None:
        payload = wechat.mode_payload()
        assert payload["enabled"] is True
        assert payload["auto_register"] is False
        assert "wx-secret" not in str(payload)


class TestState:
    def test_state_is_single_use(self, db: Session, configured: None) -> None:
        state = wechat.issue_state(db, wechat.PURPOSE_LOGIN)
        first = wechat.consume_state(db, state, wechat.PURPOSE_LOGIN)
        assert first.purpose == wechat.PURPOSE_LOGIN
        with pytest.raises(wechat.WechatError) as exc:
            wechat.consume_state(db, state, wechat.PURPOSE_LOGIN)
        assert exc.value.wechat_code == wechat.ERROR_STATE_INVALID

    def test_state_expires(self, db: Session, configured: None) -> None:
        state = wechat.issue_state(db, wechat.PURPOSE_LOGIN)
        row = db.query(WechatState).filter(WechatState.state == state).one()
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()
        with pytest.raises(wechat.WechatError):
            wechat.consume_state(db, state, wechat.PURPOSE_LOGIN)

    def test_state_purpose_must_match(self, db: Session, configured: None) -> None:
        """登录的 state 不能拿去做绑定（边界 3）."""
        user = _user(db)
        state = wechat.issue_state(db, wechat.PURPOSE_LOGIN)
        with pytest.raises(wechat.WechatError):
            wechat.consume_state(db, state, wechat.PURPOSE_BIND)
        assert user.id

    def test_bind_state_requires_user(self, db: Session, configured: None) -> None:
        with pytest.raises(Exception) as exc:
            wechat.issue_state(db, wechat.PURPOSE_BIND)
        assert "登录" in str(getattr(exc.value, "detail", exc.value))

    def test_unknown_purpose_rejected(self, db: Session, configured: None) -> None:
        with pytest.raises(wechat.WechatError):
            wechat.issue_state(db, "guess")


class TestAuthorizeUrl:
    def test_authorize_url_carries_state_and_scope(self, db: Session, configured: None) -> None:
        payload = wechat.build_authorize_url(db, wechat.PURPOSE_LOGIN)
        url = payload["authorize_url"]
        assert url.startswith(wechat.AUTHORIZE_URL)
        assert "scope=snsapi_login" in url
        assert "appid=wx-app" in url
        assert "state=" in url and payload["state"] in url
        # 密钥绝不能出现在授权 URL 里
        assert "wx-secret" not in url


class TestResolveLogin:
    def test_unbound_without_auto_register_is_conflict(self, db: Session, configured: None) -> None:
        with pytest.raises(wechat.WechatError) as exc:
            wechat.resolve_login(db, PROFILE)
        assert exc.value.wechat_code == wechat.ERROR_NOT_BOUND
        assert exc.value.status_code == 409
        # I3：不静默建号
        assert db.query(User).count() == 0

    def test_unbound_with_auto_register_creates_user(
        self, db: Session, configured: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "WECHAT_AUTO_REGISTER", True)
        user = wechat.resolve_login(db, PROFILE)
        assert user.username.startswith("wx_")
        assert user.role == UserRole.USER.value
        # 自动建号没有可用密码（I4）
        assert user.password_set is False
        binding = db.query(WechatBinding).filter(WechatBinding.user_id == user.id).one()
        assert binding.source == wechat.SOURCE_AUTO_REGISTER
        assert binding.openid == PROFILE.openid

    def test_auto_register_username_is_unique(
        self, db: Session, configured: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "WECHAT_AUTO_REGISTER", True)
        first = wechat.resolve_login(db, PROFILE)
        second = wechat.resolve_login(
            db,
            wechat.WechatProfile(openid="openid-bob", unionid=None, nickname="Bob", avatar_url=None),
        )
        assert first.username != second.username

    def test_bound_user_is_returned_and_profile_refreshed(self, db: Session, configured: None) -> None:
        user = _user(db)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, nickname="old", source=wechat.SOURCE_BIND))
        db.commit()
        resolved = wechat.resolve_login(db, PROFILE)
        assert resolved.id == user.id
        binding = db.query(WechatBinding).filter(WechatBinding.user_id == user.id).one()
        assert binding.nickname == "Alice"
        assert binding.last_login_at is not None

    def test_inactive_user_is_rejected(self, db: Session, configured: None) -> None:
        user = _user(db)
        user.is_active = False
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()
        with pytest.raises(wechat.WechatError) as exc:
            wechat.resolve_login(db, PROFILE)
        assert exc.value.wechat_code == wechat.ERROR_NOT_BOUND


class TestBindAndUnbind:
    def test_bind_is_idempotent(self, db: Session, configured: None) -> None:
        user = _user(db)
        first = wechat.bind(db, user, PROFILE)
        second = wechat.bind(db, user, PROFILE)
        assert first.id == second.id
        assert db.query(WechatBinding).count() == 1

    def test_bind_conflict_when_openid_belongs_to_other(self, db: Session, configured: None) -> None:
        owner = _user(db, "owner")
        db.add(WechatBinding(user_id=owner.id, openid=PROFILE.openid, source=wechat.SOURCE_BIND))
        db.commit()
        other = _user(db, "other")
        with pytest.raises(wechat.WechatError) as exc:
            wechat.bind(db, other, PROFILE)
        assert exc.value.wechat_code == wechat.ERROR_ALREADY_BOUND
        assert exc.value.status_code == 409

    def test_bind_conflict_when_user_already_bound(self, db: Session, configured: None) -> None:
        user = _user(db)
        db.add(WechatBinding(user_id=user.id, openid="openid-other", source=wechat.SOURCE_BIND))
        db.commit()
        with pytest.raises(wechat.WechatError) as exc:
            wechat.bind(db, user, PROFILE)
        assert exc.value.wechat_code == wechat.ERROR_ALREADY_BOUND

    def test_unbind_removes_binding(self, db: Session, configured: None) -> None:
        user = _user(db)
        wechat.bind(db, user, PROFILE)
        wechat.unbind(db, user)
        assert db.query(WechatBinding).count() == 0

    def test_unbind_without_binding_is_404(self, db: Session, configured: None) -> None:
        user = _user(db)
        with pytest.raises(wechat.WechatError) as exc:
            wechat.unbind(db, user)
        assert exc.value.status_code == 404

    def test_unbind_refused_when_no_usable_password(self, db: Session, configured: None) -> None:
        """I4 / D5：自动建号（未设密码）不得解绑，否则用户被永久锁在系统外."""
        user = _user(db, "wx_auto", password_set=False)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_AUTO_REGISTER))
        db.commit()
        with pytest.raises(wechat.WechatError) as exc:
            wechat.unbind(db, user)
        assert exc.value.wechat_code == wechat.ERROR_LAST_CREDENTIAL

    def test_unbind_allowed_after_setting_password(self, db: Session, configured: None) -> None:
        user = _user(db, "wx_auto2", password_set=False)
        db.add(WechatBinding(user_id=user.id, openid=PROFILE.openid, source=wechat.SOURCE_AUTO_REGISTER))
        db.commit()
        user.password_set = True
        db.commit()
        wechat.unbind(db, user)
        assert db.query(WechatBinding).count() == 0


class TestBindingPayload:
    def test_unbound_payload(self, db: Session, configured: None) -> None:
        user = _user(db)
        payload = wechat.binding_payload(db, user)
        assert payload["bound"] is False
        assert payload["enabled"] is True

    def test_bound_payload_has_no_secrets(self, db: Session, configured: None) -> None:
        user = _user(db)
        wechat.bind(db, user, PROFILE)
        payload = wechat.binding_payload(db, user)
        assert payload["bound"] is True
        assert payload["nickname"] == "Alice"
        assert "openid" not in payload


class TestPersistenceBoundaries:
    def test_session_key_is_not_persisted(self) -> None:
        """I5：微信侧令牌（session_key / access_token）不建列."""
        columns = {c.name for c in WechatBinding.__table__.columns}
        assert "session_key" not in columns
        assert "access_token" not in columns
        assert {"openid", "unionid", "nickname", "avatar_url"} <= columns

    def test_one_binding_per_user_and_openid(self) -> None:
        """I2：两个唯一约束都在表上."""
        names = {c.name for c in WechatBinding.__table__.constraints if c.name}
        assert "uq_auth_wechat_binding_user" in names
        assert "uq_auth_wechat_binding_openid" in names


class _FakeResponse:
    """最小 `urlopen` 响应替身（只提供 read / context manager）."""

    def __init__(self, payload: bytes) -> None:
        self._payload = payload

    def read(self) -> bytes:
        return self._payload

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *exc_info) -> None:
        return None


class TestExchangeCodeHttp:
    """换码链路的 HTTP 分支（C3 / D7）：不改外网，全部替身 ``urlopen``.

    安全口径：微信原始 ``errcode`` / ``errmsg`` **不得**透给前端，也不得写进日志
    （可能含 openid）；失败一律收敛成固定文案 + 400/502。
    """

    def _patch(self, monkeypatch: pytest.MonkeyPatch, *payloads) -> None:
        queue = list(payloads)

        def fake_urlopen(url, timeout=None):
            item = queue.pop(0)
            if isinstance(item, Exception):
                raise item
            return _FakeResponse(item)

        monkeypatch.setattr(wechat.urllib.request, "urlopen", fake_urlopen)

    def test_success_returns_profile_from_userinfo(self, configured, monkeypatch) -> None:
        self._patch(
            monkeypatch,
            b'{"openid":"oid-1","access_token":"at-1","unionid":"u-token"}',
            '{"nickname":"小明","headimgurl":"https://x/y.png","unionid":"u-profile"}'.encode(),
        )
        profile = wechat.exchange_code("code-1")
        assert profile.openid == "oid-1"
        assert profile.nickname == "小明"
        assert profile.avatar_url == "https://x/y.png"
        assert profile.unionid == "u-profile", "资料里的 unionid 优先于 token 里的"

    def test_without_access_token_skips_userinfo(self, configured, monkeypatch) -> None:
        self._patch(monkeypatch, b'{"openid":"oid-2","unionid":"u-token"}')
        profile = wechat.exchange_code("code-2")
        assert profile.openid == "oid-2"
        assert profile.nickname is None
        assert profile.unionid == "u-token"

    def test_userinfo_failure_does_not_block_login(self, configured, monkeypatch) -> None:
        # 资料接口挂掉只丢昵称 / 头像，登录必须继续（D7）
        self._patch(
            monkeypatch,
            b'{"openid":"oid-3","access_token":"at-3"}',
            urllib.error.URLError("boom"),
        )
        profile = wechat.exchange_code("code-3")
        assert profile.openid == "oid-3"
        assert profile.nickname is None

    def test_userinfo_errcode_is_ignored(self, configured, monkeypatch) -> None:
        self._patch(
            monkeypatch,
            b'{"openid":"oid-4","access_token":"at-4"}',
            b'{"errcode":40001,"errmsg":"invalid token"}',
        )
        profile = wechat.exchange_code("code-4")
        assert profile.openid == "oid-4"
        assert profile.nickname is None

    @pytest.mark.parametrize(
        ("payload", "expected_status"),
        [
            (b'{"errcode":40029,"errmsg":"invalid code"}', 400),
            (b'{"openid":""}', 400),
            (b"not-json", 502),
            (b"[1,2,3]", 502),
        ],
    )
    def test_failures_map_to_fixed_messages(
        self, configured, monkeypatch, payload: bytes, expected_status: int
    ) -> None:
        self._patch(monkeypatch, payload)
        with pytest.raises(wechat.WechatError) as exc:
            wechat.exchange_code("bad-code")
        assert exc.value.status_code == expected_status
        # 前端只看到收敛后的文案，不含微信原始 errcode / errmsg
        assert "40029" not in str(exc.value)
        assert "invalid code" not in str(exc.value)

    def test_network_error_maps_to_502(self, configured, monkeypatch) -> None:
        self._patch(monkeypatch, urllib.error.URLError("dns"))
        with pytest.raises(wechat.WechatError) as exc:
            wechat.exchange_code("code-x")
        assert exc.value.status_code == 502

    def test_empty_code_is_rejected_before_any_http(self, configured, monkeypatch) -> None:
        def explode(url, timeout=None):
            raise AssertionError("空 code 不得发起请求")

        monkeypatch.setattr(wechat.urllib.request, "urlopen", explode)
        with pytest.raises(wechat.WechatError) as exc:
            wechat.exchange_code("")
        assert exc.value.status_code == 400
