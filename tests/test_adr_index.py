"""Decision-layer tests for the generated ADR index (requirement 0207 C5).

``docs/adr/INDEX.md`` exists so an agent can load ~20 KB instead of walking a 2.4 MB directory.
The two invariants that make it usable are pinned here: it must be **regenerable** (stale copy fails
the gate) and it must not silently drop an ADR because of an unparseable header.

Scripts carry no coverage scope themselves, so the parser is exercised with fixture ADRs rather
than the real 99-file set.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import adr_index  # noqa: E402

ADR_FIXTURE = """# ADR 0123: 一个示例 ADR（带 | 竖线）

Status: Implemented（已落地）
Date: 2026-01-01
Related: `src/cndb/plugins/demo/models.py`、`frontend/src/pages/demo/DemoPage.tsx`、`src/cndb/plugins/demo/routers/a.py`
需求卡片: `docs/requirements/0123-demo.md`（需求原文与约束编号的唯一副本）

## 口径

正文里的 `should/not/be/used.py` 不该进代码落点列。
"""


@pytest.fixture
def adr_dir(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    directory = tmp_path / "adr"
    directory.mkdir()
    (directory / "0123-demo.md").write_text(ADR_FIXTURE, encoding="utf-8")
    (directory / "TEMPLATE.md").write_text("# 模板", encoding="utf-8")
    monkeypatch.setattr(adr_index, "ADR_DIR", directory)
    monkeypatch.setattr(adr_index, "INDEX", directory / "INDEX.md")
    return directory


def test_parse_extracts_status_card_and_related_paths(adr_dir: Path) -> None:
    entry = adr_index.parse(adr_dir / "0123-demo.md")

    assert entry["number"] == "0123"
    assert entry["status"] == "Implemented"
    assert entry["card"] == "0123-demo.md"
    # 只取 Related 行里的前两个落点：够回答「哪个 ADR 管这个模块」，又不让索引膨胀
    assert entry["paths"] == "src/cndb/plugins/demo/models.py, frontend/src/pages/demo/DemoPage.tsx"


def test_parse_flattens_pipes_so_the_table_stays_parseable(adr_dir: Path) -> None:
    entry = adr_index.parse(adr_dir / "0123-demo.md")
    assert "|" not in entry["title"], "标题里的竖线会把 Markdown 表格拆坏"
    assert "/" in entry["title"]


def test_rows_skips_template_and_readme(adr_dir: Path) -> None:
    numbers = [entry["number"] for entry in adr_index.rows()]
    assert numbers == ["0123"], "TEMPLATE.md / README.md 不是 ADR，不能进索引"


def test_check_fails_when_index_is_missing(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_index.main(["--check"]) == 1
    assert "is stale" in capsys.readouterr().out


def test_generate_then_check_passes(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert adr_index.main([]) == 0
    assert (adr_dir / "INDEX.md").exists()
    capsys.readouterr()

    assert adr_index.main(["--check"]) == 0
    assert "up to date" in capsys.readouterr().out


def test_check_fails_after_an_adr_is_added(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    adr_index.main([])
    capsys.readouterr()
    (adr_dir / "0124-later.md").write_text("# ADR 0124: 后加的\n\nStatus: Proposed\n", encoding="utf-8")

    assert adr_index.main(["--check"]) == 1, "新增 ADR 后索引过期必须失败，否则 Agent 会读到残缺地图"


def test_grep_matches_title_and_paths(adr_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    adr_index.main([])
    capsys.readouterr()

    assert adr_index.main(["--grep", "demo"]) == 0
    assert "0123" in capsys.readouterr().out

    assert adr_index.main(["--grep", "nothing-matches-this"]) == 0
    assert "0/1" in capsys.readouterr().out
