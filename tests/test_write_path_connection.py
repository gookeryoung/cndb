"""写路径连接占用与事务语义（ADR 0226 / H80–H82）.

**这个文件钉住三件事**：

1. I1 一请求一连接：写函数在持有 ``db`` 时不得再 ``engine.begin()``；
2. I2 写事务单一：link 写入失败时主行必须回滚（否则留下孤立行）；
3. 并发不崩：并发 32 的写入必须全部成功（改前 38/64 失败、p50 15 s）。
"""

from __future__ import annotations

import ast
import concurrent.futures as cf
import time
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

RECORDS_PATH = (
    Path(__file__).resolve().parents[1] / "src" / "cndb" / "plugins" / "tables" / "services" / "core" / "records.py"
)


class TestNoDoubleConnection:
    """I1：静态扫描 —— 写函数体内不得出现裸 engine.begin()/engine.connect()."""

    #: ADR 0226 C4 圈定的 9 个用户写热路径（读路径的 engine.connect() 不在本轮范围）
    WRITE_FUNCS = frozenset(
        {
            "create_row",
            "update_row",
            "delete_row",
            "trash_rows",
            "restore_rows",
            "purge_rows",
            "bulk_create",
            "bulk_update",
            "bulk_update_rows",
        }
    )

    def test_no_bare_engine_begin_in_write_funcs(self) -> None:
        """9 个写函数体内不得出现 `with engine.begin()`（I1：一请求一连接）."""
        tree = ast.parse(RECORDS_PATH.read_text(encoding="utf-8"))

        offenders: list[str] = []
        for node in ast.walk(tree):
            if not isinstance(node, ast.FunctionDef):
                continue
            if node.name not in self.WRITE_FUNCS:
                continue
            for sub in ast.walk(node):
                if isinstance(sub, ast.With):
                    for item in sub.items:
                        call = item.context_expr
                        if (
                            isinstance(call, ast.Call)
                            and isinstance(call.func, ast.Attribute)
                            and call.func.attr in ("begin", "connect")
                            and isinstance(call.func.value, ast.Name)
                            and call.func.value.id == "engine"
                        ):
                            offenders.append(f"{node.name}:{sub.lineno}")
        assert not offenders, (
            "以下函数在持有 session 的写路径里又借了第二个连接（每请求占 2 池位，"
            f"池 15 位 → 并发 7 即饱和）：{offenders}"
        )

    def test_helper_still_has_engine_begin_fallback(self) -> None:
        """反向断言：辅助函数必须保留 db 为空时的 engine.begin() 回退（CLI/后台任务）."""
        src = RECORDS_PATH.read_text(encoding="utf-8")
        assert "with engine.begin() as conn:" in src, "db 为空时的 engine.begin() 回退被删了"
        assert "conn = db.connection()" in src, "db 非空时应复用 session 连接"
        assert "db.commit()" in src, "复用 session 连接后必须显式提交"


@pytest.fixture
def env(tmp_path, monkeypatch: pytest.MonkeyPatch):
    """最小真实环境：一张动态表 + 可并发调用的 bulk_create."""
    from cndb.cli.ops.session import _import_all_plugin_models

    _import_all_plugin_models()
    from cndb.models.base import Base
    from cndb.plugins.tables.models import DataField, DataTable
    from cndb.plugins.workspaces.models import Workspace

    engine = create_engine(
        f"sqlite:///{tmp_path / 'w.db'}",
        connect_args={"check_same_thread": False},
        pool_size=5,
        max_overflow=10,
        pool_timeout=15,
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    db = Session()

    from cndb.plugins.accounts.models import User

    user = User(
        username="u",
        email="u@x.io",
        hashed_password="x",
        is_active=True,
        is_superuser=True,
        role="admin",
        token_version=0,
        password_set=True,
    )
    db.add(user)
    db.commit()
    ws = Workspace(name="w", created_by_id=user.id, modules=["tables"])
    db.add(ws)
    db.commit()

    # 建表元数据 + 物理表（走 ddl，与生产一致）
    from cndb.plugins.tables.services.core import ddl

    table = DataTable(workspace_id=ws.id, name="t", db_table_name="t_probe")
    db.add(table)
    db.commit()
    db.add(DataField(table_id=table.id, name="a", field_type="text", db_column_name="a"))
    db.commit()
    db.refresh(table)
    ddl.create_table(engine, table)
    table_id, db_table = table.id, table.db_table_name
    db.close()
    return {"engine": engine, "Session": Session, "table_id": table_id, "db_table": db_table}


class TestConcurrency:
    """I1 行为断言：并发写不崩（改前 38/64 失败、p50 15 s）."""

    @pytest.mark.parametrize("conc", [16, 32])
    def test_concurrent_bulk_create_does_not_exhaust_pool(self, env, conc: int) -> None:
        from cndb.plugins.tables.models import DataTable
        from cndb.plugins.tables.services.core import records as rec

        Session = env["Session"]
        table_id = env["table_id"]

        def one(i: int) -> tuple[float, bool]:
            start = time.perf_counter()
            db = Session()
            ok = True
            try:
                dt = db.get(DataTable, table_id)
                rec.bulk_create(db.get_bind(), dt, [{"a": f"v{i}"}], db=db)
            except Exception:
                ok = False
            finally:
                db.close()
            return (time.perf_counter() - start) * 1000, ok

        with cf.ThreadPoolExecutor(max_workers=conc) as ex:
            results = list(ex.map(one, range(64)))

        failures = sum(1 for _lat, ok in results if not ok)
        assert failures == 0, f"并发 {conc} 下 {failures}/64 写入失败 —— 每请求又占了第二个连接池位"
        p50 = sorted(lat for lat, _ in results)[len(results) // 2]
        assert p50 < 2000, f"并发 {conc} 的 p50={p50:.0f}ms，疑似回到池排队（改前是 15000ms）"


class TestTransactionSemantics:
    """I2：link 写入失败时主行必须回滚，不留孤立行."""

    def test_failed_write_rolls_back_main_row(self, env) -> None:
        """用 `_write_conn` 直接验证：块内抛错时整段回滚."""
        from cndb.plugins.tables.services.core.records import _write_conn

        Session, engine = env["Session"], env["engine"]
        table = env["db_table"]
        db = Session()
        try:
            with pytest.raises(RuntimeError, match="模拟 link 失败"), _write_conn(engine, db) as conn:
                conn.execute(text(f'INSERT INTO "{table}"(_trashed) VALUES (0)'))
                raise RuntimeError("模拟 link 失败")
            # 新 session 读：必须看不到那行
            fresh = Session()
            try:
                count = fresh.execute(text(f'SELECT COUNT(*) FROM "{table}"')).scalar()
            finally:
                fresh.close()
            assert count == 0, "主行未回滚 —— 两个独立事务（ADR 0226 I2 被破坏）"
        finally:
            db.close()

    def test_successful_write_commits(self, env) -> None:
        """正向：块内成功时必须落库（不需要调用方再 commit）."""
        from cndb.plugins.tables.services.core.records import _write_conn

        Session, engine = env["Session"], env["engine"]
        table = env["db_table"]
        db = Session()
        try:
            with _write_conn(engine, db) as conn:
                conn.execute(text(f'INSERT INTO "{table}"(_trashed) VALUES (0)'))
        finally:
            db.close()
        fresh = Session()
        try:
            count = fresh.execute(text(f'SELECT COUNT(*) FROM "{table}"')).scalar()
        finally:
            fresh.close()
        assert count == 1, "写入未落库 —— _write_conn 丢了 commit"

    def test_db_none_keeps_engine_transaction(self, env) -> None:
        """db 为空（CLI / 后台任务）时保持原 engine.begin() 语义."""
        from cndb.plugins.tables.services.core.records import _write_conn

        engine, Session, table = env["engine"], env["Session"], env["db_table"]
        with _write_conn(engine, None) as conn:
            conn.execute(text(f'INSERT INTO "{table}"(_trashed) VALUES (0)'))
        fresh = Session()
        try:
            count = fresh.execute(text(f'SELECT COUNT(*) FROM "{table}"')).scalar()
        finally:
            fresh.close()
        assert count == 1, "db=None 路径未落库"
