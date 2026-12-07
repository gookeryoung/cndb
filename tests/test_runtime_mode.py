"""运行时形态判定与启动期自检（ADR 0218 P0）.

覆盖四件事：

1. **默认安全（I1）**：默认配置下 ``singleton_state == "ok"``、无 WARNING ——
   这是「默认路径零回归」的判定依据；
2. **多 worker 必须显式（I2）**：只抬 ``workers`` 不设 ``CNDB_ALLOW_MULTI_WORKER``
   时状态是 ``degraded`` 且 WARNING 明说「这是误操作」；显式授权后是 ``forced``；
3. **单实例语义可判定（I3）**：清单非空、每项都有可读后果说明（结构性断言 ——
   防止有人只登记名字不写后果，导致运维看到日志无法判断影响面）；
4. **长任务外置可回退（I4）**：``defer`` 缺端点时自动回落 ``inline`` 并给出 WARNING。

另有两处「伪单例」的反向断言：数据源同步的 DB 租约与 cron 调度的 ``ops tick``
**不在**清单里 —— 它们本来就跨进程安全，登记进清单会让自检长期报假警。
"""

from __future__ import annotations

import logging
import os

import pytest

from cndb.core import runtime_mode
from cndb.core.config import settings
from cndb.core.runtime_mode import (
    LONG_TASK_MODE_DEFER,
    LONG_TASK_MODE_INLINE,
    WORKERS_ENV,
    check_runtime_safety,
    long_task_mode,
    multi_worker_requested,
    reset_worker_count,
    set_worker_count,
    singleton_components,
    singleton_state,
    worker_count,
)


@pytest.fixture(autouse=True)
def _clean_runtime_state(monkeypatch: pytest.MonkeyPatch):
    """每个用例从「默认单 worker + 无授权 + inline」出发，用后复原。"""
    reset_worker_count()
    monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", False)
    monkeypatch.setattr(settings, "LONG_TASK_MODE", LONG_TASK_MODE_INLINE)
    monkeypatch.setattr(settings, "LONG_TASK_ENDPOINT", "")
    yield
    reset_worker_count()


class TestWorkerCount:
    def test_default_is_single_worker(self) -> None:
        assert worker_count() == 1

    def test_set_worker_count_updates_both_state_and_env(self) -> None:
        set_worker_count(4)
        assert worker_count() == 4
        # 子进程（uvicorn --workers spawn）靠环境变量才能读到真实 worker 数
        assert os.environ[WORKERS_ENV] == "4"

    def test_set_worker_count_never_below_one(self) -> None:
        set_worker_count(0)
        assert worker_count() == 1
        set_worker_count(-3)
        assert worker_count() == 1

    def test_worker_count_reads_env_for_spawned_children(self) -> None:
        """子进程场景：模块级状态为空，只能靠环境变量得知真实 worker 数。"""
        reset_worker_count()
        os.environ[WORKERS_ENV] = "3"
        try:
            assert worker_count() == 3
        finally:
            os.environ.pop(WORKERS_ENV, None)

    def test_garbage_env_falls_back_to_one(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv(WORKERS_ENV, "not-a-number")
        assert worker_count() == 1


class TestMultiWorkerRequested:
    def test_single_worker_is_never_multi(self) -> None:
        assert multi_worker_requested() is False

    def test_multi_worker_without_allow_flag_is_not_explicit(self) -> None:
        """只抬 --workers 不设开关 = 误操作，不算「显式请求」。"""
        set_worker_count(2)
        assert multi_worker_requested() is False

    def test_multi_worker_with_allow_flag_is_explicit(self, monkeypatch: pytest.MonkeyPatch) -> None:
        set_worker_count(2)
        monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", True)
        assert multi_worker_requested() is True


class TestSingletonState:
    def test_ok_when_single_worker(self) -> None:
        assert singleton_state() == "ok"

    def test_degraded_when_multi_without_authorization(self) -> None:
        set_worker_count(3)
        assert singleton_state() == "degraded"

    def test_forced_when_multi_with_authorization(self, monkeypatch: pytest.MonkeyPatch) -> None:
        set_worker_count(3)
        monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", True)
        assert singleton_state() == "forced"


class TestSingletonComponents:
    def test_registry_is_not_empty(self) -> None:
        """清单为空 = 自检失去意义（新增组件不入册也发现不了）。"""
        assert len(singleton_components()) >= 5

    def test_every_component_documents_its_consequence(self) -> None:
        """结构性断言（I3）：必须写清「会出什么事」，而不只是一个名字。"""
        for component in singleton_components():
            assert component.name, "组件必须有稳定标识"
            assert component.module, f"{component.name} 必须写代码落点，否则排障时找不到"
            assert len(component.consequence) >= 20, f"{component.name} 的后果描述太短，运维看日志无法判断影响面"

    def test_component_names_are_unique(self) -> None:
        names = [c.name for c in singleton_components()]
        assert len(names) == len(set(names))

    def test_the_four_core_hazards_are_registered(self) -> None:
        """四类核心风险必须都在册：缓存 / 限流 / 后台线程 / 导入同表写闸。"""
        names = {c.name for c in singleton_components()}
        for expected in ("list_cache", "ratelimit", "background_threads", "table_write_gate"):
            assert expected in names, f"{expected} 未登记，多 worker 自检会漏判"

    def test_process_wide_refreshers_are_registered(self) -> None:
        """启动期常驻线程会 N 份重复写库，必须全部在册。"""
        names = {c.name for c in singleton_components()}
        for expected in ("storage_refresher", "fts_refresher", "help_figure_refresher"):
            assert expected in names, f"{expected} 是多 worker 下会重复写库的常驻线程"

    def test_db_lease_is_not_registered(self) -> None:
        """数据源同步的 DB 租约本来就跨进程安全 —— 登记进来会长期报假警。"""
        modules = " ".join(c.module for c in singleton_components())
        assert "scheduler" not in modules

    def test_ops_tick_is_not_registered(self) -> None:
        """定时调度在 cron 里（deploy/ops.sh → cndb ops tick），不在 web 进程内。"""
        modules = " ".join(c.module for c in singleton_components())
        assert "ops" not in modules


class TestLongTaskMode:
    def test_default_is_inline(self) -> None:
        assert long_task_mode() == LONG_TASK_MODE_INLINE

    def test_defer_without_endpoint_falls_back_to_inline(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """「以为外置了实际还在进程内跑」是最危险的静默退化，必须回落 + 告警。"""
        monkeypatch.setattr(settings, "LONG_TASK_MODE", LONG_TASK_MODE_DEFER)
        monkeypatch.setattr(settings, "LONG_TASK_ENDPOINT", "")
        assert long_task_mode() == LONG_TASK_MODE_INLINE

    def test_defer_with_endpoint_is_effective(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "LONG_TASK_MODE", LONG_TASK_MODE_DEFER)
        monkeypatch.setattr(settings, "LONG_TASK_ENDPOINT", "http://long-task:8200")
        assert long_task_mode() == LONG_TASK_MODE_DEFER

    def test_unknown_mode_falls_back_to_inline(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "LONG_TASK_MODE", "banana")
        assert long_task_mode() == LONG_TASK_MODE_INLINE


class TestCheckRuntimeSafety:
    def test_single_worker_is_clean(self) -> None:
        """默认路径零回归（I1）：既无告警，也不列出降级组件。"""
        result = check_runtime_safety()
        assert result["workers"] == 1
        assert result["singleton_state"] == "ok"
        assert result["degraded_components"] == []
        assert result["warnings"] == []

    def test_multi_worker_without_authorization_warns_about_misuse(self, caplog: pytest.LogCaptureFixture) -> None:
        set_worker_count(2)
        with caplog.at_level(logging.WARNING, logger="cndb.core.runtime_mode"):
            result = check_runtime_safety()

        assert result["singleton_state"] == "degraded"
        # ADR 0227 D1：限流 / 写闸 / 三个 refresher / 后台线程已跨进程共享，
        # 只剩缓存与慢查询聚合「允许各一份」——降级项必须如实列出且**不为空**（H86）。
        assert result["degraded_components"] == ["list_cache", "slow_query_registry"]
        assert len(result["warnings"]) == 1
        # 提示必须给出「怎么修」，而不只是「别这么干」
        assert "CNDB_ALLOW_MULTI_WORKER=1" in result["warnings"][0]
        # 日志里也要能看到（生产排障只看日志，不看端点）
        assert any("CNDB_ALLOW_MULTI_WORKER" in r.getMessage() for r in caplog.records)

    def test_multi_worker_with_authorization_warns_about_cost(self, monkeypatch: pytest.MonkeyPatch) -> None:
        set_worker_count(4)
        monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", True)
        result = check_runtime_safety()

        assert result["singleton_state"] == "forced"
        assert len(result["warnings"]) == 1
        # 措辞是「已知代价」而非「误操作」：授权后不该再劝退
        assert "已显式授权" in result["warnings"][0]
        assert "list_cache" in result["warnings"][0]

    def test_defer_without_endpoint_reports_fallback(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "LONG_TASK_MODE", LONG_TASK_MODE_DEFER)
        monkeypatch.setattr(settings, "LONG_TASK_ENDPOINT", "")
        result = check_runtime_safety()

        assert result["long_task_mode"] == LONG_TASK_MODE_INLINE
        assert any("LONG_TASK_ENDPOINT" in w for w in result["warnings"])

    def test_self_check_never_raises(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """D3 评审结论：**不阻断启动** —— 自检只能返回结果，不能抛异常。"""
        set_worker_count(8)
        monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", False)
        check_runtime_safety()  # 不抛即通过


class TestHealthReadyExposesRuntime:
    """``/api/health/ready`` 的诊断字段（不参与就绪判定）。"""

    def test_ready_payload_contains_workers(self) -> None:
        from fastapi.testclient import TestClient

        from cndb.app import app

        client = TestClient(app)
        response = client.get("/api/health/ready")
        assert response.status_code == 200
        payload = response.json()
        assert payload["workers"] == 1
        assert payload["singleton_state"] == "ok"

    def test_multi_worker_does_not_break_readiness(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """多 worker 是「受限」而不是「不健康」：就绪码必须仍是 200。"""
        from fastapi.testclient import TestClient

        from cndb.app import app

        set_worker_count(3)
        monkeypatch.setattr(settings, "ALLOW_MULTI_WORKER", True)
        client = TestClient(app)
        response = client.get("/api/health/ready")
        assert response.status_code == 200
        payload = response.json()
        assert payload["workers"] == 3
        assert payload["singleton_state"] == "forced"


def test_module_exports_worker_env_const() -> None:
    """``WORKERS_ENV`` 是 CLII 与自检之间的契约，改动会静默断开。"""
    assert runtime_mode.WORKERS_ENV == "CNDB_WORKERS"


class TestLongTaskModeIsNotWired:
    """P2 的结构性断言（ADR 0218 D5b）.

    `defer` 本轮**只是契约占位**，没有任何代码读它去派发任务。这条测试是
    防呆闸：将来若有人接上派发实现，必须同时更新 ADR（D5/D5b）与部署文档，
    而不是悄悄多出一条「返回 202 但无人承接」的路径。
    """

    def test_only_runtime_mode_and_system_api_reference_long_task_mode(self) -> None:
        from pathlib import Path

        source_root = Path(__file__).resolve().parents[1] / "src" / "cndb"
        allowed = {"core/runtime_mode.py", "core/config.py", "core/system_api.py"}
        offenders: list[str] = []
        for path in source_root.rglob("*.py"):
            relative = path.relative_to(source_root).as_posix()
            if relative in allowed:
                continue
            text = path.read_text(encoding="utf-8")
            if "long_task_mode" in text or "LONG_TASK_MODE" in text:
                offenders.append(relative)

        assert not offenders, (
            "长任务派发尚未实现（ADR 0218 D5b）：若确实要接线，请同时更新 ADR D5/D5b、"
            f"部署文档与承接 worker，再放开本断言。当前引用处：{offenders}"
        )
