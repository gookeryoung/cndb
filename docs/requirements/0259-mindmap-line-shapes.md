# 需求卡片：思维导图连线线形（主题自带线形 · 渲染期重塑 · 布局零改动）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0259（**S2**：线形是「样式」的第二维度，但当前**线形是布局产物**；改动会碰到 ADR 0256 I4 / H117 的 golden 对拍口径与预览 / 导出双侧实现 → 必须出 ADR 并人工评审）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0259-mindmap-line-shapes.md`（Proposed，待评审）
- 上游：需求 0258 / ADR 0258（8 套主题配色已落地，样式与结构正交）、需求 0256 / ADR 0256（7 类结构 + 布局 golden fixtures 容差 0）、ADR 0243（正文唯一真相）、ADR 0246（表面分层 / 派生色单源）
- 状态：**需求已确认（2026-12-09），未开工**（H5：ADR 为 `Proposed`，评审通过后才可实施）

## 需求原句（逐字）

> 平衡图、逻辑图等其他图形也需要参照XMIND进行设计主题，不仅包括配色，还包括线形风格等，请给出建议

需求方对建议的处置（逐字）：

> 1够用；2一个；3不做，按此写卡片。

对应三个待定口径的回答：

1. **线形集 = 5 种够用**，不加 `dashed`（虚线）。
2. **线形绑进主题里的同一个下拉**，不做「配色 + 线形」两个独立下拉。
3. **不做 `tapered`（锥形）** —— 唯一有双端观感不确定项的一项，直接排除。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「不仅包括配色，还包括线形风格」 | **线形成为主题的组成部分**，与配色同属一个预设（同一个下拉）。主题预设新增 `lineShape` / `lineWidth` / `arrow` / `cornerRadius` 四个涂装字段；**仍是一个下拉**，不新增第二个控件 | `components/Document/mindmapTheme.ts`、`services/mindmap/theme.py` | 单测：`MindmapPaint` 含四个新字段；面板仍只有 `mindmap-theme-select` 一个选择器 |
| C2 | 「线形风格」 | **线形集 4 种**（不做 `dashed`、不做 `tapered`）：`elbow` 折线 / `curve` 曲线 / `straight` 直线 / `rounded` 圆角折线。`auto` 主题不指定线形（= 跟随结构，见 C3） | 同上 | 单测：枚举 4 值 + `auto` 为 `null`；越界值回落 `null` |
| C3 | （默认零回归） | `auto` 主题下**每个结构的绘制线形与当前完全一致**：tidy-tree 族（orgchart / logic / tree / brace）→ `elbow`、balanced → `curve`、fishbone → 原生（C6）、radial（导出专用）→ `straight`。即 `lineShape: null` 时由结构决定 | `mindmapTheme.ts` / `theme.py` | 单测：`auto` 下 `lineShape` 为 `null`；`resolveLineShape(kind, null)` 返回各结构现值 |
| C4 | （不破 0256 / 0258 口径） | **线形不碰布局**：`layoutMindmap()` / `layout_mindmap()` 零改动，`LayoutResult`（width / height / nodes / edges / degraded）逐字节相等，布局 golden fixtures **零改动**（H123 延续） | `mindmapLayout.ts` / `layout.py`（不改） | `mindmapLayout.fixtures.test.ts` 与 `test_documents_mindmap_layout.py` 均不修改且全绿 |
| C5 | （双侧镜像） | 线形重塑是**纯函数**：`shapeEdges(nodes, edges, shape, opts)` / `shape_edges(nodes, edges, shape, opts)`，两侧输出逐点相等（新 fixture 对拍，容差 0）；`elbow` 必须能**精确重建** tidy-tree 现有折线（否则 C3 破） | `components/Document/edgeShape.ts`（新）、`services/mindmap/edge_shape.py`（新） | 单测 + fixture 对拍：`elbow` 重建结果与 `LayoutResult.edges[].path` 完全相等 |
| C6 | （鱼骨例外） | `fishbone` 的斜肋有专用锚点与走线，通用重塑会失真 → **鱼骨永远用原生走线**，`lineShape` 对其无效；但 `lineWidth` / `arrow` 仍生效。降级为 `tree` 后按 `tree` 的线形处理 | `edgeShape.ts` / `edge_shape.py` | 单测：fishbone 节点在任意 `lineShape` 下路径 = 原 `path` |
| C7 | （线宽单源·顺带修缺陷） | 现状预览 `EDGE_W = 1.4` 与导出 `EDGE_W = 1.2` 分叉（`MindmapSprite.tsx:25` vs `render.py:29`）。线宽改由主题 `lineWidth` 单源提供，两侧同值 | 两侧渲染端 | 单测：同一主题下两侧 `lineWidth` 相等；不再有模块级 `EDGE_W` 常量 |
| C8 | （导出） | docx / pdf 内嵌位图同样按主题线形绘制；`edge_shape.py` 只产出折线点，光栅沿用既有 `Prim(kind="line")` 通道（`tapered` 已排除，无需多边形填充）。不新增依赖 / 容器 / 端点 | `services/mindmap/edge_shape.py`、`render.py` | 测试：带 `rounded` / `straight` 的文档导出后位图与 `elbow` 不同；`auto` 导出与现状逐字节相同 |
| C9 | （可读性不变） | 线形只改走线，不改对比度门槛（H124 的 8 套 × 7 档断言照旧）；`lineWidth` 只允许落在 `1.0–2.4`（px），越界夹取 | `mindmapTheme.ts` | 单测：全部预设的 `lineWidth` 落在区间内；对比度用例零放宽 |
| C10 | （明确不做） | 不做：`dashed` 虚线、`tapered` 锥形、按层级区分线宽、手绘抖动（wobble，需噪声种子会破坏确定性对拍）、节点形状样式库、`lineShape` 独立下拉、per-doc 线形落库 | — | `git diff` 不含表结构 / 迁移 / 依赖 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | tidy-tree 族折线在布局期生成 | `src/cndb/plugins/documents/services/mindmap/layout.py:192`（`_orthogonal_path`）、`frontend/src/components/Document/mindmapLayout.ts:351`（`orthogonalPath`） | 4 点正交折线；**可从端点精确反推**（见 ADR §2） |
| 2 | balanced 曲线在布局期生成 | `layout.py:207`（`_bezier_path`）、`mindmapLayout.ts:388`（`bezierPath`） | 二次贝塞尔折线化 8 段（9 点） |
| 3 | fishbone 肋走线 | `layout.py:459` / `:477`、`mindmapLayout.ts:599` / `:624` | 斜线 + 专用锚点 → C6 例外 |
| 4 | 自研 SVG 画线 | `frontend/src/components/Document/MindmapSprite.tsx:115-128` | `pathData(edge.path)` 直接吃布局点 |
| 5 | 导出入图画线 | `src/cndb/plugins/documents/services/mindmap/render.py:80-90` | 逐段 `Prim(kind="line")` |
| 6 | 主题涂装结构 | `frontend/src/components/Document/mindmapTheme.ts:41`（`MindmapPaint`）、`services/mindmap/theme.py` | 目前只有配色 / 圆角 / 根强调 |
| 7 | 色板对拍 fixture | `frontend/src/components/Document/__fixtures__/mindmapTheme/palettes.json` | 需追加线形字段；**布局 fixture 不动** |
| 8 | 布局 golden fixtures | `__fixtures__/mindmapLayout/expected.json` | C4：**零改动**，这是「线形不碰几何」的可执行断言 |
| 9 | 面板选择器 | `frontend/src/components/Document/MindmapPanel.tsx:250-270` | 仍一个下拉；只改 label 提示 |
| 10 | 线宽常量分叉 | `MindmapSprite.tsx:25`（1.4）/ `render.py:29`（1.2） | C7 顺带修 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 线形集多大 → **4 种**（`elbow` / `curve` / `straight` / `rounded`），不加 `dashed`（需求方：「1够用」）。
- [x] 线形放哪 → **绑进主题预设，仍是一个下拉**（需求方：「2一个」）；不做独立的第二维度组合。
- [x] 是否做 `tapered` → **不做**（需求方：「3不做」）：SVG 多边形与 Pillow 多边形填充的双端观感不确定，收益低于风险。
- [x] 线形在布局期还是渲染期生成 → **渲染期**（ADR 0259 方案 B）：布局期会让 fixtures × N 套主题并直接违反 H123 / ADR 0256 I4。
- [x] 默认会不会变样 → **不会**：`auto` 下按结构取线形（tidy→elbow / balanced→curve / fishbone→原生 / radial→straight），与现状逐像素一致。
- [x] 鱼骨怎么办 → **永远原生走线**，只允许 `lineWidth` / `arrow` 生效（C6）。
- [x] 线宽分叉（1.4 / 1.2）是否顺带修 → **是**（C7），改由主题 `lineWidth` 单源。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09「1够用；2一个；3不做，按此写卡片。」）
- [ ] ADR 0259 人工评审通过（H5，评审后才可写码）
