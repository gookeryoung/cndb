# ADR 0116: 前端性能提升专项（首屏 / 文档按需加载 / 路由预取 / 性能门禁）

Status: Implemented（评审通过 2026-11-06）
Date: 2026-11-06
Related: `frontend/src/main.tsx`、`frontend/src/components/ProtectedRoute.tsx`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/workspace/TablesList.tsx`、`frontend/src/pages/grid/GridPage.tsx`、`frontend/src/pages/grid/useGridData.ts`、`frontend/scripts/bundle-budget.mjs`、`frontend/tests/e2e/perf/grid-lcp.spec.ts`、`docs/adr/0046-web-performance-bottlenecks.md`
需求卡片: `docs/requirements/0116-frontend-performance-program.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..C10），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 三条性能旅程与结构化基线 | 新增 `frontend/tests/e2e/perf/journeys.spec.ts`，复用现有 webServer + seed 夹具，串行 1 worker；输出 `test-results/perf/*.json`（LCP/FCP/TTFB、longtask、event timing、资源 transferSize）；基线存 `frontend/tests/e2e/perf/baselines.json`，按**分类容差**比较（体积类 ±15%，时序类 ±40%，见 D13），超限失败；CI 上传 artifact |
| C2 | 扩展 chunk 体积门禁 | 扩展 `frontend/scripts/bundle-budget.mjs` 的 `resolve`，新增 `moduleMarker`：读取 `dist/.vite/chunk-modules.json`，按模块路径定位 chunk 并汇总 gzip；新增 CSS / 字体总量与 6 个页面 chunk 条目 |
| C3 | 认证与 shell 路由 chunk 并行 | `main.tsx` 在 `createRoot().render()` 前判断 `getToken()` 与 `location.pathname`：命中 `/w/*` 时立即 `import('@/layouts/MainLayout')` 并预取对应落地页 chunk；不阻塞渲染，失败静默 |
| C4 | 首屏字体 ≤150 KB | 优先 `@fontsource-variable/inter`、`@fontsource-variable/outfit`、`@fontsource-variable/jetbrains-mono`（各保留 latin 子集）；若 variable 包体积不达标，再裁到 Inter 400/500/600 + Outfit 600/700 + Mono 400/500；同步更新 `fontAssets.test.ts` |
| C5 | 入口 gzip ≤215 KB | 先用 `chunk-modules.json` 归因入口内 `@rc-component/form`（pnpm patch 补 `sideEffects` + barrel 纯 re-export 使其可摇树），再把 axios 改为首次请求时动态加载；不改调用点、不重写为 fetch |
| C6 | 文档查看态不加载编辑器 | `MarkdownLiveEditor`、`ChartDesignerModal` 改 `React.lazy`；`viewMode === 'view'` 只渲染 `MarkdownPreview`；悬停编辑入口时预取编辑 chunk（查看态自身保持零 CodeMirror 请求）；`isAssetDoc` 路径不触发 Markdown 依赖 |
| C7 | 表行 hover 预取 | 新增 `frontend/src/pages/workspace/tablePrefetch.ts`：150–300ms 防抖后并行预取 `['table', key]`、`['table-views', wid, tid]` 与 `import('@/pages/grid/GridPage')`；行数据在「有快照」时立即按快照参数预取，无快照时等视图列表返回后按落地视图（`normalizeFilters` + `viewModeOf`）预取，queryKey 从 `useTableRecords` 抽出的唯一构造器读取 |
| C8 | 冷进表单次行请求 | `useGridViewStore` 增加按 `tableKey` 的 sessionStorage 快照（`cndb_grid_view_state_v1`）；`GridPage` 首帧若命中快照则直接 `viewStateOwned=true` 并按快照筛选请求；无快照时首笔行请求挂起到「视图列表返回且落地视图参数写入 store」后再发，不再先打一笔空筛选；视图列表为空时直接放行，不阻塞首屏 |
| C9 | RUM 复用既有端点 | `webVitals.ts` 保持 `window.__cndVitalsEndpoint` 单入口；补充 `path` + `navigationType` 字段；未配置端点时零请求；失败不重试、不影响交互 |
| C10 | 门禁收紧与文档回填 | LCP 先保留 5000ms，连续 10 次 CI 基线稳定后改为「中位数 +10%，硬上限 4500ms」；新增表格 INP/longtask 断言；每期回填 ADR 落地表、交接与 CHANGELOG |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 认证串行链：`loading` 为 true 时 `ProtectedRoute` 直接返回 Spin，子路由不渲染 | `frontend/src/components/ProtectedRoute.tsx:11-24`、`frontend/src/App.tsx:190-198` | `MainLayout` lazy chunk 下载被推迟到 `/auth/me` 返回后，慢网多一个 RTT | 确认 C3 |
| 2 | 首屏 12 个 `@fontsource` 字重静态引入 | `frontend/src/main.tsx:9-20` | 构建产物 12 个 woff2 共 233.7 KB；首屏文本按实际字重下载，仍有可裁剪空间 | 确认 C4 |
| 3 | 主入口 230 KB gzip（2026-11-06 analyze 构建） | `frontend/dist/assets/index-*.js` | react-dom / router 之外含 rc-form、axios 等可归因依赖，入口无预算余量 | 确认 C5 |
| 4 | 文档查看态静态引入 `MarkdownLiveEditor` 与 `ChartDesignerModal` | `frontend/src/pages/documents/DocumentEditorPage.tsx:73-123`、`:1690-1832` | 只读文档仍下载 CodeMirror（111 KB gzip）及其 lezer 语言包，页面 chunk 118 KB gzip | 确认 C6 |
| 5 | hover 仅预取表详情 | `frontend/src/pages/workspace/TablesList.tsx:248-256`、`frontend/src/layouts/MainLayout.tsx:169-176` | 点击进表仍需下载 GridPage 与 Table/Select/Picker 共享 chunk，并等视图 / 行数据 | 确认 C7 |
| 6 | 首帧 store 未归属当前表，先按空筛选请求行 | `frontend/src/pages/grid/GridPage.tsx:198-201`、`frontend/src/pages/grid/useGridData.ts:24-51` | 默认视图带筛选时产生两次行请求，并可能先闪现未筛选列表 | 确认 C8 |
| 7 | 体积门禁仅覆盖 11 个条目 | `frontend/scripts/bundle-budget.json` | 文档页、CodeMirror、CSS、字体可无声膨胀 | 确认 C2 |
| 8 | LCP 固定 5000ms；本机基线 ~1500ms，CI 3500–4800ms | `frontend/tests/e2e/perf/grid-lcp.spec.ts:19-21` | 阈值过松，真实回归难以触发；且缺少交互指标 | 确认 C10 |
| 9 | 设计装配已有 longtask 门禁，表格无 INP / longtask | `frontend/tests/e2e/perf/journeys.spec.ts` | 表格筛选、翻页、开详情缺基线 | 确认 C1 / C10 |

**核心缺陷（需求要补的）**：首屏把「认证 → shell chunk → 页面数据」串行化，文档查看把编辑态重依赖静态带入，而现有门禁只覆盖少数 chunk 与一个宽松 LCP，无法阻止真实回归。

设计目标（不变量）：

- **I1 首屏不新增串行依赖**：已登录用户的 auth 请求与 shell / 落地页 chunk 下载必须并行；匿名用户不得因预取产生额外请求。
- **I2 查看不加载编辑依赖**：文档查看态不得请求 CodeMirror、lezer 语言包或图表设计器；编辑能力与权限判定不得降级。
- **I3 预取不改变查询语义**：预取 queryKey、参数与服务端请求必须与正式 hook 完全一致；失败静默、可去抖，不得写入错误缓存。
- **I4 门禁可复现且不可放水**：性能读数同机串行、取中位数；预算调整必须带原因留痕，禁止改 omit / 白名单掩盖回归。
- **I5 零后端契约变更**：不新增 / 修改 API、数据模型、迁移与权限口径。

## Decision

### 1. 数据模型

无。前端新增一项本地缓存：`sessionStorage` 键 `cndb_grid_view_state_v1`，值为 `{ [wid/tid]: { viewId, filters, sorts, filterLogic, mode, offset, limit } }`，仅用于首帧命中，不参与持久化偏好。

### 2. 判定算法（唯一入口）

无业务判定。性能判定唯一入口为：

- `frontend/scripts/bundle-budget.mjs`：chunk gzip 体积的 FAIL 判据（`budget` 硬上限）。
- `frontend/tests/e2e/perf/journeys.spec.ts`：性能旅程基线比较入口（中位数 + 容差）。
- `frontend/scripts/perf-budget.mjs`：前端只读常量（LCP 硬上限、字体目标、文档页目标），仅测试与调试引用。

### 3. API 变更清单

无。

### 4. 边界与例外

1. 无 token 或路径不在 `/w/*` 时不预取 shell；匿名登录页只保留既有 AuthLayout 静态代码。
2. 预取失败（离线、401、chunk 404）必须静默，不改变页面错误态；正式请求失败才走既有错误边界。
3. 文档 `isAssetDoc`（PDF / Office / 图片 / PPTX 原件）继续走 `DocumentAssetView`，不因本方案引入 Markdown 依赖。
4. 只读用户不进入编辑态，不触发编辑器预取；权限判定仍以 `current_user_actions` 为准。
5. `sessionStorage` 不可用（隐私模式 / 配额满）时退化为原行为，不抛错。
6. LCP 阈值调整只在连续 10 次 CI 稳定基线后生效；未达标前保持 5000ms，避免抖动误伤。

### 5. 迁移

无后端迁移。前端本地缓存带版本键，结构变更时整键丢弃，不做数据迁移。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 启动 | `frontend/src/main.tsx` | token + `/w/*` 时预取 `MainLayout` 与落地页 chunk；字体 import 改为 variable / 裁剪字重 |
| 路由 | `frontend/src/App.tsx`、`frontend/src/components/ProtectedRoute.tsx` | 预取与认证并行；不改路由结构与权限门禁 |
| 文档 | `frontend/src/pages/documents/DocumentEditorPage.tsx` | `MarkdownLiveEditor`、`ChartDesignerModal` 改 lazy；查看态空闲预取编辑器；补 Suspense fallback |
| 表格 | `frontend/src/pages/workspace/TablesList.tsx`、`frontend/src/layouts/MainLayout.tsx` | 接入 `tablePrefetch`，hover 防抖后预取表 / 视图 / 首帧行 / GridPage chunk |
| 表格数据 | `frontend/src/pages/grid/GridPage.tsx`、`frontend/src/pages/grid/useGridData.ts`、`frontend/src/store/gridView.ts` | 首帧从 sessionStorage 种子化视图状态；抽出 queryKey 构造器供预取复用 |
| 观测 | `frontend/src/utils/webVitals.ts` | 补 `navigationType` 字段；保持单端点、静默失败 |
| 门禁 | `frontend/scripts/bundle-budget.mjs`、`frontend/scripts/bundle-budget.json` | `moduleMarker` 定位；新增 CSS / 字体 / 6 个页面 chunk 条目 |
| 测试 | `frontend/tests/e2e/perf`、相关单测 | 三条旅程、文档查看态无 CodeMirror、hover 预取、单次行请求、字体资产 |

### 7. 测试清单

**判定层（单测）**：

- `tablePrefetch.test.ts`：防抖窗口内只发一次预取；queryKey 与 `useTableRecords` 一致；失败静默。
- `gridViewSeed.test.ts`：sessionStorage 命中 / 未命中 / 损坏 / 配额异常；首帧筛选参数正确。
- `gridViewParams.test.ts`：视图模式映射、filters list/dict 归一化、落地视图选择顺序（预取与 GridPage 共用）。
- `fontAssets.test.ts`：字重集合与目标字节数；variable 包缺失时回退清单。
- `webVitals.test.ts`：未配置端点零请求；配置后字段包含 `path` / `navigationType`；sendBeacon 抛错不影响主流程。

**接口层**：无（零后端变更）。

**迁移 / 备份**：无。

**e2e（前端）**：

- `perf/journeys.spec.ts`：冷启动进表、文档查看态、表格交互三条旅程产出 JSON 并对比基线。
- `perf/document-open.spec.ts`：查看态网络无 `codemirror` / `@lezer` chunk；点击编辑后编辑器可见。
- `perf/grid-prefetch.spec.ts`：hover 后出现预取请求；未 hover 不请求；冷进表行请求次数 = 1。
- `perf/grid-lcp.spec.ts`：保留 LCP 硬上限；新增 INP / longtask 断言。
- 全量 e2e 回归：登录、表格、文档、设计打开不受影响。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 性能旅程 + 基线 + chunk / CSS / 字体预算扩展（C1 C2） | 低 |
| **P1** | 首屏并行预取、字体瘦身、入口归因减重（C3 C4 C5） | 中 |
| **P2** | 文档查看态懒加载编辑器与图表弹窗（C6） | 中 |
| **P3** | 表格 hover 预取、单次行请求、RUM 字段、门禁收紧（C7 C8 C9 C10） | 中 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体推进顺序 | 先度量与门禁，再首屏、文档、路由预取，分 P0–P3 | 无基线无法证明收益；文档懒加载单笔收益最大 | 直接并行改所有页面（无法归因、回归定位成本高） | `frontend/tests/e2e/perf`、`frontend/scripts/bundle-budget.mjs` |
| D2 | 性能度量方式 | Playwright 同机串行 + 结构化 JSON + 仓库基线 + 容差 | 复用既有 webServer / seed 夹具；可覆盖交互指标 | Lighthouse CI（环境方差大、无法稳定覆盖登录后交互） | `frontend/tests/e2e/perf/journeys.spec.ts` |
| D3 | chunk 预算定位方式 | `bundle-budget.mjs` 新增 `moduleMarker`，按 `chunk-modules.json` 模块归属定位并汇总 gzip | hash 文件名会随构建变化；模块归属稳定 | 手写 hash `assetPattern`（每次构建失效）；引入 `manualChunks` 强制命名（可能改变分包与加载顺序） | `frontend/scripts/bundle-budget.mjs` |
| D4 | 首屏认证与 shell 关系 | token 存在且 `/w/*` 时并行预取 `MainLayout` 与落地页 chunk，不阻塞认证 | 消除一个 RTT + chunk 下载串行；匿名不预取 | 缓存 `user` 后跳过 `/auth/me`（角色 / 权限闪烁，安全口径放松）；等待认证后再预取（无收益） | `frontend/src/main.tsx` |
| D5 | 字体瘦身方式 | 优先 variable 字体，目标首屏字体 ≤150 KB；视觉截图兜底 | 12 字重 233.7 KB，variable 可覆盖多字重 | 引入 CDN（违背本地打包口径）；全量改系统字体（品牌与排版回归） | `frontend/src/main.tsx`、`frontend/package.json` |
| D6 | 入口减重范围 | 先归因移出 `@rc-component/form`（pnpm patch 可摇树）；仍超 215 KB 时把 axios 改为首次请求按需加载 | rc-form 在入口约 46 KB 原始体积；axios 约 120 KB 原始体积，按需加载既减入口又不改 401 / 错误归一语义 | 无归因直接重写 axios 为 fetch（上传进度 / 取消 / 测试面风险大）；升级 / 降级 react-router（非本期收益点，风险大） | `frontend/src/api/client.ts`、`frontend/patches/@rc-component__form@1.8.6.patch` |
| D7 | 文档查看态加载边界 | `MarkdownLiveEditor` 与 `ChartDesignerModal` lazy；查看态只保留 `MarkdownPreview` | 查看是主路径；CodeMirror 111 KB + lezer 语言包只在编辑需要 | 按文件类型拆包（md 文档无法区分查看 / 编辑）；继续静态引入但异步初始化（仍占下载与解析） | `frontend/src/pages/documents/DocumentEditorPage.tsx` |
| D8 | 表格预取范围 | hover 防抖后预取表详情、视图、首帧行与 GridPage chunk；无快照时行参数等视图列表返回后按落地视图派生 | 点击进表是高频路径；queryKey 与正式 hook 一致可命中缓存 | 预取全部行 / 全部表（带宽浪费、后端压力）；仅预取表详情（现状不足） | `frontend/src/pages/workspace/tablePrefetch.ts` |
| D9 | 冷进表请求收敛 | 按表 sessionStorage 种子化视图状态；无快照时首笔行请求挂起到落地视图参数就位（视图为空直接放行） | 消除两次行请求与未筛选闪现 | 等视图加载后再请求（多一个 RTT）；取消空筛选兜底（无默认视图的表可能空白） | `frontend/src/pages/grid/GridPage.tsx`、`frontend/src/pages/grid/useGridData.ts` |
| D10 | RUM 接入 | 复用 `window.__cndVitalsEndpoint`，补 `navigationType`，未配置零请求 | 项目暂无监控后端；避免本期扩后端 | 自建采集 / 存储服务（超出前端专项，需独立 ADR） | `frontend/src/utils/webVitals.ts` |
| D11 | LCP 阈值收紧节奏 | 连续 10 次 CI 稳定后启用「中位数 +10%」与 4500ms 硬上限 | 当前 3500–4800ms 波动，立即收紧会误伤 | 立即改为 3000ms（runner 方差大）；继续固定 5000ms（无法拦截回归） | `frontend/tests/e2e/perf/grid-lcp.spec.ts` |
| D12 | `MainLayout` 全量重挂 | 先 profiling，仅当暖缓存切换 >300ms 且改动可控时才处理；非必达 | `key={location}` 承载页面切换状态隔离，移除有串扰风险 | 直接移除 key（跨表状态 / 滚动 / 弹窗串扰）；本期强制 keep-alive（复杂度超收益） | `frontend/src/layouts/MainLayout.tsx` |
| D13 | 性能门禁的容差口径 | 按指标类别分开：体积类（js / css / font / total bytes）±15%，时序类（lcp / fcp）±40% | 体积是确定性的（同代码跨 runner 差 ≤0.3%），时序是机器相关的（实测跨 4 个 Azure region spread +31%，同一次 run 内各旅程同高同低 = 整机双峰）；`perf-baseline-ci.mjs` 每次只在一台 runner 采 N 轮，中位数天生是单机读数，重采盖不住跨机器方差（实测 5 条旅程全部 2/4 次假阳性） | 继续收紧到 +15%（假阳性率 ~50%，门禁失去意义）；改为纯绝对阈值（丢失回归灵敏度） | `frontend/tests/e2e/perf/journeys.spec.ts`、`grid-lcp.spec.ts` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：只读文档打开体积预计从约 289 KB gzip 降至 ≤150 KB；首屏字体与入口各降一档；认证与 shell 并行缩短首屏关键路径；表格点击命中预取缓存；体积与交互门禁可拦截真实回归。
- **负向**：一次构建 / 一次 perf 旅程的 CI 时间增加；hover 预取增加少量后台请求；字体替换与懒加载需要视觉回归兜底。
- **风险与缓解**：懒加载编辑器首帧延迟 → 编辑入口 hover 预取 + Suspense 骨架；字体视觉差异 → `fontAssets.test.ts` + 关键页面截图；预算收紧误伤 → 先按实测冻结基线，超基线只 warn 一个迭代后再 FAIL；预取污染缓存 → queryKey 唯一构造器 + 失败静默 + 测试断言；axios 按需加载 → chunk 在模块求值时即并行下载，首个请求 await 加载，401 / 错误归一逻辑不变。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 读路径性能 | 表列表 / 记录查询 | 本 ADR 只加前端预取与单次请求，不改后端分页与截断口径 | ADR 0046 |
| 字体与排版 | `frontend/src/main.tsx`、`frontend/src/theme` | 字重集合由本 ADR 调整，排版 token 不变 | ADR 0031 |
| 浏览器兼容 | `frontend/src/compat` | variable 字体与 lazy 不得破坏 Chrome 81 基线；老内核仍走现有垫片 | ADR 0026 |
| React / antd 运行栈 | `frontend/package.json` | 不升级运行时大版本；入口减重不改 antd 版本 | ADR 0074 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/scripts/bundle-budget.mjs`（entryCss / fonts〔仅首屏入口 CSS 引用的 woff2〕 / moduleMarker 三种 resolve）、`frontend/scripts/bundle-budget.json`（9 个新条目）、`frontend/tests/e2e/perf/journeys.spec.ts`、`frontend/tests/e2e/perf/baselines.json` | `frontend/tests/e2e/perf/journeys.spec.ts`、`frontend/tests/e2e/perf/journeys.spec.ts` | `204f60ec` |
| P1 | 已落地 | `frontend/src/main.tsx`（认证并行预取 + 7 字重）、`frontend/src/api/client.ts`（axios 按需加载）、`frontend/patches/@rc-component__form@1.8.6.patch`（barrel 摇树）、`frontend/scripts/check-patches.mjs`（补丁形态守门） | `frontend/src/theme/fontAssets.test.ts`、`frontend/src/api/client.test.ts`；入口实测 198 KiB / 字体 142 KiB | `204f60ec` |
| P2 | 已落地 | `frontend/src/pages/documents/DocumentEditorPage.tsx`（编辑器 / 图表弹窗 lazy + 编辑入口 hover 预取） | `frontend/tests/e2e/perf/document-open.spec.ts`；文档页实测 29 KiB | `204f60ec` |
| P3 | 已落地 | `frontend/src/pages/workspace/tablePrefetch.ts`、`frontend/src/pages/grid/gridViewSeed.ts`、`frontend/src/pages/grid/gridViewParams.ts`、`frontend/src/store/gridView.ts`、`frontend/src/pages/grid/GridPage.tsx`、`frontend/src/pages/grid/useGridData.ts`、`frontend/src/api/hooks.ts`、`frontend/src/utils/webVitals.ts`、`frontend/tests/e2e/perf/grid-lcp.spec.ts`（LCP 阈值改为 min(基线中位数×1.1, 4500ms)）、`frontend/scripts/perf-baseline.mjs`（门禁指标白名单 GATED_METRICS）、`frontend/tests/e2e/perf/baselines.json`（local / ci 两段基线均已回填） | `frontend/src/pages/workspace/tablePrefetch.test.ts`、`frontend/src/pages/grid/gridViewSeed.test.ts`、`frontend/src/pages/grid/gridViewParams.test.ts`、`frontend/src/store/gridView.test.ts`、`frontend/src/utils/webVitals.test.ts`、`frontend/tests/e2e/perf/grid-prefetch.spec.ts`、`frontend/tests/e2e/perf/grid-lcp.spec.ts`、`frontend/tests/e2e/perf/journeys.spec.ts` | `204f60ec` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0-P3 全部已落地。
- 已完成：P0 预算扩展与性能旅程；P1 认证并行预取 / 字体 7 字重 / 入口 198 KiB；P2 文档页 lazy 后 29 KiB；P3 表格 hover 预取（无快照时先视图后行）/ sessionStorage 种子化 / 无快照首笔行请求挂起到落地视图 / RUM `navigationType`
- 已落地（2026-11-27）：LCP 阈值改为 `min(同环境基线中位数 × 1.1, 4500ms)`（`grid-lcp.spec.ts::resolveLcpLimit`），基线缺失时回退 5000ms 只记录不收紧；`local` 基线已用 3 轮读数中位数回填；门禁指标白名单收窄到「加载时序 + 体积」（`perf-baseline.mjs::GATED_METRICS`）。
- `ci` 基线已回填（2026-11-27）：以 CI 口径采集——`CI=true` + 隔离后端（`frontend/scripts/e2e-server.py`）+ 静态产物，连续 3 轮 `frontend/tests/e2e/perf` 取中位数写入 `baselines.json.ci`（coldGrid.lcp 812ms → 阈值 min(894, 4500)）。之后 CI 上再跑 `pnpm perf:baseline:ci` 可随时刷新。
- 下一步：无。若 CI runner 与本机读数长期偏离，按 §已知坑「必须用 CI artifact 的 `test-results/perf/journeys.json` 回填」重新采集，不要手改数字。
- 已知坑：`baselines.json` 的 `local` / `ci` 均已回填；刷新必须至少 3 轮同环境读数且经 `perf-baseline.mjs` 写入（脚本拒绝单次读数，避免把抖动固化进门槛）；**`pnpm perf:baseline:ci` 在 Windows 上会 `spawn EINVAL`**（用 `pnpm.cmd` 走 `spawn` 的平台限制，CI 是 Linux 不受影响）——本机等价采集方式：`CI=true npx playwright test --project=chromium-authed tests/e2e/perf --workers=1` 重复 3 次，把 `test-results/perf/journeys.json` 各存一份后跑 `node scripts/perf-baseline.mjs <3 份> --reason "..."`；**计数类指标（longTaskCount / eventCount / longTaskMax / eventMax）不得进基线**——实测同一份代码 3 轮里 eventCount 在 99~115 之间跳动，写进 ±15% 门禁会把调度抖动判成回归（已用 `GATED_METRICS` 白名单挡住，仍写进 journeys.json 供人工观察）；`perf-baseline-ci.mjs` 的每轮快照放在系统临时目录而非 `test-results/`，因为 Playwright 每轮启动会清空该目录、跨轮快照会丢；首屏字体 preload 在 `vite.config.ts` 的 `font-preload` 插件里按 `inter-latin-(400|500)` 产物名注入，改字体包或字重口径时要同步正则；`dist/.vite/chunk-modules.json` 只在 build 后存在；CodeMirror chunk 归属靠模块路径匹配，改文件名不影响断言；axios 按需加载后首个请求需等 chunk，本地 dev 会多一次请求但无功能变化；性能用例必须走已发布文档（`?parent=&status=published` 深链），草稿默认进编辑态会把编辑器 chunk 带进来
- 最近一次全绿：`make flow`（6704 passed / 3 skipped）、前端全量单测、`pnpm build` 与 `pnpm bundle:budget`、`pnpm e2e --project=chromium-authed tests/e2e/perf --workers=1`（10 passed）、`pnpm perf:baseline:ci --runs 3` 端到端自检（写入后已还原）（2026-11-07）；2026-11-27 LCP 阈值收紧 + `local` / `ci` 基线回填后，`frontend/tests/e2e/perf` 连续 5 轮 12 passed 稳定（coldGrid.lcp 812~820ms，阈值 894ms）。
- **容差分类（2026-11-29，D13）**：`journeys.spec.ts` 与 `grid-lcp.spec.ts` 的基线容差按指标类别拆开——体积类（js / css / font / total bytes）保持 ±15%，时序类（lcp / fcp）放宽到 ±40%。依据是真 runner 实测：同一份代码在 4 台不同 Azure region 上 `coldGrid.lcp` = 524 / 532 / 656 / 688ms（spread +31%），且同一次 run 内 5 条旅程的 lcp 同高同低（整机双峰），而 `jsBytes` 只差 0.3%；按旧 ±15% 口径，同一份代码 5 条旅程**全部 2/4 次**超阈值（假阳性率约 50%）。根因是 `perf-baseline-ci.mjs` 每次 job 只在**一台** runner 上跑 N 轮，中位数天生是单机读数，重采多少次都盖不住跨机器方差，所以这不是「基线没采好」而是口径与采集方式不匹配。真回归兜底不依赖基线：硬上限 lcp/fcp 4500ms、eventMax 600ms、longTaskMax 400ms、DOM ≤8000，且体积指标仍是紧口径（+20% 必红）。反向验证：把时序 +50% 代入新口径，3 条旅程的 lcp/fcp 全部判红；历史 4 次 CI 读数 120/120 通过。
- 观察项：本次回填过程中 `journeys.spec.ts` 的「表格内联编辑」出现过 1 次未留痕失败（无 trace 保留，随后连续 5 轮全绿），暂无法归因；若再次出现按 §已知坑先看 `test-results/perf/journeys.json` 与 Playwright trace 判定是读数抖动还是真实回归。
- **已归因（2026-11-30）：`gotoGrid` 的「双 document 加载」把一次额外冷启动算进了旅程**（上条观察项的答案）。提交 `29ba9ac6` 为适配落地页改 `/home`，在 `gotoGrid` 里插入了第二次 `page.goto("/w")`。`page.goto` 是整页重载，`performance` 时间线重置，指标只反映**第二个**文档；而 `/w` 无 `wid` 时被 `MainLayout` 的 `if (wsLoading) return <div>加载中…</div>` 挡住，必须等 `GET /workspaces` 返回才画首帧 —— 于是读数变成「再走一遍 /auth/me + workspaces + 整个 shell 挂载」。
  - 判据（不是回归，是测法漂移）：失败 run `46324162089` 里 4 条走 `gotoGrid` 的旅程 lcp ×1.34~1.40 / fcp ×1.47~1.49，而唯一不走它的「打开文档查看态」稳在 ×1.04；`jsBytes` 只差 0.5%（体积确定性指标正常）。
  - 同机同服务 A/B（只改导航语义）：单 document（`goto("/")` → SPA 点 rail `home-nav-all`）fcp 468~516ms；双 document（`goto("/w")`）fcp **804~868ms**，×1.7。
  - 修复：`journeys.spec.ts` / `grid-lcp.spec.ts` 的 `gotoGrid` 改经 rail 的「全部工作区」入口点击进入（`navigate` 是 SPA 跳转，不重置时间线），并在两处写明「整个旅程只允许一次 document 加载」。修后 6 条旅程连续 2 轮通过。
  - **口径约束（后续改 `gotoGrid` 必读）**：LCP / FCP 是 document 级指标，基线按「单次 boot」采集；任何为适配路由而追加的 `page.goto` 都会让四条旅程集体假阳性。要改落地页路径就改**点击目标**，不要加 `goto`。
- **已归因并修正（2026-12-01）：LCP 观测窗口在「首次用户输入」时就关闭，旧测法量的是首页而不是目标页**（上一条「单文档」结论只对了一半，`gotoGrid` 改成 SPA 点击仍不够）。
  - 决定性证据（`PerformanceObserver` + `history.pushState` 插桩，3 轮一致）：`lcp 420ms DIV.cn-state`（/home）→ `lcp 580ms`（/home）→ `input 643ms pointerdown` → `route 645ms /w` → `route 1024ms /w/1/tables` → `route 1214ms /w/1/tables/22`（**此后无任何 LCP 条目**）。W3C LCP 规范：观测窗口在首次输入（pointerdown / keydown / scroll）时终止。所以「点 rail 进 /w」那一次点击就把窗口关了，`coldGrid.lcp` 量到的是 `/home`；`documentView` 的「goto 列表页 → goto 深链 → 点行」同病。
  - 这解释了历史读数为何在同一 run 内各旅程 lcp 在 ~480 与 ~820 间**随机**跳动（此前被误判为 D13 的「整机双峰」）：能否被首页那个更大的 `P.cn-home-card-empty-text`（12960px，远大于表格 3129px）抢到最大候选，取决于它恰好在点击前还是点击后绘制。同期 `jsBytes` 始终稳定在 ±1.5%，可作「代码未变」的对照。
  - 修复：`gotoGrid` 与文档查看态用例一律改成 **`page.goto` 直达目标 URL**（表页 URL 由 `getWorkspaceId` / `getTableId` 解析；文档 URL 由 `docFixtures.publishedDocUrl` 走 `page.request` 查 tree API 得到）。全程零点击，窗口覆盖整个目标页首屏。`publishedDocUrl` 从「列表页深链」改为**文档深链**，查询也从 `page.evaluate` 换成 `page.request`（导航前页面停在 `about:blank`，读 localStorage 会抛 SecurityError）。
  - 基线处置：`local` 段用新测法 3 轮中位数经 `perf-baseline.mjs` 重采（lcp 冷进表 872 / 文档 740 / 交互 688 / 翻页 696 / 内联编辑 692）。**`ci` 段已清空**——旧值是旧测法采的，与新测法不可比，且 ADR 明确禁止用本机读数冒充 runner；空段按既有口径「缺失只记录不判 FAIL」，故 CI 立即恢复绿，等 `workflow_dispatch` 跑 `perf-baseline` job（`inputs.perf_baseline_runs>0`）用真 runner 读数回填。
  - **口径约束（后续改性能用例必读）**：document 级指标（lcp / fcp）的旅程**不得包含任何点击**，否则窗口提前关闭、量到上一页。要进目标页就 `page.goto` 直达并用 `data-testid` 等就绪信号等待；只有在量「交互后」指标（INP / eventMax / longTask）时才允许点击，且此时不应再断言 document 级 lcp/fcp。
  - 验证：`frontend/tests/e2e/perf/journeys.spec.ts` + `grid-lcp.spec.ts` 共 7 例，CI 模式 3 轮全绿（`ci` 段空 → 只记录）、本地模式 3 轮全绿（对重采后的 `local` 段判定）；读数从「480/820 随机双峰」收敛到 660~792 的窄区间。
- **已修复（2026-12-01 续）：表页首屏渲染假空态，用户可见且污染 LCP**。把 `grid-lcp` 与 `journeys` 统一到一份采集实现后，两个 spec 仍差 140~200ms，继续追到真正的 LCP 元素是 `DIV.ant-empty-description`（7650px）。埋点时间线（员工表，3 轮一致）：
  ```
  loading-shown  t=106
  lcp  924ms  P.
  empty-shown  t=1061   ← 渲染「这张表还没有数据」
  lcp 1084ms  DIV.ant-empty-description
  rows-shown   t=1137   ← 真实行才到位
  ```
  根因是 `GridPage` 用 `isLoading`（只覆盖表**元数据**查询 `useTable`）决定渲染骨架屏；元数据一回来就挂 `GridTableSection`，而**行数据仍在请求**（`rowsFetching` 以 `loading` 传给 antd Table）。antd 的 `loading` 只叠一层 spin，`locale.emptyText` 仍会进 DOM 并参与绘制，于是用户先看到「这张表还没有数据」闪一下、再被真实行替换 —— 这不只是性能问题，是**可见的交互缺陷**（每张有数据的表首次打开都会闪）。修复：`gridTableSection.tsx` 的 `emptyText` 改为「首屏取数中（`isLoading && rows.length === 0`）渲染骨架占位 `grid-first-load-placeholder`，否则才是真空态 `grid-empty-state`」；新增 `gridTableSection.emptyState.test.tsx` 3 例钉住三条分支（取数中不显示空态 / 取数完且无数据才显示 / 已有行时都不显示）。
- **采集实现收敛为一份（2026-12-01 续）**：`grid-lcp.spec.ts` 与 `journeys.spec.ts` 测的是**同一个**「冷启动进表」旅程，此前各写一套采集，等待时长还不一致（`grid-lcp` 在页面就绪后才建观察器、再多等 200ms），同一页面读出 680 vs 1136，两条用例对同一份基线得出相反结论。现统一到 `frontend/tests/e2e/perf/metrics.ts`（`installObservers` / `collectMetrics` / `navigationTiming`），两处只调用、不再各自实现。**口径**：观察器必须在导航前用 `addInitScript` 注册（document 起点才能捕获早期条目），并在「就绪信号 + 双 rAF + 200ms」这一个固定时刻读一次；LCP 在无用户输入时不会自行收敛，任何「再多等一会儿」都会把更晚的候选算进来，让读数变成等待时长的函数。改等待时长必须同时重采基线。
- 基线：修复假空态后 `local` 段用 3 轮中位数重采（coldGrid 960 / documentView 756 / gridInteraction 672 / gridPaging 676 / gridInlineEdit 696；`coldGrid` 单跑约 940~960、与其它旅程同进程合跑约 680，采集命令与门禁命令一致）。`ci` 段仍是 run 46540923269 的真 runner 读数，**假空态修复会显著降低它**，需再跑一次 `workflow_dispatch`（`perf_baseline_runs=3`）刷新；在此之前 `ci` 门禁偏松（基线偏高约 100~400ms），不会误报。
- **基线采集改为「多 runner 采样 + 合并」（2026-12-01，D13 的正面解法）**：修完假空态后用 `workflow_dispatch` 重采 `ci` 基线，采出 coldGrid 996ms，而**同一个 run** 里普通 E2E job 的 `journeys` 读到 772ms —— 同一份代码、同一天、差 224ms。核实不是回归也不是抖动：采集 job 自己 3 轮读数是 988/996/996（很稳），说明**那台机器整体偏慢**。这正是 D13 记录的根因：`perf-baseline-ci.mjs --runs N` 只在**一台**机器上重复，中位数天生是单机读数，重复多少轮都盖不住机器间差异。此前的处置（把容差放宽到 +40%）只是绕开症状。
  - 修法：采集拆两段。① `perf-baseline-sample` 矩阵 4 台 runner，各自 `pnpm perf:baseline:ci --runs N --out perf-runs/shard-<i>` **只采集并导出读数**（artifact `perf-samples-<i>`）；② `perf-baseline-merge` 汇总 job 下载全部 `perf-samples-*` 到 `frontend/scripts/perf-budget.mjs`，跑新增的 `frontend/scripts/perf-baseline-merge.mjs` 合并后交给 `perf-baseline.mjs` 取中位数。样本同时覆盖 4 台机器，中位数才代表「门禁实际会落在什么机器上」。
  - `--out` 模式的语义差异：**不受「至少 3 轮」约束**（样本量由矩阵决定，单台跑 1 轮合法），样本量门槛下沉到合并端（合并后仍需 ≥3 份，且必须全部是 `environment: ci`，混入 `local` 直接拒绝）。这两条在本地都验证过（4 分片合并成功；把一份改成 `local` 后正确拒绝）。
  - `perf-baseline-merge.mjs` 只做「收集 + 校验 + 转交」，取中位数与 `GATED_METRICS` 白名单仍只在 `perf-baseline.mjs` 一处实现（同一规则只维护一处）。
  - 为什么不再直接用普通 E2E job 的 `journeys.json` 回填：那份读数只有 1 份、且只来自当次那一台机器，等价于「单机单次」，比多机中位数更不可靠。
  - 首次多机采样（run 46576322175，4 台 × 3 轮 = 12 份）验证了机制的必要性：4 台机器的 `coldGrid.lcp` 分成三档 —— 784 / 800（快机）、1004 / 1008（慢机），单台最小值 764、最大值 1188（**跨机 spread +55%**）。单机采样必然踩到某一档，这就是此前「同一份代码时而全绿时而全红」的机制性原因，也说明 D13 把容差放宽到 +40% 仍不够。
  - `ci` 段已用这 12 份读数合并刷新：coldGrid 896 / documentView 1134 / gridInteraction 908 / gridPaging 902 / gridInlineEdit 900。中位数同时覆盖快慢档，阈值（×1.4）落在 1254~1588，不会再因落到慢机而误报。
  - 反向验证：把 `ci.coldGrid.lcp` 人为压到 300ms 后，实测 688ms 被判红（阈值 420ms），确认门禁没有被削弱。
  - **残留限制（已知，不掩饰）**：单轮采样只覆盖 4 台 runner，而机器档位分布不均。连续两轮 `workflow_dispatch` 的合并结果分别是 coldGrid **896** 与 **798**（差 98ms）——第一轮分到 2 快 2 慢（800/1004/1008/784），第二轮 4 台恰好都在快档。也就是说多机采样把「单机读数」的偏差从 ±250ms 压到 ±100ms 量级，但没有消除：**基线值仍取决于这一轮抽到哪些机器**。
    这意味着两点：① 不必追求「基线绝对精确」，它是门禁的参照物而非 SLA；② 若某次 CI 全红且时序指标整体偏高 100~200ms，先怀疑这一轮落在了慢机档，而不是直接判定回归——判据仍是「`jsBytes` 等体积指标是否同时变差」（体积是确定性的，代码没改就不会动）。真要进一步收敛，需要把采样扩到更多机器或改用「每台机器各自与自身历史比」的口径，属后续议题。
