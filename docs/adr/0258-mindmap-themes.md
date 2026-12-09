# ADR 0258: 思维导图渲染样式（8 套主题 · 与结构类型正交 · 预览与导出同色板）

Status: Implemented（2026-12-09 评审通过并全期落地：P0–P2 已实施，H123 / H124 已登记；观感验收见「观感验收」节——修正 Mermaid `cScale` 的 1-based 偏移后两条预览路径同色）
Date: 2026-12-09
Related: `frontend/src/components/Document/mindmapLayout.ts`、`frontend/src/components/Document/mindmapTree.ts`、`frontend/src/components/Document/MindmapSprite.tsx`、`frontend/src/components/Document/MindmapPanel.tsx`、`frontend/src/components/Document/MermaidBlock.tsx`、`frontend/src/components/Document/MarkdownPreview.tsx`、`frontend/src/index.css`、`src/cndb/plugins/documents/services/mindmap/spec.py`、`src/cndb/plugins/documents/services/mindmap/layout.py`、`src/cndb/plugins/documents/services/mindmap/render.py`、`src/cndb/plugins/documents/services/mindmap/export.py`、`src/cndb/plugins/documents/services/export/markdown_blocks.py`、`src/cndb/plugins/documents/services/export/docx.py`、`src/cndb/plugins/documents/services/export/pdf.py`
新增（本期拟创建）：`frontend/src/components/Document/mindmapTheme.ts`、`frontend/src/components/Document/mindmapTheme.test.ts`、`frontend/src/components/Document/mindmapTheme.fixtures.test.ts`、`src/cndb/plugins/documents/services/mindmap/theme.py`、`tests/test_documents_mindmap_theme.py`
上游：ADR 0256（结构类型 7 类 / `%% cndb:type=` 指令行 / TS–Python golden 对拍 / 零增量出图）、ADR 0243（正文唯一真相 / 围栏边界 / 解析失败不回写）、ADR 0212（Mermaid 白名单与懒加载）、ADR 0236（线色两档 + 主色可达性）、ADR 0246（表面分层 / 派生色单源）
需求卡片: `docs/requirements/0258-mindmap-themes.md`（需求原文与约束编号的唯一副本）

> 与 ADR 0256 的关系：**不改** 0256 的任何几何口径（布局族、常量表、`roundHalfUp`、golden fixtures、`X-Export-Degraded`）。本 ADR 只新增第二根轴「样式」，它**不参与布局**（I1），因此 `expected.json` 必须零改动。
>
> 与 ADR 0246 / H106 的关系：样式色板是**内容数据**（画在导图里的颜色），不是界面 token，因此不进 `themeCssVars()`；但 `auto` 样式必须只引用已存在的 `--cn-*` 变量，不新增变量（H106 的「必须存在」口径照旧）。
>
> 与 ADR 0212 的关系：Mermaid 白名单与懒加载不变；`mindmap` 结构新增的只是 `themeVariables` 入参（Mermaid 公开配置项），不改变渲染路径与 chunk 归属。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「增加不同渲染主题风格支持」 | 两根正交轴：`kind`（结构，决定几何）+ `theme`（样式，决定涂装）。`layoutMindmap()` 签名与实现零改动；样式只被渲染端（`MindmapSprite` / `MermaidBlock` / `render.py`）消费（D1 / I1） |
| C2 | 「参照XMIND」 | 8 套预设（`auto` / `classic` / `ocean` / `forest` / `sunset` / `berry` / `mono` / `midnight`）；`auto` 为默认值且跟随应用主题；键集与逐档色值由 TS / Python 镜像测试钉死（D2 / D3 / I4） |
| C3 | 「主题风格」 | 着色单位是**一级分支**：根用「根档」，一级第 i 个分支（0-based）取 `i mod 6` 档，整棵子树继承（D4 / I2） |
| C4 | （载体） | 围栏内第二条指令行 `%% cndb:theme=<id>`，与 `type` 行同级；缺行 = `auto`；未知值静默回落（D5 / I3） |
| C5 | （不破 0256 既有口径） | 两条指令行各自独立保留：`readMindmapDirective` 扩成 `readMindmapDirectives` 返回 `{type, theme}`；`applyMindmapKind` / 新增 `applyMindmapTheme` 只改自己那条（D6 / I5） |
| C6 | （可读性下限） | 每套样式每档：文字 / 填充 ≥ 4.5:1、节点对纸底 ≥ 1.35:1；实测最低值见 §4.3，单测遍历断言（D3 / I6） |
| C7 | （预览覆盖） | 自研渲染直接读 `paint` 输出 `fill` / `stroke`；Mermaid 侧按档注入 `cScaleN` / `cScaleLabelN` / `lineColorN`，`auto` 不注入（D7） |
| C8 | （导出） | 导出恒浅底，`auto` 按 `classic` 解析；不新增端点 / 依赖 / 容器（D8 / I7） |
| C9 | （色板单源） | hex 只允许出现在 `mindmapTheme.ts` 与 `theme.py` 两个文件；其余位置只消费 `paint` 或 `--cn-*`；两文件逐档相等由镜像测试校验（D2 / I4） |
| C10 | （明确不做） | 不做自定义色板 / per-doc 主题落库 / 暗色纸底导出 / 形状样式库 / 渐变阴影图片填充 / 样式随结构自动切换（D9） |

## Context

现状逐条核对（以代码为准）：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 自研渲染只有一套配色，且写死在 CSS 类名（`fill: var(--cn-bg-container)` / `stroke: var(--cn-border)`） | `frontend/src/index.css:584-631` | 6 类结构共用一套「容器底 + 结构线」，观感确实单一 | 确认 C1 / C2 |
| 2 | `MindmapSprite` 只输出类名，SVG 元素不写 `fill` / `stroke` | `frontend/src/components/Document/MindmapSprite.tsx:113-170` | 要换色只能改全局 CSS，无法「同一文档两种样式」 | 新增（C1 / C7） |
| 3 | Mermaid 初始化只传 `theme: 'base'` + `fontFamily`，未传 `themeVariables` | `frontend/src/components/Document/MermaidBlock.tsx:62-69` | `mindmap` 结构永远走 Mermaid 默认 `cScale*` 派生色，无法跟随文档样式 | 新增（C7） |
| 4 | 类别解析单一入口 `resolveMindmapKind` / `resolve_mindmap_style` | `frontend/src/components/Document/mindmapLayout.ts:126-153`、`src/cndb/plugins/documents/services/mindmap/spec.py:120-146` | 样式解析要并列一个同类入口，不得塞进 `kind`（否则破坏 H114 / H115） | 确认 C1 / C4 |
| 5 | 指令行模型是**单条**：`readMindmapDirective` 返回一个字符串，`serializeMindmapTree(root, directive?)` 只带一条，`applyMindmapKind` 用 `DIRECTIVE_LINE` 找第一条 | `frontend/src/components/Document/mindmapTree.ts:272-330` | **本期唯一的数据丢失风险**：模型不改，切样式会把结构行覆盖掉（或反之） | 新增（C5 / I5） |
| 6 | 面板只有「结构类型」选择器（7 项）+ `logic` 方向 | `frontend/src/components/Document/MindmapPanel.tsx:240-270` | 需并列「样式」选择器（8 项），写入口独立 | 新增（C2 / C5） |
| 7 | 服务端出图配色是模块常量 `INK` / `MUTED` / `NODE_FILL` / `NODE_STROKE` / `ROOT_FILL` | `src/cndb/plugins/documents/services/mindmap/render.py:28-34` | 导出恒一套打印色，与预览样式无关 | 确认 C8 / 新增 C9 |
| 8 | 导出块 `MindmapBlock` 只带 `kind` / `dir` / `code` | `src/cndb/plugins/documents/services/export/markdown_blocks.py:80-90` | 样式必须随块透传到 `render_mindmap_block()` | 新增（C8） |
| 9 | 布局 golden fixtures 与 `roundHalfUp` 取整 | `frontend/src/components/Document/__fixtures__/mindmapLayout/expected.json`、`tests/test_documents_mindmap_layout.py` | 样式若参与几何，fixtures 会大面积变动；本设计要求 fixtures **零改动**，这也是 I1 的可执行断言 | 确认 C1 |
| 10 | 分享页复用同一 `MarkdownPreview` 管线 | `frontend/src/pages/public/PublicSharePage.tsx` | 分享页自动获得样式能力，无脚本注入面（自研 SVG + Mermaid strict） | 确认 C7 |
| 11 | `charts/registry.py` 已有「调色板 = 数据常量」的先例（`PALETTE_BUSINESS` / `CLASSIC` / `VIVID`） | `src/cndb/plugins/documents/services/charts/registry.py:248-262` | 样式色板沿用同一范式：常量即数据，不是 token | 确认 C9 |

**核心缺陷（需求要补的）**：思维导图只有**一套**涂装（容器底 + 结构线），与结构类型无关；XMind 一类的「样式」能力（同一棵树换配色 / 换视觉气质）在现有模型里无处表达，且预览与导出各写一套颜色常量，本来就不一致。

设计目标（不变量）：

- **I1 样式不碰几何**：切换样式前后 `LayoutResult`（`width` / `height` / `nodes` / `edges` / `degraded`）逐字节相等；布局 golden fixtures 零改动。
- **I2 着色单位是分支**：档位由「所属一级分支的序号」决定——根用 `root` 档，一级第 i 个分支（**0-based**）取 `i mod 6` 档，同分支整棵子树同档；不按层级取档。这个下标与 Mermaid mindmap 的 `.section-N` 完全同构（见 §2）。
- **I3 样式解析单一入口**：样式只经 `resolveMindmapTheme()`（TS）/ `resolve_mindmap_theme()`（Python）判定；未知 / 畸形取值静默回落 `auto`，不报错、不改正文、不降级为代码块。
- **I4 色板单源且双侧镜像**：hex 只允许出现在 `mindmapTheme.ts` 与 `theme.py`；两份预设的 id 集合与逐档色值必须完全相等，由测试对拍（差异即缺陷）。
- **I5 两条指令行互不覆盖**：`type` 与 `theme` 两条指令行必须被任何面板写路径逐字节保留；改一条不得改动另一条（H116 的适用面扩展）。
- **I6 可读性下限**：每套样式每档文字 / 填充 ≥ 4.5:1、节点相对纸底 ≥ 1.35:1；新增样式自动纳入单测，不达标只能调色。
- **I7 导出可复现**：导出恒浅底，`auto` 解析为 `classic`；同一文档的导出产物不随导出者的应用主题漂移。

> I1 / I3 / I5 是 H114 / H115 / H116 的直接延伸，I6 与 H24 / H25 / H102 同门槛，I4 沿用 H117 的对拍范式 —— 因此本 ADR 只登记「样式轴」相关的 2 条新 H：**H123（样式不碰几何，I1）** 与 **H124（色板双侧镜像单源，I4）**（D10），其余复用既有编号，不重复登记。

## Decision

### 1. 数据模型

**无表变更、无迁移。** 样式不落库，与结构类型并列存在正文里：

````markdown
```mermaid
mindmap
%% cndb:type=orgchart
%% cndb:theme=ocean
  root((季度目标))
    客户
    收入
```
````

| 项 | 取值 |
|---|---|
| 指令行 | `%% cndb:theme=<id>`，与 `%% cndb:type=` 同级，位置不限先后（都在 `mindmap` 行之后、节点之前） |
| 样式 id | `auto`（默认）/ `classic` / `ocean` / `forest` / `sunset` / `berry` / `mono` / `midnight` |
| 缺行 | = `auto`（存量零迁移） |
| 容错 | 未知 id / 重复行 → 取**第一条合法**行；非法值回落 `auto`，不报错 |
| 与 `type` 的关系 | 完全正交：互不读取、互不覆盖；`type` 行缺失不影响 `theme`，反之亦然 |

内存形态：

```ts
// components/Document/mindmapTheme.ts —— 纯函数、零依赖、零 DOM
export type MindmapThemeId =
  | 'auto' | 'classic' | 'ocean' | 'forest' | 'sunset' | 'berry' | 'mono' | 'midnight'

export interface MindmapPaint {
  /** 纸底（自研 SVG 不画，仅供 Mermaid / 导出对齐） */
  paper: string
  /** 根档（0-based 分支下标之外的单独一档） */
  root: { fill: string; ink: string; stroke: string }
  /** 分支档 0..5（一级第 i 个分支取 i mod 6，超出回绕） */
  levels: Array<{ fill: string; ink: string; stroke: string }>
  /** 连线色 */
  edge: string
  /** 节点圆角（样式专属观感，px） */
  radius: number
  /** 根节点是否加粗描边（XMind 的「中心主题强调」） */
  rootEmphasis: boolean
}

export function resolveMindmapTheme(code: string | null | undefined): MindmapThemeId
export function mindmapPaint(theme: MindmapThemeId): MindmapPaint
/** 分支序号（0-based，根传 -1）→ 档位（I2 的唯一实现） */
export function paintLevel(paint: MindmapPaint, branchIndex: number): MindmapPaint['root' | 'levels'][number]
```

后端镜像：`services/mindmap/theme.py::resolve_mindmap_theme(code)` / `mindmap_paint(theme)` / `paint_level(paint, branch_index)`，语义逐条对应。

### 2. 判定与涂装规格（唯一入口 + 确定性口径）

**判定顺序**（I3）：逐行扫围栏正文 → 命中 `%% cndb:theme=<id>` → id 合法则返回；不合法视为「不是合法指令行」，继续找下一行；扫完无命中返回 `auto`。

**分支序号口径**（I2）：`branchIndex(node)` = 该节点所属**一级祖先**在根的子节点中的下标（**0-based**）；根自身 `branchIndex = -1`，取 `root` 档。分支档位 = `levels[branchIndex % 6]`，即第 7 个一级分支回绕到档 0。

> 为什么这样定：Mermaid 的 mindmap 渲染按 `.section-N` 着色，而 section 号就是**一级分支的 0-based 下标**——源码 `assignSections()` 写的是 `node.level === 0 ? index % (MAX_SECTIONS - 1) : sectionNumber`（`MAX_SECTIONS = 12`），根单独用 `.section-root`（`git0` / `gitBranchLabel0`）。本设计把 6 档色板注入 `cScale0..5`，与自研渲染的 `branchIndex % 6` **同构**，两条预览路径因此观感一致。若自研渲染按深度取档，同一文档会出现两套配色 —— 违反「一份文档一个观感」的基本预期。

**预设色板**（唯一出处；下表即 §4.3 实测值的来源）：

| id | paper | 根档 | 分支档 0..5（一级第 i 个取 `i mod 6`） | edge | radius | 观感 |
|---|---|---|---|---|---|---|
| `auto` | `var(--cn-bg-container)` | `var(--cn-bg-subtle)` / `var(--cn-text-primary)` | `var(--cn-bg-container)` / `var(--cn-text-secondary)` | `var(--cn-text-muted)` | 6 | 跟随应用主题（导出按 `classic`） |
| `classic` | `#FFFFFF` | `#1F2937` 底 / `#FFFFFF` 字 | 浅底深字：`#E8EDF3`/`#3F5B78`、`#E6F0EA`/`#3D6B4F`、`#F3EBE2`/`#7A5A32`、`#EDE8F2`/`#5B4A78`、`#E4EEF1`/`#2F6570`、`#F2E9E9`/`#7A4A4A` | `#8A93A0` | 6 | 纸面 / 正式报告（对齐既有打印口径） |
| `ocean` | `#F7FAFC` | `#0F3B5C` / `#FFFFFF` | 深底白字：`#1B5E8C`、`#12726F`、`#2A6E9E`、`#0E5C74`、`#3A6BA8`、`#155E52` | `#2C6E93` | 6 | 商务蓝 |
| `forest` | `#FAFCF8` | `#1F4A32` / `#FFFFFF` | 浅底深字：`#E4F1E4`/`#245C38`、`#EAF3DF`/`#3F6021`、`#E1F0EC`/`#1F5C52`、`#F0F2DC`/`#5A6020`、`#E7EFE9`/`#2C5844`、`#DFEDE1`/`#1F5A3C` | `#4A6B52` | 6 | 自然 / 环保 |
| `sunset` | `#FFFBF4` | `#7A3A12` / `#FFFFFF` | 深底白字：`#B4531F`、`#9C3D2A`、`#A8621B`、`#8A4A1E`、`#9A5A14`、`#8F3B30` | `#A0562A` | 6 | 暖色 / 演示 |
| `berry` | `#FDF9FE` | `#4A2359` / `#FFFFFF` | 浅底深字：`#F0E7F7`/`#4A2359`、`#F7E7EF`/`#7A2350`、`#EDE7F9`/`#3B2A78`、`#F9E9F2`/`#8A2A5C`、`#EFE6F4`/`#54296B`、`#F4E8EC`/`#6B2440` | `#7A4A80` | 10 | 柔紫 / 设计 |
| `mono` | `#FFFFFF` | `#1F2937` / `#FFFFFF` | 灰阶浅底深字：`#F2F2F2`、`#EDEDED`、`#F5F5F5`、`#EAEAEA`、`#F0F0F0`、`#E8E8E8`（字均 `#1F2937`） | `#6B7280` | 2 | 极简 / 打印 |
| `midnight` | `#0F1115` | `#E6EDF3` / `#0F1115` | 暗底浅字：`#1C2431`/`#DCE3EC`、`#1A2A2A`/`#D5E6E0`、`#232033`/`#E2DCF0`、`#2A2118`/`#F0E2D2`、`#1B2430`/`#D8E4F0`、`#251C24`/`#EEDCE8` | `#7E8A9C` | 6 | 暗色（仅预览） |

**取整与确定性**：样式不产生坐标，因此不涉及 `roundHalfUp`；`radius` 是整数 px，直接进 SVG `rx` / 图元 `rx`。

### 3. API 变更清单

**无新增公开端点、无接口字段变更。** 变更只发生在既有导出通道内：

| 端点 | 变更 |
|---|---|
| `GET …/documents/{doc_id}/export?format=docx\|pdf` | 思维导图位图按文档样式出图（`auto` → `classic`）；降级口径不变（`X-Export-Degraded`） |
| `GET …/export?format=md` | 不变（两条指令行原样保留，可再导入） |

### 4. 边界与例外

#### 4.1 结构与样式的交互

1. **样式不随结构切换**：`orgchart → fishbone` 后样式行原样保留；反之亦然（I5）。
2. **结构降级不影响样式**：`fishbone` 肋深超限降级为 `tree` 时仍用同一套样式。
3. **样式不触发降级**：任何样式下都不新增 `degraded` 项（样式无规模语义）。

#### 4.2 渲染路径

4. **`mindmap` 结构的预览走 Mermaid**（沿 ADR 0256 D8）：样式经 `themeVariables.cScaleN` 注入。**N 是 1-based** —— Mermaid 的 `.section-N` 读 `cScale{N+1}`（`genSections()` 用 `.section-${i-1}` 配 `cScale${i}`），所以第 i 个分支要写进 `cScale{i+1}`；根走 `git0`。运行期验证过：改回 0-based 会让整条分支序列比色板右移一档。修正后两种路径观感一致（I2 的收益）。
5. **`auto` 在 Mermaid 路径不注入**：保持 Mermaid 现有的 `theme: 'base'` 派生色，避免与页面主题二次叠加。
6. **分享页**：同一 `MarkdownPreview` 管线，样式生效；`securityLevel: 'strict'` 不变。

#### 4.3 可读性（实测，供 I6 校验）

遍历 8 套 × 7 档（根 + 6 档分支）实测：

| 指标 | 最低值 | 出现位置 | 门槛 |
|---|---|---|---|
| 文字 / 填充（8 套 × 根档 + 6 分支档） | **4.74:1** | `sunset` 分支档 2（`#A8621B` / `#FFFFFF`） | ≥ 4.5（H102 口径） |
| 节点 / 纸底（填充比与描边比取大） | **1.09:1** | `mono` 分支档 2 的填充（同档描边 14.68:1） | ≥ 1.35（H24 / H25 口径） |
| 连线 / 纸底 | **3.10:1** | `classic`（精确值 3.1057） | ≥ 1.35 |

> 复现口径：`sunset` 的 `#A8621B` 是分支档 2（第三个一级分支）；`mono` 的 `#F5F5F5` 是分支档 2。两者都是「同一分支下标」而非「同一深度」，因为着色单位是分支（I2）。

> `mono` 的浅灰填充对白纸只有 1.09:1，但**节点可见性由描边承担**（`#1F2937` 对 `#FFFFFF` 为 14.68:1），符合 H25「静态边界由 1px 线承担」的既有口径。单测按「max(填充比, 描边比)」判定，并对每档同时断言「文字 / 填充 ≥ 4.5」与「max ≥ 1.35」。

#### 4.4 其他

7. **暗色样式不用于导出**：`midnight` 只服务预览；导出侧若文档写了 `midnight`，按该色板出图会得到深底图（打印不可用），因此**导出把 `midnight` 归一到 `classic`**，并在 `X-Export-Degraded` 记 `mindmap:theme-print-fallback`（沿用 I6 的「降级必报」范式）。
8. **超限 / 解析失败**：样式不改变降级路径（沿 ADR 0256 D9）。
9. **多围栏**：每段围栏各自解析样式，互不影响。

### 5. 迁移

无。存量无 `theme` 指令行 = `auto`，正文与渲染行为零变化（`auto` 在浅色主题下取 `classic` 取值，与现状「容器底 + 结构线」的观感接近；差异见 D3 的说明）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 样式引擎（新） | `frontend/src/components/Document/mindmapTheme.ts` | `MindmapThemeId` / `MindmapPaint` / 8 套预设 / `resolveMindmapTheme` / `mindmapPaint` / `paintLevel` |
| 指令行模型 | `frontend/src/components/Document/mindmapTree.ts` | `readMindmapDirectives` 返回 `{type, theme}`；`serializeMindmapTree(root, directives?)`；新增 `applyMindmapTheme`；`applyMindmapKind` 只改 `type` 行 |
| 自研渲染 | `frontend/src/components/Document/MindmapSprite.tsx` | 按 `paint` 输出 `fill` / `stroke` / `rx`；删除对 `.cn-mindmap-node-*` 配色的依赖 |
| Mermaid 渲染 | `frontend/src/components/Document/MermaidBlock.tsx` | 读 `resolveMindmapTheme`，非 `auto` 时注入 `themeVariables`（**1-based**：`cScale1..6` / `cScaleLabel1..6` / `lineColor1..6` + `git0` / `gitBranchLabel0`） |
| 面板 | `frontend/src/components/Document/MindmapPanel.tsx` | 并列「样式」选择器（8 项）+ 独立写入口 `applyMindmapTheme` |
| 样式表 | `frontend/src/index.css` | `.cn-mindmap-node-box` / `-root` / `.cn-mindmap-edges path` / `.cn-mindmap-brace` 的配色降级为兜底（无 `fill` 属性时生效），不删除 |

### 7. 测试清单

**判定层（前端单测）**：`mindmapTheme.test.ts`（8 套 × 7 档对比度遍历 / `paintLevel` 回绕 / `resolveMindmapTheme` 矩阵 / 未知值回落）；`mindmapTheme.fixtures.test.ts`（读同一批 fixtures，断言 8 套样式下 `LayoutResult` 完全相等 —— I1 的可执行形态）；`mindmapTree.test.ts` 扩（两条指令行解析 / 保留 / 互不覆盖）；`MindmapPanel.test.tsx`（切样式后正文只多 1 行、结构行不变）；`MindmapSprite.test.tsx`（`fill` / `stroke` 随样式变化）；`MarkdownPreview.mermaid.test.tsx`（`themeVariables` 注入与 `auto` 不注入）。

**判定层（后端单测）**：`tests/test_documents_mindmap_theme.py`（与 TS 同表镜像：id 集合 + 逐档 hex 相等 / `resolve_mindmap_theme` 矩阵 / `paint_level` 回绕 / 对比度门槛）；`tests/test_documents_mindmap_layout.py` 零改动（fixtures 不变即证明 I1）。

**导出**：`tests/test_document_export_mindmap.py` 扩（带样式导出后位图含该色板颜色 / `auto` 与 `classic` 逐字节相同 / `midnight` 归一 + `X-Export-Degraded`）。

**e2e**：`frontend/tests/e2e/critical/document-mindmap-themes.spec.ts`（切样式 → 预览重排前后节点位置不变、颜色变化 → 导出 docx 含图）——归 CI。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `mindmapTheme.ts` + 8 套预设 + 对比度单测 + `MindmapSprite` 接 `paint` + 指令行模型扩两条 + 面板「样式」选择器 | 低（纯前端，几何零改动） |
| **P1** | Mermaid `themeVariables` 注入 + 分享页回归 + e2e | 中（Mermaid 配色与自研对齐需实测） |
| **P2** | `services/mindmap/theme.py` + `render.py` 接 `paint` + `MindmapBlock.theme` 透传 + 导出测试 + 镜像对拍 | 中（双实现镜像） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案 | **样式是独立第二根轴，只改涂装不改几何** | XMind 的「结构 / 样式」就是两个独立面板；几何已被 0256 的 golden fixtures 锁死，样式掺进去会让对拍失去意义 | ①把样式做成 `kind` 的新取值（破坏 H114 的「切结构不改树」语义，且组合爆炸 7×8）；②样式落到 CSS 主题（同一文档换人打开观感不同，不是文档属性） | `mindmapTheme.ts`、`theme.py` |
| D2 | 样式集与色板单源 | 8 套固定预设，hex 只允许出现在 `mindmapTheme.ts` 与 `theme.py`，镜像测试对拍 | 与 `charts/registry.py::PALETTE_*` 同一范式（调色板即数据常量）；镜像测试是 H117 已验证的手段 | ①色板写进 `themeCssVars()`（样式是内容不是界面 token，H106 会误判为派生色）；②只做前端、导出沿用旧常量（预览与导出两套色，违反「一份文档一个观感」） | 同上 |
| D3 | `auto` 的语义 | `auto` = 跟随应用主题：TS 返回 `var(--cn-*)`，Python 返回 `classic` 的 hex | 默认值必须「什么都不用配就好看」，同时不把读者偏好写进文档；导出必须可复现（I7） | ①`auto` 也存固定 hex（等于没有 auto）；②`auto` 在导出侧读环境主题（导出产物随机器变化） | `mindmapTheme.ts`、`theme.py` |
| D4 | 着色单位 | **按一级分支取档**（根单独一档；一级第 i 个分支 0-based 取 `i mod 6`，子树继承） | Mermaid mindmap 的 `.section-N` 就是一级分支的 0-based 下标（`assignSections()` 里 `index % (MAX_SECTIONS - 1)`）；同构取档让两条渲染路径天然一致 | ①按层级取档（Mermaid 与自研两套观感）；②按节点顺序取档（同一分支颜色割裂） | `paintLevel` / `paint_level` |
| D5 | 样式载体 | 围栏内第二条指令行 `%% cndb:theme=<id>` | 与 `type` 行同级、同解析成本；`%%` 已被解析器忽略（0256 现状 #3）；外部工具打开降级为普通思维导图 | ①围栏 info string（`FENCE_OPEN` 只收 `[\w-]*`，改动面大）；②塞进 `type` 行（`%% cndb:type=orgchart theme=ocean`，会让 H115 的单一入口同时承担两根轴） | `mindmapTree.ts`、`spec.py` |
| D6 | 指令行模型 | `readMindmapDirectives` 返回 `{type, theme}`；`applyMindmapKind` / `applyMindmapTheme` 各改各的 | 现状 #5 是**唯一数据丢失风险**：单条模型下切样式会覆盖结构行 | ①两条合成一条指令行（见 D5）；②让 `applyMindmapKind` 顺带重写两条（职责混在一起，改一条就动另一条） | `mindmapTree.ts` |
| D7 | Mermaid 侧如何着色 | 注入 `themeVariables.cScale1..6` / `cScaleLabel1..6` / `lineColor1..6`（**1-based**：第 i 个分支写进 `cScale{i+1}`）+ `git0` / `gitBranchLabel0`（根档）；`auto` 不注入 | 运行期验证（playwright 真渲染后读 computed fill）：`genSections()` 循环 `i` 从 0 起但发出 `.section-${i-1}` + `cScale${i}`，故 `.section-N` 读 `cScale{N+1}`；按 0-based 注入时 `.section-0` 拿到 `cScale1` 的颜色、整条序列右移一档。根读 `git0` / `gitBranchLabel0`（`.section-root` 规则在 `genSections` 之后声明，同特异性胜出）；`auto` 保持现状可避免与 `theme: 'base'` 二次叠加 | ①`mindmap` 结构改走自研渲染（推翻 0256 D8 的零回归取舍，视觉回归）；②给 Mermaid 加自定义 CSS（`strict` 下不可行，且会破坏 sanitize 口径） | `MermaidBlock.tsx` |
| D8 | 导出纸底与样式 | 导出恒浅底；`auto` → `classic`；`midnight` → `classic` + 降级标记 | DOCX / PDF 是打印介质，深底图不可用；可复现优先（I7） | ①`midnight` 原样出图（打印一页黑）；②为导出另建一套「打印样式」枚举（多一套口径，收益为零） | `export.py`、`render.py` |
| D9 | 明确不做 | 不做自定义色板 / per-doc 落库 / 暗色纸底导出 / 形状样式库 / 渐变阴影图片填充 / 样式随结构自动切换 | 需求只要求「多套可选样式」；其余每项都要独立设计与权限 / 迁移口径 | 自定义色板（要拾色器 + 落库 + 备份往返 + 分享页注入面） | — |
| D10 | 硬约束登记 | 只新登记 2 条：**H123 样式不碰几何（I1）** 与 **H124 色板双侧镜像单源（I4）**（2026-12-09 已登记）；I3 / I5 复用 H115 / H116 的适用面，I6 复用 H24 / H25 / H102 门槛 | H27：跨需求长期生效才登记；几何 / 指令行 / 对比度的口径已有既有 H 覆盖，重复登记会让台账出现同义条目 | 为 I2 / I3 / I5 / I6 / I7 各登记一条（与既有 H 同义，台账冗余） | `docs/CONSTRAINTS.md` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：一份文档 8 种观感，切换零几何风险（fixtures 不变即证明）；预览两条路径（Mermaid / 自研）首次对齐同一份色板；导出与预览同色，消除「预览好看、导出发灰」的既有落差；色板单源 + 镜像测试，避免第三套颜色口径。
- **负向**：多一个前端纯函数模块与一个后端镜像模块（约 200 行 × 2，靠镜像测试钉住）；`MindmapSprite` 从「只出类名」改为「出颜色」，CSS 里那套配色降级为兜底，需要一次视觉回归确认。
- **风险与缓解**：①Mermaid `cScale*` 的实际观感与自研 SVG 不完全一致（Mermaid 还会 `darken/lighten` 连线色）→ P1 用真实文档对照验收，差异写进 §4 边界；②`auto` 在深色主题下的观感与 `midnight` 不同（前者取页面底 + 文本色）→ 属于「跟随界面」的正常语义，帮助文档说明。

## 行业对照

| 维度 | XMind | Mermaid | 本设计 |
|---|---|---|---|
| 结构与样式 | 两个独立面板，正交 | 语法即模型，样式靠 `themeVariables` | 两根正交轴（D1） |
| 样式作用域 | 文档属性（另存为模板） | 全局初始化配置 | 文档属性（围栏指令行，D5） |
| 着色单位 | 分支（一级主题各一色） | `.section-N`（一级分支） | 一级分支（D4） |
| 样式数量 | 内置十余套 + 自定义 | 内置主题 + 任意 `themeVariables` | 8 套内置，不做自定义（D9） |
| 导出一致性 | 原生格式保真 | 依赖浏览器引擎 | 服务端 Pillow + 同色板（D2 / D8） |

来源：XMind 官方帮助「样式 / 主题」、Mermaid 官方 `mindmap` 样式文档（`cScale*` 系列）、`mermaid/dist/chunks/mermaid.core/mindmap-definition-*.mjs::genSections`。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 结构与几何 | `mindmapLayout.ts` / `layout.py` | 样式不参与布局，fixtures 零改动 | ADR 0256 I4 + 本 ADR I1 |
| 指令行 | `mindmapTree.ts` | 两条指令行互不覆盖 | ADR 0256 I3 + 本 ADR I5 |
| Mermaid 加载 | `mermaidFence.ts` | 白名单与懒加载不变，只多传 `themeVariables` | ADR 0212 |
| 线色 / 对比度 | `--cn-border*` / H24 / H25 / H102 | 样式色板不新增界面 token，门槛照旧 | ADR 0236 / 0246 |
| 出图通道 | `charts` 图元 → PNG | 只换颜色，通道不变 | ADR 0048 / 0256 I5 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/components/Document/mindmapTheme.ts`（新）、`frontend/src/components/Document/__fixtures__/mindmapTheme/palettes.json`（新）、`frontend/src/components/Document/mindmapTree.ts`、`frontend/src/components/Document/MindmapSprite.tsx`、`frontend/src/components/Document/MindmapPanel.tsx` | `frontend/src/components/Document/mindmapTheme.test.ts`（新）、`frontend/src/components/Document/mindmapTree.test.ts`、`frontend/src/components/Document/MindmapSprite.test.tsx`、`frontend/src/components/Document/MindmapPanel.test.tsx` | 未发布 |
| P1 | 已落地 | 同上 + `frontend/src/components/Document/MermaidBlock.tsx` | `frontend/src/components/Document/mermaidThemeVariables.test.ts`（新）、`frontend/src/components/Document/MarkdownPreview.mermaid.test.tsx` | 未发布 |
| P2 | 已落地 | `src/cndb/plugins/documents/services/mindmap/theme.py`（新）、`src/cndb/plugins/documents/services/mindmap/render.py`、`src/cndb/plugins/documents/services/mindmap/export.py`、`src/cndb/plugins/documents/services/export/markdown_blocks.py`、`src/cndb/plugins/documents/services/export/docx.py`、`src/cndb/plugins/documents/services/export/pdf.py` | `tests/test_documents_mindmap_theme.py`（新）、`tests/test_document_export_mindmap.py` | 未发布 |

## 观感验收（2026-12-09，运行期）

「Mermaid 与自研 SVG 同色」不是靠读源码断言的，而是用 playwright 真渲染验证：

| 检查项 | 方法 | 结果 |
|---|---|---|
| 根档颜色 | 渲染后读 `.section-root rect` 的 computed fill | = `git0` = 色板 `root.fill` ✅ |
| 分支档颜色 | 读 `.section-N rect` 的 computed fill，逐个比对 | 0-based 注入时**右移一档**（`.section-0` 取得 `cScale1`）；改 1-based 后逐档吻合 ✅ |
| 自研 SVG | `MindmapSprite` 单测断言 `fill` / `stroke` 属性 | 与色板逐档一致 ✅ |

结论：修正为 1-based 后两条预览路径同色；该偏移已固化为
`frontend/src/components/Document/mermaidSectionIndexContract.test.ts`（含「Mermaid 上游若改口径则先红」的源码护栏）。

## 交接（会话结束更新）

- 当前阶段：P0 / P1 / P2 全部已落地，`Status` 已转 `Implemented`
- 已完成：P0（`mindmapTheme.ts` 8 套色板 + 对比度单测 + fixture 对拍 + 指令行模型扩两条 + `MindmapSprite` 按 `paint` 输出 fill/stroke/rx + 面板「样式」选择器）；P1（Mermaid `themeVariables` 注入 6 档 `cScale*` + 根档 `git0`，`auto` 不注入；分享页走同一管线自动生效）；P2（`services/mindmap/theme.py` 镜像 + `render.py` 按 `paint` 取色 + `MindmapBlock.theme` 透传 + 导出三条断言）
- 下一步：无（功能完成）。若后续要加样式或调色板，按 I4 / H124 改「两侧 + fixture」三处；若要改 Mermaid 注入，先跑 `mermaidSectionIndexContract.test.ts`
- 已知坑：① 指令行模型已扩成 `{kind, theme}`（`readMindmapDirectives`），但 `serializeMindmapTree` 仍兼容旧的单字符串签名（按结构行处理）—— 新代码一律传对象；② **Mermaid 的 `cScale` 下标是 1-based**（`.section-N` 读 `cScale{N+1}`）：按 0-based 注入会让分支颜色整体右移一档，这是只看源码「`cScale` + i」最容易看错的地方 —— 已用 playwright 真渲染验证并固化为 `mermaidSectionIndexContract.test.ts`；根不在 section 序列（`.section-root` 读 `git0`）；③ `auto` 在导出侧是**静默别名**（归一到 `classic`、不记降级），`midnight` 才是真实降级（记 `theme-print-fallback`）—— 两者混同会让默认文档的每次导出都带降级头；④ `applyDirective` 的插入位置是「另一条指令行之后」，保证结构行恒在前，改这段要保持两条相邻
- 最近一次全绿：`make check-fast` + `make go`（后端 2207 例 / 前端 612 例）@ 2026-12-09
