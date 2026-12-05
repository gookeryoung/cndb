"""请求体上限（2026-12-04 健壮性加固）.

nginx 的 client_max_body_size 只在走内置代理时生效；直连端口 / 内网调用 / 单机模式
都绕得过去，因此在应用内再挡一道：声明了 Content-Length 且超限直接 413，不读 body。
"""

from __future__ import annotations

import pytest

from cndb.core.config import settings


@pytest.fixture
def tiny_limit(monkeypatch: pytest.MonkeyPatch) -> int:
    monkeypatch.setattr(settings, "MAX_REQUEST_BODY_BYTES", 1024)
    return 1024


class TestRequestBodyLimit:
    def test_declared_oversize_body_is_rejected(self, client, tiny_limit: int) -> None:
        res = client.post(
            "/api/v1/accounts/auth/login",
            content=b"x" * 10,
            headers={"content-length": str(tiny_limit + 1), "content-type": "application/json"},
        )
        assert res.status_code == 413, res.text
        assert res.json()["code"] == "payload_too_large"
        # 文案要能指导运维（说明上限与怎么调）
        assert "MAX_REQUEST_BODY_BYTES" in res.json()["detail"]

    def test_body_within_limit_is_passed_through(self, client, tiny_limit: int) -> None:
        res = client.post(
            "/api/v1/accounts/auth/login",
            json={"login": "nobody", "password": "wrong-password"},
            headers={"content-length": "48"},
        )
        # 未被 413 拦截（走到真实登录逻辑 → 401 凭据错误）
        assert res.status_code == 401, res.text

    def test_get_is_not_affected(self, client, tiny_limit: int) -> None:
        res = client.get("/api/health", headers={"content-length": str(tiny_limit + 1)})
        assert res.status_code == 200

    def test_invalid_content_length_is_ignored(self, client, tiny_limit: int) -> None:
        """非数字的 Content-Length 不当成超限（交给框架自己处理非法头）."""
        res = client.post(
            "/api/v1/accounts/auth/login",
            json={"login": "nobody", "password": "wrong-password"},
            headers={"content-length": "abc"},
        )
        assert res.status_code != 413
