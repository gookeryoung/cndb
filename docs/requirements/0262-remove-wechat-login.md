# 需求卡片：取消微信登录相关功能（含设置「账号安全」入口）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0262
- 来源 / 提出人：用户（2026-12-09 会话）
- 日期：2026-12-09
- 关联 ADR：立项后回填（`docs/adr/0262-remove-wechat-login.md`）

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 微信登陆相关功能取消，包括设置-账号安全的入口

2026-12-09 定级说明（S2）：改动跨 2+ 模块且触及数据（删两张表 + 一列）、对外契约（`/api/v1/accounts/auth/wechat/*` 全部消失）与安全口径（第三方登录通道、审计事件、限流入口），按 AGENTS 3.1 定为 S2，须卡片 + ADR 评审后进入实现（H5）。

## 可实施约束（C1..C8）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 微信登陆相关功能取消 | 后端删除微信登录 / 绑定全部实现：`plugins/accounts/routers/wechat.py`、`plugins/accounts/services/wechat.py`、模型 `WechatBinding` / `WechatState`、`AccountsPlugin.register_routes` 的挂载；`/api/v1/accounts/auth/wechat/*` 七个端点全部 404（无 410 / 无空壳转发）；`/api/plugins` 不新增缺失能力说明 | `plugins/accounts/**`、`core/plugin_registry` | 端点 404；`grep -rn "services import wechat\|routers.wechat" src` 零命中；专属测试删除 |
| C2 | 微信登陆相关功能取消 | 删除运维配置面：`core/config.py` 六个 `WECHAT_*` 配置、`core/events.py` 三个 `ACTION_AUTH_WECHAT_*` 审计动作（含 `__all__` 台账）、`docker-compose.prod.yml` 六行透传、`deploy/.env.prod.example` 微信段、`docs/DEPLOY_TENCENT.md` 微信章节；旧部署残留 `WECHAT_*` 环境变量被忽略且启动不报错 | `core/config.py`、`core/events.py`、`docker-compose.prod.yml`、`deploy/**`、`docs/DEPLOY_TENCENT.md` | `grep -rn "WECHAT_" src deploy docker-compose.prod.yml` 零命中；带残留变量的启动测试 |
| C3 | 包括设置-账号安全的入口 | 删除设置页「账号安全」页签：`SettingsModal` 的 `security` 页签项、`SafetyOutlined` 图标引用、`WechatPanel.tsx` 及其测试、`SettingsTab` 联合类型里的 `'security'`；`SettingsModal.test.tsx` 页签顺序断言同步去掉该项。**保留**「用户资料」页签内的修改密码节（其标题也是「账号安全」，属账号自身密码能力，不是微信入口） | `frontend/src/pages/settings/**`、`frontend/src/store/ui.ts` | 设置面板无「账号安全」页签；「用户资料 → 修改密码」流程回归 |
| C4 | 微信登陆相关功能取消 | 删除登录页微信入口与回跳引导：`LoginPage` 的扫码按钮、`WechatOutlined` 图标、`?wechat=not_bound` 引导条、`useWechatMode` hook、`api/auth.ts` 六个微信方法、`api/types/accounts.ts` 的 `WechatMode` / `WechatAuthorizeUrl` / `WechatBinding`、`api/client.ts` 的两条公开路径白名单 | `frontend/src/pages/auth/LoginPage.tsx`、`hooks/useWechatMode.ts`、`api/**` | 登录页无扫码入口；密码登录 / 注册 / 刷新回归；登录页测试同步删断言 |
| C5 | 微信登陆相关功能取消 | 删除微信 OAuth 回跳链路：`App.tsx` 的 `/wechat/callback` 公开路由与懒加载、`pages/auth/WechatCallbackPage.tsx` 及其测试、`utils/wechatScene.ts`（`cndb_wechat_scene`）及其测试；不留兼容重定向（与 ADR 0261 D2 同口径，旧链接直接 404） | `frontend/src/App.tsx`、`pages/auth/**`、`utils/**` | 路由表无 `/wechat/callback`；前端单测 / 构建通过 |
| C6 | 微信登陆相关功能取消 | 数据层按「迁移删表删列」收口：新增单条 alembic 迁移，`drop auth_wechat_binding` / `drop auth_wechat_state`（含索引，幂等）并删除 `accounts_user.password_set`（该列只为「解绑须保留至少一种登录方式」而存在）；`downgrade` 重建原表结构与列（空表，数据不承诺恢复）；不新增其它结构变更 | `src/cndb/alembic/versions/*_remove_wechat*.py`、`plugins/accounts/models.py`、`routers/auth.py`（改密处写入点） | 迁移 up / down 往返 + 重复执行幂等；`accounts_user` 结构与模型一致；改密流程回归 |
| C7 | 微信登陆相关功能取消 | 测试与文档按 H8 清理：删除后端 `tests/test_accounts_wechat_{service,api}.py`，改写混合用例（`test_seed_rebuild_orphan_tables.py`、`test_write_path_connection.py`、e2e `user-password.spec.ts` 的微信段）；删除 ADR 0216 与需求卡片 0216 / 0217、`docs/adr/README.md` 与 `INDEX.md` 索引行、ADR 0227 对已删文件的引用、`core/ratelimit_store.py` / `cli/seed/sqlite.py` 注释中的微信字样；`docs/releases/**` 历史快照不改（H99）；CHANGELOG 只加一条 | `tests/**`、`frontend/tests/e2e/**`、`docs/**`、`deploy/**` | `grep -rin "wechat\|微信"` 仅剩迁移历史与 `docs/releases/**`；`make adr-check` / `make check-docs` 全绿 |
| C8 | 微信登陆相关功能取消 | 不回归：密码登录 / 注册 / 刷新轮换与复用检测 / 改密全下线 / 权限判定 / 工作区与备份导入 / seed 重建行为逐条不变；覆盖率仍 ≥95%，不得靠白名单 / 注水 / 跳过用例达标 | 全仓 | `make go`；动前端后 `make pre-push`；CI 全量裁定 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 后端登录 / 绑定路由 | `src/cndb/plugins/accounts/routers/wechat.py:1`（`prefix="/auth/wechat"`）、`plugin.py:41` | 7 个端点，含换码限流单例 |
| 2 | 后端服务与 state / binding | `src/cndb/plugins/accounts/services/wechat.py:1`、`models.py:161+`（`auth_wechat_binding` / `auth_wechat_state`） | 含 `exchange_code`、自动建号、解绑守卫 |
| 3 | 配置 / 审计 / 限流 | `src/cndb/core/config.py:172-183`、`core/events.py:48-50`、`core/ratelimit_store.py:1` | `WECHAT_EXCHANGE_MAX_PER_MINUTE` 只服务微信换码 |
| 4 | 迁移与列 | `src/cndb/alembic/versions/7c1d2e3f4a5b_add_auth_wechat_binding_and_state.py`、`models.py:82`（`password_set`）、`routers/auth.py:403` | 需新增反向迁移；`password_set` 仅被微信解绑守卫读取 |
| 5 | 设置页入口 | `frontend/src/pages/settings/SettingsModal.tsx:795`、`WechatPanel.tsx`、`store/ui.ts:10` | 「账号安全」页签；修改密码节在 `ProfilePanel` 内 |
| 6 | 登录页 / 回调页 / 工具 | `frontend/src/pages/auth/LoginPage.tsx:20-94`、`WechatCallbackPage.tsx`、`App.tsx:106`、`hooks/useWechatMode.ts`、`utils/wechatScene.ts` | 整页跳转链路；store 无需改动 |
| 7 | API 封装 | `frontend/src/api/auth.ts`、`api/types/accounts.ts:199-220`、`api/client.ts:67-68` | 六个方法 + 三个类型 + 两条免鉴权路径 |
| 8 | 测试 | `tests/test_accounts_wechat_{service,api}.py`、`frontend/src/pages/{auth,settings}/*Wechat*.test.tsx`、`utils/wechatScene.test.ts`、`LoginPage.test.tsx`、`SettingsModal.test.tsx`、`frontend/tests/e2e/critical/user-password.spec.ts:105-134`、`tests/test_seed_rebuild_orphan_tables.py`、`tests/test_write_path_connection.py:110` | 混合用例须同轮改写 |
| 9 | 文档 / 部署 | `docs/adr/0216-wechat-login-and-binding.md`、`docs/requirements/0216-*.md`、`0217-*.md`、`docs/adr/{README,INDEX}.md`、`docs/adr/0227-multi-worker.md`、`deploy/.env.prod.example:138-152`、`docker-compose.prod.yml:60-70`、`docs/DEPLOY_TENCENT.md:188-215` | 按 H8 删除；`docs/releases/**` 只读不动 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 移除层级：全部移除（后端登录 / 绑定 / 回跳链路、前端两处入口、配置、审计、迁移删表），2026-12-09 用户原句「相关功能取消」。
- [x] 「设置-账号安全的入口」范围：只删微信绑定页签；「用户资料」内的修改密码节保留（它承载改密能力，与微信无关）。
- [x] 存量数据：迁移删表删列，不做数据迁移 / 不做账号合并回滚（微信自动建号的历史账号仍可用密码或由管理员重置）。
- [x] 兼容端点：不保留，直接 404（与 ADR 0261 D2 同口径）。
- [x] `accounts_user.password_set`：随本次删除（仅为微信解绑守卫存在）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）。
- [ ] 需求方确认本卡片（确认后进入 ADR 评审，再进入实现，H5）。

> 「决策记录表无待定」是 ADR 的卡点，不在本卡片判定。
