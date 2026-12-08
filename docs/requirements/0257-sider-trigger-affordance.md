# 需求卡片：侧栏折叠条可感知化（真按钮语义 + 方向文案 + 折叠宽度入标尺）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0257（S1：改应用外壳 `MainLayout` 的折叠条与设计标尺 + 3 个测试文件；无数据 / 接口 / 权限 / 迁移变化。**不新增线色档、不改 H103、不动 0246 已定口径**，故不出 ADR）
- 来源 / 提出人：用户（会话 2026-12-09，主题评审问答中确认「按建议」）
- 日期：2026-12-09
- 关联 ADR：无（方案并入本卡片）；引用 ADR 0246（表面分层 / 折叠条边界 / D9 焦点环推迟）、ADR 0236（两档线色 / H103 折叠条同底色）
- 上游：需求 0190（顶栏与侧栏原语）、需求 0246 / ADR 0246（折叠条补 1px 上边界 + `--cn-control-trigger` 32px + hover 填充）——**本卡不推翻 0246，只把「看得见」补到「点得到、看得懂」**
- 状态：**已落地（2026-12-11）**（真按钮语义 + 方向文案 + hover/active/focus + 折叠宽度入标尺）

## 需求原句（逐字）

> 页面主题、线条等配色设计，参考GITHUB、GITLAB等企业级应用，是否还有可行的优化方案。当前如侧边栏的展开收起按钮，存在边界和颜色不清晰等问题。请给出建议。

评审结论中选定实施的三项（用户回复「按建议」）：

> 若只做一轮，做 **#1 + #2 + #7**（一个内聚改动，S0→S1 边界，可从「折叠条可见性」一个需求卡里带上）：把折叠条从「一个 antd 默认 div」变成「真按钮 + 明确方向 + 有 hover 胶囊 + 键盘可达」，同时把 60/32 两个尺寸收进标尺。

即：**#1 折叠条不是按钮 → 语义化控件；#2 可点信号偏弱 → 图标方向 + 文案 + hover 反馈；#7 折叠宽度未进标尺 → 60px 入 `CONTROL`**。评审中同列但**本卡不做**的项见 C7（#3 线色别名收敛、#4 `--cn-border-hover`、#5 动效标尺、#6 焦点环全局口径单独立项）。

需求方对卡片的确认（逐字）：

> 确认，先不开工。

即 **C1..C7 口径照准**；未单独指定 C2 形态，按卡片默认（「图标 + 收起侧栏」文案，VS Code 形态）执行，GitLab 纯图标 + Tooltip 仍是只改一行的备选。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「展开收起按钮」 | **折叠条变成真控件**：给 `Sider` 传 `trigger={<button type="button" …/>}`，按钮带 `aria-label`（展开态「收起侧栏」/ 折叠态「展开侧栏」）与 `aria-expanded={!collapsed}`；**按钮自身不挂 `onClick`**，点击继续由 antd 外层 `.ant-layout-sider-trigger` 的 `onClick` 冒泡处理（避免双触发把折叠翻两次）；`data-testid="sider-trigger"` | `frontend/src/layouts/MainLayout.tsx:1468-1479` | 单测：`getByRole('button', { name: '收起侧栏' })` 命中；点击后 `cndb_sider_collapsed` 由 `false` → `true`（只翻一次）；键盘 `Enter` / `Space` 同样只翻一次 |
| C2 | 「边界和颜色不清晰」 | **方向与文案明确**：展开态 = 图标（`MenuFoldOutlined`）+ 文案「收起侧栏」，左对齐到侧栏导航项左基线（`--cn-space-lg`）；折叠态 = 仅图标（`MenuUnfoldOutlined`）居中。图标 `font-size: var(--cn-text-md)`、与文案间距 `--cn-space-sm`；文案用 `var(--cn-text-sm)` / `var(--cn-weight-medium)`。前景色保持 `--cn-text-secondary`（0246 口径），hover / focus 仍转 `--cn-brand-color` | `MainLayout.tsx`、`index.css:6599` | 单测：展开态折叠条内同时存在图标与文本「收起侧栏」；折叠态文本消失、`aria-label` 变为「展开侧栏」 |
| C3 | 「边界…不清晰」 | **hover / active 反馈强化，不新增变量**：整条 `hover` 继续用 `--cn-fill-hover`（H105 单源，0246 已落地）；新增 `:active` 用 `--cn-fill-active`（按下反馈）；`:focus` 环沿用 0246 的 `outline: 2px solid var(--cn-brand-color); outline-offset: -2px`——**C1 之前这条规则不可达（div 无法聚焦），C1 之后才真正生效，不得删改** | `index.css:6610-6619` | 样式断言：`:active` 分支含 `var(--cn-fill-active)`；`:focus` 分支仍含 `outline: 2px solid var(--cn-brand-color)` 与 `outline-offset: -2px` |
| C4 | （标尺，评审 #7） | **折叠宽度入标尺**：`tokens.ts` 新增 `CONTROL.siderCollapsed = 60` 与 `CSS_VARS['--cn-control-sider-collapsed']`；`index.css` 的 `:root` 双写 `--cn-control-sider-collapsed: 60px`；`MainLayout.tsx` 两处字面量 `60`（`collapsedWidth={60}`、缩放把手 `left: … : 60`）改读 `CONTROL.siderCollapsed`。`CONTROL.trigger = 32` 与 `--cn-control-trigger` 不动 | `frontend/src/theme/tokens.ts:92-105,194`、`frontend/src/index.css:184`、`MainLayout.tsx:1475,1503` | `tokens.test.ts` 双写校验自动覆盖；单测断言 `document.querySelector('.ant-layout-sider')` 折叠后内联宽度为 `60px`，且 `sider-resizer` 的 `left` 同为 `60px` |
| C5 | （不破既有口径） | **0246 与 H103 全部保留**：折叠条 `background` 仍为 `var(--cn-sider-bg, …)`（= 该主题 `Layout.siderBg`）、`border-top: 1px solid var(--cn-border)`、`height/line-height: var(--cn-control-trigger)`；`.cn-sider-resizer { bottom: var(--cn-control-trigger) }` 不变；不引入第三档线色（H25）、不引入 `--cn-*` 未定义变量（H106） | 同上 | `siderTriggerBoundary.test.ts` 现有 4 条**不得放宽**；`theme-surface.spec.ts` 的 H103 底色对比断言照旧 |
| C6 | （测试口径） | `MainLayout.test.tsx:1438` 现有「点 `.ant-layout-sider-trigger` 翻折叠」用例改为点 `getByTestId('sider-trigger')`（语义化后不应再依赖 antd 内部类名）；新增 C1/C2/C4 的断言；用例数只增不减 | `MainLayout.test.tsx`、`siderTriggerBoundary.test.ts` | `make go` |
| C7 | （边界，不做） | 明确不做：① 线色别名收敛（`--cn-border-soft` 与 `--cn-border` 同值、20 处引用）——要动先改 H25，人工确认；② 新增 `--cn-border-hover`——涉及全站按钮 / 输入 hover 边，另立卡；③ 动效标尺（现 0.12/0.15/0.18/0.2s 四档散落 65 处）——机械但面广；④ 焦点环全局口径（ADR 0246 **D9 已推迟**）——`scripts/check-browser-compat.mjs:141` 因 Chrome 81 基线禁用 `:focus-visible`，方案需独立设计；⑤ 改侧栏默认宽度 260 / 拖动范围 200–420；⑥ 主页 rail 折叠（`collapsible={siderMode !== 'home'}` 不动）；⑦ 顶栏 / 侧栏线色档位调整；⑧ 引入新依赖或 CSS 框架（DESIGN_SYSTEM §5 已定口径） | — | `git diff` 不触及 `presets/`、`theme.ts::themeCssVars`、`check-browser-compat.mjs`、`package.json` |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（已核实）

| # | 受影响能力 | 位置 | 现状（已核实） |
|---|---|---|---|
| 1 | 折叠条由 antd 默认渲染 | `frontend/node_modules/antd/es/layout/Sider.js:140-146` | 默认触发件是裸 `<div onClick>` + `LeftOutlined`/`RightOutlined`：**无 `role` / `tabIndex` / `aria-label`**，键盘完全够不到。`MainLayout.tsx:1468` 未传 `trigger`，走的就是这条默认路径。（引用 node_modules 行号随 antd 升级失效，实现时以「未传 `trigger`」为准） |
| 2 | 折叠条样式 | `frontend/src/index.css:6599-6619` | 0246 已给 `border-top` / 高度 / 底色 / hover；`:6616` 的 `:focus` 环在当前结构下**永不触发**（不可聚焦元素），C1 后才会生效 |
| 3 | 折叠条尺寸标尺 | `frontend/src/theme/tokens.ts:92-105,194`、`index.css:184` | 只有 `--cn-control-trigger: 32px`；折叠宽度无标尺 |
| 4 | 折叠宽度与把手位置 | `frontend/src/layouts/MainLayout.tsx:1475,1503` | 两处字面量 `60`，与 `SIDER_WIDTH_DEFAULT = 260`（`:70`）不同源，违反 H29 的口径精神 |
| 5 | 折叠条边界契约测试 | `frontend/src/layouts/siderTriggerBoundary.test.ts` | 4 条：高度取标尺 / `border-top` + 底色 + 前景 / hover 走 `--cn-fill-hover` + 品牌色 / 把手让出 `bottom`。C3 的 `:active` 分支需在此文件追加，其余不动 |
| 6 | 折叠交互单测 | `frontend/src/layouts/MainLayout.test.tsx:1430-1441` | 用 `document.querySelector('.ant-layout-sider-trigger')` 取触发件并 `fireEvent.click`；`:1468-1481` 断言主页 rail 无 `.ant-layout-sider-trigger`（C1 后该断言仍成立，因为 `collapsible={false}` 时 antd 不渲染触发件） |
| 7 | 折叠条底色 e2e | `frontend/tests/e2e/critical/theme-surface.spec.ts:113-127` | 比对 `.ant-layout-sider-trigger` 与 `.ant-layout-sider` 计算底色（H103）。C1 加内层 `<button>` 不影响外层类名与底色，断言照旧 |
| 8 | 标尺双写校验 | `frontend/src/theme/tokens.test.ts` | 解析 `index.css` 的 `:root`，逐条比对 `CSS_VARS`；C4 新增条目自动纳入 |

> ADR 阶段的「确认 / 排除 / 新增」逐条核对不适用（本卡无 ADR）；上表为精查结果，实现以本表为准。

## 未决问题

- [x] 折叠条做成什么形态 → **真 `<button>` 包在 antd 外层 div 内**（C1）：保留 H103 外层底色与 0246 的 `border-top`，不需要改 antd 的 `Layout` token。
- [x] 按钮是否自己挂 `onClick` → **不挂**，靠冒泡到外层 div 触发 `onCollapse`，否则一次点击翻两次（C1）。
- [x] 文案 / 图标用什么 → 展开态「图标 + 收起侧栏」左对齐、折叠态仅 `MenuUnfoldOutlined` 居中（C2）；若需求方偏好纯图标 + Tooltip（GitLab 形态），只改 C2 一行，其余不动。
- [x] `:focus-visible` 能否用 → **不能**，Chrome 81 基线硬禁（`check-browser-compat.mjs:141`），沿用 `:focus` + `outline-offset: -2px`（C3 / C7）。
- [x] 是否顺带做评审里的 #3–#6 → **不做**，理由与拆分去向见 C7。
- [x] 折叠宽度 60 是否改数值 → **不改数值，只入标尺**（C4），避免同类折叠视觉回归。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09「确认，先不开工」；H5 已满足，开工待指令）
