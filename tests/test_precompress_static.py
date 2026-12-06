"""静态资源预压缩脚本（ADR 0220 P1）.

**为什么值得为构建脚本写测试**：它是「`.br` 产物存在」的唯一保证。脚本静默失败
（比如忘了加某个扩展名）时，线上表现为「Brotli 没生效」而不是报错 —— 这种
无声退化只能靠测试挡住。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import precompress_static


class TestIterTargets:
    def test_only_text_extensions(self, tmp_path: Path) -> None:
        (tmp_path / "a.js").write_text("x")
        (tmp_path / "b.css").write_text("x")
        (tmp_path / "c.svg").write_text("<svg/>")
        (tmp_path / "d.png").write_bytes(b"\x89PNG")
        (tmp_path / "e.woff2").write_bytes(b"wOF2")
        (tmp_path / "f.pdf").write_bytes(b"%PDF")

        names = {p.name for p in precompress_static.iter_targets(tmp_path)}
        assert names == {"a.js", "b.css", "c.svg"}

    def test_skips_existing_br_files(self, tmp_path: Path) -> None:
        """`.br` 自身不该被再压一层（否则每次构建都会产生 .br.br）。"""
        (tmp_path / "a.js").write_text("x")
        (tmp_path / "a.js.br").write_bytes(b"\x1b")
        # .br 不在 TARGET_EXTENSIONS 里，天然被排除
        assert [p.name for p in precompress_static.iter_targets(tmp_path)] == ["a.js"]

    def test_case_insensitive_extension(self, tmp_path: Path) -> None:
        (tmp_path / "a.JS").write_text("x")
        assert [p.name for p in precompress_static.iter_targets(tmp_path)] == ["a.JS"]

    def test_nested_directories_included(self, tmp_path: Path) -> None:
        nested = tmp_path / "assets" / "chunks"
        nested.mkdir(parents=True)
        (nested / "x.js").write_text("x")
        assert [p.name for p in precompress_static.iter_targets(tmp_path)] == ["x.js"]


class TestPrecompress:
    def test_creates_br_file(self, tmp_path: Path) -> None:
        import brotlicffi

        source = tmp_path / "a.js"
        source.write_text("console.log('x');" * 200)
        stats = precompress_static.precompress(tmp_path)

        target = tmp_path / "a.js.br"
        assert target.is_file()
        assert brotlicffi.decompress(target.read_bytes()) == source.read_bytes()
        assert stats["files"] == 1
        assert stats["brotli_bytes"] < stats["raw_bytes"]

    def test_missing_dir_exits(self, tmp_path: Path) -> None:
        with pytest.raises(SystemExit):
            precompress_static.precompress(tmp_path / "nope")

    def test_empty_dir_reports_zero(self, tmp_path: Path) -> None:
        stats = precompress_static.precompress(tmp_path)
        assert stats == {"files": 0, "raw_bytes": 0, "brotli_bytes": 0, "failed": 0}

    def test_incremental_skips_fresh_br(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        """已有且不比源文件旧的 `.br` 直接跳过 —— 构建不止跑一次。"""
        source = tmp_path / "a.js"
        source.write_text("x" * 100)
        precompress_static.precompress(tmp_path)

        calls = {"n": 0}
        real_compress = precompress_static.compress_file

        def counting(*args, **kwargs):
            calls["n"] += 1
            return real_compress(*args, **kwargs)

        monkeypatch.setattr(precompress_static, "compress_file", counting)
        precompress_static.precompress(tmp_path)
        # compress_file 仍被调用（判断在它内部），但不该重新压缩
        assert calls["n"] == 1

    def test_compress_failure_counts(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        """单文件失败要计数并计入退出码，不能静默跳过."""
        (tmp_path / "a.js").write_text("x")

        def boom(_path, **_kwargs):
            raise RuntimeError("压缩炸了")

        monkeypatch.setattr(precompress_static, "compress_file", boom)
        stats = precompress_static.precompress(tmp_path)
        assert stats["failed"] == 1

    def test_quality_is_applied(self, tmp_path: Path) -> None:
        """不同质量产出不同字节，证明 quality 参数真的传下去了。"""
        source = tmp_path / "a.js"
        source.write_text("var a = 1;\n" * 500)
        low = precompress_static.precompress(tmp_path, quality=1)
        target = tmp_path / "a.js.br"
        target.unlink()
        high = precompress_static.precompress(tmp_path, quality=11)
        assert high["brotli_bytes"] < low["brotli_bytes"]


class TestMain:
    def test_returns_zero_on_success(self, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
        (tmp_path / "a.js").write_text("x" * 100)
        assert precompress_static.main([str(tmp_path)]) == 0
        assert "precompress" in capsys.readouterr().out

    def test_returns_one_on_failure(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        (tmp_path / "a.js").write_text("x" * 100)

        def boom(_path, **_kwargs):
            raise RuntimeError("压缩炸了")

        monkeypatch.setattr(precompress_static, "compress_file", boom)
        assert precompress_static.main([str(tmp_path)]) == 1

    def test_missing_dir_propagates(self, tmp_path: Path) -> None:
        with pytest.raises(SystemExit):
            precompress_static.main([str(tmp_path / "missing")])
