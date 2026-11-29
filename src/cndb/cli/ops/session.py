"""运维 CLI 的 DB session 装配（cndb ops 的唯一入口）.

此前每个运维子命令各写一份 ``_get_session()``（docs / files / views / tables / lookup /
llm / link / pipeline / design / sync 共 11 份），各自挑选要 import 的插件模型并在缺表时
``create_all`` 兜底 —— 口径已漂移（有的只导 tables、有的导 4 个插件）。这里收敛成一份：

- 用 ``pkgutil`` 遍历 ``cndb.plugins``，导入全部插件包与 ``models``，保证 ORM
  relationship 能定位到所有类（只导入部分插件时会出现
  ``'User' failed to locate a name``）；
- 目标库缺少任一核心表时按 ORM 元数据建表兜底（与旧行为一致，便于空库上跑体检）；
- 每次调用新建 engine（不缓存），保证测试 monkeypatch ``settings.DATABASE_URL`` 后
  能拿到独立库。
"""

from __future__ import annotations

import contextlib
import importlib
import pkgutil
from typing import Any

from sqlalchemy.orm import Session

#: 判定「目标库已初始化」的核心表；任一缺失即按元数据建表兜底
REQUIRED_TABLES = (
    "workspaces_workspace",
    "tables_datatable",
    "documents_document",
    "files_fileowner",
)


def _import_all_plugin_models() -> None:
    """导入全部插件包与 ``models`` 模块，确保 ``Base.metadata`` 完整."""
    import cndb.plugins as plugins_pkg

    for _importer, modname, _ispkg in pkgutil.iter_modules(plugins_pkg.__path__):
        if modname.startswith("_"):
            continue
        with contextlib.suppress(ImportError):
            importlib.import_module(f"cndb.plugins.{modname}")
        with contextlib.suppress(ImportError):
            importlib.import_module(f"cndb.plugins.{modname}.models")


def get_session() -> Session:
    """按当前 ``settings.DATABASE_URL`` 打开一个 DB session."""
    from sqlalchemy import create_engine, inspect
    from sqlalchemy.orm import sessionmaker

    from cndb.core.config import settings
    from cndb.core.database import register_sqlite_pragmas
    from cndb.models.base import Base

    _import_all_plugin_models()

    connect_args: dict[str, Any] = {"check_same_thread": False} if "sqlite" in settings.DATABASE_URL else {}
    engine = create_engine(settings.DATABASE_URL, connect_args=connect_args, echo=settings.DEBUG)
    if "sqlite" in settings.DATABASE_URL:
        register_sqlite_pragmas(engine)
    inspector = inspect(engine)
    if not all(inspector.has_table(name) for name in REQUIRED_TABLES):
        Base.metadata.create_all(engine)
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)()


__all__ = ["REQUIRED_TABLES", "get_session"]
