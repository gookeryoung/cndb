# 需求卡片：文档查看模式的查找与命中高亮

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0245（S1：跨页面 / 预览组件 / 全局样式 + 测试，无数据 / 迁移 / 权限 / 对外契约变化）
- 后续：P3（`==高亮==` 标记语法）已独立立项为 S2 —— 需求 0247 / ADR 0247
- 来源 / 提出人：用户（2026-12-08）
- 日期：2026-12-08
- 关联 ADR：无（S1，方案并入本卡片）
- 上游：ADR 0012（查找入口收敛到快捷键与右键菜单）、ADR 0042（模式即入口门禁）、需求 0242（`markdownEdit.ts` 纯函数范式）、`docs/DESIGN_SYSTEM.md`「代码高亮」小节

## 需求原句（逐字）

> 文档，查看模式下MD文档的高亮，请结合已有应用给出建议

（评审确认：接受「建议方案」中的 P0 + P1 两档；P2（排版统一）与 P3（`==高亮==` 语法）本轮不做，
P3 属 S2，须先出 ADR 并人工评审，见本卡「未决问题」。）

## 可实施约束（C1..Cn）

| # | 需求片段（引用） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「查看模式下的高亮」 | 查看模式（`viewMode === 'view'`）提供**查找**：`Ctrl/⌘+F` 与窄屏「更多 → 查找」都能打开查找条，**不提供替换**（查看态无编辑器实例，无法回写正文） | `DocumentEditorPage.tsx`、`FindReplaceBar.tsx` | 页面用例：查看态 `doc-find-bar` 出现且无 `doc-find-replace` / `doc-find-replacement` |
| C2 | 同上 | 查看态命中高亮：预览区把每个匹配包成 `<mark class="cn-md-hit">`，当前命中额外带 `data-current="true"`；匹配口径与编辑态**同一纯函数** `findMatches`（大小写开关同口径） | `MarkdownPreview.tsx`、`findHighlight.ts`（新）、`FindReplaceBar.tsx` | 组件用例：命中计数、当前项标记、代码块内不包裹 |
| C3 | 同上 | 「上一个 / 下一个」在查看态滚动定位到当前命中（`scrollIntoView`，无编辑器偏移可用）；计数展示与编辑态一致（`n/total` / 无结果） | `DocumentEditorPage.tsx`、`MarkdownPreview.tsx` | 页面用例：点「下一个」触发滚动，计数保持同步 |
| C4 | 「结合已有应用」 | 高亮颜色只走 `var(--cn-*)`：普通命中 `brand-color-22-transparent`、当前命中 `--cn-bg-selected-strong`；规则写在 `index.css` 的 `.doc-md-preview` 段，**不在组件里写行内色** | `index.css` | 主题变量断言（`styles` 含 `var(--cn-`）；`make check-frontend` 主题规则 |
| C5 | （入口一致性） | 修复现存门禁泄漏：窄屏「更多」的 `find` 项在查看态原本点击无响应（`FindReplaceBar` 只在编辑分支渲染）；本卡之后**两态都可用**，不再按模式隐藏 | `DocumentEditorPage.tsx`（`docMoreItems`） | 页面用例：窄屏查看态点「查找」打开查找条 |
| C6 | （契约不变） | 不新增前端依赖（H96）；`react-markdown` 的 `rehypePlugins` 用**本地自写插件**（零包），DOM 类型用本地最小接口而非新增 `@types/hast`；预览组件对既有调用方（内容模板面板、公开分享页）默认参数不变，零行为变化 | `MarkdownPreview.tsx`、`package.json`（零 diff） | `pnpm-lock` 零 diff；既有预览用例全绿 |
| C7 | （不做） | 本轮**不做**：查看态替换、查找结果持久化 / 跨文档查找；`==高亮==` 已转需求 0247（S2 / ADR 0247） | — | 需求方确认 |
| C8 | 「结合已有应用」 | `MarkdownPreview` 的排版（标题 / 引用 / 表格 / 行内代码 / 图片段落 / 根容器）从行内 style 迁到 `index.css` 的 `.doc-md-preview` 段，组件只保留语义（标题锚点 / 代码块分派 / 图片对齐）；表格与行内代码用显式类名隔离 TableEmbed 与 CodeBlock | `MarkdownPreview.tsx`、`index.css` | 单测：`table.className` 含 `cn-md-table` 且无 `style`；`tokens.test.ts` 字面量规则绿 |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 查找条只在编辑分支渲染 | `DocumentEditorPage.tsx:2256` | 查看态无查找 | C1 |
| 2 | 窄屏「更多」的 `find` 项不看模式 | `DocumentEditorPage.tsx:1622` | 查看态点击无响应（静默） | C5 |
| 3 | 桌面查看态无任何 Ctrl+F 处理（`Mod-f` 只在 CodeMirror keymap 与源码态 textarea 内） | `MarkdownLiveEditor.tsx:805`、`:878` | 落到浏览器原生查找条 | C1 |
| 4 | 统一匹配纯函数已存在且无 DOM 依赖 | `components/Document/documentSearch.ts`（`findMatches` / `nextMatchIndex`） | 直接复用，不写第二套 | C2 |
| 5 | 预览组件只覆盖元素级组件，无文本级钩子 | `MarkdownPreview.tsx:mdComponents` | 命中高亮必须走 rehype 插件或自写渲染 | C2 |
| 6 | 高亮样式已有先例（检索结果 `<mark>`） | `index.css:1072`（`.cn-gs-item mark`） | 复用同一配色口径 | C4 |
| 7 | `react-markdown` 已依赖 `hast-util-to-jsx-runtime`（传递依赖含 `unist-util-is` 等） | `node_modules/react-markdown` | 自写插件不引新包 | C6 |

## 未决问题

- [x] **查看态要不要「替换」？** 不要。查看态无编辑器实例，替换需要字符偏移回写正文，属编辑态职责（ADR 0042 的只读边界）。
- [x] **命中高亮放预览组件还是页面？** 放 `MarkdownPreview`（受 `query` / `activeOrdinal` 驱动），页面只负责查询串与当前序号；内容模板 / 分享页不传即零变化。
- [x] **插件怎么写？** 自写 rehype 插件（`findHighlight.ts`）：遍历 hast 文本节点，按 `findMatches` 区间切分并包 `mark`；跳过 `code` / `pre` 子树（代码块已有着色，再叠底色会花），保证与 `codeHighlight.ts` 不打架。
- [x] **匹配序号怎么稳定？** 按文档顺序给每处命中编号（插件内计数），页面用「第 N 处」传给预览做 `data-current`；「下一个」只改 N 并滚动到 `[data-current]`。
- [x] **要不要新增 H 条目？** 不新增：不涉及权限、数据、对外契约。样式约束沿用 H30。
- [x] **P3 `==高亮==` 语法是否立项？** 本轮不做，留作 S2（需先出 ADR：实时编辑器装饰、导出 docx/pdf 同步、与 wikilink 的转换顺序）。

## 方案（S1 并入，无 ADR）

1. 新增 `components/Document/findHighlight.ts`（纯函数 + 一个零依赖 rehype 插件）：
   - `markRanges(text, query, {caseSensitive})` → `findMatches` 的薄封装（统一供插件与测试）；
   - `rehypeFindHighlight({ query, caseSensitive, activeOrdinal })` 返回 transformer：遍历 hast，跳过 `pre` / `code`，切分文本节点成 `['text', 'mark'(+data-current)]` 序列。
2. `MarkdownPreview` 增可选 props `highlightQuery` / `highlightCaseSensitive` / `highlightActive`，仅在传 `highlightQuery` 时挂插件（其余调用方零变化）。
3. `FindReplaceBar` 增 `showReplace?: boolean`（默认 `true`），查看态传 `false`。
4. `DocumentEditorPage`：
   - 查找条提升到模式分支之外（查看态渲染 `showReplace={false}`）；
   - 查看态「下一个」改为更新 `matchIndex`，由 `MarkdownPreview` 滚动到 `[data-current]`；
   - 查看态 `Ctrl/⌘+F` 加 window 级监听（编辑态仍由编辑器拦截，不重复）；
   - 窄屏「更多」的 `find` 项两态都保留（C5）。
5. `index.css` 在文档预览段新增 `.cn-md-hit` / `.cn-md-hit[data-current]`。

## 落地状态（2026-12-08）

| 约束 | 落地 |
|---|---|
| C1 | 查找条提到模式分支之外：查看态渲染 `showReplace={false}`（替换区不渲染）；查看态 `Ctrl/⌘+F` 由页面 window 监听接管，编辑态仍由 CodeMirror keymap / 源码 textarea 拦截 |
| C2 | `components/Document/findHighlight.ts`（自写零依赖 rehype 插件）产出 `<mark class="cn-md-hit" data-testid="doc-find-hit">`，跳过 `pre` / `code`；`MarkdownPreview` 增 `highlightQuery` / `highlightCaseSensitive` / `highlightActive` |
| C3 | 查看态「上一个 / 下一个」按序号环绕，渲染后 `markActiveHit` 给第 N 个命中打 `data-current` 并 `scrollIntoView` |
| C4 | `index.css` 的 `.doc-md-preview .cn-md-hit`（品牌色 22% / `--cn-bg-selected-strong`），零行内色 |
| C5 | 窄屏「更多」的 find 项两态都保留，文案随模式（查看「查找」/ 编辑「查找替换」） |
| C6 | 零新增依赖；`rehypePlugins` 用本地最小类型（`RehypePluginList`），不引 `unified` / `@types/hast` |
| C7 | 未做：查看态替换、查找结果持久化、跨文档查找（`==高亮==` 转需求 0247） |
| C8 | 排版迁 CSS：`.doc-md-preview` 段承载标题 / 引用 / 表格 / 行内代码 / 图片段落 / 根容器；表格加 `.cn-md-table`、行内代码加 `.cn-md-inline-code` 隔离 TableEmbed 与 CodeBlock |

测试：`findHighlight.test.ts` 14 例（切分 / 越界 / 跳代码 / 大小写 / 当前项 / 滚动）、
`MarkdownPreview.test.tsx` +6 例（命中计数 / 代码块不包 / 当前项切换 / 大小写 / 不传零变化 / 分片渲染）、
`FindReplaceBar.test.tsx` +1 例（查看态无替换区）、`DocumentEditorPage.toolbarTools.test.tsx` +4 例
（查看更多菜单开查找 / 计数与 mark 同步 / 「下一个」环绕 / 查看态 Ctrl+F）、
`findHighlight.test.ts` +4 例（`stripCodeForFind` / `findViewMatches`：围栏剥离 / 行内代码 / 大小写 / 未闭合围栏）、
`MarkdownPreview.test.tsx` 的表格用例改为「显式类名 + 无行内 style」断言。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论（仅 P3 明确留待 S2 ADR）
- [x] 需求方确认（2026-12-08「按建议继续」→ 接受 P0 + P1 + P2；P3 转 0247）
