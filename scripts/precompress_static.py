"""为前端构建产物生成 Brotli 预压缩副本（ADR 0220 P1）.

**为什么离线压 q11**：内容哈希命名的静态资源内容永不变化，压缩一次就够。
实测 ``index-*.js``（618 KiB）q11 需要 617 ms —— 放在请求路径上会打死单 worker
（ADR 0218），放在构建里只付一次。

**为什么不压图片 / 字体**：它们已是压缩格式，再压几乎无收益但照烧 CPU。
本脚本只处理文本类扩展名（见 ``TARGET_EXTENSIONS``）。

用法::

    python scripts/precompress_static.py <dir> [<dir> ...]
    python scripts/precompress_static.py src/cndb/static --quality 11

退出码：0 = 成功（含无可处理文件），1 = 有文件压缩失败（构建应中断）。
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

logger = logging.getLogger("precompress")

#: 值得预压缩的扩展名（文本类；已压缩格式不在此列）
TARGET_EXTENSIONS = frozenset({".js", ".css", ".svg", ".json", ".html", ".xml", ".txt", ".map"})

#: 不处理的目录（源映射 / 已压缩副本本身）
SKIP_DIRS = frozenset({"node_modules", ".git"})

#: Brotli 离线质量：11 是最高档，只在构建期付费
DEFAULT_QUALITY = 11


def iter_targets(root: Path) -> list[Path]:
    """列出需要预压缩的文件（跳过 ``.br`` 自身与不支持的类型）."""
    targets: list[Path] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix.lower() not in TARGET_EXTENSIONS:
            continue
        targets.append(path)
    return sorted(targets)


def compress_file(path: Path, *, quality: int = DEFAULT_QUALITY) -> tuple[int, int]:
    """为单个文件生成 ``<name>.br``；返回 ``(原始字节, 压缩后字节)``.

    已存在且比源文件新的 ``.br`` 直接跳过（增量构建友好）。
    """
    import brotlicffi

    target = path.with_suffix(path.suffix + ".br")
    raw = path.read_bytes()
    if target.exists() and target.stat().st_mtime >= path.stat().st_mtime:
        return len(raw), target.stat().st_size
    compressed = brotlicffi.compress(raw, quality=quality)
    target.write_bytes(compressed)
    return len(raw), len(compressed)


def precompress(root: Path, *, quality: int = DEFAULT_QUALITY) -> dict[str, int]:
    """压缩目录下所有目标文件，返回统计摘要."""
    if not root.is_dir():
        raise SystemExit(f"[precompress] 目录不存在: {root}")

    targets = iter_targets(root)
    if not targets:
        return {"files": 0, "raw_bytes": 0, "brotli_bytes": 0, "failed": 0}

    raw_total = 0
    compressed_total = 0
    failed = 0
    for path in targets:
        try:
            raw, compressed = compress_file(path, quality=quality)
            raw_total += raw
            compressed_total += compressed
        except Exception as exc:  # 单个文件失败不静默：构建必须知道
            failed += 1
            logger.error("预压缩失败 %s: %s", path, exc)

    return {
        "files": len(targets),
        "raw_bytes": raw_total,
        "brotli_bytes": compressed_total,
        "failed": failed,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="为静态资源生成 Brotli 预压缩副本")
    parser.add_argument("dirs", nargs="+", type=Path, help="要处理的目录")
    parser.add_argument("--quality", type=int, default=DEFAULT_QUALITY, help="Brotli 质量（默认 11）")
    parser.add_argument("--quiet", action="store_true", help="只输出汇总行")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.WARNING if args.quiet else logging.INFO)

    exit_code = 0
    for root in args.dirs:
        stats = precompress(root, quality=args.quality)
        if stats["files"] == 0:
            print(f"[precompress] {root}: 无可处理文件")
            continue
        ratio = (stats["brotli_bytes"] / stats["raw_bytes"] * 100) if stats["raw_bytes"] else 0.0
        print(
            f"[precompress] {root}: {stats['files']} 个文件 "
            f"{stats['raw_bytes'] / 1024:.1f} KiB → {stats['brotli_bytes'] / 1024:.1f} KiB ({ratio:.1f}%)"
            + (f"，失败 {stats['failed']} 个" if stats["failed"] else "")
        )
        if stats["failed"]:
            exit_code = 1
    return exit_code


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
