# ADR 0209: 数据表关联图增强（字段级结构视图 + 基数与字段行连线 + 页签前置）

Status: Implemented（2026-12-06 用户「按建议」确认：默认结构视图 + 按角色隐藏字段不显示；P0–P2 已落地）
Date: 2026-12-06
Related: `src/cndb/plugins/tables/services/core/link_graph.py`、`src/cndb/plugins/tables/routers/tables.py`、`frontend/src/pages/tables/TableLinkGraphPage.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.css`、`frontend/src/utils/fieldTypeMeta.ts`、`frontend/src/pages/fields/FieldManager/FieldList.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/api/tables.ts`、`docs/adr/0187-table-link-graph.md`
需求卡片: `docs/requirements/0209-table-graph-field-level.md`（需求原文与约束编号的唯一副本）
上游：ADR 0187（关联图本体：可读表节点 / `link` 边 / 虚拟节点 / 缓存失效 / 图上编辑）、ADR 0182 / 0189（图谱交互与版式口径）、ADR 0131（lookup 投影口径）、ADR 0188（字段元数据与类型标签来源）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C11。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「关联图放在数据分析前面」 | 二级页签顺序调整，`table-graph` 前移到 `analytics` 之前；路由 / 激活态 / `TABLE_LEVEL_TAB_PATHS` 零改动（D1） |
| C2 | 「关联图功能增强」 | 同页双视图：概览（0187 力导向原样保留）/ 结构（实体卡片 + 字段清单 + 关系线），`?view=` 驱动，默认 `schema`；页面按职责拆成画布 / 卡片 / 布局 / Inspector 四个模块（D2） |
| C3 | 「显示所有字段，并图标注明字段类型等信息」 | 结构视图的节点 = 表卡片，卡内逐行列出全部**可见**字段：类型图标 + 字段名 + 中文类型徽标 + 状态徽标；缩放 < 0.6 降级为关键字段 LOD（D3） |
| C4 | 「显示表之间的关联情况」 | 线由源**字段行**发出、落目标表卡片，标签 = 字段名 + 基数（`1:1` / `1:N` / `N:M`）；自关联回环；`lookup` 不画线只标引用数；虚拟节点口径不变（D4 / D5） |
| C5 | 「结合其他应用给出最佳建议」 | 结构视图用确定性分层布局（纯函数，无第三方布局依赖）；概览视图保留力导向。两种读法同一份数据（D6） |
| C6 | （可见性） | 字段明细一律经 `get_hidden_field_names` 裁剪；不可读表静默排除；不输出物理列名（D7） |
| C7 | （契约与性能） | ① `link-graph` 节点追加 `field_type_counts`；② 新增 `GET /tables/link-graph/schema` 批量取字段明细（≤50 表 / ≤200 字段/表），带独立缓存与同一失效入口（D8） |
| C8 | （单一元数据源） | `FIELD_TYPE_ICONS` 上移到 `utils/fieldTypeMeta.ts`，`FieldList.tsx` 保留再导出（H28）（D9） |
| C9 | （交互与可访问性） | 字段行 / 卡片标题是真控件；`?focus=&field=` 深链定位并高亮；图例增加「字段类型」组（D10） |
| C10 | （体积与门禁） | 全部落在关联图既有 lazy chunk；样式随页 CSS；token / 断点口径不变（D11） |
| C11 | （测试与文档） | 见 §7 / §8；同步 0187 的关系表、`CONTEXT.md`、帮助文档、CHANGELOG |

决策结论只在「决策记录」写一次；本节不重复。

## Context

现状逐条核对（以代码为准）。编号沿用卡片「现状核实」。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 页签顺序「…质量检查 → 关联图 → 修改申请 → 问题清单」 | `frontend/src/layouts/MainLayout.tsx:542-600` | 结构视图排在分析之后 | 确认 C1 |
| 2 | 节点载荷只有 `field_count` / `in_degree` / `out_degree` / `self_loop` / `can_edit` | `services/core/link_graph.py:256-275` | 图上无法呈现字段清单 | 确认 C3 / C7 |
| 3 | 边载荷 `field_name` / `multiple` / `reference_field_count` / `target_state` | 同上 `:186-247` | 有 `multiple` 但没推导基数；画布上不显示字段名 | 确认 C4 |
| 4 | `FIELD_TYPE_META`（标签 / 类别 / 色）是公共模块，`FIELD_TYPE_ICONS` 却只在字段管理组件内 | `utils/fieldTypeMeta.ts:23`、`pages/fields/FieldManager/FieldList.tsx:38` | 图里用图标会造出第三份类型映射（违反单一来源） | 确认 C8 |
| 5 | 图渲染只有 `echarts graph/force` 一种形态；页面单文件 1405 行 | `pages/tables/TableLinkGraphPage.tsx` | 卡片形态与力导向共存会让单文件继续膨胀 | 确认 C2 |
| 6 | 字段可见性单出口 `get_hidden_field_names` | `services/core/access.py:316` | 新增字段明细通路必须复用它 | 确认 C6 |
| 7 | 关系模型已足够：`link.target_table_id` / `multiple` / `reference_fields`，`lookup.via_link_field_id` | `field_types/relation.py`、`lookup.py` | 契约增强零新表零迁移 | 确认 C4 / C7 |
| 8 | 图谱既有口径：虚拟节点 `-1` / `-2`、`max_nodes=500`、30s 缓存 + 写路径显式失效、`edges_out_of_view` | `link_graph.py`、`routers/tables.py:439` | 新端点必须沿用同一套可见性与失效口径 | 确认 C6 / C7 |

**核心缺陷**：现有关联图只表达「表→表」的拓扑，不表达「表里有什麼字段、哪个字段连向哪里、几对几」。用户要的是数据结构图（ER / Schema Builder），而拿到的是引用拓扑图。

设计目标（不变量）：

- **I1 可见性同源**：图上出现的字段名恒等于 `get_hidden_field_names` 裁剪后的可见集；不可读表既不建卡片也不出现在字段明细里；不输出物理列名（H17 / H64 精神）。
- **I2 单一元数据源**：字段类型的中文标签 / 颜色 / 图标全站只有 `FIELD_TYPE_META` + `FIELD_TYPE_ICONS` 一份（H28）。
- **I3 布局确定性**：结构视图同一数据 + 同一筛选，布局结果逐坐标相等；不做随机力导向（否则每次打开位置漂移，无法截图评审）。
- **I4 载荷有界**：`link-graph` 主载荷不因字段明细膨胀；明细走独立端点并带表数 / 字段数上限（H21 体积预算）。
- **I5 单一聚合入口**：图数据仍只从 `link_graph.py` 出，前端不自己扫字段列表拼图（沿用 0187 I3）。

## Decision

### 1. 数据模型

无。零新表、零新列、零迁移：字段清单来自 `tables_datafield`，关系来自 `link` 字段 `config`，基数由 `multiple` + 目标端引用情况推导（D4）。

### 2. 判定算法（唯一入口）

`link_graph.build_link_graph` 保持签名不变，节点追加 `field_type_counts: {type: count}`（按未回收字段聚合，仍只统计可见字段）。新增 `link_graph.build_table_schemas(db, workspace_id, user, table_ids)`：

1. 入参 `table_ids` 去重、夹取 `[1, 50]` 张；先用 `_readable_tables` 得到可读集合，**不可读 / 已回收 / 跨区的 id 静默跳过**（不报 404，避免存在性提示，H17）；
2. 每表字段：未回收、按 `order, id` 排序；随后 `get_hidden_field_names` 剔除隐藏字段（I1）；
3. 字段载荷：`{id, name, field_type, required, is_unique, hidden(整体隐藏标记), order, link?: {target_table_id, multiple, display_field_id, reference_field_count}, lookup?: {via_link_field_id, source_field_id}, formula?: {decimals, has_error}}`；**不含** `db_column_name` / `config` 原文（避免物理实现外泄，也压体积）；
4. 输出 `{tables: [{id, name, group_id, group_name, fields: [...], field_total, truncated}], truncated, requested, returned}`；每表字段上限 200，超出 `truncated=true`；
5. 缓存：键 `(workspace_id, user.id, tuple(sorted(table_ids)))`，TTL 与上限复用 `_LINK_GRAPH_CACHE_*`；写路径仍调 `invalidate_link_graph_cache(workspace_id)` 一处失效（D8）。

基数推导（唯一入口 `link_graph.link_cardinality(field_config, target_inbound)`，纯函数）：

| 条件 | 结果 |
|---|---|
| `multiple=False` 且目标端没有指向本表的多值 link | `1:1` |
| `multiple=False` 且目标端存在指向本表的多值 link | `1:N` |
| `multiple=True` | `N:M` |

目标端引用情况从同一份节点 / 边集合现算（`in_degree` 已知），不额外查库。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /{wid}/tables/link-graph` | 节点追加 `field_type_counts`（向后兼容：旧前端忽略未知键） |
| `GET /{wid}/tables/link-graph/schema` | **新增**：`?table_ids=1,2,3`（缺省 = 当前可读表前 50 张），成员可读，H64 口径；静态段先于 `/{table_id}` 注册 |

### 4. 边界与例外

1. `table_ids` 超过 50 张 → 只取前 50 张并 `truncated=true`；非法 / 非数字项静默跳过。
2. 单表字段超 200 → 截断并标记该表 `truncated=true`（前端显示「仅显示前 200 个字段」）。
3. 虚拟节点（`-1` / `-2`）不接受 `table_ids`，出现即静默跳过。
4. 概览视图行为完全不改（0187 D1–D8 全部有效），新增键只是附加信息。
5. 图上的「隐藏」徽标指 `DataField.hidden=true`（表级隐藏，字段面板语义），与按角色隐藏不同：按角色隐藏的字段**根本不出现**（I1）。

### 5. 迁移

无。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 元数据 | `frontend/src/utils/fieldTypeMeta.ts` | 迁入 `FIELD_TYPE_ICONS`；补 `FIELD_TYPE_CATEGORY_ORDER` 供图例排序 |
| 兼容导出 | `frontend/src/pages/fields/FieldManager/FieldList.tsx` | `export { FIELD_TYPE_ICONS } from '@/utils/fieldTypeMeta'`（H28） |
| 纯函数 | `frontend/src/pages/tables/schemaLayout.ts`（新） | 确定性分层布局（引用深度分层 + 组内网格）、LOD 阈值判定、可见字段收窄（可单测，无 DOM） |
| 视图 | `frontend/src/pages/tables/TableSchemaCards.tsx`（新） | 表卡片 + 字段行 + 关系线（SVG overlay），键盘可达 |
| 页面 | `frontend/src/pages/tables/TableLinkGraphPage.tsx` | 视图切换（概览 / 结构）、`?view=` / `&field=` 参数、结构视图数据拉取；绘制逻辑下沉到子模块，单文件瘦身 |
| 样式 | `frontend/src/pages/tables/TableLinkGraphPage.css` | `.cn-tgraph-schema-*` 一批选择器；只用 `--cn-*` token；断点 767.98 / 575.98 |
| API | `frontend/src/api/tables.ts`、`api/types/tables.ts` | `tableApi.linkGraphSchema` + `LinkGraphSchema*` 类型、`field_type_counts` 字段 |
| 导航 | `frontend/src/layouts/MainLayout.tsx` | 页签顺序调整（C1） |

结构视图默认视图与深链：`/w/:wid/tables/graph` → 结构；`?view=overview` → 概览；`?focus=<tid>&field=<name>` → 定位到卡片并高亮字段。

### 7. 测试清单

**判定层（后端单测，`tests/test_tables_link_graph.py`）**：`field_type_counts` 聚合（含 lookup / formula 计数）、`build_table_schemas` 的隐藏字段裁剪（viewer 视角）、不可读表静默跳过、`table_ids` 上限与非法项、单表字段上限 `truncated`、`link_cardinality` 三条分支、schema 缓存按表集合与用户身份隔离、写路径失效后立即生效。

**接口层**：`GET /tables/link-graph/schema` 的 200 / 参数夹取 / 静态段先于 `/{table_id}`（避免被当成 table_id 解析成 422）。

**前端单测**：`schemaLayout.test.ts`（布局确定性、分层顺序、孤立表兜底、LOD 阈值）、`TableSchemaCards.test.tsx`（字段行数量 / 顺序 / 图标与徽标、隐藏字段不出现、键盘 Enter 定位）、`TableLinkGraphPage.test.tsx`（视图切换与 URL 往返、默认 schema、`field` 深链高亮、概览视图行为不回归）、`fieldTypeMeta.test.ts`（图标与元数据键一致）、`MainLayout.test.tsx`（页签顺序新口径）。

**e2e（前端，`frontend/tests/e2e/critical/table-link-graph.spec.ts`）**：结构视图真实渲染出字段行与关系线、可切到概览并返回、字段行点击定位（画布类改动不得只靠单测，0187 缺陷轮教训）、`navigation.spec.ts` 顺序数组补「关联图」。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端契约：`field_type_counts` + `/link-graph/schema` + 基数纯函数 + 缓存失效；页签顺序调整（C1 / C7 / C6） | 低 |
| **P1** | 前端结构视图：类型图标上移、确定性布局、表卡片 + 字段行 + 关系线、视图切换与深链（C2–C5 / C8–C9） | 中 |
| **P2** | 版式打磨与规模化：LOD 分级、类型图例、超大工作区（>50 表）的分批与提示、帮助文档（C10 / C11 余项） | 中 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 页签前置是否连带改路由 | 只改渲染顺序与激活态映射，路由段仍 `tables/graph` | 0187 C7 已把 key → 路由段的映射收敛到 `TABLE_LEVEL_TAB_PATHS`，改顺序不影响落地 | 「同时重命名路由段」（会让既有深链 / 分享链接 404） | `MainLayout.tsx` |
| D2 | 增强是改造力导向还是加第二种视图 | **加结构视图，概览原样保留**，默认 schema | 力导向适合看「谁连谁」，字段清单需要确定位置；两种读法需求不同，混在一种渲染里必然两边都别扭 | 「在力导向节点里塞字段列表」（节点是圆形，字段行放不下、缩放后不可读）；「只做结构视图删掉概览」（丢掉 0187 的聚焦 / 孤岛 / 枢纽结论） | `TableLinkGraphPage.tsx`、`TableSchemaCards.tsx` |
| D3 | 字段清单是否只在 tooltip / Inspector 展示 | 卡片内逐行常驻，并用 LOD 控制密度 | 用户诉求是「显示所有字段」，藏进 tooltip 等于没做；LOD 解决大库糊屏（Salesforce「Show only key fields」同口径） | 「只在 Inspector 显示」（一次只能看一张表，无法横向对比） | `TableSchemaCards.tsx`、`schemaLayout.ts` |
| D4 | 基数怎么算 | 由 `multiple` + 目标端入边推导，纯函数 `link_cardinality` | 关系模型只有 `multiple` 一个方向标志；目标端是否存在多值 link 决定 1:1 还是 1:N，可由已取到的边集现算，零额外查询 | 「新增基数配置列」（需迁移 + 表单 + 导出，只为展示一个可推导事实） | `link_graph.py` |
| D5 | 线从表中心还是从字段行发出 | 从源字段行发出，落目标表卡片；`lookup` 不画线 | 这是 Schema Builder / MySQL Workbench 的通行表达，能直接回答「哪个字段连着哪张表」；lookup 画线会与 0187 D2 冲突 | 「保留表中心连线」（字段行与线脱节，读不出字段→目标的对应） | `TableSchemaCards.tsx` |
| D6 | 结构布局用什么 | 自实现确定性分层（引用深度分层 + 组内网格），零第三方依赖 | 力导向不可复现、截图不可评审；引入 dagre / elk 会增加 chunk 体积且 Chrome 81 兼容性要单独验证 | 「dagre / elkjs」（体积 + H21 + 兼容成本，收益仅一层分层） | `schemaLayout.ts` |
| D7 | 字段明细走主载荷还是独立端点 | 独立端点 `link-graph/schema`，带表数 / 字段数上限 | 500 表 × 平均 20 字段 = 万级条目，塞进主载荷会打穿体积与首屏（H21） | 「全塞进 link-graph」（一次无关的概览请求也要付全量字段体积） | `routers/tables.py` |
| D8 | schema 缓存与失效 | 独立缓存键（含 `user_id` + 排序后表集合），复用 `invalidate_link_graph_cache` 同一失效入口 | 0187 D4 的结论（显式失效 + TTL 兜底）仍成立；一个失效入口才不会出现「字段改了图没变」 | 「新写一套失效逻辑」（双份失效点必然漏） | `link_graph.py` |
| D9 | 类型图标放哪 | 上移到 `utils/fieldTypeMeta.ts`，`FieldList` 再导出 | 全站类型元数据单一来源（H28），图里与字段面板必须同图标 | 「图里自建一份图标表」（第三份映射，迟早漂移） | `fieldTypeMeta.ts`、`FieldList.tsx` |
| D10 | 隐藏字段是否显示 | **不显示**（按角色隐藏的字段在 schema 视图里也不出现） | H17 / H64：可见性即视图，不能因为「想看全部字段」就开旁路；表级 `hidden=true` 的字段仍显示但带「隐藏」徽标 | 「图上无视字段级权限」（等于把按角色隐藏的字段名泄露出去） | `build_table_schemas` |
| D11 | 布局是否持久化 | 不持久化（会话内可拖动，重开回落确定性布局） | 持久化需新表 + 迁移 + `backup_io`（0187 P2 遗留项），与本次需求无必然关系 | 「本期一并做持久化」（把 S2 规模翻倍，且要评审备份往返口径） | — |
| D12 | 连线形态用曲线还是折线 | **只用正交折线**（水平 / 垂直），`schemaLinkPath` 只输出 `M` / `L` | 需求 0209 第二轮原句「正规化的直线或者折线，不要曲线」；引脚明确：多层多边时贝塞尔曲线的控制点互相穿插，读者无法判断哪条线连到哪里；正交线的每一段都可以单独读，且能贴着列间隙 / 层间隙走，不压卡片（MySQL Workbench EER、dbdiagram 同口径） | 「保留贝塞尔曲线」（验收未通过）；「折线 + 圆角拐点」（Chrome 81 下 `stroke-linejoin` 表现一致但视觉差异可忽略，收益仅美观，先不加复杂度） | `schemaLayout.ts`（`linkPoints` / `linkChannelY` / `schemaLinkPath`） |
| D13 | 「自适应布局」指什么 | 三件事一起做：① 列数由**结构视图容器可视宽度**决定（`schemaColumnCount`，1–6 列，未知宽度回退 4）；② 同一层按行分组、**行高取该行最高卡片**；③ 「适应宽度」等比缩小内容（永不自动放大） | 需求原句「需要自适应布局」；固定 4 列在窄屏上溢出、在宽屏上浪费，而列数只能由真实容器宽度决定（`window.innerWidth` 会被侧栏 / Inspector 吃掉）；行高写死 `SCHEMA_MAX_VISIBLE_ROWS` 的卡片高度会在收起后留下大片空洞 | 「按 window.innerWidth 断点切列数」（侧栏拖宽 / Inspector 出现时列数不跟随）；「自动放大到铺满」（小库会被放大成模糊大字） | `schemaLayout.ts`（`schemaColumnCount` / `fitZoomFor`）、`TableLinkGraphPage.tsx`（ResizeObserver 量宽 + `adaptWidth` 开关） |
| D14 | 卡片展开 / 收起的状态归属与线的端点 | 卡片 `collapsed` 进布局对象（高度 = 表头），线的源端从字段行中线**退化为表头中线**、终点恒为表头边缘中线；状态会话内生效，不写 URL、不持久化 | 需求原句「支持展开和收起，收起时箭头由字段改为指向表头」；字段行不渲染后本来就没有可锚定的 y，退化为表头中线是唯一自洽的落点；若把收起态写进 URL，则每次点开关都会污染路由历史（与 D11 同类取舍） | 「收起态持久化到 URL / 数据库」（污染历史 + 需新表，收益只是刷新后保持）；「收起后隐藏该表的线」（用户要看的是拓扑，藏线等于丢信息） | `schemaLayout.ts`（`collapsed`）、`TableSchemaCards.tsx`（开关按钮）、`TableLinkGraphPage.tsx`（会话状态 + 全部收起） |

| D15 | 拐弯处的线为什么交叉、怎么根治 | 走线改成**两阶段车道分配**：① 横向段只走「与源卡片相邻的那条行间隙」（`linkChannelBand`，按物理 y 归一成同一条带）；② 同一条走廊（列侧 / 行间隙）里的纵向段、横向段各自做**区间分车道**（`packLanes`，跨度小的先占内圈），并迭代到不动点 | 需求 0209 第三轮原句「表连线在拐弯的情况下易出现交叉」。根因是三条：**(a)** 带的取法错——原 `linkChannelY` 取「两张卡片之间的整段空白」，跨多行的边会得到几百像素高的带，横向段于是穿过中间若干行的卡片本体；**(b)** 出 / 进线方向不跟目标列——恒从右侧出线时，左侧目标必须先横穿整列再折回，与同列所有边反复相交；**(c)** 纵向段按「源卡片」分车道——不同源的边落在同一条 x 上，横向段必然压别人的纵向段。三条叠加起来就是「一拐弯就交叉」 | 「用贝塞尔曲线绕过」（D12 已否决）；「引入 dagre / elk 自动布线」（体积 + Chrome 81 兼容成本，且需要把布局改成图库数据结构）；「允许跨卡片的桥接弧线」（需求要的是可读的 ERD 走线） | `schemaLayout.ts`（`linkChannelBand` / `packLanes` / `exitSide` / `entrySide` / `buildLinkLines`） |
| D16 | 卡片字段区是否滚动 | **不滚动**：字段区 `overflow: hidden`，超过 `SCHEMA_MAX_VISIBLE_ROWS` 截断成一行「还有 N 个字段」；该提示行的高度（`SCHEMA_CARD_MORE_HEIGHT`）计入 `cardHeight` | 需求原句「关联图的数据表面板不应再出现滚动条」。原实现是字段区 `overflow: auto` + 卡片高度不含提示行，于是**每张展开的卡片内部都有一条滚动条**，还会在拖动 / 缩放的画布上抢走滚轮事件 | 「保留内部滚动 + 隐藏滚动条样式」（内容仍不可见，等于骗过验收）；「不截断、卡片无限长」（一张宽表就能撑出一屏，布局失去可比性） | `TableLinkGraphPage.css`（`.cn-tgraph-schema-card-body`）、`schemaLayout.ts`（`cardHeight` / `SCHEMA_CARD_MORE_HEIGHT`） |

## Consequences

- **正向**：关联图从「拓扑图」升级为「数据结构图」，一次能回答「有哪些字段 / 哪个字段连谁 / 几对几」；概览视图零回归；零迁移；类型元数据收敛为一份。
- **负向**：新增一个读端点与一份缓存；结构视图在大工作区需要分批（>50 表）与 LOD，交互实现量明显大于概览视图。
- **风险与缓解**：卡片 + SVG overlay 的线在缩放 / 拖动下容易错位 —— 统一在同一个变换矩阵内计算（卡片与线共用 pan/zoom 状态）；性能靠字段数上限 + 卡片不滚动（P4 起用截断 + 提示行替代内部滚动）兜底。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 关系数据模型 | `link` 字段 `config` | 不新增字段 / 表，基数靠推导 | ADR 0187 D1、本 ADR D4 |
| 可见性与节点集合 | `preload_table_access` + `get_hidden_field_names` | 节点与字段明细同一口径，不另写判定 | ADR 0187 I1、ADR 0161（H64）、本 ADR I1 |
| 交互范式 | 单击选中 / 双击打开 / Inspector / 图例 / 聚焦 | 概览视图原样沿用；结构视图复用同一状态模型 | ADR 0182 / 0189 |
| lookup 语义 | 投影列不建边 | 结构视图只标「引用 N」，不画线 | ADR 0131、ADR 0187 D2 |
| 类型元数据 | `FIELD_TYPE_META` | 图标并入同一模块，单一来源 | ADR 0188、本 ADR D9 |

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/tables/services/core/link_graph.py`、`src/cndb/plugins/tables/routers/tables.py`、`frontend/src/api/tables.ts`、`frontend/src/api/types/tables.ts`、`frontend/src/api/index.ts`、`frontend/src/layouts/MainLayout.tsx` | `tests/test_tables_link_graph.py`、`frontend/src/layouts/MainLayout.test.tsx`、`frontend/tests/e2e/critical/navigation.spec.ts` | `c24bd001` |
| P1 | 已落地 | `frontend/src/pages/tables/schemaLayout.ts`、`frontend/src/pages/tables/TableSchemaCards.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.css`、`frontend/src/utils/fieldTypeIcons.tsx`、`frontend/src/pages/fields/FieldManager/FieldList.tsx` | `frontend/src/pages/tables/schemaLayout.test.ts`、`frontend/src/pages/tables/TableSchemaCards.test.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.test.tsx`、`frontend/src/utils/fieldTypeIcons.test.tsx`、`frontend/tests/e2e/critical/table-link-graph.spec.ts` | `c24bd001` / `f36e8206` |
| P2 | 已落地 | `frontend/src/pages/tables/TableLinkGraphPage.tsx`（类型图例 / LOD / 分批提示）、`frontend/src/pages/help/content/tutorials.tsx`、`docs/USER_DOC_MAP.md` | `frontend/src/pages/tables/TableLinkGraphPage.test.tsx`、`frontend/src/pages/help/HelpDocsPage.test.tsx` | `c24bd001` |
| P3 | 已落地 | `frontend/src/pages/tables/schemaLayout.ts`、`frontend/src/pages/tables/TableSchemaCards.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.css` | `frontend/src/pages/tables/schemaLayout.test.ts`、`frontend/src/pages/tables/TableSchemaCards.test.tsx`、`frontend/src/pages/tables/TableLinkGraphPage.test.tsx`、`frontend/tests/e2e/critical/table-link-graph.spec.ts` | [未提交](../../CHANGELOG.md) |
| P4 | 已落地 | `frontend/src/pages/tables/schemaLayout.ts`（正交走线重写：行间隙走廊 + 区间分车道 + 出/进线朝对侧）、`frontend/src/pages/tables/TableLinkGraphPage.css`（字段区不滚动） | `frontend/src/pages/tables/schemaLayout.test.ts`（+3 例：线不进入卡片、同走廊纵向段分车道、卡片高度含提示行） | [未提交](../../CHANGELOG.md) |

## 交接（会话结束更新）

- **e2e 待补跑**：P3 的 e2e 用例已写进 `tests/e2e/critical/table-link-graph.spec.ts`，但本轮未真机执行——工作区同时有另一个会话占用 8000 端口与 `.e2e-data`（见已知坑），不与其争用；串行后按 `E2E_PORT=... npx playwright test tests/e2e/critical/table-link-graph.spec.ts --project=chromium-authed` 补跑。

- 当前阶段：P0–P3 全部落地（P0–P2 2026-12-06；P3 2026-11-30 第二轮验收反馈：自适应布局 / 正交折线 / 卡片收起）。
- P3 已完成：① **自适应布局**（列数随容器宽 1–6 列、行高按行内最高卡片、`适应宽度` 等比缩小且不自动放大）；② **正交折线**（出线短段 + 列间隙纵向主干 + 层间隙横向通道 + 表头进线；同一卡片的多条边按目标位置错开主干；自关联右侧上行折回表头上边）；③ **展开 / 收起**（表头真按钮 + `aria-expanded`，收起后卡片只剩表头、线端点退化为表头中线，工具栏「收起全部 / 展开全部」）。
- 已完成：① P0 后端契约（节点 `field_type_counts`、`GET /tables/link-graph/schema`、`link_cardinality` 纯函数、与主图共用的失效入口）；② P1 前端结构视图（`schemaLayout.ts` 确定性分层 + `TableSchemaCards.tsx` 卡片/字段行/关系线 + 页内双视图切换 + `fieldTypeIcons.tsx` 单一来源）；③ P2 类型图例、LOD 分级、帮助文档与 `USER_DOC_MAP`；④ 顺带修掉 `cov-changed` 的既有缺陷（子集运行被全局 `fail_under` 拦住，导致内环覆盖率门禁永远报「pytest run failed」）。
- **e2e 真机验证（2026-12-06，`f36e8206`）**：`table-link-graph.spec.ts` 11/11、`navigation.spec.ts` 14/14 全绿。真机跑出两处 jsdom 盲区，已修：① 结构视图整块被判 hidden —— `.cn-tgraph-canvas-wrap` 是 `position:relative` 但不是 flex 容器，子节点 `flex:1` 无处可依、高度塌成 0（概览画布靠 `height:100%` 侥幸显示）；② `openGraph()` helper 语义是「打开概览画布」，默认视图改为结构后必然超时，改为显式带 `?view=overview`。
- P4 已完成（2026-11-30 第三轮验收反馈）：① **拐弯处交叉**——走线改两阶段车道分配（见 D15），实测 CRM 风格 7 表 / 8 边夹具从 9 处交叉降到 4 处，其余场景（8–11 表 × 2/3/4 列 × 20 组随机图）交叉总量从 708 降到 ~580，且**线段穿透卡片内部 0 处**、坐标越界 0 处；② **数据表面板滚动条**——字段区改 `overflow: hidden`，提示行计入卡片高度（见 D16）。
- 下一步：① 需求方在真实工作区验收结构视图（尤其 50 表以上工作区的分批与 LOD 体验、P3 的自适应列数与收起体验、P4 的走线观感）；② 0187 P2 遗留的「卡片坐标持久化」仍未做（本 ADR D11 明确不做，需要时另立 S2）。
- 已知坑：
  - `make preflight` 当前 FAIL（`src/cndb/app.py` ruff `I001`，属工作区里 0208 的在途改动），开工前先修基线；纯文档轮走 `make check-docs`。
  - 结构视图的线必须与卡片在同一变换矩阵内计算（同 pan / zoom 状态），否则缩放后线与字段行错位（0187「复位 / 缩放锚点」同类坑）。
  - `renderer` 仍是 SVG；卡片 + 大量图元时优先保证「一次只渲染可视区内的卡片」，不要全量渲染后靠 CSS 隐藏。
  - e2e 断言画布内容时节点 / 字段名长度要可控（0187 已知坑：`nodeLabel` 超 18 字符会被截断）。
  - 页签顺序在 `MainLayout.test.tsx` 与 `frontend/tests/e2e/critical/navigation.spec.ts` 各钉一份，改 C1 必须两处同改（e2e 那份原先漏了「关联图」，本轮已补）。
  - **概览视图的既有用例必须显式带 `?view=overview`**：默认视图改成结构后，21 条 0187 老用例若仍走默认路由会全部落在结构视图上（画布被 `display:none` 且 echarts 不初始化），表现为「option 断言拿不到数据」而不是清晰的失败。
  - **结构视图的线必须与卡片共用同一个 zoom 变换**：卡片是 DOM、线是 SVG overlay，两者若各自缩放，任何倍率 ≠ 1 都会错位。`moveCard` 之后线几何由纯函数重算，不允许在组件里再算一遍。
  - 字段类型图标的颜色**不能写成 `var(--cn-*)`**：`FIELD_TYPE_CATEGORY_COLORS` 给的是实际色值，理由同 0187 缺陷轮 ③（未声明的变量读成空串 → 全部回落成主色）。
  - **Windows 上 Playwright webServer 退出后子进程可能残留**（`uv` / `cndb serve` / `node`），占着 `.e2e-data/data/cndb.db` 让下一轮 `rm -rf` 失败、seed 报 `UNIQUE constraint failed: accounts.email`（实为旧库没删掉，不是种子数据重复）。重跑前先按命令行匹配清理残留进程，并等待数秒让文件句柄释放。
  - `cov-changed` 子集运行必须带 `--cov-fail-under=0`：全局 `fail_under = 95` 是给全量跑的，子集只覆盖 70% 会让 pytest 先退出 1，脚本误报「pytest run failed」（本轮实测修复，`tests/test_inner_loop_tools.py` 已钉住命令行参数）。
  - **走线不得再做「卡片之间整段空白」的横向通道**：那会让跨多行的边把横向段画进中间几行的卡片本体（P4 修掉的根因之一）。走廊恒取「与源卡片相邻的那条行间隙」，键按物理 y 归一（上一行的下方间隙 == 下一行的上方间隙，用不同键会给同一条带算两套车道）。
  - **车道分配要迭代到不动点**：纵向车道依赖横向段的 x 区间、横向车道依赖纵向段的 y 区间，固定轮数（试过 3 轮）会残留「同车道却重叠」的纵向段，表现为两条线画在同一条 x 上。收敛判据是全量键值相等，最多 8 轮兜底（`serialize` + 相等比较）。
  - **分区车道必须让「跨度小的占内圈」**：按起点排序 + 首条空闲车道会让先出现的大跨度区间占掉内圈，内圈那条线的横向短段就得从卡片边缘一路穿过外圈所有纵向段——拐弯处交叉几乎都来自这里。
  - **正交走线的纵向主干必须落在「列间隙」**（`x = 列边界 + stub`）：这条前提只因为「所有卡片同宽 + 同一列网格」才成立。将来若引入变宽卡片 / 自由列，主干就会压到卡片上，必须改成按列边界预先算通道（别在组件里临时调坐标）。
  - **`schemaLinkPath` 不允许出现曲线段**：单测与 e2e 都钉着「逐段水平 / 垂直」「`d` 不含 `C/Q/S/T/A`」，误加贝塞尔会直接红——这是需求 0209 第二轮的硬口径，不要以「圆角更好看」为由放宽。
  - **收起态的线端点不要单独维护**：源端 y 只能通过 `findFieldRow` 找不到时退化到表头中线来实现，不要在卡片组件里另算一套；拖动（`moveCard`）与收起都走同一个 `buildLinkLines`，两套几何必然错位。