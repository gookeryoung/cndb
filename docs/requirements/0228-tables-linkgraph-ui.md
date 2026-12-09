# 需求卡片：数据表目录与关联图 UI / 布局优化（对齐知识图谱版式）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0228
- 分级：**S1**（纯前端信息架构与版式；不改数据模型、接口、载荷、权限判定）
- 来源 / 提出人：用户（会话 2026-12-07）
- 日期：2026-12-07
- 关联 ADR：无（S1 无架构分叉，方案并入本卡）
- 关联前序：`docs/requirements/0189-knowledge-graph-ui.md`（图谱页头 / 画布 / Inspector 三层版式与 C4–C9 口径）、`0208-home-entry-and-list-polish.md` C4（列表类页面单面板 `.cn-list-panel` 范式）、`docs/adr/0209-table-graph-field-level.md`（关联图结构视图与图例）、`docs/adr/0137-table-groups.md`（分组展示）、`docs/adr/0123-mobile-responsive-adaptation.md`（响应式）
- 状态：**P0–P2 已落地**（2026-12-07 用户「ok / 继续」确认后实现；C1–C17 全部落地，S1 无 ADR）

> 本卡是需求原文与约束编号的唯一副本；0189 确立的版式口径（页头只放身份信息、画布动作进画布内控制簇、读数跟随筛选、图例可收起、Inspector 详情优先且只滚一条）在本卡**继续有效并被复用到关联图**，不重新定义。

## 需求原句（逐字）

> 数据表，关联图，请针对UI和布局的优化，结合其余页面（如知识图谱）的设计风格，给出建议方案

**口径澄清（2026-12-07 用户「ok」）**：需求本体是「数据表目录页 + 数据表关联图页的 UI 与布局优化，视觉与信息架构对齐其余页面（知识图谱为参照样板）」；卡片即按此建议方案立项，不扩到其它页面。

## 背景（现状核实，非推测）

两页现在的「乱」不是配色，而是**与已成型的同类页面用了两把尺**：知识图谱（0189 已重构）与列表类页面（0208 的 `.cn-list-panel`）各有一套明确版式，数据表目录与关联图两页都没跟上。

| # | 现象 | 位置 | 对照口径 |
|---|---|---|---|
| 1 | 数据表目录页根节点是 `<div style={{ padding: isMobile ? 12 : 16 }}>`，不是 `.cn-page`，也没有 `.cn-list-panel` 外壳 | `frontend/src/pages/workspace/TablesList.tsx:784` | 0208 C4 / `WorkspaceList.tsx:288`、`TeamListPage.tsx:212` |
| 2 | 页头是手写 `Title level={3}` + `Text`，不是公共 `PageHead` | `TablesList.tsx:785-793` | `components/PageHead.tsx`；关联图与知识图谱均已用 |
| 3 | 页头平铺 5 个动作：导入数据表 / API 建表 / 外部链接 / 分组管理 / 新建表，主次不分 | `TablesList.tsx:794-855` | 0189 C4（页头只留身份 + 主操作） |
| 4 | 无搜索；访问级别用 `Segmented` + 分组开关 + 计数挤一行 | `TablesList.tsx:858-895` | 0208 C4（搜索 + chips + 计数） |
| 5 | 三套视图外观不一致：平铺有 `.cn-grid-card` 卡壳，分组视图 `<section>` 裸奔，窄屏卡片是第三套实现 | `TablesList.tsx:891-1010`、`index.css:5096-5156`、`index.css:9835-9870` | 同一数据应同一形态 |
| 6 | 表名图标写死 `#3b82f6`（两处）；「我的访问」用 red/green/blue 三色 Tag | `TablesList.tsx:192`、`:625`、`:73-79` | H29（颜色只用 `--cn-*`） |
| 7 | 固定列宽合计 1170（`TABLE_SCROLL_X`），其中描述 260 / 拥有者 144 常空，另有三个独立数字列 | `TablesList.tsx:82`、`:616-760` | 窄屏必横滚；无信息分层 |
| 8 | 关联图页头右侧 **8 个控件**（结构/概览 + 标签 + 100% + − / + + 复位 + 适应宽度/收起全部），切视图整组替换 | `pages/tables/TableLinkGraphPage.tsx:1280-1405` | 0189 C4 / C5（正是知识图谱「乱」的主因） |
| 9 | 筛选条独立一行（输入 + 3 个 Checkbox），无任何读数；读数被塞在页面最底部一行纯文本里 | `TableLinkGraphPage.tsx:1415-1452`、`:1921-1922` | 0189 C6（读数跟随筛选、进画布胶囊簇） |
| 10 | 图例固定浮在左下且不可收起 | `TableLinkGraphPage.css:133-172` | 0189 C8（可收起、默认不压内容） |
| 11 | Inspector 内清单 `max-height:180px + overflow:auto`，外层 Inspector 也 `overflow:auto`（双滚动条） | `TableLinkGraphPage.css:79`、`:114-122` | 0189 C9 与 `DocumentGraphPage.css:178-186` 的既有结论 |
| 12 | Inspector 宽 260px；概览态孤立表 / 枢纽是裸 `<ul><li>`，无排行（rank / 比例条 / 等宽数值） | `TableLinkGraphPage.css:75`、`.tsx:1745-1800` | 知识图谱 `.cn-graph-list-row` 一套 |
| 13 | 副标题随视图切换成两句长说明，交互提示与功能说明混在一起 | `TableLinkGraphPage.tsx:1268-1274` | 0189 C4 / C6（副标题只留一句交互提示） |
| 14 | 结构视图与概览视图各有一套 zoom 状态 + 各一组按钮 | `TableLinkGraphPage.tsx:1290-1405` | 同类项应只出现一处 |

**核心缺陷**：两页都停在「能列出 / 能画出来」的层级，没有走 0189 已确立的三层分工，也没有接入列表页的单面板范式；因此与知识图谱、全部工作区、全部团队三页并排时，只有这两页的留白、页头、控件层级与动作密度不同。

## 目标版式（P0 + P1 落地后）

### 数据表目录

```
┌ .cn-page ─────────────────────────────────────────────────────────┐
│ [▦] 数据表                            [+ 新建表] [↑ 导入建表]
│     XX 工作区 · 管理当前工作区的所有数据表
├ .cn-list-panel ───────────────────────────────────────────────────┤
│ [搜索表名/描述____]                          [分组显示 ⚙]
│ (全部 12) (我拥有 5) (可编辑 8) (可读 12)        共 12 / 12 张表
├───────────────────────────────────────────────────────────────────┤
│ ⠿ ▦ 表名        描述       拥有者(我)   访问   结构           更新   ⋯ │
│ ⠿ ▦ 客户信息      —         张三        可编辑  120 条·8 字段·3 成员 10-18 ⋯ │
│                                        [每页 50 ▾]  ‹ 1 2 3 ›
└───────────────────────────────────────────────────────────────────┘
```

### 数据表关联图

```
┌ PageHead ──────────────────────────────────────────────────────────┐
│ [⧉] 关联图                       [按表名筛选____] [筛选 ▾] [只看孤立 ✕]
│     表间 link 字段引用 · 单击选中、双击打开表 · 虚线＝目标不可见
├────────────────────────────────────────────┬──────────────────────┤
│                          ┌ 读数胶囊簇 ─────┐│ 详情（选中时优先）    │
│                          │ 12/40 表 · 18 关联││  表名 / 分组 / 字段 N │
│        画布（flex:1 吃满）│ 隐藏 3           ││  备注                 │
│                          └─────────────────┘│  出向关联 / 入向关联  │
│  ┌ 图例（左下，可收起）                     │  [打开表][设为中心]   │
│  └                                          │                      │
│                        ┌ 视图控制簇 ───────┐│ 概览（未选中）：      │
│                        │结构|概览│标签      ││  孤立表 4             │
│                        │− 100% +│复位│适应  ││  枢纽 1 ▍ 9 / 2 ▍ 6   │
│                        └───────────────────┘│                      │
└────────────────────────────────────────────┴──────────────────────┘
```

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「数据表，针对 UI 和布局的优化」 | 数据表目录页根改 `className="cn-page"`，主体包一层 `.cn-list-panel`（与 `WorkspaceList.tsx:288` / `TeamListPage.tsx:212` 同一把尺），删除内联 `padding`；纵向节奏交给 `.cn-page` 的 `gap` | `frontend/src/pages/workspace/TablesList.tsx`、`frontend/src/index.css` | 单测：根节点含 `cn-page` 且存在 `.cn-list-panel`；根节点无内联 `padding` |
| C2 | 「数据表，针对 UI 和布局的优化」 | 手写页头换公共 `PageHead`（`icon=<TableOutlined/>` + 标题 + 副标题＝工作区名 / 描述）；`actions` **只**放主操作「新建表」 | `TablesList.tsx` | 单测：`.cn-page-head` 存在且其内按钮数 = 1 |
| C3 | 「数据表，针对 UI 和布局的优化」 | 页头只留两个动作，顺序固定为「新建表」→「导入建表」：`新建表` 为主按钮（`table-create-entry`），`导入建表` 为次按钮（`tables-import-entry`，点击直接唤起文件选择器，**不弹下拉框**）。**API 抓取建表与外部链接两个入口及其功能整体移除**（不再有 `api-import-entry` / `workspace-links-entry` / 链接抽屉）；`分组管理` 收进「分组显示」开关旁的 `⋯`（无真实分组时禁用 + `Tooltip` 说明，`table-groups-manage-btn` / `tables-group-toggle` 保留原 testid）。2026-12-10 修订：早前的「导入 / API 抓取并列」「外部链接图标 + Badge」方案随简化设计作废 | 同上 | 单测：页头动作恰好是这两个 testid 且顺序一致；`api-import-entry` / `workspace-links-entry` / 链接面板均不渲染；点击 `tables-import-entry` 不出现菜单、直接触发文件选择 |
| C4 | 「数据表，针对 UI 和布局的优化」 | 访问级别筛选由 `Segmented` 改 `.cn-ws-team-chip` 系 chips（带计数 + `aria-pressed`，与「全部工作区 / 全部团队」同款）；右侧保留「共 X / Y 张表」读数；切换档位回到第 1 页的既有行为不变 | 同上 | 单测：chips 计数正确、互斥、点击后列表收窄；分页回落到第 1 页 |
| C5 | 「结合其余页面的设计风格」 | 新增搜索框（表名 + 描述，不区分大小写），与既有 `filter` 同一条 `filteredTables` 链；零命中显示 `Empty` + 「清除筛选」 | 同上 | 单测：搜索命中名与描述、清除筛选恢复全量 |
| C6 | 「数据表，针对 UI 和布局的优化」 | 平铺 / 分组 / 窄屏卡片三套视图收敛为**同一套行与卡片渲染**：分组视图的 `<section>` 补与表格同宽的外壳（`.cn-list-panel` 内分节，或 `SectionBox flush`），移动端卡片与桌面行共用同一份 meta 渲染函数；不新增第二套字段口径 | `TablesList.tsx`、`index.css:9835-9870` | 单测：分组态与平铺态的行内容字段一致；分组节有外壳容器 |
| C7 | 「结合其余页面的设计风格」 | 去裸色 / 去噪：表名图标 `#3b82f6` → 品牌色 token（`var(--cn-brand-color)` 或 `fieldTypeMeta` 中表图标色）；「我的访问」由三色 Tag 降为弱化文字 + 小色点，仅「受限」保留告警 Tag | `TablesList.tsx:73-79`、`:192`、`:625` | 单测：无 `#3b82f6` 字面量；`tokens.test.ts` 绿 |
| C8 | 「数据表，针对 UI 和布局的优化」 | 列宽收敛：`描述` 改弹性（`ellipsis`）；`拥有者` 与 `我的访问` 合并为「拥有者 / 我的角色」；`成员数` + `字段` + `记录` 合并为一列「结构」（`120 条 · 8 字段 · 3 成员`，`font-variant-numeric: tabular-nums`）；同步下调 `TABLE_SCROLL_X`，390px 下不再需要横向滚动 | 同上 | 单测：列集合为预期 7 列；`TABLE_SCROLL_X` 与各列宽之和一致（新增断言） |
| C9 | 「关联图，针对 UI 和布局的优化」 | 关联图页头动作**全部下沉**到画布右下控制簇：视图切换（结构/概览）+ 标签 + 缩放 −/+ 与读数 + 复位 + 适应宽度 + 收起全部，按语义分组、1px `--cn-border` 竖线分隔（H25）；`.cn-page-head` 内不再有任何画布控件 | `frontend/src/pages/tables/TableLinkGraphPage.tsx`、`TableLinkGraphPage.css` | 单测：页头容器内不含 `table-graph-zoom-in` / `table-graph-labels-toggle` / `table-graph-view-switch`；控制簇是画布容器子节点 |
| C10 | 「关联图，针对 UI 和布局的优化」 | 筛选收敛为「搜索 + 筛选 ▾」：3 个 Checkbox（只看孤立表 / 只看外部关联 / 只看自关联）收进一个下拉浮层或 chips 组；已生效筛选以可关闭 chip 呈现，并提供一键「清除筛选」。页头 `actions` 控件数 ≤ 3 | 同上 | 单测：三项筛选仍各自生效；清除筛选后 `filters` 回到空值 |
| C11 | 「结合其余页面的设计风格」 | 新增画布右上**读数胶囊簇**（样式对拷 `.cn-graph-stats`，提为两页共用类）：`可见 X / 共 Y 表 · 关联 Z · 隐藏 K`，中心表 Tag 一并收进该簇；删除页面底部的纯文本读数行 | 同上 + `index.css` | 单测：读数簇唯一且读数随筛选变化；原 `table-graph-footer-stats` 文本行移除（对应断言按新位置更新） |
| C12 | 「结合其余页面的设计风格」 | 图例改**可收起**（对齐 0189 C8）：默认展开为 chip 行 + 「图例 ▾」，收起后只留按钮；结构视图的字段类型图例同一交互；两份图例共用一套样式选择器，不复制第三份 | `TableLinkGraphPage.css:133-172` | 单测：收起后 `table-graph-legend-<key>` 不可见，再点恢复；显隐状态保持 |
| C13 | 「关联图，针对 UI 和布局的优化」 | Inspector 去嵌套滚动：删除 `.cn-tgraph-inspector-list` 的 `max-height` / `overflow`，由 Inspector 统一滚一条；宽度 260 → 280（与知识图谱一致） | `TableLinkGraphPage.css:75`、`:114-122` | 单测 / 静态断言：样式表中 `.cn-tgraph-inspector-list` 不再含 `max-height` |
| C14 | 「结合其余页面的设计风格」 | Inspector 概览态（孤立表 / 枢纽）改用**排行行**：rank + 标题单行省略 + 比例条 + 等宽数字；为此把 `DocumentGraphPage.css:188-280` 那套提成全局 `.cn-stat-list-*` 原语，两页共用（单一来源） | `index.css`、`DocumentGraphPage.css`、`TableLinkGraphPage.css`、两个页面 tsx | 单测：两页排行行同 class；知识图谱既有断言零改动通过 |
| C15 | 「关联图，针对 UI 和布局的优化」 | 副标题收敛为一句交互提示（`单击选中、双击打开表、虚线＝目标不可见`）；视图差异说明移入控制簇 `Tooltip` 与 Inspector 顶部，不再随视图替换整句 | `TableLinkGraphPage.tsx:1268-1274` | 单测：两种视图下副标题文本一致 |
| C16 | 「关联图，针对 UI 和布局的优化」 | 结构 / 概览的 zoom 状态保持各自记忆，但按钮组只出现一次（视图切换后同一组控件继续可用），「适应宽度 / 收起全部」仅结构视图在簇内启用 | 同上 | 单测：切视图后 `table-graph-zoom-in` 唯一且可点 |
| C17 | 「结合其余页面的设计风格」 | 两页互给出口：数据表行增加「关联」入口跳 `/w/:wid/tables/graph?focus=<tid>`；关联图 Inspector「打开表」跳 `/w/:wid/tables/:tid`。**不改路由结构** | 两个页面 tsx | 单测：点击后 `location.pathname + search` 为预期值 |
| C18 | （设计约束） | 只用 `--cn-*` token 与 `themeMix`；间距 / 字号 / 圆角不写裸值（H29）；静态边界 1px 且只走 `--cn-border`（H25）；断点只 `767.98px` / `575.98px`，页面根 `.cn-page`、空 / 载态 `.cn-state`（H30）；不新增 `:where()` / `:focus-visible` 等 Chrome 81 禁则；两个页面仍在既有 lazy chunk 内，不新增首屏依赖（H31），体积变化走 `bundle-budget`（H32） | 样式与构建 | `tokens.test.ts`、`frontend/scripts/check-browser-compat.mjs`、`pnpm bundle:budget` 全绿 |
| C19 | （测试约束） | 同轮补：`TablesList.test.tsx`（C1/C2/C3/C4/C5/C6/C7/C8 的新布局契约）、`TableLinkGraphPage.test.tsx`（C9–C16 的新位置契约）、`DocumentGraphPage.test.tsx`（C14 共用原语的回归）；**已有 testid 一律不改名**，只按新位置迁移断言；不放宽任何既有断言 | 三个测试文件 | `make go` 绿 |
| C20 | （文档约束） | CHANGELOG 条目（落地时用 `make changelog-add`，引用本卡 0228）；`CONTEXT.md` 若无新术语则不动；`docs/USER_DOC_MAP.md` 与帮助教程核对两页描述无失效说法 | 文档 | `make check-docs` |

约束编号在实现中原样引用；不重编号、不合并。

## 已确认取舍（不列为未决问题）

1. **关联图筛选不整体进页头**：关联图有 3 个快捷筛选，全塞进 `actions` 会反超 0189 的「页头只放身份 + 少量动作」上限，因此页头只放「搜索 + 筛选 ▾」，其余以 chips / 可关闭 chip 呈现。这是对本卡 C10 与 0189 C4 的直接落实，不算偏离。
2. **数据表目录页头只留「新建表 + 导入建表」**：两个动作同为建表入口，并排且主次分明（2026-12-10 简化：API 抓取建表与外部链接入口及其功能已移除，页面不再平铺第二个建表路径）。
3. **不做关联计数列（本期）**：在列表页展示「关联 N」并支持排序需要载荷变更（`GET /tables` 追加度数或排序键），属 S2 且要 ADR，本期只做 C17 的跳转入口，不做计数与排序。
4. **不改路由 / 不改 testid / 不动后端**：C2（本卡）沿用既有 URL 空间与 testid 命名，实现期零迁移成本。

## 分期

| 期 | 内容 | 状态 |
|---|---|---|
| **P0**（结构先对） | C1 C2 C3 C9 C10 C11 | ✅ 已落地（`.cn-page` + `.cn-list-panel` + `PageHead`；画布控制簇 / 读数胶囊簇） |
| **P1** | C4 C5 C6 C7 C12 C13 C14 | ✅ 已落地（chips + 搜索 + 三种视图同源渲染 + 图例可收起 + `.cn-stat-list-*` 原语上提） |
| **P2** | C8 C15 C16 C17 | ✅ 已落地（列口径收敛 + 副标题一句 + zoom 不重复 + 两页互给出口） |

> 落地备注：C15 / C16 在 P0 阶段随页头重构一并完成（副标题不再随视图替换；控制簇里视图切换与缩放只有一组），P2 只补了 C8 的列收敛与 C17 的互给出口。
> 测试同轮补齐：`TablesList.test.tsx` +7 例、`TableLinkGraphPage.test.tsx` +10 例、`DocumentGraphPage.test.tsx` 按共用原语更新；`table-link-graph.spec.ts` 读数断言按新位置迁移。

每期完成后按 AGENTS §3.3 跑 `make go`；P0 与 P1 之间不跨周。

## 现状影响面（候选，实现期核实）

| # | 受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 数据表目录页整体布局 | `frontend/src/pages/workspace/TablesList.tsx:784-1010` | 1282 行单文件；收敛视图时可考虑抽 `TableRow` / `TableCard` 与 `tableFilters` 纯函数 |
| 2 | 列表页样式与三套视图类 | `frontend/src/index.css:2500-2605`、`:5096-5156`、`:9835-9870` | 全局样式表，改动面覆盖其它表格（`.cn-table-list` 仅本页用，需确认无第二使用者） |
| 3 | 关联图页头 / 画布 / Inspector | `frontend/src/pages/tables/TableLinkGraphPage.tsx:1264-1569` | 1926 行单文件；建议随本期抽 `TableGraphControls` / `TableGraphStats` |
| 4 | 关联图样式 | `frontend/src/pages/tables/TableLinkGraphPage.css:14-172` | 页面级 CSS（随 chunk 加载，符合 `docs/DESIGN_SYSTEM.md` 1.1） |
| 5 | 排行行原语现状 | `frontend/src/pages/documents/DocumentGraphPage.css:188-280` | C14 需上提为全局 `.cn-stat-list-*`，属「有第二个使用者即回 `index.css`」的口径 |
| 6 | 既有断言 | `frontend/src/pages/workspace/TablesList.test.tsx:441-908`、`pages/tables/TableLinkGraphPage.test.tsx`、`pages/documents/DocumentGraphPage.test.tsx` | 只迁移位置断言，不改 testid、不放宽 |

## 非目标（本期不做）

- 后端任何接口 / 载荷 / 权限变更（含 C3 取舍里的「关联计数列」，须另立卡片 + ADR）。
- 关联图布局算法、结构视图几何常数（`schemaLayout.ts`）、图数据聚合入口（`link_graph.py`）。
- 其它页面（文档区、数据分析、数据同步、质量检查）的版式重排；本期只**参照**它们，不改它们。
- 新增主题变量或新标尺档位（H29 要求先加 `tokens.ts` + `:root`，本期不需要）。

## 卡点

- [x] 每条需求句都有 C 编号约束（C1..C20，无遗漏、无「待定」）
- [x] 已确认取舍写明（§已确认取舍 1–4）
- [ ] 需求方确认本卡后进入实现（S1，无 ADR）
