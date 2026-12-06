# ADR 0216: 微信登录（PC 扫码）与已有账号绑定微信

Status: Implemented（2026-12-04 人工确认「同意」；P0-P2 全部落地）
Date: 2026-12-04
Related: `src/cndb/plugins/accounts/routers/auth.py`、`src/cndb/plugins/accounts/services/sessions.py`、`src/cndb/plugins/accounts/models.py`、`src/cndb/plugins/accounts/schemas/auth.py`、`src/cndb/core/config.py`、`src/cndb/core/events.py`、`src/cndb/alembic/versions/c7e8f9a0b1c2_add_wechat_accounts_table.py`、`frontend/src/pages/auth/LoginPage.tsx`、`frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/api/auth.ts`、`deploy/.env.prod.example`、`docs/DEPLOY_TENCENT.md`（本期新增的路由 / 服务 / 前端面板见「API 变更清单」与「前端」表，落地后回填本行）
需求卡片: `docs/requirements/0216-wechat-login-and-binding.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「针对微信登录功能制定方案」 | 走**微信开放平台「网站应用」**的扫码授权（`https://open.weixin.qq.com/connect/qrconnect` → `sns/oauth2/access_token` → `sns/userinfo`），拿 `openid` / `unionid` / `nickname` / `headimgurl`；服务端换码、服务端下发自己的 JWT，前端只拿一次性 `state` |
| C2 | 同上 | `WECHAT_AUTO_REGISTER` 默认 `false`；开启才建号，username 用 `wx_<12 位 hex>`（同 `_ensure_unique` 口径，冲突重试 3 次），角色恒 `user`，密码随机不可用（`set_unusable_password` 语义：随机 32 字节 bcrypt 哈希且不告知任何人），并在绑定记录上标 `source=auto_register` |
| C3 | 「已有账号未绑定微信也提供绑定微信入口」 | 绑定专用端点对（`bind/authorize-url` + `bind/callback`），`state` 里带**当前用户 id + 用途=bind**，回调后写绑定；冲突（该 openid 已属他人）409 `wechat_already_bound`，**不做账号合并**（合并需要人工核对身份，属运营流程，见 D4） |
| C4 | 同上（入口可见） | 三处入口：设置页新页签「账号安全」、登录失败引导页（`/login?wechat=not_bound`）、登录页扫码按钮（仅在配置齐全时渲染） |
| C5 | 同上（解绑） | `DELETE /auth/wechat/binding`；解绑前检查 `has_usable_password`，无密码则 400 `last_credential` |
| C6 | 同上（安全） | `state` 落库（`auth_wechat_state` 表，10 分钟 TTL、一次性、绑定 `user_id` 与 `purpose`），校验失败 400；`code` 只用于换取一次 token，不入库；`session_key` **不持久化**（本期不需要解密微信数据）；审计新增 3 个事件 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论；ADR 新发现的条目追加编号。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 密码登录 + 刷新令牌轮换 + 令牌代次吊销 | `accounts/routers/auth.py:199`（`login`）、`services/sessions.py:issue_pair` | 微信登录必须复用同一签发链路，否则「改密全部下线」对微信登录不成立 | 确认（C1 / C6） |
| 2 | 登录失败限流按 `login`+`ip` 计 | `accounts/routers/auth.py:60`、`core/ratelimit.py` | 微信通道没有密码，但**换码**可被爆破：需要对 `state` / `code` 单独节流（同一 IP 每分钟 20 次换码） | 新增（C6） |
| 3 | 注册走 `_ensure_unique`（username / email 唯一） | `accounts/routers/auth.py:95` | 自动建号必须复用同一函数，避免并发生成重复 username | 确认（C2） |
| 4 | `User.hashed_password` 非空 | `accounts/models.py:77` | 微信自动建号没有密码：必须写一个**不可用**的哈希，不能留空 / 写明文占位 | 新增（C2 / C5） |
| 5 | 审计事件常量集中定义 | `core/events.py:40-46` | 需新增 `ACTION_AUTH_WECHAT_LOGIN/BIND/UNBIND` | 确认（C6） |
| 6 | 个人设置页签由 `items` 数组驱动 | `frontend/src/pages/settings/SettingsModal.tsx:779` | 新增第 2 个页签「账号安全」即可，不需要新路由 | 确认（C4） |
| 7 | 登录页只有用户名 / 密码表单 | `frontend/src/pages/auth/LoginPage.tsx` | 需加「微信扫码登录」区块，且**未配置时整块不渲染**（不能出现点了报错的按钮） | 确认（C4） |
| 8 | 历史 `wechat_accounts` 表已下线，被 seed 当孤儿表清理 | `alembic/versions/c7e8f9a0b1c2_*.py`、`cli/seed/sqlite.py:43`、`tests/test_seed_rebuild_orphan_tables.py:68` | 本期新建 `auth_wechat_binding` + `auth_wechat_state` 两张表（不复用旧名），并把旧表从 seed 的「孤儿清理白名单」移出（否则表一建就被当残留删掉） | 新增（C7） |
| 9 | 工作区备份只覆盖工作区数据 | `plugins/workspaces/services/workspace_backup.py` | 微信绑定是账号级数据，不进备份（同个人大模型配置），恢复后需重新绑定 | 确认（C7） |
| 10 | 单机模式禁用注册 / 登录 | `accounts/routers/auth.py:73`（`_reject_in_local_mode`） | 微信登录同样必须 403，避免本地免登录模式被网络登录绕过 | 新增（C7） |
| 11 | 部署配置走 `.env` → Settings | `deploy/.env.prod.example`、`core/config.py:235` | 新增 4 个 `WECHAT_*` 变量与模板注释；未配置即功能关闭 | 确认（C7） |

**核心缺陷（需求要补的）**：现在只有用户名 / 密码一种身份通道，`wechat_accounts` 表历史上建过又被下线，代码里没有任何微信登录 / 绑定路径；已有账号的用户即使愿意用微信，也没有入口把身份挂上去。

设计目标（不变量）：

- **I1 单通道复用**：微信登录成功后签发的令牌与密码登录**完全同构**（同一 `issue_pair`、同一 `token_version`、同一刷新轮换与吊销口径），不新增旁路。
- **I2 身份唯一**：一个 `openid` 只对应一个 `user_id`（DB 唯一约束）；一个用户至多一条绑定。不做账号合并、不做多微信绑定。
- **I3 未绑定不建号**：默认路径下，未绑定的微信一律 409 + 绑定引导，**不得**静默创建账号（自动建号需运维显式开启）。
- **I4 至少保留一种登录方式**：解绑 / 停用前必须保证用户仍可用密码登录；微信自动建号且未设密码的用户不得解绑。判据是**显式列** `accounts_user.password_set`（微信自动建号写随机哈希但置 `false`，用户自己改密成功后置 `true`），不猜哈希强度。
- **I5 微信侧敏感数据不落库**：`session_key`、`access_token`、`refresh_token`（微信）一律不持久化、不入日志；只存 `openid` / `unionid` / 昵称 / 头像地址。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）。I1 / I4 属**可被反复写歪且后果不可逆**（绕过会话链 / 用户被锁在外面），建议登记为 H 条目（见「决策记录」D8）。

## Decision

### 1. 数据模型

两张新表（一条 alembic 迁移，幂等 + 可 downgrade）：

```
auth_wechat_binding
  id              int PK
  user_id         int  FK accounts_user.id ON DELETE CASCADE  UNIQUE   # I2：一个用户最多一条
  openid          varchar(64)  NOT NULL UNIQUE                          # I2：一个微信一个账号
  unionid         varchar(64)  NULL, index                              # 多端识别（本期只存不判权）
  nickname        varchar(128) NULL
  avatar_url      varchar(512) NULL
  source          varchar(16)  NOT NULL default 'bind'                  # bind | auto_register
  created_at      datetime NOT NULL
  last_login_at   datetime NULL

auth_wechat_state
  id              int PK
  state           varchar(64)  NOT NULL UNIQUE                          # 一次性随机串
  purpose         varchar(16)  NOT NULL                                 # login | bind
  user_id         int  NULL FK accounts_user.id ON DELETE CASCADE        # bind 时必填
  expires_at      datetime NOT NULL                                     # 10 分钟
  used_at         datetime NULL                                         # 用过即作废
```

`session_key` 刻意**不建列**（I5）。

### 2. 判定算法（唯一入口）

`services/wechat.py` 提供唯一入口，路由层只做参数校验与响应：

| 函数 | 职责 |
|---|---|
| `build_authorize_url(purpose, user_id=None)` | 生成 `state` 落库 + 拼授权 URL（`qrconnect`，`scope=snsapi_login`） |
| `consume_state(state, purpose)` | 原子取用（`UPDATE ... WHERE used_at IS NULL AND expires_at > now`），不符即抛 `wechat_state_invalid` |
| `exchange_code(code)` | 调 `sns/oauth2/access_token` + `sns/userinfo`，失败映射 `wechat_exchange_failed` |
| `resolve_login(db, profile)` | 已有绑定 → 返回 `User`；无绑定 → `WECHAT_AUTO_REGISTER` 为真则建号（`wx_<hex>` + 不可用密码 + 角色 user），否则抛 `wechat_not_bound` |
| `bind(db, user, profile)` | 冲突检查（`openid` 属他人 → 409）→ 幂等写入 → 返回绑定 |
| `unbind(db, user)` | `has_usable_password` 检查 → 删除绑定 |

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/auth/wechat/mode` | 新增：`{enabled, auto_register, redirect_uri}`（供登录页 / 设置页探测，无敏感信息） |
| `GET /api/v1/auth/wechat/authorize-url?purpose=login` | 新增：返回 `{authorize_url, state}`（登录用途，不需要登录态） |
| `POST /api/v1/auth/wechat/bind/authorize-url` | 新增：绑定用途，**需登录态**，返回 `{authorize_url, state}` |
| `GET /api/v1/auth/wechat/callback?code=&state=` | 新增：登录回调 → `TokenResponse`；未绑定 409 `wechat_not_bound` |
| `GET /api/v1/auth/wechat/bind/callback?code=&state=` | 新增：绑定回调 → `{binding: {...}}`，需登录态且 `state.user_id` 必须等于当前用户 |
| `GET /api/v1/auth/wechat/binding` | 新增：当前用户绑定状态（未绑定返回 `{bound: false}`） |
| `DELETE /api/v1/auth/wechat/binding` | 新增：解绑（保留至少一种登录方式） |
| `POST /api/v1/auth/login` / `/register` / `/password` | 无变更 |

新增错误码：`wechat_not_configured`（501）、`wechat_state_invalid`（400）、`wechat_exchange_failed`（400/502）、`wechat_not_bound`（409）、`wechat_already_bound`（409）、`last_credential`（400）。

### 4. 边界与例外

1. 未配置 `WECHAT_APP_ID` / `WECHAT_APP_SECRET` / `WECHAT_REDIRECT_URI` 任一 → 全部端点 501，前端不渲染任何微信入口（C7）。
2. `LOCAL_MODE` → 403（与注册 / 登录同口径）。
3. `state` 与 `purpose` 强绑定：拿登录的 state 调绑定回调 → 400；反之亦然。
4. 绑定回调要求 `state.user_id == current_user.id`，防止把别人的微信绑到自己名下。
5. 同一微信重复绑定同一用户 → 200 幂等（不新增行、不刷新 `created_at`）。
6. 解绑不做「二次确认令牌」，由前端加确认弹窗；后端只保证 I4。
7. 微信资料变更（昵称 / 头像）：每次登录 / 绑定时刷新 `nickname` / `avatar_url`，`created_at` 不变。
8. 密码与微信同时可用时，改密仍走既有「全部下线」（不改口径）；微信登录不受影响（不同通道）。

### 5. 迁移

单条 alembic 迁移（`down_revision = a6e7f8b9c0d1`）：

- `upgrade()`：建 `auth_wechat_binding` + `auth_wechat_state`（含唯一约束与索引）；
- `downgrade()`：按索引 → 表逆序删除；
- 存量**零迁移**：旧 `wechat_accounts` 已下线，本期不动它；同时把 `cli/seed/sqlite.py` 的孤儿表清理逻辑改为「保留 `auth_wechat_*`」，避免新表被当残留删掉。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| API 封装 | `frontend/src/api/auth.ts` | `wechatMode` / `wechatAuthorizeUrl` / `wechatBindUrl` / `wechatBinding` / `wechatUnbind` |
| 登录页 | `frontend/src/pages/auth/LoginPage.tsx` | 配置开启时显示「微信扫码登录」按钮（跳授权 URL）；`?wechat=not_bound` 时给引导条：先密码登录 → 设置里绑定 |
| 设置页 | `frontend/src/pages/settings/SettingsModal.tsx` + 新增 `WechatPanel.tsx` | 「账号安全」页签：绑定状态（昵称 / 绑定时间）/ 绑定按钮 / 解绑（二次确认，`last_credential` 时提示先设密码）；未启用时显示「未启用微信登录」 |
| 配置探测 | `frontend/src/hooks/useWechatMode.ts`（新增） | 一次请求、`staleTime` 长；失败按「未启用」处理 |

### 7. 测试清单

**判定层（单测）**：`state` 一次性 / 过期 / 用途不匹配；`consume_state` 并发只成功一次；`resolve_login` 三条分支（已绑定 / 未绑定 + 自动注册关 / 开）；自动建号 username 唯一性与角色恒 `user`；`bind` 幂等与冲突；`unbind` 的 `last_credential` 检查；`session_key` 不出现在任何模型列。

**接口层**：7 个端点逐个覆盖（含未配置 501、`LOCAL_MODE` 403、未绑定 409、冲突 409、绑定需要登录态、回调 state 校验）；登录成功返回的 `TokenResponse` 与密码登录同构（字段与刷新链路一致）；审计事件 3 条落表。

**迁移 / 备份**：迁移 upgrade → downgrade → upgrade 往返；备份包不含 `auth_wechat_*`；seed 在已有旧 `wechat_accounts` 残留的库上仍能跑通且不删除新表。

**前端单测**：登录页（未配置不渲染 / 配置显示按钮 / `?wechat=not_bound` 引导）；设置页（未绑定显示入口 / 已绑定显示状态与解绑 / 无密码解绑被拒提示）；`SettingsModal` 页签顺序。

**e2e（前端）**：设置页「账号安全」入口可达、绑定按钮存在（真实微信授权用请求拦截桩，不依赖外网）；登录页在未配置时不出现微信区块。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 模型 + 迁移 + `services/wechat.py`（state / 换码 / resolve / bind / unbind）+ 判定层单测 | 低（不动既有登录链路） |
| **P1** | 7 个端点 + 审计事件 + 配置项 + 接口层单测 | 中（回调安全：state / code 重放） |
| **P2** | 前端三处入口 + 前端单测 + e2e + 部署文档（`.env.prod.example` / `DEPLOY_TENCENT.md`） | 中（未配置时的降级展示） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 微信通道选型 | **开放平台「网站应用」扫码**（`qrconnect` + `snsapi_login`） | PC 端为主入口；不需要微信内置浏览器；`openid`/`unionid` 稳定 | ①公众号网页授权（需微信内打开，PC 不可用）；②小程序码（需小程序主体与额外扫码链路）；③企业微信（内网可用但外部用户无法登录） | `services/wechat.py` |
| D2 | 令牌签发 | 复用 `session_service.issue_pair` | 与密码登录同构才能继承刷新轮换、复用检测、改密全下线（I1） | 另造微信专用 token（两套吊销语义必然漂移） | `services/wechat.py`、`services/sessions.py` |
| D3 | 未绑定微信的默认行为 | **409 + 引导绑定**，不自动建号；`WECHAT_AUTO_REGISTER=true` 才建号 | 企业内网部署里「陌生微信扫码即得账号」是安全事件；自动建号必须显式开启（I3） | 默认自动建号（不可控的账号增长 + 无法与既有账号对应） | `services/wechat.py`、`config.py` |
| D4 | 冲突处理（微信已绑他人） | 409 `wechat_already_bound`，**不做账号合并 / 转移** | 合并需要人工核实身份，属运营流程；自动合并可被用来接管账号（I2） | 自动把绑定转移到当前账号（等于账号劫持通道） | `services/wechat.py` |
| D5 | 解绑约束 | 允许，但保留至少一种登录方式；无密码用户拒绝 | 否则用户会被永久锁在系统外（I4） | 一律允许解绑（微信小号丢失 = 账号丢失） | `services/wechat.py` |
| D6 | `state` 存储 | 落库（`auth_wechat_state`，10 分钟、一次性、含 purpose + user_id） | 多实例部署下进程内字典不可靠；落库天然支持一次性原子消费与审计 | 进程内内存字典（多副本 / 重启即失效）；纯 JWT state（无法「用过即废」） | `services/wechat.py`、迁移 |
| D7 | 旧 `wechat_accounts` 表 | **不复用、不迁移**，新建 `auth_wechat_*` 两张表 | 旧表无模型、无代码路径，已被 seed 当孤儿清理；复用会让「表存在但无主」的混乱延续 | 复活旧表（列语义与本期不一致：`session_key` 违反 I5） | 迁移、`cli/seed/sqlite.py` |
| D8 | H 条目登记 | 建议把 **I1（单通道复用）** 与 **I4（保留至少一种登录方式）** 登记为 H 条目（编号待人工分配） | 这两条一旦写歪会直接造成会话绕过 / 用户被锁死，属「反复写歪且后果不可逆」 | 全部 I 都不登记（I2 / I3 / I5 由单测与结构测试覆盖即可） | `docs/CONSTRAINTS.md`（评审后） |
| D9 | 自动建号的用户名 | `wx_<12 位 hex>` + 冲突重试 3 次 | 不暴露 openid，不与人名混淆，复用 `_ensure_unique` 口径 | 用微信昵称做 username（重名 / 非法字符 / 泄露个人信息） | `services/wechat.py` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：多一条可用身份通道；已有账号能自助绑定，不用管理员改数据；企业内网部署默认不放开自动建号，风险可控。
- **负向**：新增两张表与 7 个端点；回调链路依赖微信开放平台（需备案域名 + 应用审核）；未配置时前端要能优雅降级。
- **风险与缓解**：`state` / `code` 重放 → 落库一次性 + 节流 + 单测覆盖；开放平台应用审核未通过 → 功能整体关闭（501 + 前端隐藏），不影响既有登录；自动建号滥用 → 默认关闭 + 审计事件可按 IP 溯源。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 会话与吊销 | `refresh_token` 表 + `token_version` | 微信登录复用同一套，不新增通道 | 既有认证实现（`services/sessions.py`） |
| 单机模式 | `LOCAL_MODE` | 微信登录一并禁用 | 既有 `_reject_in_local_mode` 口径 |
| 审计 | `core/events.py` | 新增 3 个 `auth.wechat_*` 事件 | ADR 0119 约束台账（审计事件集中定义） |
| 备份边界 | 工作区备份 | 账号级绑定不进备份 | 备份口径（同个人大模型配置） |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/accounts/models.py`、`src/cndb/plugins/accounts/services/wechat.py`、`src/cndb/alembic/versions/7c1d2e3f4a5b_add_auth_wechat_binding_and_state.py` | `tests/test_accounts_wechat_service.py` | `99b0c9f1` |
| P1 | 已落地 | `src/cndb/plugins/accounts/routers/wechat.py`、`src/cndb/core/config.py`、`src/cndb/core/events.py`、`src/cndb/plugins/accounts/routers/auth.py`、`src/cndb/cli/seed/sqlite.py` | `tests/test_accounts_wechat_api.py`、`tests/test_seed_rebuild_orphan_tables.py` | `99b0c9f1` |
| P2 | 已落地 | `frontend/src/api/auth.ts`、`frontend/src/api/types/accounts.ts`、`frontend/src/pages/auth/LoginPage.tsx`、`frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/pages/settings/WechatPanel.tsx`、`frontend/src/hooks/useWechatMode.ts`、`frontend/src/store/ui.ts`、`deploy/.env.prod.example`、`docs/DEPLOY_TENCENT.md` | `frontend/src/pages/settings/WechatPanel.test.tsx`、`frontend/src/pages/auth/LoginPage.test.tsx`、`frontend/src/pages/settings/SettingsModal.test.tsx`、`frontend/tests/e2e/critical/user-password.spec.ts` | `99b0c9f1` |
| P3（需求 0217） | 已落地 | `frontend/src/pages/auth/WechatCallbackPage.tsx`、`frontend/src/App.tsx`、`frontend/src/api/auth.ts`、`frontend/src/store/auth.ts`、`frontend/src/utils/wechatScene.ts`、`docker-compose.prod.yml` | `frontend/src/pages/auth/WechatCallbackPage.test.tsx`、`frontend/src/utils/wechatScene.test.ts` | `9d71bd68` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0 – P2 + P3（需求 0217 回调链路补齐）全部落地（2026-12-04）
- 已完成：P0 两张表 + `services/wechat.py`；P1 七个端点 + 审计 + 配置 + seed 硬化；P2 前端三处入口 + 单测 + e2e + 部署文档；P3 前端回调页消费 code/state、绑定回跳带 Bearer、compose 透传全部 `WECHAT_*`（后端零改动）
- 下一步：无未落地分期；上线前需运维申请开放平台应用、备案域名、登记回调域并在 `.env` 填 `WECHAT_*`（未配则功能整体关闭）；生产 tag / 部署为人工卡点（H6）
- 已知坑：`session_key` 不建列也不入日志（I5）；旧 `wechat_accounts` 表被 seed 当孤儿清理，新表必须从该清理名单移出；`WECHAT_REDIRECT_URI` 必须指向**前端** `/wechat/callback` 且与开放平台后台登记**完全一致**（含协议与路径），否则换码 401（需求 0217 C5）；`state` 必须落库（多实例）；回调端点免 token 自动刷新，避免一次性 state 被重放消费
- 最近一次全绿：`make pre-push`（后端全量 / 前端定向 / e2e 4 例）@ `99b0c9f1`（2026-12-04）
