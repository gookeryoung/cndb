# 0198 文档多选语义与选中态（S1，P0-1 + P0-2）

- 编号：0198
- 来源 / 提出人：用户（会话 2026-12-01，「文档结构操作不够顺畅，如勾选很不方便」；0197 落地后「继续」＝按建议继续 P0-1 / P0-2）
- 日期：2026-12-01
- 关联 ADR：无（S1，方案并入本卡片；设计约束 H24 / H25 / H29 / H30）
- 状态：**已确认并落地**（2026-12-01「继续」）
- 上游：`0197-document-rename-inline.md`（P0-3 已落地）；本卡承接 P0-1（多选入口）/ P0-2（选中态）。

> 本卡片是需求原文与约束编号的唯一副本：需求变更后先改这里，再改代码。

## 需求原句（逐字）

> 文档，文档结构操作不够顺畅，如勾选很不方便，且看不到勾选文档的重命名。请结合思源笔记等应用，针对操作便利性给出可行方案。

> P0-3

> 继续

即：**勾选不方便**的两条根因 —— ① 全选藏在批量栏里（批量栏只在已选 > 0 时出现，形成鸡生蛋）；② 除点 32px 小方格外没有任何多选途径（无 Ctrl/⌘ 点击、无 Shift 区间、无键盘），且**选中后行本身没有视觉反馈**。

## 方案（口径）

**范围**：`DocumentsPage`（列表 / 网格卡片 / 批量栏 / 根容器键盘）+ `DocumentTable`（表头全选、行点击语义、选中类）+ `index.css` 选中态样式；前端单测同轮更新。**零后端接口、零数据模型、零迁移、零新增依赖**。

**参考实践**：Finder / 资源管理器（单击选中、⌘/Ctrl 切换、Shift 区间、⌘A 全选、Esc 取消）；Notion / Google Drive（表头常驻全选框 + 选中行底色）；思源笔记（多选后批量操作条）。共同点是**全选常驻 + 修饰键区间 + 选中态可见**，本卡补齐这三点。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「勾选很不方便」 | 桌面表格**表头常驻全选框**（`doc-table-select-all`，支持 `indeterminate`），从零选中即可全选；批量栏 `doc-batch-select-all` 保留（移动端无表头，仍需它） | `DocumentTable.tsx`、`DocumentsPage.tsx` | 单测：未选任何项时表头全选框可见，点击后全部选中；再点取消 |
| C2 | 「勾选很不方便」 | 行点击语义分级：`Ctrl/⌘+点击` 切换该行选中（**不打开文档**）；`Shift+点击` 从锚点按**视觉顺序**区间选中并取并集；无修饰键时行为不变（打开 / 下钻） | `DocumentsPage.tsx`、`DocumentTable.tsx` | 单测：Ctrl+点击后不导航且选中数 +1；Shift+点击区间内全部选中 |
| C3 | 「勾选很不方便」 | 键盘：`Ctrl/⌘+A` 全选当前层级可见项、`Esc` 清空选择；焦点在输入框 / 文本域 / `contenteditable` 内时不拦截 | `DocumentsPage.tsx` | 单测：分派 keydown 后全选 / 清空；输入框内按 `Ctrl+A` 不改变选择 |
| C4 | （看得见的选择） | 选中行使用 `var(--cn-bg-selected)` 底色 + `inset 3px 0 0 var(--cn-brand-color)` 左侧指示条（H24 指定 token，不手写 `color-mix`）；移动端列表行与根层系列卡片同口径 | `DocumentTable.tsx`、`DocumentsPage.tsx`、`index.css` | 单测：选中行带 `cn-doc-row-selected` / `is-selected` 类；CSS 契约断言只出现 `--cn-bg-selected` |
| C5 | 「勾选很不方便」（热区） | 选择列宽 32 → 44，单元格整格可点（`.cn-doc-select-cell` 用 token 内边距，热区 ≥ 28px），点复选框不触发行打开 / 下钻 | `DocumentTable.tsx`、`index.css` | 单测：点单元格内边距区域触发选中且不发生导航 |
| C6 | （不丢能力） | 既有 testid 全保留：`doc-select-<id>`、`doc-batch-select-all`、`doc-batch-*`、`doc-row-*`；移动端 `selectMode` / 长按快捷菜单 / 时间分组、URL 深链、批量操作口径与 e2e 既有用例均不变 | `DocumentsPage.tsx`、`DocumentTable.tsx` | 既有用例不改断言即全绿（`document-move-workspace.spec.ts` 仍按 `doc-select-*` 点击） |
| C7 | （设计约束） | 选中态只用 `--cn-*` token；断点只用 `767.98px` / `575.98px`；不新增强投影 / 粗细描边 | `index.css` | `mobileCaliber.test.ts`、`make check-frontend` |
| C8 | （测试与文档） | 同轮补前端单测（C1–C5 全覆盖）；更新 `CHANGELOG.md`；卡背回填落地结果 | 新测试文件、`CHANGELOG.md`、本卡 | `make check-frontend` 全绿 |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面（候选）

| # | 受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 全选只在批量栏内 | `frontend/src/pages/documents/DocumentsPage.tsx:1379-1390` | C1 |
| 2 | 行点击 = 打开 / 下钻 | `DocumentTable.tsx` `onRow.onClick`、`DocumentsPage.renderDocRow` | C2 |
| 3 | 复选框列宽 32、无表头 | `DocumentTable.tsx:56-70` | C1 / C5 |
| 4 | 可选项集合与视觉顺序 | `DocumentsPage.tsx` `selectableIds` / `subFolders` / `fileItems` | C2（区间按视觉顺序） |
| 5 | 选中态无样式 | `index.css`（无 `.cn-doc-row-selected`） | C4 |
| 6 | 根容器（键盘入口落点） | `DocumentsPage.tsx` 页面根 `div` | C3 |

## 不做

- 跨层级选择（P1：进文件夹不清空选择 / 工作区级选择集）；
- 左树内多选与键盘 ↑↓ 导航、框选（P2）；
- 后端接口、权限口径、移动端行结构（0166 / 0167）与批量操作语义。

## 落地结果（2026-12-01）

- **C1**：`DocumentTable` 选择列新增表头全选框（`doc-table-select-all`，含 `indeterminate`），从零选中即可全选；批量栏 `doc-batch-select-all` 保留给移动端与「已选」上下文。
- **C2**：行点击改为 `onRowActivate`——`Ctrl/⌘+点击` 切换选中且不导航、`Shift+点击` 从锚点按视觉顺序（根层「系列卡片 → 散文档」、子层「文件夹 → 文档」）区间取并集、无修饰键沿用原行为；`Ctrl/⌘+点击` 与复选框点击都会刷新锚点。
- **C3**：页面根容器 `onKeyDown`：`Ctrl/⌘+A` 全选当前层级可见项、`Esc` 清空；输入框 / 文本域 / `contenteditable` 内不拦截。
- **C4**：选中行 `cn-doc-row-selected`（表格行）/ `is-selected`（移动列表行、系列卡片），样式 `background: var(--cn-bg-selected)` + `box-shadow: inset 3px 0 0 var(--cn-brand-color)`，与 0187 质量检查清单行同一口径。
- **C5**：选择列 32 → 44，新增 `.cn-doc-select-cell`（token 内边距 + `cursor: pointer`），整格可点且不触发行打开。
- **C6/C7/C8**：既有 testid 与移动端口径不变；样式全走 `--cn-*` token；新增 `DocumentsSelection.test.tsx`（全选 / Ctrl 点击 / Shift 区间 / 键盘 / 选中类 / 热区），CHANGELOG 已增条目。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 需求方已确认范围（2026-12-01「继续」）
- [x] 实现后回填「落地结果」并跑通 `make check-fast` + `make test` + `make check-frontend`
