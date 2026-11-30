# 需求卡片：主页入口标识 + 概览首页内容 + 全部团队列表对齐

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0208
- 分级：**S1**（纯前端信息架构与版式；不改数据模型、接口、载荷、权限判定）
- 来源 / 提出人：用户（会话 2026-12-06，「左上导航主图标应进入首页而不是全部工作区，并完善入口标识。首页内容参考同类应用丰富内容并完善布局。全部团队参考全部工作区进行完善。」）
- 日期：2026-12-06
- 关联 ADR：承接 [ADR 0153](../adr/0153-multi-workspace-team-model.md)（团队单层 / 只返回本人团队口径不变）、[ADR 0123](../adr/0123-mobile-responsive-adaptation.md)（响应式）
- 关联前序卡片：**修订** [0206](0206-home-layering.md) C1（概览首页内容与布局）与 C3（团队列表页形态）；0206 的分层决策（三页职责分离）**不变**
- 状态：Proposed（等需求确认）

## 需求原句（逐字）

> 左上导航主图标应进入首页而不是全部工作区，并完善入口标识。首页内容参考同类应用丰富内容并完善布局。全部团队参考全部工作区进行完善。

## 现状核实（已核实，非推测）

| # | 现状 | 位置 | 问题 |
|---|---|---|---|
| 1 | 顶栏品牌块（LOGO + 品牌字）点击 `navigate('/w')`，即「全部工作区」 | `layouts/MainLayout.tsx:1327-1330` | 主图标是用户的第一反射入口，却落在列表页而不是首页；0206 引入 `/home` 后此处未同步 |
| 2 | 品牌块是 `<div onClick>`：不可 Tab 聚焦、AT 不认作链接，仅有 `Tooltip` 一句「主页」 | 同上 | 与 0202 面包屑改造确立的「每级都是真控件」口径不一致 |
| 3 | rail 三项（首页 / 全部工作区 / 全部团队）只有名称 + 计数，无 `aria-current` | `components/HomeNav.tsx:120-180` | 当前位置靠 antd Menu 的 class 表达，AT 得不到「当前页」语义 |
| 4 | 概览首页内容 = 摘要 3 项 + 我的团队(≤5) + 最近访问(≤5) + 我的视图 | `pages/home/HomeLanding.tsx` | ① 无「从这里开始」的快速动作（新建工作区 / 团队 / 导入只能去别页）；② 无「最近更新」这类跨工作区的活动视图；③ 待我处理只有一个总数，看不见构成 |
| 5 | 全部团队页 = 标题 + 新建 + 扁平卡片网格 | `pages/team/TeamListPage.tsx` | 与全部工作区页（搜索 / 筛选 chips / 分组 / 可折叠组头 / 行展开详情 / 骨架屏 / 空态多入口）差距明显：团队多了无法收窄、看不出默认工作区角色策略、无法按角色分组 |
| 6 | 团队列表 `workspace_count` / `member_count` / `policy` / `updated_at` 均已在 `TeamResponse` 载荷里 | `schemas/models.py:263-276` | 有数据没用起来（同 0206 现状 #8 的形态） |

**核心缺陷**：0206 把「首页 / 全部工作区 / 全部团队」三层建起来了，但 ① 主入口（品牌块）仍指向第二层；② 首页只是把三个列表各摘 5 条，缺少「我是谁 + 我现在能做什么」的概览语义；③ 团队列表停留在「能列出」的水平，未达到与工作区列表同等的可用度。

## 最佳实践对照（选型依据）

| 实践 | 参照 | 本方案取用 |
|---|---|---|
| 品牌 LOGO = 回首页（不是回列表） | GitHub（LOGO → dashboard）、Linear（LOGO → Home）、Vercel、Notion | C1：品牌块落 `/home` |
| 主入口可聚焦、可中键新标签打开 | GitHub / Linear 的 LOGO 都是 `<a href>` | C2：渲染成真链接 |
| 概览页顶部给「快速开始」动作组 | GitHub Dashboard 的「Create repository」、Vercel 的 New Project | C3：快速动作条（新建工作区 / 新建团队 / 导入工作区） |
| 概览页有「最近活动 / 最近更新」流 | GitHub feed、Linear Inbox/Recent、Notion 的 Recent | C3：新增「最近更新」（按 `updated_at` 排序，复用既有载荷） |
| 待办指标可展开看构成 | Linear 的 Inbox 分类计数、GitHub 的 notification reason | C3：待我处理三构成（修改申请 / 问题 / 待审链接）就地展示，不再只藏 tooltip |
| 列表页 = 搜索 + 筛选 + 分组 + 行内详情 | GitHub 仓库列表、Linear Teams | C4：团队列表补齐这四件，与工作区列表同范式 |
| 同一类页面同一版式 | —— | C4：团队列表复用工作区列表的工具栏 / chips / 分组 / 展开详情范式，不另起一套视觉语言 |

## 可实施约束（C1..Cn）

| # | 需求片段 | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「主图标应进入首页而不是全部工作区」 | 顶栏品牌块点击落 `/home`（此前 `/w`）；`Tooltip` 文案由「主页」改为「返回首页」 | `layouts/MainLayout.tsx` | 单测：点击 `home-logo` 后 `location` 为 `/home` |
| C2 | 「完善入口标识」 | 品牌块渲染为**真链接** `<a href="/home">`（`preventDefault` + SPA 导航），带 `aria-label="返回首页"`、稳定 `data-testid="home-logo"` 与 hover 反馈；rail 三个条目的当前项补 `aria-current="page"` | `layouts/MainLayout.tsx`、`components/HomeNav.tsx`、`index.css` | 单测：品牌块是 `<a>` 且 `href="/home"`；rail 当前项 `aria-current="page"` 且只有一项 |
| C3 | 「首页内容参考同类应用丰富内容并完善布局」 | 首页扩为五段：① **问候 + 快速动作条**（新建工作区 `/w?create=1` / 新建团队 `/teams?create=1` / 导入工作区 `/w?import=1`）② **摘要行 4 项**（我的工作区 / 我的团队 / 待我处理 / 收藏视图，待我处理就地显示三构成）③ **最近访问** ≤5 ④ **最近更新** ≤5（按 `workspaces[].updated_at` 倒序，显示模块徽标 + 相对时间，出口 `/w`）⑤ **我的团队** ≤5。右栏保留「我的视图」。**每块仍有出口**（0206 C1 不变量不破）；**不新增后端请求**（全部复用既有 `workspaces` / `teams` / `home/summary` / 收藏视图 queryKey） | `pages/home/HomeLanding.tsx`、`index.css` | 单测：五段各自渲染 + 快速动作三条路由正确 + 最近更新按时间倒序且截断 5 + 待我处理三构成文本 + 每块出口可点 |
| C4 | 「全部团队参考全部工作区进行完善」 | 团队列表补齐五件：① **面板外壳**（与全部工作区共用 `.cn-list-panel`：标题 / 搜索 / 新建 / 筛选 / 列表收进同一张卡片）② **搜索框**（名称 / 描述，不区分大小写）③ **角色筛选 chips**（全部 / 所有者 / 管理员 / 成员，带计数，持久化选择）④ **分组**（可管理〔owner+admin〕/ 仅参与〔member〕，无可管理组时不显示该组，可折叠）⑤ **行展开详情**（默认工作区角色 / 允许模块 / 成员邀请策略 / 存储配额 / 创建时间 + 进入团队页入口）。骨架屏改行式与工作区一致；空态保留解释 + 新建；工具栏与工作区同口径（桌面一行、移动端纵向堆叠） | `pages/team/TeamListPage.tsx`、`pages/team/TeamListPage.css`、`pages/team/teamListModel.ts`（纯函数：搜索 / 筛选 / 分组 / 策略文案）、`index.css`（`.cn-list-panel`） | 单测：面板外壳包裹五件、搜索命中名与描述、角色 chips 计数与互斥、分组归属正确、展开显示策略四项、空态与骨架、移动端工具栏堆叠 |
| C5 | （存量兼容） | 不改路由结构（`/home` / `/w` / `/teams` / `/teams/:tid` 语义不变）；`TeamPage` 详情页零改动；`/teams?create=1` 深链仍打开同一弹窗；既有 `MainLayout.test.tsx` / `HomeNav.test.tsx` / `TeamListPage.test.tsx` / `HomeLanding.test.tsx` 中断言旧行为（`/w` 落点、卡片网格）的用例**按新口径更新**，不得放宽其它断言 | 全部涉及测试 | 全量 `pnpm test` 绿 |
| C6 | （可访问性 / 响应式 / 基线条） | 触控目标 ≥32px；`<a>` 用真实 `href`；`aria-current` / `aria-pressed` 语义完备；不新增 Chrome 81 禁用特性（`:where()` / `:focus-visible` / 逻辑属性 / `inset`）；样式只用 `--cn-*` token（H29）+ `tokens.test.ts` 扫描面内；390px 无横向溢出 | `index.css` | `pnpm build` 的 `[compat]` 零 warning；`tokens.test.ts` 绿 |
| C7 | （体积与门禁） | 首页与团队列表均为 lazy chunk，新增内容按既有预算口径观测；`make check-frontend`（含覆盖率门槛）与 `make check-docs` 全绿；若某 chunk 超上限，先 lazy 拆分再谈调基线（H21 / H32） | 构建与门禁 | `make check-frontend`、`make check-docs` |

非目标（本期不做）：

- 后端任何接口 / 载荷 / 权限判定变更（`GET /teams` 仍只返回本人所属团队，H49 / H50 不变）。
- 团队嵌套 / 团队目录 / 加入团队通道（0204 P2，须另立 ADR）。
- 首页新增图表 / 贡献统计（已有工作区级「统计」页，不在首页重复 —— 与 0206 非目标同口径）。
- 「最近更新」聚合后端事件流（`/admin/events` 需超管，且属审计口径）—— 只按工作区 `updated_at` 排序，不新增接口。

## 分期

单期（S1 前端，一次做完 C1–C7）：C1 / C2 是入口修正，C3 / C4 是内容与版式，三者互相独立，可同一提交。

## 卡点

- [x] 每条需求句都有 C 编号约束
- [x] 未决问题为零（「最近更新」取数口径已定为 `updated_at`，不新增接口）
- [ ] 需求方确认后进入实现（H5）
