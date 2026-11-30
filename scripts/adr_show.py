"""Print the parts of one ADR that an agent actually needs, without reading the whole file.

Why this exists
---------------
``docs/adr/`` is 2.6 MB across 100 files; a single ADR runs 200–400 lines. ``docs/adr/INDEX.md``
gives one line per ADR (good for *finding* one), but once found, the agent needs three things and
almost never the rest:

  · **Status** — is this Accepted / Implemented?
  · **落地状态 / 交接** — which phases landed, what is next, known traps
  · **不变量 I#** — the cross-cutting rules that outlive the ADR

Reading a full ADR to get those costs 3–8 k tokens; this prints ~2 KB. Sections are selected by
heading keyword so the output follows whatever structure the ADR actually uses (the template has
evolved, so a fixed line range would silently drift).

Usage::

    make adr 0203                  # status + 落地状态 + 交接 + 不变量
    make adr 0203 --full           # the whole file (when you really need the design rationale)
    make adr 0203 --section 决策    # one extra section by keyword

Exit code 1 when the ADR is not found, so a wrong number fails loudly instead of printing nothing.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADR_DIR = ROOT / "docs" / "adr"

# 默认抽取的节：标题里含这些关键词的二级标题整节输出。
WANTED = ("落地状态", "交接", "不变量")
STATUS = re.compile(r"^Status:\s*(.+)$", re.MULTILINE)
RELATED = re.compile(r"^Related:\s*(.+)$", re.MULTILINE)


def find_adr(number: str) -> Path | None:
    hits = sorted(ADR_DIR.glob(f"{number}-*.md"))
    return hits[0] if hits else None


def split_sections(text: str) -> list[tuple[str, list[str]]]:
    """Split on ``## `` headings; text before the first heading is ``("", lines)``."""
    sections: list[tuple[str, list[str]]] = []
    title, body = "", []
    for line in text.splitlines():
        if line.startswith("## "):
            sections.append((title, body))
            title, body = line[3:].strip(), []
        else:
            body.append(line)
    sections.append((title, body))
    return sections


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Print the load-bearing sections of one ADR.")
    parser.add_argument("number", help="ADR number, e.g. 0203")
    parser.add_argument("--full", action="store_true", help="print the whole file")
    parser.add_argument("--brief", action="store_true", help="truncate each section to --lines lines (default 15)")
    parser.add_argument("--lines", type=int, default=15, help="lines per section in --brief mode (default 15)")
    parser.add_argument("--section", action="append", default=[], help="extra section keyword (repeatable)")
    parser.add_argument("--dir", type=Path, default=ADR_DIR, help="ADR directory (tests override this)")
    args = parser.parse_args(argv)

    path = sorted(args.dir.glob(f"{args.number}-*.md"))
    if not path:
        print(f"[adr] no ADR numbered {args.number} in {args.dir}", file=sys.stderr)
        return 1
    target = path[0]
    text = target.read_text(encoding="utf-8")

    if args.full:
        print(text, end="" if text.endswith("\n") else "\n")
        return 0

    wanted = (*WANTED, *args.section)
    status = STATUS.search(text)
    related = RELATED.search(text)

    print(f"# {target.name}")
    if status:
        print(f"Status: {status.group(1).strip()}")
    if related:
        print(f"Related: {related.group(1).strip()}")

    emitted = 0
    for title, body in split_sections(text):
        if not title or not any(word in title for word in wanted):
            continue
        # 去掉节尾多余空行，避免输出里出现成片空白
        lines = list(body)
        while lines and not lines[-1].strip():
            lines.pop()
        print(f"\n## {title}")
        if args.brief and len(lines) > args.lines:
            print("\n".join(lines[: args.lines]))
            print(f"（… 共 {len(lines)} 行，用 --full 或去掉 --brief 看完整）")
        else:
            print("\n".join(lines))
        emitted += 1

    if not emitted:
        print("\n（未找到落地状态 / 交接 / 不变量 节；用 --full 看全文）")
    print(f"\n[adr] {target.name}: {emitted} section(s), {len(text.splitlines())} lines total")
    return 0


if __name__ == "__main__":
    sys.exit(main())
