"""演示文稿 / 思维导图模块的**校验失败分支**定向测试（覆盖率门禁 95%）.

校验器的价值在「拒绝的姿势」：每条 `_fail(...)` 都是一条必须存在的守卫，但主链路
测试只会走「合法通过」。这里把每条拒绝分支各打一次，顺带钉住错误码（前端据此提示）。
"""

from __future__ import annotations

import json

import pytest

from cndb.core.errors import BadRequestError
from cndb.plugins.documents.services import slides


def _deck(**overrides) -> dict:
    deck = {
        "kind": "cndb-slides",
        "version": 1,
        "size": {"w": 1280, "h": 720},
        "theme": "graphite",
        "slides": [
            {
                "id": "s1",
                "master": "cover",
                "layout": "title",
                "blocks": [{"id": "b1", "slot": "title", "type": "text", "text": "标题"}],
            }
        ],
    }
    deck.update(overrides)
    return deck


def _dump(deck: dict) -> str:
    return json.dumps(deck, ensure_ascii=False)


def _make_user(db):
    """建一个最小用户（模板表有 `created_by_id` 外键，测试库默认没有用户）."""
    from cndb.plugins.accounts.models import User

    user = User(username="slides_branch_user", nickname="branch")
    user.set_password("passw0rd")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


class TestDeckRejections:
    """`validate_deck` 的每条拒绝分支."""

    def test_rejects_non_dict_slide(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(_deck(slides=["not-a-dict"])))

    def test_rejects_missing_blocks_array(self) -> None:
        deck = _deck()
        deck["slides"][0].pop("blocks")
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(deck))

    def test_rejects_overrides_not_object(self) -> None:
        deck = _deck()
        deck["slides"][0]["overrides"] = ["x"]
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(deck))

    def test_rejects_non_dict_block(self) -> None:
        deck = _deck()
        deck["slides"][0]["blocks"] = ["not-a-dict"]
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(deck))

    def test_rejects_missing_slides_array(self) -> None:
        deck = _deck()
        deck.pop("slides")
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(deck))

    def test_rejects_non_dict_size(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(_deck(size="1280x720")))

    def test_rejects_block_missing_slot(self) -> None:
        deck = _deck()
        deck["slides"][0]["blocks"] = [{"id": "b1", "type": "text", "text": "x"}]
        with pytest.raises(BadRequestError):
            slides.validate_deck(_dump(deck))


class TestLayoutTreeRejections:
    """`validate_layout_tree` 的每条拒绝分支（错误码统一 `layout_mismatch`）."""

    def _deck(self) -> dict:
        return _deck()

    def _tree(self, **overrides) -> dict:
        tree = {
            "size": {"w": 1280, "h": 720},
            "slides": [{"elements": []}],
        }
        tree.update(overrides)
        return tree

    def test_rejects_non_dict_tree(self) -> None:
        with pytest.raises(BadRequestError) as exc:
            slides.validate_layout_tree(None, self._deck())
        assert exc.value.code == "layout_mismatch"

    def test_rejects_size_mismatch(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(self._tree(size={"w": 800, "h": 600}), self._deck())

    def test_rejects_missing_slides(self) -> None:
        tree = self._tree()
        tree.pop("slides")
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(tree, self._deck())

    def test_rejects_non_dict_page(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(self._tree(slides=["x"]), self._deck())

    def test_rejects_missing_elements(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(self._tree(slides=[{}]), self._deck())

    def test_rejects_non_dict_element(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(self._tree(slides=[{"elements": ["x"]}]), self._deck())

    def test_rejects_missing_frame(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(self._tree(slides=[{"elements": [{"blockId": "b1"}]}]), self._deck())

    def test_rejects_non_numeric_frame(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(self._tree(slides=[{"elements": [{"frame": {"x": "a"}}]}]), self._deck())

    def test_rejects_unknown_block_id_when_page_has_blocks(self) -> None:
        with pytest.raises(BadRequestError):
            slides.validate_layout_tree(
                self._tree(
                    slides=[
                        {
                            "elements": [
                                {
                                    "blockId": "nope",
                                    "frame": {"x": 0, "y": 0, "w": 10, "h": 10},
                                }
                            ]
                        }
                    ]
                ),
                self._deck(),
            )

    def test_accepts_element_without_font_size(self) -> None:
        """`fontSize` 缺省不校验（只有显式给值时才要求为正）."""
        slides.validate_layout_tree(
            self._tree(
                slides=[
                    {
                        "elements": [
                            {
                                "blockId": "b1",
                                "frame": {"x": 0, "y": 0, "w": 10, "h": 10},
                            }
                        ]
                    }
                ]
            ),
            self._deck(),
        )


class TestTemplateStoreBranches:
    """`slides_template_store` 的更新分支（部分字段 / 重名 / 空名）."""

    def test_update_only_given_fields(self, db, client, auth_headers) -> None:
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import slides_template_store
        from cndb.plugins.workspaces.models import Workspace

        user = db.query(User).first() or _make_user(db)
        ws = Workspace(name="分支覆盖 WS", created_by_id=user.id)
        db.add(ws)
        db.commit()
        db.refresh(ws)

        created = slides_template_store.create_slides_template(db, ws.id, user, name="原名", deck_json=_dump(_deck()))
        updated = slides_template_store.update_slides_template(
            db, ws.id, created["id"], description="新描述", icon="Rocket", sort_order=5
        )
        assert updated["description"] == "新描述"
        assert updated["icon"] == "Rocket"
        assert updated["name"] == "原名"

        # 改名为同名（不触发唯一性检查分支）与改名为新名（触发）
        same = slides_template_store.update_slides_template(db, ws.id, created["id"], name="原名")
        assert same["name"] == "原名"
        renamed = slides_template_store.update_slides_template(db, ws.id, created["id"], name="新名")
        assert renamed["name"] == "新名"

    def test_rejects_blank_name_on_update(self, db) -> None:
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import slides_template_store
        from cndb.plugins.workspaces.models import Workspace

        user = db.query(User).first() or _make_user(db)
        ws = Workspace(name="空名 WS", created_by_id=user.id)
        db.add(ws)
        db.commit()
        db.refresh(ws)
        created = slides_template_store.create_slides_template(db, ws.id, user, name="有名字", deck_json=_dump(_deck()))
        with pytest.raises(BadRequestError):
            slides_template_store.update_slides_template(db, ws.id, created["id"], name="   ")
        with pytest.raises(BadRequestError):
            slides_template_store.create_slides_template(db, ws.id, user, name="  ", deck_json=_dump(_deck()))

    def test_rejects_blank_deck_on_update(self, db) -> None:
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import slides_template_store
        from cndb.plugins.workspaces.models import Workspace

        user = db.query(User).first() or _make_user(db)
        ws = Workspace(name="空正文 WS", created_by_id=user.id)
        db.add(ws)
        db.commit()
        db.refresh(ws)
        created = slides_template_store.create_slides_template(db, ws.id, user, name="模板", deck_json=_dump(_deck()))
        with pytest.raises(BadRequestError):
            slides_template_store.update_slides_template(db, ws.id, created["id"], deck_json="  ")

    def test_get_missing_template_is_404(self, db) -> None:
        from cndb.core.errors import NotFoundError
        from cndb.plugins.accounts.models import User
        from cndb.plugins.documents.services import slides_template_store
        from cndb.plugins.workspaces.models import Workspace

        user = db.query(User).first() or _make_user(db)
        ws = Workspace(name="404 WS", created_by_id=user.id)
        db.add(ws)
        db.commit()
        db.refresh(ws)
        with pytest.raises(NotFoundError):
            slides_template_store.get_slides_template(db, ws.id, 999999)
