"""Extract ``## description`` comments from the Makefile and print ``make help`` output.

Usage::

    python scripts/help.py Makefile [other .mk ...]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

_TARGET = re.compile(r"^([a-zA-Z][\w -]*):.*?##\s*(.*)")
_SECTION = re.compile(r"^# ── (.+?) ─+\s*$")


def collect(makefiles: list[str]) -> list[tuple[str, str, str]]:
    """Collect ``(section, target, description)`` in file order.

    The flat list used to print ~50 targets with no hierarchy, which made the daily loop
    (``preflight`` / ``go`` / ``pre-push``) indistinguishable from release and ops tooling.
    Grouping follows the ``# ── Section ──`` headers already in the Makefile, so it adds no
    second source of truth.
    """
    entries: list[tuple[str, str, str]] = []
    section = "General"
    for name in makefiles:
        for line in Path(name).read_text(encoding="utf-8").splitlines():
            heading = _SECTION.match(line)
            if heading:
                section = heading.group(1).strip()
                continue
            match = _TARGET.match(line)
            if match:
                entries.append((section, match.group(1), match.group(2).strip()))
    return entries


def main(argv: list[str]) -> int:
    # Follow the terminal encoding (cp936 on Windows) so output is never mojibake
    sys.stdout.reconfigure(errors="replace")
    entries = collect(argv or ["Makefile"])
    width = max((len(name) for _, name, _ in entries), default=0)
    current = None
    for section, name, description in entries:
        if section != current:
            print(f"\n[{section}]")
            current = section
        print(f"  {name:<{width}}  {description}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
