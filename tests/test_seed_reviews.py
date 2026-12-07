"""分发与审查种子（ADR 0229 / 需求 0232）：seed 产出的数据必须演示出五类待办.

为什么需要单独测：seed 是最容易「看起来跑通了但什么都没种进去」的地方——它的输出是
print 而不是返回值，失败常被 try/except 吞成一行告警。本文件直接断言**最终数据状态**，
而不是断言 print 文案。

覆盖 ADR 0229 的演示矩阵（需求 0232 §3.3）：

1. 五个 kind 全部非空（收件箱不是空态）；
2. 不可自审的那条**不进提交人自己的收件箱**，但**进其他人的**（I1 的可演示性）；
3. 超期申请真的超期（``due_in_days`` 相对今天，任何一天跑都成立）；
4. 待复审文档真的到期（``last_reviewed_days_ago`` > ``review_cycle_days``）；
5. merged / closed 的终态数据真的落库（留痕可查）；
6. 冲突种子成立（同一行同一字段两个不同值 → 行组有待裁决项）。
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from cndb.cli.seed import reviews as review_seed

DATASETS = Path(__file__).resolve().parents[1] / "examples" / "datasets"
COLLAB_DIR = DATASETS / "工作区-协作演练"


def test_seed_file_exists_and_parses() -> None:
    """示例数据集里必须有协作演练工作区的种子文件（否则线上试用仍是空收件箱）."""
    path = COLLAB_DIR / review_seed.SEED_FILENAME
    assert path.is_file(), f"缺少分发种子文件：{path}"
    config = json.loads(path.read_text(encoding="utf-8-sig"))
    assert config["scenario"] == "typical"
    # 五个 kind 都必须有种子（缺哪个就演示不出哪类待办）
    for key in ("issues", "change_requests", "document_change_requests", "link_requests"):
        assert config.get(key), f"{key} 没有种子数据"
    assert config.get("document_maintainers"), "待复审队列需要 document_maintainers 种子"


def test_seed_file_declares_self_review_case() -> None:
    """必须有一条「提交人 = 指派对象」的申请：否则「不可自审」演示不出来（I1）."""
    config = json.loads((COLLAB_DIR / review_seed.SEED_FILENAME).read_text(encoding="utf-8-sig"))
    self_review = [
        spec
        for spec in config["change_requests"]
        if spec.get("state", "open") == "open"
        and spec.get("submitted_by")
        and spec.get("submitted_by") == spec.get("assign_to")
    ]
    assert self_review, "缺少 submitted_by == assign_to 的申请（不可自审演示）"


def test_seed_file_declares_overdue_and_review_due() -> None:
    """超期与待复审必须各有一条：它们是收件箱里唯一"随时间变得更有价值"的两类."""
    config = json.loads((COLLAB_DIR / review_seed.SEED_FILENAME).read_text(encoding="utf-8-sig"))
    assert any(spec.get("due_in_days") is not None and spec["due_in_days"] < 0 for spec in config["change_requests"]), (
        "缺少超期申请（due_in_days < 0）"
    )
    assert any(
        spec.get("review_cycle_days") and spec.get("last_reviewed_days_ago", 0) > spec["review_cycle_days"]
        for spec in config["document_maintainers"]
    ), "缺少已到期的待复审文档"


def test_seed_file_declares_conflict_pair() -> None:
    """同表同行同字段被两条申请写成不同值 → 行组冲突处理页才有待裁决项（ADR 0005）."""
    config = json.loads((COLLAB_DIR / review_seed.SEED_FILENAME).read_text(encoding="utf-8-sig"))
    seen: dict[tuple[str, str, str], list[object]] = {}
    for spec in config["change_requests"]:
        if spec.get("state", "open") != "open":
            continue
        for item in spec.get("items") or []:
            match = item.get("row_match") or {}
            if not match:
                continue
            row_key = json.dumps(match, sort_keys=True, ensure_ascii=False)
            for field, value in (item.get("values") or {}).items():
                seen.setdefault((spec["table"], row_key, field), []).append(value)
    conflicts = [key for key, values in seen.items() if len(set(map(str, values))) > 1]
    assert conflicts, "缺少「同字段不同值」的申请对（冲突裁决演示）"


def test_terminal_seeds_are_not_self_reviewed() -> None:
    """merged 种子必须 提交人 ≠ 审批人（否则撞 I1，seed 阶段就该炸而不是留违规数据）."""
    config = json.loads((COLLAB_DIR / review_seed.SEED_FILENAME).read_text(encoding="utf-8-sig"))
    for spec in config["change_requests"] + config["document_change_requests"]:
        if spec.get("state") != "merged":
            continue
        assert spec.get("reviewed_by"), f"merged 种子缺少 reviewed_by：{spec.get('title')}"
        assert spec["reviewed_by"] != spec.get("submitted_by"), (
            f"merged 种子的审批人与提交人相同（违反 I1）：{spec.get('title')}"
        )


def test_jsonable_rows_normalises_dates() -> None:
    """行值归一：date / datetime / Decimal 都必须变成能进 JSON 列的形式."""
    from decimal import Decimal

    out = review_seed._jsonable_rows(
        {
            "d": dt.date(2026, 9, 28),
            "t": dt.datetime(2026, 9, 28, 12, 0, tzinfo=dt.UTC),
            "n": Decimal("12.5"),
            "s": "x",
            "nested": {"d": dt.date(2026, 1, 1)},
        }
    )
    assert out["d"] == "2026-09-28"
    assert out["t"].startswith("2026-09-28T12:00")
    assert out["n"] == 12.5
    assert out["s"] == "x"
    assert json.dumps(out)  # 不再抛 TypeError


def test_seed_files_discovered() -> None:
    """工作区文件夹名去掉「工作区-」前缀后与 ws_map 的键一致（否则种子找不到工作区）."""
    found = review_seed._find_seed_files(DATASETS)
    names = {name for name, _path in found}
    assert "协作演练" in names


class TestSeededState:
    """端到端：在独立子进程里真跑一次 seed，再读文件库断言最终数据状态.

    **为什么用子进程 + 独立库**：``seed()`` 会 ``drop_all`` 整库重建，与 pytest 共享的
    内存库（StaticPool 单连接）根本不能共存——直接调用会互相清掉对方的数据，表现为
    ``UNIQUE constraint failed: accounts_user.username``。子进程也顺带验证了
    「``cndb seed`` 在干净环境里能跑通」这件事本身。
    """

    @pytest.fixture(scope="class")
    @staticmethod
    def seeded(tmp_path_factory: pytest.TempPathFactory) -> Session:
        import os
        import subprocess
        import sys

        tmp = tmp_path_factory.mktemp("seed-reviews")
        db_path = tmp / "cndb.db"
        env = {
            **os.environ,
            "CNDB_DATA_DIR": str(tmp),
            "DATABASE_URL": f"sqlite:///{db_path.as_posix()}",
            "PYTHONIOENCODING": "utf-8",
        }
        script = (
            "import logging; logging.disable(logging.INFO)\n"
            "from cndb.cli.seed import seed\n"
            "class A: force = True\n"
            "seed(A())\n"
        )
        result = subprocess.run(
            [sys.executable, "-X", "utf8", "-c", script],
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=600,
            check=False,
        )
        assert result.returncode == 0, f"seed 失败：\n{result.stdout[-3000:]}\n{result.stderr[-3000:]}"

        # 独立 engine + session 读文件库（不碰 pytest 的内存库）
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session as _Session

        engine = create_engine(f"sqlite:///{db_path.as_posix()}")
        session = _Session(engine)
        try:
            yield session
        finally:
            session.close()
            engine.dispose()

    def test_all_five_kinds_present(self, seeded: Session) -> None:
        """收件箱不是空态：五个 kind 全部有条目（ADR 0229 演示矩阵 #1）."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.workspaces.services.inbox import collect_inbox

        admin = seeded.execute(select(User).where(User.username == "admin")).scalar_one()
        counts = collect_inbox(seeded, admin)["counts"]
        for kind in ("table_change_request", "document_change_request", "issue", "link_request", "doc_review_due"):
            assert counts[kind] > 0, f"{kind} 在 seed 后仍为空：演示不出该类待办"
        assert counts["total"] > 0

    def test_self_review_item_hidden_from_submitter(self, seeded: Session) -> None:
        """I1 的收件箱侧：admin 自己提交的那条不进 admin 收件箱，但进 sec_admin 的."""
        from cndb.plugins.accounts.models import User
        from cndb.plugins.change_requests.models import ChangeRequest
        from cndb.plugins.workspaces.services.inbox import collect_inbox

        admin = seeded.execute(select(User).where(User.username == "admin")).scalar_one()
        sec = seeded.execute(select(User).where(User.username == "sec_admin")).scalar_one()
        own = (
            seeded.execute(
                select(ChangeRequest).where(ChangeRequest.submitted_by_id == admin.id, ChangeRequest.status == "open")
            )
            .scalars()
            .all()
        )
        assert own, "缺少 admin 自提交的 open 申请（不可自审演示的数据基础）"

        admin_items = collect_inbox(seeded, admin)["items"]
        sec_items = collect_inbox(seeded, sec)["items"]
        for cr in own:
            assert all(
                not (item["kind"] == "table_change_request" and item["target_id"] == cr.id) for item in admin_items
            ), "自己提交的申请不应出现在自己的收件箱"
            assert any(item["kind"] == "table_change_request" and item["target_id"] == cr.id for item in sec_items), (
                "其他人的收件箱应能看到那条申请"
            )

    def test_overdue_request_really_overdue(self, seeded: Session) -> None:
        """超期是相对时间：种子里 due_in_days=-2 → 落库后 due_at 早于现在."""
        from cndb.plugins.change_requests.models import ChangeRequest
        from cndb.plugins.workspaces.services.inbox import overdue_summary

        now = dt.datetime.now(dt.UTC)
        overdue = (
            seeded.execute(
                select(ChangeRequest).where(
                    ChangeRequest.status == "open",
                    ChangeRequest.due_at.is_not(None),
                    ChangeRequest.due_at < now,
                )
            )
            .scalars()
            .all()
        )
        assert overdue, "seed 后没有任何超期申请（overdue tick 演示不出来）"
        assert overdue_summary(seeded)["total"] >= 1

    def test_review_due_document_really_due(self, seeded: Session) -> None:
        """待复审文档：last_reviewed_at + review_cycle_days 已过期."""
        from cndb.plugins.documents.models import Document

        docs = seeded.execute(select(Document).where(Document.review_cycle_days.is_not(None))).scalars().all()
        assert docs, "没有任何文档带复审节律"
        now = dt.datetime.now(dt.UTC)

        def _aware(value: dt.datetime | None) -> dt.datetime | None:
            """SQLite 读回的 datetime 是 naive（无 tzinfo）：按 UTC 解释后再比较."""
            if value is None:
                return None
            return value if value.tzinfo else value.replace(tzinfo=dt.UTC)

        due = []
        for doc in docs:
            anchor = _aware(doc.last_reviewed_at or doc.updated_at)
            if anchor is not None and anchor + dt.timedelta(days=doc.review_cycle_days) <= now:
                due.append(doc)
        assert due, "没有已到期的待复审文档"

    def test_terminal_states_landed(self, seeded: Session) -> None:
        """merged / closed 的终态种子真的落库（留痕可查，ADR 0229 演示矩阵 #9）."""
        from cndb.core.events import CoreEvent
        from cndb.plugins.change_requests.models import ChangeRequest

        statuses = {row[0] for row in seeded.execute(select(ChangeRequest.status).distinct()).all()}
        assert "merged" in statuses, "没有已合并的申请"
        assert "closed" in statuses, "没有已关闭的申请"
        actions = {row[0] for row in seeded.execute(select(CoreEvent.action).distinct()).all()}
        assert "change_request.merge" in actions

    def test_conflict_pair_present(self, seeded: Session) -> None:
        """同表同行同字段被两条 open 申请写成不同值 → 冲突可裁决（ADR 0005）."""
        from cndb.plugins.change_requests.models import CR_STATUS_OPEN, ChangeItem, ChangeRequest

        rows = seeded.execute(
            select(ChangeItem.row_id, ChangeItem.values, ChangeRequest.table_id)
            .join(ChangeRequest, ChangeRequest.id == ChangeItem.request_id)
            .where(ChangeRequest.status == CR_STATUS_OPEN, ChangeItem.op == "update")
        ).all()
        by_key: dict[tuple[int, int], list[dict]] = {}
        for row_id, values, table_id in rows:
            if row_id is None:
                continue
            by_key.setdefault((table_id, row_id), []).append(values or {})
        conflicts = []
        for entries in by_key.values():
            if len(entries) < 2:
                continue
            keys = set().union(*(entry.keys() for entry in entries))
            for key in keys:
                distinct = {str(entry[key]) for entry in entries if key in entry}
                if len(distinct) > 1:
                    conflicts.append(key)
        assert conflicts, "没有「同字段不同值」的同行申请对（冲突处理页会是空的）"
