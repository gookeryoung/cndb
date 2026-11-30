"""Decision-layer tests for the generated glossary shards (requirement 0207 C6).

``CONTEXT.md`` is ~73 KB; an agent needs the ~2–15 KB slice for its own domain. The shards are
**generated** from ``CONTEXT.md`` so the single-source rule (AGENTS §1) still holds — the copy is
created by a script, not by hand. Two invariants make that safe and are pinned here:

  · every glossary row lands in exactly one shard (nothing is silently dropped);
  · a stale shard fails the gate, so no one edits a shard and believes it is authoritative.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import context_split  # noqa: E402

CONTEXT_FIXTURE = """# Context

## Glossary

| Term | Meaning | Notes |
|---|---|---|
| 文档模板（Document Template） | 导出排版的模板 | 见 ADR 0152 |
| 团队（Team） | 工作区的组织层 | 见 ADR 0153 |
| 流水线 DSL（Pipeline DSL） | 检查动作的组合 | 见 ADR 0076 |
| 设计 IR（编译快照） | 结构 DSL 编译产出 | 见 ADR 0195 |
| 自助改密（Password Change） | 用户改自己的密码 | 见 ADR 0031 |
| 一个没有关键词的术语 | 什么都不匹配 | 应落到兜底域 |
"""


@pytest.fixture
def context_file(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    path = tmp_path / "CONTEXT.md"
    path.write_text(CONTEXT_FIXTURE, encoding="utf-8")
    monkeypatch.setattr(context_split, "CONTEXT", path)
    monkeypatch.setattr(context_split, "OUT_DIR", tmp_path / "context")
    return path


def test_every_row_lands_in_exactly_one_shard(context_file: Path) -> None:
    grouped = context_split.shards()
    terms = [term for rows in grouped.values() for term in rows]

    assert len(terms) == 6, "6 行术语必须一行不少地出现在分片里"
    assert len(set(terms)) == 6, "同一行不能落进两个分片"


def test_domain_classification_uses_the_term_cell_only() -> None:
    # 「复制行」的释义里会提到视图 / 字段，但术语名只谈行，必须留在 tables-data
    row = "| 复制行（Row Copy） | 复制选中行到表内指定位置，视图与字段不受影响 | 见需求 0092 |"
    assert context_split.domain_of(row) == "tables-data"


@pytest.mark.parametrize(
    ("term", "expected"),
    [
        ("文档模板（Document Template）", "documents"),
        ("团队（Team）", "workspace-team"),
        ("流水线 DSL（Pipeline DSL）", "pipeline"),
        ("设计 IR（编译快照）", "design"),
        ("自助改密（Password Change）", "accounts"),
    ],
)
def test_known_terms_land_in_the_expected_domain(term: str, expected: str) -> None:
    row = f"| {term} | 释义 | 备注 |"
    assert context_split.domain_of(row) == expected


def test_unmatched_term_falls_back_to_platform() -> None:
    assert context_split.domain_of("| 一个没有关键词的术语 | 无 | 无 |") == context_split.DEFAULT_DOMAIN


def test_build_produces_a_readme_and_one_file_per_non_empty_domain(context_file: Path) -> None:
    files = context_split.build()
    names = {path.name for path in files}

    assert "README.md" in names
    assert "documents.md" in names and "design.md" in names
    assert all(name.endswith(".md") for name in names)


def test_generated_shards_cite_the_single_source(context_file: Path) -> None:
    content = context_split.build()[context_split.OUT_DIR / "documents.md"]
    assert "CONTEXT.md" in content, "分片必须写明唯一来源，否则会被当成第二份权威"
    assert "勿手改" in content


def test_readme_total_row_links_to_repo_root_context(context_file: Path) -> None:
    """README 在 docs/context/ 下，仓库根 CONTEXT.md 的链接必须是 ../../（曾写成 ../ 指向不存在的 docs/CONTEXT.md）。"""
    readme = context_split.build()[context_split.OUT_DIR / "README.md"]
    total_row = next(line for line in readme.splitlines() if line.startswith("| **合计**"))
    assert "(../../CONTEXT.md)" in total_row
    assert "(../CONTEXT.md)" not in total_row

    # 真实可解析：README 在 docs/context/ 下，两级回退即仓库根（fixture 会把 OUT_DIR
    # 重定向到 tmp，故只验「相对层级 + 链接字面值」，不依赖真实仓库路径）。
    readme_path = context_split.OUT_DIR / "README.md"
    resolved = (readme_path.parent / "../../CONTEXT.md").resolve()
    assert resolved == (readme_path.parent.parent.parent / "CONTEXT.md").resolve()
    assert resolved.name == "CONTEXT.md"


def test_check_fails_when_shards_are_missing(context_file: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert context_split.main(["--check"]) == 1
    assert "stale" in capsys.readouterr().out


def test_generate_then_check_passes(context_file: Path, capsys: pytest.CaptureFixture[str]) -> None:
    context_split.main([])
    capsys.readouterr()
    assert context_split.main(["--check"]) == 0
    assert "up to date" in capsys.readouterr().out


def test_check_fails_after_context_changes(context_file: Path, capsys: pytest.CaptureFixture[str]) -> None:
    context_split.main([])
    capsys.readouterr()
    context_file.write_text(
        CONTEXT_FIXTURE.replace("| Term | Meaning | Notes |", "| Term | Meaning | Notes |\n|---|---|---|"),
        encoding="utf-8",
    )
    with context_file.open("a", encoding="utf-8") as handle:
        handle.write("| 新术语（New Term） | 文档相关 | 无 |\n")

    assert context_split.main(["--check"]) == 1, "CONTEXT.md 改了而分片没重生，必须失败"
