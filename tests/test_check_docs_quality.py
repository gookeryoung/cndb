"""判定层单测：docs 质量门禁（ADR 0231 P0）.

每个用例用 ``tmp_path`` 构造微型仓库，不依赖真实仓库文件；重点覆盖两类东西：

1. **每条规则的正反例**（宁可少判，不可漏判）。
2. **误报回归**：本仓历史上真实出现过的写法（多反引号图表围栏、表头与分隔行不齐、
   同一行多个 code span、``make docker-*`` 家族引用、``.gitattributes`` 声明的 CRLF）。
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import check_docs_quality as q

# ── helpers ─────────────────────────────────────────────────────────────────


def _write(root: Path, rel: str, text: str, *, newline: str | None = None) -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    if newline == "\r\n":
        path.write_bytes(text.replace("\n", "\r\n").encode("utf-8"))
    else:
        # newline="" keeps the test's \n as LF; the default would translate it to CRLF on Windows
        # and every fixture would trip md-eol.
        with path.open("w", encoding="utf-8", newline="") as handle:
            handle.write(text)


def _check(root: Path, rel: str, *rules: str) -> list[q.Finding]:
    q._set_root(root)
    return q.check_file(rel, list(rules) if rules else list(q.SEVERITY), root)


def _render(findings: list[q.Finding]) -> str:
    return "\n".join(f.render() for f in findings)


# ── md-fence ───────────────────────────────────────────────────────────────


def test_md_fence_balanced_backticks_and_tildes(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n\n```py\nx = 1\n```\n\n~~~\ny\n~~~\n")
    assert _check(tmp_path, "doc.md", "md-fence") == []


def test_md_fence_unclosed_is_reported(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n\n```py\nx = 1\n")
    findings = _check(tmp_path, "doc.md", "md-fence")
    assert len(findings) == 1
    assert findings[0].line == 3
    assert "unclosed" in findings[0].message


def test_md_fence_longer_closing_marker_closes_shorter_open(tmp_path: Path) -> None:
    # ```` closes ``` (CommonMark: closing run must be >= opening run).
    _write(tmp_path, "doc.md", "# T\n\n```\ninner\n````\n")
    assert _check(tmp_path, "doc.md", "md-fence") == []


# ── md-table ───────────────────────────────────────────────────────────────


def test_md_table_balanced(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "| a | b |\n|---|---|\n| 1 | 2 |\n")
    assert _check(tmp_path, "doc.md", "md-table") == []


def test_md_table_ragged_row_is_reported(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "| a | b |\n|---|---|\n| 1 | 2 | 3 |\n")
    findings = _check(tmp_path, "doc.md", "md-table")
    assert [f.line for f in findings] == [3]
    assert "cells=3 expected=2" in findings[0].message


def test_md_table_expected_count_comes_from_header_not_separator(tmp_path: Path) -> None:
    """误报回归（ADR 0231 D15）：分隔行少一格时，仍以表头为准报后续行。"""
    _write(tmp_path, "doc.md", "| a | b |\n|---|\n| 1 | 2 |\n")
    findings = _check(tmp_path, "doc.md", "md-table")
    assert [f.line for f in findings] == [2], _render(findings)


def test_md_table_escaped_pipe_is_content(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "| a | b |\n|---|---|\n| x \\| y | 2 |\n")
    assert _check(tmp_path, "doc.md", "md-table") == []


def test_md_table_pipe_inside_inline_code_is_content(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "| a | b |\n|---|---|\n| `x | y` | 2 |\n")
    assert _check(tmp_path, "doc.md", "md-table") == [], _render(_check(tmp_path, "doc.md", "md-table"))


def test_md_table_prose_pipe_after_code_spans_is_content(tmp_path: Path) -> None:
    """误报回归：同一行有多个 code span 时，行尾散文里的 ``|`` 不算分隔符。

    真实样本：``docs/adr/0220-brotli.md:18`` 写的是 ``worker）...再压缩 | — |``，
    其中 ``/`` 两侧没有 code span 配对问题——一旦 inline code 正则跨行（DOTALL），
    正条会被误判。
    """
    row = "| C5 | 边界 | 不做：`a` 与 `b`，图片 / 字体再压缩 |"
    _write(tmp_path, "doc.md", f"| # | x | y |\n|---|---|---|\n{row}\n")
    assert _check(tmp_path, "doc.md", "md-table") == []


def test_md_table_pipe_inside_multibacktick_fence_quote(tmp_path: Path) -> None:
    """误报回归：ADR 0048 / 0052 / CONTEXT.md 的四反引号代码段内引用三反引号围栏。"""
    text = "# T\n\n````markdown\n```chart\n{ x: 1 }\n```\n````\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"
    _write(tmp_path, "doc.md", text)
    assert _check(tmp_path, "doc.md", "md-table", "md-fence") == []


# ── md-heading ─────────────────────────────────────────────────────────────


def test_md_heading_jump_is_warning_not_error(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n\n### deep\n")
    findings = _check(tmp_path, "doc.md", "md-heading")
    assert len(findings) == 1
    assert findings[0].severity == "warn"
    assert "h1 to h3" in findings[0].message


def test_md_heading_duplicate_reported_once(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n\n## same\n\n## same\n\n## same\n")
    findings = [f for f in _check(tmp_path, "doc.md", "md-heading") if "duplicate" in f.message]
    assert len(findings) == 1, _render(findings)


# ── md-link / md-anchor ────────────────────────────────────────────────────


def test_md_link_existing_target(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "[b](b.md)\n")
    _write(tmp_path, "docs/b.md", "# B\n")
    assert _check(tmp_path, "docs/a.md", "md-link") == []


def test_md_link_missing_target(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "[gone](gone.md)\n")
    findings = _check(tmp_path, "docs/a.md", "md-link")
    assert len(findings) == 1
    assert "gone.md" in findings[0].message


def test_md_link_skips_external_placeholder_and_code(tmp_path: Path) -> None:
    text = (
        "[a](https://example.com) [b](mailto:x@y) "
        "[c](assets/chart-<指纹>.svg)\n\n"
        "`[d](missing.md)`\n\n"
        "```\n[e](missing.md)\n```\n"
    )
    _write(tmp_path, "docs/a.md", text)
    assert _check(tmp_path, "docs/a.md", "md-link") == []


def test_md_anchor_hits_heading_and_suffixed_duplicate(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "[x](b.md#标题) [y](b.md#标题-1)\n")
    _write(tmp_path, "docs/b.md", "# 标题\n\n# 标题\n")
    assert _check(tmp_path, "docs/a.md", "md-anchor") == []


def test_md_anchor_missing(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "[x](b.md#nope)\n")
    _write(tmp_path, "docs/b.md", "# 标题\n")
    findings = _check(tmp_path, "docs/a.md", "md-anchor")
    assert len(findings) == 1
    assert "nope" in findings[0].message


# ── md-eol / md-ws / md-blank ──────────────────────────────────────────────


def test_md_eol_crlf_is_reported_without_gitattributes(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n", newline="\r\n")
    findings = _check(tmp_path, "doc.md", "md-eol")
    assert any("CRLF" in f.message for f in findings)


def test_md_eol_crlf_allowed_when_gitattributes_declares_it(tmp_path: Path) -> None:
    """ADR 0231 D13：``.gitattributes`` 显式声明 CRLF 的路径不得报错。"""
    _write(tmp_path, ".gitattributes", "*.md text eol=lf\n*.bat text eol=crlf\n")
    _write(tmp_path, "run.bat", "@echo off\n", newline="\r\n")
    assert _check(tmp_path, "run.bat", "md-eol") == []


def test_md_eol_missing_final_newline_and_double_newline(tmp_path: Path) -> None:
    _write(tmp_path, "a.md", "# T")
    assert any("missing final newline" in f.message for f in _check(tmp_path, "a.md", "md-eol"))
    (tmp_path / "b.md").write_bytes(b"# T\n\n\n")
    assert any("trailing blank" in f.message for f in _check(tmp_path, "b.md", "md-eol"))


def test_md_ws_trailing_space_and_tab(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n\ntext  \n\tindented\n")
    findings = _check(tmp_path, "doc.md", "md-ws")
    assert {f.line for f in findings} == {3, 4}


def test_md_ws_trailing_space_inside_fence_is_still_whitespace(tmp_path: Path) -> None:
    # A fence does not excuse trailing whitespace: it is invisible in the rendered document too.
    _write(tmp_path, "doc.md", "# T\n\n```\nx  \n```\n")
    assert [f.line for f in _check(tmp_path, "doc.md", "md-ws")] == [4]


def test_md_blank_three_plus_blank_lines(tmp_path: Path) -> None:
    _write(tmp_path, "doc.md", "# T\n\n\n\ntext\n")
    findings = _check(tmp_path, "doc.md", "md-blank")
    assert len(findings) == 1
    assert findings[0].severity == "warn"


# ── doc-ref（H97 / D5）────────────────────────────────────────────────────


def test_doc_ref_make_target_exists(tmp_path: Path) -> None:
    _write(tmp_path, "Makefile", "check-fast:\n\t@true\n")
    _write(tmp_path, "AGENTS.md", "跑 `make check-fast`。\n")
    assert _check(tmp_path, "AGENTS.md", "doc-ref") == []


def test_doc_ref_make_target_alias_exists(tmp_path: Path) -> None:
    """别名目标（``docker-dev dd:``）也必须进目标集合，否则 `make dd` 全误报。"""
    _write(tmp_path, "Makefile", "docker-dev dd:\n\t@true\n")
    _write(tmp_path, "AGENTS.md", "`make dd`\n")
    assert _check(tmp_path, "AGENTS.md", "doc-ref") == []


def test_doc_ref_make_target_missing(tmp_path: Path) -> None:
    _write(tmp_path, "Makefile", "check-fast:\n\t@true\n")
    _write(tmp_path, "AGENTS.md", "`make nope`\n")
    findings = _check(tmp_path, "AGENTS.md", "doc-ref")
    assert len(findings) == 1
    assert "nope" in findings[0].message


def test_doc_ref_make_target_family(tmp_path: Path) -> None:
    """``make docker-*`` 是家族引用：至少命中一个真实目标即可（D14）。"""
    _write(tmp_path, "Makefile", "docker-build:\n\t@true\n")
    _write(tmp_path, "README.md", "`make docker-*`\n")
    assert _check(tmp_path, "README.md", "doc-ref") == []
    _write(tmp_path, "README.md", "`make nginx-*`\n")
    assert len(_check(tmp_path, "README.md", "doc-ref")) == 1


def test_doc_ref_script_path_missing(tmp_path: Path) -> None:
    _write(tmp_path, "Makefile", "x:\n\t@true\n")
    _write(tmp_path, "scripts/real.py", "# x\n")
    _write(tmp_path, "AGENTS.md", "`scripts/real.py` 与 `scripts/gone.py`\n")
    findings = _check(tmp_path, "AGENTS.md", "doc-ref")
    assert len(findings) == 1
    assert "gone.py" in findings[0].message


def test_doc_ref_skipped_in_history_dirs(tmp_path: Path) -> None:
    """I3：ADR / 需求卡里的历史引用不判（ADR 0220 的 D5 口径）。"""
    _write(tmp_path, "Makefile", "x:\n\t@true\n")
    _write(tmp_path, "docs/adr/0001-x.md", "`make removed-long-ago`\n")
    assert _check(tmp_path, "docs/adr/0001-x.md", "doc-ref") == []


# ── doc-budget（D6）───────────────────────────────────────────────────────


def test_doc_budget_under_limit(tmp_path: Path) -> None:
    _write(tmp_path, "AGENTS.md", "# T\n")
    assert _check(tmp_path, "AGENTS.md", "doc-budget") == []


def test_doc_budget_over_limit(tmp_path: Path) -> None:
    _write(tmp_path, "AGENTS.md", "# T\n" + "x" * (9 * q.KB))
    findings = _check(tmp_path, "AGENTS.md", "doc-budget")
    assert len(findings) == 1
    assert findings[0].severity == "warn"
    assert "8 KB" in findings[0].message


# ── doc-support-matrix（H79 / D7）───────────────────────────────────────

TOML_OK = 'requires-python = ">=3.12,<3.15"\nclassifiers = [\n  "Programming Language :: Python :: 3.12",\n  "Programming Language :: Python :: 3.13",\n  "Programming Language :: Python :: 3.14",\n]\n'
README_OK = "> **Python 支持矩阵**：3.12 ~ 3.14，全平台一致。\n"
INIT_OK = "# 支持矩阵：3.12 ~ 3.14，全平台一致。\n"


def _matrix_repo(root: Path, *, toml: str = TOML_OK, readme: str = README_OK, init: str = INIT_OK) -> None:
    _write(root, "pyproject.toml", toml)
    _write(root, "README.md", readme)
    _write(root, "src/cndb/__init__.py", init)


def test_doc_support_matrix_consistent(tmp_path: Path) -> None:
    _matrix_repo(tmp_path)
    q._set_root(tmp_path)
    minors, problems = q.support_matrix(tmp_path)
    assert minors == {12, 13, 14}, problems
    assert problems == []


def test_doc_support_matrix_readme_drift(tmp_path: Path) -> None:
    _matrix_repo(tmp_path, readme="> **Python 支持矩阵**：3.12 ~ 3.13，全平台一致。\n")
    _minors, problems = q.support_matrix(tmp_path)
    assert any("README" in p for p in problems), problems


def test_doc_support_matrix_classifier_drift(tmp_path: Path) -> None:
    toml = 'requires-python = ">=3.12,<3.15"\nclassifiers = [\n  "Programming Language :: Python :: 3.12",\n]\n'
    _matrix_repo(tmp_path, toml=toml)
    _minors, problems = q.support_matrix(tmp_path)
    assert any("classifiers" in p for p in problems), problems


def test_doc_support_matrix_missing_requires_python(tmp_path: Path) -> None:
    _matrix_repo(tmp_path, toml="[project]\n")
    _minors, problems = q.support_matrix(tmp_path)
    assert any("requires-python" in p for p in problems), problems


# ── 扫描面 / 白名单（I3 / I5）────────────────────────────────────────────


def test_iter_markdown_skips_archive_and_noise(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "# T\n")
    _write(tmp_path, "docs/releases/0.1.0.md", "# old\n")
    _write(tmp_path, "node_modules/x/y.md", "# dep\n")
    _write(tmp_path, ".venv/lib/z.md", "# venv\n")
    assert q.iter_markdown(tmp_path) == ["docs/a.md"]


def test_iter_markdown_skips_frontend_test_artifacts(tmp_path: Path) -> None:
    """e2e / 覆盖率产物目录必须跳过.

    这些目录每次跑 e2e 都被重写（含 ``error-context.md`` 的尾随空白），不跳过的话
    「跑过 e2e 的检出」会无条件红，而没有任何作者该去修——是假红。
    """
    _write(tmp_path, "docs/a.md", "# T\n")
    _write(tmp_path, "frontend/playwright-report/data/abc.md", "# report   \n")
    _write(tmp_path, "frontend/test-results/x/error-context.md", "# ctx")
    _write(tmp_path, "frontend/coverage/lcov-report/index.md", "# cov\n")
    # 嵌套同名目录同样跳过（os.walk 按目录名剪枝，不认层级）
    _write(tmp_path, "packages/app/test-results/y.md", "# nested\n")
    assert q.iter_markdown(tmp_path) == ["docs/a.md"]


def test_exempt_requires_reason(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(q, "EXEMPT", (("docs/*.md", ""),))
    assert q.valid_exemptions() == ["docs/*.md: empty reason"]
    monkeypatch.setattr(q, "EXEMPT", (("docs/*.md", "generated by tool X"),))
    assert q.valid_exemptions() == []


def test_main_fails_on_empty_exemption_reason(tmp_path: Path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    _write(tmp_path, "docs/a.md", "# T\n")
    monkeypatch.setattr(q, "EXEMPT", (("docs/*.md", "  "),))
    assert q.main(["--root", str(tmp_path)]) == 1


# ── CLI 行为 ──────────────────────────────────────────────────────────────


def test_main_green_and_only_subset(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "# T\n\n```\nx\n```\n")
    assert q.main(["--root", str(tmp_path)]) == 0
    # `--only md-eol` on a CRLF file still fails even though md-table / md-link would pass.
    _write(tmp_path, "docs/b.md", "# T\n", newline="\r\n")
    assert q.main(["--root", str(tmp_path), "--only", "md-eol", "--quiet"]) == 1


def test_main_strict_promotes_warnings(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "# T\n\n### deep\n")
    assert q.main(["--root", str(tmp_path), "--quiet"]) == 0
    assert q.main(["--root", str(tmp_path), "--quiet", "--strict"]) == 1


def test_main_history_dir_skips_whitespace_rules(tmp_path: Path) -> None:
    _write(tmp_path, "docs/adr/0001-x.md", "# T\ntext  \n")  # trailing whitespace, no final newline
    assert q.main(["--root", str(tmp_path), "--quiet"]) == 0


def test_main_unknown_only_rule_fails(tmp_path: Path) -> None:
    _write(tmp_path, "docs/a.md", "# T\n")
    assert q.main(["--root", str(tmp_path), "--only", "no-such-rule"]) == 1


def test_history_rules_do_not_run_on_adr_eol(tmp_path: Path) -> None:
    """I3 的具体边界：历史目录跳过 md-eol，但仍参与 md-table。"""
    _write(tmp_path, "docs/adr/0001-x.md", "| a | b |\n|---|---|\n| 1 | 2 | 3 |\n", newline="\r\n")
    findings = _check(tmp_path, "docs/adr/0001-x.md")
    assert [f.rule for f in findings] == ["md-table"], _render(findings)
