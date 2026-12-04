# 需求卡片：微信登录（扫码登录 + 已登录账号绑定 / 解绑微信）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0216（S2，方案见 `docs/adr/0216-wechat-login-and-binding.md`）
- 来源 / 提出人：用户
- 日期：2026-12-04
- 关联 ADR：`docs/adr/0216-wechat-login-and-binding.md`（Proposed，待评审）

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 请针对微信登录功能制定方案，已有账号未绑定微信也提供绑定微信入口。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「针对微信登录功能制定方案」 | 微信登录=**PC 扫码（开放平台网站应用）** 为主通道：`GET /auth/wechat/authorize-url` 返回带 `state` 的授权 URL → 前端二维码 / 跳转 → 微信回调 `GET /auth/wechat/callback` → 后端换 `openid` / `unionid` → **未绑定返回 409 `wechat_not_bound` + 引导绑定**，已绑定则签发既有 `TokenResponse`（与密码登录同一套 access/refresh + 令牌代次） | `src/cndb/plugins/accounts/routers/wechat.py`（新增）、`services/wechat.py`（新增） | 单测：state 一次性 / 过期；接口层：回调成功签发令牌、未绑定 409 且不创建账号 |
| C2 | 同上 | **首登自动建号必须显式开启**：默认 `WECHAT_AUTO_REGISTER=false`（企业内网部署默认「只允许绑定，不自动开号」）；开启时用 `wx_<随机后缀>` 生成唯一 username、`nickname` 取微信昵称，角色固定 `user`（禁止三员/超管） | `services/wechat.py`、`config.py` | 单测：关闭时 409；开启时建号且角色恒为 user |
| C3 | 「已有账号未绑定微信也提供绑定微信入口」 | **已登录用户绑定**：`POST /auth/wechat/bind/authorize-url`（要求当前登录态）→ 回调 `GET /auth/wechat/bind/callback` 把 `openid` 绑到**当前用户**；已绑定同一微信 → 幂等成功；该微信已绑他人 → 409 `wechat_already_bound`（不做账号合并、不转移）；同时把该微信身份从「登录通道」排除在外时给出明确文案 | `routers/wechat.py`、`services/wechat.py`、`frontend/src/pages/settings/SettingsModal.tsx` | 接口层：绑定幂等 / 冲突 409 / 需要登录态；前端单测：设置页「账号安全」区显示绑定状态与入口 |
| C4 | 同上（入口可见） | 入口三处，均需在未绑定时可发现：① **个人设置** 新增「账号安全」页签（绑定 / 解绑微信、显示绑定时间与微信昵称）；② **密码登录失败 / 未绑定回跳页**（`/login?wechat=not_bound`）给出「该微信未绑定账号 → 请先密码登录后在设置里绑定」的引导与按钮；③ 登录页微信按钮在有配置时展示（无配置时整块不渲染） | `frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/pages/auth/LoginPage.tsx`、`frontend/src/api/auth.ts` | 前端单测：三处入口存在 / 无配置时隐藏；e2e：设置页入口可达（真实扫码用桩） |
| C5 | 同上（解绑） | `DELETE /auth/wechat/binding` 解绑当前用户的微信，但**必须保留至少一种登录方式**：用户无密码（微信自动建号且未设密码）时拒绝 400 `last_credential`，并要求先设置密码 | `routers/wechat.py`、`services/wechat.py` | 单测：有密码可解绑；无密码拒绝并提示先设密码 |
| C6 | 同上（安全） | 所有微信回调都必须校验 `state`（一次性、10 分钟有效、与用户身份绑定），校验失败 400 `wechat_state_invalid`；`code` 一次性（重放失败）；绑定 / 解绑 / 登录均写审计事件（`auth.wechat_login` / `auth.wechat_bind` / `auth.wechat_unbind`）；`session_key` 不落库（只在需要时才取，且不入表、不进日志） | `services/wechat.py`、`core/events.py`、`models.py` | 单测：state 重放 / 过期 / 跨用户；审计事件落表；`session_key` 不出现在任何列与日志 |
| C7 | 同上（运维边界） | 配置全部走环境变量，未配置时微信功能整体关闭（登录页不显示按钮、设置页显示「未启用」并给出运维提示）：`WECHAT_APP_ID` / `WECHAT_APP_SECRET` / `WECHAT_REDIRECT_URI` / `WECHAT_AUTO_REGISTER`；单机模式（`LOCAL_MODE`）一律禁用；企业微信 / 公众号（非开放平台网站应用）不在本期范围 | `core/config.py`、`deploy/.env.prod.example`、`docs/DEPLOY_TENCENT.md` | 单测：未配置时端点返回 501 `wechat_not_configured`；`LOCAL_MODE` 403 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 登录 / 注册 / 改密 / 会话 | `src/cndb/plugins/accounts/routers/auth.py:120,199,331` | 微信登录必须复用 `session_service.issue_pair` 与令牌代次，不能另造会话 |
| 2 | 登录失败限流 | `src/cndb/plugins/accounts/routers/auth.py:60`（`LoginRateLimiter`） | 微信登录不适用密码限流，但**回调用 code 交换**要有独立节流（防 code 爆破） |
| 3 | 用户唯一性 | `routers/auth.py:95`（`_ensure_unique`）、`services/users.py:109` | 自动建号生成的 username 必须过同一唯一性口径 |
| 4 | 令牌签发 | `services/sessions.py`（`issue_pair` / `revoke_all`） | 绑定 / 解绑不应强制下线；改密仍全部下线（既有口径） |
| 5 | 审计事件 | `src/cndb/core/events.py:40-46` | 需新增 3 个 `ACTION_AUTH_WECHAT_*` 常量 |
| 6 | 个人设置页签 | `frontend/src/pages/settings/SettingsModal.tsx:779` | 新增「账号安全」页签（放「用户资料」之后） |
| 7 | 登录页 | `frontend/src/pages/auth/LoginPage.tsx` | 未配置微信时不渲染按钮；未绑定回跳要有引导 |
| 8 | 历史残留表 | `alembic/versions/c7e8f9a0b1c2_add_wechat_accounts_table.py`（`wechat_accounts` 已下线，被 seed 清理） | 本期**新建独立绑定表**并补一条 alembic 迁移；不复用旧表名，不复用旧迁移编号 |
| 9 | 备份 / 恢复 | `services/workspace_backup.py` | 微信绑定属**账号级**数据，不进工作区备份（与个人大模型配置同口径） |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 通道选型：**PC 扫码（开放平台网站应用）**，不做小程序 / 公众号网页授权。见 ADR D1。
- [x] 未绑定微信的人怎么办：**不自动合并、不自动建号**（除非运维显式开启自动注册），返回 409 + 引导手机号绑定路径。见 ADR D3。
- [x] 是否允许解绑：允许，但**必须保留至少一种登录方式**。见 ADR D5。
- [x] 微信身份与账号是多对一还是一对一：**一个微信只绑一个账号，一个账号可绑一个微信**（简化且可解释）。见 ADR D4。
- [x] 存量绑定数据：旧 `wechat_accounts` 表已下线且被 seed 清理，**不做数据迁移**，上线后需用户重新绑定。见 ADR D7。
- [x] 需求方确认卡片与 ADR（S2：需求确认 + ADR 评审，H5；2026-12-04「同意」）

## 落地（S2，ADR 见 `docs/adr/0216-wechat-login-and-binding.md`）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/accounts/models.py`、`src/cndb/plugins/accounts/services/wechat.py`、`src/cndb/alembic/versions/7c1d2e3f4a5b_add_auth_wechat_binding_and_state.py` | `tests/test_accounts_wechat_service.py` | `99b0c9f1` |
| P1 | 已落地 | `src/cndb/plugins/accounts/routers/wechat.py`、`src/cndb/core/config.py`、`src/cndb/core/events.py`、`src/cndb/cli/seed/sqlite.py` | `tests/test_accounts_wechat_api.py` | `99b0c9f1` |
| P2 | 已落地 | `frontend/src/pages/settings/WechatPanel.tsx`、`frontend/src/pages/auth/LoginPage.tsx`、`frontend/src/hooks/useWechatMode.ts`、`deploy/.env.prod.example`、`docs/DEPLOY_TENCENT.md` | `frontend/src/pages/settings/WechatPanel.test.tsx`、`frontend/src/pages/auth/LoginPage.test.tsx`、`frontend/tests/e2e/critical/user-password.spec.ts` | `99b0c9f1` |

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-04「同意」，进入实现）
