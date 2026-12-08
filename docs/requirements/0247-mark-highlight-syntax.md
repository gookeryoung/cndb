# 需求卡片：Markdown 高亮标记（`==高亮==`）三端一致

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0247（S2：新增 Markdown 语法扩展，跨「查看态渲染 / 实时编辑器 / docx·pdf 导出 / 命中查找」四处口径，且**扩展了正文语法本身**，须 ADR 评审）
- 来源 / 提出人：用户（2026-12-08，承接需求 0245 的 P3 建议项）
- 日期：2026-12-08
- 关联 ADR：`docs/adr/0247-mark-highlight-syntax.md`（Implemented，2026-12-08 P0-P2 落地）
- 上游：需求 0245（查看态查找命中高亮：`cn-md-hit` 配色与 `.doc-md-preview` 排版段已就位）、ADR 0031（字体与排版口径）、ADR 0188（导出单一渲染注册表）、`components/Document/codeHighlight.ts`（词法边界的既有口径）

## 需求原句（逐字）

> 文档，查看模式下MD文档的高亮，请结合已有应用给出建议

（评审确认：接受建议中的 P3 —— 引入 `==高亮==` 标记语法，要求**三端一致**：查看模式、实时编辑器、docx / pdf 导出。
需求方随后再次「按建议继续」= 授权在 ADR 落定后直接实施 P0-P2。）

## 可实施约束（C1..Cn）

| # | 需求片段（引用） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「查看模式下的高亮」 | `==文本==` 在查看模式渲染为 `<mark class="cn-md-mark">`，配色走 `--cn-md-mark-bg`（浅 / 深各一套，其余主题沿用浅色，与 `--cn-code-*` 同口径） | `MarkdownPreview.tsx`、`markSyntax.ts`（新）、`index.css` | 单测：渲染出 mark、文本内容不变、嵌套加粗仍成立 |
| C2 | 同上 | 语法判定**单一来源**：`markSyntax.ts` 提供 `parseMarks(text)`（区间表），查看态插件、实时编辑器装饰、导出解析共用同一函数，禁止三处各写一套正则 | `markSyntax.ts`（新） | 单测：区间表在三条消费方保持一致（同一 fixture 三处断言） |
| C3 | 「实时预览」 | 实时编辑器在光标**离开**该行时把 `==x==` 渲染为高亮并隐藏标记；光标进入还原源码（与 `EMPHASIS_CLASS` / `MARK_NAMES` 同一机制） | `MarkdownLiveEditor.tsx` | 组件用例：光标进出、标记隐藏、可继续输入 |
| C4 | 「导出不能丢」 | docx / pdf 导出把 `==x==` 渲染为高亮（docx `run.font.highlight_color`、pdf `<span backColor>`）；`InlineSpan` 新增 `INLINE_MARK`，`_plain_inline` 同步剥离 | `export/markdown_blocks.py`、`export/docx.py`、`export/pdf.py` | 后端单测：`parse_inline` 产出 `inline_mark`、docx run 带 highlight、pdf 标记存在、纯文本还原 |
| C5 | （边界） | 围栏代码块与行内代码内的 `==` 一律视为字面量；未闭合的 `==x` 不渲染（保持原样），流式输入不崩 | `markSyntax.ts`、`MarkdownPreview.tsx`、`MarkdownLiveEditor.tsx` | 单测：代码块 / 行内代码 / 未闭合三分支 |
| C6 | （与查找高亮共存） | 同一段文字既是 `==高亮==` 又是查找命中时，**查找高亮优先**（`cn-md-hit` 在外层），不叠两层底色、不产生双 mark 嵌套 | `findHighlight.ts`、`index.css` | 单测：两者同时命中时 mark 结构只有一层可见底色 |
| C7 | （契约与预算） | 零新增依赖（H96）；不改后端存储（正文仍是 Markdown 文本，`==` 原样入库）；不改 FTS 索引口径 | — | `pnpm-lock` / 迁移零 diff；既有前端 4254 例全绿 |
| C8 | （不做） | 不做高亮颜色选择器（用户自选色）、不做 `==x==` 的侧栏清单 / 大纲聚合、不做其它扩展语法（`^sup^` / `~sub~`） | — | 需求方确认 |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 查看态预览由 `react-markdown` + 自写 rehype 插件层承载 | `MarkdownPreview.tsx`、`findHighlight.ts` | `==` 走同一条 rehype 路径即可，不引新包 | C1 |
| 2 | 实时编辑器装饰由 `StateField` 统一构建，已有 `EMPHASIS_CLASS` / `MARK_NAMES` 范式 | `MarkdownLiveEditor.tsx:306-315`、`:599` | 高亮是「同一机制再加一档」，不是新架构 | C3 |
| 3 | 导出侧已有行内片段类型体系（text / bold / italic / strike / code / link / break） | `services/export/markdown_blocks.py:21-37`、`parse_inline` | 加 `INLINE_MARK` 是单点扩展，docx / pdf 各一处消费 | C4 |
| 4 | docx 行内片段落字集中在 `_add_inline_spans` | `services/export/docx.py:179-220` | highlight 在此一处设置 | C4 |
| 5 | pdf 行内样式集中在 `Paragraph` 的 span 构造 | `services/export/pdf.py`（`styles[...]` / `Paragraph`） | backColor 一处 | C4 |
| 6 | 查看态查找高亮已落地（`cn-md-hit` / `cn-md-table` 排版段） | `findHighlight.ts`、`index.css:5991-6040` | 需定义两者共存优先级，避免双底色 | C6 |
| 7 | 正文无 HTML 渲染（`react-markdown` 不解析原始 HTML） | `MarkdownPreview.tsx` | 不能用 `<mark>` 直写，必须走插件 | C1 |

## 未决问题

- [x] **为什么必须 ADR？** 它扩展了「正文语法」这一对外契约：同一份 `.md` 在别的 Markdown 工具里会显示为字面 `==x==`；导出与预览若不同步就是「界面有、文件没有」。这是 S2 的典型分叉。
- [x] **语法选 `==x==` 还是 `> [!note]`？** `==x==`：Obsidian / Typora 等已有事实标准，且是行内语法（callout 是块级，改的是块模型，属 ADR 0178 范畴）。
- [x] **查找命中与标记高亮冲突怎么办？** 查找高亮优先（它是临时态、用户正在找东西），标记高亮在外层被覆盖时不重复渲染底色（C6）。
- [x] **导出选什么视觉？** docx 用 `highlight_color = YELLOW`（Word 原生高亮，灰度打印仍有区分）；pdf 用 `<span backColor="#fff3b8">` 与预览的浅黄对齐。
- [x] **配色取哪一档？** 浅色 `#fff3b8`、深色 `rgba(250, 204, 21, .28)`（ADR D3，已落地到 `--cn-md-mark-bg`）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题「配色档位」已定稿（D3）
- [x] 需求方确认卡片并授权实施（2026-12-08「按建议继续」）

## 落地状态（2026-12-08）

| 约束 | 落地 |
|---|---|
| C1 | 查看态 `MarkdownPreview` 的 rehype 插件产出 `<mark class="cn-md-mark" data-testid="doc-md-mark">`；`--cn-md-mark-bg` 浅 `#fff3b8` / 深 `rgba(250,204,21,.28)` |
| C2 | `components/Document/markSyntax.ts` 为唯一解析（`parseMarksInLine` / `parseMarks` / `splitMarksInLine`）；导出侧 `_INLINE_RE` 的 `mark` 分支与之前端口径逐条对齐（测试钉死 `===` / 空白 / 未闭合 / 行内代码） |
| C3 | `MarkdownLiveEditor` 的 `StateField` 增 `cm-md-mark` 装饰 + 隐藏定界符；光标进入整段还原源码 |
| C4 | `InlineSpan` 增 `INLINE_MARK`；docx 用 `WD_COLOR_INDEX.YELLOW`、pdf 用 `<span backColor="#FFF3B8">`；`_plain_inline` 同步剥离 |
| C5 | 围栏 / 行内代码内为字面量；未闭合保持原文（前端 3 例 + 后端 2 例覆盖） |
| C6 | 插件顺序「标记先、查找后」，DOM 为 `cn-md-mark > cn-md-hit`，查找底色绘在上层 |
| C7 | 零新增依赖、零迁移、零 FTS 变更；后端仅渲染层改动 |
| C8 | 未做：自选色、聚合清单、其它扩展语法 |

测试：`markSyntax.test.ts` 17 例、`MarkdownPreview.test.tsx` +5 例、`MarkdownLiveEditor.test.tsx` +5 例、
`tests/test_document_export_fidelity.py` +4 例（导出）、e2e `document-mark-syntax.spec.ts` 1 条。
