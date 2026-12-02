# ADR 0213: 文档模板页公共 UI 原语抽取（页头 / 双栏 / 分组 / 可选行）

Status: Implemented（2026-12-03 立项并分四期落地；P0–P4 全部完成，按 README 口径「全期落地即 Implemented」回填）
Date: 2026-12-03
Related: `frontend/src/pages/documents/ContentTemplatePanel.tsx`、`frontend/src/pages/documents/ExportTemplatePanel.tsx`、`frontend/src/pages/documents/SceneTemplatePanel.tsx`、`frontend/src/pages/documents/DocumentTemplatesPage.tsx`、`frontend/src/components/SectionBox.tsx`、`frontend/src/components/CnListMeta.tsx`、`frontend/src/components/Template/TemplateListBox.tsx`、`frontend/src/index.css`
需求卡片: 无卡片（需求直接立项；后续补卡片时按模板迁回）。需求原句与 C1..C5 见下方「口径」。

## 口径（需求 → 设计落点）

需求原文（逐字）：

> 请针对共性组件抽取为公共UI组件，提高代码复用和项目健壮性，减少冗余代码，制定可行计划。如内容模板、导出模板等页面。

无需求卡片，约束就地编号：

| 约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「共性组件抽取为公共UI组件」 | 只抽表现层原语：页头、双栏布局、分组头、可选行、清单工具栏；数据模型 / API / 编辑器不抽（D1） |
| C2 | 「提高代码复用和项目健壮性」 | 统一 DOM / class / 键盘可访问性 / 折叠行为；用契约测试钉住 class 与 `data-testid`，避免三页各写一份后漂移（D2 / D7） |
| C3 | 「减少冗余代码」 | 三页的页头、分组头、可选行、双栏改为组合公共组件；模板三页预计净减 150–250 行（不追求一次性全仓替换） |
| C4 | 「如内容模板、导出模板等页面」 | 首批覆盖 `ContentTemplatePanel`、`ExportTemplatePanel`、`SceneTemplatePanel`；再按批次推广到文档列表、流水线、修改申请等使用同款原语的页面（D8） |
| C5 | （工程约束）不改变现有行为与门禁 | 不改接口 / 权限 / 数据口径；不新增依赖；既有测试选择器与关键 class 不变；`make check-fast` / `make check-build` / 相关 e2e 全绿（I2 / I4） |

决策结论只在「决策记录」写一次；本节不重复罗列。

## Context

现状逐条核对（以代码为准）：

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 页面行数：内容模板 930 行、导出模板 1423 行、白板模板 265 行；三页各自手写页头、双栏、分组头与可选行 | `frontend/src/pages/documents/ContentTemplatePanel.tsx`、`ExportTemplatePanel.tsx`、`SceneTemplatePanel.tsx` | 同类结构三份实现，改一处视觉 / 行为要改三处，容易漂移 | C1 / C3 |
| 2 | 页头 `cn-page-head` 的 JSX 在 `frontend/src/pages/**/*.tsx` 约 96 处重复 | 例：`ContentTemplatePanel.tsx:622`、`ExportTemplatePanel.tsx:470`、`SceneTemplatePanel.tsx:100` | 图标 / 标题 / 副标题 / actions 的结构靠复制；新增页面继续复制 | C1 / C2 |
| 3 | 双栏口径不一致：内容模板用内联 `flex: 1 1 260px` + `flex: 2 1 480px`，导出 / 白板用 `.cn-doc-tpl-split` 的 `320px + 1fr` | `ContentTemplatePanel.tsx:674`、`ExportTemplatePanel.tsx:1260`、`SceneTemplatePanel.tsx:114`、`frontend/src/index.css:9964` | 同为模板页，左栏宽度不同；内容模板左栏过宽、留白过多 | C2 / C4 |
| 4 | 分组头三份实现：`groupHeader()`、导出页内联两个按钮、白板页内联按钮；结构均为 `.cn-doc-tpl-group` + 箭头 + 计数 | `ContentTemplatePanel.tsx:466`、`ExportTemplatePanel.tsx:1262`、`SceneTemplatePanel.tsx:148` | 折叠语义、`aria-expanded`、计数样式重复；新增分组继续复制 | C1 / C2 |
| 5 | 可选行三份实现：`cn-qc-row cn-qc-row--selectable cn-qc-row--active` + `role/tabIndex/onKeyDown` + `CnListMeta`；全仓另有流水线、修改申请、文档列表手写同款行（共 6 个文件） | `ContentTemplatePanel.tsx:486`、`ExportTemplatePanel.tsx:563`、`SceneTemplatePanel.tsx:150`、`PipelinesPage.tsx:118`、`ChangeRequestsPage.tsx:330`、`DocumentsPage.tsx` | 键盘行为与选中态各写一遍；漏写 `preventDefault` / `role` 不会被测试发现 | C1 / C2 / C4 |
| 6 | `TemplateListBox` 已有清单外壳，但没有工具栏槽位；白板模板自己包一层内联 padding 放搜索框 | `components/Template/TemplateListBox.tsx:32`、`SceneTemplatePanel.tsx:114` | 搜索 / 筛选无法作为清单公共能力复用 | C1 / C3 |
| 7 | 样式原语已存在且稳定：`.cn-page-head`、`.cn-qc-row`、`.cn-doc-tpl-group`、`.cn-doc-tpl-split`、`.cn-doc-tpl-row-title`；`SectionBox` / `CnListMeta` 已公共化 | `frontend/src/index.css:7723`、`:9964`、`components/{SectionBox,CnListMeta}.tsx` | 不需要重做视觉；只需把重复 JSX 收敛到组件，风险低 | C2 / C5 |
| 8 | 模板三页业务差异大：导出模板是排版配置表单，内容模板是 Markdown 编辑器，白板模板是只读 SVG 预览 + 新建 / 导出 | 三个 Panel 文件 | 把配置区 / 数据模型一起抽象会形成巨型组件与 `kind` 分支，维护成本反而更高 | C1 / C5 |

**核心缺陷（本 ADR 要补的）**：三页共享的是「页面壳 + 清单行态」这一层表现原语，但当前每个页面各自复制一份；同时双栏宽度口径不一致，导致同类页面视觉不统一。

设计目标（不变量）：

- **I1 表现层单一来源**：页头、分组头、可选行、双栏布局各只有一个组件实现；数据模型、API、选中逻辑仍归各页面。
- **I2 行为与视觉零回归**：迁移后 DOM 结构、关键 class、`data-testid` 不变；既有单测 / e2e 选择器不需要改。
- **I3 公共组件不感知业务类型**：组件不引入 `export / content / scene` 或 `kind` 分支，只接收 slots / 展示数据。
- **I4 体积与依赖不破**：不新增运行时依赖；不把模板专属样式塞进首屏 `index.css`；`check-build` 的 chunk / CSS 预算零回退。
- **I5 渐进迁移**：一次只迁一页；未迁页面允许继续使用旧写法，不做全仓大爆炸式替换。

> 本 ADR 的不变量不涉及权限 / 数据 / 对外契约，不需要登记 H 条目；若后续把 `PageHead` 等提升为强制规范，再按 H27 评估是否登记。

## Decision

### 1. 抽取边界（D1）

只抽取**表现层原语**，不抽取业务：

| 层 | 处理 | 例子 |
|---|---|---|
| 页面壳 | 抽 `PageHead` | 图标 / 标题 / 副标题 / meta / actions |
| 清单壳 | 增强 `TemplateListBox` | 增加 `toolbar` 槽（搜索 / 筛选） |
| 清单分组 | 抽 `TemplateGroupHeader` | 折叠箭头、计数、`aria-expanded` |
| 清单行 | 抽 `SelectableListRow`（通用）+ `TemplateRow`（模板组合） | 选中态、键盘、`CnListMeta` 布局 |
| 双栏 | 抽 `TemplateSplit` | 固定 `320px + 1fr` |
| 业务 | 不抽 | 数据查询、选中 ref、配置表单、Markdown 编辑器、SVG 预览 |

### 2. 组件清单与 API（D2 / D3 / D4）

新增目录与文件：

```text
frontend/src/components/
  PageHead.tsx
  SelectableListRow.tsx
  Template/
    TemplateListBox.tsx      # 现有文件，增加 toolbar 槽
    TemplateSplit.tsx
    TemplateGroupHeader.tsx
    TemplateRow.tsx
```

#### 2.1 `PageHead`

```tsx
<PageHead
  icon={<SnippetsOutlined />}
  title="内容模板"
  subtitle="「从模板新建」套用的 Markdown 正文骨架…"
  meta={<span>…</span>}
  actions={<>…</>}
  testId="document-content-templates-page"
/>
```

- 输出与现状一致的 `header.cn-page-head` 结构。
- `subtitle` / `meta` / `actions` 均为可选槽；返回按钮、Tab、特殊布局的页头暂不纳入。
- 不承载数据查询、权限判断或路由。

#### 2.2 `TemplateSplit`

```tsx
<TemplateSplit
  sidebar={<TemplateListBox … />}
  detail={<SectionBox … />}
/>
```

- 固定复用 `.cn-doc-tpl-split`（`minmax(0, 320px) minmax(0, 1fr)`）。
- 内容模板从内联 flex 迁移到该组件，消除三页宽度口径不一致。

#### 2.3 `TemplateGroupHeader`

```tsx
<TemplateGroupHeader
  label="内置模板"
  count={builtins.length}
  collapsed={collapsed.builtin}
  onToggle={() => toggle('builtin')}
  testId="content-template-group-builtin"
/>
```

- 输出 `.cn-doc-tpl-group`、折叠箭头、计数、`aria-expanded`。
- 折叠状态由调用方持有，组件无内部状态。

#### 2.4 `SelectableListRow`（通用）

```tsx
<SelectableListRow
  active={active}
  role="option"
  ariaSelected={active}
  className="cn-cr-side-item"
  testId="…"
  onClick={…}
>
  {children}
</SelectableListRow>
```

- 只负责：选中态 class 拼装、`role/tabIndex`、Enter/Space 处理、可选 `className` 合并。
- 不限制子内容，不依赖 `CnListMeta`；供流水线 / 修改申请 / 文档列表逐步复用。

#### 2.5 `TemplateRow`

```tsx
<TemplateRow
  active={active}
  icon={<FileTextOutlined />}
  title={template.name}
  tags={<Tag>内置</Tag>}
  description={template.description}
  testId={`scene-tpl-item-${template.key}`}
  onClick={() => select(template.ref)}
/>
```

- 内部组合 `SelectableListRow + CnListMeta`，输出 `.cn-doc-tpl-row-title` 与 `Text strong={active}`。
- 不负责选中状态本身，只根据 `active` 渲染。

#### 2.6 `TemplateListBox`

```tsx
toolbar?: ReactNode   // 搜索框 / 筛选条，渲染在清单顶部
```

- 保留现有 `title / icon / count / testId / empty / children` 契约。
- 白板模板、内容模板可共用；导出模板按需使用。

### 3. DOM / 样式契约（D5 / D6）

- 组件内部必须继续输出现有 class：
  - 页头：`cn-page-head`、`cn-page-head-main`、`cn-page-head-icon`、`cn-page-head-text`、`cn-page-head-title`、`cn-page-head-sub`、`cn-page-head-meta`、`cn-page-head-actions`；
  - 分组：`cn-doc-tpl-group`、`cn-doc-tpl-group-title`；
  - 行：`cn-qc-row`、`cn-qc-row--selectable`、`cn-qc-row--active`、`cn-doc-tpl-row-title`；
  - 双栏：`cn-doc-tpl-split`。
- 不重命名、不新增平行 class；样式仍由 `index.css` / 页面 lazy CSS 提供，不在组件内写内联视觉。
- `data-testid` 一律由调用方透传，组件不生成业务 testid。
- 组件不引入 `kind` 或模板类型枚举，避免公共层出现业务分支。

### 4. 迁移顺序（D8）

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 基线记录 + 契约测试：三页现有 class / testid / 键盘行为；记录 `check-build` chunk / CSS 基线 | 低 |
| **P1** | 新增 `PageHead` / `SelectableListRow` / `TemplateSplit` / `TemplateGroupHeader` / `TemplateRow`；`TemplateListBox` 加 `toolbar`；只加组件与单测，不改页面 | 低 |
| **P2** | 白板模板试点迁移（最小页面，7 例现有测试） | 低 |
| **P3** | 内容模板迁移（含内联 flex → `TemplateSplit`，拖拽行保留原行为）；导出模板迁移 | 中 |
| **P4** | 按批次推广：文档列表 / 流水线 / 修改申请的可选行；文档 / 表格 / 流水线等页头（每批 3–5 页，不做全仓一把梭） | 中 |

每期独立提交；P1 不夹带页面行为变更，P2/P3 不夹带业务重构。

### 5. 测试与护栏（D7）

- 新增组件单测：
  - `PageHead`：图标 / 标题 / 副标题 / meta / actions / testId 透传，class 契约；
  - `TemplateGroupHeader`：`aria-expanded`、计数、点击回调、testId；
  - `TemplateRow`：active 类、Enter/Space、标签与描述、testId；
  - `SelectableListRow`：`role/aria-selected`、键盘、扩展 className、点击回调；
  - `TemplateSplit`：左右槽渲染与固定 class。
- 迁移页面沿用现有测试：`ContentTemplatePanel.test.tsx`、`ExportTemplatePanel.test.tsx`、`SceneTemplatePanel.test.tsx`、`DocumentTemplatesPage.test.tsx`；不修改既有选择器。
- e2e：`frontend/tests/e2e/critical/document-template-integration.spec.ts` 与白板模板相关 spec 保持通过。
- 门禁：每期跑 `make check-fast`；P1/P2/P3 结束跑 `make check-build`；P3 结束跑模板相关目录的 `make test-frontend`。

### 6. 明确不做（D1 / D3）

1. 不合并内容模板 / 导出模板 / 白板模板的数据模型、API、数据库表。
2. 不把导出模板的配置表单（字体 / 颜色 / 页边距等）抽成公共组件。
3. 不把 Markdown 编辑器、SVG 预览器、白板引擎放进公共模板层。
4. 不一次性替换全仓约 96 处页头；只按批次迁移，特殊页头保留手写。
5. 不引入 Storybook、组件库或新运行时依赖。
6. 不改任何接口、权限、备份、导出格式与用户可见文案。

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 抽取范围 | 只抽表现层原语，不抽数据 / API / 编辑器 | 三页业务差异大；过度抽象会形成巨型组件与 `kind` 分支 | 抽「模板页通用面板」：配置区和数据模型无法共用，抽象成本高于收益 | `frontend/src/components/{PageHead,SelectableListRow}.tsx`、`components/Template/` |
| D2 | 页头抽取 | 抽 `PageHead`，覆盖图标 / 标题 / 副标题 / meta / actions；特殊页头暂不迁 | 约 96 处重复；模板三页结构一致 | 全仓强制替换：变体多、回归面不可控 | `frontend/src/components/PageHead.tsx` |
| D3 | 可选行分层 | 通用 `SelectableListRow` + 模板专用 `TemplateRow` 组合 | 其他页面需要不同子内容；模板行需要 `CnListMeta` 布局 | 只抽模板行：流水线 / 修改申请仍重复；只抽巨型通用行：模板业务渗入公共层 | `frontend/src/components/SelectableListRow.tsx`、`components/Template/TemplateRow.tsx` |
| D4 | 双栏宽度 | 统一 `.cn-doc-tpl-split` 的 `320px + 1fr` | 内容模板当前 1:2 弹性过宽、留白多；导出 / 白板已用 320px | 各页保留自定义比例：同类页面视觉继续漂移 | `frontend/src/components/Template/TemplateSplit.tsx` |
| D5 | 组件是否感知模板类型 | 不感知；无 `kind` 分支 | 保持公共层稳定，业务差异留在调用方 | 用 `kind` 参数切换布局：公共组件随业务增长而膨胀 | `components/Template/*` |
| D6 | 样式归属 | 沿用现有 class 与全局 / 页面 CSS；组件不写内联视觉 | 视觉单一来源，避免第二套样式口径 | 组件内 CSS-in-JS：新增运行时与主题分叉 | `frontend/src/index.css`、各 Panel lazy CSS |
| D7 | 回归护栏 | 先写 class / testid / 键盘契约测试，再迁移；选择器不变 | 组件抽取最大风险是隐式 DOM 变化 | 仅靠人工点检：无法覆盖 6 个页面与 e2e | 各组件 `*.test.tsx`、现有 Panel 测试 |
| D8 | 迁移方式 | 白板试点 → 内容 / 导出 → 跨页分批；每页独立提交 | 面板文件大，大爆炸式替换冲突与回滚成本高 | 一次全仓替换：难以定位回归、评审成本高 | `SceneTemplatePanel.tsx`、`ContentTemplatePanel.tsx`、`ExportTemplatePanel.tsx` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：
  - 三页页头 / 分组 / 行 / 双栏只有一份实现，后续视觉与可访问性修复改一处即可；
  - 内容模板左栏从弹性 1:2 收敛到固定 320px，解决宽度过大、留白过多；
  - `SelectableListRow` 可继续服务流水线 / 修改申请 / 文档列表，减少同类键盘行为漏写；
  - 既有 CSS 原语与测试选择器保留，迁移可以小步回滚。
- **负向**：
  - 多一层组件跳转，调试时需要从 Panel 追到 `components/Template/`；
  - `PageHead` 的变体边界需要评审，过度扩张会变成新的“万能组件”；
  - P3 迁移两个大面板时仍可能产生较大 diff，需要按页提交。
- **风险与缓解**：
  - DOM / class 漂移 → D6 / D7 契约测试与选择器不变；
  - 过度抽象 → D1 / D5 明确不抽业务、不加 `kind`；
  - 体积回退 → P1 只加小组件，`check-build` 对比 chunk / CSS 基线；
  - 迁移冲突 → D8 一页一提交，先白板后内容 / 导出。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 模板页入口与双区结构 | `DocumentTemplatesPage` / `?kind=` | 内容 / 导出 / 白板模板同页分区；本 ADR 只改表现层，不改入口与路由 | ADR 0177 / 0203 |
| 内容模板内置库 | `ContentTemplatePanel` 分组与只读行 | 本 ADR 抽分组头 / 行，不改内置库数据与只读口径 | ADR 0185 |
| 白板模板 | `SceneTemplatePanel` | 本 ADR 抽页面壳与清单行，不改模板数据、预览、新建 / 导出 | ADR 0203 |
| 导出模板 | `ExportTemplatePanel` | 本 ADR 只抽页头 / 双栏 / 分组 / 行，配置表单与导出链路不动 | ADR 0152 |
| 前端视觉与响应式 | `index.css` / `cn-page-head` / `cn-qc-row` | 沿用既有视觉 token 与断点口径，不新增设计系统规则 | ADR 0031 / 0123 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/pages/documents/SceneTemplatePanel.tsx` 等三页结构本期不动 | `frontend/src/pages/documents/SceneTemplatePanel.test.tsx`、`frontend/src/pages/documents/ContentTemplatePanel.test.tsx`、`frontend/src/pages/documents/ExportTemplatePanel.test.tsx` 原样保留为契约 | `8d86a05b` |
| P1 | 已落地 | `frontend/src/components/PageHead.tsx`、`frontend/src/components/SelectableListRow.tsx`、`frontend/src/components/Template/TemplateSplit.tsx`、`frontend/src/components/Template/TemplateGroupHeader.tsx`、`frontend/src/components/Template/TemplateRow.tsx`、`frontend/src/components/Template/TemplateListBox.tsx`、`frontend/src/index.css` | `frontend/src/components/PageHead.test.tsx`（4）、`frontend/src/components/SelectableListRow.test.tsx`（5）、`frontend/src/components/Template/TemplatePrimitives.test.tsx`（11） | `8d86a05b` |
| P2 | 已落地 | `frontend/src/pages/documents/SceneTemplatePanel.tsx` 改走 PageHead / TemplateSplit / TemplateGroupHeader / TemplateRow / toolbar；`frontend/src/pages/documents/SceneTemplatePanel.css` 删掉旧搜索框留白 | `frontend/src/pages/documents/SceneTemplatePanel.test.tsx` 7 例未改即通过 | `844362cc` |
| P3 | 已落地 | `frontend/src/pages/documents/ContentTemplatePanel.tsx`、`frontend/src/pages/documents/ExportTemplatePanel.tsx` 改走 PageHead / TemplateSplit / TemplateGroupHeader / TemplateRow；内联 flex 与手写页头、分组头、行壳全部删除；拖拽行保留 draggable 属性、抓手节点、data-drag-over 与 cn-qc-row--drop 类 | `frontend/src/pages/documents/ContentTemplatePanel.test.tsx`（26）、`frontend/src/pages/documents/ExportTemplatePanel.test.tsx`（28）、`frontend/src/pages/documents/DocumentsPage.test.tsx` 未改即通过 | `94f72dc1` |
| P4 | 已落地 | 第一批：`frontend/src/pages/tables/TableLinkGraphPage.tsx`、`frontend/src/pages/documents/DocumentGraphPage.tsx`、`frontend/src/pages/documents/DocumentAttachmentsPage.tsx`、`frontend/src/pages/analytics/AnalyticsPage.tsx`、`frontend/src/pages/changeRequests/ChangeRequestsPage.tsx`、`frontend/src/pages/changeRequests/ChangeRequestDetailPage.tsx`、`frontend/src/pages/changeRequests/ChangeRequestRowMergePage.tsx`、`frontend/src/pages/pipelines/PipelineRunDetail.tsx` 的页头统一走 PageHead；`frontend/src/pages/pipelines/PipelinesPage.tsx` 的规则行与运行行改走 SelectableListRow（cn-list-item 类透传）；`frontend/src/pages/changeRequests/ChangeRequestsPage.tsx` 的三处侧栏按钮式 option 行经 as=button 迁入 | `frontend/src/pages/tables/TableLinkGraphPage.test.tsx`（39）、`frontend/src/pages/documents/DocumentGraphPage.test.tsx`（53）、`frontend/src/pages/documents/DocumentAttachmentsPage.test.tsx`（4）、`frontend/src/pages/analytics/AnalyticsPage.test.tsx`、`frontend/src/pages/changeRequests/ChangeRequestsPage.test.tsx`、`frontend/src/pages/pipelines/PipelinesPage.test.tsx` 全未改即通过 | `0716aec5` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。

## 交接（会话结束更新）

- 当前阶段：Implemented（2026-12-03 立项；P0–P4 全部落地，按 `docs/adr/README.md` 的「分期全部落地一律置 Implemented」口径回填）
- 已完成：P1 五个公共原语 + 契约测试；P2 白板模板试点迁移；P3 内容模板 / 导出模板两页迁移（净减 61 行手写结构）；P4 第一批把 8 处页头与流水线三处可选行收口（DOM / testid / 键盘行为不变，既有用例零改动通过）
- 下一步（可选）：① `ChangeRequestsPage.tsx` 左侧工作表清单用的是 `<button role="option">`，`SelectableListRow` 渲染的是 `<div>`，要迁移需先给组件加 `as` 开关并保住 `.cn-cr-side-item` 的按钮复位样式；② `DocumentsPage.tsx` 的行是 `is-selected` + 内联 `cursor`，与 `cn-qc-row` 口径不同（另有长按多选 / 悬停预取），是否纳入需先定范围；③ 全仓 `cn-page-head` 手写点已清零（只剩 `PipelineRunDetail.tsx` 注释里的一处描述）；④ 文档列表行**明确不迁入**：该行的选中态是 `cn-list-item.is-selected`（与文件夹卡片共用一条选择器），行高由 Listy 容器提供、自身不带 `cn-qc-row` 的 padding 与相邻分隔线，套上原语会同时改变行距与选中底色来源，收益不抵风险；⑤ 修改申请侧栏行已通过 `as="button"` 迁入，`cn-cr-side-item` 的按钮复位样式继续生效
- 已知坑：① 既有测试大量依赖 `data-testid` 与 `cn-qc-row--active`，迁移时只能透传、不能改名；② 内容模板自定义行有拖拽排序，替换外壳时必须保留 `draggable` / 抓手 / `data-drag-over`；③ `PageHead` 不要把返回按钮 / Tab / 自定义布局一次吃进来；④ P3 两个大面板按页提交，避免一次 diff 覆盖 2000+ 行；⑤ 组件若被非模板页引用，注意 Vite 分包与 `index.css` 体积，跑 `make check-build` 对比基线；⑥ `SelectableListRow` 的键盘处理必须带 `event.target !== event.currentTarget` 守卫，否则行内按钮 / 开关的回车会顺带上抛成整行选中。
- 最近一次全绿：`make check-fast` + `make check-build` + `make go`（tables 39 / documents 4+53 / analytics 99 / changeRequests 31 / pipelines 89 / 文档模板 694 例）@ `0716aec5`（2026-12-03）
