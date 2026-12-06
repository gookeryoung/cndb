"""单机模式（LOCAL_MODE）行为测试 —— 差异面收敛.

覆盖计划验收标准：
- AC-1 无认证 me 返回内置本地用户（幂等、字段正确、旧 token 被忽略）
- AC-2 auth-mode 端点双模式返回
- AC-3 模式内 403 矩阵（register/login/share/forms）
- AC-6 LOCAL_MODE=False 回归（jwt 模式、无头 me 401）
- _get_local_user 幂等/字段/IntegrityError 回退
- CLI serve host 推导与回环拒绝、service enable 回环校验
"""

from __future__ import annotations

import argparse
import sys
import types

import pytest
from sqlalchemy.exc import IntegrityError

from cndb.api.deps import _get_local_user
from cndb.core.config import settings
from cndb.plugins.accounts.models import User

AUTH = "/api/v1/accounts/auth"


@pytest.fixture
def local_mode(monkeypatch):
    """开启单机模式，测试结束自动恢复 False."""
    monkeypatch.setattr(settings, "LOCAL_MODE", True)
    return settings


class TestLocalModeAPI:
    """AC-1/2/3：单机模式 HTTP 行为矩阵."""

    def test_me_without_token_returns_local_user(self, local_mode, client):
        r = client.get(f"{AUTH}/me")
        assert r.status_code == 200
        body = r.json()
        assert body["username"] == "local"
        assert body["is_superuser"] is True

    def test_me_idempotent_same_id(self, local_mode, client):
        first = client.get(f"{AUTH}/me").json()["id"]
        second = client.get(f"{AUTH}/me").json()["id"]
        assert first == second

    def test_stale_token_ignored(self, local_mode, client):
        """单机模式语义：Authorization 头完全忽略（含无效旧 token）."""
        r = client.get(f"{AUTH}/me", headers={"Authorization": "Bearer garbage"})
        assert r.status_code == 200
        assert r.json()["username"] == "local"

    def test_auth_mode_local(self, local_mode, client):
        assert client.get(f"{AUTH}/auth-mode").json() == {"mode": "local"}

    def test_register_forbidden(self, local_mode, client):
        r = client.post(f"{AUTH}/register", json={"username": "alice", "password": "passw0rd"})
        assert r.status_code == 403
        assert "单机模式已禁用注册" in r.json()["detail"]

    def test_login_forbidden(self, local_mode, client):
        r = client.post(f"{AUTH}/login", json={"login": "local", "password": "whatever"})
        assert r.status_code == 403
        assert "单机模式已禁用登录" in r.json()["detail"]

    def test_business_smoke_create_workspace(self, local_mode, client):
        """业务链冒烟：无认证创建工作区归属本地用户."""
        r = client.post("/api/v1/workspaces", json={"name": "local-smoke"})
        assert r.status_code == 201
        assert r.json()["name"] == "local-smoke"


class TestJwtModeRegression:
    """AC-6：LOCAL_MODE=False（默认）现网行为不变."""

    def test_auth_mode_jwt(self, client):
        assert client.get(f"{AUTH}/auth-mode").json() == {"mode": "jwt"}

    def test_me_without_token_401(self, client):
        assert client.get(f"{AUTH}/me").status_code == 401


class TestGetLocalUser:
    """_get_local_user 单元行为."""

    def test_creates_with_expected_fields(self, local_mode, db):
        user = _get_local_user(db)
        assert user.username == "local"
        assert user.nickname == "本地用户"
        assert user.is_superuser is True
        # hashed_password 随机不可知，密码校验永不通过
        assert user.check_password("local") is False

    def test_idempotent(self, local_mode, db):
        assert _get_local_user(db).id == _get_local_user(db).id

    def test_integrity_error_fallback(self, local_mode, db, monkeypatch):
        """并发首建竞态：commit 撞 unique 约束后回退重查命中先建方."""
        existing = User(username="local", nickname="本地用户", is_superuser=True)
        existing.hashed_password = "x"
        db.add(existing)
        db.commit()

        class _Query:
            def __init__(self, result):
                self._result = result

            def filter(self, *args, **kwargs):
                return self

            def first(self):
                return self._result

        # 首查返回 None（模拟竞态窗口），回退重查返回先建方
        results = iter([None, existing])
        monkeypatch.setattr(db, "query", lambda *a, **kw: _Query(next(results)))

        user = _get_local_user(db)
        assert user is existing

    def test_integrity_error_reraise_when_refetch_empty(self, local_mode, db, monkeypatch):
        """理论边界：回退重查仍为 None 时直接上抛，不吞异常."""

        class _Query:
            def filter(self, *args, **kwargs):
                return self

            def first(self):
                return None

        monkeypatch.setattr(db, "query", lambda *a, **kw: _Query())

        def _raise_commit():
            raise IntegrityError("stmt", {}, Exception("UNIQUE constraint failed"))

        monkeypatch.setattr(db, "commit", _raise_commit)
        with pytest.raises(IntegrityError, match="UNIQUE"):
            _get_local_user(db)


def _serve_args(**kw) -> argparse.Namespace:
    """构造 serve 子命令 args（对齐 main() 的字段集合）."""
    return argparse.Namespace(
        host=kw.get("host"),
        port=8000,
        reload=kw.get("reload", False),
        workers=kw.get("workers", 1),
        local=kw.get("local", False),
    )


@pytest.fixture
def patched_uvicorn(monkeypatch):
    """替换 uvicorn.run 捕获启动参数，并屏蔽 Proactor 噪音处理."""
    import cndb.cli.main as cli_main

    captured: dict = {}
    monkeypatch.setattr(cli_main, "_silence_proactor_reset_noise", lambda: None)
    # uvicorn.run(app_str, **kwargs) —— app 为位置参数
    monkeypatch.setitem(
        sys.modules,
        "uvicorn",
        types.SimpleNamespace(run=lambda *a, **kw: captured.update({"app": a[0] if a else None}, **kw)),
    )
    return captured


class TestCliServeLocal:
    """AC-4：serve host 推导与回环硬校验."""

    def test_local_default_host_loopback(self, local_mode, patched_uvicorn):
        from cndb.cli import main as cli_main

        cli_main.serve(_serve_args(local=True))
        assert patched_uvicorn["host"] == "127.0.0.1"
        assert settings.LOCAL_MODE is True

    def test_env_source_default_host_loopback(self, local_mode, patched_uvicorn):
        """env 开启（--local 未传）同样推导 127.0.0.1."""
        from cndb.cli import main as cli_main

        cli_main.serve(_serve_args(local=False))
        assert patched_uvicorn["host"] == "127.0.0.1"

    def test_default_host_wildcard_when_disabled(self, monkeypatch, patched_uvicorn):
        """LOCAL_MODE=False 且未传 --host：保持 0.0.0.0 现网默认."""
        monkeypatch.setattr(settings, "LOCAL_MODE", False)
        from cndb.cli import main as cli_main

        cli_main.serve(_serve_args(local=False))
        assert patched_uvicorn["host"] == "0.0.0.0"

    def test_local_rejects_non_loopback(self, local_mode, patched_uvicorn, capsys):
        from cndb.cli import main as cli_main

        with pytest.raises(SystemExit) as ei:
            cli_main.serve(_serve_args(host="0.0.0.0", local=True))
        assert ei.value.code == 1
        assert "单机模式" in capsys.readouterr().err

    def test_loopback_alias_accepted(self, local_mode, patched_uvicorn):
        from cndb.cli import main as cli_main

        cli_main.serve(_serve_args(host="localhost", local=True))
        assert patched_uvicorn["host"] == "localhost"


class TestCliServiceLocal:
    """service enable/run 的单机模式透传与回环校验."""

    def test_build_run_command_appends_local(self, monkeypatch):
        from cndb.cli import service as svc

        monkeypatch.setattr(svc, "_exe_command", lambda: ["cndbw"])
        assert svc.build_run_command("127.0.0.1", 8000, local=True).endswith("--local")
        assert not svc.build_run_command("0.0.0.0", 8000, local=False).endswith("--local")

    def test_enable_rejects_non_loopback_local(self):
        from cndb.cli import service as svc

        with pytest.raises(ValueError, match="单机模式"):
            svc.enable("0.0.0.0", 8000, local=True)


class TestCliServeWorkers:
    """`serve` 的 worker 数推导与运行时形态写入（ADR 0218 P0）.

    规则：`--reload` 与单机模式恒为 1（前者靠子进程重启、后者免登录只绑回环，
    都不该多开），其余按 `--workers` 透传。实际值要写进运行时形态，
    因为 `uvicorn --workers` spawn 出来的子进程读不到父进程的模块级状态，
    只能靠环境变量传递（否则子进程的自检会误以为自己是单 worker）。
    """

    def test_workers_passed_through_when_network_mode(self, monkeypatch, patched_uvicorn):
        monkeypatch.setattr(settings, "LOCAL_MODE", False)
        from cndb.cli import main as cli_main
        from cndb.core.runtime_mode import WORKERS_ENV, reset_worker_count, worker_count

        try:
            cli_main.serve(_serve_args(workers=4, local=False))
            assert patched_uvicorn["workers"] == 4
            assert worker_count() == 4
            assert __import__("os").environ[WORKERS_ENV] == "4"
        finally:
            reset_worker_count()

    def test_reload_forces_single_worker(self, monkeypatch, patched_uvicorn):
        """`--reload` 靠 uvicorn 自己起子进程重启，不能再乘 workers。"""
        monkeypatch.setattr(settings, "LOCAL_MODE", False)
        from cndb.cli import main as cli_main
        from cndb.core.runtime_mode import reset_worker_count, worker_count

        try:
            cli_main.serve(argparse.Namespace(host=None, port=8000, reload=True, workers=8, local=False))
            assert patched_uvicorn["workers"] == 1
            assert worker_count() == 1
        finally:
            reset_worker_count()

    def test_local_mode_forces_single_worker(self, local_mode, patched_uvicorn):
        """单机模式免登录 + 只绑回环，多 worker 没有任何收益。"""
        from cndb.cli import main as cli_main
        from cndb.core.runtime_mode import reset_worker_count, worker_count

        try:
            cli_main.serve(_serve_args(workers=4, local=True))
            assert patched_uvicorn["workers"] == 1
            assert worker_count() == 1
        finally:
            reset_worker_count()

    def test_zero_workers_is_clamped_to_one(self, monkeypatch, patched_uvicorn):
        monkeypatch.setattr(settings, "LOCAL_MODE", False)
        from cndb.cli import main as cli_main
        from cndb.core.runtime_mode import reset_worker_count

        try:
            cli_main.serve(_serve_args(workers=0, local=False))
            assert patched_uvicorn["workers"] == 1
        finally:
            reset_worker_count()

    def test_multi_worker_self_check_does_not_block_startup(self, monkeypatch, patched_uvicorn, caplog):
        """评审结论（ADR 0218 D3）：多 worker 只 WARNING，**不阻断启动**。"""
        import logging

        monkeypatch.setattr(settings, "LOCAL_MODE", False)
        monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", False)
        from cndb.cli import main as cli_main
        from cndb.core.runtime_mode import reset_worker_count

        try:
            with caplog.at_level(logging.WARNING, logger="cndb.core.runtime_mode"):
                cli_main.serve(_serve_args(workers=3, local=False))
            # 没有抛异常 = 起了；日志里能看到误操作提示
            assert patched_uvicorn["workers"] == 3
            assert any("CNDB_ALLOW_MULTI_WORKER" in r.getMessage() for r in caplog.records)
        finally:
            reset_worker_count()
