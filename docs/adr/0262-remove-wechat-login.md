# ADR 0262: 取消微信登录相关功能（含设置「账号安全」入口）

Status: Implemented（P0–P2 已落地，待发布）
Date: 2026-12-09
Related: `src/cndb/plugins/accounts/models.py`、`src/cndb/plugins/accounts/routers/auth.py`、`src/cndb/core/config.py`、`src/cndb/core/events.py`、`src/cndb/alembic/versions/7c1d2e3f4a5b_add_auth_wechat_binding_and_state.py`、`frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/pages/auth/LoginPage.tsx`、`frontend/src/api/auth.ts`、`docs/adr/0227-multi-worker.md`
需求卡片: `docs/requirements/0262-remove-wechat-login.md`（需求原文与约束编号的唯一副本）

> 本 ADR 使 ADR 0216 与需求卡片 0216 / 0217 作废：评审通过并落地后按 H8 删除这两份卡片与 0216 ADR、索引行与全仓引用，本 ADR 成为唯一记录（微信功能的来龙去脉追溯走 `git log -- docs/adr/0216-*`）。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 微信登陆相关功能取消 | 物理删除 `routers/wechat.py`（含 `_exchange_limiter` 单例）、`services/wechat.py`、模型 `WechatBinding` / `WechatState`，`AccountsPlugin` 不再挂载该路由；`/auth/wechat/*` 七个端点随路由消失（404） |
| C2 | 微信登陆相关功能取消 | 删 6 个 `WECHAT_*` 配置与 3 个 `ACTION_AUTH_WECHAT_*` 审计动作（含 `__all__` 台账）；compose 透传 6 行、`.env.prod.example` 微信段、`DEPLOY_TENCENT.md` 微信章节删除；残留环境变量按未知键忽略 |
| C3 | 包括设置-账号安全的入口 | 删 `SettingsModal` 的 `security` 页签项、`store/ui.ts::SettingsTab` 的 `'security'`、`WechatPanel.tsx` + 测试；`ProfilePanel` 内的「账号安全」小节（改密）与 `password-fields` 保留不动 |
| C4 | 微信登陆相关功能取消 | 删 `LoginPage` 扫码按钮 / `WechatOutlined` / `?wechat=not_bound` 引导、`useWechatMode`、`api/auth.ts` 六个方法、`api/types/accounts.ts` 三个类型、`api/client.ts` 两条免鉴权路径 |
| C5 | 微信登陆相关功能取消 | 删 `App.tsx` 的 `/wechat/callback` 公开路由与 lazy import、`WechatCallbackPage.tsx` + 测试、`utils/wechatScene.ts` + 测试；不加兼容重定向（旧链接 404） |
| C6 | 微信登陆相关功能取消 | 单条迁移：`drop auth_wechat_binding` / `drop auth_wechat_state`（先删索引，幂等）+ 删 `accounts_user.password_set`；`downgrade` 重建空表与列 |
| C7 | 微信登陆相关功能取消 | 删 2 个后端专属测试 + 4 个前端专属测试，改写 3 个混合用例；按 H8 删 ADR 0216 + 卡片 0216 / 0217 + 两处索引行 + 0227 的已删文件引用；`docs/releases/**` 不动（H99） |
| C8 | 微信登陆相关功能取消 | 密码登录 / 注册 / 刷新轮换 / 改密 / 权限 / 备份导入 / seed 行为零改动；覆盖率 ≥95% 不放宽 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。编号沿用卡片「现状影响面」：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 7 个端点：`mode` / `authorize-url` / `callback` / `bind/authorize-url` / `bind/callback` / `binding`（GET）/ `binding`（DELETE）；模块级 `SlidingWindowLimiter(60s)` 只服务换码 | `plugins/accounts/routers/wechat.py:44/47`、`plugin.py:19/41` | 未配置时整块 501 + 前端不渲染，是「死配置面」；限流单例被 ADR 0227 记为待跨进程化项 | 确认 C1 |
| 2 | OAuth 服务：state 落库（一次性 / TTL）、换码、自动建号（`wx_<hex>`）、绑定冲突 409、解绑须保留至少一种登录方式 | `plugins/accounts/services/wechat.py:1`、`models.py:190/220`（`auth_wechat_binding` / `auth_wechat_state`） | 第三方登录通道的维护面（开放平台主体、审核、密钥、审计）与内网部署口径不匹配 | 确认 C1 |
| 3 | 6 个 `WECHAT_*` 配置；3 条 `auth.wechat_*` 审计事件；`ratelimit_store.py` 注释说明「登录 / 微信换码」共用跨进程限流 | `core/config.py:172-183`、`core/events.py:48-50/341-343`、`core/ratelimit_store.py:1` | 配置与文档面随功能失效 | 确认 C2（限流设施本身保留） |
| 4 | 迁移 `7c1d2e3f4a5b` 建两表并加 `accounts_user.password_set`；`password_set` 只被微信解绑守卫读取，改密时置 True | `alembic/versions/7c1d2e3f4a5b_*.py:68-76/104-107`、`models.py:82`、`routers/auth.py:403` | 功能删除后该列成为只写死列（无读者），属残留模型 | 确认 C6 |
| 5 | 设置页第 2 个页签「账号安全」= `WechatPanel`（绑定 / 解绑 / 未启用说明） | `frontend/src/pages/settings/SettingsModal.tsx:795-800`、`WechatPanel.tsx`、`store/ui.ts:10` | 功能消失后页签只剩「未启用微信登录」提示 | 确认 C3 |
| 6 | 登录页扫码按钮 + `?wechat=not_bound` 引导；`/wechat/callback` 公开路由 + 回调页 + `sessionStorage` 场景标记 | `pages/auth/LoginPage.tsx:20-94`、`WechatCallbackPage.tsx`、`App.tsx:106`、`hooks/useWechatMode.ts`、`utils/wechatScene.ts` | 三处入口全部依赖已删服务 | 确认 C4 / C5 |
| 7 | 6 个 API 方法 + 3 个类型 + 2 条免鉴权路径白名单 | `api/auth.ts:50-69`、`api/types/accounts.ts:199-220`、`api/client.ts:67-68` | 请求已不存在端点将全部 404 | 确认 C4 |
| 8 | 后端 2 个专属测试 + 3 个混合用例；前端 4 个专属测试 + 2 个混合测试 + e2e 微信段（设置页页签可见性） | `tests/test_accounts_wechat_{service,api}.py`、`test_seed_rebuild_orphan_tables.py`（断言两表存在）、`test_write_path_connection.py:110`（`password_set`）、`frontend/src/pages/{auth,settings}/*Wechat*.test.tsx`、`utils/wechatScene.test.ts`、`SettingsModal.test.tsx:68-81`、`frontend/tests/e2e/critical/user-password.spec.ts:105-134` | 删除代码后必红，须同轮改写 | 确认 C7 |
| 9 | 文档：ADR 0216、卡片 0216 / 0217、`docs/adr/{README,INDEX}.md` 行、ADR 0227 的 `routers/wechat.py:47` 引用、部署两处（`deploy/.env.prod.example:138-152`、`docker-compose.prod.yml:60-70`、`docs/DEPLOY_TENCENT.md:188-215`） | 同上 | H8 要求随作废删除 | 确认 C7 |
| 10 | `core/ratelimit.py` / `ratelimit_store.py`（跨进程滑窗）、`session_service.issue_pair`、`ActorIP` 审计、`ProfilePanel` 改密节、`LoginPage` 密码表单 | `core/ratelimit*.py`、`services/sessions.py`、`routers/auth.py`、`SettingsModal.tsx:240-270` | 被密码登录 / 会话 / 审计复用，删了会伤及无关能力 | **排除**（C8） |

**核心缺陷（需求要补的）**：微信扫码登录是一条**依赖外部主体与审核**的可选通道（开放平台网站应用 + 密钥 + 回跳域名），在企业内网部署里基本不启用；为了这条常年关闭的通道，平台长期背着两张表、一列、七个端点、六个配置项、三条审计动作、两处前端入口与一套回跳链路，删掉后主流程零损失。

设计目标（不变量）：

- **I1 零残留**：仓库不出现 `routers.wechat` / `services.wechat` / `WechatBinding` / `WECHAT_*` / `auth.wechat_*` / `/wechat/callback` / `il-scene` 类引用（除历史迁移与 `docs/releases/**`）。
- **I2 密码通道不回归**：登录 / 注册 / 刷新轮换、复用检测、改密全下线、失败限流的行为与判定入口逐条不变。
- **I3 迁移可回退**：`downgrade` 重建两表与 `password_set`（空表 / 默认 True），up / down 均可重复执行。
- **I4 旧备份可导入**：两表从未进工作区备份（`plugins/workspaces/services/backup_io.py` 无引用），旧包导入不受影响；本改动也不得新增备份键。

> 未新增 H 条目：I1–I4 为一次性迁移约束，落地后无跨需求效力（同 ADR 0261 口径）。

## Decision

### 1. 数据模型

- 删除表 `auth_wechat_binding`（`user_id` 唯一 / `openid` 唯一 / `unionid` 索引）与 `auth_wechat_state`（`state` 唯一 / `user_id` 索引）。
- 删除列 `accounts_user.password_set`：其唯一读者是微信解绑守卫，写者是改密路径（`routers/auth.py:403`）。删除后改密逻辑只保留 `token_version + 1` 与审计，不写该列。
- 不新增表 / 列 / 枚举；不触碰 `accounts_user` 其它字段、`accounts_refreshtoken`、`accounts_userauditlog`。

### 2. 判定算法（唯一入口）

- 无新增判定入口。删除后「如何登录」只剩密码通道：`routers/auth.py::login` 与 `services/sessions.py`，不改签名。
- 失败 / 换码限流：微信换码限流随路由删除；密码登录失败限流（`core/ratelimit.py`，跨进程滑窗，ADR 0227 I1）原样保留，`WECHAT_EXCHANGE_MAX_PER_MINUTE` 移除后不新增替代项。
- 审计：删除 `ACTION_AUTH_WECHAT_LOGIN / BIND / UNBIND`；历史 `core_event` 行（`auth.wechat_*`）保留可读，不做数据清洗。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/accounts/auth/wechat/mode` | 删除（404） |
| `GET /api/v1/accounts/auth/wechat/authorize-url` | 删除（404） |
| `GET /api/v1/accounts/auth/wechat/callback` | 删除（404） |
| `POST /api/v1/accounts/auth/wechat/bind/authorize-url` | 删除（404） |
| `GET /api/v1/accounts/auth/wechat/bind/callback` | 删除（404） |
| `GET /api/v1/accounts/auth/wechat/binding` | 删除（404） |
| `DELETE /api/v1/accounts/auth/wechat/binding` | 删除（404） |
| `POST /api/v1/accounts/auth/login`、`/register`、`/refresh`、`/logout`、`/password` | 不变（响应与错误口径均不变） |

### 4. 边界与例外

1. 微信自动建号的历史账号（`wx_<hex>` 用户名、随机哈希密码）：行保留、可被管理员重置密码后继续使用；不删除用户，不做批量改名。
2. 旧前端缓存（已加载的旧 bundle）调用已删端点得 404，提示「接口不存在」；不做 410 兼容层（与 ADR 0261 D2 同口径）。
3. 旧书签 `/wechat/callback?code=...`：路由删除后落 404；不加重定向到登录页（避免把 OAuth 回跳伪装成登录成功）。
4. 部署：`.env` 里残留 `WECHAT_*` 不报错（pydantic settings 忽略未知键）；开放平台侧的应用登记属运营动作，不在代码范围内。
5. 审计历史：`core_event` 中既有的 `auth.wechat_login / bind / unbind` 行保留，报表按未知 action 展示原文，不做迁移。
6. `SettingsModal` 的「用户资料」页签内「账号安全」小节（`password-fields`，改密表单）保留：它是密码通道唯一入口，与微信无关。
7. `cli/seed/sqlite.py` 的孤儿表全量 DROP 逻辑不变（两表删模型后自动成为孤儿表，被 `sqlite_master` 扫描覆盖），仅清理注释里的旧表名举例。

### 5. 迁移

单条 alembic 迁移（`revision` 取新随机 id，`down_revision = 2c9f4d8a7b61`）：

- `upgrade()`：按索引名逐个 `drop_index`（存在才删，幂等）→ `drop_table("auth_wechat_state")` → `drop_table("auth_wechat_binding")` → `batch_alter_table("accounts_user")` 删 `password_set`（列存在才删）。
- `downgrade()`：重建 `auth_wechat_binding` / `auth_wechat_state` 原结构与索引（空表、数据不承诺恢复），`accounts_user.password_set` 以 `server_default=true` 重新加列。
- 存量零迁移：不搬数据、不改备份包格式、不改 `MANIFEST`；两表未进工作区备份（I4），无需备份侧兼容改动。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 路由 | `frontend/src/App.tsx` | 删 `/wechat/callback` 公开路由与 `WechatCallbackPage` lazy import |
| 页面 | `pages/auth/LoginPage.tsx` | 删扫码按钮、`WechatOutlined`、`useWechatMode`、`setWechatScene`、`?wechat=not_bound` 引导条 |
| 页面 | `pages/auth/WechatCallbackPage.tsx` | 删除 |
| 页面 | `pages/settings/SettingsModal.tsx` | 删 `security` 页签项、`SafetyOutlined` 与 `WechatPanel` import（改密节保留） |
| 面板 | `pages/settings/WechatPanel.tsx` | 删除 |
| Hook | `hooks/useWechatMode.ts` | 删除 |
| 工具 | `utils/wechatScene.ts` | 删除（`cndb_wechat_scene` 一并消失） |
| API | `api/auth.ts`、`api/types/accounts.ts`、`api/client.ts` | 删 6 个方法 / 3 个类型 / 2 条免鉴权路径 |
| 状态 | `store/ui.ts` | `SettingsTab` 去掉 `'security'` |
| 清单 | `frontend/src/test/pure-tests.json` | 跑 `pnpm test:pure:sync` 重新生成（`wechatScene` 条目消失） |
| e2e | `frontend/tests/e2e/critical/user-password.spec.ts` | 删微信段用例，保留改密主流程 |

### 7. 测试清单

**判定层（单测）**：删除 `tests/test_accounts_wechat_service.py` 全部；`test_seed_rebuild_orphan_tables.py` 改为断言 `auth_wechat_*` 随 seed 重建后不存在（残留表被清）；`User(password_set=True)` 夹具改回不传该列。

**接口层**：`tests/test_accounts_wechat_api.py` 删除；补一条断言：`GET /api/v1/accounts/auth/wechat/mode` 与 `/binding` 均 404；`/api/plugins` 列表不含微信相关能力；密码登录 / 注册 / 刷新 / 改密既有断言不改。

**迁移 / 备份**：新增迁移测试——upgrade 后两表与 `password_set` 列不存在；`downgrade` 后两表结构与索引恢复、`password_set` 默认 True；再 upgrade 幂等；工作区备份导出 / 导入往返不变。

**前端单测**：`WechatPanel.test.tsx`、`WechatCallbackPage.test.tsx`、`wechatScene.test.ts` 删除；`LoginPage.test.tsx` / `SettingsModal.test.tsx` 去掉微信断言与页签顺序项；`pages/settings` 断言设置面板无「账号安全」页签、改密表单仍在。

**e2e（前端）**：删除 `user-password.spec.ts` 微信段；改密 / 登录主流程仍绿。

**覆盖率**：删除代码与专属测试后仍 ≥95%；不得新增 omit / `# pragma: no cover` 放宽。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端删除：路由 / 服务 / 模型 / 插件挂载 / 配置 / 审计动作 / 部署透传；新增删表删列迁移；后端测试同轮删除与改写 | 中（迁删除列须 up / down 往返验证） |
| **P1** | 前端删除：两处入口、回调页、hook、工具、API、类型、`SettingsTab`、清单与 e2e | 低（面窄，但纯逻辑测试清单须重新生成） |
| **P2** | 文档清理：删 ADR 0216 + 卡片 0216 / 0217 + 两处索引行 + 0227 引用；`DEPLOY_TENCENT.md` / `.env.prod.example` 微信段；CHANGELOG 一条；全门禁 | 低（机械，注意别动 `docs/releases/**`） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案 | 物理删除代码、表、列、文档，不留开关 / 兼容层 | 用户原句「相关功能取消」；该通道常年关闭 | 保留开关（继续背死代码与配置面）、只隐藏入口（端点仍暴露） | 全仓 |
| D2 | 端点处理 | 直接删路由（404） | 无外部消费者承诺；与 ADR 0261 D2 一致 | 410 / 空实现（需长期保留占位） | `routers/wechat.py` |
| D3 | `password_set` 列 | 随功能一并删除 | 唯一读者是微信解绑守卫，功能消失后为只写死列 | 保留（留下无读者字段，后续误用） | 迁移、`models.py`、`routers/auth.py` |
| D4 | 历史微信自动建号账号 | 保留用户行，不批量清理 / 改名 | 删用户会连带删除其工作区成员与审计关联 | 批量删除（数据不可逆、审计断链） | 迁移（不处理） |
| D5 | 删表列方式 | 单条迁移 + `downgrade` 空表重建 | H13：幂等 + 可还原 + 存量零迁移 | 分两条迁移（回滚语义被切碎） | 新迁移 |
| D6 | 旧链接 `/wechat/callback` | 直接 404 | 重定向会被误读为「登录仍在，只是换了地址」 | 重定向到 `/login`（把失败链路伪装成正常入口） | `App.tsx` |
| D7 | 设置页「账号安全」范围 | 只删微信页签；`ProfilePanel` 内的改密小节保留 | 需求只点名微信入口；改密是密码通道唯一入口 | 连改密节一起删（会让用户无法自助改密） | `SettingsModal.tsx` |
| D8 | 共用设施 | 保留 `core/ratelimit*.py`、`sessions.issue_pair`、`ActorIP` 审计、`SettingsTab` 其余页签 | 被密码登录 / 会话 / 审计复用 | 一并删除（会破坏密码登录限流与会话吊销） | `core/*`、`services/sessions.py` |
| D9 | 发布方式 | 前后端同轮单次发布 | 同仓；旧前端 404 只影响已删功能 | 双版本过渡（无必要） | 发布流程 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：消失 7 个端点、2 张表、1 列、6 个配置项、3 条审计动作、1 处限流单例、2 处前端入口与 1 条整页回跳链路；不再需要开放平台主体 / 审核 / 密钥轮换；设置页少一个常年显示「未启用」的页签。
- **负向**：微信扫码登录与账号绑定永久不可用；已绑定用户只能改回密码登录（绑定关系数据随表删除）；历史自动建号账号必须由管理员重置密码。
- **风险与缓解**：删列在 PG 上不可逆 → 发布前做数据库快照，迁移先预演；页面 / 测试遗漏 → `grep -rin "wechat\|微信"` 门禁 + `make adr-check` / `make check-docs`；覆盖率跌破 → 同轮删测试但不得放宽阈值。

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/alembic/versions/5e2b7c9d1a34_remove_wechat_login.py`、`src/cndb/plugins/accounts/models.py`、`src/cndb/core/config.py`、`src/cndb/core/events.py` | `tests/test_remove_wechat_login_migration.py`、`tests/test_accounts_plugin.py`、`tests/test_seed_rebuild_orphan_tables.py` | 工作区（未发布） |
| P1 | 已落地 | `frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/pages/auth/LoginPage.tsx`、`frontend/src/api/auth.ts`、`frontend/src/store/auth.ts` | `frontend/src/pages/auth/LoginPage.test.tsx`、`frontend/src/pages/settings/SettingsModal.test.tsx`、`frontend/tests/e2e/critical/user-password.spec.ts` | 工作区（未发布） |
| P2 | 已落地 | `docs/adr/README.md`、`docs/DEPLOY_TENCENT.md`、`deploy/.env.prod.example`、`docker-compose.prod.yml` | `tests/test_remove_wechat_login_migration.py` | 工作区（未发布） |

## 交接（会话结束更新）

- 当前阶段：P0–P2 已落地（工作区改动，未提交 / 未发布）。
- 已落地：后端路由 / 服务 / 两表 / `password_set` 列 / 配置 / 审计动作全部删除，新增迁移 `5e2b7c9d1a34`（up / down 往返 + 幂等）；前端两处入口、回跳路由与回调页、hook、工具、API 与类型、`SettingsTab` 一并删除，改密节保留；ADR 0216 与卡片 0216 / 0217 按 H8 删除，部署两处与 `DEPLOY_TENCENT.md` 微信段清理。
- 下一步：`make pre-push` 收口后提交（`refactor(accounts): 取消微信登录与账号绑定`）。
- 已知坑：迁移 `down_revision` 为 `2c9f4d8a7b61`；删索引必须先于删表且带存在性守卫；`SettingsModal` 里「账号安全」出现两次（改密小节标题保留）；`frontend/src/test/pure-tests.json` 需 `pnpm test:pure:sync` 重生；`docs/releases/**` 历史快照不动。
- 最近一次全绿：`make check-fast`（2026-12-09，工作区改动）。
