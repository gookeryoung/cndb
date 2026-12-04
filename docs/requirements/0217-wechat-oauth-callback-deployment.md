# 需求卡片：微信登录回调链路补齐与部署透传

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0217（S1，方案并入本卡片）
- 来源 / 提出人：用户
- 日期：2026-12-04
- 前置：ADR 0216（微信登录与绑定）P0–P2 已落地，本卡片补齐其上线阻断缺口

## 需求原句（逐字）

> 请调用专家做好微信登录所需的部署操作
> 请继续刚才的工作，完成微信登录功能部署

用户后续确认（2026-12-04）：凭据尚未申请；两个回调缺口一并修复；本次只做到「改代码 + 配置 + 门禁」，不碰 tag、不打生产包、不推远程。

## 背景：三个上线阻断缺口

ADR 0216 的功能代码已完整（后端 7 端点、两张表、迁移、审计、配置；前端登录页、绑定面板、探测 hook），但端到端链路存在三处断点，直接部署会导致线上微信登录不可用：

1. **登录回调无消费方**：`WECHAT_REDIRECT_URI` 指向后端 `GET /auth/wechat/callback`，该端点返回 JSON `TokenResponse`。浏览器整页跳回后只显示一段 JSON，`access_token` / `refresh_token` 不进 `localStorage`，用户仍是未登录态。
2. **绑定回调鉴权断裂**：`GET /auth/wechat/bind/callback` 经 `get_current_user` 校验 `Authorization` 头（`api/deps.py:157-159` 只认 header，不认 cookie），而 `WechatPanel.tsx:43-51` 用 `window.location.assign` 整页跳转，浏览器无法附带自定义头 → 真实扫码绑定回调必然 401。
3. **生产配置无法透传**：`docker-compose.prod.yml:36-59` 的 `environment` 显式枚举，无 `WECHAT_*` 也无 `env_file:`，`.env.prod.example` 里填了值也进不了应用容器 → 线上始终「未配置 → 501」。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「完成微信登录功能部署」 | 回调地址改指**前端页面**：`WECHAT_REDIRECT_URI=https://<域名>/wechat/callback`。前端新增公开路由 `/wechat/callback`（在 `ProtectedRoute` 之外），读 `code` / `state` → 调 `authApi.wechatCallback(code,state)` → 令牌落地 `localStorage`（`cndb_access_token` / `cndb_refresh_token`）并同步 zustand store → 跳 `/home`。后端 `GET /auth/wechat/callback` 端点**零改动**。 | `frontend/src/App.tsx`、`frontend/src/pages/auth/WechatCallbackPage.tsx`（新增）、`frontend/src/api/auth.ts`、`frontend/src/store/auth.ts` | 前端单测：回调页拿到 code/state 后写入 token、调用 me、跳转；e2e 桩：模拟微信回跳完成登录 |
| C2 | 同上（失败分支） | 回调返回 409 `wechat_not_bound` → 前端跳 `/login?wechat=not_bound`（复用 ADR 0216 C4 已有引导条）；其它错误（state 失效 / 换码失败 / 网络错）显示明确文案并提供「返回登录」入口，不把用户留在空白页。 | 同 C1 | 单测：409 跳引导；500 显示错误文案 |
| C3 | 同上（绑定） | 绑定回调同走前端页：点击绑定时 `sessionStorage` 记 `scene=bind`，微信回跳后回调页读 scene → 调 `authApi.wechatBindCallback(code,state)`。因前端 axios 拦截器（`client.ts:125-130`）从 `localStorage` 读 token 并自动加 `Authorization` 头，**后端 `bind/callback` 的 header 校验原样保留、零改动**。成功后跳回设置页「账号安全」页签并刷新绑定状态。 | `frontend/src/pages/settings/WechatPanel.tsx`、`frontend/src/pages/auth/WechatCallbackPage.tsx`、`frontend/src/api/auth.ts` | 单测：scene=bind 时调用绑定端点而非登录端点；成功后回跳设置页 |
| C4 | 同上（场景区分） | `scene`（`login` / `bind`）在发起授权时写入 `sessionStorage`，回调页读取后立即清除；缺失时默认 `login`（主流程优先），绑定场景误判时由后端 purpose 校验给出「请重新发起绑定」提示。不依赖微信对 `redirect_uri` 自带 query 的保留行为。 | `LoginPage.tsx`、`WechatPanel.tsx`、`WechatCallbackPage.tsx` | 单测：写入与清除；缺失默认 login |
| C5 | 同上（配置口径） | `WECHAT_REDIRECT_URI` 语义从「后端 API 路径」改为「前端页面地址」，`docs/DEPLOY_TENCENT.md` / `deploy/.env.prod.example` 同步；微信开放平台「授权回调域」按最终域名登记（用户自办，不在本次范围）。用户凭据尚未申请，无存量配置迁移成本。 | `docs/DEPLOY_TENCENT.md`、`deploy/.env.prod.example` | 文档检查；配置样例指向前端路由 |
| C6 | 同上（部署） | `docker-compose.prod.yml` 的 `app.environment` 显式透传 6 个变量：`WECHAT_APP_ID` / `WECHAT_APP_SECRET` / `WECHAT_REDIRECT_URI` / `WECHAT_AUTO_REGISTER` / `WECHAT_STATE_TTL_SECONDS` / `WECHAT_EXCHANGE_MAX_PER_MINUTE`，全部 `${VAR:-默认值}` 形式，密钥不写死。 | `docker-compose.prod.yml` | 渲染 compose 配置确认 6 个变量进入容器 env |
| C7 | 同上（门禁） | L2 门禁：`make check-fast` → `make go` → 前端定向测试 → `make pre-push`。不执行 tag、不打生产包、不推远程（H6）。 | 全体 | 门禁全绿 |
| C8 | 同上（边界） | 本次不做：微信开放平台应用申请 / 域名备案 / 回调域登记 / 生产环境变量填写 / 生产部署 —— 均为人工卡点，由运维在主凭据就绪后完成。 | — | 需求方确认 |

## 方案（S1，并入卡片）

**核心判断**：后端 7 个端点与鉴权口径完全够用，不需要改一行业务代码。缺口全在「浏览器整页跳转的回调没人接」。把 `WECHAT_REDIRECT_URI` 从后端 API 改指前端页面，前端页面用 axios 调后端端点，就同时解决两件事：

| 缺口 | 修复机制 |
|---|---|
| 登录回调显示 JSON、令牌不落地 | 前端回调页用 axios 调 `GET /auth/wechat/callback`，拿 JSON 后写 `localStorage` + store 再跳首页 —— 令牌落地路径与密码登录完全一致 |
| 绑定回调 401 | 同一个回调页，scene=bind 时调 `GET /auth/wechat/bind/callback`；axios 拦截器自动带 `Bearer`，后端 header 校验不变 |
| 生产 env 不透传 | compose 显式加 6 个变量 |

**为什么不用「后端 callback 返回 HTML 内嵌 JS 落地 token」**：违反 SPA 架构、token 出现在 HTML 里、CSP 与审计都更麻烦；前端回调页是更小的改动面。

**scene 为什么用 `sessionStorage` 而不是 `redirect_uri` query**：微信官方文档只承诺回跳时追加 `code`/`state`，未承诺保留 `redirect_uri` 自带 query（社区说法不一，标注「需核实」）。`sessionStorage` 同源跨整页跳转必然保留，不依赖微信行为，风险更低。

## 现状影响面

| # | 受影响能力 | 位置 | 处理 |
|---|---|---|---|
| 1 | 回调路径语义 | `docs/DEPLOY_TENCENT.md:188-209`、`deploy/.env.prod.example:111-124` | 改指前端页面地址 |
| 2 | 前端路由 | `frontend/src/App.tsx:101-105` | 新增公开路由 `/wechat/callback` |
| 3 | API 封装 | `frontend/src/api/auth.ts:48-63` | 新增 `wechatCallback` / `wechatBindCallback` |
| 4 | 令牌落地 | `frontend/src/store/auth.ts:60-66`、`frontend/src/api/client.ts:25-33` | 复用 `setToken` / `setRefreshToken`，新增 store action |
| 5 | 登录 / 绑定按钮 | `LoginPage.tsx:21-28`、`WechatPanel.tsx:43-53` | onSuccess 跳微信前写 scene |
| 6 | 生产 env | `docker-compose.prod.yml:36-59` | 加 6 个变量 |
| 7 | ADR 0216 | `docs/adr/0216-wechat-login-and-binding.md` | 落地状态补 P3、交接更新（不新增 ADR：无架构分叉、无 H 条目变化） |

## 未决问题

- [x] 是否改后端鉴权口径（去掉绑定回调 header 校验）：**否**。前端 axios 可带 header，后端零改动，风险最低。
- [x] scene 传递方式：`sessionStorage`，缺失默认 login。
- [x] 是否新建 ADR：**否**。S1 无架构分叉，方案并入本卡片，ADR 0216 只回填落地状态。
- [ ] 需求方确认本卡片（H5）：确认后进入实现。

## 落地

| 项 | 状态 | 代码落点 | 测试 |
|---|---|---|---|
| C1–C4 回调链路 | 已落地 | `frontend/src/pages/auth/WechatCallbackPage.tsx`、`frontend/src/App.tsx`、`frontend/src/api/auth.ts`、`frontend/src/store/auth.ts`、`frontend/src/api/client.ts`、`frontend/src/utils/wechatScene.ts`、`LoginPage.tsx`、`WechatPanel.tsx` | `WechatCallbackPage.test.tsx`、`wechatScene.test.ts` |
| C5 配置口径 | 已落地 | `docs/DEPLOY_TENCENT.md`、`deploy/.env.prod.example` | 文档检查 |
| C6 部署透传 | 已落地 | `docker-compose.prod.yml` | compose 渲染检查 |
| C7 门禁 | 进行中 | — | 本地门禁待跑 |
| C8 人工卡点 | 不在本次范围 | — | 运维申请开放平台应用 / 域名 / 凭据 / 生产部署 |

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 需求方确认卡片（2026-12-04「确认，开始实现」）
