# ADR 0247: Markdown 高亮标记（`==高亮==`）三端一致

Status: Implemented（2026-12-08 用户「按建议继续」授权实施；P0-P2 同期落地）
Date: 2026-12-08
Related: `frontend/src/components/Document/MarkdownPreview.tsx`、`frontend/src/components/Document/MarkdownLiveEditor.tsx`、`frontend/src/components/Document/findHighlight.ts`、`frontend/src/index.css`、`src/cndb/plugins/documents/services/export/markdown_blocks.py`、`src/cndb/plugins/documents/services/export/docx.py`、`src/cndb/plugins/documents/services/export/pdf.py`
新增（本期拟创建）：`frontend/src/components/Document/markSyntax.ts`、`frontend/src/components/Document/markSyntax.test.ts`
需求卡片: `docs/requirements/0247-mark-highlight-syntax.md`（需求原文与约束编号的唯一副本）
上游：需求 0245（查看态查找命中高亮，`.doc-md-preview` 排版段与 `cn-md-hit` 已落地）、ADR 0188（docx / pdf 单一渲染注册表）、ADR 0031（排版口径）、ADR 0026（Chrome 81 兼容基线）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C8。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「查看模式下的高亮」 | `MarkdownPreview` 增 rehype 插件（与 `findHighlight` 同层），把 `==x==` 区间包成 `<mark class="cn-md-mark">`（D1） |
| C2 | 同上 | 新增 `markSyntax.ts::parseMarks(text)` 作为**唯一解析**，三端共用（I1 / D2） |
| C3 | 「实时预览」 | `MarkdownLiveEditor` 的 `StateField` 增一档 `Decoration.mark({ class: 'cm-md-mark' })` + 隐藏 `==` 标记（D4） |
| C4 | 「导出不能丢」 | `InlineSpan` 增 `INLINE_MARK`；docx 用 `highlight_color`、pdf 用 `backColor`（D5） |
| C5 | （边界） | 代码围栏 / 行内代码内视为字面量；未闭合不渲染（I2） |
| C6 | （与查找共存） | 查找命中优先：`cn-md-hit` 覆盖 `cn-md-mark`，不双底色（D6） |
| C7 | （契约与预算） | 零新依赖、零存储变更、零迁移（D7） |
| C8 | （不做） | 不做自选色 / 聚合清单 / 其它扩展语法（见「决策记录」被否决项） |

## Context（现状核实）

| # | 现状 | 位置 | 对设计的影响 |
|---|---|---|---|
| 1 | 预览是 `react-markdown` + 自写 rehype 插件（`findHighlight`），不渲染原始 HTML | `components/Document/MarkdownPreview.tsx:249`、`findHighlight.ts` | `==` 必须走插件，不能直写 HTML |
| 2 | 实时编辑器装饰由单个 `StateField` 统一构建，已有 `EMPHASIS_CLASS` / `MARK_NAMES` 范式 | `MarkdownLiveEditor.tsx:306-315`、`:362-380`、`:599` | 高亮是「再加一档」，不新增机制 |
| 3 | 导出侧行内片段是有限枚举 `INLINE_*` + `parse_inline` | `export/markdown_blocks.py:21-37`、`:168-200` | 加 `INLINE_MARK` 是单点扩展 |
| 4 | docx 行内落字集中在 `_add_inline_runs`（粗体 / 斜体 / 删除线 / 代码 / 链接） | `export/docx.py:178-227` | highlight 在此一处设置 |
| 5 | pdf 行内样式由 `ParagraphStyle` + `<span>` 承载 | `export/pdf.py:211-235`、`:466-500` | `backColor` 一处 |
| 6 | 查看态查找高亮已落地，`.doc-md-preview` 排版段已在 CSS 中 | `findHighlight.ts`、`index.css:5991-6040` | 需定义共存优先级 |
| 7 | `_plain_inline` 负责把行内标记还原成纯文本（链接文字 / 宽度估算） | `export/markdown_blocks.py:145-166` | 必须同步剥离 `==`，否则导出会出现字面量 |

**核心缺陷（需求要补的）**：查看态与编辑器能表达「加粗 / 斜体 / 删除线」，但**没有「高亮」这一语义**——用户只能用 `**` 强调，或依赖临时查找命中（那是一次性的、不可保存的）。而正文是 Markdown 纯文本，任何新语义都必须在预览、编辑器、导出三处同时成立，否则会产出「界面有、文件没有」的文档。

设计目标（不变量）：

- **I1 单解析**：`==` 的语法判定只有一个实现（`markSyntax.ts::parseMarks`）；预览插件、编辑器装饰、导出解析都从它取区间，禁止第二套正则。
- **I2 代码内是字面量**：围栏代码块与行内代码内的 `==` 永不解析；未闭合的 `==` 保持原文（不吞字符、不抛错）。
- **I3 三端一致**：同一份正文在「查看模式 / 实时编辑器（光标离开时）/ docx / pdf」四处的高亮范围完全相同；`_plain_inline` 与 `plain_text` 输出必须是不含 `==` 的文字。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR 0247 I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。

## Decision

### 1. 数据模型

无。高亮是正文文本的一部分（`==x==` 原样入库），不新增列、不新增表、不改 `content_type`，因此 FTS 索引、版本 diff、备份往返全部零变更。

### 2. 判定算法（唯一入口）

`frontend/src/components/Document/markSyntax.ts`（新增，纯函数，零依赖）：

```ts
/** 单行内的 `==高亮==` 区间（半开区间，互不重叠；未闭合的 `==` 不产出区间） */
export function parseMarksInLine(line: string): Array<{ from: number; to: number; innerFrom: number; innerTo: number }>

/** 整篇正文：逐行扫描并跳过围栏代码块（``` / ~~~），行内代码内的 `==` 由扫描器跳过 */
export function parseMarks(text: string): Array<MarkRange>
```

判定顺序（单行内）：

1. 跳过行内代码（`` `…` `` 与 ```` ``…`` ````，与 `codeHighlight` 的边界口径一致）；
2. 用 `/(?<![\\w=])==(?=\\S)(.+?)(?<=\\S)==(?![=])/` 从左到右扫描，双向都要求 `=` 边界，避免把 `a===b` 误判；
3. 闭合标记缺失时整段放弃（不产出区间），保证流式输入不闪断。

三条消费方（预览 / 编辑器 / 导出）只做「按区间切文本 + 套样式」，不再各自判定语法。

### 3. API 变更清单

无后端端点变更。导出的产物内容变化（docx / pdf 出现高亮），属渲染实现细节，`GET /{wid}/documents/{doc_id}/export` 契约不变。

### 4. 边界与例外

1. **围栏代码块**：`parseMarks` 逐行扫描，遇 ```` ``` ```` / `~~~` 切换 `inFence`；围栏内的 `==` 视为字面量（与 `transformWikilinks` 的跳过口径一致）。
2. **行内代码**：`` `==x==` `` 不解析。
3. **未闭合 / 空内容**：`==x` 与 `====` 都不产出区间（`(?=\S)` 与 `(?<=\S)` 保证不匹配空内容）。
4. **与查找高亮共存**（C6）：插件链顺序是「标记先、查找后」，于是 DOM 为 `<mark class="cn-md-mark"><mark class="cn-md-hit">…</mark></mark>`——查找（内层）底色绘在标记（外层）底色之上，「查找优先」由绘制顺序天然成立，不需要透明规则；样式只补一条 `.cn-md-mark .cn-md-hit { padding-inline: 0 }`，避免两层内边距把高亮撑宽。
5. **表格单元格 / 标题 / 列表**：与正文同一口径（解析在文本节点层，与块结构无关）。
6. **导出**：docx 用 Word 原生高亮（`WD_COLOR_INDEX.YELLOW`）而非底纹，灰度打印仍可区分；pdf 用 `backColor`，色值与预览浅色一致。

### 5. 迁移

无。存量正文里的 `==` 在升级后被解释为高亮（首次出现即生效）；不存在「数据迁移」，但**必须在 CHANGELOG 与帮助文档说明这个语义变化**（原本显示为字面 `==x==` 的文档会变成高亮）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 解析 | `components/Document/markSyntax.ts`（新） | `parseMarksInLine` / `parseMarks` + `MarkRange` 类型 |
| 预览 | `components/Document/MarkdownPreview.tsx` | 增 `rehypeMarkHighlight` 插件；与 `findHighlight` 组成插件链（**标记在前、查找在后**，见 §4.4） |
| 编辑器 | `components/Document/MarkdownLiveEditor.tsx` | `StateField` 增 `cm-md-mark` 装饰 + 隐藏两侧定界符；主题加 `.cm-md-mark` |
| 样式 | `frontend/src/index.css` | `.doc-md-preview .cn-md-mark`、`.cm-md-mark`、`--cn-md-mark-bg`（浅 / 深各一套） |
| 配色 | `frontend/src/index.css` `:root` + 深色主题块 | `--cn-md-mark-bg: #fff3b8`（浅）/ `rgba(250, 204, 21, 0.28)`（深）→ 用 `--cn-mix-*` 兜底见 D3 |

### 7. 测试清单

**判定层（纯函数单测）**：`markSyntax.test.ts` —— 基本区间 / 多段 / 边界 `===` / 未闭合 / 空内容 / 行内代码 / 围栏代码块 / 跨行不解析。

**前端组件**：

- `MarkdownPreview.test.tsx`：渲染 `<mark class="cn-md-mark">`；代码块与行内代码不包裹；与查找命中同时存在时只有一层可见底色。
- `MarkdownLiveEditor.test.tsx`：光标离开渲染高亮 + 隐藏 `==`；光标进入还原源码；输入中途不崩。

**接口层 / 导出**：`tests/test_document_export_fidelity.py` —— `parse_inline` 产出 `INLINE_MARK`；边界（`===` / 空白 / 未闭合 / 行内代码）；`plain_text` 不含 `==`；docx run 带 `highlight_color`；pdf RML 含 `backColor`。

**e2e**：`frontend/tests/e2e/critical/document-mark-syntax.spec.ts` —— 正文含 `==重点==` 时查看态出现高亮 mark，导出 docx 下载成功（不校验二进制内容，避免脆弱断言）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `markSyntax.ts` 单解析 + 查看态渲染 + 样式（含与查找共存的优先级） | 低 |
| **P1** | 实时编辑器装饰（隐藏标记 / 光标还原） | 中（CodeMirror 装饰边界） |
| **P2** | docx / pdf 导出同步 + `_plain_inline` 剥离 + 帮助文档说明语义变化 | 中（导出回归面广） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 语法选型 | `==text==` 行内标记 | Obsidian / Typora 等事实标准；行内语法不动块模型 | ① callout `> [!note]`：块级，属 ADR 0178 块模型范畴；② `<mark>` 原始 HTML：`react-markdown` 不渲染，且会开 XSS 面 | `markSyntax.ts` |
| D2 | 解析放哪 | 新增 `markSyntax.ts` 作唯一来源，三端共用 | 现状已有「同一词法两处消费」的先例（`codeHighlight.ts`），复制正则必然漂移 | 各端各写正则（三份实现、三份测试，边界一定不一致） | `markSyntax.ts` |
| D3 | 配色档位 | 浅色 `#fff3b8`、深色 `rgba(250,204,21,0.28)`，注册进 `MIX_REGISTRY` 以便 Chrome 81 有 `--cn-mix-*` 兜底 | 与 `--cn-code-*` 同口径：只加变量不加选择器分支；Chrome 81 不支持 `color-mix`，必须有静态兜底 | ① 直接用 `#fff3b8` 双主题通用：深色主题下刺眼；② 每套主题各配一色：维护成本翻倍（DESIGN_SYSTEM 明确不采用） | `index.css`、`themeMix.ts` |
| D4 | 编辑器表现 | 与加粗 / 斜体一致：光标离开渲染、进入还原源码 | 复用既有 `EMPHASIS_CLASS` / `MARK_NAMES` 机制，用户已有肌肉记忆 | 始终渲染（光标进入后无法编辑标记本身） | `MarkdownLiveEditor.tsx` |
| D5 | 导出视觉 | docx = Word 原生高亮（YELLOW）；pdf = `backColor` 与预览同色 | Word 原生高亮在灰度打印 / 主题切换下都保留；底纹（shd）在部分查看器不显示 | 两者都用底纹：Publisher / WPS 渲染差异大 | `docx.py`、`pdf.py` |
| D6 | 与查找高亮冲突 | 查找优先：DOM 为 `cn-md-mark > cn-md-hit`（标记在外、查找在内），内层底色绘在上层 | 查找是临时态（用户正在定位），标记是持久内容；双底色会糊成一块。用绘制顺序而不是透明规则，少一条 CSS 就少一处隐性耦合 | 双底色叠加（视觉不可辨） / 查找时隐藏标记（内容闪断） | `MarkdownPreview.tsx`、`index.css` |
| D7 | 是否新增依赖 | 否，零依赖 | H96：新增依赖须动态加载 + 单列预算；本语法 30 行足矣 | 引 `remark-mark` 类插件（多包、边界不可控） | `package.json` 零 diff |
| D8 | 未闭合 `==` 的处理 | 保持原文，不吞字符 | 流式输入在中途必然出现未闭合；吞掉会导致光标处的文字「凭空消失」 | 吃到行尾（用户输入 `==` 时后面正文被隐藏） | `markSyntax.ts` |

门禁：本表无「待定」；配色（D3）需评审时确认色值。

## Consequences

- **正向**：正文获得「高亮」这一可保存语义，且预览 / 编辑器 / 导出三端一致；解析单点，后续若要支持 `^sup^` 等扩展只需在同一模块加分支。
- **负向**：**语义变化**——存量文档里原本显示为字面 `==x==` 的文本会变成高亮；换个 Markdown 工具打开仍是字面量（这是所有非标准扩展的固有权衡）。
- **风险与缓解**：导出面广（docx / pdf 两条链）→ P2 单独一期，用 `tests/test_documents_export_markdown.py` 把 `parse_inline` / 纯文本还原 / docx run / pdf span 四点钉死；语义变化 → CHANGELOG + 帮助文档明确说明。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 行内语法扩展 | `markSyntax.ts` | 与 `codeHighlight` 同级的「单一词法模块」范式 | 本 ADR D2 |
| 导出渲染注册 | `services/export/*` | 高亮是 `InlineSpan` 的一种 kind，不新增渲染入口 | ADR 0188 |
| 主题配色 | `--cn-md-mark-bg` | 只加变量，不按主题写选择器分支 | ADR 0031 / DESIGN_SYSTEM |
| Chrome 81 兜底 | `MIX_REGISTRY` | `color-mix` 必须配 `--cn-mix-*` 静态兜底 | ADR 0026 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/components/Document/markSyntax.ts`、`frontend/src/components/Document/MarkdownPreview.tsx`、`frontend/src/index.css` | `frontend/src/components/Document/markSyntax.test.ts`、`frontend/src/components/Document/MarkdownPreview.test.tsx` | `b7c6c04d` |
| P1 | 已落地 | `frontend/src/components/Document/MarkdownLiveEditor.tsx` | `frontend/src/components/Document/MarkdownLiveEditor.test.tsx` | `b7c6c04d` |
| P2 | 已落地 | `src/cndb/plugins/documents/services/export/markdown_blocks.py`、`src/cndb/plugins/documents/services/export/docx.py`、`src/cndb/plugins/documents/services/export/pdf.py` | `tests/test_document_export_fidelity.py`（本期在此文件补 4 例，不另建文件） | `86bf076b` |

## 交接（会话结束更新）

- 当前阶段：P0-P2 全部落地（Status: Implemented），等提交与人工复核
- 已完成：`markSyntax.ts` 单解析 + 查看态 rehype 插件 + 编辑器 `cm-md-mark` 装饰 + docx `highlight_color` / pdf `backColor` 导出 + 样式变量；测试补 `markSyntax.test.ts` 17 例、预览 5 例、编辑器 5 例、导出 4 例、e2e 1 条
- 下一步：人工复核 D3 配色（`#fff3b8` / `rgba(250,204,21,.28)`）；确认后可推送
- 已知坑：`react-markdown` 不渲染原始 HTML（必须走插件）；`_plain_inline` 若漏剥离 `==`，导出会出现字面量；CodeMirror 块级装饰只能由 `StateField` 下发；插件顺序必须是「标记先、查找后」（ADR D6），否则 DOM 方向相反、查找底色会被标记盖住
- 最近一次全绿：`make go` + 前端 331 文件 4281 例 + 导出五套用例 @ `b7c6c04d`（2026-12-08）
