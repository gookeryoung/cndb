"""Append one entry to CHANGELOG.md without reading the file's content into context.

Why this exists
---------------
``CHANGELOG.md`` only carries ``## [未发布]`` (released cycles live in ``docs/releases/``).
The working file is still hundreds of KB and a single entry can be several KB, so "update
CHANGELOG" must never mean "read the file": that burns context proportional to the whole
history for one line of output.

So the write path becomes a command. The agent supplies the entry (usually via a heredoc or a
temp file) and gets back a two-line report: where it was inserted, and how much the file grew.
No file content ever enters the transcript.

Placement rule
--------------
Insert **directly after the heading of the target section** inside ``## [未发布]``, i.e. the
newest entry goes on top of its section. This matches how every existing entry was added
(newest first within a section) and needs no knowledge of what the current entries say.

If the target section does not exist yet under ``## [未发布]``, it is created right after that
heading, before any other section — sections keep the conventional order of first appearance.

Usage::

    python scripts/changelog_add.py --file /tmp/entry.md
    printf '%s\\n' '- **【...】** ...' | python scripts/changelog_add.py
    python scripts/changelog_add.py --file /tmp/entry.md --dry-run
    python scripts/changelog_add.py --file /tmp/entry.md --section 新功能

The entry is normalised to exactly one line: internal newlines are joined with a space (the
repo's CHANGELOG entries are one line each, so ``git log -S`` and ``rg`` stay useful).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHANGELOG = ROOT / "CHANGELOG.md"
RELEASES = ROOT / "docs" / "releases"

UNRELEASED = "## [未发布]"
HISTORY_HEADING = "## 历史版本"
DEFAULT_SECTION = "修复"

# ASCII 别名 -> 中文段名。`make changelog-add` 传 `SECTION=fix` 而不是中文：
# Windows 控制台默认 cp936，中文经 make 变量传给子进程时会被破坏（实测「修复」变成乱码后
# 段名匹配失败、反而新建了一个段）。别名让命令行侧只用 ASCII，映射在 Python 内完成。
SECTION_ALIASES = {
    "fix": "修复",
    "feature": "新功能",
    "change": "变更",
    "removed": "移除",
    "docs": "文档",
    "perf": "性能",
}


def _read_stdin() -> str:
    """Read stdin as UTF-8 regardless of the console code page (Windows defaults to cp936)."""
    return sys.stdin.buffer.read().decode("utf-8")


def _normalise(entry: str) -> str:
    """Collapse to one line; strip a leading ``- `` the caller may or may not have written.

    Rejects input that already contains **more than one** bullet. Before this check the
    function silently joined them with a space, which produced a single malformed line
    (two entries glued together, one of them stale) — that happened for real on
    2026-12-07 and had to be untangled by hand. Callers that genuinely want two entries
    must call twice; guessing is worse than failing.
    """
    lines = [line.strip() for line in entry.strip().splitlines() if line.strip()]
    if not lines:
        raise ValueError("entry is empty")
    bullets = [line for line in lines if line.startswith("- ")]
    if len(bullets) > 1:
        raise ValueError(f"got {len(bullets)} entries; pass exactly one (call the tool once per entry)")
    joined = " ".join(lines)
    if not joined.startswith("- "):
        joined = f"- {joined}"
    return joined


def insert(text: str, entry: str, section: str = DEFAULT_SECTION) -> tuple[str, int, bool]:
    """Return ``(new_text, insert_index, created_section)``.

    ``insert_index`` is the 1-based line number the entry now occupies.
    """
    lines = text.splitlines()
    try:
        unreleased = next(i for i, line in enumerate(lines) if line.strip() == UNRELEASED)
    except StopIteration:
        raise ValueError(f"{UNRELEASED} not found; is this a changelog?") from None

    heading = f"### {section}"
    # Only look inside the unreleased block: stop at the next "## " heading.
    block_end = next(
        (i for i in range(unreleased + 1, len(lines)) if lines[i].startswith("## ")),
        len(lines),
    )
    existing = next(
        (i for i in range(unreleased + 1, block_end) if lines[i].strip() == heading),
        None,
    )

    if existing is not None:
        # 段标题后面通常跟一个空行；条目要插在空行之后，否则会与原有条目之间多出一个空行。
        at = existing + 1
        while at < block_end and not lines[at].strip():
            at += 1
        created = False
    else:
        at = unreleased + 1
        created = True
        lines[at:at] = [heading, ""]
        at += 1  # 跳过刚插入的空行，条目紧跟在标题下

    lines.insert(at, entry)
    return "\n".join(lines) + "\n", at + 1, created


def archive(text: str, version: str, date: str) -> tuple[str, str]:
    """Move the ``未发布`` body into a release document.

    Returns ``(new_changelog, release_document)``. Released history lives in
    ``docs/releases/<version>.md`` so the working changelog only carries the current cycle:
    before this, ``CHANGELOG.md`` reached 1.1 MB and its head 20 lines were 44 KB, which made
    every accidental read expensive. The gate (``check_adr_landing``) scans both locations, so
    no ADR reference is lost by moving the text.
    """
    lines = text.splitlines()
    try:
        unreleased = next(i for i, line in enumerate(lines) if line.strip() == UNRELEASED)
    except StopIteration:
        raise ValueError(f"{UNRELEASED} not found; is this a changelog?") from None

    block_end = next(
        (i for i in range(unreleased + 1, len(lines)) if lines[i].startswith("## ")),
        len(lines),
    )
    body = lines[unreleased + 1 : block_end]
    while body and not body[0].strip():
        body.pop(0)
    while body and not body[-1].strip():
        body.pop()
    if not any(line.lstrip().startswith("- ") for line in body):
        raise ValueError(f"{UNRELEASED} has no entries to archive")

    release_doc = f"# Changelog — {version}（{date}）\n\n" + "\n".join(body) + "\n"

    # Reset the unreleased block to a single blank line so the next cycle starts clean.
    new_lines = [*lines[: unreleased + 1], "", *lines[block_end:]]

    link = f"- [{version}](docs/releases/{version}.md)"
    try:
        history = next(i for i, line in enumerate(new_lines) if line.strip() == HISTORY_HEADING)
    except StopIteration:
        if new_lines and new_lines[-1].strip():
            new_lines.append("")
        new_lines.extend([HISTORY_HEADING, "", link, ""])
    else:
        at = history + 1
        while at < len(new_lines) and not new_lines[at].strip():
            at += 1
        new_lines.insert(at, link)

    return "\n".join(new_lines) + "\n", release_doc


def _say(message: str) -> None:
    """Print UTF-8 regardless of console code page.

    Windows consoles default to cp936 (GBK); section names like 「修复」 are outside GBK's range
    and raise UnicodeEncodeError inside a Make recipe. Writing bytes sidesteps the codec entirely.
    """
    sys.stdout.buffer.write((message + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Append a CHANGELOG entry without reading the file.")
    parser.add_argument("--file", type=Path, help="read the entry from this file (default: stdin)")
    parser.add_argument("--section", default=DEFAULT_SECTION, help=f"section heading (default {DEFAULT_SECTION})")
    parser.add_argument("--path", type=Path, default=CHANGELOG, help="changelog path (tests override this)")
    parser.add_argument("--dry-run", action="store_true", help="report the target line without writing")
    parser.add_argument(
        "--archive",
        metavar="VERSION",
        help="move the whole 未发布 section into docs/releases/<VERSION>.md (release step)",
    )
    parser.add_argument("--date", help="release date for --archive (default: today, YYYY-MM-DD)")
    parser.add_argument("--releases", type=Path, default=RELEASES, help="release archive directory")
    args = parser.parse_args(argv)

    if args.archive:
        from datetime import date as _date

        text = args.path.read_text(encoding="utf-8")
        release_date = args.date or _date.today().isoformat()
        try:
            new_text, release_doc = archive(text, args.archive, release_date)
        except ValueError as exc:
            print(f"[changelog-archive] {exc}", file=sys.stderr)
            return 1
        target = args.releases / f"{args.archive}.md"
        moved = len(release_doc.encode("utf-8"))
        if args.dry_run:
            _say(f"[changelog-archive] dry-run: would write {target} ({moved} bytes) and reset {UNRELEASED}")
            return 0
        args.releases.mkdir(parents=True, exist_ok=True)
        target.write_text(release_doc, encoding="utf-8", newline="\n")
        args.path.write_text(new_text, encoding="utf-8", newline="\n")
        try:
            shown = target.relative_to(ROOT).as_posix()
        except ValueError:
            shown = str(target)
        _say(f"[changelog-archive] wrote {shown} ({moved} bytes); {UNRELEASED} is empty now")
        return 0

    section = SECTION_ALIASES.get(args.section, args.section)
    raw = args.file.read_text(encoding="utf-8") if args.file else _read_stdin()
    try:
        entry = _normalise(raw)
    except ValueError as exc:
        print(f"[changelog-add] {exc}", file=sys.stderr)
        return 1

    text = args.path.read_text(encoding="utf-8")
    try:
        updated, line_no, created = insert(text, entry, section)
    except ValueError as exc:
        print(f"[changelog-add] {exc}", file=sys.stderr)
        return 1

    # 只报位置与体积，不回显任何正文 —— 这正是本脚本存在的意义。
    delta = len(updated.encode("utf-8")) - len(text.encode("utf-8"))
    where = f"created section ### {section}" if created else f"### {section}"
    if args.dry_run:
        _say(f"[changelog-add] dry-run: would insert at line {line_no} under {where} (+{delta} bytes)")
        return 0

    args.path.write_text(updated, encoding="utf-8", newline="\n")
    _say(f"[changelog-add] inserted at line {line_no} under {where} (+{delta} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
