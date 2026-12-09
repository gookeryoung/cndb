"""Document quality gate for the repository's Markdown (ADR 0231).

Why this exists
---------------
``docs/`` carries 398 ``*.md`` files, and the six existing governance scripts
(``check_gitkeep`` / ``check_adr_landing`` / ``adr_index`` / ``context_split`` /
``check_constraints`` / ``check_deps_policy``) only verify the *structure and freshness of
governance data*. Nothing checks whether a document renders correctly, whether its links
resolve, or whether the commands it tells you to run still exist. That whole class of drift was
left to human review, and ``H79`` (support matrix consistency) explicitly said "not in a script".

This module closes that gap with one standard-library script. It is deliberately **report-only**
(I2): there is no ``--fix``. Rules live here and only here (I1) — ``gates.py``, prek and CI call
it, they never re-implement a rule.

Usage::

    python scripts/check_docs_quality.py                 # all rules
    python scripts/check_docs_quality.py --only md-eol   # a subset (prefix match, comma separated)
    python scripts/check_docs_quality.py --strict        # warnings also fail
    python scripts/check_docs_quality.py path1 path2     # restrict the scan to these files

Exit code 0 means every executed rule passed (warnings do not fail unless ``--strict``).

Severity (ADR 0231 D2): syntax / links / whitespace / dead references / support matrix are
errors; document size, heading jumps and blank-line runs are warnings — they need a human
decision (split the file, or change the ADR), so they must not block a normal commit.

Scope (ADR 0231 I3): ``docs/releases/**`` is a published archive and is exempt from every rule;
``docs/adr/**`` and ``docs/requirements/**`` are historical records and are exempt from links,
whitespace and dead references. Do not rewrite history to make this gate green.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Repo:
    """Mutable repo root holder: tests point it at a fixture tree without a ``global``."""

    root: Path


ROOT = Path(__file__).resolve().parent.parent
REPO = Repo(ROOT)

# ── Scan surface (I3 / C7) ───────────────────────────────────────────────────
# Directories never scanned: build output, virtualenvs, VCS data, coverage HTML, gate timings.
# Front-end test artifacts are machine output, not documentation: ``playwright-report/`` and
# ``test-results/`` are rewritten on every e2e run (including error-context.md snapshots with
# trailing whitespace), so scanning them makes the gate fail purely because e2e ran in the
# same checkout — a false red with no author to fix. ``coverage/`` is the same class.
SKIP_DIRS = frozenset(
    {
        "node_modules",
        ".venv",
        ".git",
        "htmlcov",
        ".gate",
        ".ruff_cache",
        "__pycache__",
        "playwright-report",
        "test-results",
        "coverage",
    }
)
# Published release notes are an archive: no rule applies (I3).
ARCHIVE_PREFIX = "docs/releases/"
# Historical records: exempt from link / whitespace / dead-reference rules (I3), but they still
# participate in table / fence / heading checks so a new ADR cannot land with broken Markdown.
HISTORY_PREFIXES = ("docs/adr/", "docs/requirements/")
# Governance docs: the only place where a dead `make <target>` actually hurts the reader (D5).
GOVERNANCE_EXTS = {".md"}
GOVERNANCE_ROOTS = ("AGENTS.md", "README.md", "CONTEXT.md")
GOVERNANCE_PREFIXES = (".agents/", "docs/")

# ── Size budgets (D6 / I4) ───────────────────────────────────────────────────
# Limits come from existing facts (`.agents/README.md` context-cost table, measured ADR sizes).
# Over-limit is fixed by splitting the file, never by raising the number here (I4).
BUDGET_KB = {
    "AGENTS.md": 8,
    "CHANGELOG.md": 512,
    "docs/context/*.md": 25,
    "docs/adr/0*.md": 80,
}
KB = 1024

# ── Support matrix (D7 / H79) ────────────────────────────────────────────────
MATRIX_TOML = "pyproject.toml"
MATRIX_README = "README.md"
MATRIX_INIT = "src/cndb/__init__.py"

# ── Exemptions (I5: a reason is mandatory) ───────────────────────────────────
# Only single files may be exempted here; whole directories belong in the scan-surface rules
# above. An empty reason is a hard failure so the list cannot grow silently.
EXEMPT: tuple[tuple[str, str], ...] = ()

ERROR = "error"
WARN = "warn"

#: Rules and their severity. Every rule id below must have a function in ``RULES``.
SEVERITY: dict[str, str] = {
    "md-fence": ERROR,
    "md-table": ERROR,
    "md-heading": WARN,
    "md-link": ERROR,
    "md-anchor": ERROR,
    "md-eol": ERROR,
    "md-ws": ERROR,
    "md-blank": WARN,
    "doc-ref": ERROR,
    "doc-budget": WARN,
    "doc-support-matrix": ERROR,
}

#: Rules that are meaningless on historical records (I3): links / whitespace / dead references.
HISTORY_EXEMPT_RULES = frozenset({"md-link", "md-anchor", "md-eol", "md-ws", "md-blank", "doc-ref"})


@dataclass(frozen=True)
class Finding:
    """One reported problem: rule id, repo-relative path, 1-based line (0 = whole file)."""

    rule: str
    path: str
    line: int
    message: str

    @property
    def severity(self) -> str:
        return SEVERITY[self.rule]

    def render(self) -> str:
        where = f"{self.path}:{self.line}" if self.line else self.path
        return f"[doc] {self.rule} {where}  {self.message}"


# ── Markdown parsing ─────────────────────────────────────────────────────────
# Order matters and is the single hard implementation constraint (ADR 0231 D3): fenced blocks
# are removed first, then inline code spans (paired by backtick *run length*, CommonMark), then
# HTML comments. Judging before stripping misreads ADR 0048 / 0052 / CONTEXT.md, where a
# three-backtick chart fence is quoted inside a four-backtick span: measured false positives go
# from 16 to 127 without length pairing.

_FENCE_OPEN = re.compile(r"^(?P<indent>[ ]{0,3})(?P<marker>`{3,}|~{3,})(?P<info>.*)$")
# Matched per line on purpose: a DOTALL span would swallow from the opening backtick to the
# *next line's* closing backtick when several code spans share a line (ADR 0231 D12).
_INLINE_CODE = re.compile(r"(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)")
_HTML_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)


def _fence_lines(lines: list[str]) -> list[bool]:
    """Mark which line indices belong to fenced code blocks (delimiters included)."""
    inside = [False] * len(lines)
    open_marker: str | None = None
    for index, line in enumerate(lines):
        match = _FENCE_OPEN.match(line)
        if open_marker is None:
            if match is not None:
                marker = match.group("marker")
                # A backtick fence's info string may not contain a backtick (CommonMark).
                if marker[0] == "`" and "`" in match.group("info"):
                    continue
                open_marker = marker
                inside[index] = True
            continue
        inside[index] = True
        if (
            match is not None
            and match.group("marker")[0] == open_marker[0]
            and len(match.group("marker")) >= len(open_marker)
        ):
            open_marker = None
    return inside


def strip_markdown(text: str) -> tuple[str, list[int]]:
    """Remove fences / inline code / HTML comments, keeping line numbering stable.

    Returns the stripped text (same number of lines as the input) and the 1-based line numbers
    that are visible after stripping. Fenced and comment regions become empty lines so every
    downstream rule can still report an accurate ``path:line``.
    """
    lines = text.splitlines()
    fenced = _fence_lines(lines)
    stripped: list[str] = []
    for index, line in enumerate(lines):
        stripped.append("" if fenced[index] else line)
    joined = "\n".join(stripped)
    joined = _HTML_COMMENT.sub(lambda m: "\n" * m.group(0).count("\n"), joined)
    joined = "\n".join(_INLINE_CODE.sub(lambda m: " " * len(m.group(0)), line) for line in joined.split("\n"))
    visible = [i + 1 for i, line in enumerate(joined.split("\n")) if line.strip()]
    return joined, visible


def _split_cells(line: str) -> list[str]:
    """Split a table row on unescaped pipes that are not inside an inline code span.

    Code spans are paired by backtick *run length* and only within this line: an unmatched or
    mismatched backtick must not swallow the rest of the row (ADR 0231 D3), otherwise a pipe
    inside a long code span looks like a cell separator and the row is mis-counted.
    """
    cells: list[str] = []
    current: list[str] = []
    index = 0
    length = len(line)
    while index < length:
        char = line[index]
        if char == "\\" and index + 1 < length and line[index + 1] == "|":
            current.append("|")
            index += 2
            continue
        if char == "`":
            run = len(line) - len(line[index:].lstrip("`"))
            closing = line.find("`" * run, index + run)
            if closing != -1:
                # Keep the span intact (pipes inside it are content, not separators).
                current.append(line[index : closing + run])
                index = closing + run
                continue
        if char == "|":
            cells.append("".join(current))
            current = []
        else:
            current.append(char)
        index += 1
    cells.append("".join(current))
    # A row `|a|b|` splits into ["", "a", "b", ""]; drop the two empty edges.
    if cells and not cells[0].strip():
        cells = cells[1:]
    if cells and not cells[-1].strip():
        cells = cells[:-1]
    return cells


def _is_separator(line: str) -> bool:
    return re.match(r"^\s*\|?[\s:|-]+\|?\s*$", line) is not None and "-" in line


def headings(text: str) -> list[tuple[int, int, str]]:
    """Return ``(line, level, title)`` for every ATX heading outside fenced blocks."""
    lines = text.splitlines()
    fenced = _fence_lines(lines)
    found: list[tuple[int, int, str]] = []
    for index, line in enumerate(lines):
        if fenced[index]:
            continue
        match = re.match(r"^(#{1,6})\s+(.+?)\s*#*\s*$", line)
        if match is not None:
            found.append((index + 1, len(match.group(1)), match.group(2)))
    return found


def slug(title: str) -> str:
    """GitHub heading slug: drop inline markup, lowercase, drop punctuation, spaces -> ``-``."""
    text = re.sub(r"[`*_~]", "", title)
    text = text.strip().lower()
    text = re.sub(r"[^\w\u4e00-\u9fff\- ]", "", text)
    return text.replace(" ", "-")


# ── Rules: Markdown syntax ───────────────────────────────────────────────────


def rule_md_fence(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """Fenced code blocks must be closed."""
    fenced = _fence_lines(lines)
    if not any(fenced):
        return []
    # An unclosed fence means the last visible line set is still "inside" at EOF.
    open_marker: str | None = None
    last_open = 0
    for index, line in enumerate(lines):
        match = _FENCE_OPEN.match(line)
        if open_marker is None:
            if match is not None:
                marker = match.group("marker")
                if marker[0] == "`" and "`" in match.group("info"):
                    continue
                open_marker = marker
                last_open = index + 1
        elif (
            match is not None
            and match.group("marker")[0] == open_marker[0]
            and len(match.group("marker")) >= len(open_marker)
        ):
            open_marker = None
    if open_marker is not None:
        return [Finding("md-fence", rel, last_open, f"unclosed code fence ({open_marker})")]
    return []


def rule_md_table(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """Every data row of a table must have the same cell count as its header row.

    The expected count comes from the **header**, never from the separator (ADR 0231 D15): the
    separator's cell count is exactly what the known-broken tables get wrong (a ``|`` inside an
    inline code span, a "|" written as a bare pipe in prose), so trusting it would invert the
    finding and never fire.
    """
    stripped, _ = strip_markdown(text)
    table_lines = stripped.split("\n")
    findings: list[Finding] = []
    index = 0
    while index < len(table_lines) - 1:
        header = table_lines[index]
        separator = table_lines[index + 1]
        if not header.lstrip().startswith("|") or not _is_separator(separator):
            index += 1
            continue
        expected = len(_split_cells(header.strip()))
        cursor = index + 1
        while cursor < len(table_lines) and table_lines[cursor].lstrip().startswith("|"):
            actual = len(_split_cells(table_lines[cursor].strip()))
            if actual != expected:
                findings.append(Finding("md-table", rel, cursor + 1, f"cells={actual} expected={expected}"))
            cursor += 1
        index = cursor
    return findings


def rule_md_heading(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """Heading levels must not jump (warn); duplicate titles are reported once (warn)."""
    stripped, _ = strip_markdown(text)
    found = headings(stripped)
    findings: list[Finding] = []
    previous = 0
    for line, level, _title in found:
        if previous and level > previous + 1:
            findings.append(Finding("md-heading", rel, line, f"heading jumps from h{previous} to h{level}"))
        previous = level
    seen: dict[str, int] = {}
    for line, _level, title in found:
        key = slug(title)
        count = seen.get(key, 0)
        seen[key] = count + 1
        # Duplicates are legal (anchors get -1 / -2); reported once as a hint, never as an error.
        if count == 1:
            findings.append(Finding("md-heading", rel, line, f"duplicate heading slug '{key}'"))
    return findings


# ── Rules: links ─────────────────────────────────────────────────────────────

_LINK = re.compile(r"(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
_EXTERNAL = re.compile(r"^(?:https?:|mailto:|file:|#)")
_PLACEHOLDER = re.compile(r"[<>]")


def _link_targets(text: str) -> list[tuple[int, str]]:
    """Yield ``(line, target)`` for links outside fenced blocks / inline code / comments."""
    stripped, _ = strip_markdown(text)
    targets: list[tuple[int, str]] = []
    for number, line in enumerate(stripped.split("\n"), start=1):
        for match in _LINK.finditer(line):
            targets.append((number, match.group(1)))
    return targets


def rule_md_link(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """Repository-relative link targets must exist (external URLs are never fetched, D4)."""
    findings: list[Finding] = []
    base = REPO.root / rel
    for line, target in _link_targets(text):
        if _EXTERNAL.match(target) or _PLACEHOLDER.search(target):
            continue
        path_part = target.split("#", 1)[0]
        if not path_part:
            continue
        if Path(path_part).is_absolute():
            continue
        resolved = (base.parent / path_part).resolve()
        if not resolved.exists():
            findings.append(Finding("md-link", rel, line, f"link target does not exist: {target}"))
    return findings


def _heading_slugs(path: Path) -> set[str]:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return set()
    stripped, _ = strip_markdown(text)
    slugs: dict[str, int] = {}
    for _line, _level, title in headings(stripped):
        key = slug(title)
        seen = slugs.get(key, 0)
        slugs[key] = seen + 1
        if seen:
            slugs[f"{key}-{seen}"] = 0
    return set(slugs)


def rule_md_anchor(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """In-page anchors must match a heading slug in the target document."""
    findings: list[Finding] = []
    base = REPO.root / rel
    for line, target in _link_targets(text):
        if _EXTERNAL.match(target) or _PLACEHOLDER.search(target):
            continue
        path_part, _, fragment = target.partition("#")
        if not fragment:
            continue
        if not path_part:
            target_file = base
        else:
            if Path(path_part).is_absolute():
                continue
            target_file = (base.parent / path_part).resolve()
        if not target_file.exists() or target_file.suffix != ".md":
            continue
        if slug(fragment) not in _heading_slugs(target_file):
            findings.append(Finding("md-anchor", rel, line, f"anchor not found: {target}"))
    return findings


# ── Rules: whitespace hygiene ────────────────────────────────────────────────


def _eol_declared(rel: str) -> bool:
    """Whether ``.gitattributes`` lets git normalize this path's line endings.

    Only a path git *normalizes* is safe to judge: on a Windows worktree with
    ``core.autocrlf=true`` a file can be CRLF on disk while the index stores LF (measured: 9 of
    378 ``*.md`` files, ``.gitattributes`` declaring ``* text=auto eol=lf``). Flagging those
    would be a permanent false error that no author can fix (ADR 0231 D13). When nothing
    declares the path, CRLF really does land in the index, so it stays an error.
    """
    attributes = REPO.root / ".gitattributes"
    if not attributes.exists():
        return False
    for line in attributes.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        pattern, *tokens = line.split()
        declares_eol = any(token.startswith("eol=") or token in {"text", "binary"} for token in tokens)
        if declares_eol and Path(rel).match(pattern):
            return True
    return False


def rule_md_eol(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """The file must end with exactly one ``\\n``; CRLF only counts when git will not fix it."""
    findings: list[Finding] = []
    raw = (REPO.root / rel).read_bytes()
    if b"\r\n" in raw and not _eol_declared(rel):
        findings.append(Finding("md-eol", rel, 0, "contains CRLF line endings"))
    if not raw.endswith(b"\n"):
        findings.append(Finding("md-eol", rel, 0, "missing final newline"))
    elif raw.endswith(b"\n\n"):
        findings.append(Finding("md-eol", rel, 0, "more than one trailing blank line"))
    return findings


def rule_md_ws(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """No trailing whitespace and no tab indentation."""
    findings: list[Finding] = []
    fenced = _fence_lines(lines)
    for index, line in enumerate(lines):
        if line != line.rstrip():
            findings.append(Finding("md-ws", rel, index + 1, "trailing whitespace"))
        if not fenced[index] and line.startswith("\t"):
            findings.append(Finding("md-ws", rel, index + 1, "tab indentation"))
    return findings


def rule_md_blank(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """Runs of three or more blank lines (warn)."""
    findings: list[Finding] = []
    run = 0
    for index, line in enumerate(lines):
        if line.strip():
            run = 0
        else:
            run += 1
            if run == 3:
                findings.append(Finding("md-blank", rel, index + 1, "3+ consecutive blank lines"))
    return findings


# ── Rules: governance facts ─────────────────────────────────────────────────

# A trailing ``*`` is a *family* reference (``make docker-*``): it is valid when at least one
# real target starts with the prefix (ADR 0231 D14), not a target that must exist verbatim.
_MAKE_REF = re.compile(r"\bmake\s+([A-Za-z0-9_.\-]+\*?)")
_SCRIPT_REF = re.compile(r"\bscripts/([A-Za-z0-9_]+\.py)\b")
# 代码路径引用：写了 `src/…` / `frontend/src/…` / `tests/…` 却不存在 → 死引用
_SRC_REF = re.compile(r"^((?:src|frontend|tests)/[A-Za-z0-9_./\-]+)$")
_MAKEFILE_TARGET = re.compile(r"^([A-Za-z0-9_.\-/]+)\s*:", re.MULTILINE)


def _is_governance(rel: str) -> bool:
    """Governance docs are the only place a dead reference genuinely misleads a reader (D5)."""
    if rel in GOVERNANCE_ROOTS:
        return True
    return (
        rel.startswith(GOVERNANCE_PREFIXES)
        and rel.endswith(tuple(GOVERNANCE_EXTS))
        and not rel.startswith(HISTORY_PREFIXES)
    )


def makefile_targets(root: Path | None = None) -> set[str]:
    """Targets from the Makefile, including alias targets such as ``docker-dev dd:``."""
    makefile = (root or REPO.root) / "Makefile"
    if not makefile.exists():
        return set()
    text = makefile.read_text(encoding="utf-8")
    targets: set[str] = set()
    for line in text.splitlines():
        # Continuation / recipe / comment lines are not rule heads.
        if not line or line.startswith(("\t", "#", " ", ".PHONY", "\t")):
            continue
        if ":" not in line or "+=" in line or "?=" in line or ":=" in line:
            continue
        head = line.partition(":")[0]
        if not head.strip() or "=" in head:
            continue
        # A rule head may carry several alias targets: ``docker-dev dd:``.
        for name in head.split():
            if name and not any(ch in name for ch in "%=$(){}"):
                targets.add(name)
    return targets


def rule_doc_ref(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """``make <target>`` / ``scripts/*.py`` / 代码路径 mentioned in inline code must exist (D5).

    代码路径（``src/…`` / ``frontend/…`` / ``tests/…``）是新增的一条：功能移除后文档里
    指向已删文件的悬空路径不会自动消失，靠人眼审查必然遗漏（实测一轮攒了 159 处）。
    """
    if not _is_governance(rel):
        return []
    targets = makefile_targets()
    findings: list[Finding] = []
    for number, line in enumerate(lines, start=1):
        for span in re.findall(r"`([^`]+)`", line):
            for target in _MAKE_REF.findall(span):
                if target.endswith("*"):
                    if not any(name.startswith(target[:-1]) for name in targets):
                        findings.append(Finding("doc-ref", rel, number, f"make target family does not match: {target}"))
                elif target not in targets:
                    findings.append(Finding("doc-ref", rel, number, f"make target does not exist: {target}"))
            for script in _SCRIPT_REF.findall(span):
                if not (REPO.root / "scripts" / script).exists():
                    findings.append(Finding("doc-ref", rel, number, f"script does not exist: scripts/{script}"))
            path_match = _SRC_REF.match(span.strip())
            if path_match is not None:
                ref = path_match.group(1).rstrip("/")
                if not (REPO.root / ref).exists():
                    findings.append(Finding("doc-ref", rel, number, f"path does not exist: {ref}"))
    return findings


def rule_doc_budget(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """Document size budgets (D6). Over-limit is fixed by splitting, not by raising the limit."""
    findings: list[Finding] = []
    size = (REPO.root / rel).stat().st_size
    for pattern, limit_kb in BUDGET_KB.items():
        if not Path(rel).match(pattern):
            continue
        if size > limit_kb * KB:
            findings.append(
                Finding(
                    "doc-budget", rel, 0, f"{size / KB:.1f} KB > {limit_kb} KB (split the file, do not raise the limit)"
                )
            )
    return findings


def _python_minors(spec: str) -> set[int]:
    """Turn ``>=3.12,<3.15`` into ``{12, 13, 14}`` (closed lower bound, open upper bound - 1)."""
    minors: set[int] = set()
    lower = re.search(r">=\s*3\.(\d+)", spec)
    upper = re.search(r"<\s*3\.(\d+)", spec)
    if lower and upper:
        minors.update(range(int(lower.group(1)), int(upper.group(1))))
    else:
        minors.update(int(v) for v in re.findall(r"3\.(\d+)", spec))
    return minors


def _read(rel: str) -> str:
    path = REPO.root / rel
    return path.read_text(encoding="utf-8") if path.exists() else ""


def support_matrix(root: Path | None = None) -> tuple[set[int], list[str]]:
    """Compare the three support-matrix declarations (H79 / D7). Returns (minors, problems)."""
    base = root or REPO.root
    problems: list[str] = []

    toml = (base / MATRIX_TOML).read_text(encoding="utf-8") if (base / MATRIX_TOML).exists() else ""
    requires = re.search(r"^requires-python\s*=\s*\"([^\"]+)\"", toml, re.MULTILINE)
    if requires is None:
        return set(), ["pyproject.toml has no requires-python line"]
    toml_minors = _python_minors(requires.group(1))
    classifiers = {int(v) for v in re.findall(r"Programming Language :: Python :: 3\.(\d+)", toml)}
    if classifiers != toml_minors:
        problems.append(f"classifiers {sorted(classifiers)} != requires-python {sorted(toml_minors)} (pyproject.toml)")

    readme = (base / MATRIX_README).read_text(encoding="utf-8") if (base / MATRIX_README).exists() else ""
    readme_match = re.search(r"Python 支持矩阵[^\n]*?3\.(\d+)\s*[~\-–]\s*3\.(\d+)", readme)
    if readme_match is None:
        problems.append("README.md has no 'Python 支持矩阵: 3.x ~ 3.y' line")
    else:
        readme_minors = set(range(int(readme_match.group(1)), int(readme_match.group(2)) + 1))
        if readme_minors != toml_minors:
            problems.append(f"README.md matrix {sorted(readme_minors)} != pyproject {sorted(toml_minors)}")

    init = (base / MATRIX_INIT).read_text(encoding="utf-8") if (base / MATRIX_INIT).exists() else ""
    init_match = re.search(r"支持矩阵：3\.(\d+)\s*~\s*3\.(\d+)", init)
    if init_match is None:
        problems.append(f"{MATRIX_INIT} has no '支持矩阵：3.x ~ 3.y' line")
    else:
        init_minors = set(range(int(init_match.group(1)), int(init_match.group(2)) + 1))
        if init_minors != toml_minors:
            problems.append(f"{MATRIX_INIT} matrix {sorted(init_minors)} != pyproject {sorted(toml_minors)}")

    return toml_minors, problems


def rule_doc_support_matrix(rel: str, text: str, *, lines: list[str], visible: list[int]) -> list[Finding]:
    """The support matrix is a whole-repo fact: only the first-scanned file reports it."""
    if rel != MATRIX_TOML:
        return []
    _minors, problems = support_matrix()
    return [Finding("doc-support-matrix", rel, 0, problem) for problem in problems]


#: Rule dispatch table. ``md-*`` rules take the already-read text; every rule gets the raw lines.
RULES: dict[str, object] = {
    "md-fence": rule_md_fence,
    "md-table": rule_md_table,
    "md-heading": rule_md_heading,
    "md-link": rule_md_link,
    "md-anchor": rule_md_anchor,
    "md-eol": rule_md_eol,
    "md-ws": rule_md_ws,
    "md-blank": rule_md_blank,
    "doc-ref": rule_doc_ref,
    "doc-budget": rule_doc_budget,
    "doc-support-matrix": rule_doc_support_matrix,
}


# ── Runner ──────────────────────────────────────────────────────────────────


def _set_root(root: Path) -> None:
    """Point every rule at a fixture tree (tests only; the default root is the repo)."""
    REPO.root = root


def iter_markdown(root: Path | None = None) -> list[str]:
    """Every scannable ``*.md`` path, repo-relative and posix-separated.

    Uses ``os.walk`` with in-place pruning instead of ``rglob``: ``rglob`` still descends into
    ``node_modules`` (~25 k entries) before filtering, which alone cost 0.48 s of the gate's
    0.83 s budget. Pruning the directory list skips that subtree entirely.
    """
    base = root or REPO.root
    paths: list[str] = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [name for name in dirnames if name not in SKIP_DIRS]
        for filename in filenames:
            if not filename.endswith(".md"):
                continue
            rel = (Path(dirpath) / filename).relative_to(base).as_posix()
            if rel.startswith(ARCHIVE_PREFIX):
                continue
            paths.append(rel)
    return sorted(paths)


def _exempt(rel: str) -> str | None:
    """Return the exemption reason, or ``None``. An empty reason is itself a failure (I5)."""
    for pattern, reason in EXEMPT:
        if Path(rel).match(pattern):
            return reason
    return None


def check_file(rel: str, rules: list[str], root: Path | None = None) -> list[Finding]:
    """Run ``rules`` against one file."""
    path = (root or REPO.root) / rel
    try:
        # newline="" keeps CRLF visible to the rules; universal newlines would hide it.
        with path.open("r", encoding="utf-8", newline="") as handle:
            text = handle.read()
    except (OSError, UnicodeDecodeError) as exc:
        return [Finding("md-eol", rel, 0, f"cannot read file: {type(exc).__name__}")]
    lines = text.splitlines()
    _stripped, visible = strip_markdown(text)
    history = rel.startswith(HISTORY_PREFIXES)
    findings: list[Finding] = []
    for rule in rules:
        if history and rule in HISTORY_EXEMPT_RULES:
            continue
        findings.extend(RULES[rule](rel, text, lines=lines, visible=visible))  # type: ignore[operator]
    return findings


def valid_exemptions() -> list[str]:
    """Exemption entries without a reason (I5)."""
    return [f"{pattern}: empty reason" for pattern, reason in EXEMPT if not reason.strip()]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Document quality gate (ADR 0231).")
    parser.add_argument("paths", nargs="*", help="restrict the scan to these repo-relative files")
    parser.add_argument("--only", default="", help="comma separated rule ids or prefixes (e.g. md-eol,doc-)")
    parser.add_argument("--strict", action="store_true", help="warnings also fail")
    parser.add_argument("--root", default=None, help="repository root (tests)")
    parser.add_argument("--quiet", action="store_true", help="only print the summary line")
    args = parser.parse_args(argv)

    root = Path(args.root).resolve() if args.root else REPO.root
    if args.root:
        _set_root(root)

    empty = valid_exemptions()
    if empty:
        print("[doc] invalid exemption table (a non-empty reason is mandatory, H101 / I5):")
        for item in empty:
            print(f"  error: {item}")
        return 1

    selected = [
        rule
        for rule in SEVERITY
        if not args.only or any(rule.startswith(p.strip()) for p in args.only.split(",") if p.strip())
    ]
    if not selected:
        print(f"[doc] no rule matches --only={args.only}")
        return 1

    files = [p for p in args.paths if p.endswith(".md")] if args.paths else iter_markdown(root)
    findings: list[Finding] = []
    for rel in files:
        reason = _exempt(rel)
        if reason is not None:
            continue
        findings.extend(check_file(rel, selected, root))

    errors = [f for f in findings if f.severity == ERROR]
    warnings = [f for f in findings if f.severity == WARN]
    if not args.quiet:
        for finding in errors + warnings:
            print(finding.render())
    print(f"[doc] {len(errors)} error(s), {len(warnings)} warning(s) in {len(files)} file(s)")
    return 1 if errors or (args.strict and warnings) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
