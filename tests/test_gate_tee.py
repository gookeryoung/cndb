"""gate_tee 的失败摘要规则（纯函数，不跑子进程）.

为什么要单测：这个脚本的存在意义是「门禁红了不必重跑第二次」，而它能成立的前提是
失败摘要真的抽出了「哪个文件 / 哪条断言 / 哪个类型错误」。抽错或抽空，脚本就会退化成
一个只会说「失败了」的包装器 —— 那和直接用 tail 截断没有区别。
"""

from __future__ import annotations

import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import gate_tee  # noqa: E402

VITEST_FAILURE = """
 RUN  v5.0.3 F:/Dev/cndb/frontend

 ❯ |dom| src/layouts/MainLayout.test.tsx (110 tests | 7 failed) 49510ms
   × 移动端一级模块维持在页签行全量渲染 512ms
 FAIL  |dom| src/layouts/MainLayout.test.tsx > MainLayout 模块门控 > 仅勾选文档回落到文档页
 ❯ src/layouts/MainLayout.test.tsx:1116:15
 Test Files  1 failed | 301 passed (305)
      Tests  7 failed | 3845 passed (3857)
[ELIFECYCLE] Command failed with exit code 1.
"""

TSC_FAILURE = """
src/pages/home/HomeLanding.tsx(42,7): error TS2322: Type 'string' is not assignable to type 'number'.
"""


def test_digest_picks_failing_files_and_summary() -> None:
    digest = gate_tee.failure_digest(VITEST_FAILURE)
    joined = "\n".join(digest)
    assert "FAIL  |dom| src/layouts/MainLayout.test.tsx" in joined
    assert "移动端一级模块维持在页签行全量渲染" in joined
    assert "1 failed | 301 passed" in joined
    assert "ELIFECYCLE" in joined
    # 进度行 / 空行不进摘要
    assert "RUN  v5.0.3" not in joined


def test_digest_picks_type_errors() -> None:
    digest = gate_tee.failure_digest(TSC_FAILURE)
    assert any("error TS2322" in line for line in digest)


def test_digest_dedupes_and_caps() -> None:
    noisy = "\n".join("FAIL  |dom| same.tsx > 用例" for _ in range(3))
    assert len(gate_tee.failure_digest(noisy)) == 1

    many = "\n".join(f"FAIL  |dom| file{i}.tsx > 用例" for i in range(30))
    digest = gate_tee.failure_digest(many)
    assert len(digest) == gate_tee.DIGEST_LIMIT + 1  # 12 行 + 「另有 N 行」提示
    assert digest[-1].startswith("... 18 more line(s)")


def test_digest_is_empty_for_a_green_run() -> None:
    assert gate_tee.failure_digest("Test Files  305 passed (305)\n     Tests  3857 passed (3857)\n") == []
