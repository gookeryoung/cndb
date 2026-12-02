"""工作区全量备份：旧备份里已移除的设计数据（ADR 0211 D5 / C4）.

覆盖：
- 新导出不再写 ``designs[]`` / ``library_refs[]``，版本号不变；
- 旧备份（v11 / v13 / v14 口径）含 ``designs[]`` / ``library_refs[]`` 时导入成功：
  跳过设计数据、在 ``errors`` 里给出可见提示，其它数据（表 / 文档 / 流水线）不受影响；
- 不含两键的旧备份导入时提示为空。
"""

from __future__ import annotations

import io
import json
from pathlib import Path

from fastapi.testclient import TestClient

WS = "/api/v1/workspaces"


def _new_workspace(client: TestClient, headers: dict[str, str], name: str) -> int:
    r = client.post(WS, json={"name": name}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _export_archive(client: TestClient, headers: dict[str, str], wid: int) -> bytes:
    r = client.get(f"{WS}/{wid}/export/archive", headers=headers)
    assert r.status_code == 200, r.text
    return r.content


def _read_backup(raw: bytes) -> dict:
    import tarfile

    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tar:
        member = next(m for m in tar.getmembers() if m.name.endswith("backup.json"))
        return json.loads(tar.extractfile(member).read().decode())


class TestExportNoDesignKeys:
    def test_new_export_has_no_design_keys(self, client, auth_headers, db, tmp_path: Path):
        wid = _new_workspace(client, auth_headers, "设计键下线")

        raw = _export_archive(client, auth_headers, wid)
        archive_file = tmp_path / "d.tar.gz"
        archive_file.write_bytes(raw)
        from cndb.plugins.workspaces.services.workspace_backup import parse_workspace_archive

        archive = parse_workspace_archive(archive_file)
        try:
            backup = archive.backup
            assert "designs" not in backup
            assert "library_refs" not in backup
            assert backup["version"] == "17", "版本号不变，旧程序按缺键容忍"
            assert "designs" not in archive.manifest["stats"]
            assert "library_refs" not in archive.manifest["stats"]
        finally:
            archive.cleanup()


class TestLegacyBackupWithDesigns:
    def test_legacy_designs_skipped_with_notice(self, client, auth_headers, db):
        """旧备份含 designs[]：导入成功、跳过并给提示，其余内容照常导入."""
        source = _new_workspace(client, auth_headers, "旧备份源")
        raw = _export_archive(client, auth_headers, source)
        backup = _read_backup(raw)
        # 伪造 v11 / v13 / v14 口径：旧备份带 designs[] 与 library_refs[]
        backup["designs"] = [
            {"title": "法兰板", "content": "box(size = [10, 10, 10])", "versions": []},
            {"title": "四轮小车", "content": "box(size = [1, 1, 1])", "versions": []},
        ]
        backup["library_refs"] = [{"module_key": "m-1", "version_number": 1, "content_hash": "x"}]
        backup["version"] = "14"

        target = _new_workspace(client, auth_headers, "旧备份目标")
        r = client.post(f"{WS}/{target}/import", json={"json_data": backup}, headers=auth_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["errors"], "被跳过的设计必须在导入结果里可见"
        assert any("已移除设计模块" in msg and "2 份" in msg for msg in body["errors"]), body["errors"]
        # 设计相关字段不再出现在导入结果里
        assert "imported_designs" not in body

    def test_legacy_backup_without_designs_has_no_notice(self, client, auth_headers, db):
        source = _new_workspace(client, auth_headers, "无设计旧备份源")
        raw = _export_archive(client, auth_headers, source)
        backup = _read_backup(raw)
        backup.pop("designs", None)
        backup.pop("library_refs", None)
        backup["version"] = "10"

        target = _new_workspace(client, auth_headers, "无设计旧备份目标")
        r = client.post(f"{WS}/{target}/import", json={"json_data": backup}, headers=auth_headers)
        assert r.status_code == 200, r.text
        assert r.json()["errors"] == []

    def test_legacy_modules_with_design_imports_without_error(self, client, auth_headers, db):
        """旧备份 workspace.modules 含 design：导入不 400，工作区模块仍合法（ADR 0211 D6）."""
        source = _new_workspace(client, auth_headers, "模块清洗源")
        raw = _export_archive(client, auth_headers, source)
        backup = _read_backup(raw)
        backup["workspace"]["modules"] = ["documents", "design"]
        backup["version"] = "17"

        target = _new_workspace(client, auth_headers, "模块清洗目标")
        r = client.post(f"{WS}/{target}/import", json={"json_data": backup}, headers=auth_headers)
        assert r.status_code == 200, r.text
        detail = client.get(f"{WS}/{target}", headers=auth_headers)
        assert detail.status_code == 200, detail.text
        assert detail.json()["modules"] == ["tables", "documents"], "目标工作区模块不受备份影响且不含 design"

    def test_legacy_archive_modules_with_design_cleaned(self, client, auth_headers, db, tmp_path: Path):
        """归档导入新建工作区：modules 里的 design 被丢弃（读路径容缺）."""
        source = _new_workspace(client, auth_headers, "归档模块源")
        raw = _export_archive(client, auth_headers, source)
        backup = _read_backup(raw)
        backup["workspace"]["modules"] = ["documents", "design"]
        backup["version"] = "17"

        import tarfile

        archive_file = tmp_path / "legacy_modules.tar.gz"
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as src:
            members = src.getmembers()
            contents = {m.name: (src.extractfile(m).read() if m.isfile() else None) for m in members}
        with tarfile.open(archive_file, mode="w:gz") as dst:
            for member in members:
                payload = contents[member.name]
                if member.name.endswith("backup.json"):
                    payload = json.dumps(backup, ensure_ascii=False).encode("utf-8")
                    member.size = len(payload)
                dst.addfile(member, io.BytesIO(payload) if payload is not None else None)

        with archive_file.open("rb") as fh:
            r = client.post(
                f"{WS}/import/archive",
                files={"file": ("legacy_modules.tar.gz", fh, "application/gzip")},
                headers=auth_headers,
            )
        assert r.status_code == 201, r.text
        body = r.json()
        assert body["workspace"]["modules"] == ["documents"]
        assert any("已移除模块" in msg for msg in body["errors"]), body["errors"]
