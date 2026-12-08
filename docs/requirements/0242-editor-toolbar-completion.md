# 需求卡片：编辑器工具栏补齐（删除线 / 任务列表 / 分隔线 / Tab 缩进）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0242（S1：跨编辑器组件 + 工具栏 + 快捷键；无数据 / 迁移 / 权限 / 对外契约变化）
- 来源 / 提出人：用户（2026-12-08）
- 日期：2026-12-08
- 关联 ADR：无（S1，方案并入本卡片）
- 上游：ADR 0042（编辑工具栏入口收敛）、需求 0169 / 0241（思维导图依赖缩进表达层级）、`components/Document/markdownEdit.ts`（纯函数范式）

## 需求原句（逐字）

> 增加编辑器功能

（评审确认：**可以** —— 即按建议只做「① 低成本补齐」，②③④ 不动。）

## 可实施约束（C1..Cn）

| # | 需求片段（引用） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「增加编辑器功能」 | 新增**删除线**：工具栏按钮（`md-toolbar-strike`）+ `Ctrl/⌘+Shift+X`；标记 `~~…~~`（GFM），复用 `wrapSelection` 的幂等切换（再点取消） | `markdownEdit.ts`、`MarkdownToolbar.tsx`、`MarkdownLiveEditor.tsx`、`DocumentEditorPage.tsx` | 纯函数单测 + 工具栏用例 + 快捷键用例 |
| C2 | 同上 | 新增**任务列表**：工具栏按钮（`md-toolbar-task`），标记 `- [ ] `；**已有 `- ` 无序列表项升级**为任务项（不重复加 `-`）；整块已是任务项则取消回普通列表 | `markdownEdit.ts`、`MarkdownToolbar.tsx` | 纯函数单测（纯文本 / 已有列表 / 多行 / 混合） |
| C3 | 同上 | 新增**分隔线**：工具栏按钮（`md-toolbar-hr`），插入 `---` 作为**独占段落**（行中插入时先断行，后补一个空行）；另提供 `toggleTaskCheckedInLine` 供预览区点击复选框回写 | `markdownEdit.ts`、`MarkdownToolbar.tsx` | 纯函数单测（行首 / 行中 / 替换选区） |
| C4 | 同上 | 新增**Tab / Shift+Tab 缩进**：以两个空格为一层（与列表 / 思维导图骨架口径一致）；**仅多行选中或光标在行首时**接管 Tab，其余情况保留浏览器默认焦点导航（无障碍） | `MarkdownLiveEditor.tsx`（源码模式）、`DocumentEditorPage.tsx` | 纯函数单测（单行 / 多行 / 反缩进 / 空行 / 连续两次）+ 组件用例 |
| C5 | （边界） | 实时模式（CodeMirror）已有 `indentWithTab`，**不重复实现**；`onIndent` 只在源码模式 textarea 生效 | `MarkdownLiveEditor.tsx` | 组件用例；实时模式行为零变更 |
| C6 | （契约不变） | 后端零改动；工具栏既有 10 个条目顺序不变（新条目插在语义相邻位置）；`onAction` 契约不变（仍是纯函数 `(value, start, end) => MarkdownEditResult`） | — | 后端零 diff；既有 1152 例前端用例全绿 |
| C7 | （不做） | **不做**：表格行列增删（②）、公式 / KaTeX（③，需动导出链路）、块级编辑与斜杠命令（④，ADR 0178 XL）、思维导图拖拽排序（另立 ADR） | — | 需求方确认 |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 工具栏 10 项：加粗 / 斜体 / 行内代码 / 标题 / 无序 / 有序 / 引用 / 代码块 / 表格 / 链接 | `MarkdownToolbar.tsx:MARKDOWN_TOOLBAR_ITEMS` | 缺删除线、任务列表、分隔线 | C1–C3 |
| 2 | `markdownEdit.ts` 已有 `wrapSelection` / `toggleLinePrefix` / 等纯函数范式 | `components/Document/markdownEdit.ts` | 新功能沿用同一范式即可，零新依赖 | C1–C4 |
| 3 | 快捷键经 `MarkdownEditorShortcut` 单一类型分派（页面侧 `applyEditorShortcut`） | `MarkdownLiveEditor.tsx:46`、`DocumentEditorPage.tsx:applyEditorShortcut` | 删除线走同一条链路，避免第二套快捷键处理 | C1 |
| 4 | 实时模式用 CodeMirror，已内置 `indentWithTab` | `MarkdownLiveEditor.tsx:810` | 只需补源码模式 textarea | C5 |
| 5 | 源码模式 textarea 无 Tab 处理（Tab 走焦点切换） | `MarkdownLiveEditor.tsx`（`mode === 'source'` 分支） | 思维导图 / 列表缩进只能手打空格 | C4 |
| 6 | 预览用 `remark-gfm`，原生支持 `~~` 与任务列表 | `MarkdownPreview.tsx:16`、`:240` | 渲染层零改动 | C1–C2 |

## 未决问题

- [x] **Tab 接管会不会破坏无障碍？** 只在「多行选中」或「光标正在行首」时接管，其余保留焦点导航；这是编辑器类应用的通行折中（C4 边界已写明）。
- [x] **任务列表要不要支持点击复选框切换？** 本轮只提供 `toggleTaskCheckedInLine` 纯函数（供预览区后续接入），不在预览区加写回入口——写回要动受控 state 与保存链路，属独立改动。
- [x] **为什么不做表格行列编辑？** Markdown 表格无 AST，要按行扫描定位表格边界（含对齐行），边界情况多；本轮按「低成本补齐」定位，留作后续。
- [x] **要不要新增 H 条目？** 不新增：不涉及权限、数据、对外契约。

## 方案（S1 并入，无 ADR）

新增 5 个导出纯函数（`toggleStrikethrough` / `toggleTaskList` / `toggleTaskCheckedInLine` / `insertHorizontalRule` / `indentLines`）+ 常量 `INDENT_UNIT`，全部复刻既有 `markdownEdit.ts` 的 `MarkdownEditResult` 契约；工具栏插入 3 个条目；`MarkdownEditorShortcut` 增 `'strike'`；`MarkdownLiveEditor` 增可选 `onIndent`。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-08「可以」）
