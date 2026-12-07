# 需求卡片：文档模板入口整合（侧栏 4 入口 → 1，页内分区）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0234
- 来源 / 提出人：用户（「文档，各类模板入口过多，请结合同类应用给出最佳整合建议」→ 确认采用方案 B「一个模板入口 + 页内分区 + 动作归位」）
- 日期：2026-12-07
- 关联 ADR：**无**（S1，不补 ADR）。本卡**反转 ADR 0177 D4**（「分区开关就是文档区页签本身，页内不再放 Segmented」），
  按 AGENTS §3.1 判 **S1**：不改数据 / 接口 / 权限 / 迁移 / 备份，只收敛导航层；D4 属「入口形态」
  的 UI 决策而非不变量，反转理由由本卡 C4 留档（不另立 ADR）。

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 文档，各类模板入口过多，请结合同类应用给出最佳整合建议

用户对方案的确认原句：

> 按建议先出卡片

「建议」= 上一轮方案 B：**侧栏 4 → 1 个「文档模板」入口 + 页内 4 分区 + 「新建」下拉动作归位**。

## 背景：入口到底有几处（已按代码核实）

| 层 | 入口数 | 位置 | 性质 |
|---|---|---|---|
| 文档区二级页签 | **4** | `frontend/src/layouts/MainLayout.tsx:99` / `:102` / `:104` / `:106` | 内容模板 / 导出模板 / 流程图模板 / 白板模板，同级平铺 |
| 同一页 `?kind=` 分区 | 4 | `frontend/src/pages/documents/DocumentTemplatesPage.tsx:39-42` | 页面早已收敛成一个，侧栏没跟上 |
| 「新建」下拉 | 5 / 6 项 | `frontend/src/pages/documents/DocumentsPage.tsx:1519-1548` | 新建 X 与从模板新建 X 混排 |
| 域内独立入口 | 4 | 图表 `InsertChartModal` / 看板 `DashboardTemplateDialog` / 分析 `AnalyticsPage` 抽屉 / 数据源领域模板 | 各自合理，**本卡不动** |

**根因**：后端模型只有 2 类可维护 + 2 类只读，前端却给了 4 个平级入口。

| 模板 | 后端前缀 | 能否自建 | 对应 ADR |
|---|---|---|---|
| 内容模板 | `/{wid}/document-content-templates` | ✅ CRUD + duplicate | 0169 / 0177 / 0185 |
| 导出模板 | `/{wid}/documents/templates` | ✅ CRUD | 0152 / 0177 |
| 流程图模板 | `/{wid}/document-bpmn-templates` | ❌ 只读内置库 | 0215 D6 |
| 白板模板 | `/{wid}/document-scene-templates` | ❌ 只读内置库 | 0203 D8 |

「改我自己的模板」＝2 个，「看看有哪些预设」＝2 个。平铺同级导致前者要试 4 次。

## 同类应用依据（方案来源）

| 应用 | 做法 | 采信点 |
|---|---|---|
| Notion | 顶层单 Templates 入口，内部 Featured / Your templates 分区 | **一入口 + 分区**，不按体裁拆导航 |
| 飞书文档 | 模板只在「新建」二级菜单，侧栏零模板入口 | 模板是**动作**时归创建处 |
| Confluence | Space Templates 管理页唯一 + 「Create from template」就地 | **管理入口唯一，使用入口就地** |
| ClickUp | Templates Center 单页，左侧按对象类型筛 | 分类是**页内筛选器**不是导航 |
| Figma | Community（只读资源）与本地模板分属不同位置 | 只读内置库≠可维护资产 |

落成三条：
1. 可维护模板：**管理入口收敛为 1 个**，内部分区。
2. 只读内置库：**不单独占侧栏**，主路径进「新建」下拉子菜单。
3. 「新建 X」与「从模板新建 X」是同动作两变体：**收进子菜单**，主列表只留动词。

## 可实施约束（C1..Cn）

本卡只改**导航层与文档列表页的创建菜单**。`?kind=` 四个分区、4 个 Panel 组件、
后端四套路由与模型**全部保留不动**；`GET /inbox`、权限、备份、迁移零改动。

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「入口过多」 | `DOCUMENT_SUBPAGES` 的 4 个模板页签**合并为 1 个**：`{ key: 'templates', label: '文档模板', icon: <SnippetsOutlined />, to: 'templates' }`；删除 `content-templates` / `bpmn-templates` / `scene-templates` 三项。位置保持在「质量检查」之后、「附件」之前 | `frontend/src/layouts/MainLayout.tsx:99-106` | 前端单测：`document-tab-templates` 存在；`document-tab-content-templates` / `-bpmn-templates` / `-scene-templates` 均不存在 |
| C2 | 「入口过多」 | 页签激活态改为**模板页整体高亮**：进入 `/w/:wid/documents/templates` 且**任意** `?kind=` 时 `activeDocumentTab === 'templates'`。删除 `:604-607` 那段把 `kind` 映射成三个不同 tab key 的三元；`/documents/content-templates` 旧路径仍能命中 `templates` 高亮（该路由在 `App.tsx:205` 重定向到 `?kind=content`，重定向后自然命中） | `frontend/src/layouts/MainLayout.tsx:601-617` | 前端单测：4 个 `kind` 值下页签激活态均为 `templates`；`MainLayout.test.tsx` 现有模板断言按 C10 改写后全绿 |
| C3 | 「整合」 | `DocumentTemplatesPage.tsx` 增加**页内分区器**：4 个分区（内容模板 / 导出模板 / 流程图模板 / 白板模板），`kind` 仍是唯一分区来源（`?kind=` 深链与 e2e 全保留）。分区器用与全站一致的分区原语（优先 `Segmented`，见 Q2）；两个只读分区（bpmn / scene）标签后加「内置」弱化徽标，明确不可编辑 | `frontend/src/pages/documents/DocumentTemplatesPage.tsx` | 前端单测：4 个分区可切换、URL 随之变化、深链直达对应 Panel；只读分区有「内置」标识 |
| C4 | 「整合」 | **反转 ADR 0177 D4**：原文「分区开关就是文档区页签本身，页内不再放 Segmented（避免两套开关）」→ 改为「导航层只留 1 个页签，分区开关下沉到页内」。反转理由与代价（「两套开关」风险如何消解）写进卡片 Q1 与实现注释，**不得悄悄改** | `docs/adr/0177-document-template-integration.md` D4 条目、`DocumentTemplatesPage.tsx` 头注释 | 需求方确认（Q1）；实现注释显式引用本卡编号 |
| C5 | 「入口过多」 | `DocumentsPage.tsx` 的「新建」下拉重组为 **3 项 + 1 子菜单**：`新建文档` / `新建白板` / `新建流程图（BPMN）` / `─────` / `从模板新建 ▸`（子项：文档 / 白板 / 流程图）。删除现有 6 项平铺里的 `从模板新建文档`、`从模板新建流程图`、`从模板新建白板` 三个顶层项 | `frontend/src/pages/documents/DocumentsPage.tsx:1519-1548` | 前端单测：顶层菜单项恰为 4 个（含子菜单）；子菜单 3 项分别落到既有行为（文档 → 模板选择弹层；流程图/白板 → `templates?kind=`） |
| C6 | 「整合」 | **不改** `?kind=` 契约：`resolveTemplateKind()` 的 4 值解析、`App.tsx:205` 旧路径重定向、4 个 Panel 组件、后端四套路由与模型一律不动。本卡是导航层收敛，**不是模型合并** | `DocumentTemplatesPage.tsx`、`App.tsx`、`components/Template/*` | `git diff` 只涉及 C1-C5 列出的文件；后端零 diff |
| C7 | 边界（不做） | 不做：合并两类模板表 / 合并后端路由 / 改 `?kind=` 语义 / 动图表·看板·分析·数据源的域内模板入口 / 新增模板市场 / 改权限 / 迁移数据 / 动备份 / 动 `GET /inbox`。**不删任何 Panel 组件** | — | 需求方确认（C7 全项为「不做」） |
| C8 | 边界（不做） | 不动 `maintainer_id` / `review_cycle_days` 等 ADR 0229 字段，不动 ADR 0231 doc-lint 规则，不动 ADR 0230 BPMN 控制簇；本卡与这三份 ADR 无耦合 | — | `make check-fast` 的 governance 步骤不新增告警 |
| C9 | 「整合」 | 帮助教程与术语同步：`frontend/src/pages/help/content/tutorials/documents.tsx` 内文案「文档区『内容模板』页」改为「文档区『文档模板』页 →『内容模板』分区」；若 `CONTEXT.md` 有「内容模板 / 导出模板」页签口径描述一并同步（L0 改动走 `make check-docs`） | `help/content/tutorials/documents.tsx`、`CONTEXT.md`（如涉及） | `make check-docs` 通过；`rg -n "内容模板.*页签" frontend/src` 为 0 |
| C10 | （测试约束） | 既有断言**改口径而非放宽**：`MainLayout.test.tsx` 的 7 处 `document-tab-<kind>-templates` 断言改为「单个 `document-tab-templates` 存在 + 另三个不存在 + `it.each` 覆盖 4 个 `kind` 均高亮」；`DocumentTemplatesPage.test.tsx` 因 `document-templates-page` 从「导出分区专属」变成「恒定外层容器」而重写为按 Panel testid 断言；`DocumentsPageContentTemplate.test.tsx` 改为两级菜单操作。**不得删除用例、不得只断言 `toBeVisible` 而不验 URL** | `MainLayout.test.tsx`、`DocumentTemplatesPage.test.tsx`、`DocumentsPageContentTemplate.test.tsx` | 三个文件全绿；用例总数不减（净 +4） |

## 现状影响面（已核实，`file:line` 以本卡提交时 `main` 为准）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 文档区 9 个页签里模板占 4 个（44%） | `MainLayout.tsx:99` / `:102` / `:104` / `:106` | 「改我的模板」要试 4 个平级入口 | C1 |
| 2 | 模板页已收敛成一个，但页签仍按 `kind` 拆成 3 个不同 key | `MainLayout.tsx:604-607` | 导航层与页面层不一致，是「入口多」的直接来源 | C1 / C2 |
| 3 | `?kind=` 只把 `content` / `bpmn` / `scene` 映射成独立页签，`export`（缺省）落到 `templates` | `MainLayout.tsx:604-607` | 4 个入口里有 1 个（导出模板）其实和页面主体同名，命名体系已分裂 | C2 |
| 4 | 「新建」下拉 6 项，其中「新建 X」与「从模板新建 X」重复表达同一动作 | `DocumentsPage.tsx:1519-1548` | 主列表被动作变体稀释，且顺序为「文档 / 从模板 / 白板 / 从模板流程图 / 从模板白板 / 流程图」无规律 | C5 |
| 5 | ADR 0177 D4 明文「页内不再放 Segmented（避免两套开关）」 | `docs/adr/0177-*.md:198`、`:143`、`:251` | 本方案与之正面冲突，**必须显式反转并说明如何避免两套开关** | C3 / C4 |
| 6 | 4 个 Panel 各自带页头（`ContentTemplatePanel` 自带 `.cn-page` 与页头） | `ContentTemplatePanel.tsx`、`ExportTemplatePanel.tsx`、`BpmnTemplatePanel.tsx`、`SceneTemplatePanel.tsx` | 加页内分区器后可能「双重页头」；分区器必须放在 Panel 之上、页头之下，或把页头统一上提到容器 | C3 |
| 7 | `MainLayout.test.tsx` 有 5 处按 `document-tab-<kind>-templates` 断言 | `MainLayout.test.tsx:813` / `:821` / `:826` / `:836` / `:849` / `:857` / `:867` | 收敛后这些断言会红，须按 C10 一并改写（不是放宽，是改口径） | C2 / C10 |
| 8 | `DocumentTemplatesPage.tsx` 头注释仍写「一个入口，三个分区」 | `DocumentTemplatesPage.tsx:1-13` | 注释与现实（4 分区）已不符，本卡顺带改正 | C3 |

## 未决问题

- [x] **Q1 反转 ADR 0177 D4 是否要升 S2 补 ADR？**
  **结论：不补 ADR，按 S1 实现（2026-12-07 需求方确认「按建议确定」）。**
  理由：不改数据 / 接口 / 权限 / 迁移 / 备份，只收敛导航层；D4 是「入口形态」的 UI 实现选择，
  不是带风险教训的不变量。反转理由与代价（「两套开关」如何消解）由本卡 C4 留档 + 实现注释引用本卡编号。
  反转不改写 ADR 0177 原文（该 ADR Status 保持 Implemented），本卡是其后继口径；若将来再次
  反转，届时按 S2 补 ADR。

- [x] **Q2 页内分区器用 `Segmented` 还是复用文档区页签的 `.cn-table-tabs` 样式？**
  选 **`Segmented`**：`DocumentTemplatesPage` 内没有 `.cn-table-tabs` 的容器（那是 `MainLayout` 的 `nav`），
  硬套会引入跨组件样式耦合。`Segmented` 在本仓已有大量使用（`ContentTemplatePanel.tsx:709`/`:846`、
  `ExportTemplatePanel.tsx:847`），且 ADR 0177 D4 的原话就是「页内不再放 Segmented」——反转此条时
  正当地复用该原语，语义最直白。

- [x] **Q3 会不会破坏 e2e 深链？**
  不会。`?kind=` 四值与 `App.tsx:205` 重定向全保留；`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts`
  等直接访问 `templates?kind=bpmn` 的用例不受影响（C6）。

- [x] **Q4 只读内置库失去侧栏入口后还能找到吗？**
  三条路径保可发现性：①「新建」下拉子菜单（主路径）；② 模板页「流程图模板 / 白板模板」分区（浏览路径）；
  ③ 文档编辑器内既有 `BpmnTemplatePanel` / `SceneTemplatePanel`（就地路径，不动）。

- [x] **Q5 域内其它模板入口（图表 / 看板 / 分析 / 数据源）要不要一起收？**
  **不收**（C7）。它们各自是「在某个具体动作里选预设」，不是工作区级资产目录；强行合并会造出一个
  语义混杂的大杂烩页面。本卡只解决「文档区 4 个页签」这一个具体问题。

- [x] **Q6 为什么不是 S0？**
  跨 2 个文件（`MainLayout.tsx` + `DocumentsPage.tsx`）+ 1 个页面容器，且**反转既有 ADR 决策**，
  按 AGENTS §3.1「拿不准升一级」判 S1。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）—— C1..C9 已覆盖，无「待定」措辞
- [x] 未决问题全部有结论 —— Q1 定 (a) 不补 ADR，Q2–Q6 均已闭环
- [x] **需求方确认卡片**（S1：确认后进入实现，H5）—— 2026-12-07 用户「按建议确定，但不启动开发」

## 开工前置（未完成，本卡暂不开工）

确认只解除了「可以开工」的门禁，不等于可以立刻写码。**当前指令是「不启动开发」，本卡停在确认态。**
开工时按以下顺序：
 **基线**：开工时先 `make preflight`。工作区当前另有在途改动
   （`frontend/src/pages/documents/bpmn/*`、`frontend/tests/e2e/**`、`src/cndb/plugins/tables/services/core/query.py`、
   未跟踪的 `docs/requirements/0233-inbox-page-layout.md`），与本卡无关，**不得代为提交或修改**。
3. **变更范围锁定**：只允许触碰 C1-C5 / C9 列出的文件。任何越界（后端、`?kind=` 契约、其它域模板入口）
   回到本卡先改约束。
4. **反转 D4 的落点**：实现 `DocumentTemplatesPage.tsx` 页内分区器时，头注释须写明「本页按需求 0234 C3 / C4
   反转 ADR 0177 D4：导航层唯一页签，分区下沉页内」，并说明如何避免「两套开关」——即
   `MainLayout` 的模板页签**不再**按 `kind` 拆 key（C2），页签只有「选中 / 未选中」两态。

## 落地状态（2026-12-07 全期落地）

| 约束 | 状态 | 落点 |
|---|---|---|
| C1 | 已落地 | `MainLayout.tsx` 的 `DOCUMENT_SUBPAGES`：4 个模板页签 → 1 个「文档模板」 |
| C2 | 已落地 | `MainLayout.tsx` 激活态判定：删 kind→tab 三元，任意 `?kind=` 均命中 `templates` |
| C3 | 已落地 | `DocumentTemplatesPage.tsx` 页内 `Segmented` 分区器 + `DocumentTemplatesPage.css`；只读分区挂「内置」徽标 |
| C4 | 已落地 | ADR 0177 D4 加删除线并写明反转理由；`DocumentTemplatesPage.tsx` 头注释详述「两套开关」如何消解 |
| C5 | 已落地 | `DocumentsPage.tsx`「新建」下拉：3 项 + 分隔线 + `从模板新建 ▸` 子菜单（文档 / 白板 / 流程图） |
| C6 | 已落地 | `?kind=` 四值、`App.tsx` 重定向、4 个 Panel、后端四套路由**零改动**（`git diff` 可验） |
| C7 / C8 | 遵守 | 未合并模型 / 路由，未动其它域模板入口，未删任何 Panel |
| C9 | 已落地 | 帮助教程改「文档区『文档模板』页 →『内容模板』分区」；`ContentTemplatePanel` 头注释同步；`rg "内容模板.*页签" frontend/src` 为 0 |

**测试**：`MainLayout.test.tsx` 按 C2 改写 7 处旧断言（非放宽，是口径变更）+ 新增 `it.each` 覆盖 4 个 kind；
`DocumentTemplatesPage.test.tsx` 重写为 10 例（分区器存在 / 只读徽标 / URL 写回 / 四分区渲染）；
`DocumentsPageContentTemplate.test.tsx` 改两级菜单操作。前端全量 **4065 例绿**，`pnpm build` 通过。

**一处实现选择需说明**：外层容器**不**复用 `.cn-page`。4 个 Panel 各自已是 `.cn-page`
（16px 内边距 + 纵向 gap），嵌套会双重内边距；容器只负责「分区器 + Panel」纵向排列，
内边距交给 Panel 自己 —— 这样也避免了把 4 套互不相同的页头操作区硬合并成一个。
