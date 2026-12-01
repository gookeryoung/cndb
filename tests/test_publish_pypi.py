"""Tests for ``scripts/publish_pypi.py`` — the idempotent PyPI publish path.

Why these exist: the release workflow used to call ``uv publish --check-url`` directly, which
fails when a version is already published **with different bytes** (a moved tag, or the other
of the two release pipelines publishing a slightly different build). That broke the v0.5.9
Release job even though the version was published. These tests pin the decision table, because
getting it wrong either breaks the release again or silently masks a real mistake.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import publish_pypi


class TestFilenameParts:
    @pytest.mark.parametrize(
        ("filename", "expected"),
        [
            ("cndb-0.5.9.tar.gz", ("cndb", "0.5.9")),
            ("cndb-0.5.9-py3-none-any.whl", ("cndb", "0.5.9")),
            ("cndb-0.5.9.zip", ("cndb", "0.5.9")),
        ],
    )
    def test_parses_known_distribution_names(self, filename: str, expected: tuple[str, str]) -> None:
        assert publish_pypi.filename_parts(filename) == expected

    @pytest.mark.parametrize("filename", ["notes.txt", "cndb.tar.gz", "no-version"])
    def test_returns_none_for_unparseable_names(self, filename: str) -> None:
        assert publish_pypi.filename_parts(filename) is None


class TestPublish:
    def _write(self, tmp_path: Path, name: str, content: bytes = b"dist") -> Path:
        path = tmp_path / name
        path.write_bytes(content)
        return path

    def test_skips_file_whose_content_is_identical(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        path = self._write(tmp_path, "cndb-0.5.9.tar.gz")
        digest = publish_pypi.sha256_of(path)
        monkeypatch.setattr(publish_pypi, "remote_files", lambda *a: {path.name: digest})
        calls: list[list[Path]] = []
        monkeypatch.setattr(publish_pypi, "run_uv_publish", lambda files, url, dry_run: calls.append(files) or 0)

        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 0
        assert calls == []  # identical content: nothing to upload

    def test_keeps_published_file_when_content_differs(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        """The v0.5.9 case: version published from another commit (moved tag).

        The version *is* published, so the release must succeed — but the mismatch is
        reported rather than silently swallowed.
        """
        path = self._write(tmp_path, "cndb-0.5.9.tar.gz")
        monkeypatch.setattr(publish_pypi, "remote_files", lambda *a: {path.name: "00" * 32})
        calls: list[list[Path]] = []
        monkeypatch.setattr(publish_pypi, "run_uv_publish", lambda files, url, dry_run: calls.append(files) or 0)

        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 0
        assert calls == []
        assert "WARNING cndb-0.5.9.tar.gz" in capsys.readouterr().err

    def test_uploads_when_version_is_absent_from_the_index(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        path = self._write(tmp_path, "cndb-0.5.9.tar.gz")
        monkeypatch.setattr(publish_pypi, "remote_files", lambda *a: None)
        calls: list[list[Path]] = []
        monkeypatch.setattr(publish_pypi, "run_uv_publish", lambda files, url, dry_run: calls.append(files) or 0)

        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 0
        assert calls == [[path]]

    def test_uploads_only_the_files_missing_from_the_index(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A half-published version (wheel up, sdist missing) uploads just the missing one."""
        wheel = self._write(tmp_path, "cndb-0.5.9-py3-none-any.whl")
        sdist = self._write(tmp_path, "cndb-0.5.9.tar.gz", b"other")
        monkeypatch.setattr(publish_pypi, "remote_files", lambda *a: {wheel.name: publish_pypi.sha256_of(wheel)})
        calls: list[list[Path]] = []
        monkeypatch.setattr(publish_pypi, "run_uv_publish", lambda files, url, dry_run: calls.append(files) or 0)

        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 0
        assert calls == [[sdist]]

    def test_unparseable_filenames_are_uploaded_verbatim(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        """A file we cannot map to a version is not our call to skip — uv decides."""
        path = self._write(tmp_path, "notes.txt")
        monkeypatch.setattr(publish_pypi, "remote_files", lambda *a: {})
        calls: list[list[Path]] = []
        monkeypatch.setattr(publish_pypi, "run_uv_publish", lambda files, url, dry_run: calls.append(files) or 0)

        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 0
        assert calls == [[path]]

    def test_missing_or_empty_dist_is_a_usage_error(self, tmp_path: Path) -> None:
        assert publish_pypi.publish(tmp_path / "nope", "https://pypi.org/simple/", dry_run=True) == 2
        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 2

    def test_propagates_uv_failure(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self._write(tmp_path, "cndb-0.5.9.tar.gz")
        monkeypatch.setattr(publish_pypi, "remote_files", lambda *a: None)
        monkeypatch.setattr(publish_pypi, "run_uv_publish", lambda files, url, dry_run: 1)

        assert publish_pypi.publish(tmp_path, "https://pypi.org/simple/", dry_run=True) == 1


class TestRemoteFiles:
    def test_returns_none_when_the_version_is_unknown(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Metadata 404 (version not published yet) → caller uploads, no exception."""
        import urllib.error

        def boom(*_args: object, **_kwargs: object) -> None:
            raise urllib.error.HTTPError("u", 404, "not found", {}, None)  # type: ignore[arg-type]

        monkeypatch.setattr(publish_pypi.urllib.request, "urlopen", boom)
        assert publish_pypi.remote_files("cndb", "0.0.0") is None

    def test_maps_filenames_to_digests(self, monkeypatch: pytest.MonkeyPatch) -> None:
        payload = {
            "urls": [
                {"filename": "cndb-0.5.9.tar.gz", "digests": {"sha256": "aa"}},
                {"filename": "cndb-0.5.9-py3-none-any.whl", "digests": {"sha256": "bb"}},
                {"filename": "broken"},  # missing digest is skipped, not an error
            ]
        }

        class _Response:
            def __enter__(self) -> _Response:
                return self

            def __exit__(self, *_exc: object) -> None:
                return None

            def read(self, *_args: object) -> bytes:
                import json

                return json.dumps(payload).encode()

        monkeypatch.setattr(publish_pypi.urllib.request, "urlopen", lambda *a, **k: _Response())
        assert publish_pypi.remote_files("cndb", "0.5.9") == {
            "cndb-0.5.9.tar.gz": "aa",
            "cndb-0.5.9-py3-none-any.whl": "bb",
        }
