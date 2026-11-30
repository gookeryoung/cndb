"""应用 lifespan 的降级路径（每个后台线程 / 回收步骤失败都不得阻断启动）.

为什么必须守：`lifespan` 里每一步都是 `try/except: logger.warning(忽略)`，
这正是它能「一步失败不毁全站」的全部原因。这些分支没有真实外部条件可直接触发
（正常测试环境里它们都成功），所以只能靠注入异常来验证——否则一旦有人把
`except` 改成裸调用，灾难性后果（例如帮助图示线程起不来就整站起不来）
只能等线上才发现。

同时覆盖 `ensure_db_migrated` 失败时的可操作报错文案：迁移失败必须给出
「检查目录 / 用备份恢复 / 才考虑重建」三步指引并带原始错误，而不是裸 traceback。
"""

from __future__ import annotations

import asyncio
from collections.abc import Coroutine, Iterator
from contextlib import contextmanager
from typing import Any

import pytest

import cndb.app as app_module
from cndb.app import lifespan


@contextmanager
def _patch(monkeypatch: pytest.MonkeyPatch, target: str, **fns: object) -> Iterator[None]:
    """把 `module.attr` 临时替换成给定实现（供注入成功 / 抛错两种行为）."""
    import importlib

    module = importlib.import_module(target)
    for name, fn in fns.items():
        monkeypatch.setattr(module, name, fn)
    yield


async def _run_lifespan() -> None:
    """进一次 lifespan（startup + shutdown），异常原样抛出."""
    async with lifespan(app_module.app):
        pass


def _run(coro: Coroutine[Any, Any, None]) -> None:
    asyncio.run(coro)


class TestLifespanStartupFailuresAreSwallowed:
    """启动阶段的每个后台线程 / 回收步骤失败都只 warn，不阻断."""

    def test_reclaim_on_startup_failure_does_not_block(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> int:
            raise RuntimeError("回收炸了")

        with _patch(
            monkeypatch,
            "cndb.plugins.tables.services.importing.import_tasks",
            reclaim_on_startup=boom,
        ):
            _run(_run_lifespan())  # 不应抛出

    def test_storage_refresher_failure_does_not_block(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("快照线程炸了")

        with _patch(monkeypatch, "cndb.core.storage_refresh", start_storage_refresher=boom):
            _run(_run_lifespan())

    def test_figure_refresher_failure_does_not_block(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("图示线程炸了")

        with _patch(monkeypatch, "cndb.plugins.help.services.figures", start_figure_refresher=boom):
            _run(_run_lifespan())

    def test_fts_refresher_failure_does_not_block(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("FTS 线程炸了")

        with _patch(monkeypatch, "cndb.core.fts_refresh", start_fts_refresher=boom):
            _run(_run_lifespan())

    def test_pptx_sweeper_failure_does_not_block(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("PDF 补扫炸了")

        with _patch(monkeypatch, "cndb.plugins.documents.services.preview.pptx_pdf", start_pptx_pdf_sweeper=boom):
            _run(_run_lifespan())


class TestLifespanShutdownFailuresAreSwallowed:
    """关闭阶段的每个 stop / 回收步骤失败都只 warn，不阻断进程退出."""

    def test_fts_stop_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("停 FTS 炸了")

        with _patch(monkeypatch, "cndb.core.fts_refresh", stop_fts_refresher=boom):
            _run(_run_lifespan())

    def test_figure_stop_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("停图示炸了")

        with _patch(monkeypatch, "cndb.plugins.help.services.figures", stop_figure_refresher=boom):
            _run(_run_lifespan())

    def test_pptx_stop_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("停 PDF 补扫炸了")

        with _patch(monkeypatch, "cndb.plugins.documents.services.preview.pptx_pdf", stop_pptx_pdf_sweeper=boom):
            _run(_run_lifespan())

    def test_storage_stop_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("停快照炸了")

        with _patch(monkeypatch, "cndb.core.storage_refresh", stop_storage_refresher=boom):
            _run(_run_lifespan())

    def test_reclaim_interrupted_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom(*_a: object, **_kw: object) -> int:
            raise RuntimeError("关闭回收炸了")

        with _patch(
            monkeypatch,
            "cndb.plugins.tables.services.importing.import_tasks",
            reclaim_interrupted_tasks=boom,
        ):
            _run(_run_lifespan())


class TestLifespanSuccessPathsLog:
    """成功路径上的 warn 分支（真回收了任务）也要走到：日志是排障的唯一痕迹."""

    def test_reclaim_on_startup_reports_count(self, monkeypatch: pytest.MonkeyPatch) -> None:
        with _patch(
            monkeypatch,
            "cndb.plugins.tables.services.importing.import_tasks",
            reclaim_on_startup=lambda: 3,
        ):
            _run(_run_lifespan())

    def test_shutdown_reclaim_reports_count(self, monkeypatch: pytest.MonkeyPatch) -> None:
        with _patch(
            monkeypatch,
            "cndb.plugins.tables.services.importing.import_tasks",
            reclaim_interrupted_tasks=lambda *_a, **_kw: 2,
        ):
            _run(_run_lifespan())


class TestLifespanMigrationFailure:
    """迁移失败必须给出可操作指引 + 原始错误，而非裸 traceback."""

    def test_migration_failure_raises_actionable_runtime_error(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def boom() -> None:
            raise RuntimeError("磁盘只读")

        monkeypatch.setattr(app_module, "ensure_db_migrated", boom)

        with pytest.raises(RuntimeError) as excinfo:
            _run(_run_lifespan())

        message = str(excinfo.value)
        # 三步指引 + 原始错误都在文案里（用户按它自救，不需要读堆栈）
        assert "数据库初始化失败" in message
        assert "检查数据库文件所在目录是否可写" in message
        assert "cndb restore" in message
        assert "原始错误：磁盘只读" in message
