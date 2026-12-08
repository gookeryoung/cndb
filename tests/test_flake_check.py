"""``scripts/flake_check.py`` 的 Windows 可执行性单测（FLAKY_TESTS 规则 4）.

背景：``make test-flake`` 在 Windows 上直接报 ``WinError 2`` —— ``subprocess.run`` 不走
shell 时无法启动 ``pnpm``（真实文件是 ``pnpm.cmd`` 垫片）。这与 ``verify_changed.py``
里已经踩过的坑同源，两处必须用同一条规则，否则修了一个探针、另一个仍然红。

这里只钉「命令能否被启动」这一层，不跑真实 vitest（那由 ``make test-flake`` 负责）。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flake_check  # noqa: E402


def test_runnable_wraps_cmd_shim_on_windows(monkeypatch: pytest.MonkeyPatch) -> None:
    """Windows 上 ``pnpm`` 解析到 ``.cmd`` 时必须包一层 ``cmd /c``."""
    monkeypatch.setattr(flake_check.os, "name", "nt")
    monkeypatch.setattr(flake_check.shutil, "which", lambda name: r"C:\tools\pnpm.cmd")

    assert flake_check.runnable(["pnpm", "exec", "vitest"]) == [
        "cmd",
        "/c",
        r"C:\tools\pnpm.cmd",
        "exec",
        "vitest",
    ]


def test_runnable_leaves_exe_untouched_on_windows(monkeypatch: pytest.MonkeyPatch) -> None:
    """真正的 ``.exe`` 不需要 ``cmd /c`` —— 多加一层会改变退出码语义."""
    monkeypatch.setattr(flake_check.os, "name", "nt")
    monkeypatch.setattr(flake_check.shutil, "which", lambda name: r"C:\tools\pnpm.exe")

    assert flake_check.runnable(["pnpm", "exec"]) == ["pnpm", "exec"]


def test_runnable_is_identity_on_posix(monkeypatch: pytest.MonkeyPatch) -> None:
    """POSIX 上原样返回，不引入 shell 包装."""
    monkeypatch.setattr(flake_check.os, "name", "posix")
    called: list[str] = []
    monkeypatch.setattr(flake_check.shutil, "which", lambda name: called.append(name) or "/usr/bin/pnpm")

    assert flake_check.runnable(["pnpm", "exec"]) == ["pnpm", "exec"]
    assert called == [], "POSIX 分支不应查询 which"


def test_runnable_keeps_command_when_not_found(monkeypatch: pytest.MonkeyPatch) -> None:
    """解析不到可执行文件时保留原命令，让 subprocess 报出真实错误而不是伪装成找不到."""
    monkeypatch.setattr(flake_check.os, "name", "nt")
    monkeypatch.setattr(flake_check.shutil, "which", lambda name: None)

    assert flake_check.runnable(["pnpm", "exec"]) == ["pnpm", "exec"]


def test_default_times_is_twenty() -> None:
    """FLAKY_TESTS 规则 4 的关闭条件是连跑 N=20，默认值必须就是 20."""
    args = flake_check.parse_args(["--file", "src/x.test.tsx"])
    assert args.times == 20


def test_times_must_be_positive() -> None:
    """``--times 0`` 会让循环空转并误报「all 0 runs passed」."""
    with pytest.raises(SystemExit):
        flake_check.parse_args(["--file", "src/x.test.tsx", "--times", "0"])
