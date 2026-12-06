"""依赖声明口径门禁测试（H78 / ADR 0225 I2）.

覆盖 `scripts/check_deps_policy.py` 的两条判定：重复包名、旧 OS 关键词。
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import check_deps_policy  # noqa: E402

_BASE = """[project]
name = "demo"
version = "0.1.0"
dependencies = [
{body}
]
"""


def _toml(*lines: str) -> str:
    return _BASE.format(body="\n".join(f'    "{line}",' for line in lines))


class TestDuplicatePackage:
    def test_single_line_per_package_passes(self) -> None:
        text = _toml("fastapi>=0.115.0,<0.126.0", "pydantic>=2.14.0,<3.0.0")
        assert check_deps_policy.check_dependency_lines(text) == []

    def test_marker_split_lines_fail(self) -> None:
        """**核心回归**：Win7 时代的老写法必须被拒。"""
        text = _toml(
            "fastapi>=0.115.0,<0.126.0; sys_platform == 'win32'",
            "fastapi>=0.115.0; sys_platform != 'win32'",
        )
        errors = check_deps_policy.check_dependency_lines(text)
        assert len(errors) == 1
        assert "fastapi" in errors[0]
        assert "H78" in errors[0]

    def test_name_normalization(self) -> None:
        """PEP 503：`Foo_Bar` 与 `foo-bar` 是同一个包。"""
        text = _toml("Foo_Bar>=1.0", "foo-bar>=1.0")
        errors = check_deps_policy.check_dependency_lines(text)
        assert len(errors) == 1

    def test_three_occurrences_report_twice(self) -> None:
        text = _toml("x>=1", "x>=2", "x>=3")
        assert len(check_deps_policy.check_dependency_lines(text)) == 2

    def test_extras_do_not_confuse_name_extraction(self) -> None:
        text = _toml("python-jose[cryptography]>=3.3.0", "uvicorn[standard]>=0.34.0")
        assert check_deps_policy.check_dependency_lines(text) == []


class TestLegacyOsMentions:
    def test_clean_file_passes(self) -> None:
        assert check_deps_policy.check_legacy_os_mentions("# 依赖版本口径\ndependencies = []\n") == []

    def test_win7_in_comment_fails(self) -> None:
        errors = check_deps_policy.check_legacy_os_mentions("# Win7 兼容上限\n")
        assert len(errors) == 1
        assert "Win7" in errors[0]

    def test_variants_are_caught(self) -> None:
        for variant in ("Win8", "Windows 7", "windows 8.1", "WIN7"):
            errors = check_deps_policy.check_legacy_os_mentions(f"# {variant}\n")
            assert errors, f"{variant} 应被检出"

    def test_win10_and_win11_are_allowed(self) -> None:
        """Win10/11 仍受支持，不应误报。"""
        assert check_deps_policy.check_legacy_os_mentions("# Windows 10+ / Windows 11\n") == []

    def test_lineno_is_reported(self) -> None:
        errors = check_deps_policy.check_legacy_os_mentions("# a\n# b\n# Win7\n")
        assert "3" in errors[0]


class TestRealRepo:
    def test_repo_pyproject_is_clean(self) -> None:
        """真实仓库必须通过 —— 这条是防回流的实际守卫。"""
        assert check_deps_policy.check() == []

    def test_main_returns_zero(self) -> None:
        assert check_deps_policy.main([]) == 0
