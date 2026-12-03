"""预取 fspack 运行时 tarball（GitHub Actions 专用）.

背景：fspack 把 python-build-standalone 的下载基址硬编码为阿里云 GitHub 镜像
（``mirrors.aliyun.com/github/releases/...``）。GitHub 托管 runner 在海外，该镜像
实测会长时间卡在下载：v0.5.10 的两个打包 job 分别在 ``fspack b`` 的运行时下载
阶段卡了 23 / 26 分钟后撞上 job 超时，而同一 tarball 从官方 GitHub Release 下载
在 runner 上只需数十秒。

本脚本按 fspack 自身的版本解析与缓存布局，把构建所需 tarball 预先从官方
Release 下载到 fspack 缓存目录；随后 ``fspack b`` 命中缓存，不再走镜像。
fspack 若无缓存仍会按原逻辑下载，不改动其行为。
"""

from __future__ import annotations

import argparse
import contextlib
import sys
from pathlib import Path

from fspack.config.cache import cache_root, standalone_cache_dir
from fspack.config.versions import KNOWN_STANDALONE_VERSIONS, resolve_py_version
from fspack.packaging.net import Downloader
from fspack.packaging.runtime import STANDALONE_RELEASE_TAG
from fspack.packaging.runtime.urls import standalone_tarball_name
from fspack.platform import Platform

PROJECT_DIR = Path(__file__).resolve().parents[1]
GITHUB_RELEASES = "https://github.com/astral-sh/python-build-standalone/releases/download"


def _standalone_version(target: Platform) -> str:
    """按 fspack 的版本解析规则取目标平台同 minor 的 standalone 版本."""
    py_version = resolve_py_version(PROJECT_DIR, None, None, target=target)
    minor_key = ".".join(py_version.split(".")[:2])
    return KNOWN_STANDALONE_VERSIONS.get(minor_key, py_version)


def _configure_stdio() -> None:
    """把 stdout/stderr 固定为 UTF-8，避免中文日志在非 UTF-8 控制台上崩溃.

    Windows runner 的控制台编码可能是 cp1252 / cp437，打印中文会抛
    ``UnicodeEncodeError`` 直接把 job 打挂；``errors="replace"`` 兜住不可
    重配或重配失败的流（如管道被替换的特殊对象）。
    """
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is None:
            continue
        with contextlib.suppress(ValueError, OSError):
            reconfigure(encoding="utf-8", errors="replace")


def _fetch(url: str, dest: Path) -> None:
    if dest.is_file() and dest.stat().st_size:
        print(f"[prefetch] 已缓存，跳过下载: {dest}")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    print(f"[prefetch] 下载 {url}")
    Downloader(timeout=180).download(url, dest, label=dest.name)
    print(f"[prefetch] 完成 {dest} ({dest.stat().st_size} 字节)")


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=["linux", "windows"], required=True)
    ns = parser.parse_args(argv)

    if ns.target == "linux":
        version = _standalone_version(Platform.LINUX)
        name = standalone_tarball_name(version, STANDALONE_RELEASE_TAG)
        dest = standalone_cache_dir() / name
    else:
        # Windows embed 版不含 tkinter，fspack 会从 Windows standalone tarball
        # 提取 tkinter 组件，缓存在 <cache_root>/standalone-windows。
        version = _standalone_version(Platform.WINDOWS)
        name = standalone_tarball_name(version, STANDALONE_RELEASE_TAG, windows=True)
        dest = cache_root() / "standalone-windows" / name

    _fetch(f"{GITHUB_RELEASES}/{STANDALONE_RELEASE_TAG}/{name}", dest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
