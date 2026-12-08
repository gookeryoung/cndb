# 需求卡片：新建文档统一为单一入口 + 弹窗内「类别 / 模板」一体化选择

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0250（S1：跨 `DocumentsPage` / `DocumentTree` / 新增共享弹窗组件；无数据 / 接口 / 权限 / 迁移变化）
- 来源 / 提出人：用户（2026-12-08）
- 日期：2026-12-08
- 关联 ADR：无（S1，方案并入本卡片）
- 上游：需求 0234（「新建」下拉收敛为 3 项 + 「从模板新建」子菜单）、需求 0241（体裁进弹窗、模板子菜单保持独立、树弹窗同步）、ADR 0177（文档模板整合）、ADR 0185（内置内容模板库）、ADR 0203 P3 / ADR 0215 P1（白板 / 流程图只读内置模板库）
- **本卡反转两条既有决策**（显式留档，不悄悄改）：0234 C5「从模板新建 ▸ 子菜单」、0241 C7「从模板新建三个子项保持不变」

## 需求原句（逐字）

> 文档，新建，模板作为类型进行选择，不要提供多个入口了，按新建直接弹出对话框。新建文档的类别UI布局，参考同类应用进行优化。

## 同类应用依据（UI 布局来源）

| 应用 | 新建文档的形态 | 采信点 |
|---|---|---|
| 飞书文档 | 点「新建」直接弹层：左侧**类型清单**（文档 / 表格 / 多维表格…），右侧该类型的**模板网格**，首格是空白，顶部搜索 | 类型 → 模板两级同屏，入口只有一个「新建」 |
| 语雀 | 新建弹出层：顶部类型切换 + 下方模板分组列表 + 搜索 + 「空白」 | 模板不以独立入口存在，是类型面板里的可选项 |
| 钉钉文档 / 腾讯文档 | 弹窗左侧类别、右侧模板卡片 + 底部「创建」 | 标题与主按钮落在弹窗底部，不与类别抢视线 |
| Notion | New page 里类型是紧凑列表，模板在 gallery；「空白」永远第一项 | 默认动作（空白）必须零点击可达 |
| ClickUp Templates Center | 左侧按对象类型筛，右侧卡片网格 | 类别是**筛选器**，不是导航；模板同屏可见 |
| Confluence | Create 对话框先选类型，模板就地 | 同屏两步：选类型 →（可选）选模板 |

落成四条设计基线：

1. **入口只有一个**：`新建` 是普通按钮，点击即开弹窗；不再有下拉菜单，也就不再有「新建 / 从模板新建」这类动作变体。
2. **类别是弹窗内的左侧竖栏**：4 个体裁（Markdown / 白板 / 流程图 / 思维导图），图标 + 名称 + 一句差异说明；移动端降级为横向 `Segmented`。
3. **模板进类别面板**：右侧网格 = 「空白 X」＋该体裁判下的模板卡片；模板不再有独立入口，也不跨体裁混排（选白板模板时看到的一定是白板）。
4. **标题与主按钮在弹窗底部**：左侧选类别 / 模板，底部填标题，右下「创建」；选模板时标题预填模板名（用户改过则不覆盖）。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「按新建直接弹出对话框」 | 文档列表页「新建」改为**普通按钮**（`data-testid="doc-create-menu"` 保留但不再是 Dropdown）：点击直接打开弹窗，默认类别 Markdown。删除「新建 ›」下拉与其 `doc-create-menu-doc` 项；`新建文件夹` 仍是独立按钮（文件夹不是文档体裁，沿用 0241 Q） | `pages/documents/DocumentsPage.tsx`（桌面 `cn-doc-head-actions` 区、移动端 `mobileToolbarMenu`） | 前端单测：`doc-create-menu` 一次点击即出现 `doc-create-modal`；页面上不存在「从模板新建」文本与 `from-template-*` testid |
| C2 | 「模板作为类型进行选择」 | 模板不再有任何独立入口：删除「从模板新建」子菜单、删除 `templates?kind=scene` / `?kind=bpmn` 的新建跳转、删除 `templatePickerOpen` 独立弹窗。模板改为**类别面板内的卡片**（每个体裁只显示自己那类模板） | `DocumentsPage.tsx`（原 1552-1585 菜单、原 2066-2190 模板弹窗） | 前端单测：Markdown 面板无模板时首格为「空白文档」；有模板时出现模板卡片；`content-template-picker` 弹窗不再存在 |
| C3 | 「类别UI布局，参考同类应用」 | 新建弹窗抽成共享组件 `components/Document/DocumentCreateDialog.tsx`（放 `pages/documents/` 下与其它文档弹窗同层），布局：**左侧类别栏 + 右侧模板网格 + 底部标题栏**。左侧栏每项 = 图标 + 名称 + 一句差异说明，选中态左侧色条 + 浅底；右侧网格 2–3 列卡片（图标 / 名称 / 描述），首格恒为「空白 <体裁名>」；顶部搜索框只过滤当前类别的模板；模板加载态 `Spin`、错误 `Alert` + 重试、空态 `Empty` | 新增组件 + `index.css`（替换 `.cn-doc-create-type*` 为 `.cn-doc-create-*`） | 前端单测：类别栏 4 项、切换后右侧网格与标题占位符随之变化；快照级断言 `data-testid` 齐全 |
| C4 | 「不要提供多个入口了」 | 文档结构树（左栏）改为打开**同一个**弹窗：`doc-tree-new-doc` 与右键「新建子文档」走共享组件（父级 = 当前节点 / 根）；树的「新建子文件夹」仍走原极简弹窗（只填名称）。删除树内 `DocCreateTypePicker` 的独立排布 | `pages/documents/DocumentTree.tsx` | 前端单测：树内新建文档 → 选白板 → 提交 `content_type=scene` 且 `parent_id` 为目标节点；新建文件夹仍只有名称输入 |
| C5 | 「模板作为类型进行选择」 | 模板 → 创建载荷的映射继续走既有契约（**后端零改动**）：内容模板（自定义 / 内置）→ `content_type=markdown` + `export_template_ref`；白板内置模板 → `content_type=scene` + `scene_json`；流程图内置模板 → `content_type=bpmn` + `bpmn_xml`。`contentTypeForCreate()` 与 `DOC_CREATE_TYPES` 仍是类别 → 载荷的单一来源 | `docCreateTypes.ts`、`DocumentsPage.tsx`、`DocumentTree.tsx` | 前端单测：三种模板各建一次，断言 `content_type` / 正文 / `export_template_ref`；后端既有用例零 diff |
| C6 | 「默认是白板」 | 类别栏顺序沿用 `DOC_CREATE_TYPES`，**默认类别改为 `scene`（白板）**（反转 0241 C2 的 markdown 默认；复位语义不变：每次打开都回白板）；思维导图类别默认预填 mindmap 骨架（0241 C11 不变），其下不放模板（无对应模板库），首格「空白思维导图」即可 | `docCreateTypes.ts`、共享弹窗 | 前端单测：打开即选中白板；切到思维导图后正文骨架含 `mindmap` 围栏 |
| C7 | 「模板作为类型进行选择」 | 弹窗内**不出现**第二层弹窗：选中模板不再跳「模板选择弹层」，也不跳模板页；模板页（`/documents/templates`，0234 已收敛为单页四分区）只承担**管理**职责，不变 | `DocumentsPage.tsx`、`App.tsx`（零改动） | `git diff` 不含 `App.tsx` / `DocumentTemplatesPage.tsx` / `?kind=` 契约 |
| C8 | 「不要提供多个入口了」 | 其它创建路径跟随同一弹窗、不引入平行入口：空态「创建第一篇文档」、命令面板 `?create=1`、知识图谱 `?title=` 预填保持行为不变（都打开同一弹窗，预填标题仍生效） | `DocumentsPage.tsx` | 前端单测：`?create=1&title=X` 打开弹窗且标题预填 X |
| C9 | （测试约束） | 既有断言**改口径而非放宽**：`DocumentsPageContentTemplate.test.tsx` 从「子菜单 → 模板弹层」改写为「打开弹窗 → 选模板卡片」；`DocCreateTypePicker.test.tsx` 随组件合并改造（用例数不减）；`DocumentTree.test.tsx` 的类别断言改用新 testid | 上述 3 个测试文件 | 三个文件全绿，用例总数不减 |
| C10 | （e2e 跟随） | `document-create-type.spec.ts` / `document-template-integration.spec.ts` / `document-bpmn-diagram.spec.ts` / `document-scene-whiteboard.spec.ts` 里经下拉 / 子菜单的路径改为「点 `新建` → 弹窗内选类别或模板卡片」；直接调 API 的用例零改动 | `frontend/tests/e2e/critical/` | `make e2e-affected`（全量归 CI） |
| C11 | （帮助文案） | 帮助教程「文档」一节把「新建 → 从模板新建」改为「新建 → 在弹窗里选类别（含模板卡片）」；`ContentTemplatePanel` 的入口说明同步为「新建弹窗内选模板」 | `pages/help/content/tutorials/documents.tsx`、`ContentTemplatePanel.tsx` 注释 / 副标题 | `rg -n "新建 → 从模板新建" frontend/src` 为 0；`make doc-lint` 通过 |
| C12 | （边界，不做） | 不做：新模板能力（自定义流程图 / 白板模板表）、模板缩略图渲染引擎、模板市场、跨工作区模板、类别新增（不改 `WRITABLE_CONTENT_TYPES`）、把文件夹并进类别栏、删模板页 | — | 需求方确认；后端与迁移零 diff |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 「新建」是 Dropdown，内含 `新建` 一项 + 「从模板新建 ▸」三子项 | `DocumentsPage.tsx:1545-1596` | 正是「多个入口」的来源，整块删除 | C1 / C2 |
| 2 | 移动端「更多」菜单已有单个 `新建` 项 | `DocumentsPage.tsx:1059-1060` | 保留，直接开弹窗 | C1 |
| 3 | 桌面 / 移动端「新建」按钮 testid 为 `doc-create-menu`，但行为是下拉 | `DocumentsPage.tsx:1477`、`:1593` | testid 保留、语义改为按钮（e2e 少一次点击） | C1 / C10 |
| 4 | 独立的「从模板新建文档」弹窗：自定义 + 内置两级分组 + 搜索 | `DocumentsPage.tsx:2066-2190` | 内容并入新弹窗的 Markdown 面板 | C2 |
| 5 | 白板 / 流程图「从模板新建」是跳模板页再点「用它新建」 | `DocumentsPage.tsx:1573-1585` → `SceneTemplatePanel.tsx:76-90`、`BpmnTemplatePanel.tsx:77-90` | 改为弹窗内卡片直接建；模板页保留管理 / 预览 | C2 / C5 |
| 6 | 新建弹窗只有类别卡片 + 标题 + 正文，无模板区 | `DocumentsPage.tsx:2206-2290` | 整体替换为共享组件 | C3 |
| 7 | 树内新建弹窗独立实现：类别卡片 + 输入框，`createMut` 带 `contentType` | `DocumentTree.tsx:906-975`、`:272-320` | 文档走共享组件，文件夹保留 | C4 |
| 8 | 类别选择器是竖排 3–4 张说明卡（含白板 / 流程图差异文案） | `DocCreateTypePicker.tsx`、`index.css:11029-11062` | 改为左侧类别栏（差异说明降为一行），样式类重写 | C3 / C6 |
| 9 | 体裁 → 载荷的单一来源 | `docCreateTypes.ts`（`DOC_CREATE_TYPES` / `hasMarkdownBody` / `contentTypeForCreate`） | 保留并扩「该类别模板来源」描述 | C5 / C6 |
| 10 | 三类模板库的读取接口齐备（内容模板 list / listBuiltin、白板 listBuiltin、流程图 listBuiltin） | `api/contentTemplates.ts`、`api/sceneTemplates.ts`、`api/bpmnTemplates.ts` | 后端零改动，只在弹窗打开时按类别拉取 | C5 / C12 |
| 11 | 空态「创建第一篇文档」与 `?create=1` 均调 `openCreate('doc')` | `DocumentsPage.tsx:750`、`:1904` | 行为不变（同一弹窗） | C8 |
| 12 | e2e 4 个 spec 依赖下拉 / 子菜单路径 | `document-create-type.spec.ts:36-46`、`document-template-integration.spec.ts:73-78`、`document-bpmn-diagram.spec.ts:396-403` | 按 C10 改路径 | C10 |

## 未决问题

- [x] **Q1「模板作为类型进行选择」怎么落：类别栏加第 5 项「模板」，还是模板做成各体裁面板内的卡片？**
  **2026-12-08 需求方确认「按建议布局」→ 选后者（模板 = 类别面板内的卡片）**：前者要用户先想「这是模板还是空白」再想「模板是什么体裁」，且模板卡片一旦跨体裁混排，
  「选了一个白板模板却以为在建文档」的误解成本高于收益；语雀 / 钉钉 / 腾讯文档都是「先体裁、后模板」同屏。
  两种读法都不再有独立的模板入口，用户原句「不要提供多个入口」在两种方案下都满足。已确认。
- [x] **Q2「新建文件夹」是否也合并进弹窗类别栏？**
  **不合并**（沿用 0241 结论）：文件夹无正文 / 无版本，混进体裁选择会污染「类别」概念；它仍是独立按钮 + 树内独立入口，且不在本卡删除范围内。
- [x] **Q3 模板页（`/documents/templates`）要不要删？**
  **不删**：模板页承担「改我自己的模板」管理职责（0234 已收敛为单页四分区）；本卡只拿走「用模板新建」这条使用路径，不合并模型、不动路由。
- [x] **Q4 新建弹窗要不要保留「初始 Markdown 内容」文本框？**
  **保留**（Markdown / 思维导图类别），未选模板时它就是空白正文输入；选了模板后置为只读预览式的折叠区（默认收起，标题可改）。
  理由：0241 C5 的价值是「建之前能看见骨架」，直接在弹窗里改正文则与编辑器职责重叠。
  **2026-12-09 被需求 0252 C1 反转**：需求方要求移除该输入框；预览职责改由「选中模板就地预览」承担（0252 C4）。
- [x] **Q5 是否升 S2 补 ADR？**
  **不升**：无数据 / 迁移 / 权限 / 对外契约变化，后端与 `?kind=` 契约零 diff；反转的两条（0234 C5 / 0241 C7）都是「入口形态」的 UI 选择，不是带风险教训的不变量，按 0234 Q1 先例由本卡留档。
- [x] **Q6 树弹窗与列表弹窗是否真的能共用一个组件？**
  能：两者差异只有 `parent_id`、打开来源与创建成功后的跳转（列表页进入编辑器，树内进入编辑器 + 展开祖先）。共享组件用 props
  `{ open, parentId, parentTitle, onClose, onCreated(doc) }` 承接，创建请求与提示留在各自页面。

## 方案（S1 并入，无 ADR）

### 弹窗结构（桌面）

```
┌─ 新建文档 ───────────────────────────────────────────────┐
│ ┌──────────────┬──────────────────────────────────────┐ │
│ │ ● Markdown   │  [搜索模板…]                          │ │
│ │   白板        │  ┌─────────┬─────────┬─────────┐     │ │
│ │   流程图      │  │ 空白文档 │ 模板 A  │ 模板 B  │     │ │
│ │   思维导图    │  ├─────────┼─────────┼─────────┤     │ │
│ │              │  │ 模板 C  │ 模板 D  │ 模板 E  │     │ │
│ │ （图标+名称+  │  └─────────┴─────────┴─────────┘     │ │
│ │  一句差异）   │                                      │ │
│ └──────────────┴──────────────────────────────────────┘ │
│ 标题 [__________________________]       [取消] [创建]    │
└──────────────────────────────────────────────────────────┘
```

- 左栏宽度固定（≈176px），4 项竖排；右栏网格 `minmax(180px, 1fr)` 自适应 2–3 列，纵向滚动区最大高度 ≈ 46vh（列表页弹窗高度不超过视口 80%）。
- 移动端（`useIsMobile`）左栏折叠为顶部 `Segmented`（4 个图标 + 短名），网格单列，底部标题栏保持固定。
- 「空白 X」卡片恒为网格首格并自带强调描边（默认动作零点击可达），选中模板卡片时它取消选中。
- 底部标题框：选模板时预填模板名；用 `titleDirty` 标记用户手改，改过就不再被后续模板选择覆盖。

### 载荷映射（单一来源，后端零改动）

| 类别 / 卡片 | `content_type` | 正文来源 | 额外字段 |
|---|---|---|---|
| 空白 Markdown | `markdown` | 用户在弹窗输入的初始正文（可为空） | — |
| 空白白板 | `scene` | `createEmptyScene()` | — |
| 空白流程图 | `bpmn` | `createEmptyBpmn(title)` | — |
| 空白思维导图 | `markdown` | `createMindmapDoc(title)` | — |
| 内容模板（自定义 / 内置） | `markdown` | `content_markdown` | `export_template_ref` |
| 白板内置模板 | `scene` | `scene_json` | — |
| 流程图内置模板 | `bpmn` | `bpmn_xml` | — |

### 数据拉取

按选中类别懒加载，`enabled: open && type === '<kind>'`：Markdown → `contentTemplateApi.list` + `listBuiltin`；白板 → `sceneTemplateApi.listBuiltin`；流程图 → `bpmnTemplateApi.listBuiltin`；思维导图 → 无请求。切换类别不重复请求（React Query 缓存）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）—— C1..C12 已覆盖
- [x] 未决问题全部有结论 —— Q1 已由需求方确认「按建议布局」，Q2–Q6 闭环
- [x] **需求方确认卡片**（S1：确认后进入实现，H5）—— 2026-12-08「按建议布局，默认是白板，提供各类别对应模板，模板可供搜索方便定位」

## 落地状态（2026-12-08 单期落地）

| 约束 | 状态 | 落点 |
|---|---|---|
| C1 | 已落地 | `DocumentsPage.tsx`：桌面「新建」由 Dropdown 改为普通 Button（`doc-create-menu` 保留），点一次直开弹窗；移动端「更多」菜单同一动作 |
| C2 | 已落地 | 删除「从模板新建 ▸」子菜单、`from-template-*` 三项、`templatePickerOpen` 模板弹层；模板改为弹窗内 Markdown / 白板 / 流程图三类面板的卡片 |
| C3 | 已落地 | 新增 `pages/documents/DocumentCreateDialog.tsx`：左类别栏（图标 + 名称 + 一句差异）+ 右模板网格（首格「空白 X」）+ 底部标题栏；移动端左栏折为 `Segmented`；`index.css` 新增 `.cn-dcn-*` 并删除旧 `.cn-doc-create-type*` |
| C4 | 已落地 | `DocumentTree.tsx` 用同一组件（`parentId` / `parentTitle` 承接），新建子文件夹保留独立小弹窗 |
| C5 | 已落地 | 载荷映射仍在 `docCreateTypes.ts`；三类模板各自带 `content_type` / 正文 / `export_template_ref`，后端零 diff |
| C6 | 已落地 | `DEFAULT_DOC_CREATE_TYPE = 'scene'`；`hasTemplateSource()` 决定是否渲染搜索与模板区（思维导图无模板库） |
| C7 | 已落地 | `App.tsx` / `DocumentTemplatesPage.tsx` / `?kind=` 契约零改动；模板页只做管理 |
| C8 | 已落地 | 空态「创建第一篇文档」、`?create=1`、`?title=` 预填全部走同一弹窗（单测覆盖 `?create=1&title=`） |
| C9 | 已落地 | 删除 `DocCreateTypePicker` 及其测试，新建 `DocumentCreateDialog.test.tsx`（19 例）承接并扩展；`DocumentsPageContentTemplate.test.tsx` 改写为弹窗内选卡片（6 例）；`DocumentTree.test.tsx` 三条新建用例改口径 |
| C10 | 已落地 | `document-create-type.spec.ts` 重写（一次点击开弹窗 / 默认白板 / 模板卡片 / 复位）；`document-template-integration.spec.ts` 与 `document-bpmn-diagram.spec.ts` 改走弹窗内模板卡片 |
| C11 | 已落地 | 帮助教程「内容模板与新建时套用」与白板 / 流程图两节改写入口描述；`ContentTemplatePanel` 副标题与注释、`api/contentTemplates.ts` 头注释同步；`rg "从模板新建" frontend/src` 仅剩需求注释里的历史说明 |
| C12 | 遵守 | 未新增模板表 / 缩略图引擎 / 类别；文件夹未并入类别栏；模板页保留 |

**测试**：前端全量 `4311` 例绿（0250 之前 4254），`tsc -b` 与 `eslint` 通过，`pnpm build` 的 Chrome 81 静态检查通过（`focus-visible` 改 `focus`，ADR 0026 D6），`tokens.test.ts` 的设计标尺（字重 / 间距 / 圆角 / 断点 / 变量引用）全部满足。

**e2e**：三个 spec 已按新入口改写（`document-create-type.spec.ts` 重写为 4 例：一次点击开弹窗 / 白板模板卡片 / 思维导图 / 取消复位；`document-template-integration.spec.ts` 与 `document-bpmn-diagram.spec.ts` 改走弹窗内模板卡片），全量 e2e 由 CI 裁定。
