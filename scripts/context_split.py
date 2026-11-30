"""Split the glossary into per-domain shards under ``docs/context/`` (generated, never hand-edited).

Why this exists (requirement 0207 C6)
------------------------------------
``CONTEXT.md`` is ~73 KB (≈20 k tokens). An agent starting a round needs the terms for *its*
domain — documents, tables, pipeline, design — not the 125 rows covering all of them. Reading the
whole file every round burns most of the context budget before any code is looked at.

The single-source rule (AGENTS §1) forbids a second hand-maintained copy of the glossary. So the
shards here are **generated** from ``CONTEXT.md``: the glossary stays in exactly one place, the
shards are derived, and ``make adr-check``-style verification (``--check``) fails when a shard is
stale. Drift is structurally impossible; the saving is real.

Usage::

    make context-split                       # regenerate docs/context/*.md
    python scripts/context_split.py --check  # verify shards are up to date (exit 1 when stale)
    python scripts/context_split.py --stats  # show bytes / rows per domain
"""

from __future__ import annotations

import argparse
import sys
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTEXT = ROOT / "CONTEXT.md"
OUT_DIR = ROOT / "docs" / "context"

# Ordered keyword -> domain map. First match wins, so put narrow domains before broad ones.
# Matching is done against the whole glossary row (term + meaning + notes), case-insensitive.
DOMAIN_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    # Narrow domains first: `设计` / `流水线` / `分析` stay unambiguous even when a row also
    # mentions a document or a table.
    (
        "design",
        (
            "设计",
            "结构 dsl",
            "装配",
            "复用模块",
            "csg",
            "manifold",
            "几何",
            "ir",
            "cnmd",
            "shape dedup",
            "草稿",
            "预览",
        ),
    ),
    ("help", ("帮助", "提示文案")),
    ("pipeline", ("流水线", "质量", "检查动作", "检查发现", "finding", "pipeline_workflow")),
    (
        "analytics",
        (
            "分析",
            "数据源",
            "同步",
            "union",
            "join",
            "窗口",
            "凭证",
            "推送",
            "标的",
            "落表",
            "选项值集合",
            "串行请求",
            "scan scope",
            "画廊",
            "统计",
            "llm_prompt",
            "datasource",
            "推荐",
            "画廊",
            "进度",
        ),
    ),
    ("accounts", ("改密", "密码", "登录", "账号", "用户", "password")),
    (
        "documents",
        (
            "文档",
            "附件",
            "双链",
            "知识图谱",
            "模板",
            "导出",
            "导入",
            "ocr",
            "mhtml",
            "pptx",
            "word",
            "纯文本",
            "压缩包",
            "并排",
            "编号",
            "引用宽度",
            "图表",
            "vault",
            "split",
            "document",
            "links graph",
            "单元格",
            "引用修复",
            "帮助",
        ),
    ),
    (
        "tables-data",
        (
            "数据表",
            "字段",
            "视图",
            "行",
            "记录",
            "关联",
            "lookup",
            "回收站",
            "并发",
            "修改申请",
            "矩阵",
            "表分组",
            "三入口",
            "编辑中标识",
            "派生字段",
            "表头行",
            "选项截断",
            "排序索引",
            "wal",
            "所有权",
            "issue",
            "row copy",
        ),
    ),
    (
        "workspace-team",
        (
            "工作区",
            "团队",
            "成员",
            "权限",
            "角色",
            "可见性",
            "链接",
            "备份",
            "恢复",
            "落地页",
            "模块",
            "管理面",
            "三区布局",
            "主页分层",
            "首页",
            "双轨制",
            "landing order",
        ),
    ),
)

DEFAULT_DOMAIN = "platform"  # 兜底：品牌 / 构建 / 帮助 / 大模型平台 / 硬约束台账这类全局术语
GENERATED_NOTE = (
    "> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；"
    "术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。\n"
    "> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。\n"
)


def _rows() -> tuple[list[str], list[tuple[str, str]]]:
    """Return (non-glossary lines, glossary rows) from CONTEXT.md.

    A glossary row is a Markdown table line whose first cell is not ``Term`` and which is not the
    ``|---|`` separator. Non-glossary lines are everything else (title, intro, headings), kept so a
    shard can still explain what it is.
    """
    lines = CONTEXT.read_text(encoding="utf-8").splitlines()
    rows: list[tuple[str, str]] = []
    for line in lines:
        if not line.startswith("| ") or line.startswith("| Term"):
            continue
        if set(line.strip()) <= set("|-: "):
            continue
        rows.append((line, _term(line)))
    return lines, rows


def _term(row: str) -> str:
    cells = row.strip().strip("|").split("|")
    return cells[0].strip() if cells else ""


def domain_of(row: str) -> str:
    """Classify a glossary row by its **term cell only**.

    Matching the whole row was the first attempt and it mis-filed badly: the *meaning* text of
    e.g. 「复制行」 mentions 视图 and 字段, so half the table fell into tables-data (and 「晶格协同」
    landed in design because its notes mention 视图). The term is the only field whose wording
    reliably names the domain, so classification looks at that alone.
    """
    term = _term(row).lower()
    for domain, keywords in DOMAIN_RULES:
        if any(keyword.lower() in term for keyword in keywords):
            return domain
    return DEFAULT_DOMAIN


def shards() -> OrderedDict[str, list[str]]:
    """Glossary rows grouped per domain, in CONTEXT.md order."""
    _lines, rows = _rows()
    grouped: OrderedDict[str, list[str]] = OrderedDict((domain, []) for domain, _ in DOMAIN_RULES)
    for row, _term_text in rows:
        grouped.setdefault(domain_of(row), []).append(row)
    return grouped


def render(domain: str, rows: list[str]) -> str:
    header = (
        f"# 术语分片：{domain}\n\n"
        f"{GENERATED_NOTE}\n"
        f"共 {len(rows)} 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。\n\n"
        "| Term | Meaning | Notes |\n|---|---|---|\n"
    )
    return header + "\n".join(rows) + "\n"


def render_readme(grouped: OrderedDict[str, list[str]]) -> str:
    total = sum(len(rows) for rows in grouped.values())
    lines = [
        "# 术语分片索引（机器生成）",
        "",
        GENERATED_NOTE,
        "",
        "按域只加载需要的分片，不要整份读 `CONTEXT.md`（约 73 KB）。",
        "",
        "| 分片 | 术语数 | 文件 |",
        "|---|---|---|",
    ]
    for domain, rows in grouped.items():
        lines.append(f"| {domain} | {len(rows)} | [{domain}.md]({domain}.md) |")
    # 本文件在 docs/context/ 下，仓库根的 CONTEXT.md 要上两级（../../）。
    # 曾写成 ../CONTEXT.md，生成后指向不存在的 docs/CONTEXT.md。
    lines.append(f"| **合计** | **{total}** | [../../CONTEXT.md](../../CONTEXT.md) |")
    return "\n".join(lines) + "\n"


def build() -> dict[Path, str]:
    grouped = shards()
    files: dict[Path, str] = {OUT_DIR / "README.md": render_readme(grouped)}
    for domain, rows in grouped.items():
        if rows:
            files[OUT_DIR / f"{domain}.md"] = render(domain, rows)
    return files


def grep_rows(pattern: str) -> int:
    """Print only glossary rows matching ``pattern`` (case-insensitive).

    CONTEXT.md is 76 KB / 128 terms; a round needs 5–10 of them. Reading the whole file to find
    those costs ~20 k tokens, while this prints ~1 KB. Matching is done on the raw row so the
    agent can search by term, meaning, note, or ADR number alike.
    """
    grouped = shards()
    needle = pattern.casefold()
    hits: list[tuple[str, str]] = []
    for domain, rows in grouped.items():
        for row in rows:
            if needle in row.casefold():
                hits.append((domain, row))
    if not hits:
        print(f"[context-grep] 0 row(s) match '{pattern}'")
        return 1
    print("| Domain | Row |")
    print("|---|---|")
    for domain, row in hits:
        print(f"| {domain} | {row} |")
    print(f"\n[context-grep] {len(hits)} row(s) match '{pattern}'")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate per-domain glossary shards from CONTEXT.md.")
    parser.add_argument("--check", action="store_true", help="verify shards are up to date (do not write)")
    parser.add_argument("--stats", action="store_true", help="print the size per domain")
    parser.add_argument(
        "--grep", metavar="PATTERN", help="print only glossary rows matching PATTERN (case-insensitive)"
    )
    args = parser.parse_args(argv)

    if args.grep:
        return grep_rows(args.grep)

    files = build()

    if args.stats:
        for path, content in files.items():
            print(f"{path.name:<20}{len(content.splitlines()):>5} line(s){len(content.encode('utf-8')):>9} B")
        return 0

    if args.check:
        stale = [path for path, content in files.items() if not path.exists() or path.read_text("utf-8") != content]
        if stale:
            names = ", ".join(path.name for path in stale)
            print(f"[context-split] stale shard(s): {names} — run `make context-split`")
            return 1
        print(f"[context-split] up to date ({len(files)} file(s))")
        return 0

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for path, content in files.items():
        path.write_text(content, encoding="utf-8")
    print(f"[context-split] wrote {len(files)} file(s) under docs/context/")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
