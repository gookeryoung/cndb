# 需求卡片：思维导图多类别渲染（结构类型 7 类 + 导出出图）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0256（**S2**：新增自研渲染体系（前后端两份布局实现 + 服务端出图通道）+ 导出契约扩展（docx / pdf 内嵌图），需登记长期不变量 → 必须出 ADR 并人工评审）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0256-mindmap-layouts.md`（Proposed，待评审）
- 上游：需求 0241（思维导图 = Markdown + `mindmap` 围栏，**不新增体裁**）、ADR 0243（结构化编辑：正文唯一真相 / 围栏边界 / 解析失败不回写）、ADR 0212（Mermaid 白名单与懒加载）、ADR 0048（图元 → SVG / PNG 双写端范式）、ADR 0249（进程内 reportlab 出图，零容器）
- 状态：**需求已确认（2026-12-09），未开工**（H5：ADR 仍为 `Proposed`，待登记 H 条目 + 评审通过后改 `Accepted` 才可实施）

## 需求原句（逐字）

> 思维导图的渲染形式，应当提供多种可选类别，参考XMIND等同类应用，如组织结构图、鱼骨图等。

需求方对建议的补充与处置（逐字）：

> 1，还缺少平衡图，逻辑图（需要包含从左向右或者从上到下的形式）。2，出图。3，接受。按此写文档，暂不开始。

对上轮三个待定口径的回答：**① 类别补「平衡图」与「逻辑图」（须含左→右 / 上→下两种方向）；② docx / pdf 必须出图（不延到 P2）；③ 鱼骨图肋深 >2 层时提示降级可接受。**

需求方对卡片与 ADR 的确认（逐字）：

> 确认，提交，不开工。

即：**C1..C10 口径照准，ADR 0256 内容认可；本期只停在文档**，不进入实现（`Proposed` 转 `Accepted` 需先登记 H 条目，另待确认）。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「多种可选类别」 | **数据唯一、类别只改画法**：正文仍是同一棵缩进树（`mindmap` 围栏），类别不新增体裁、不改节点结构。7 类：`mindmap` 思维导图 / `balanced` 平衡图 / `logic` 逻辑图 / `orgchart` 组织结构图 / `tree` 树状图 / `brace` 括号图 / `fishbone` 鱼骨图 | `components/Document/mindmapLayout.ts`（新） | 断言「切换类别前后树全等」（序列化后逐节点比对） |
| C2 | 「结构描述」 | 类别存为**围栏内注释行**：`mindmap` 行之后的 `%% cndb:type=<id>`（`dir` 见 C3）。位置不得早于 `mindmap` 行（否则 `locateMindmapFence` / `hasMindmapFence` 失效）；不得放围栏 info string（`FENCE_OPEN` 只收 `[\w-]*`，`isMermaidLanguage` 严格匹配）。未知 / 畸形取值静默回落 `mindmap`，不报错、不改正文 | `components/Document/mindmapTree.ts` | 解析矩阵测试：7 类 + 5 种畸形值；`hasMindmapFence` 对 7 类全为真 |
| C3 | 「逻辑图（需要包含从左向右或者从上到下的形式）」 | `logic` 支持方向 `dir=lr`（默认）/ `td`，并预留 `rl` / `bu`；`balanced` 固定「根居中、一级左右均衡」；`orgchart` 固定自上而下；方向只改布局，不改数据（同 C1） | `mindmapLayout.ts` | 方向矩阵测试：`logic` × 4 方向各出一份 golden |
| C4 | 「平衡图」 | 新增 `balanced`：根居中，一级子节点按序交替分配到左右两侧（偶数右、奇数左），两侧各自用 tidy-tree 横向展开，连线为曲线；**不是**放射布局（放射留给 `mindmap`） | `mindmapLayout.ts` | golden 用例：一级 5 个节点 → 右 3 左 2，两侧高度不重叠 |
| C5 | 「出图」（本轮新增强制） | docx / pdf **必须出图**：服务端把围栏渲染为位图并嵌入（docx `add_picture`、pdf `drawImage`，复用 `export/images.py` 的插入路径）；不新增单图导出端点（位图只作内嵌产物）；`md` 保留源码与指令行 | `services/mindmap/`（新）、`services/export/{docx,pdf}.py`、`routers/documents.py` | 7 类 × {docx, pdf} 导出后断言文档内含 1 张图且尺寸落在正文宽内 |
| C6 | （单一化程度·必须守住） | 布局算法**规格唯一**（ADR 固化算法、常量、取整规则），TS 与 Python 两份实现由**同一批 golden fixtures**（树 → 期望几何）对拍，容差 0（整数像素）；差异视为缺陷，不得只改一侧 | `frontend/src/components/Document/__fixtures__/mindmapLayout/*.json`（新） | 两侧测试读同一批 fixtures；`make go` |
| C7 | （零增量） | 服务端出图只用既有依赖：图元 → Pillow 光栅（沿 `charts/raster.to_png` 与 `export/pdf_fonts` 字体链），不引入 svglib / cairo / node / LibreOffice；不新增容器 | `services/mindmap/render.py`（新） | `pyproject.toml` / 镜像无新增；`git diff` 不含 Dockerfile |
| C8 | （编辑入口） | 面板头部加「结构类型」选择器（7 项 + 方向切换），切换走**独立入口** `applyMindmapKind(content, kind, dir)`（`applyMindmapEdit` 所有分支先 `findNode`，不匹配）；`serializeMindmapTree` 必须回写指令行，否则一次编辑即丢失类别 | `mindmapTree.ts`、`MindmapPanel.tsx` | 测试：改任一节点文本后 `%% cndb:type=` 仍在；`applyMindmapEdit(content, noop)` 逐字节相等 |
| C9 | （上限与降级） | 节点 ≤ 300、深度 ≤ 6；`fishbone` 肋深 > 2 层给出提示并降级为 `tree` 画法（需求方已接受）；预览超限 / 解析失败 → 保留源码块 + 提示（沿 ADR 0243 I3、`MermaidBlock` I5）；导出超限 / 失败 → 降级为代码块、响应头 `X-Export-Degraded: mindmap:<reason>`，不中断整篇导出 | `mindmapLayout.ts`、`services/mindmap/render.py` | 边界测试：301 节点 / 深 7 层 / 肋深 3 层 / 畸形 JSON 各一条 |
| C10 | （兼容与不做） | 存量无指令行 = `mindmap`，零迁移、零导入改写；不做：时间线 / 矩阵图、多父（DAG）、自由画布、第三方图引擎、per-doc 主题、`mindmap` 体裁化、把 Mermaid 换成自家渲染（见 ADR D8 的保真缺口与备选） | — | 旧文档回归用例；`git diff` 不含体裁相关文件 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 围栏定位（首非空行必须恰为 `mindmap`） | `frontend/src/components/Document/mindmapTree.ts:67` | 决定 C2 的指令行位置 |
| 2 | 树解析（已忽略 `%%` 注释行） | 同上 `:190`（注释跳过在 `:212`） | C2 的天然载体 |
| 3 | 序列化（只吐 `['mindmap', …]`） | 同上 `:272` | C8 的唯一数据丢失风险点 |
| 4 | 编辑入口（所有分支先 `findNode`） | 同上 `:347` | 切类别不能复用 |
| 5 | 是否存在 mindmap 围栏（正则 `\n\s*mindmap\b`） | `frontend/src/pages/documents/docMindmap.ts::hasMindmapFence` | 兼容性守卫 |
| 6 | 预览渲染（Mermaid 白名单含 `mindmap`） | `components/Document/mermaidFence.ts:19`、`MermaidBlock.tsx:86` | `mindmap` 预览继续走 Mermaid（D8） |
| 7 | 面板结构 | `components/Document/MindmapPanel.tsx:156-209` | 加选择器；目前无形状选择器 |
| 8 | 导出侧围栏处理（一律落为 `CodeBlock`） | `src/cndb/plugins/documents/services/export/markdown_blocks.py:486` | C5：需新增 mindmap 块分支 |
| 9 | docx / pdf 插图通道（站内图片解析器） | `services/export/images.py`、`export/docx.py`、`export/pdf.py:425` | 复用插图路径，不新写 |
| 10 | 图元 → PNG 光栅与字体链 | `services/charts/raster.py:108`、`charts/primitives.py`、`export/pdf_fonts.py` | C7 的复用基础 |
| 11 | 新建思维导图骨架 | `pages/documents/docMindmap.ts::createMindmapDoc` | 可选：骨架带 `%% cndb:type=mindmap`（不强制） |
| 12 | 文档分享页渲染 Markdown | `frontend/src/pages/public/PublicSharePage.tsx` | 需确认分享页同样能渲染非 Mermaid 类别（同一 `markdown` 渲染管线） |

## 未决问题

- [x] 类别清单 → 7 类（补 `balanced` 与 `logic`，`logic` 含 `lr` / `td`），不做时间线 / 矩阵（C1 / C3 / C10）。
- [x] docx / pdf 是否出图 → **必须**，随各类别同期交付（C5），不推迟。
- [x] 鱼骨肋深 >2 的处理 → 提示 + 降级为 `tree`（C9，需求方已接受）。
- [x] 布局求解放哪 → 预览侧 TS 即时求解、导出侧 Python 求解，**同一 golden fixtures 对拍**（C6）；不做"前端上传几何"（导出是服务端行为，与 0254 Slides 的即时导出场景不同）。
- [x] `mindmap` 类别预览是否换成自家渲染 → 不换（零回归），预览与导出排布不逐像素一致，记入 ADR 保真缺口 D8；若要一致另立卡。
- [x] 是否引入新依赖 → 不引入（C7）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09 确认「确认，提交，不开工」；开工时机另行指令）
