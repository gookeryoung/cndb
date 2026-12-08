# ADR 0256: 思维导图多类别渲染（结构类型 7 类 · 数据唯一画法可换 · 导出出图）

Status: Implemented（2026-12-09 评审通过；P0 / P1 已实施，P2 为可选项未做）
Date: 2026-12-09
Related: `frontend/src/components/Document/mindmapTree.ts`、`frontend/src/components/Document/MindmapPanel.tsx`、`frontend/src/components/Document/MermaidBlock.tsx`、`frontend/src/components/Document/mermaidFence.ts`、`frontend/src/components/Document/MarkdownPreview.tsx`、`frontend/src/pages/documents/docMindmap.ts`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/public/PublicSharePage.tsx`、`src/cndb/plugins/documents/services/export/markdown_blocks.py`、`src/cndb/plugins/documents/services/export/images.py`、`src/cndb/plugins/documents/services/export/docx.py`、`src/cndb/plugins/documents/services/export/pdf.py`、`src/cndb/plugins/documents/services/charts/raster.py`、`src/cndb/plugins/documents/services/charts/primitives.py`、`src/cndb/plugins/documents/services/export/pdf_fonts.py`
新增（本期拟创建）：`frontend/src/components/Document/mindmapLayout.ts`、`frontend/src/components/Document/MindmapSprite.tsx`、`frontend/src/components/Document/__fixtures__/mindmapLayout/`、`src/cndb/plugins/documents/services/mindmap/spec.py`、`src/cndb/plugins/documents/services/mindmap/layout.py`、`src/cndb/plugins/documents/services/mindmap/render.py`
上游：需求 0241（思维导图 = Markdown + `mindmap` 围栏，不新增体裁）、ADR 0243（结构化编辑三条硬口径）、ADR 0212（Mermaid 白名单与懒加载）、ADR 0048（图元 → SVG / PNG 双写端）、ADR 0249（进程内出图、零容器）
需求卡片: `docs/requirements/0256-mindmap-layouts.md`（需求原文与约束编号的唯一副本）

> 与 ADR 0243 的关系：**不改** 0243 的 I1（正文唯一真相）、I2（围栏边界不可越）、I3（解析失败不回写）、I4（缩进口径）。本 ADR 只增加「同一棵树的第二种画法」与「导出出图」；0243 否决的「画布自由布局 / 第三方脑图引擎」结论不变。
>
> 与 ADR 0212 的关系：Mermaid 白名单与懒加载策略不变；`mindmap` 类别的预览仍走 Mermaid，新增类别**不加载** Mermaid（更省）。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）；需求方对三个待定口径的回答同样见卡片（类别补平衡图 / 逻辑图方向、必须出图、鱼骨降级可接受）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「多种可选类别」 | 类别枚举 7 值 + `dir` 子维度（D3）；类别只驱动布局与装饰，不触碰节点树（I1） |
| C2 | 「结构描述」 | 指令行 `%% cndb:type=<id>[ dir=lr]` 写在 `mindmap` 行之后（D2）；解析单一入口 `resolveMindmapKind()`（I2） |
| C3 | 「逻辑图（从左向右或者从上到下）」 | `logic` + `dir ∈ {lr（默认）, td, rl, bu}`；`orgchart` 固定 `td`；`balanced` 固定左右对称（D4） |
| C4 | 「平衡图」 | `balanced`：一级子节点按序交替分左右两组，组内 tidy-tree 横向展开（D4） |
| C5 | 「出图」 | 服务端把围栏渲染为 PNG 并嵌入 docx / pdf（D6）；不新增公开导出端点，位图只作为导出内嵌产物（D10） |
| C6 | （单一化程度） | 布局规格（算法 + 常量 + 取整）单一来源文档化，TS 与 Python 双实现由**同一批 golden fixtures** 对拍，容差 0（D5 / I4） |
| C7 | （零增量） | 图元 → Pillow 光栅，字体链复用 `pdf_fonts._cjk_font_candidates`；无新依赖、无新容器（D6 / I5） |
| C8 | （编辑入口） | 面板「结构类型」选择器 → `applyMindmapKind()`；`serializeMindmapTree` 回写指令行（D7 / I3） |
| C9 | （上限与降级） | 节点 ≤300 / 深度 ≤6；`fishbone` 肋深 >2 → 提示并降级 `tree`；导出降级带 `X-Export-Degraded`（D9 / I6） |
| C10 | （兼容与不做） | 无指令行 = `mindmap`，零迁移；不做时间线 / 矩阵 / DAG / 第三方引擎（D3 边界） |

## Context

现状逐条核对（以代码为准）：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 围栏定位要求**首个非空行恰为 `mindmap`** | `frontend/src/components/Document/mindmapTree.ts:67`（`locateMindmapFence`） | 指令行只能放在 `mindmap` 之后 | 确认 C2 |
| 2 | `hasMindmapFence` 用正则 `\n\s*mindmap\b` | `frontend/src/pages/documents/docMindmap.ts` | 同一约束：`mindmap` 行必须是首个声明 | 确认 C2 |
| 3 | 解析器已在任意位置跳过 `%%` 注释行 | `mindmapTree.ts:190` / `:212` | 注释行是零成本载体（无需改解析） | 确认 C2 |
| 4 | 序列化只产出 `['mindmap', …]`，无首部保留机制 | `mindmapTree.ts:272`（`serializeMindmapTree`） | **任何面板编辑都会抹掉指令行** → 必须同步改 | 新增（C8 / I3 的唯一数据丢失风险） |
| 5 | 所有面板操作先 `findNode(edit.id)` | `mindmapTree.ts:347`（`applyMindmapEdit`） | 切类别不是节点操作，不能复用 `MindmapEdit` | 新增（C8） |
| 6 | 形状（圆 / 圆角 / 方 / 六边形）已在数据里，面板无选择器 | `mindmapTree.ts:23`（`MindShape`）、`MindmapPanel.tsx:156-209` | 形状与类别正交，不合并枚举 | 确认 C1 |
| 7 | 预览渲染：Mermaid 白名单 8 类含 `mindmap`，懒加载独立 chunk | `mermaidFence.ts:19`、`MermaidBlock.tsx:86` | `mindmap` 继续走 Mermaid；新类别走自研 SVG（不加载 Mermaid） | 确认 C1 / D8 |
| 8 | 导出侧：所有围栏一律落为 `CodeBlock`（服务端无 Mermaid） | `services/export/markdown_blocks.py:486` | 「出图」必须新增块类型 + 渲染通道 | 新增（C5） |
| 9 | docx / pdf 已有站内图片插入通道（`file:<key>` → 字节） | `services/export/images.py`、`export/docx.py`、`export/pdf.py:425` | 复用插图路径，不新写图片写出 | 确认 C5 |
| 10 | 图元 → PNG 已有服务端光栅端与字体链 | `charts/raster.py:108`（`to_png`）、`charts/primitives.py`、`export/pdf_fonts.py` | 服务端出图的复用基础（Pillow + reportlab 均在依赖内） | 确认 C7 |
| 11 | 分享页复用同一 Markdown 渲染管线 | `frontend/src/pages/public/PublicSharePage.tsx` | 新类别在分享页同样出图（自研 SVG，无脚本注入面） | 确认 C1 |
| 12 | 新建骨架只写 `mindmap` 围栏 | `docMindmap.ts::createMindmapDoc` | 骨架**不强制**写指令行（缺行即默认类别），避免存量与新建两套长相 | 确认 C10 |

**核心缺陷（需求要补的）**：思维导图只有**一种**画法（Mermaid 放射），且导出时**根本不出图**（docx / pdf 里是一段 mermaid 源码）。XMind 一类的「结构」能力（同一主题树换组织结构图 / 鱼骨图 / 逻辑图 / 平衡图）在现有模型里无处表达。

设计目标（不变量）：

- **I1 类别只改画法**：切换类别前后，节点树（文本 / 形状 / 顺序 / 层级）完全相等；序列化后逐节点比对为 0 差异。
- **I2 类别解析单一入口**：只有 `resolveMindmapKind(code)` 判定类别与方向；未知 / 畸形取值静默回落 `mindmap`（不报错、不改正文、不降级成代码块）。
- **I3 指令行不丢**：任何经面板的写路径（改文本 / 增删 / 拖拽 / 升降级 / 切类别）都必须逐字节保留 `%% cndb:type=…`；解析失败一律不回写（沿 ADR 0243 I3）。
- **I4 布局规格唯一**：布局算法、常量表、取整规则只有一个出处（本 ADR §2）；TS 与 Python 两份实现由同一批 golden fixtures 对拍，**容差 0**；差异即缺陷，禁止只改一侧或放宽容差。
- **I5 零增量**：不新增 Python / npm 依赖、不新增容器、不新装字族；服务端光栅只用 Pillow 与既有 CJK 字体链。
- **I6 降级必报**：超限 / 渲染失败 / `fishbone` 肋深超限 → 预览保留源码块 + 提示，导出降级为代码块并带 `X-Export-Degraded: mindmap:<reason>`；不得静默丢内容、不得中断整篇导出。

> I1–I6 跨需求长期生效，I1–I5 已于 2026-12-09 人工确认并登记为 H114 / H115 / H116 / H117 / H118（I6「降级必报」暂不入台账：它只约束本 ADR 的渲染 / 导出路径，未跨需求复用）；本 ADR 作废删除前须先迁移仍生效的 H 条目。

## Decision

### 1. 数据模型

**无表变更、无迁移。** 类别不落库，存在正文里：

````markdown
```mermaid
mindmap
%% cndb:type=orgchart
  root((季度目标))
    客户
    收入
```
````

| 项 | 取值 |
|---|---|
| 指令行 | `%% cndb:type=<id>`，可选 `dir=<l\|r\|t\|b>` 两字母形式见下 |
| 位置 | `mindmap` 行的**下一行**（允许中间隔空行以外的任意顺序，只要在围栏内）；无指令行 = `mindmap` |
| 类别 id | `mindmap` / `balanced` / `logic` / `orgchart` / `tree` / `brace` / `fishbone` |
| 方向 | `logic` 专属：`lr`（默认）/ `td` / `rl` / `bu`；其余类别方向固定，写了也忽略 |
| 容错 | 未知 id / 未知 dir / 重复指令行 → 取**第一条合法**指令行；非法值回落默认，不报错 |

内存形态（`resolveMindmapKind` 的返回，不持久化）：

```ts
export type MindmapKind = 'mindmap' | 'balanced' | 'logic' | 'orgchart' | 'tree' | 'brace' | 'fishbone'
export type MindmapDir = 'lr' | 'td' | 'rl' | 'bu'
export interface MindmapStyle { kind: MindmapKind; dir: MindmapDir | null }
```

### 2. 判定与布局规格（唯一入口 + 确定性算法）

**入口（前端）**：

```ts
// components/Document/mindmapLayout.ts —— 纯函数、零依赖、零 DOM
export function resolveMindmapKind(code: string): MindmapStyle
export function layoutMindmap(root: MindNode, style: MindmapStyle, opts: { maxWidth: number }): LayoutResult
export interface LayoutResult {
  width: number; height: number
  nodes: Array<{ id: string; x: number; y: number; w: number; h: number; lines: string[] }>
  edges: Array<{ from: string; to: string; path: Array<[number, number]> }>   // 折线 / 曲线取点后折线化
}
```

**入口（后端）**：`services/mindmap/spec.py::resolve_mindmap_style(code)` + `layout.py::layout_mindmap(root, style, max_width)`，签名与语义逐条对应。

**确定性口径（I4 的可实现前提）**：

1. **布局与字体无关**：节点宽度由字符宽度表推算，不读字体度量 —— 全角（CJK / 全角标点）13 px，半角 7 px；`textWidth = Σ charWidth`。
2. 节点尺寸：`w = clamp(96, textWidth + 24, 240)`；`h = 20 + 18 · lines`；每行最多 `12` 个全角宽度，最多 `2` 行（超出以「…」截断，两行都截）。
3. 间距常量（单一表）：兄弟间距 24、层间距 64、根到一级 72、`balanced` 左右组间距 48、`fishbone` 肋长 120 / 肋角 60° / 子因行距 20。
4. **取整**：所有坐标先以 `roundHalfUp(x) = floor(x + 0.5)` 取整再输出整数（Python 的 `round()` 是银行家舍入，**禁止使用**）。
5. 遍历顺序：深度优先、子节点按原文顺序；同一输入必须逐字节产出同一份 `LayoutResult`。

**布局族（7 类 → 3 个算法族）**：

| 族 | 算法 | 类别 |
|---|---|---|
| tidy-tree | 后序累加叶子位置 + 父取子中点；第二遍按子树轮廓做冲突消解（不做线程优化，规模上限内足够） | `orgchart`（td，卡片节点 + 正交折线 + 顶部汇聚横线）、`logic`（lr / td / rl / bu，单向折线）、`tree`（td 居中对称）、`brace`（td + 右侧括号装饰） |
| balanced | 根居中；一级子节点按序**偶数右 / 奇数左**分组（右组先满），各组用 tidy-tree 横向展开，连线为二次贝塞尔折线化（8 段） | `balanced` |
| fishbone | 脊线水平居中；一级 = 主因（≤6，交替上下 60° 斜肋）；二级 = 子因沿肋平行排布；三级及以上不布局，只统计并触发降级（D9） | `fishbone` |

`mindmap` 族（放射）**不在此表**：预览走 Mermaid，导出走服务端放射布局（D8 明示保真缺口）。

### 3. API 变更清单

**无新增公开端点。** 变更只发生在既有导出通道内：

| 端点 | 变更 |
|---|---|
| `GET /api/v1/workspaces/{wid}/documents/{doc_id}/export?format=docx\|pdf` | 围栏若命中 mindmap（且类别 / 规模合法），改为嵌入位图；降级时在响应头追加 `X-Export-Degraded: mindmap:<reason>`（既有 200 响应，不改变状态码语义） |
| `GET …/export?format=md` | 不变（源码 + 指令行原样保留，可再导入） |

### 4. 边界与例外

1. **`mindmap` 类别预览与导出排布不一致**：Mermaid 自带布局，服务端为自研放射（D8）。口径：内容、层级、节点文本必须一致；**位置不承诺一致**；导出侧在图片下方不加说明，改由文档帮助说明。
2. **多围栏**：一篇文档可含多个 mindmap 围栏，各自独立解析与出图；任一失败只影响该围栏（I6）。
3. **无围栏 / 解析失败**：预览与导出都保持源码块（现状行为），不提示为错误。
4. **`fishbone` 超出语义**：一级主因 > 6 时按 6 个肋 + 其余并入「其它」肋（不丢内容）；肋深 > 2 层触发降级（D9）。
5. **`brace` 括号图的层级**：只装饰到第 3 层，更深层仍按 tidy-tree 排布但不加括号（避免括号重叠）。
6. **RTL / 竖排**：不做。`dir=rl` / `bu` 只翻转几何方向，文字仍横排。
7. **导出尺寸**：图宽 = 正文可用宽度；高度 > 页高 80% 时按比例缩到 80%；超长图不跨页切断。
8. **分享页**：走同一 `MarkdownPreview` → `MindmapSprite`（自研 SVG），不加载 Mermaid、不注入脚本。
9. **超出上限**：节点 > 300 或深度 > 6 → 预览提示 + 源码块；导出降级为代码块 + `X-Export-Degraded`。

### 5. 迁移

无。存量无指令行 = `mindmap`，正文与渲染行为零变化。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 布局引擎（新） | `frontend/src/components/Document/mindmapLayout.ts`（新） | `resolveMindmapKind` / `layoutMindmap` / 常量表 / `roundHalfUp` |
| 渲染器（新） | `frontend/src/components/Document/MindmapSprite.tsx`（新） | `LayoutResult` → SVG；与 `MermaidBlock` 同级 lazy chunk（H31 / H96） |
| 渲染分派 | `frontend/src/components/Document/MarkdownPreview.tsx` | mermaid 围栏先看 `resolveMindmapKind`：`mindmap` → `MermaidBlock`，其余 → `MindmapSprite` |
| 树解析 / 序列化 | `frontend/src/components/Document/mindmapTree.ts` | `locateMindmapFence` 返回 `style`；`serializeMindmapTree` 回写指令行；新增 `applyMindmapKind` |
| 面板 | `frontend/src/components/Document/MindmapPanel.tsx` | 头部「结构类型」下拉（7 项）+ `logic` 方向切换；切换走 `applyMindmapKind` |
| 新建骨架 | `frontend/src/pages/documents/docMindmap.ts` | 不改（缺指令行即默认类别） |

### 7. 测试清单

**判定层（前端单测）**：`mindmapLayout.test.ts`（7 类 × 方向矩阵、`roundHalfUp`、超限、`fishbone` 降级、golden fixtures）；`mindmapTree.test.ts` 扩（指令行解析 / 保留 / 非法值回落）；`MindmapPanel.test.tsx`（选择器切换后正文只多 1 行）；`MindmapSprite.test.tsx`（DOM 结构 + 分享页渲染无 script）。

**判定层（后端单测）**：`tests/test_documents_mindmap_layout.py`（读同一批 fixtures，逐节点坐标断言）；`tests/test_documents_mindmap_style.py`（解析矩阵与 TS 同表）。

**导出**：`tests/test_document_export_mindmap.py`（docx / pdf 含 1 张图、宽度不超正文宽、降级路径的响应头与代码块保留）。

**前端集成**：`MarkdownPreview` 分派测试（`mindmap` 仍走 Mermaid 且不渲染 `MindmapSprite`）。

**e2e**：`frontend/tests/e2e/critical/document-mindmap-layouts.spec.ts`（切换类别 → 预览重排 → 导出 docx 含图）——归 CI。

**对拍**：同一批 fixtures 由 `make go`（Python）与 `make test-frontend DIR=frontend/src/components/Document`（TS）各跑一遍；fixtures 增删只在同一提交里改两侧。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `mindmapLayout` 规格 + `orgchart`（tidy-tree）+ `MindmapSprite` + 面板选择器（2 项）+ 指令行保留 + 导出出图（orgchart + mindmap 放射）+ golden 对拍骨架 | 中（双实现首次对拍） |
| **P1** | `logic`（4 方向）/ `tree` / `brace` / `balanced` / `fishbone` + 上限与降级 + 分享页回归 | 中（鱼骨布局与文案排布） |
| **P2** | 可选：`mindmap` 类别改自家放射（预览与导出逐像素一致）、单图导出（SVG / PNG）入口、新建弹窗选结构类型 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案 | **数据唯一 + 类别只改画法**（XMind 口径） | 换画法不应改内容；同树多画法才能一键切换 | 「每类一套语法」（Mermaid / draw.io 式）：切类别 = 改正文 = 可能丢节点 | `mindmapLayout.ts`、`services/mindmap/spec.py` |
| D2 | 类别载体 | `mindmap` 行之后的 `%% cndb:type=…` 注释行 | `%%` 已被解析器忽略（现状 #3）；Mermaid 原生也忽略，外部工具打开降级为思维导图 | ①围栏 info string（`FENCE_OPEN` 只收 `[\w-]*`、`isMermaidLanguage` 严格匹配，改动面大）；②`mindmap` 之前的注释（破坏 `locateMindmapFence` / `hasMindmapFence`） | `mindmapTree.ts` |
| D3 | 类别清单 | 7 类：`mindmap` / `balanced` / `logic` / `orgchart` / `tree` / `brace` / `fishbone`；`logic` 含 4 方向 | 需求点名 4 项 + XMind 结构全集减去非树语义项 | 时间线（时间轴不是树语义，Mermaid `timeline` 可手写）、矩阵图（二维交叉）、多父 DAG（Mermaid mindmap 语法与缩进模型都表达不了） | 同上 |
| D4 | 布局族 | tidy-tree / balanced / fishbone 三族覆盖 6 类，`mindmap` 除外 | 复用最大化：4 类共用 tidy-tree，仅装饰不同 | 一类一套布局实现（成本 ×4、golden ×4） | `mindmapLayout.ts`、`services/mindmap/layout.py` |
| D5 | 前后端分工 | 预览 TS 即时求解；导出 Python 求解；**同一 golden fixtures 对拍容差 0** | 预览必须零延迟；导出是服务端行为（分享页 / 未来批量 / CLI），不能依赖前端上传几何 | ①服务端唯一布局（编辑预览要往返或降级为近似，体验与 0243 冲突）；②前端上传 `LayoutResult`（导出端点无请求体语义，`GET /export` 是下载链接；0254 Slides 的即时导出场景不同）；③只做前端、导出不出图（与 C5 冲突） | `__fixtures__/mindmapLayout/`、两侧测试 |
| D6 | 服务端出图通道 | 图元 → Pillow 光栅 PNG → docx `add_picture` / pdf `drawImage`；字体链复用 `pdf_fonts` | 复用 `charts/raster.py` 已验证的路径；Pillow / reportlab / python-docx 均已在依赖内 | svglib / cairosvg（新依赖）、node + mermaid CLI（新容器）、LibreOffice（pdf-worker 不做这活） | `services/mindmap/render.py`、`export/{docx,pdf}.py` |
| D7 | 面板与序列化 | 「结构类型」选择器走独立 `applyMindmapKind`；`serializeMindmapTree` 回写指令行 | `applyMindmapEdit` 所有分支先 `findNode`（现状 #5）；不改序列化则一次编辑即丢类别（现状 #4） | 把 `set-kind` 塞进 `MindmapEdit`（抽象不匹配，需给伪 id） | `mindmapTree.ts`、`MindmapPanel.tsx` |
| D8 | `mindmap` 类别的保真缺口 | 预览继续 Mermaid，导出走自研放射；只承诺内容 / 层级一致，不承诺坐标一致 | 服务端没有 Mermaid；若为一致性把预览换成自研，等于重做 0243 的既有视觉（零回归原则） | ①预览换自研放射（视觉回归 + 一套新布局）；②导出沿用代码块（与 C5 冲突） | 本 ADR §4 边界 1；P2 可切换 |
| D9 | 上限与降级 | 节点 ≤300 / 深度 ≤6；`fishbone` 肋深 >2 → 提示 + 按 `tree` 布局；超限预览出源码块、导出出代码块 + `X-Export-Degraded` | 需求方已接受肋深降级；超限时必须可预期（不许画出不可读的图） | 无限布局（SVG 巨大、导出超时） | `mindmapLayout.ts`、`services/mindmap/layout.py` |
| D10 | 导出契约 | 不新增公开端点；位图只作 docx / pdf 内嵌产物；降级用响应头标记 | 避免为单图新增对外契约；前端已有 SVG 可另存（P2 再议入口） | 新增 `GET …/mindmap.png`（多一个公开契约 + 权限 / 可见性再走一遍 H33） | `routers/documents.py`（不新增） |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：一份主题树 7 种画法，切换零内容风险；docx / pdf 终于出图（现状是代码块）；沿用既有图元 / 字体 / 插图通道，零依赖零容器；golden 对拍把「双实现」变成可维护的规格，而不是两份各自演化。
- **负向**：多出一套前端 SVG 渲染器 + 一套 Python 布局实现（双份代码，靠 fixtures 与规格钉住）；`mindmap` 类别预览与导出排布不一致（D8）。
- **风险与缓解**：①双实现漂移 → fixtures 作为唯一裁判，改动必须同提交改两侧；②golden 用例维护成本 → P0 只锁 6 个骨干用例（每族 2 个），P1 补齐矩阵；③鱼骨图排布观感 → P1 先出 3 个真实场景样例做人工验收。

## 行业对照

| 维度 | XMind | Mermaid / draw.io | 本设计 |
|---|---|---|---|
| 数据与画法 | 主题树唯一，换「结构」只重排 | 语法即模型，换类型 = 换数据 | 同 XMind（D1） |
| 结构类型集 | 思维导图 / 逻辑图 / 组织结构图 / 树状图 / 括号图 / 鱼骨图 / 时间线 / 矩阵 | 图类型即语法 | 取前 6 + 平衡图；时间线 / 矩阵不做（D3） |
| 方向 | 逻辑图支持四方向 | 由语法方向控制 | `logic` 四方向（D4） |
| 导图保真 | 原生格式 + 图片 / PDF | 依赖浏览器引擎 | 服务端 Pillow 出图（D6） |

来源：XMind 官方帮助「结构 / 主题结构」、Mermaid 官方 `mindmap` 语法文档。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 正文写入与围栏边界 | `mindmap` 围栏文本 | 面板只改围栏内，围栏外逐字节不变 | ADR 0243 I1 / I2 |
| 缩进口径 | 两空格 `INDENT_UNIT` | 布局层级与文本层级同源 | ADR 0243 I4 |
| Mermaid 加载与白名单 | `mermaidFence.ts` | 新类别不加载 Mermaid | ADR 0212 |
| 服务端出图 | `charts` 图元 → PNG / SVG | 复用光栅与字体链，不建第二套 | ADR 0048 |
| 零容器 | docx / pdf 进程内渲染 | 出图不经 pdf-worker | ADR 0249 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/components/Document/mindmapLayout.ts`、`frontend/src/components/Document/MindmapSprite.tsx`、`frontend/src/components/Document/MarkdownPreview.tsx`、`src/cndb/plugins/documents/services/mindmap/spec.py`、`src/cndb/plugins/documents/services/mindmap/layout.py`、`src/cndb/plugins/documents/services/mindmap/render.py`、`src/cndb/plugins/documents/services/mindmap/export.py`、`src/cndb/plugins/documents/services/export/markdown_blocks.py`、`src/cndb/plugins/documents/services/export/docx.py`、`src/cndb/plugins/documents/services/export/pdf.py`、`src/cndb/plugins/documents/routers/documents.py` | `frontend/src/components/Document/mindmapLayout.fixtures.test.ts`、`frontend/src/components/Document/MindmapSprite.test.tsx`、`frontend/src/components/Document/MarkdownPreview.test.tsx`、`tests/test_documents_mindmap_layout.py`、`tests/test_document_export_mindmap.py` | 未发布 |
| P1 | 已落地 | 同上 + `frontend/src/components/Document/MindmapPanel.tsx`、`frontend/src/components/Document/mindmapTree.ts` | `frontend/src/components/Document/MindmapPanel.test.tsx`、`frontend/src/components/Document/mindmapTree.test.ts`、`frontend/tests/e2e/critical/document-mindmap-editor.spec.ts` | 未发布 |
| P2 | 未开始 | 待定（D8 备选：`mindmap` 类别改自家放射做到预览与导出逐像素一致；单图 SVG / PNG 导出入口） | — | — |

## 交接（会话结束更新）

- 当前阶段：P0 / P1 已落地，P2 为可选项（未做），待人工确认是否转 `Implemented`
- 已完成：P0（7 类判定入口 + tidy-tree / balanced / fishbone / 放射四族布局 + TS/Python 双实现 golden 对拍容差 0 + `MindmapSprite` 自研 SVG + 预览分派 + 服务端 Pillow 出图接进 docx / pdf + `X-Export-Degraded`）；P1（面板「结构类型」选择器 7 项 + `logic` 方向切换 + 指令行逐字节保留 + 上限与降级 + e2e）
- 下一步（P2，可选）：`mindmap` 类别预览换成自家放射以对齐导出（会改 0243 既有视觉，需人工确认）；单图 SVG / PNG 导出入口
- 已知坑：① `serializeMindmapTree` 必须显式接指令行（现状 #4，漏了就静默丢类别，已由单测钉死）；② Python `round()` 是银行家舍入，取整必须用 `round_half_up`；③ `locateMindmapFence` 要求首非空行恰为 `mindmap`；④ 若某个 `docx` 段落先 `add_paragraph()` 再 `add_run().add_picture()`，必须用返回值而不是再取一次段落（否则图片落到错的段落）
- 最近一次全绿：`make check-fast` + `make pre-push`（前端 340 文件 4413 例）+ `uv run pytest tests/test_documents_mindmap_layout.py tests/test_document_export_mindmap.py` @ 2026-12-11
