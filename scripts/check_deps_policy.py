"""依赖声明口径校验（H78 / ADR 0225 I2）.

**为什么需要这条门禁**：`pyproject.toml` 曾长期用「同一包双行 + `sys_platform` marker」
表达 Windows 专用版本上限（例如 `fastapi>=0.115,<0.126; win32` 与 `fastapi>=0.115; !=win32`
各一行）。这个写法一旦存在就会自我延续：想升版时必须同时改两行、且两个 marker 必须互斥，
而 CR 很难看出漏改。ADR 0225 把它清理干净后，用本脚本防止回流。

判定规则（两条）：

1. **同一包名不得出现多行**（marker 分流就是多行）。唯一例外是包名列表里出现
   extras 导致的合法重复（如 `python-jose[cryptography]` 与 `python-jose`）—— 本项目不这么写，
   因此不做例外。
2. **不得出现旧 OS 版本专用的注释**：`Win7` / `Win8` / `Win8.1`（大小写不敏感）。
   允许出现在 `docs/` 下描述历史，但 `pyproject.toml` 里不该再有。

H79（支持矩阵三处一致）不在本脚本内做：它已由 `scripts/check_docs_quality.py` 的
`doc-support-matrix` 规则自动判定（ADR 0231 D7 / H97-H101），三处的次版本集合必须相等；
旧口径「`make check-docs` + 人工 CR」自 ADR 0231 P1 起作废。
"""

from __future__ import annotations

import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PYPROJECT = ROOT / "pyproject.toml"

#: 旧 OS 版本关键词：出现在 pyproject.toml 的任何位置都视为回流
_LEGACY_OS_RE = re.compile(r"\bwin(?:dows)?\s*(?:7|8(?:\.1)?)\b", re.IGNORECASE)

#: 依赖名提取：取字符串开头的包名（忽略 extras / 版本约束 / marker）
_REQ_NAME_RE = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)")


def _normalize(name: str) -> str:
    """PEP 503 归一化：大小写与 `-`/`_`/`.` 等价."""
    return re.sub(r"[-_.]+", "-", name).lower()


def check_dependency_lines(text: str) -> list[str]:
    """校验 ``[project].dependencies`` 中无重复包名（H78 第 1 条）.

    返回错误信息列表；空列表表示通过。
    """
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as exc:  # pragma: no cover - 语法错由别的门禁抓
        return [f"pyproject.toml 解析失败：{exc}"]

    deps = data.get("project", {}).get("dependencies", [])
    if not isinstance(deps, list):
        return ["[project].dependencies 不是列表"]

    seen: dict[str, int] = {}
    errors: list[str] = []
    for idx, raw in enumerate(deps):
        if not isinstance(raw, str):  # pragma: no cover - 防御
            continue
        m = _REQ_NAME_RE.match(raw)
        if not m:
            continue
        name = _normalize(m.group(1))
        if name in seen:
            errors.append(
                f"依赖 '{name}' 出现多行（第 {seen[name] + 1} 行与第 {idx + 1} 项）："
                "H78 要求每个依赖只声明一行，平台差异应来自真实差异而非 marker 分流"
            )
        else:
            seen[name] = idx
    return errors


def check_legacy_os_mentions(text: str) -> list[str]:
    """校验 `pyproject.toml` 中无 Win7 / Win8 字样（H78 第 2 条）."""
    errors: list[str] = []
    for lineno, line in enumerate(text.splitlines(), start=1):
        # 允许 `# ADR 0225` 之类的溯源注释提到历史，但不得出现 OS 关键词本身
        for m in _LEGACY_OS_RE.finditer(line):
            errors.append(
                f"pyproject.toml:{lineno} 出现旧 OS 关键词 '{m.group(0)}'："
                "Win7/8 已不再支持（ADR 0225），依赖注释里也不应再提"
            )
    return errors


def check(pyproject: Path = PYPROJECT) -> list[str]:
    """跑全部检查；返回错误列表（空 = 通过）."""
    if not pyproject.is_file():  # pragma: no cover - 仓库必存在
        return [f"未找到 {pyproject}"]
    text = pyproject.read_text(encoding="utf-8")
    return [*check_dependency_lines(text), *check_legacy_os_mentions(text)]


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Verify dependency declarations (H78 / ADR 0225 I2).")
    parser.add_argument("--root", type=Path, default=ROOT, help="repository root (for tests)")
    args = parser.parse_args(argv)

    pyproject = args.root / "pyproject.toml"
    errors = check(pyproject)
    print(f"[check-deps-policy] {pyproject}")
    for err in errors:
        print(f"  error: {err}")
    print(f"[check-deps-policy] {len(errors)} error, 0 warning")
    return 1 if errors else 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
