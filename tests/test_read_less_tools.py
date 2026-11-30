"""Decision-layer tests for the three "read less" scripts.

These exist for one reason: the agent must be able to get a few glossary rows / one constraint /
one ADR's landing status **without** pulling 76 KB / 16 KB / 59 KB into context. Each script is a
read-only projection, so the tests pin exactly the properties that make the projection safe to
trust in place of the source file:

  · it never drops a match (a missed row means the agent reasons from incomplete facts);
  · it never invents a match (a false hit means the agent applies the wrong rule);
  · it exits non-zero on "nothing found", so a typo fails loudly instead of silently returning
    empty output that reads like "there is no such constraint".

``pytest_quiet.py`` is tested separately for the opposite property: on success it must print
**only** the summary line, and on failure it must not hide anything.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import adr_show  # noqa: E402
import check_constraints  # noqa: E402
import context_split  # noqa: E402
import pytest_quiet  # noqa: E402

LEDGER = """# 硬约束台账

## 流程与门禁

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H1 | 禁止 `--no-verify` | 人工:提交钩子 | 全局 |
| H2 | commit 用 conventional commits | 人工:提交信息 | 全局 |

## 设计与前端

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H31 | 禁止静态引入重型依赖（echarts / jspdf） | `make frontend-static` | 全局 |
| H32 | `bundle-budget` 只能经脚本调整 | `frontend/scripts/bundle-budget.mjs` | 全局 |
"""


# ─────────────── check_constraints --grep ───────────────


@pytest.fixture
def ledger_root(tmp_path: Path) -> Path:
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "CONSTRAINTS.md").write_text(LEDGER, encoding="utf-8")
    return tmp_path


def test_constraint_grep_finds_one_row_with_its_section(ledger_root: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert check_constraints.grep_rows("H31", ledger_root) == 0
    out = capsys.readouterr().out

    assert "H31" in out and "echarts" in out
    # 所属二级标题必须带上：同一约束在不同章节语义不同，只给行会丢上下文
    assert "设计与前端" in out
    # 相邻约束不能被顺带输出
    assert "H32" not in out and "H1 " not in out


def test_constraint_grep_is_case_insensitive(ledger_root: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert check_constraints.grep_rows("h31", ledger_root) == 0
    assert "H31" in capsys.readouterr().out


def test_constraint_grep_matches_check_and_source_columns(
    ledger_root: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    # 「我想知道改体积预算要跑什么」→ 搜命令名也能命中
    assert check_constraints.grep_rows("bundle-budget", ledger_root) == 0
    out = capsys.readouterr().out
    assert "H32" in out
    assert "H31" not in out


def test_constraint_grep_no_match_exits_nonzero(ledger_root: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """空结果必须非 0：否则「没有这条约束」与「拼错了编号」在输出上无法区分。"""
    assert check_constraints.grep_rows("H999", ledger_root) == 1
    assert "0 row(s) match" in capsys.readouterr().out


def test_constraint_grep_missing_ledger_exits_nonzero(tmp_path: Path) -> None:
    assert check_constraints.grep_rows("H1", tmp_path) == 1


# ─────────────── context_split --grep ───────────────


@pytest.fixture
def context_file(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    fixture = tmp_path / "CONTEXT.md"
    fixture.write_text(
        "# Context\n\n## Glossary\n\n| Term | Meaning | Notes |\n|---|---|---|\n"
        "| 白板（Scene） | 文档的新体裁 | 见 ADR 0203 |\n"
        "| 团队（Team） | 工作区的组织层 | 见 ADR 0153 |\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(context_split, "CONTEXT", fixture)
    monkeypatch.setattr(context_split, "OUT_DIR", tmp_path / "context")
    return fixture


def test_context_grep_prints_only_matching_rows(context_file: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert context_split.grep_rows("白板") == 0
    out = capsys.readouterr().out

    assert "白板" in out and "ADR 0203" in out
    assert "团队" not in out


def test_context_grep_searches_notes_column_too(context_file: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """按 ADR 编号反查术语：这是最常见的用法（「0203 改了哪些概念」）。"""
    assert context_split.grep_rows("0153") == 0
    out = capsys.readouterr().out
    assert "团队" in out and "白板" not in out


def test_context_grep_no_match_exits_nonzero(context_file: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert context_split.grep_rows("不存在的术语") == 1
    assert "0 row(s) match" in capsys.readouterr().out


# ─────────────── adr_show ───────────────

ADR = """# ADR 0203：白板

Status: Accepted（人工确认）
Related: `src/cndb/a.py`

## 背景

很长的设计论述，默认不该被打印。

## 决策

| D1 | 用中性体裁名 | 理由 |

## 落地状态（随实现更新）

| P0 | 已落地 | `a.py` |

## 交接（会话结束更新）

- 做到哪期：P0-P2
- 下一步：P3

## 不变量

- I1：体裁判定单一入口
"""


@pytest.fixture
def adr_dir(tmp_path: Path) -> Path:
    directory = tmp_path / "adr"
    directory.mkdir()
    (directory / "0203-whiteboard.md").write_text(ADR, encoding="utf-8")
    return directory


def test_adr_default_prints_status_and_three_sections(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_show.main(["0203", "--dir", str(adr_dir)]) == 0
    out = capsys.readouterr().out

    assert "Status: Accepted" in out
    assert "落地状态" in out and "交接" in out and "不变量" in out
    # 「背景 / 决策」是设计论述，默认不打印 —— 这正是省 token 的地方
    assert "很长的设计论述" not in out
    assert "| D1 |" not in out


def test_adr_full_prints_everything(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_show.main(["0203", "--dir", str(adr_dir), "--full"]) == 0
    assert "很长的设计论述" in capsys.readouterr().out


def test_adr_brief_truncates_long_sections(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_show.main(["0203", "--dir", str(adr_dir), "--brief", "--lines", "1"]) == 0
    out = capsys.readouterr().out
    assert "共 " in out and "行" in out


def test_adr_extra_section_is_added(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_show.main(["0203", "--dir", str(adr_dir), "--section", "决策"]) == 0
    out = capsys.readouterr().out
    assert "| D1 |" in out
    assert "落地状态" in out  # 默认三节仍在


def test_adr_unknown_number_exits_nonzero(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_show.main(["9999", "--dir", str(adr_dir)]) == 1
    assert "no ADR numbered" in capsys.readouterr().err


def test_adr_split_sections_keeps_preamble() -> None:
    sections = adr_show.split_sections(ADR)
    assert sections[0][0] == ""
    assert any(title.startswith("落地状态") for title, _ in sections)


# ─────────────── pytest_quiet ───────────────


def test_pytest_quiet_recognises_summary_lines() -> None:
    assert pytest_quiet._is_summary("8464 passed, 17 skipped, 2 warnings in 72.47s")
    assert pytest_quiet._is_summary("1 failed, 1 passed in 2.61s")
    assert not pytest_quiet._is_summary("bringing up nodes...")
    assert not pytest_quiet._is_summary("................................................................")


def test_pytest_quiet_success_prints_only_summary(tmp_path: Path) -> None:
    """真实子进程跑一次（不在测试内嵌套 pytest，避免 xdist worker 里临时文件被回收）。"""
    test_file = tmp_path / "test_ok.py"
    test_file.write_text("def test_ok():\n    assert True\n", encoding="utf-8")

    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "pytest_quiet.py"), str(test_file), "-n", "0"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
        check=False,
        env={**os.environ, "PYTEST_ADDOPTS": ""},
    )

    assert proc.returncode == 0, proc.stdout + proc.stderr
    # 成功时只应有一行汇总，且不含进度点与 worker 启动行
    lines = [ln for ln in proc.stdout.splitlines() if ln.strip()]
    assert len(lines) == 1, lines
    assert "passed" in lines[0]
    assert "bringing up nodes" not in proc.stdout
    assert "." * 20 not in proc.stdout


def test_pytest_quiet_failure_keeps_traceback(tmp_path: Path) -> None:
    test_file = tmp_path / "test_bad.py"
    test_file.write_text("def test_bad():\n    assert 1 == 2\n", encoding="utf-8")

    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "pytest_quiet.py"), str(test_file), "-n", "0"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
        check=False,
        env={**os.environ, "PYTEST_ADDOPTS": ""},
    )

    assert proc.returncode == 1
    # 失败必须原样给出断言位置与原因，不能被静默掉
    assert "test_bad" in proc.stdout
    assert "assert 1 == 2" in proc.stdout
    assert "1 failed" in proc.stdout
