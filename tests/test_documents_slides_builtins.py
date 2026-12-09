"""演示文稿内置模板库（ADR 0254 C5 / D7 / I3 / I4）.

覆盖四条不变量的**可执行形态**：
1. 只读：只有 GET，无写端点；
2. 可导入：每套 deck 过 `validate_deck`（禁项 / 上限 / 结构）；
3. 引用唯一：与其余四套内置库 key 无交集；
4. 可移植：正文不含工作区 / 文档 id 与双链、表引用片段。
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.documents.services import slides, slides_builtins, slides_templates
from cndb.plugins.documents.services.bpmn_builtins import BUILTIN_BPMN_TEMPLATES
from cndb.plugins.documents.services.content_builtins import BUILTIN_CONTENT_TEMPLATES
from cndb.plugins.documents.services.export.templates import BUILTIN_TEMPLATES
from cndb.plugins.documents.services.scene_builtins import BUILTIN_SCENE_TEMPLATES
from cndb.plugins.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole

PATH = "/api/v1/workspaces/{ws}/document-slides-templates"


class TestTemplatesContent:
    def test_six_templates_in_three_categories(self) -> None:
        assert len(slides_builtins.BUILTIN_SLIDES_TEMPLATES) == 6
        assert len(slides_builtins.BUILTIN_SLIDES_CATEGORIES) == 3

    def test_keys_unique_and_stable(self) -> None:
        keys = [t.key for t in slides_builtins.BUILTIN_SLIDES_TEMPLATES]
        assert len(keys) == len(set(keys))
        # 首个模板是第一套（sort_order 决定顺序，UI 依赖它）
        ordered = sorted(slides_builtins.BUILTIN_SLIDES_TEMPLATES, key=lambda t: t.sort_order)
        assert ordered[0].key == "business-review"

    @pytest.mark.parametrize("template", slides_builtins.BUILTIN_SLIDES_TEMPLATES, ids=lambda t: t.key)
    def test_deck_passes_validation(self, template) -> None:
        """I2：每套模板都必须能直接落库（过写入口校验）."""
        summary = slides.validate_deck(template.deck_json)
        assert summary.slide_count >= 4

    @pytest.mark.parametrize("template", slides_builtins.BUILTIN_SLIDES_TEMPLATES, ids=lambda t: t.key)
    def test_deck_has_no_forbidden_snippets(self, template) -> None:
        """I4：可移植——不含双链 / 表引用 / 工作区路径."""
        for snippet in slides_builtins.FORBIDDEN_SLIDES_SNIPPETS:
            assert snippet not in template.deck_json

    @pytest.mark.parametrize("template", slides_builtins.BUILTIN_SLIDES_TEMPLATES, ids=lambda t: t.key)
    def test_blocks_carry_no_geometry(self, template) -> None:
        """I1（ADR 0254）：block 只有内容与 slot，没有坐标 / 样式键."""
        deck = json.loads(template.deck_json)
        for slide in deck["slides"]:
            for block in slide["blocks"]:
                for key in slides.FORBIDDEN_BLOCK_KEYS:
                    assert key not in block

    @pytest.mark.parametrize("template", slides_builtins.BUILTIN_SLIDES_TEMPLATES, ids=lambda t: t.key)
    def test_first_slide_is_cover(self, template) -> None:
        deck = json.loads(template.deck_json)
        assert deck["slides"][0]["master"] == "cover"

    def test_theme_ids_are_known(self) -> None:
        for template in slides_builtins.BUILTIN_SLIDES_TEMPLATES:
            deck = json.loads(template.deck_json)
            assert deck["theme"] in slides.THEMES


class TestKeyDisjointness:
    def test_keys_do_not_collide_with_other_builtin_libraries(self) -> None:
        """I3：五套内置库 key 互不相交（ref 前缀同形，靠 key 区分）."""
        slides_keys = {t.key for t in slides_builtins.BUILTIN_SLIDES_TEMPLATES}
        # 其余四套内置库都是「key → 模板」的 dict（各自范式略有差异，这里只取 key 集）
        bpmn_keys = set(BUILTIN_BPMN_TEMPLATES)
        scene_keys = set(BUILTIN_SCENE_TEMPLATES)
        content_keys = set(BUILTIN_CONTENT_TEMPLATES)
        export_keys = set(BUILTIN_TEMPLATES)
        for other, name in (
            (bpmn_keys, "bpmn"),
            (scene_keys, "scene"),
            (content_keys, "content"),
            (export_keys, "export"),
        ):
            assert not (slides_keys & other), f"slides 与 {name} 内置库 key 冲突"

    def test_resolve_by_ref_and_key(self) -> None:
        assert slides_builtins.resolve_builtin_slides("builtin:pitch-deck") is not None
        assert slides_builtins.resolve_builtin_slides("pitch-deck") is not None
        assert slides_builtins.resolve_builtin_slides("nope") is None


class TestPayload:
    def test_payload_shape(self) -> None:
        payload = slides_templates.list_builtin_slides_templates()
        assert payload["total"] == 6
        assert len(payload["categories"]) == 3
        for category in payload["categories"]:
            assert category["templates"], f"{category['key']} 分类没有模板"
            for template in category["templates"]:
                assert template["ref"].startswith("builtin:")
                assert template["deck_json"]


def _login(client: TestClient, username: str) -> dict[str, str]:
    r = client.post("/api/v1/accounts/auth/login", json={"login": username, "password": "passw0rd"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def member(db: Session) -> User:
    u = User(username="slides_tpl_member", nickname="slides_tpl_member")
    u.set_password("passw0rd")
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@pytest.fixture
def ws(db: Session, member: User) -> Workspace:
    w = Workspace(name="SlidesTplWS", created_by_id=member.id)
    db.add(w)
    db.flush()
    db.add(WorkspaceMember(workspace_id=w.id, user_id=member.id, role=WorkspaceRole.OWNER))
    db.commit()
    db.refresh(w)
    return w


class TestApi:
    def test_list_builtin(self, client, ws, member) -> None:
        auth = _login(client, member.username)
        r = client.get(f"{PATH.format(ws=ws.id)}/builtin", headers=auth)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["total"] == 6
        keys = [t["key"] for c in body["categories"] for t in c["templates"]]
        assert "pitch-deck" in keys

    def test_builtin_library_is_read_only(self, client, ws, member) -> None:
        """I1：内置库只读.

        注意 P2 起**自定义模板**有写端点（``POST ""``），但内置库本身仍不可写：
        对 ``/builtin`` 的写调用要么 405（没有该路由），要么 422（``builtin`` 被当
        ``{template_id}`` 的 int 解析失败）——两种都不会改到内置库。
        """
        auth = _login(client, member.username)
        base = PATH.format(ws=ws.id)
        for method in ("post", "patch", "delete"):
            res = getattr(client, method)(f"{base}/builtin", headers=auth)
            assert res.status_code in (404, 405, 422), f"{method} 不应改到内置库"
        # 内置库内容不受影响
        listing = client.get(f"{base}/builtin", headers=auth)
        assert listing.status_code == 200
        assert listing.json()["total"] == 6

    def test_requires_membership(self, client, db, ws) -> None:
        outsider = User(username="slides_tpl_outsider", nickname="outsider")
        outsider.set_password("passw0rd")
        db.add(outsider)
        db.commit()
        auth = _login(client, outsider.username)
        r = client.get(f"{PATH.format(ws=ws.id)}/builtin", headers=auth)
        assert r.status_code in (403, 404), r.text
