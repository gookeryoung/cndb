"""accounts 插件 —— 用户认证.

功能：
- 用户注册 / JWT 登录 / 当前用户查询
- 用户偏好

路由挂载：/api/v1/accounts/*
"""

from __future__ import annotations

from typing import override

from fastapi import APIRouter

from cndb.plugins.accounts.routers.auth import router as auth_router
from cndb.plugins.accounts.routers.preferences import router as preferences_router
from cndb.plugins.accounts.routers.users import router as users_router
from cndb.plugins.accounts.routers.wechat import router as wechat_router
from cndb.plugins.base import PluginBase


class AccountsPlugin(PluginBase):
    """账户与认证插件."""

    name = "accounts"
    version = "0.1.0"
    description = "用户注册 / JWT 登录 / 用户偏好"
    icon = "UserOutlined"

    @override
    def register_models(self) -> None:
        """导入 models 确保 SQLAlchemy Base.metadata 包含 User."""
        from cndb.plugins.accounts import models  # noqa: F401

    @override
    def register_routes(self, router: APIRouter) -> None:
        """注册 auth / wechat / preferences / users 路由（大模型配置已迁到 llm 插件，ADR 0020）."""
        router.include_router(auth_router)
        # 微信登录 / 绑定（ADR 0216）：前缀 /auth/wechat，与 auth 并列
        router.include_router(wechat_router)
        router.include_router(preferences_router)
        router.include_router(users_router)
