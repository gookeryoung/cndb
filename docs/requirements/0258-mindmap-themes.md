# 需求卡片：思维导图渲染样式（主题风格 · 与结构类型正交 · 参照 XMind）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0258（**S2**：新增跨前后端的一套涂装体系（前端预览 + 服务端导出 + Mermaid 预览映射），并要登记长期不变量 → 必须出 ADR 并人工评审）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0258-mindmap-themes.md`（Proposed，待评审）
- 上游：需求 0256 / ADR 0256（7 类结构 + `%% cndb:type=` 指令行 + TS/Python 双实现 golden 对拍）、ADR 0243（正文唯一真相 / 围栏边界 / 解析失败不回写）、ADR 0212（Mermaid 白名单与懒加载）、ADR 0236 / 0246（线色两档 + 主题表面分层 + 派生色单源）
- 状态：**需求已确认（2026-12-09），未开工**（H5：ADR 仍为 `Proposed`，待人工评审通过后才可实施）

## 需求原句（逐字）

> 思维导图，需增加不同渲染主题风格支持，当前过于单一，请参照XMIND进行设计。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「增加不同渲染主题风格支持」 | **样式与结构正交**：新增第二根轴「样式」（`theme`），与 ADR 0256 的「结构」（`kind`）互不影响。样式只决定**涂装**（节点填充 / 文字色 / 描边 / 连线色 / 节点圆角），**绝不改几何**——切换样式前后 `LayoutResult`（节点坐标 / 尺寸 / 连线折点 / `degraded`）必须逐字节相等 | `components/Document/mindmapTheme.ts`（新） | 单测：同一棵树 × 8 样式，`layoutMindmap` 输出 `toEqual` 同一份结果 |
| C2 | 「参照XMIND」 | **样式集 8 套**（`auto` / `classic` / `ocean` / `forest` / `sunset` / `berry` / `mono` / `midnight`）；`auto` 为默认，跟随应用主题（浅色取 `classic` 取值、深色取 `midnight` 取值）；其余 7 套为固定色板，不随应用主题变化（XMind 的「样式」是文档属性，不是读者偏好） | `mindmapTheme.ts`、`services/mindmap/theme.py`（新） | 键集测试：TS 与 Python 的样式 id 集合完全相等；面板下拉 8 项 |
| C3 | 「主题风格」 | **着色单位是分支**（XMind 默认口径）：根节点取调色板第 0 档，一级子节点按原文顺序依次取第 1..6 档（超出回绕到 6），其整棵子树继承该分支的档位。**不按层级取档** —— 这样 Mermaid 预览（按 `.section-N` 分支着色）与自研渲染 / 导出（按一级分支着色）天然一致 | `mindmapTheme.ts` | 单测：分支着色矩阵（一级 3 个 → 三组不同档）；深层节点与所属分支同档 |
| C4 | （载体） | 样式存为围栏内第二条指令行 `%% cndb:theme=<id>`，位置与 `%% cndb:type=` 同级（`mindmap` 行之后、节点之前）；无指令行 = `auto`，**零迁移**。未知 / 畸形取值静默回落 `auto`，不报错、不改正文 | `components/Document/mindmapTree.ts`、`services/mindmap/spec.py` | 解析矩阵：8 个合法值 + 5 种畸形值；缺行回落 `auto` |
| C5 | （不破 0256 既有口径） | **指令行全部逐字节保留**：`%% cndb:type=` 与 `%% cndb:theme=` 两条都必须被任何面板写路径（改文本 / 增删 / 拖拽 / 升降级 / 切结构 / 切样式）原样带回（扩展 H116 的适用面）；切换结构不得改动样式行，反之亦然 | `mindmapTree.ts`、`MindmapPanel.tsx` | 单测：改节点文本后两行仍在；切结构后样式行不变；切样式后结构行不变；`applyMindmapEdit(noop)` 逐字节相等 |
| C6 | （可读性下限） | 每套样式的每一档必须满足：**文字 / 节点填充 ≥ 4.5:1**（13px 正文口径，同 H102）；**节点相对纸底可见性 ≥ 1.35:1**（取「填充对纸底」与「描边对纸底」的较大者，同 H24 / H25 门槛）。新增样式自动纳入单测，不达标只能调色，不得放宽门槛 | `mindmapTheme.ts`、`mindmapTheme.test.ts` | 单测：8 套 × 7 档遍历断言；ADR 附实测最低值 |
| C7 | （预览覆盖） | 两类渲染路径都要生效：① 非 `mindmap` 结构走自研 `MindmapSprite`（直接读调色板）；② `mindmap` 结构走 Mermaid，通过 `themeVariables` 的 `cScaleN` / `cScaleLabelN` / `lineColorN` 注入同一份色板（`auto` 不注入，保持现状）；`securityLevel: 'strict'` 不变 | `MindmapSprite.tsx`、`MermaidBlock.tsx` | 单测：`MindmapSprite` 的 `fill` / `stroke` 随样式变化；`MermaidBlock` 对带样式围栏传入 `themeVariables`，`auto` 时不传 |
| C8 | （导出） | docx / pdf 内嵌位图同样应用样式；**导出侧不解析 `auto` 为「读者主题」**——固定按打印预设 `classic` 出图，保证同一文档的导出产物可复现、不随导出者主题漂移。不新增公开端点、不新增依赖 / 容器（沿 ADR 0256 I5） | `services/mindmap/theme.py`、`render.py`、`export.py` | 测试：带 `%% cndb:theme=ocean` 的文档导出后位图含该色板颜色；`auto` 导出与 `classic` 逐字节相同 |
| C9 | （色板单源） | 调色板是**数据**（与 `charts/registry.py::PALETTE_*` 同类），不是样式取值：hex 只允许出现在 `mindmapTheme.ts` 与 `services/mindmap/theme.py` 两个文件，组件 / CSS 只消费 `paint` 结果或 `--cn-*` 变量；两份实现同值由测试镜像校验（H117 的延伸）。`auto` 在 TS 侧返回 `var(--cn-*)` 变量名，在 Python 侧返回 `classic` 的 hex | `mindmapTheme.ts`、`services/mindmap/theme.py` | 镜像测试：两文件逐档逐值相等；全仓扫描：`mindmap*` 相关文件外不出现新 hex |
| C10 | （明确不做） | 不做：自定义色板 / 拾色器、per-doc 主题落库、暗色纸底导出（导出恒浅底）、节点形状样式库（形状仍属内容，见 ADR 0256 C1）、渐变 / 阴影 / 图片填充、样式随 `kind` 自动切换、第三方图引擎 | — | `git diff` 不含表结构 / 迁移 / 依赖 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 自研渲染器配色写死在 CSS 类名 | `frontend/src/index.css:584-631`（`.cn-mindmap-node-box` 等） | 当前只有一套「容器底 + 结构线」配色，无样式概念 |
| 2 | 渲染器只输出类名，不输出颜色 | `frontend/src/components/Document/MindmapSprite.tsx:113-170` | 需改为按 `paint` 输出 `fill` / `stroke` |
| 3 | Mermaid 初始化未传 `themeVariables` | `frontend/src/components/Document/MermaidBlock.tsx:62-69` | 需按样式注入 `cScaleN` / `cScaleLabelN` / `lineColorN` |
| 4 | 类别指令行解析单一入口 | `frontend/src/components/Document/mindmapLayout.ts:126-153`、`src/cndb/plugins/documents/services/mindmap/spec.py:120-146` | 样式需并列一条同类入口，不合并进 `kind` |
| 5 | 指令行读写只认 `type` | `frontend/src/components/Document/mindmapTree.ts:276-330`（`serializeMindmapTree` / `readMindmapDirective` / `applyMindmapKind`） | 单条指令行的模型需扩成两条（唯一数据丢失风险点） |
| 6 | 面板只有「结构类型」选择器 | `frontend/src/components/Document/MindmapPanel.tsx:240-270` | 需并列「样式」选择器 + 独立写入口 |
| 7 | 服务端出图配色写死模块常量 | `src/cndb/plugins/documents/services/mindmap/render.py:28-34`（`INK` / `MUTED` / `NODE_FILL` / `NODE_STROKE` / `ROOT_FILL`） | 需改为按 `paint` 取色 |
| 8 | 导出块只带 `kind` / `dir` / `code` | `src/cndb/plugins/documents/services/export/markdown_blocks.py:80-90` | 需追加 `theme` 字段并透传到 `render_mindmap_block` |
| 9 | 布局 golden fixtures 与取整口径 | `frontend/src/components/Document/__fixtures__/mindmapLayout/`、`tests/test_documents_mindmap_layout.py` | 样式不得影响几何，fixtures 应零改动（C1 的验证手段） |
| 10 | 分享页复用同一 Markdown 管线 | `frontend/src/pages/public/PublicSharePage.tsx` | 分享页同样应用样式，无脚本注入面 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 样式与「结构类型」是什么关系 → **正交的两根轴**（C1），不合并枚举；XMind 的「结构」与「样式」也是两个独立面板。
- [x] 样式是读者偏好还是文档属性 → **文档属性**（写在围栏里），换人打开看到同一张图；读者偏好那条路已由 `auto` 覆盖。
- [x] 按层级着色还是按分支着色 → **按分支**（C3）：XMind 默认口径，且让 Mermaid 预览与自研渲染 / 导出天然一致，避免同一文档两套配色。
- [x] 样式是否需要新增依赖 → **不需要**：自研 SVG 直接输出 `fill` / `stroke`；Mermaid 侧只多传 `themeVariables`（`cscale` 系列本就是它的公开配置项）。
- [x] 导出用哪种纸底 → **恒浅底 + `classic` 预设**（C8），与现有 `render.py` 的打印口径一致，不改 PDF / DOCX 的纸面观感。
- [x] 是否顺带做节点形状样式 → **不做**（C10）：形状是内容（`root((x))` 已在正文里），样式只管涂装。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [ ] 需求方确认（H5：待人工确认后开工；ADR 0258 待评审）
