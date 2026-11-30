"""Decision-layer tests for ``scripts/long_files.py`` (the on-demand long-file listing).

Why this exists: ``.agents/backlog.md`` used to hand-maintain a ">500 line files" snapshot. It
rotted exactly as expected — the 2026-11-05 numbers were 2%~57% off by 2026-11-30 and all 37
frontend rows had paths missing the ``frontend/`` prefix. The list was deleted and replaced by
``make long-files``; these tests pin the two properties that make the replacement trustworthy:

  · it scans the same scopes the manual list claimed (backend + frontend, with the documented
    exclusions), so "110 files" means the same thing as before;
  · paths are repo-relative and **real** — the exact failure the manual list had.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import long_files  # noqa: E402


@pytest.fixture
def fake_repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Minimal tree with one file per interesting category."""

    def write(rel: str, lines: int) -> None:
        path = tmp_path / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("\n".join(f"line {i}" for i in range(lines)) + "\n", encoding="utf-8")

    write("src/cndb/big.py", 600)  # counted
    write("src/cndb/small.py", 10)  # below threshold
    write("src/cndb/alembic/versions/m1_big.py", 900)  # excluded: migration snapshot
    write("frontend/src/pages/Big.tsx", 700)  # counted
    write("frontend/src/pages/Big.test.tsx", 800)  # excluded: test
    write("frontend/src/types.d.ts", 900)  # excluded: generated d.ts
    write("frontend/src/test/helpers.ts", 900)  # excluded: test infra
    monkeypatch.setattr(long_files, "ROOT", tmp_path)
    return tmp_path


def test_collect_respects_scope_and_exclusions(fake_repo: Path) -> None:
    rows = long_files.collect(500)
    paths = [p for _, p in rows]

    assert paths == ["frontend/src/pages/Big.tsx", "src/cndb/big.py"], paths
    # 迁移 / 测试 / 生成声明三类必须排除，否则数字会被噪声淹没
    assert not any("alembic/versions" in p for p in paths)
    assert not any(p.endswith(".test.tsx") for p in paths)
    assert not any(p.endswith(".d.ts") for p in paths)


def test_collect_returns_repo_relative_paths_that_exist(fake_repo: Path) -> None:
    """手工清单的原始缺陷：前端 37 条路径全部缺 `frontend/` 前缀，按路径一个都找不到。"""
    for _, path in long_files.collect(500):
        assert (fake_repo / path).is_file(), f"路径不可解析：{path}"


def test_collect_sorts_descending(fake_repo: Path) -> None:
    lines = [n for n, _ in long_files.collect(500)]
    assert lines == sorted(lines, reverse=True)


def test_threshold_is_inclusive(fake_repo: Path) -> None:
    assert [p for _, p in long_files.collect(700)] == ["frontend/src/pages/Big.tsx"]
    assert long_files.collect(701) == []


def test_main_prints_one_line_summary_and_rows(fake_repo: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert long_files.main(["--min", "500"]) == 0
    out = capsys.readouterr().out
    assert ">= 500 lines: 2 file(s)" in out
    assert "backend 1 / frontend 1" in out
    assert "frontend/src/pages/Big.tsx" in out


def test_main_top_truncates_but_keeps_summary_total(fake_repo: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert long_files.main(["--min", "500", "--top", "1"]) == 0
    out = capsys.readouterr().out
    # 摘要报全量，行只打印前 N —— 避免「top 之后误以为只有 1 个超长文件」
    assert "2 file(s)" in out
    assert out.count("Big.tsx") == 1
    assert "src/cndb/big.py" not in out


def test_empty_result_says_so(fake_repo: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert long_files.main(["--min", "9999"]) == 0
    assert "没有超过阈值的文件" in capsys.readouterr().out
