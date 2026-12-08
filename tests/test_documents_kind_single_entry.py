"""H76：体裁判定单一入口（ADR 0203 I1）的结构守卫.

``kinds.kind_of()`` 是 ``content_type`` → kind 的唯一映射。凡是要按「是不是白板 /
是不是流程图 / 是不是原件」分流的地方都必须问 kind，而不是写裸
``content_type == "scene"``——每加一个新体裁都要把所有比较式改一遍，漏一处就是
跨体裁互相覆盖（真实事故：导入同名 Markdown 把流程图正文换成文本，
``services/importers/importer.py`` 当时只比较了 ``scene``）。

用 ``ast`` 而不是正则扫描：注释与文档字符串里出现 ``content_type == "…"`` 只是
在描述规则，不是违规（``kinds.py`` 的模块 docstring 就写着这条禁令）。

白名单只允许「原件族内部按具体格式分流」这类判断：新增体裁判定时它们本就不需要
改，因此也谈不上漏改。
"""

from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "cndb"

#: 允许保留裸比较的文件 → 理由。键是相对 ``src/cndb`` 的 POSIX 路径。
ALLOWED: dict[str, str] = {
    # 原件预览：按具体文件格式（xlsx / word）选预览器，不涉及体裁演进
    "plugins/documents/services/preview/office.py": "原件预览按具体格式选渲染器",
    "plugins/documents/services/preview/pptx_pdf.py": "PPTX/PDF 预览与转换互斥判定",
    "plugins/documents/services/preview/docx_pdf.py": "原件预览按具体格式选渲染器（word 的 PDF 判定入口）",
    # 导入器：PPTX 需要转换后补跑 slides，属于具体格式的后续动作
    "plugins/documents/services/importers/importer.py": "PPTX 导入后的 slides 补跑",
    "plugins/documents/services/importers/reader.py": "图片内联只针对 IMAGE 格式",
    # 原件下载端点：PDF / MHTML / PPTX 各自一个专用端点，路径本身已确定格式
    "plugins/documents/routers/documents.py": "原件下载端点内联判定目标格式",
    # 流水线检查只扫 Markdown：这是业务范围声明，不是体裁判定
    "plugins/pipeline/services/checks/base.py": "流水线检查的业务范围就是 Markdown",
}


def _is_content_type(node: ast.expr) -> bool:
    return (isinstance(node, ast.Attribute) and node.attr == "content_type") or (
        isinstance(node, ast.Name) and node.id == "content_type"
    )


def _is_none(node: ast.expr) -> bool:
    return isinstance(node, ast.Constant) and node.value is None


def _bare_comparisons() -> list[tuple[str, int, str]]:
    """返回 ``(相对路径, 行号, 源码行)``：源码里所有直接比较 content_type 的位置."""
    hits: list[tuple[str, int, str]] = []
    for path in sorted(SRC.rglob("*.py")):
        rel = path.relative_to(SRC).as_posix()
        source = path.read_text(encoding="utf-8")
        lines = source.splitlines()
        for node in ast.walk(ast.parse(source)):
            if not isinstance(node, ast.Compare):
                continue
            # 只关心「按体裁分流」：``is None`` 之类的空值判断与体裁无关。
            if not any(isinstance(op, (ast.Eq, ast.NotEq)) for op in node.ops):
                continue
            operands = [node.left, *node.comparators]
            if not any(_is_content_type(item) for item in operands):
                continue
            if any(_is_none(item) for item in operands):
                continue
            lineno = node.lineno
            text = lines[lineno - 1].strip() if lineno <= len(lines) else ""
            hits.append((rel, lineno, text))
    return hits


class TestKindSingleEntry:
    def test_only_allowlisted_files_compare_content_type_directly(self) -> None:
        offenders = [(rel, lineno, line) for rel, lineno, line in _bare_comparisons() if rel not in ALLOWED]
        assert not offenders, (
            "以下位置直接比较了 content_type（H76 / ADR 0203 I1 要求走 kinds.kind_of）：\n"
            + "\n".join(f"  {rel}:{lineno}  {line}" for rel, lineno, line in offenders)
        )

    def test_allowlist_has_no_stale_entries(self) -> None:
        """白名单里的文件必须仍然存在且仍然有裸比较，否则是过期条目（会掩盖新违规）."""
        live = {rel for rel, _, _ in _bare_comparisons()}
        stale = sorted(set(ALLOWED) - live)
        assert not stale, f"白名单里这些文件已不存在或已无裸比较，请删掉：{stale}"
