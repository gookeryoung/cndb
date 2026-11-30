# 需求卡片：数据表关联图增强（全字段 + 类型图标 + 关联可视化）与页签前置

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0209
- 分级：**S2**（新增对外读契约 `GET /tables/link-graph/schema`、改动既有 `link-graph` 载荷；并涉及字段级可见性口径 —— 按 AGENTS 3.1「对外契约变化 / 权限口径」从严定级）
- 来源 / 提出人：用户（会话 2026-12-06，「数据表，关联图放在数据分析前面。关联图功能增强，需要显示所有字段，并图标注明字段类型等信息，并且显示表之间的关联情况。请结合其他应用给出最佳建议。」）
- 日期：2026-12-06
- 关联 ADR：`docs/adr/0209-table-graph-field-level.md`（承接 [0187](../adr/0187-table-link-graph.md) P0/P1，不改其 D1–D8 结论）
- 关联前序：[0187](../adr/0187-table-link-graph.md)（关联图本体）、[0182](../requirements/0182-document-graph-explorer.md)/[0189](../requirements/0189-knowledge-graph-ui.md)（图谱交互范式）、[0188](../adr/0188-table-field-dictionary.md)（字段元数据与类型标签）、[0131](../adr/0131-lookup-redundant-columns.md)（lookup 投影口径）
- 状态：**P0–P3 已落地**（P0–P2：2026-12-06 用户「按建议」确认后实施，ADR 0209 Implemented，提交 `c24bd001`；P3：2026-11-30 第二轮验收反馈，自适应布局 / 正交折线 / 卡片收起）

## 需求原句（逐字）

> 数据表，关联图放在数据分析前面。关联图功能增强，需要显示所有字段，并图标注明字段类型等信息，并且显示表之间的关联情况。请结合其他应用给出最佳建议。

## 现状核实（已核实，非刻意推测）

| # | 现状 | 位置 | 问题 |
|---|---|---|---|
| 1 | 数据表二级页签顺序为「数据列表 → 数据分析 → 数据同步 → 质量检查 → 关联图 → 修改申请 → 问题清单」 | `frontend/src/layouts/MainLayout.tsx:542-600` | 结构视图（关联图）排在分析之后，与「先看结构、再做分析」的心智相反 |
| 2 | `GET /tables/link-graph` 的节点只带 `field_count`（数量），没有字段明细 | `src/cndb/plugins/tables/services/core/link_graph.py:256-275` | 图上只能写「字段 12」，看不出有哪些字段、什么类型 |
| 3 | 边的载荷是 `field_name` / `multiple` / `reference_field_count` / `target_state` | 同上 `:186-247` | 关联字段名只在 Inspector 与 tooltip 里出现，画布上看不到「这条线是哪个字段连的」，更没有基数（1:1 / 1:N / N:M）表达 |
| 4 | 字段类型的中文标签 / 色值有单一真相源 `FIELD_TYPE_META`，但**图标**只在字段管理组件里 | `frontend/src/utils/fieldTypeMeta.ts:23`、`frontend/src/pages/fields/FieldManager/FieldList.tsx:38`（`FIELD_TYPE_ICONS`） | 图里要用图标必须把这份映射搬成公共能力，否则会出现第三份类型映射（H28 反例） |
| 5 | 图的可视主体是「表 → 表」的力导向点线图，节点直径表达度数 | `frontend/src/pages/tables/TableLinkGraphPage.tsx:470-520` | 没有「实体卡片」这种能承载字段清单的形态，用户无法在图上读表结构 |
| 6 | 字段级可见性有既有口径：`get_hidden_field_names(db, table, user)` | `src/cndb/plugins/tables/services/core/access.py:316` | 任何新增的「批量展示字段名」通路都必须复用它，否则等于给按角色隐藏的字段开旁路（H17 / H53 精神） |
| 7 | 关系数据仍只需 `link` 字段（`config.target_table_id` + `multiple` + `reference_fields`），`lookup` 是投影列 | `src/cndb/plugins/tables/field_types/relation.py`、`lookup.py` | 契约增强**不需要新表、不需要迁移** |

**核心缺陷**：关联图回答了「谁引用谁」，但回答不了「这张表有哪些字段、哪个字段连向哪里、这条关系是一对多还是多对多」—— 用户想用的是数据结构图（ER / Schema Builder），而现在拿到的是拓扑图。

## 最佳实践对照（选型依据，对应「请结合其他应用给出最佳建议」）

| 实践 | 参照 | 本方案取用 |
|---|---|---|
| 实体卡片承载字段清单，卡片内每行 = 字段名 + 类型徽标 | Salesforce Schema Builder、dbdiagram.io、DrawSQL、DBeaver ER 图 | C2 / C3：新增「结构」视图，节点渲染为可滚动的字段卡片 |
| 关系线由**具体字段行**发出，落在目标表卡片上，并标基数（1:N / N:M） | Salesforce Schema Builder（lookup / master-detail 箭头 + 基数标签）、MySQL Workbench EER | C4：线标签 = 源字段名 + 基数；源字段行高亮 |
| 「关键字段 / 全部字段」分层，避免大库一屏糊死 | Salesforce Schema Builder「Show only key fields」、Power BI 模型视图的缩放分级（LOD） | C3：缩放 < 0.6 只画关联字段 + 主键式字段；≥ 0.6 全量字段（LOD） |
| 概览拓扑 + 结构详情双视图，同一份数据两种读法 | Airtable 关系视图 / Power BI「模型」与「关系」页、dbdiagram 的 diagram 与 table list | C2：视图切换（概览 / 结构），URL 即状态；概览保留 0187 的力导向与聚焦 |
| 布局确定、可分享，不靠随机力导向收敛 | dbdiagram（文本驱动布局）、dbt docs lineage DAG（分层） | C5：结构视图用**确定性分层布局**（按引用深度分层 + 组内网格），同一数据每次打开布局一致 |
| 引用（lookup 投影）不重复画线 | 本仓 ADR 0131 / 0187 D2 已定 | C4：lookup 不画线，在源字段行内以「引用」徽标呈现 |
| 字段可见性跟随权限，图上不放大 | Notion / Airtable 的字段权限（不可见字段不出现在 schema 视图） | C6：一律经 `get_hidden_field_names` |

来源：Salesforce Help「Schema Builder」（Show only key fields / relationship lines）、dbdiagram.io Docs（表定义与关系线）、Power BI Docs「Model view」、本仓 ADR 0187 / 0182 / 0131。

## 可实施约束（C1..Cn）

| # | 需求片段（原文） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「关联图放在数据分析前面」 | 数据表二级页签顺序改为「数据列表 → **关联图** → 数据分析 → 数据同步 → 质量检查 → 修改申请 → 问题清单」；激活态 / `TABLE_LEVEL_TAB_PATHS` / 落地段判定不变 | `frontend/src/layouts/MainLayout.tsx` | `MainLayout.test.tsx` 页签数组断言更新；e2e `navigation.spec.ts` 顺序数组更新（原数组漏了「关联图」，一并补上） |
| C2 | 「关联图功能增强」 | 关联图新增双视图：**概览**（保留 0187 力导向 + 聚焦 + 图例）与**结构**（实体卡片 + 字段清单 + 关系线）；视图由 `?view=overview\|schema` 决定，默认 `schema` | `pages/tables/TableLinkGraphPage.tsx`、`App.tsx` 路由不变 | 前端单测：两视图切换、URL 往返、默认值；e2e：真实画布两视图都能渲染出内容 |
| C3 | 「需要显示所有字段，并图标注明字段类型等信息」 | 结构视图每张表一张卡片，卡片内按 `order` 列出**全部可见字段**：`类型图标 + 字段名 + 中文类型标签徽标`，并带 `必填 / 唯一 / 隐藏 / 关联 / 引用 / 派生` 状态徽标；缩放 < 0.6 时降级为「关联字段 + 关键字段」LOD；卡片字段区可独立滚动 | 新 `pages/tables/TableSchemaCards.tsx`（lazy 到本页 chunk 内） | 单测：字段行数量 / 顺序 / 图标与徽标齐全 / LOD 阈值行为 |
| C4 | 「显示表之间的关联情况」 | 每条 `link` 字段画一条线：起点是**源字段行**、终点是目标表卡片，线标签 = `源字段名 + 基数`（`1:1` / `1:N` / `N:M`，由 `multiple` 与「目标端是否已有指向本表的 link / 是否为唯一关联」推出）；自关联画回环；跨区 / 已删 / 无权目标仍走 0187 D3 的虚拟节点虚线，**不带目标表名**；`lookup` 不画线只标「引用 N」 | 同上 + `link_graph.py` | 单测：基数推导表、自环、虚拟端点不变、lookup 不建线 |
| C5 | 「请结合最佳应用给出最佳建议」 | 结构视图布局**确定性**：按引用深度分层（被引用多的在内层）+ 组内按 `order` 网格化；同数据同筛选同一布局；卡片可拖动但**不持久化**（会话内）；不引入布局依赖（分层布局自实现，≤ 80 行纯函数） | `pages/tables/schemaLayout.ts`（新，纯函数） | 单测：同一输入两次布局完全相等、分层顺序稳定、孤立表兜底网格 |
| C6 | （可见性） | 图上出现的字段名恒 ⊆ `GET /tables/{tid}/fields` 的口径，且**必须**经 `get_hidden_field_names` 裁剪；不可读表既不建节点也不出现在字段明细里（H17 / H64 不变）；不输出 `db_column_name` 等物理实现细节 | `link_graph.py`、新 `routers/tables.py` schema 端点 | 单测：viewer 的隐藏字段不出现在字段明细、请求不可读表的 id 被静默排除；接口层 404/403 口径不变 |
| C7 | （契约与性能） | ① `GET /tables/link-graph` 节点追加 `field_type_counts`（按类型聚合，用于概览视图的类型徽标）；② 新增 `GET /tables/link-graph/schema?table_ids=a,b,c`（≤50 表/次、每表 ≤200 字段，超出 `truncated`），返回字段明细供结构视图懒取；**不把全字段塞进 link-graph**（500 表 × N 字段会打穿响应体积预算，H21） | `link_graph.py`、`routers/tables.py` | 单测：类型计聚合正确、表数/字段数上限与 `truncated`、非法 id 静默跳过 |
| C8 | （单一元数据源） | `FIELD_TYPE_ICONS` 从 `pages/fields/FieldManager/FieldList.tsx` 迁到 `utils/fieldTypeMeta.ts`，`FieldList.tsx` 用 `export { ... } from` 保留导出面（H28）；图里的图标 / 标签 / 颜色同源于 `FIELD_TYPE_META` | `utils/fieldTypeMeta.ts`、`FieldManager/FieldList.tsx` | 单测：`FieldList` 仍导出 `FIELD_TYPE_ICONS` 且与 `FIELD_TYPE_META` 键一致；既有 `fieldTypeMeta.test.ts` 扩充 |
| C9 | （交互与可访问性） | 点击字段行定位到目标表并高亮该字段（`?focus=<tid>&field=<name>`）；卡片字段行是**真按钮**（可 Tab、Enter 触发），卡片标题是「打开表」链接；图例增加「字段类型」一组（图标 + 中文标签），可点击按类型高亮 | 新卡片组件、`TableLinkGraphPage.css` | 单测：键盘可达、`aria-pressed`、深链 `field` 参数生效 |
| C10 | （体积与门禁） | 新代码全部落在关联图既有 lazy chunk 内（H31）；`bundle-budget` 只允许在基线 ±5% 内（H21）；样式只用 `--cn-*` token、断点只 767.98 / 575.98（H29 / H30） | 前端 | `make check-frontend`、`bundle-budget` 全绿 |
| C11 | （测试与文档） | 同轮补后端判定层 + 接口层、前端单测与 e2e（画布落地类缺陷 0187 已踩过一次，不得再省 e2e）；更新 ADR 0187「与既有 ADR 的关系」指回本 ADR、`CONTEXT.md` 新增术语、帮助文档补一节 | 测试、`docs/`、`CHANGELOG.md` | `make flow` / `make check-frontend` 全绿；`make check-docs` 全绿 |

非目标（本期不做）：

- 字段坐标 / 卡片尺寸持久化（0187 P2 遗留，需新表 + `backup_io`，届时另评）。
- 画布上直接编辑字段定义（改名 / 改类型 / 建字段仍走字段面板；图上编辑关联沿用 0187 P1 的建 / 改 / 删边）。
- 行级数据预览、跨工作区关联申请流、关联历史审计。
- 多工作区联合的 schema 图（跨区只保留虚拟节点口径）。

## 现状影响面（候选）

| # | 受影响能力 | 位置 | 备注 |
|---|---|---|---|
| 1 | 关联图聚合载荷 | `services/core/link_graph.py` | 追加 `field_type_counts`；新增 schema 明细 |
| 2 | 关联图缓存 | 同上（`_link_graph_cache`） | schema 端点需自己的缓存键（含 user 身份与表 id 集合）并复用同一失效入口 |
| 3 | 字段类型图标映射 | `pages/fields/FieldManager/FieldList.tsx:38` | 上移到 `utils/fieldTypeMeta.ts` |
| 4 | 页签顺序与 e2e 断言 | `MainLayout.tsx`、`MainLayout.test.tsx`、`frontend/tests/e2e/critical/navigation.spec.ts:55` | e2e 顺序数组当前漏了「关联图」 |
| 5 | 关联图页面结构 | `pages/tables/TableLinkGraphPage.tsx`（1405 行） | 双视图切换后需拆分：画布 / 卡片 / Inspector 分离，避免再现单文件 1500 行 |

## 未决问题

- [x] 视图默认值：**默认「结构」**（用户诉求是看字段与关联；概览一键可回，`?view=overview` 可深链）。
- [x] 字段明细取数：**懒取批量端点**，不进 `link-graph` 主载荷（体积与 500 表上限的现实约束）。
- [x] 布局是否持久化：本期**不持久化**（避免新表 + 迁移 + 备份往返）。
- [x] 「显示所有字段」是否包含按角色隐藏的字段？按 C6 取「**不包含**」（权限优先，H17 / H64 口径）；2026-12-06 用户确认「按建议」。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题清零，需求方确认（H5，2026-12-06「按建议」）
- [x] ADR 0209 评审通过（Accepted）

## 第二轮追加（2026-11-30，用户验收反馈）

- 分级：**S1**（只改前端关联图结构视图的布局与交互，无契约 / 数据 / 权限口径变化；沿用 ADR 0209）
- 状态：**已落地**（P3）

### 需求原句（逐字）

> 数据表，关联图需要自适应布局，且连线需要正规化的直线或者折线，不要曲线，避免过于混乱。关联图的数据表也支持展开和收起，收起时箭头由字段改为指向表头。请结合最佳实践进行优化。

### 追加约束（C12..C15）

| # | 需求片段 | 可实施约束 | 验收方式 |
|---|---|---|---|
| C12 | 「需要自适应布局」 | ① 列数由**结构视图容器的可视宽度**决定（`schemaColumnCount`，夹在 1–6 列，未知宽度回退 4）；② 同一层按行分组，**行高取该行最高卡片**（收起态不留空洞）；③ 新增「适应宽度」：内容比视口宽时整体等比缩小，永不自动放大；手动缩放关闭该模式，复位重新打开 | `schemaLayout.test.ts`（列数 / 行高 / 收起后退化）、`TableLinkGraphPage.test.tsx`（适应宽度开关）；e2e 真实卡片可见 |
| C13 | 「连线需要正规化的直线或者折线，不要曲线」 | 全量改为**正交折线**：出线短段（列间隙）→ 纵向主干 → 横向过渡（层间隙）→ 纵向进线段 → 表头边缘；同一卡片发出的多条边按目标位置分配主干偏移避免重合；自关联走右侧上行 + 顶部折回；`schemaLinkPath` 只输出 `M` / `L`，不含任何 `C/Q/A` 段 | `schemaLayout.test.ts`（逐段水平或垂直、路径不含 `C`）、`TableSchemaCards.test.tsx`（path 存在）、e2e（`d` 里不允许 `C`） |
| C14 | 「数据表也支持展开和收起，收起时箭头由字段改为指向表头」 | 卡片表头加真 `<button>` 收起开关（`aria-expanded`）；收起卡片高度 = 表头高，字段行不渲染；线的源端从字段行中线**退化为表头中线**、终点恒为表头边缘中线；工具栏提供「收起全部 / 展开全部」一键切换；收起状态**会话内**生效，不写 URL、不持久化（与 ADR 0209 D11 同口径） | `TableSchemaCards.test.tsx`（收起后无字段行、`aria-expanded=false`、点开关不回触打开表）、`TableLinkGraphPage.test.tsx`（单张 / 全部开关）、e2e |
| C15 | 「请结合最佳实践进行优化」 | 参照 MySQL Workbench / dbdiagram 的 ERD 走线（正交、不压卡片）与 Salesforce Schema Builder 的 LOD + 收起；卡片与线共用同一 pan/zoom 变换；画布留白 `SCHEMA_CANVAS_PADDING` 保证自关联回环与左侧进线都在正坐标内 | 单测 + e2e；`make check-frontend` 全绿 |

### 卡点（第二轮）

- [x] 无契约 / 数据 / 权限变化，S1 免 ADR 新建；决策记入 ADR 0209 D12–D14
- [x] 未决问题清零（列数来源 = 容器宽；收起态不持久化 = 沿用 D11）
