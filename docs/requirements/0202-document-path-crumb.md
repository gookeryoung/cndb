# 0202 文档导航路径（面包屑）可读性与可跳转性（S1，P0 + P1）

- 编号：0202
- 来源 / 提出人：用户（会话 2026-12-02，「文档，导航路径不够醒目，不便于选择和跳转，请结合同类应用最佳实践给出建议」→「按建议」）
- 日期：2026-12-02
- 关联 ADR：无（S1，方案并入本卡片；设计约束 H24 / H25 / H29 / H30 / H31）
- 状态：**已确认并落地**
- 上游：`0167-mobile-document-toolbar-and-grouping.md`（C3 移动端面包屑折叠口径被本卡扩展）

> 本卡片是需求原文与约束编号的唯一副本：需求变更后先改这里，再改代码。

## 需求原句（逐字）

> 文档，导航路径不够醒目，不便于选择和跳转，请结合同类应用最佳实践给出建议。

> 按建议

## 现状影响面（诊断，已核实 `file:line`）

| # | 现状 | 位置 | 后果 |
|---|---|---|---|
| 1 | 列表页面包屑只有根「文档」可点，中间层与当前层全是纯文本 | `DocumentsPage.tsx:875-882` | 深层只能靠「上一级」逐级退，无法跨级跳到上上层 |
| 2 | 移动端面包屑 >2 层才折叠为「…」，且「…」本身不可点 | `DocumentsPage.tsx:884-892` | 深层路径折叠后丢失跨级跳转能力 |
| 3 | 编辑器面包屑每级都是 `<a onClick>`，**无 `href`** | `DocumentEditorPage.tsx:800-810` | ① 不可聚焦、AT 不认作链接 → 纯键盘 / 读屏不可达；② 字号 `--cn-text-xs`(12px) + antd `colorTextDescription` → 视觉权重与次要注释同级 |
| 4 | `.cn-doc-head-left` 只 `overflow: hidden`，无折叠策略 | `index.css:5962` | 长路径与「上一级」争宽，被硬截断 |
| 5 | 侧栏树 `selectedKeys=[activeDocId]` 有选中色，但**无滚动定位** | `MainLayout.tsx:1009-1016` | 深链进入后目标可能滚动区外，侧栏看不到「我在哪」 |
| 6 | 列表页下钻层级没有 H1，唯一「当前位置」是那条 12px 浅色面包屑 | `DocumentsPage.tsx`（无标题节点） | 这是「不够醒目」的直接原因 |

## 同类应用最佳实践（对照结论）

| 应用 | 每级可点 | 真控件（可 Tab） | 当前项标识 | 溢出策略 |
|---|---|---|---|---|
| GitHub 文件页 | 是 | 是（`<a>`） | 当前段加粗 | 中间段折叠为 `…` 下拉 |
| Confluence | 是 | 是 | 当前页纯文本 | 「显示更多」展开 |
| Notion | 是 | 是 | 当前项高亮 | 只留末两级 |
| VS Code | 是 | 是（Button） | 当前项加粗 | 逐段折叠 + 下拉 |
| Obsidian | 是 | 是 | 当前项高亮 | 省略前缀 |

**三条共识**（上述应用全部符合，本卡照此落地）：① 每一级都可点，当前项纯文本 + `aria-current="page"`；
② 每级都是真控件（可 `Tab` 聚焦、`Enter` 触发、hover 有底色反馈）；③ 溢出折叠中间，保留首尾。

## 方案（口径）

**范围**：新增公用组件 `frontend/src/components/PathCrumb.tsx` + `DocumentsPage` / `DocumentEditorPage` / `MainLayout`（侧栏 reveal）/ `index.css`。**零后端接口、零数据模型、零迁移、零新增依赖**（H31）。

抽公用组件的理由：现状是两套各自演进的面包屑（列表页只根可点、编辑器全可点且不可聚焦），口径已经漂移；统一到一处后样式与交互只有一份，第三个使用点（未来设计结构树）可直接复用。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「不便于跳转」 | **每一级都可点**：根「文档」+ 全部中间层都可点；当前项（末段）为纯文本并带 `aria-current="page"`。列表页与编辑器同一口径 | `components/PathCrumb.tsx`、`DocumentsPage.tsx`、`DocumentEditorPage.tsx` | 单测：深层路径点中间层 → 跳到对应 `?parent=<id>`；末段不可点且带 `aria-current` |
| C2 | 「不够醒目」（可达性） | 每级是**真控件**：渲染 `<a href>`（真实可跳转地址），`onClick` 里 `preventDefault` 后走 SPA 导航；`Tab` 可达、`Enter` 触发、`:focus` 有焦点环（Chrome 81 基线用 `:focus`，见 ADR 0026 D6） | `components/PathCrumb.tsx` | 单测：crumb 内每级是可聚焦 `<a>` 且带 `href`；键盘 `Enter` 触发导航 |
| C3 | 「不够醒目」 | 视觉提权：字号 `--cn-text-xs` → `--cn-text-sm`(13px)；链接色 `--cn-text-secondary` → `--cn-text-primary`（hover / focus 转 `--cn-brand-color`）；当前项 `font-weight: medium`；每级 `padding` + `--cn-radius-sm` + hover 底色 | `index.css`（`.cn-path-crumb`） | CSS 契约断言（读 `index.css` 字面文本）：`.cn-path-crumb` 内同时出现 `--cn-text-sm` / `--cn-text-primary` / `--cn-brand-color` |
| C4 | 「不够醒目」（我在哪） | 列表页下钻（`parentId !== null`）时显示**当前文件夹标题**（一级标题，`--cn-text-lg` + `font-weight: semibold`），与面包屑同一左基线；根层不渲染 | `DocumentsPage.tsx`、`index.css` | 单测：`?parent=1` 时出现 `doc-path-title` 且文本为文件夹标题；根层不渲染 |
| C5 | 「不便于跳转」（溢出） | 溢出统一折叠**中间**层、保留首尾：桌面 >3 段折叠为「首 + `…` + 末二段」，移动 >2 段折叠为「首 + `…` + 末段」；`…` 是 `Dropdown`，展开被折叠层级的可点列表 | `components/PathCrumb.tsx` | 单测：深层路径桌面渲染 `…` 且下拉含被折叠层级、点其一项可跳转；移动端折叠更激进 |
| C6 | 「便于选择」 | 侧栏树 reveal：当前文档 / 当前文件夹变化时把选中节点 `scrollIntoView({ block: 'nearest' })` 到可视区（与设计结构树已有的 `scrollTo` 口径对齐）；不改变展开态 | `MainLayout.tsx` | 单测：切换 `activeDocId` 后目标节点 `scrollIntoView` 被调用一次 |
| C7 | 「便于选择」 | 路径与侧栏联动：面包屑每级 `onMouseEnter` 高亮侧栏对应树节点（hover 态加 `.cn-doc-sider-tree-hover` 类），`onMouseLeave` 清除 | `components/PathCrumb.tsx`、`DocumentsPage.tsx`、`MainLayout.tsx` | 单测：hover 面包屑某项 → 侧栏对应节点带 hover 类；移出后清除 |
| C8 | （不丢能力） | 既有 testid 全保留：`doc-path-crumb`、`doc-toolbar-desktop`、`doc-toolbar-mobile`、`doc-series-detail`、`doc-tree-doc-<id>`、`doc-nav-*`；移动端 `?parent=` 深链、URL 口径、批量操作与 e2e 既有用例均不变 | 同上 | 既有用例不改断言即全绿 |
| C9 | （设计约束） | 只用 `--cn-*` token；不新增静态粗描边 / 重投影（H25）；断点只用 `767.98px` / `575.98px`；不引新依赖（H31） | `index.css` | `mobileCaliber.test.ts`、`make check-fast` |
| C10 | （测试与文档） | 同轮补：`PathCrumb.test.tsx`（新）、`DocumentsPage.test.tsx`（C1/C4/C5）、`DocumentEditorPage.toolbarTools.test.tsx`（C1/C2）、`MainLayout.test.tsx`（C6/C7）；更新 `CHANGELOG.md`；卡背回填落地结果 | 测试文件、`CHANGELOG.md`、本卡 | `make check-frontend` 全绿 |

约束编号在实现中原样引用；不重编号、不合并。

## 未决问题

1. 是否把设计结构树（`DesignStructureNav`）的定位也统一到 `PathCrumb`？——**本轮不做**：设计域的路径语义（产品 → 系统 → 组件 → 分组 → 零件）由侧栏树 + 大纲承担，没有独立的面包屑位置；若后续需要，按 H8 另开卡片。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（会话 2026-12-02「按建议」）
