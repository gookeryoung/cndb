"""Tests for ``scripts/prefetch_fspack_runtime.py`` — CI runtime prefetch.

Why these exist: fspack hardcodes the Aliyun GitHub mirror as the base URL for
python-build-standalone. On overseas GitHub runners that mirror stalls (v0.5.10
pack jobs timed out after 23/26 minutes), so the release workflow pre-downloads
the tarball from the official GitHub Release into fspack's own cache directory.
These tests pin the cache location/filename contract so the prefetch actually
lands where ``fspack b`` looks, otherwise the build silently falls back to the
slow mirror again.
"""

from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import prefetch_fspack_runtime as prefetch
from fspack.config.versions import KNOWN_STANDALONE_VERSIONS
from fspack.packaging.runtime import STANDALONE_RELEASE_TAG
from fspack.platform import Platform


@pytest.fixture()
def fetched(monkeypatch):
    calls: list[tuple[str, Path]] = []
    monkeypatch.setattr(prefetch, "_fetch", lambda url, dest: calls.append((url, dest)))
    return calls


def test_standalone_version_follows_fspack_mapping() -> None:
    minor = (prefetch.PROJECT_DIR / ".python-version").read_text().strip()
    assert prefetch._standalone_version(Platform.LINUX) == KNOWN_STANDALONE_VERSIONS[minor]
    # Windows embed 与 standalone 取同一 minor 的最新 standalone 补丁版本
    assert prefetch._standalone_version(Platform.WINDOWS) == KNOWN_STANDALONE_VERSIONS[minor]


def test_linux_target_lands_in_standalone_cache(fetched, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(prefetch, "standalone_cache_dir", lambda: tmp_path / "standalone")

    assert prefetch.main(["--target", "linux"]) == 0

    url, dest = fetched[0]
    assert dest.parent == tmp_path / "standalone"
    assert dest.name == (
        f"cpython-{prefetch._standalone_version(Platform.LINUX)}+"
        f"{STANDALONE_RELEASE_TAG}-x86_64-unknown-linux-gnu-install_only.tar.gz"
    )
    assert url == f"{prefetch.GITHUB_RELEASES}/{STANDALONE_RELEASE_TAG}/{dest.name}"


def test_windows_target_uses_tkinter_tarball_cache(fetched, monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(prefetch, "cache_root", lambda: tmp_path)

    assert prefetch.main(["--target", "windows"]) == 0

    url, dest = fetched[0]
    assert dest.parent == tmp_path / "standalone-windows"
    assert dest.name == (
        f"cpython-{prefetch._standalone_version(Platform.WINDOWS)}+"
        f"{STANDALONE_RELEASE_TAG}-x86_64-pc-windows-msvc-install_only.tar.gz"
    )
    assert url == f"{prefetch.GITHUB_RELEASES}/{STANDALONE_RELEASE_TAG}/{dest.name}"


def test_fetch_skips_existing_archive(tmp_path, monkeypatch) -> None:
    dest = tmp_path / "runtime.tar.gz"
    dest.write_bytes(b"cached")
    monkeypatch.setattr(prefetch, "Downloader", lambda **_: pytest.fail("缓存命中时不应下载"))

    prefetch._fetch("https://example.invalid/runtime.tar.gz", dest)


def test_non_utf8_console_does_not_crash(tmp_path, monkeypatch) -> None:
    """Windows runner 控制台默认非 UTF-8，中文日志不能把 CI 打挂."""
    dest = tmp_path / "runtime.tar.gz"
    dest.write_bytes(b"cached")
    raw = io.BytesIO()
    stream = io.TextIOWrapper(raw, encoding="cp1252", errors="strict")
    monkeypatch.setattr(sys, "stdout", stream)

    prefetch._configure_stdio()
    prefetch._fetch("https://example.invalid/runtime.tar.gz", dest)
    stream.flush()

    assert "已缓存".encode() in raw.getvalue()
    stream.detach()


def test_fetch_downloads_missing_archive(tmp_path, monkeypatch) -> None:
    dest = tmp_path / "nested" / "runtime.tar.gz"

    class _FakeDownloader:
        def __init__(self, *, timeout: int) -> None:
            self.timeout = timeout

        def download(self, url: str, dest: Path, *, stage=None, label: str = "") -> None:
            dest.write_bytes(b"downloaded")

    monkeypatch.setattr(prefetch, "Downloader", _FakeDownloader)

    prefetch._fetch("https://example.invalid/runtime.tar.gz", dest)

    assert dest.read_bytes() == b"downloaded"
