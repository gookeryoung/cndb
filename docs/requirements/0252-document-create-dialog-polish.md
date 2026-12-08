# 需求卡片：新建文档弹窗精简文案 + 修复图标名显示 + 模板预览

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0252（S1：改共享弹窗 `DocumentCreateDialog` 的表现层 + 共享测试 / e2e / 文档；无数据 / 接口 / 权限 / 迁移变化）
- 来源 / 提出人：用户（2026-12-09）
- 日期：2026-12-09
- 关联 ADR：无（S1，方案并入本卡片）
- 上游：需求 0250（新建文档统一弹窗）、需求 0241（体裁进弹窗 / 非 Markdown 隐藏正文框）、ADR 0185（内置内容模板库）、ADR 0203（白板内置模板）、ADR 0215（流程图内置模板）
- **本卡反转 0250 Q4**（「保留初始 Markdown 内容文本框」）：需求方明确要求移除该输入框，见 C1。

## 需求原句（逐字）

> 新建文档对话框，侧边列表和选项UI和文字、布局优化，移除【初始Markdown内容】、【...是独立体裁】等多余内容。修复AuditOutlined等标签未显示问题。提供模板预览UI。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「移除【初始Markdown内容】」 | 弹窗内**删除**「初始 Markdown 内容」文本框（含思维导图骨架框）；正文不再由弹窗输入：空白 Markdown 提交空字符串，思维导图在提交时用 `createMindmapDoc(标题)` 生成骨架。删除因此失效的 `hasMarkdownBody()` 与 `body` / `titleDirty` 之外的正文状态 | `pages/documents/DocumentCreateDialog.tsx`、`docCreateTypes.ts` | 前端单测：`doc-create-body` 不存在；空白 Markdown 提交 `content: ''`；思维导图提交正文含 `mindmap` 围栏 |
| C2 | 「移除…【...是独立体裁】等多余内容」 | 删除「白板是独立体裁」「流程图是独立体裁」两条 `Alert` 及其文案；左栏每项只保留**图标 + 名称 + 一行短提示**（`docCreateTypes.desc` 收短，不再写「场景 JSON 正文 / 不进双链 / 不导出…」长句）；弹窗内不再出现「已套用模板…正文取自模板」的解释句 | 同上、`docCreateTypes.ts` | 前端单测：`白板是独立体裁` / `流程图是独立体裁` / `初始 Markdown` 文本为 0；左栏 4 项文案断言 |
| C3 | 「修复AuditOutlined等标签未显示问题」 | 模板 `icon` 字段可能是 Ant Design 图标名（内置白板 / 流程图库，如 `AuditOutlined`）或 emoji / 短文本（内容模板库）。新增单一解析入口 `templateIcon()`：命中图标名 → 渲染图标组件；短文本 → 原样显示；未知长字符串 → 回落默认图标。卡片与预览标题同用此入口 | 新增 `pages/documents/templateIcon.tsx`、`DocumentCreateDialog.tsx` | 前端单测：`icon: 'AuditOutlined'` 的模板卡片里不出现字面量 `AuditOutlined`，且存在 `.anticon`；emoji 原样显示 |
| C4 | 「提供模板预览UI」 | 选中模板后显示预览区（`data-testid="doc-create-selected-template"` 根 + `doc-create-template-preview` 预览体）：Markdown 模板渲染正文（`MarkdownPreview`）、白板模板渲染只读 SVG（`sceneSvgDataUrl` → `<img>`）、流程图模板渲染只读查看器（`BpmnViewer`）。预览模块整体懒加载（H31），预览区限高滚动；「改用空白 X」清掉选中并收起预览；无模板来源（思维导图）不出现预览区 | 新增 `pages/documents/DocumentTemplatePreview.tsx`、`DocumentCreateDialog.tsx` | 单测：选三类模板各出现预览体；`改用空白` 后预览区消失 |
| C5 | 「侧边列表和选项UI和文字、布局优化」 | 左栏项改紧凑（图标与文案同轴、短提示单行、选中态色条 + 浅底不变）；模板网格选择后让出高度给预览区（网格 `max-height` 收紧为 34vh，预览 `max-height` 26vh）；移动端保持单列；底部标题栏不变 | `index.css` 的 `.cn-dcn-*` | 单测断言行内结构；`make pre-push` 的前端构建 / 预算门禁 |
| C6 | （载荷不变） | 类别 → 提交载荷的映射继续由 `docCreateTypes.ts` 单一来源：内容模板 → `markdown` + `export_template_ref`；白板模板 → `scene`；流程图模板 → `bpmn`；空白白板 / 流程图用各自空白工厂。后端零改动 | `docCreateTypes.ts`、`DocumentCreateDialog.tsx` | 既有 0250 用例零放宽（仅正文框断言改口径） |
| C7 | （测试口径） | `DocumentCreateDialog.test.tsx` 按新口径改写（删除正文框 / 体裁说明断言，新增图标解析与预览断言），用例数不减；`document-create-type.spec.ts` 的正文框与体裁说明路径改写为预览断言 | 单测 + e2e | `make go`、`make e2e-affected`（全量归 CI） |
| C8 | （边界，不做） | 不做：模板缩略图渲染引擎 / 截图缓存、模板市场、跨工作区模板、新体裁、模板页（`?kind=`）改动、把预览做成可编辑 | — | 后端与模板页零 diff |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 弹窗内 `Input.TextArea` 收「初始 Markdown 内容 / 思维导图骨架」 | `DocumentCreateDialog.tsx:526-539` | 整块删除，`body` state 一并清掉 | C1 |
| 2 | 白板 / 流程图两条 `Alert` 体裁说明 | `DocumentCreateDialog.tsx:496-515` | 删除 | C2 |
| 3 | 左栏 `desc` 是长句（「场景 JSON 正文，不进双链与图谱…」） | `docCreateTypes.ts:22-43` | 收短为一行提示 | C2 |
| 4 | 模板卡片 `{t.icon}` 直接渲染字符串 | `DocumentCreateDialog.tsx:452` | 内置库图标名显示成文字，需解析 | C3 |
| 5 | 内置白板 / 流程图图标是 Ant 图标名 | `documents/services/scene_builtins.py:203`、`bpmn_builtins.py:150` | 解析表覆盖这 17 个名字 | C3 |
| 6 | 内容模板图标是 emoji（内置）或用户输入（自定义） | `content_builtins.py:321`、`ContentTemplatePanel` 图标输入框 | 短文本原样、未知回落 | C3 |
| 7 | 选中模板只显示一句摘要 | `DocumentCreateDialog.tsx:517-523` | 换成预览区 | C4 |
| 8 | 预览能力已存在且可复用：`MarkdownPreview`、`sceneSvgDataUrl`、`BpmnViewer` | `components/Document/MarkdownPreview.tsx`、`scene/sceneSvg.ts:363`、`bpmn/BpmnViewer.tsx` | 新组件只用既有渲染器，不新增依赖 | C4 |
| 9 | `bpmn-js` / `react-markdown` 属重型 / 按需依赖 | H31 | 预览组件整体 `lazy()`，不进常驻 chunk | C4 |

## 未决问题

- [x] **Q1 正文框是「删」还是「换成折叠预览」？**
  **删**（需求方原句「移除」）。0250 Q4 曾选择保留，本卡显式反转：预览区已经承担「建之前能看见长什么样」，再留一个可编辑正文框与编辑器职责重叠，且实测用户把它当成必填项。
- [x] **Q2 预览会不会让弹窗过高？**
  不会：网格 `max-height` 收紧到 34vh、预览体 26vh 内部滚动，桌面弹窗总高仍在视口内；移动端单列 + 40vh 网格。
- [x] **Q3 图标名解析为什么要白名单而不是 `import * as icons`？**
  `@ant-design/icons` 全量引入会把数百个图标打进弹窗 chunk（H31 / `bundle:budget` 风险），且内置库图标集合由后端常量固定；白名单漏项时回落默认图标即可，不会白屏。
- [x] **Q4 是否升 S2 补 ADR？**
  **不升**：纯表现层 + 测试口径，无数据 / 接口 / 权限 / 迁移 / 对外契约变化；反转的 0250 Q4 是 UI 选择，由本卡 C1 留档（按 0234 Q1 / 0250 Q5 先例）。

## 方案（S1 并入，无 ADR）

- 弹窗结构保持「左类别栏 + 右模板网格 + 底部标题栏」；右栏在网格下方新增**预览区**（仅选中模板时出现），移动端同序单列。
- 预览按体裁分派：`markdown → MarkdownPreview`、`scene → sceneSvgDataUrl + <img>`、`bpmn → BpmnViewer`；三者都在 lazily imported 的 `DocumentTemplatePreview` 里，弹窗只渲染外壳。
- 图标解析单一入口 `templateIcon(icon, fallback)`；白名单 = 内置库实际使用的 17 个 Ant 图标名。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09 原句即为实施指令，无需二次确认 UI 细节）

## 落地状态（2026-12-09 单期落地）

| 约束 | 状态 | 落点 |
|---|---|---|
| C1 | 已落地 | `DocumentCreateDialog.tsx` 删除正文框与 `body` state；`docCreateTypes.ts` 删除 `hasMarkdownBody()` |
| C2 | 已落地 | 删除两条体裁 `Alert` 与「已套用模板」解释句；`docCreateTypes.desc` 收短为一行提示 |
| C3 | 已落地 | 新增 `templateIcon.tsx`（17 个图标名白名单 + 短文本原样 + 未知回落） |
| C4 | 已落地 | 新增 `DocumentTemplatePreview.tsx`（Markdown / 白板 SVG / 流程图查看器，整体懒加载）；选中即预览 |
| C5 | 已落地 | `.cn-dcn-*` 预览区样式与网格 / 预览限高，左栏项紧凑化 |
| C6 | 已落地 | 载荷映射未改（`docCreateTypes` 单一来源），后端零 diff |
| C7 | 已落地 | 单测与 e2e 按新口径改写，用例数不减 |
| C8 | 遵守 | 模板页 / `App.tsx` / 后端零 diff；零新增依赖 |
