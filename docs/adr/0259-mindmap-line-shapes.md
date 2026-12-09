# ADR 0259: 思维导图连线线形（主题自带线形 · 渲染期重塑 · 布局零改动）

Status: Implemented（2026-12-09 评审通过；P0 – P2 于 2026-12-12 全部落地）
Date: 2026-12-09
Related: `frontend/src/components/Document/mindmapTheme.ts`、`frontend/src/components/Document/mindmapLayout.ts`、`frontend/src/components/Document/MindmapSprite.tsx`、`frontend/src/components/Document/MindmapPanel.tsx`、`frontend/src/components/Document/MermaidBlock.tsx`、`src/cndb/plugins/documents/services/mindmap/theme.py`、`src/cndb/plugins/documents/services/mindmap/layout.py`、`src/cndb/plugins/documents/services/mindmap/render.py`、`src/cndb/plugins/documents/services/charts/raster.py`
新增（本期拟创建）：`frontend/src/components/Document/edgeShape.ts`、`frontend/src/components/Document/edgeShape.test.ts`、`frontend/src/components/Document/edgeShape.fixtures.test.ts`、`frontend/src/components/Document/__fixtures__/edgeShape/`、`src/cndb/plugins/documents/services/mindmap/edge_shape.py`、`tests/test_documents_mindmap_edge_shape.py`
上游：ADR 0258（8 套主题配色 + 结构/样式正交 + 色板双侧镜像）、ADR 0256（7 类结构 + 布局 golden 对拍容差 0）、ADR 0243（正文唯一真相）、ADR 0246（表面分层 / 派生色单源）
需求卡片: `docs/requirements/0259-mindmap-line-shapes.md`（需求原文与约束编号的唯一副本）

> 与 ADR 0258 的关系：**不改** 0258 的配色口径（I2 分支着色 / I4 色板镜像 / I6 对比度 / I7 导出可复现）。本 ADR 只给 `MindmapPaint` 追加四个**线形字段**，并把「画线」从布局产物拆成渲染期的一层纯函数。
>
> 与 ADR 0256 的关系：**不改** 0256 的任何布局口径。`layoutMindmap()` / `layout_mindmap()` 一行不改，`expected.json` 零改动 —— 这正是本 ADR 的可执行断言（I1）。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）；需求方对三个待定口径的回答同样见卡片。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「不仅包括配色，还包括线形风格」 | `MindmapPaint` 追加 `lineShape` / `lineWidth` / `arrow` / `cornerRadius`；**仍是同一个主题下拉**，不新增控件（D3） |
| C2 | 「线形风格」 | 4 种：`elbow` / `curve` / `straight` / `rounded`；`auto` 为 `null`（跟随结构）（D2 / D4） |
| C3 | （默认零回归） | `auto` 下按结构取线形，与现状**逐点一致**（D4 / D5 / I3） |
| C4 | （不破 0256） | 布局零改动、`LayoutResult` 逐字节相等、布局 fixtures 不动（I1） |
| C5 | （双侧镜像） | `edgeShape.ts` / `edge_shape.py` 纯函数，同一批 fixture 对拍容差 0；`elbow` 必须精确重建 tidy-tree 折线（I2 / D5） |
| C6 | （鱼骨例外） | `fishbone` 永远原生走线，只允许线宽 / 箭头生效（D6） |
| C7 | （线宽单源） | 线宽进主题 `lineWidth`（1.0–2.4 px），顺带消除预览 1.4 / 导出 1.2 的分叉（D7） |
| C8 | （导出） | 仍走既有 `Prim(kind="line")` / `Prim(kind="path", fill=…)` 通道；箭头用 `path` 填充三角形，零新依赖（D8） |
| C9 | （可读性不变） | 线形不影响 H124 的对比度断言；`lineWidth` 越界夹取到 1.0–2.4（D7） |
| C10 | （明确不做） | 不做 `dashed` / `tapered` / 按层级分线宽 / 手绘抖动 / 独立线形下拉 / per-doc 落库（D9） |

## Context

现状逐条核对（以代码为准）：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | tidy-tree 族的正交折线在**布局期**生成（4 点） | `layout.py:192 _orthogonal_path`、`mindmapLayout.ts:351 orthogonalPath` | 线形被布局写死；换线形只能改布局 → 会破 fixtures | 确认 C4 / 新增 D1 |
| 2 | balanced 的二次贝塞尔在**布局期**生成（折线化 9 点） | `layout.py:207 _bezier_path`、`mindmapLayout.ts:388 bezierPath` | 同上 | 确认 C4 |
| 3 | fishbone 的斜肋走线在布局期生成，锚点与脊线耦合 | `layout.py:459` / `:477`、`mindmapLayout.ts:599` / `:624` | 通用重塑会失真 → 必须例外 | 新增 C6 / D6 |
| 4 | 自研 SVG 直接吃布局点画折线 | `MindmapSprite.tsx:115-128` | 渲染端是唯一能插入「重塑」的位置 | 确认 C1 / D1 |
| 5 | 导出入图逐段 `Prim(kind="line")` | `render.py:80-90` | 导出侧同样在渲染端，可与前端对称插入 | 确认 C8 |
| 6 | 线宽是**模块常量**且两侧不一致 | `MindmapSprite.tsx:25 EDGE_W = 1.4`、`render.py:29 EDGE_W = 1.2` | 预览与导出的线粗本来就不同（既有缺陷） | 新增 C7 / D7 |
| 7 | `Prim` 支持 `kind="path"` 且 `fill` 走 `draw.polygon` | `charts/raster.py:146-153` | 箭头可用填充三角形实现，**零新依赖** | 确认 C8 / D8 |
| 8 | 布局 golden fixtures 以容差 0 断言 `edges[].path` | `__fixtures__/mindmapLayout/expected.json`、`test_documents_mindmap_layout.py` | 线形若进布局，fixtures 要 × 4 套线形 | 确认 C4 / I1 |
| 9 | 主题结构目前只有配色 / 圆角 / 根强调 | `mindmapTheme.ts:41 MindmapPaint`、`services/mindmap/theme.py` | 追加四个字段；色板 fixture 同步扩 | 确认 C1 |
| 10 | 面板只有一个 `mindmap-theme-select` | `MindmapPanel.tsx:250-270` | 需求方确认**不再加第二个下拉** | 确认 C1 / D3 |
| 11 | Mermaid 侧走 `themeVariables`，无「线形」概念 | `MermaidBlock.tsx:57-70` | `mindmap` 结构的预览线形由 Mermaid 自己决定；本 ADR 只约束自研渲染与导出 | 新增（边界 1） |
| 12 | `_axes_for(direction)` 已有单向映射 | `layout.py:144-151`、`mindmapLayout.ts` 同名逻辑 | `elbow` 重建可复用它，保证与布局同口径 | 确认 D5 |

**核心缺陷（需求要补的）**：主题只有配色，**线形没有表达位置** —— 4 种线形的差异被硬写进三种布局族里，主题无法覆盖；同时线宽两侧不一致。

设计目标（不变量）：

- **I1 线形不碰布局**：`layoutMindmap()` / `layout_mindmap()` 零改动；`LayoutResult`（width / height / nodes / edges / degraded）逐字节相等；布局 golden fixtures 零改动（H123 的延续）。
- **I2 重塑单源双侧镜像**：线形重塑只存在于 `edgeShape.ts` 与 `edge_shape.py`，两侧输出逐点相等（fixture 对拍，容差 0）；`elbow` 对 tidy-tree 必须**精确重建**现有折线（不是「近似」）。
- **I3 默认零回归**：`lineShape = null`（即 `auto`）时，每个结构的绘制线与当前逐点一致；线宽统一取主题值（唯一允许的可见变化就是 C7 的两侧对齐）。
- **I4 重塑是纯函数**：`shapeEdges(nodes, edges, shape, ctx)` 只依赖入参，无随机、无时间、无字体度量；同一输入恒产出同一输出。
- **I5 鱼骨例外显式化**：`fishbone` 的 `lineShape` 被忽略（不报错、不降级），线宽 / 箭头仍生效。
- **I6 导出可复现**：导出侧同样按主题线形绘制，`auto` 与现状逐字节相同。

> I1 是 H123 的延伸（样式不碰几何），I2 是 H124（双侧镜像单源）的延伸 —— 因此本 ADR 只登记 2 条新 H：**H125（线形不碰布局，I1）** 与 **H126（线形重塑双侧镜像单源，I2 / I5）**（D10，2026-12-09 已登记），其余复用既有编号。

## Decision

### 1. 数据模型

**无表变更、无迁移、无新指令行。** 线形是主题预设的字段：

```ts
// components/Document/mindmapTheme.ts —— MindmapPaint 追加四个字段
export type MindmapLineShape = 'elbow' | 'curve' | 'straight' | 'rounded'

export interface MindmapPaint {
  paper: string
  root: MindmapLevelPaint
  levels: MindmapLevelPaint[]
  edge: string
  radius: number
  rootEmphasis: boolean
  /** 线形；`null` = 跟随结构（`auto` 主题，I3） */
  lineShape: MindmapLineShape | null
  /** 线宽 px，夹取到 [1.0, 2.4] */
  lineWidth: number
  /** 末端箭头（`none` 只画线） */
  arrow: 'none' | 'end'
  /** `rounded` 的转角半径 px（其余线形忽略） */
  cornerRadius: number
}
```

`%% cndb:theme=<id>` 指令行不变（0258 D5）—— 线形随主题走，不新增第二条指令行。

### 2. 判定与重塑规格（唯一入口 + 确定性算法）

**入口（前端）**：

```ts
// components/Document/edgeShape.ts —— 纯函数、零依赖、零 DOM
export function resolveLineShape(kind: MindmapKind, theme: MindmapPaint): MindmapLineShape | 'native'
export function shapeEdges(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  shape: MindmapLineShape | 'native',
  ctx: { kind: MindmapKind; dir: MindmapDir | null; lineWidth: number; arrow: 'none' | 'end'; cornerRadius: number },
): Array<{ from: string; to: string; path: Array<[number, number]>; arrowHead?: Array<[number, number]> }>
```

后端镜像 `edge_shape.py::resolve_line_shape / shape_edges`，签名与语义逐条对应。

**`resolveLineShape` 判定顺序**（I3 / I5）：

| 步骤 | 条件 | 结果 |
|---|---|---|
| 1 | `kind === 'fishbone'` | `'native'`（I5：忽略主题线形） |
| 2 | `theme.lineShape !== null` | 用主题值 |
| 3 | 否则按结构：`balanced` → `'curve'`；`mindmap`（导出放射）→ `'straight'`；其余 → `'elbow'` | 与现状一致（I3） |

**四种线形的确定性构造**（I4；坐标先 `roundHalfUp` 取整再输出）：

| 线形 | 算法 |
|---|---|
| `elbow` | 用 `ctx.kind/dir` 经 `axesFor(dir)` 得 `(sibling, depth, sign)`（与布局同名函数同值）；对每条边的两端节点盒，按布局的同一公式重算：`pd/cd` 取父盒朝向子节点的那条边、`ps/cs` 取兄弟轴中点、`mid = (pd+cd)/2`，输出 4 点。**对 tidy-tree 族这与 `LayoutResult.edges[].path` 完全相等**（D5） |
| `curve` | 取两端锚点 `A`、`B`；控制点 `C = (mid, A.y)`（主轴为 x）或 `(A.x, mid)`（主轴为 y），`mid` 取主轴中点；二次贝塞尔折线化 **8 段（9 点）**，与布局 `bezierPath` 同口径 |
| `straight` | 两端锚点直连，2 点 |
| `rounded` | 先算 `elbow` 的 4 点，再把每个**内角**替换为半径 `r = min(cornerRadius, 相邻段长/2)` 的圆弧，圆弧折线化为 **4 段**；两端点不动 |

**锚点口径**：`elbow` / `rounded` 的锚点取**节点盒边界**（与布局 `_orthogonal_path` 同公式）；`curve` / `straight` 取布局 `edge.path` 的**首末点**（对 tidy-tree 是盒边界、对 balanced 是盒中心 —— 保持与现状一致）。

**箭头**（`arrow === 'end'`）：以末端点为顶点、上一折点为方向，构造等腰三角形（长 8px、半宽 3.5px），输出为 3 点 `arrowHead`；渲染端 SVG 用 `<polygon>`、导出用 `Prim(kind="path", fill=…)`（`charts/raster.py:146` 已支持，零新依赖）。

### 3. API 变更清单

**无新增端点、无字段变更。** 导出通道内的绘制指令按主题线形变化（`X-Export-Degraded` 语义不变）。

### 4. 边界与例外

1. **`mindmap` 结构的预览线形不受本 ADR 控制**：它走 Mermaid（ADR 0256 D8），线形由 Mermaid 自身决定。本 ADR 只约束「自研 SVG 渲染 + 服务端导出」，与 0258 §4.2 边界 4 同一口径。
2. **`fishbone` 忽略 `lineShape`**（I5）：不报错、不降级、不改 `degraded`；线宽与箭头仍生效。
3. **鱼骨降级为 `tree` 后**（ADR 0256 D9）按 `tree` 处理，即 `elbow`（或主题值）。
4. **`rounded` 的 `cornerRadius` 夹取**：`r = min(cornerRadius, 相邻两段较短者 / 2)`，保证圆弧不吞掉整段；`cornerRadius = 0` 退化为 `elbow`。
5. **`lineWidth` 夹取**：`clamp(1.0, 2.4)`，非有限值回落主题预设值。
6. **`arrow` 与 `fishbone`**：肋上箭头方向取该段末两点的方向，`_dedupe` 后退化为单点时省略箭头。
7. **退化边**：`path` 少于 2 点（`_dedupe` 合并后）时不画线、不画箭头，不报错。
8. **导出侧 `auto`**：与 ADR 0258 I7 一致 —— `auto` 主题的导出取 `classic` 配色，线形随之取 `classic` 的 `elbow`；显式主题按主题值。

### 5. 迁移

无。存量文档不带线形信息，`auto` 主题走「跟随结构」→ 与升级前逐点一致（唯一可见差异是 C7 修掉的 1.4 / 1.2 线宽分叉）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 线形引擎（新） | `frontend/src/components/Document/edgeShape.ts` | `resolveLineShape` / `shapeEdges` / 四种构造 / 箭头 / `clampLineWidth` |
| 主题结构 | `frontend/src/components/Document/mindmapTheme.ts` | `MindmapPaint` 追加四字段；8 套预设填值（下表） |
| 自研渲染 | `frontend/src/components/Document/MindmapSprite.tsx` | 画线前调 `shapeEdges`；删掉 `EDGE_W` 常量改读 `paint.lineWidth`；箭头画 `<polygon>` |
| 面板 | `frontend/src/components/Document/MindmapPanel.tsx` | 不新增控件；下拉项 label 复用主题名（线形随主题） |
| 样式表 | `frontend/src/index.css` | `.cn-mindmap-edges path` 只保留兜底色；线宽改由属性输出 |

**8 套主题的线形取值**（`auto` 的 `lineShape: null`）：

| 主题 | lineShape | lineWidth | arrow | cornerRadius |
|---|---|---|---|---|
| `auto` | `null`（跟随结构） | 1.4 | none | 0 |
| `classic` | `elbow` | 1.2 | none | 0 |
| `ocean` | `rounded` | 2.0 | end | 6 |
| `forest` | `curve` | 1.8 | none | 0 |
| `sunset` | `curve` | 2.2 | end | 0 |
| `berry` | `curve` | 2.2 | end | 0 |
| `mono` | `straight` | 1.0 | none | 0 |
| `midnight` | `curve` | 1.6 | none | 0 |

### 7. 测试清单

**判定层（前端单测）**：`edgeShape.test.ts`（4 种线形构造 / `resolveLineShape` 矩阵含 fishbone 例外 / 线宽夹取 / 圆角夹取 / 箭头方向 / 退化边 / `roundHalfUp` 确定性）；`mindmapTheme.test.ts` 扩（四字段镜像 fixture）；`MindmapSprite.test.tsx` 扩（不同主题输出不同 `d`、线宽取主题值、箭头 `<polygon>` 出现）。

**对拍（I2）**：`edgeShape.fixtures.test.ts` + `tests/test_documents_mindmap_edge_shape.py` 读同一批 `__fixtures__/edgeShape/*.json`（输入 = 节点盒 + 布局边 + 线形；期望 = 重塑后的点），容差 0。其中必须含一条**`elbow` 重建 tidy-tree** 的用例，断言结果与 `LayoutResult.edges[].path` 完全相等（I2 / I3 的关键）。

**布局零改动（I1）**：`mindmapLayout.fixtures.test.ts` 与 `test_documents_mindmap_layout.py` **不修改**且全绿；`expected.json` 零改动。

**导出（C8 / I6）**：`tests/test_document_export_mindmap.py` 扩（`rounded` / `straight` / `curve` 三种主题导出的位图互不相同；`auto` 导出与现状逐字节相同）。

**e2e**：`frontend/tests/e2e/critical/document-mindmap-editor.spec.ts` 扩一条（切主题 → 连线 `d` 属性变化、节点坐标不变）——归 CI。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `edgeShape.ts` + `elbow` / `curve` / `straight` + fixture 对拍 + `MindmapSprite` 接入 + 线宽单源（C7） | 低（`auto` 零回归，`elbow` 精确重建） |
| **P1** | `rounded` + 箭头 + 8 套主题填值 + 面板 label | 中（圆角与箭头的观感需人工验收） |
| **P2** | `edge_shape.py` 镜像 + `render.py` 接入 + 导出测试 + 分享页回归 | 中（双实现首次对拍这层） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 线形在哪一层生成 | **渲染期重塑**（纯函数），布局保持产出折线点不动 | 布局期生成会让 fixtures × 4 套线形，且直接违反 H123 / ADR 0256 I4；渲染期是唯一能做到「布局冻结、线形可换」的位置 | ①布局期按主题分支（破 H123、对拍矩阵爆炸）；②布局只出节点盒、连线全由渲染器重算（fishbone 的肋锚点与脊线耦合，重算会失真） | `edgeShape.ts`、`edge_shape.py` |
| D2 | 线形集 | 4 种：`elbow` / `curve` / `straight` / `rounded` | 需求方「1够用」；这四种覆盖 XMind 那一档观感 | `dashed`（需求方未要，且与「结构线」语义混淆）、`tapered`（需求方「3不做」：SVG 多边形与 Pillow 多边形填充的双端观感不确定，收益低于风险） | `mindmapTheme.ts` |
| D3 | 线形放哪 | **绑进主题预设，仍是一个下拉** | 需求方「2一个」；XMind 的主题也把配色与连线风格捆在一起 | 独立的第二维度下拉（组合爆炸 8×4，且用户要的是「换个主题就整体换风格」） | `MindmapPanel.tsx` |
| D4 | 默认行为 | `auto` 的 `lineShape = null` → 按结构取（balanced→curve、mindmap→straight、其余→elbow） | 必须零回归：用户不动设置就不该看到变化 | 给 `auto` 也指定具体线形（会让 balanced 之外的图默认变样） | `resolveLineShape` |
| D5 | `elbow` 如何保证零回归 | 复用布局的 `axesFor(dir)` + **同一套盒边界公式**重算 4 点 | 对 tidy-tree 族，`path[0]`/`path[-1]` 恰是 `(pd,ps)`/`(cd,cs)`，用同公式重算即精确相等（可由 fixture 断言） | 从 `path` 端点用「主轴中位数」反推（端点差值相等时会翻轴，存在不确定性） | `edgeShape.ts` / `edge_shape.py` |
| D6 | 鱼骨 | `lineShape` 被忽略（`'native'`），线宽 / 箭头仍生效 | 肋是斜线 + 脊线耦合锚点，通用重塑会失真；显式例外好过偷偷画歪 | 强行把鱼骨映射成 `straight`（丢脊线拐点）、或映射成 `curve`（斜肋被平滑成弧，语义错） | `resolveLineShape` |
| D7 | 线宽 | 进主题 `lineWidth`，夹取 [1.0, 2.4]；顺带统一预览 1.4 / 导出 1.2 | 两侧线粗本来就不同，属既有缺陷；趁「线形」这次一并收进单源 | 保留模块常量、只在渲染端 × 主题系数（仍两处口径） | `MindmapSprite.tsx`、`render.py` |
| D8 | 箭头实现 | SVG `<polygon>` + 导出 `Prim(kind="path", fill=…)` | `charts/raster.py:146-153` 已支持 path 填充走 `draw.polygon`，零新依赖零新通道（H118 延续） | SVG `<marker>`（导出侧无法等价实现，两侧会分叉）；`Prim(kind="circle")` 拼三角（错形） | `MindmapSprite.tsx`、`render.py` |
| D9 | 明确不做 | 不做 `dashed` / `tapered` / 按层级分线宽 / 手绘抖动 / 独立线形下拉 / per-doc 线形落库 | 需求方定案 + 每项或收益低或破坏确定性对拍（抖动需要噪声种子） | 手绘抖动（I4 确定性被破坏，fixture 无法对拍） | — |
| D10 | 硬约束登记 | 只新登记 2 条：**H125 线形不碰布局（I1）** 与 **H126 线形重塑双侧镜像单源（I2 / I5）**（2026-12-09 已登记）；`style 不碰几何` 复用 H123、`色板镜像` 复用 H124 | H27：跨需求长期生效才登记；同义条目不重复登记 | 为 I3–I6 各登记一条（与 H123 / H124 / 0258 D8 同义，台账冗余） | `docs/CONSTRAINTS.md` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：主题从「一套配色」升级为「配色 + 线形 + 线宽 + 箭头」的整体风格，且**布局与对拍体系零改动**，风险被关进「一个纯函数 + 一组 fixture」；顺带修掉预览 / 导出线宽不一致。
- **负向**：前后端各多一个重塑模块（约 180 行 × 2）；`edgeShape` 的 fixture 是新增的一套对拍矩阵（初期 6–8 个用例）。
- **风险与缓解**：① `elbow` 重建与布局不同步 → 用「`elbow` 结果 === `LayoutResult.edges[].path`」的 fixture 钉死，任何一侧改动都会红；② `rounded` 在极短边上圆弧退化 → 半径按「相邻段长/2」夹取，并有单元用例；③ 箭头在小尺寸导出（`scale=2`）下过小 → `scale` 参与尺寸换算，加一条导出视觉回归。

## 行业对照

| 维度 | XMind | Mermaid | 本设计 |
|---|---|---|---|
| 连线风格可配 | 主题内选择（直线 / 折线 / 曲线等） | `themeVariables.lineColor` + 固定走线 | 主题内 4 种（D2 / D3） |
| 与结构的耦合 | 结构决定布局，风格决定走线 | 走线由语法类型决定 | 结构决定节点盒，主题决定走线（D1） |
| 默认行为 | 跟随主题 | 跟随图类型 | `auto` = 跟随结构（D4） |

来源：XMind 官方帮助「主题 / 连线样式」、Mermaid mindmap 样式文档。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 几何 / 布局 | `LayoutResult` | 线形不参与布局，fixtures 零改动 | ADR 0256 I4 + 本 ADR I1 |
| 配色 / 镜像 | `mindmapTheme.ts` / `theme.py` | 线形字段随色板一同镜像 | ADR 0258 I4 + 本 ADR I2 |
| 导出通道 | `charts` 图元 → PNG | 只换线形点与线宽，通道不变 | ADR 0048 / 0256 I5 |
| 结构 / 样式正交 | `kind` vs `theme` | 线形属样式轴 | ADR 0258 D1 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/components/Document/edgeShape.ts`、`frontend/src/components/Document/mindmapTheme.ts`（四字段）、`frontend/src/components/Document/MindmapSprite.tsx`（线宽单源） | `frontend/src/components/Document/edgeShape.test.ts`、`frontend/src/components/Document/edgeShape.fixtures.test.ts`、`frontend/src/components/Document/__fixtures__/edgeShape/` | 未发布 |
| P1 | 已落地 | `frontend/src/components/Document/edgeShape.ts`（rounded / 箭头）、`frontend/src/components/Document/mindmapTheme.ts`（8 套填值）、`frontend/src/index.css` | `frontend/src/components/Document/MindmapSprite.test.tsx`、`frontend/src/components/Document/mindmapTheme.test.ts` | 未发布 |
| P2 | 已落地 | `src/cndb/plugins/documents/services/mindmap/edge_shape.py`、`src/cndb/plugins/documents/services/mindmap/render.py`、`src/cndb/plugins/documents/services/mindmap/theme.py`、`src/cndb/plugins/documents/services/mindmap/export.py` | `tests/test_documents_mindmap_edge_shape.py`、`tests/test_document_export_mindmap.py` | 未发布 |

## 交接（会话结束更新）

- 当前阶段：`Implemented`（P0 – P2 全部落地，2026-12-12）
- 已完成：P0 线形引擎（`elbow` / `curve` / `straight`）+ 双侧 fixtures 对拍 + 渲染接入 + 线宽单源；P1 `rounded` + 箭头 + 8 套主题填值；P2 `edge_shape.py` 镜像 + `render.py` 接入 + 导出回归。`elbow` 对 tidy-tree 与 `LayoutResult.edges[].path` 逐点相等已由 fixture 与单测双重钉死。
- 下一步：无。若要继续，下一层是 `dashed` / 按层级分线宽（ADR D9 明确不做，需另立卡片）
- 已知坑：① `elbow` 必须复用布局的 `axesFor(dir)` 与同一套盒边界公式，**不能**用「端点差值判主轴」反推（差值为 0 时会翻轴）；实测补充：还必须先取**有效方向**（`orgchart` / `tree` / `brace` 布局里写死 `td`），否则 `axesFor(null)` 与 `axesFor('td')` 轴不同，折线会翻轴；② `fishbone` 的 `lineShape` 必须是 `'native'`，否则斜肋会被画歪（不报错，最难发现）；③ 线宽夹取区间 [1.0, 2.4] 是标尺口径，改动要先改本 ADR；④ 导出侧 `auto` 取 `classic` 的 `elbow`（ADR 0258 I7），不是「跟随结构」
- 最近一次全绿：`make check-fast` + `make pre-push`（后端 2539 例 / 前端 4630 例）+ 全量覆盖率 95.13% @ 2026-12-12
