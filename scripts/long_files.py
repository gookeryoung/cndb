"""列出全仓超长源码文件（行数快照），供 `make long-files` 按需查看。

为什么要有它
------------
`.agents/backlog.md` 曾手工维护一份「>500 行文件完整清单」。那份清单必然腐烂：它没有
门禁保护、靠人肉刷新，实测 2026-11-05 的快照到 2026-11-30 已全面失真——后端 4/5 抽查
行数偏差 2%~57%，前端 37 条**路径全部缺 `frontend/` 前缀**（文件都在，但按清单里的路径
一个都找不到）。所以清单本身删除，改为按需生成的命令。

口径
----
- 后端：`src/cndb/**/*.py`，跳过 `alembic/versions/`（迁移是历史快照，不拆）。
- 前端：`frontend/src/**/*.{ts,tsx}`，跳过 `*.test.*` / `*.d.ts`（测试与被生成的声明不算复杂度）。
- 只统计物理行数（`splitlines`），不做「有效代码行」推断——这里要的是「这文件有多难读」，
  空行和注释同样计入阅读成本。

用法::

    make long-files                 # 默认阈值 500 行
    make long-files MIN=800         # 只看更长的
    python scripts/long_files.py --min 800 --top 20
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# (根目录, 后缀集合, 需要跳过的路径片段)
SCOPES: list[tuple[str, tuple[str, ...], tuple[str, ...]]] = [
    ("src/cndb", (".py",), ("/alembic/versions/", "__pycache__")),
    ("frontend/src", (".ts", ".tsx"), ("__tests__", ".test.", ".d.ts", "/test/")),
]


def _line_count(path: Path) -> int:
    try:
        return len(path.read_text(encoding="utf-8", errors="replace").splitlines())
    except OSError:
        return 0


def collect(min_lines: int) -> list[tuple[int, str]]:
    rows: list[tuple[int, str]] = []
    for base, suffixes, skips in SCOPES:
        root = ROOT / base
        if not root.is_dir():
            continue
        for path in root.rglob("*"):
            if not path.is_file() or path.suffix not in suffixes:
                continue
            posix = "/" + path.as_posix()
            if any(token in posix for token in skips):
                continue
            lines = _line_count(path)
            if lines >= min_lines:
                rows.append((lines, path.relative_to(ROOT).as_posix()))
    rows.sort(reverse=True)
    return rows


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="List source files above a line-count threshold.")
    parser.add_argument("--min", type=int, default=500, help="line threshold (default 500)")
    parser.add_argument("--top", type=int, default=0, help="only print the N longest (0 = all)")
    args = parser.parse_args(argv)

    rows = collect(args.min)
    # 摘要必须报「全量」，再截断展示行——否则 `--top 1` 会让人误以为只有 1 个超长文件。
    total = len(rows)
    backend = sum(1 for _, p in rows if p.startswith("src/"))
    frontend = total - backend
    if args.top:
        rows = rows[: args.top]

    print(f"[long-files] >= {args.min} lines: {total} file(s) (backend {backend} / frontend {frontend})")
    if args.top and total > len(rows):
        print(f"（只显示前 {len(rows)} 个，去掉 --top 看全部）")
    print()
    for lines, path in rows:
        print(f"{lines:6d}  {path}")
    if not rows:
        print("（没有超过阈值的文件）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
