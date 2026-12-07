# 需求卡片：待我处理页（收件箱）的 UI 布局与美化

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0233（S1，无 ADR：纯前端表现层收敛，不改数据 / 接口 / 权限口径）
- 来源 / 提出人：用户（「针对待我处理页面的 UI 布局和美化制定方案」）
- 日期：2026-12-07
- 关联 ADR：无（上游口径沿用 ADR 0229 P0/P3 的收件箱契约、ADR 0213 D2/D3/D7 的页头与行原语、ADR 0160 I3 的「徽标只给数字」）
- 上游卡片：`docs/requirements/0229-review-dispatch-and-inbox.md`（C1 / C2 / C13 / C16 是本卡的硬边界）

## 需求原句（逐字）

> 针对待我处理页面的UI布局和美化制定方案

## 可实施约束（C1..Cn）

本卡只改**表现层**：`GET /api/v1/inbox` 的载荷白名单（ADR 0229 I4 / H17 / H53）、
`collect_pending` 单一入口（ADR 0229 C2）、`counts` 全量语义（ADR 0229 边界 6）一律不动。
所有「现状」条目均已按代码核实，`file:line` 以本卡提交时的 `main` 为准。

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「UI 布局」 | 页头改用 `components/PageHead.tsx`（ADR 0213 D2 的唯一实现）：`icon` = `InboxOutlined`、`title` = 待我处理、`subtitle` 放「共 N 条 · 最久等待 X」、`actions` 放刷新按钮；**删除**现状 `<header class="cn-page-header">` + `<h2 class="cn-page-title">`（这两个类全仓无 CSS 定义，是裸 `h2`） | `frontend/src/pages/inbox/InboxPage.tsx` | 前端单测：`inbox-page` 下存在 `.cn-page-head` / `.cn-page-head-title`；`grep -r cn-page-header frontend/src` 为 0 |
| C2 | 「UI 布局」 | 类型分组改用 `components/SectionBox.tsx` 的 `flush` 变体（外框由 `.cn-box` 承担、行分隔线满宽），计数改用中性胶囊 `.cn-ws-tab-count`；**删除**手写 `.cn-inbox-group` / `-title` / `-count` 与 antd `Badge` 的 `margin-inline-start: auto` 补丁 | 同上、`frontend/src/pages/inbox/InboxPage.css` | 前端单测：`inbox-group-<kind>` 命中 `.cn-box--flush`；CSS 中不再有 `.cn-inbox-group` 系列 |
| C3 | 「布局」 | 行改用 `components/SelectableListRow`（`className="cn-list-item cn-inbox-row"`）+ `components/CnListMeta`（标题行 + 描述行），继承 `.cn-qc-row` 的 hover / 左品牌色边线与满宽分隔线（`.cn-inbox-row + .cn-inbox-row`）；**整行可点**（`cursor: pointer`），尾部「去处理」按钮保留为键盘可达路径并 `stopPropagation` 防双跳 | 同上 | 前端单测：点击行与点击按钮落到同一路由；行元素含 `cn-qc-row--selectable` |
| C4 | 「美化」 | 类型筛选用自绘 chip 行（`.cn-inbox-chips` / `.cn-inbox-chip` / `--active`）替换 antd `Segmented`：**容器保留 `data-testid="inbox-filter"`**、`count === 0` 的类型 chip 置 `disabled`（仍可见，保留可发现性）、数字仍取 `counts`（全量，不随筛选变化，ADR 0229 边界 6） | `InboxPage.tsx`、`InboxPage.css` | 前端单测：chip 数字在筛选后不变；0 值 chip `disabled`；e2e `inbox.spec.ts` 的 `inbox-filter` 断言不破 |
| C5 | 「布局」 | 行内补**工作区上下文**：复用 `useQuery(['workspaces'], workspaceApi.list)` 的既有缓存做 `workspace_id → name` 映射（与首页 / 切换器同 key，**零新增请求**），名称超长省略、`title` 悬停给全名；**不改后端载荷、不加字段** | `InboxPage.tsx` | 前端单测：msw 打桩 `['workspaces']` 后行内出现工作区名；请求计数不增加 |
| C6 | 「美化」 | 紧急度收敛为一列标记：新增纯函数 `dueState(due_at, now)` → `overdue` / `soon` / `normal`，超期用既有语义底 `--cn-bg-danger-subtle`、未到期中性底；`priority` / `stale` 保留语义标签，`age_hours` 移右侧并 `tabular-nums` 对齐；**不新增 `--cn-*` token**（只用已有语义变量） | `InboxPage.tsx`、`InboxPage.css` | 前端单测：`dueState` 三档（已超期 / 48h 内 / 正常）各 1 例 |
| C7 | 「美化」 | 归属理由文案**保持单个文本节点**（`reasons.join(' · ')` 后整体包一层弱化样式），不得拆成多个 span / Tag —— 现有单测按整串 `getByText('我是表所有者 · 我是工作区所有者')` 断言 | `InboxPage.tsx` | 现有 `InboxPage.test.tsx` 的归属理由用例不改即通过 |
| C8 | 「布局」 | 状态态统一：加载态在 `.cn-box--flush` 内给 3 行骨架（保留 `data-testid="inbox-loading"`）；空态 / 错误态用 `<Empty className="cn-state">`（对齐 `pages/admin/UsersPage.tsx:650` 口径）；`partial` 由裸文本升为 `Alert type="warning" showIcon`；分页截断提示移入分组盒脚（`.cn-box-foot`），不悬挂页尾 | `InboxPage.tsx`、`InboxPage.css` | 前端单测：`inbox-loading` / `inbox-empty` / `inbox-error` / `inbox-partial` / `inbox-truncated` 五个 testid 全部命中（e2e 依赖） |
| C9 | 「布局」 | 响应式只用既有两档断点（H30）：`≤767.98px` 页头操作区独占整行（`.cn-page-head-actions` 已内置该规则）+ chip 行横向滚动 + 行改上下两段；`≤575.98px` 标记列降到标题下方；标题由 `nowrap + ellipsis` 改为**最多 2 行截断**（`-webkit-line-clamp: 2`） | `InboxPage.css` | `make frontend-coverage`（H30 断点白名单）+ 目视 |
| C10 | 「UI 布局」 | 修 `itemHref` 的路由口径：现状写的是 `/w/{wid}/t/{tid}/…` 与 `/w/{wid}/change-requests`、`/w/{wid}/issues`，`App.tsx` 里**没有**这些路径（真实路径在 `tables/` 段下），所有「去处理」都落到 catch-all 重定向回 `/home`。改为 `tables/{tid}/change-requests` / `tables/change-requests` / `tables/{tid}/issues` / `tables/issues`；文档修改申请只有工作区级 `documents/change-requests`（不存在按文档收窄的路由） | `InboxPage.tsx` | 前端单测：`itemHref` 覆盖五 kind 且单表 / 工作区级两种入参各 1 例，断言值与 `App.tsx` 路由逐字对齐 |
| C11 | 「美化」 | 样式落点（DESIGN_SYSTEM §1.1）：新增类只进 `pages/inbox/InboxPage.css`（仅此页使用），**不往 `index.css` 加**；只用 `--cn-*` 标尺与颜色、静态边界 1px `--cn-border`（H25）、断点两档（H30）、不新增 `[style*="..."]` 兜底 | `InboxPage.css` | `make check-fast`（`tokens.test.ts` 扫全部 `.css`）+ `make pre-push`（`check-browser-compat --strict`） |
| C12 | 边界（不做） | 不做：虚拟滚动 / 新增前端依赖；不改后端载荷或新增接口；不新增通知表 / 推送；不把分组做成默认收起（会破坏「一眼看全」）；不重构 `Segmented` 以外的公共组件；不把 `.cn-inbox-*` 提升为全局原语 | — | 需求方确认 |

## 现状影响面（已核实，代码为准）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 页头用 `.cn-page-header` / `.cn-page-title`，**全仓 CSS 无这两个类**（`grep -c` 均为 0） | `frontend/src/pages/inbox/InboxPage.tsx:156`、`:158` | 裸 `h2` + 默认外边距，刷新按钮不右对齐；与 ADR 0213 D2 原语脱节 | C1 |
| 2 | 分组手写 `section.cn-inbox-group` + `h3` + antd `Badge` | `InboxPage.tsx:109-119`、`InboxPage.css:16-38` | 与 `SectionBox` 重复实现「1px 描边 + 浅底标题条 + 满宽分隔线」，Badge 需 `margin-inline-start: auto` 打补丁 | C2 |
| 3 | 行是裸 `<li>`，用 `:first-child` 去上边框 | `InboxPage.css:46-58` | 未走 `.cn-qc-row` 行态原语，跨页视觉分叉 | C3 |
| 4 | 只有尾部「去处理」链接可点 | `InboxPage.css:46-53` | 整行无 `cursor: pointer`，与 `.cn-cr-item`（GitHub run 行）不一致 | C3 |
| 5 | 筛选用 antd `Segmented`，5 个中文标签带数字 | `InboxPage.tsx:173-178` | 窄屏横向溢出（无 CSS 收口）；与全站 `.cn-ws-tab-count` 胶囊计数语言不一致 | C4 |
| 6 | 行内只有 `title`，**无工作区上下文** | `InboxPage.tsx:80` | 跨工作区同名条目无法分辨 | C5 |
| 7 | 优先级 / 期限 / 基准过期用 antd 预设色 `Tag color="red"/"orange"` | `InboxPage.tsx:84-87` | 不随 10 套主题语义色走；`due_at` 已超期与未到期用同一「期限」标签 | C6 |
| 8 | 归属理由是 `.cn-inbox-row-meta` 内的独立 `<Text>` 节点 | `InboxPage.tsx:82` | 现有单测按整串断言，改动须保形 | C7 |
| 9 | 加载 / 空 / 错误态混用 `Skeleton` 与 antd `Empty`；`partial` 是一行裸文本 | `InboxPage.tsx:180-196` | 违反 DESIGN_SYSTEM §4.2「空态 / 加载态用 `.cn-state`」；提示无容器 | C8 |
| 10 | `itemHref` 缺 `tables/` 段（`/w/{wid}/t/{tid}/…`、`/w/{wid}/change-requests`、`/w/{wid}/issues`），文档申请还拼了不存在的按文档路由 `/documents/{id}/change-requests` | `InboxPage.tsx:57-64`、对照 `App.tsx:152-176` | 五类里三类「去处理」落到 catch-all `<Navigate to="/home" />`，等于点了回首页 | C10 |
| 11 | 标题 `nowrap + ellipsis`，窄屏仅改 `flex-direction` | `InboxPage.css:71-78`、`:89-93` | 手机上长标题被截成不可读片段 | C9 |
| 12 | `.cn-inbox-page` 重复声明 `flex column + gap` | `InboxPage.css:4-8` | `.cn-page` 已声明同款，冗余 | C1 |

## 未决问题

- [x] **是否新增后端字段（如 `workspace_name`）？** 不新增：前端用既有 `['workspaces']` 缓存映射，与首页 / 切换器同 key，零额外请求（C5）。加字段会触碰 ADR 0229 I4 载荷白名单，属 S2 变更。
- [x] **`Segmented` 换自绘 chip 会不会破 e2e？** 不会：e2e 只按 `data-testid="inbox-filter"` 与 `/全部/`、`/问题/` 文本定位（`frontend/tests/e2e/critical/inbox.spec.ts:90-92`），chip 实现保留两者（C4）。
- [x] **「0 条」的类型要不要隐藏？** 保留但 `disabled`：与 ADR 0229「空分组不渲染」不冲突（分组仍不渲染），chip 可见是为了让用户知道「这个类型存在但现在没有」。
- [x] **是否顺带把 `.cn-inbox-*` 提升为全局原语？** 不提升：目前只有收件箱一个使用者，按 DESIGN_SYSTEM §1.1 应留在页面级样式表（C11 / C12）。
- [x] **定级为何是 S1 而不是 S0？** 单页但跨 3 个既有原语（`PageHead` / `SectionBox` / `SelectableListRow`）+ 4 条 H 约束（H25 / H29 / H30 / Chrome 81），且带一个功能缺陷修复（C10），按 AGENTS §3.1「拿不准升一级」判 S1。

## 落地状态（2026-12-07 实施）

C1–C12 全部落地，只改了 `InboxPage.tsx` / `InboxPage.css` / `InboxPage.test.tsx` 三个文件。

- 门禁：`make go` 绿（`gates.py` 静态链 + `vitest related` 16 例）。
- 两处与卡片文字的偏差，均在本卡边界内：
  1. **筛到单一类型时**盒头给「筛选结果」而不是重复类型名（`inbox-group-<kind>` testid 保留，e2e 的 `[data-testid^="inbox-group-"]` 计数不破），避免 chip 与盒头讲同一件事（对应建议 P1-1）。
  2. **C10 的真实缺陷**是路径缺 `tables/` 段（不是「两个分支返回同一字符串」），已按 `App.tsx` 路由逐字改正，见上表第 10 行。
    e2e `critical/inbox.spec.ts` 只按 `data-testid` 与 `/全部/` 文本定位，chip 把数字放在标签的同一父节点内，`Number(textContent)` 仍取得到全量计数。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认卡片（S1：确认后进入实现，H5）—— 2026-12-07 用户「按建议确认，但先不开工」

## 开工前置（已满足，2026-12-07 开工）

确认只解除了「可以开工」的门禁，不等于可以立刻写码。开工前必须先满足：

1. **基线转绿**：`make preflight` 在 2026-12-07 复核时已绿（`PREFLIGHT ok  baseline is green`），
   但工作区里仍有与本卡无关的在途改动（`frontend/src/pages/documents/bpmn/*`、`frontend/tests/e2e/**`、
   `tests/test_workspace_search.py`、未跟踪的 `tests/test_backup_dispatch_fields.py`）。
   开工时先重跑 `make preflight`；若已转红，按 AGENTS §2 先修基线，**不得代为修改这些无关文件**。
2. **变更范围锁定**：实现只允许触碰 `frontend/src/pages/inbox/InboxPage.tsx`、
   `InboxPage.css`、`InboxPage.test.tsx`（C12）。任何越界（含后端载荷字段、`index.css` 全局原语）
   都要回到本卡先改约束，不得顺手做。
