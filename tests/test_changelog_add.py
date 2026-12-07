"""Decision-layer tests for ``scripts/changelog_add.py``.

The script exists to keep ``CHANGELOG.md`` (~1.1 MB) out of the agent's context: the entry is
supplied, only an insertion point and a byte delta come back. These tests pin the three
properties that make it safe to use as the only write path:

  · the entry lands **inside** ``## [未发布]`` under the right section, never elsewhere;
  · the entry is normalised to exactly one line (repo convention: ``git log -S`` / ``rg`` stay
    useful only if entries are single lines);
  · nothing else in the file changes — no reflow, no lost lines, no trailing-whitespace churn.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import changelog_add  # noqa: E402

BASE = """# Changelog

## [未发布]

### 新功能

- **旧条目**：已有内容。

### 修复

- **旧修复**：已有内容。

## [1.2.3] - 2026-01-01

### 修复

- **历史修复**：不应被碰到。
"""


def test_insert_goes_under_the_requested_section() -> None:
    updated, line_no, created = changelog_add.insert(BASE, "- **新修复**：内容。", "修复")

    assert created is False
    lines = updated.splitlines()
    assert lines[line_no - 1] == "- **新修复**：内容。"
    # 插在该段的最前面（紧跟段标题及其后的空行），而不是段尾
    assert lines[line_no].startswith("- **旧修复**")
    heading_at = next(i for i, line in enumerate(lines) if line.strip() == "### 修复")
    assert heading_at < line_no - 1


def test_insert_never_touches_released_sections() -> None:
    updated, _, _ = changelog_add.insert(BASE, "- **新修复**：内容。", "修复")

    # [1.2.3] 段里的「历史修复」必须原样保留，且新条目不能跑到它附近
    assert updated.count("- **历史修复**：不应被碰到。") == 1
    released_at = updated.index("## [1.2.3]")
    assert updated.index("- **新修复**：内容。") < released_at


def test_missing_section_is_created_right_after_unreleased() -> None:
    updated, line_no, created = changelog_add.insert(BASE, "- **条目**：内容。", "文档")

    assert created is True
    lines = updated.splitlines()
    # 新段紧跟 ## [未发布]，位于既有 ### 新功能 之前
    unreleased = lines.index("## [未发布]")
    assert lines[unreleased + 1].strip() == "### 文档"
    assert lines[line_no - 1] == "- **条目**：内容。"
    new_feature_at = next(i for i, line in enumerate(lines) if line.strip() == "### 新功能")
    assert line_no < new_feature_at


def test_missing_unreleased_heading_is_an_error() -> None:
    with pytest.raises(ValueError, match="未发布"):
        changelog_add.insert("# Changelog\n\n## [1.0.0]\n\n- x\n", "- **条目**：内容。")


def test_rest_of_the_file_is_byte_identical() -> None:
    updated, _, _ = changelog_add.insert(BASE, "- **新修复**：内容。", "修复")
    # 去掉新增的一行后应与原文逐字节相同（不重排、不丢行、不改行尾）
    assert updated.replace("- **新修复**：内容。\n", "", 1) == BASE


@pytest.mark.parametrize(
    "raw",
    [
        "单行无前缀",
        "- 已有前缀",
        "多行条目\n第二行\n\n第三行",
        "  前后有空白  ",
    ],
)
def test_entry_is_normalised_to_one_line_with_dash(raw: str) -> None:
    entry = changelog_add._normalise(raw)

    assert "\n" not in entry
    assert entry.startswith("- ")
    assert entry == entry.strip()
    # 内部换行合并为空格，不丢内容
    for token in raw.split():
        assert token in entry


def test_empty_entry_is_rejected() -> None:
    with pytest.raises(ValueError, match="empty"):
        changelog_add._normalise("   \n\n  ")


def test_multiple_bullets_are_rejected_not_glued() -> None:
    """两条 `- ` 开头必须报错，不能静默拼成一行.

    2026-12-07 真实事故：`printf '%s\n' '- A' '- B'` 一次传两条，被 join 成
    「- A - B」—— 两条条目粘在一起、其中一条还是过期的，只能手工拆。猜意图比报错更糟。
    """
    with pytest.raises(ValueError, match="pass exactly one"):
        changelog_add._normalise("- 第一条\n- 第二条")


def test_continuation_lines_stay_one_entry() -> None:
    """续行（不带 `- ` 前缀）仍是同一条：多行描述是合法用法."""
    entry = changelog_add._normalise("- 标题\n续行说明")
    assert "\n" not in entry
    assert entry.startswith("- 标题")
    assert "续行说明" in entry


def test_main_writes_file_and_reports_only_position(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text(BASE, encoding="utf-8")
    entry = tmp_path / "entry.md"
    entry.write_text("- **新修复**：内容。", encoding="utf-8")

    assert changelog_add.main(["--file", str(entry), "--path", str(path)]) == 0
    out = capsys.readouterr().out

    assert "inserted at line" in out and "bytes" in out
    # 关键：输出里绝不能出现条目正文（否则等于把上下文又搬回来了）
    assert "新修复" not in out
    assert "- **新修复**：内容。" in path.read_text(encoding="utf-8")


def test_dry_run_does_not_write(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text(BASE, encoding="utf-8")
    entry = tmp_path / "entry.md"
    entry.write_text("- **新修复**：内容。", encoding="utf-8")

    assert changelog_add.main(["--file", str(entry), "--path", str(path), "--dry-run"]) == 0

    assert "dry-run" in capsys.readouterr().out
    assert path.read_text(encoding="utf-8") == BASE


def test_missing_unreleased_returns_nonzero(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text("# Changelog\n\n## [1.0.0]\n", encoding="utf-8")
    entry = tmp_path / "entry.md"
    entry.write_text("- **条目**：内容。", encoding="utf-8")

    assert changelog_add.main(["--file", str(entry), "--path", str(path)]) == 1
    assert "未发布" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("alias", "expected"),
    [
        ("fix", "修复"),
        ("feature", "新功能"),
        ("change", "变更"),
        ("docs", "文档"),
        ("perf", "性能"),
        ("removed", "移除"),
    ],
)
def test_ascii_aliases_map_to_chinese_sections(alias: str, expected: str) -> None:
    """命令行侧只传 ASCII：Windows 控制台 cp936 会把中文变量值破坏（实测「修复」变乱码后
    段名匹配失败、反而新建了一个段）。映射必须在 Python 内完成。"""
    assert changelog_add.SECTION_ALIASES[alias] == expected


def test_alias_reaches_the_right_existing_section(tmp_path: Path) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text(BASE, encoding="utf-8")
    entry = tmp_path / "entry.md"
    entry.write_text("- **新修复**：内容。", encoding="utf-8")

    assert changelog_add.main(["--file", str(entry), "--path", str(path), "--section", "fix"]) == 0

    text = path.read_text(encoding="utf-8")
    # 复用既有 ### 修复，而不是新建「### fix」
    assert "### fix" not in text
    assert text.count("### 修复") == 2  # [未发布] 与 [1.2.3] 各一个


def test_unknown_section_passes_through_verbatim(tmp_path: Path) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text(BASE, encoding="utf-8")
    entry = tmp_path / "entry.md"
    entry.write_text("- **条目**：内容。", encoding="utf-8")

    assert changelog_add.main(["--file", str(entry), "--path", str(path), "--section", "安全"]) == 0
    assert "### 安全" in path.read_text(encoding="utf-8")


# ── archive mode: released history moves out of CHANGELOG.md ─────────────


def test_archive_moves_unreleased_body_and_links_the_release(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text(BASE, encoding="utf-8")
    releases = tmp_path / "releases"

    code = changelog_add.main(
        ["--archive", "1.3.0", "--date", "2026-02-02", "--path", str(path), "--releases", str(releases)]
    )

    assert code == 0
    changelog = path.read_text(encoding="utf-8")
    # 未发布清空，历史版本段不被动，归档索引新增一行
    assert "旧修复" not in changelog
    assert "## [1.2.3]" in changelog and "历史修复" in changelog
    assert "- [1.3.0](docs/releases/1.3.0.md)" in changelog
    release = (releases / "1.3.0.md").read_text(encoding="utf-8")
    assert release.startswith("# Changelog — 1.3.0（2026-02-02）")
    assert "旧修复" in release


def test_archive_refuses_an_empty_unreleased_section(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = tmp_path / "CHANGELOG.md"
    path.write_text("# Changelog\n\n## [未发布]\n\n## [1.2.3] - 2026-01-01\n\n- 旧\n", encoding="utf-8")

    code = changelog_add.main(["--archive", "1.3.0", "--path", str(path), "--releases", str(tmp_path / "releases")])

    assert code == 1
    assert "no entries" in capsys.readouterr().err
