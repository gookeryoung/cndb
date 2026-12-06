"""框架级 HTTP 路由测试."""

from __future__ import annotations

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient

from cndb.app import app


@pytest.fixture()
def client() -> Generator[TestClient]:
    with TestClient(app) as c:
        yield c


def test_health_endpoint(client: TestClient) -> None:
    r = client.get("/api/health")
    assert r.status_code == 200
    d = r.json()
    assert d["status"] == "ok"
    assert d["app"] == "晶格协同"


def test_plugins_endpoint(client: TestClient) -> None:
    r = client.get("/api/plugins")
    assert r.status_code == 200
    names = {p["name"] for p in r.json()["plugins"]}
    assert "workspaces" in names
    assert "tables" in names


def test_navigation_endpoint(client: TestClient) -> None:
    r = client.get("/api/navigation")
    assert r.status_code == 200
    nav = r.json()["navigation"]
    assert isinstance(nav, list)


def test_compression_middleware_registered() -> None:
    """app 应注册协商式压缩中间件（ADR 0220，取代 GZipMiddleware）.

    必须**同时**存在静态预压缩中间件：前者负责动态响应（br q5 / gzip 回退），
    后者负责 `/assets/*` 的 `.br` 变体。少任何一个都会让 Brotli 静默失效
    （压缩中间件在就只是没走 br；静态中间件缺就永远拿不到预压缩产物）。
    """
    from cndb.core.brotli_static import BrotliStaticMiddleware
    from cndb.core.compression_middleware import NegotiatedCompressionMiddleware

    classes = [m.cls for m in app.user_middleware]
    assert NegotiatedCompressionMiddleware in classes
    assert BrotliStaticMiddleware in classes


def test_gzip_middleware_no_longer_used() -> None:
    """旧 GZipMiddleware 必须移除，否则两层会重复加 Vary / 二次压缩."""
    from fastapi.middleware.gzip import GZipMiddleware

    assert not any(m.cls is GZipMiddleware for m in app.user_middleware)
