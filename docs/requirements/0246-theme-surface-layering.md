# 需求卡片：主题表面分层与控件边界可见性（折叠条「看不见边界」一类问题）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0246（S2：跨主题 token 派生 + 折叠条 / 交互填充 / 品牌色单源，且**新增跨需求生效的硬约束**，须 ADR 评审）
- 来源 / 提出人：用户（2026-12-08）
- 日期：2026-12-08
- 关联 ADR：`docs/adr/0246-theme-surface-layering.md`（待评审）
- 上游：ADR 0236（两级描边 / H25 / H102 / H103）、ADR 0190 C6–C9（顶栏与侧栏原语）、需求 0213、`docs/DESIGN_SYSTEM.md` §2「线条与描边」

## 需求原句（逐字）

> 当前模式下部分主题下的元素显示存在异常，如现代主题下文档的侧边栏收起按钮看不到边界。请针对此类问题给出优化建议，目标是让页面元素更加简洁美观，且区分度明显。

## 可实施约束（C1..Cn）

| # | 需求片段（引用） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「侧边栏收起按钮看不到边界」 | 侧栏折叠条（`.ant-layout-sider-trigger`）必须有**可见上边界**：`border-top: 1px solid var(--cn-border)`（结构档，与 `.cn-app-sider` 的 `border-right` 形成 L 形收口），底色仍取 `--cn-sider-bg`（H103 单一来源不变），前景取 `--cn-text-secondary` | `frontend/src/index.css` | 单测断言折叠条规则含 `border-top` + `var(--cn-sider-bg)` + 不出现第三种线色 |
| C2 | 同上 | 折叠条高度从 antd 派生值收进标尺：新增 `CONTROL.trigger = 32` → `--cn-control-trigger`（`tokens.ts` + `:root` 双写，`tokens.test.ts` 逐条比对），并在 CSS 覆盖 `.ant-layout-sider-trigger { height: var(--cn-control-trigger) }` | `theme/tokens.ts`、`index.css` | `make go`（tokens 漂移即失败） |
| C3 | 「区分度明显」 | 折叠条与侧栏**同底色**是设计意图（H103），区分靠边界而非色差；hover / focus 时前景转 `var(--cn-brand-color)`、底色转 `var(--cn-fill-hover)`（C5），给出「这里可点」的正反馈 | `index.css` | 目视 + 单测断言 hover 分支存在 |
| C4 | 同上 | 折叠条与侧栏拖拽把手不再重叠：`.cn-sider-resizer` 的 `bottom` 收到 `--cn-control-trigger`，保证折叠条右端始终可点（现状 `inset-block: 0` 压住了折叠条最右 6px） | `index.css` | 单测断言 `.cn-sider-resizer` 规则含 `bottom: var(--cn-control-trigger)` |
| C5 | 「页面元素更加简洁美观」 | 新增中性交互填充 `--cn-fill-hover` = `color-mix(in srgb, var(--cn-text-primary) 6%, var(--cn-bg-container))`，由 `themeCssVars()` 一处派生（10 主题自动跟随，深色自动变亮）。替换全部「hover / focus / 激活用 `--cn-bg-subtle` 当填充」的声明（实测 20 处）与 5 处引用未定义 `--cn-bg-text-hover` 的声明（现走 fallback 固定 4% 黑，深色主题是负反馈）。`--cn-bg-subtle` 只保留静态分区底 / 计数胶囊语义 | `theme/theme.ts`、`index.css` | 单测遍历 10 主题断言 `contrast(fill-hover, container) ≥ 1.08`（实测 1.11–1.16） |
| C6 | 「区分度明显」 | 激活项（顶栏一级导航 `.cn-header-nav-item-active`、内容区页签 `.cn-table-tab-active`）填充由 `brand 12%` 提到 `brand 24%`：与容器的对比度由 1.17–1.22 提到 **1.37–1.61**，与 H24「选中 ≥1.35」对齐；同时保留 `.cn-table-nav` 已有的 3px 左侧品牌指示条，形状与颜色双冗余（色弱可用） | `index.css` | 单测遍历 10 主题断言 `contrast(active-fill, container) ≥ 1.35` |
| C7 | 同上 | 新增表面分层下限 `--cn-surface-sider` = `color-mix(in srgb, var(--cn-brand-color) 5%, var(--cn-bg-page))`，替换 10 套 presets 里写死的 `Layout.siderBg`：现状 minimal（`#fafafa` vs `#fafafa`）与 oled（`#000000` vs `#000000`）层次为 **1.00:1**、modern/ocean/forest 仅 1.01–1.03，侧栏边界只能靠一根 1px 线独扛，主题一换就消失 | `theme/theme.ts`、`theme/presets/{light,dark}.ts` | 单测遍历 10 主题断言 `contrast(sider, body) ≥ 1.06`（实测 1.06–1.07）；H103 的 `triggerBg === siderBg` 断言同步改口径 |
| C8 | 同上 | 品牌色收为**单源**：`themeCssVars()` 追加 `'--cn-brand-color': token.colorPrimary`，删除 `index.css` 主题块里 10 处手写值。现状 modern / ocean / forest 的 CSS 品牌色仍是 ADR 0236 D2 之前的旧值（`#3b82f6` / `#0891b2` / `#16a34a`，白字对比 3.68 / 3.68 / 3.30，**低于 H102 的 4.5**），与 antd `colorPrimary`（`#2563eb` / `#0e7490` / `#15803d`）分叉——同一页面主按钮与激活指示条、聚焦环、链接 hover 是两个蓝 | `theme/theme.ts`、`index.css` | 单测断言每套主题 CSS 变量 === presets `colorPrimary`，且「品牌色 vs 容器 ≥ 4.5」（与 H102 同构） |
| C9 | 同上 | 弱化文字分档并修达标：`--cn-text-secondary` 提高 ocean（4.48）与 sakura（4.28）到达标；`--cn-text-muted` 只保留装饰性用途（分隔符 / 占位符 / 滚动条），其 124 处引用中凡承担「可读信息」的（侧栏计数、提示、路径段）改 `--cn-text-secondary`。`--cn-text-disabled` 禁止再当弱化文字用 | `index.css`（主题块 + 引用点） | 单测断言 `contrast(text-secondary, container) ≥ 4.5`（10 主题） |
| C10 | （卫生，防回归） | 清掉 5 处**引用未定义变量且无回落**的声明：`--cn-bg-layout`（`SceneEditorView.css:26`）、`--cn-shadow`（`SceneEditorView.css:49`）、`--cn-shadow-sm`（`TableLinkGraphPage.css:398` 已注明作废）、`--cn-text-tertiary`（`MindmapPanel.css:66`，有回落）、`--cn-motion-base` / `--cn-primary` / `--cn-text` / `--cn-warning` / `--cn-stat-ratio`（`index.css`）；能落到既有 token 的改 token，不能的直接删声明 | `index.css`、3 个页面级 CSS | `make go`（`tokens.test.ts` 的「无回落引用必须已定义」用例本来就能拦，需先确认扫描面覆盖这 3 个文件） |
| C11 | （不做） | 本轮**不做**：焦点环统一（`.cn-focus-ring` 原语，涉及全站键盘可达性，另立卡）、折叠条 `position: fixed` → `sticky` 改造（antd 内部实现耦合，收益低于风险）、10 套主题配色的重新设计（本卡只修层次与可见性，不动色相） | — | 需求方确认 |
| C12 | （硬约束，须人工确认） | 本卡新增三条跨需求不变量，评审通过后登记 `docs/CONSTRAINTS.md`（H27）：①**表面分层下限**——侧栏 / 顶栏 / 页面底相对容器 ≥ 1.06:1；②**交互填充下限**——hover ≥ 1.08:1、激活 ≥ 1.35:1；③**token 存在性**——`var(--cn-*)` 必须真有定义，禁止用 fallback 掩盖死变量 | `docs/CONSTRAINTS.md`、`docs/DESIGN_SYSTEM.md` §2 / §4 | 人工确认后才写码（H5）；单测承载①② |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（已核实，含实测对比度）

| # | 现状 | 位置 | 实测 / 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | `.ant-layout-sider-trigger` 在全仓 CSS **0 条规则**，只有 antd 给的 `background: triggerBg` + `color: triggerColor`（与侧栏同色） | `rg -n "ant-layout-sider-trigger" frontend/src` 无命中 | modern 下折叠条无边框 / 无 hover / 无圆角，与侧栏 1.00:1 —— 即用户所述「看不到边界」；minimal / oled 同样 1.00:1 | C1、C3 |
| 2 | `triggerHeight = controlHeightLG + marginXXS*2` 由 antd 派生，不在标尺内 | `frontend/node_modules/antd/es/layout/style/index.js:99` | 高度随 antd 版本漂移，无法与 `--cn-control-*` 对齐 | C2 |
| 3 | `.cn-sider-resizer { top:0; bottom:0; width: var(--cn-space-sm) }` 与折叠条同为侧栏右缘 | `index.css:6381` | 折叠条最右 ~6px 被拖拽把手覆盖，靠右下点击会触发 resize | C4 |
| 4 | 20 处 hover / focus / 激活用 `background: var(--cn-bg-subtle)` 当填充 | `index.css:528/580/659/718/883/1416/1512/1678/2471/2594/2741/3230/3313/3358/3429/3860/4004/4668/4945/5333/5374/5537/5985/6071/6285/6579/6592/6883/7074/7590/7626/7965/8170/8232/8262/8391/8535/8565/9065/9508/9690/9746/9758/9993/10190/10504/10617/10648/10710/10863/10969/11004`（共 58 处，其中 20 处 selector 含 hover/focus/active） | hover 相对容器 1.00–1.06:1（minimal 正好 1.00），用户看不出「可以点 / 已经点」 | C5 |
| 5 | 5 处 `var(--cn-bg-text-hover, rgba(0,0,0,.04))`，变量全仓未定义 | `index.css:2122/2339/5954/6499/6532` | 恒走 4% 黑 fallback；深色主题里 hover 是「变暗」，负反馈 | C5、C10 |
| 6 | 激活胶囊 = `brand 12% + container`，两组规则无 token 收敛 | `index.css:888`、`1346` | 相对容器 1.17–1.22:1，低于 H24 对「选中」要求的 1.35 | C6 |
| 7 | `Layout.siderBg` 每套主题写死，与 `bodyBg` 差值普遍过小 | `presets/light.ts:21/61/104/148/192/241/284`、`presets/dark.ts:55/113/171` | minimal 1.00、oled 1.00、modern 1.03、ocean 1.01、forest 1.02 | C7 |
| 8 | `--cn-brand-color` 只由 `index.css` 主题块声明，`themeCssVars()` 不下发 | `theme/theme.ts:210`、`index.css:207/252/294/316/339/362/385/408/431/454` | 3 套浅色主题的 CSS 值 ≠ antd `colorPrimary`（modern `#3b82f6` vs `#2563eb` 等），且旧值不满足 H102 | C8 |
| 9 | `--cn-text-secondary` ocean 4.48 / sakura 4.28 低于 4.5；`--cn-text-muted` 7/10 浅色主题 2.3–2.6 却用了 124 处 | `index.css:336/405`、`rg -c "cn-text-muted" index.css` = 124 | 违反 H102 口径的可读性下限 | C9 |
| 10 | 5 个变量被 `var()` 引用但全仓无定义 | `SceneEditorView.css:26/49`、`TableLinkGraphPage.css:398`、`MindmapPanel.css:66`、`index.css:2081` 注释区 | 又一处「声明作废」历史债（`TableLinkGraphPage.css:398` 已自述过一次事故） | C10 |
| 11 | H24 / H25 / H103 / DESIGN_SYSTEM §2 只约束「线」与「选中底色」，对**表面分层**与**交互填充**无下限 | `docs/CONSTRAINTS.md:61/62/65`、`docs/DESIGN_SYSTEM.md` §2 | 层次只能靠加深描边，越加越像线框稿；这正是 0236 I3 没覆盖的空洞 | C12 |

## 未决问题

- [x] Q1：折叠条「同底色 + 上边框」还是「比侧栏深一档底色」？—— **同上边框**。理由：H103 已把 `triggerBg === siderBg` 定为硬约束，靠色差区分就要改约束；且 1px 结构线与侧栏右边框同源，能形成 L 形收口，比第二条底色更简洁。
- [x] Q2：激活填充提到多少？—— **brand 24%**。实测 modern 1.40、minimal 1.47、sepia 1.37、sakura 1.45、github-dark 1.54、oled 1.61，全部 ≥1.35；22% 时 sepia 只有 1.33 不达标。
- [x] Q3：侧栏底色由 agent 调还是继续手写？—— **公式派生**（`brand 5% + bg-page`，实测 1.06–1.07），10 套主题一处生效；手写值在新增主题时会再次漏掉。
- [x] Q4：是否顺手统一焦点环？—— **不做**（C11）。焦点环涉及键盘可达性口径与大量选择器，会把这卡撑成 L 规模；另立卡。
- [x] Q5：C12 的三条硬约束是否本卡就登记？—— **是，但需人工确认**。按 H27，跨需求长期生效的不变量必须在 ADR `Proposed → Accepted` 前登记；未确认前本卡停在 Proposed，不写码。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-08，按建议执行）
- [x] C12 三条硬约束已登记 `docs/CONSTRAINTS.md`：H104（表面分层）/ H105（交互填充）/ H106（派生色单源 + token 存在性）

## 落地状态

P0–P3 全部落地（ADR 0246）：
- P0 折叠条 1px 上边界 + `--cn-control-trigger` 标尺高度 + 拖拽把手让出折叠条 + 悬停反馈
- P1 `THEME_SURFACES` / `surfaceColors()` 派生 `--cn-surface-sider` / `--cn-fill-hover` / `--cn-fill-active` 与品牌色单源
- P2 消费面替换（20 处 hover 填充、2 处激活胶囊、10 处手写品牌色）+ 20+ 处死变量清理 + ocean/sakura 次要文字提标 + `tokens.test.ts` 收紧
- P3 H104 / H105 / H106 登记 + `DESIGN_SYSTEM.md` 新增「表面分层与交互填充」小节

测试：`siderTriggerBoundary.test.ts` 4 例、`theme.test.ts` +6 例、`tokens.test.ts` 收紧（带 fallback 不豁免，白名单仅危险/警告语义色）。

基线提示：工作区仍有 0245 的 WIP（`MarkdownPreview.tsx` 等），提交时需与之分开。
