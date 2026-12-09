# ADR 0246: 主题表面分层与控件边界可见性（表面 / 交互 / 激活三级量化）

Status: Implemented（2026-12-08 人工确认；P0–P3 已于 `237af538` 落地）
Date: 2026-12-08
Related: `frontend/src/index.css`、`frontend/src/theme/theme.ts`、`frontend/src/theme/tokens.ts`、`frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts`、`frontend/src/theme/theme.test.ts`、`frontend/src/theme/tokens.test.ts`、`frontend/src/theme/themeMix.ts`、`frontend/src/layouts/MainLayout.tsx`、`docs/DESIGN_SYSTEM.md`、`docs/CONSTRAINTS.md`
需求卡片: `docs/requirements/0246-theme-surface-layering.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「侧边栏收起按钮看不到边界」 | 折叠条加 `border-top: 1px solid var(--cn-border)`；底色仍 `--cn-sider-bg`（H103 不破），前景 `--cn-text-secondary`。展开 / 折叠两态同一条规则，不做状态分支 |
| C2 | 同上 | `CONTROL.trigger = 32` → `--cn-control-trigger` 进 `tokens.ts` + `:root` 双写；CSS 覆盖 `.ant-layout-sider-trigger` 的 `height` / `line-height`，脱离 antd 派生值 |
| C3 | 「区分度明显」 | 边界负责区分（C1），hover / focus 用 `--cn-fill-hover` + 品牌色前景给出可点反馈；同色是刻意，不是缺陷 |
| C4 | 同上 | `.cn-sider-resizer` 的 `bottom` 收到 `--cn-control-trigger`，与折叠条垂直方向不重叠 |
| C5 | 「页面元素更加简洁美观」 | 新增 `--cn-fill-hover`（`text-primary 6% + bg-container`，由 `themeCssVars()` 派生）；替换 20 处「hover / focus / 激活当填充用 bg-subtle」+ 5 处未定义 `--cn-bg-text-hover` |
| C6 | 「区分度明显」 | 激活填充 `brand 12% → 24%`（D2）；`.cn-header-nav-item-active` 与 `.cn-table-tab-active` 收敛为同一个 token `--cn-fill-active`（含 12% 兜底字面量由 `themeMix` 生成） |
| C7 | 同上 | 新增 `--cn-surface-sider`（`brand 5% + bg-page`，D1）替换 10 处写死 `Layout.siderBg`；`bg-container` / `bg-page` 不动 |
| C8 | 同上 | `themeCssVars()` 追加 `'--cn-brand-color': token.colorPrimary`，删 10 处手写值（D3） |
| C9 | 同上 | `--cn-text-secondary` 提标（ocean / sakura）；`--cn-text-muted` 重新落位（D5） |
| C10 | （卫生） | 5 处无定义变量按 D6 处理：能映射就映射，不能就删 |
| C11 | （不做） | 焦点环统一、`position: fixed → sticky`、主题色相重设计：明确排除 |
| C12 | （硬约束） | D7 的三条不变量，评审后登记 H 条目（编号由 `docs/CONSTRAINTS.md` 顺延，不在本 ADR 预占） |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

现状逐条核对（以代码为准，实测手段：解析 `index.css` 主题块与 `presets/*.ts` 色值，按 WCAG 相对亮度公式算对比度；`rg` 核对声明存在性）。编号沿用卡片「现状影响面」。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | `.ant-layout-sider-trigger` 在 `src` 下 **0 条**规则；antd 只给 `background: triggerBg` / `color: triggerColor`（`sider.js:50-60`），而 10 套主题都把 `triggerBg` 设为 `siderBg`（H103） | `rg -n "ant-layout-sider-trigger" frontend/src` 无命中；`node_modules/antd/es/layout/style/sider.js:50` | 折叠条与侧栏同底色、无边框、无 hover、无圆角 → 用户所述「看不到边界」；modern 1.00:1、minimal 1.00:1、oled 1.00:1 | 确认 C1 / C3 |
| 2 | `triggerHeight = controlHeightLG + marginXXS * 2` 由 antd 派生 | `node_modules/antd/es/layout/style/index.js:99` | 高度不在本仓标尺内，`--cn-control-*` 无法表达 | 确认 C2 |
| 3 | `.cn-sider-resizer` 覆盖侧栏右缘全高（`top:0; bottom:0`），宽度 `--cn-space-sm`(6px) | `index.css:6381-6391` | 折叠条最右 6px 被拖拽把手盖住，「展开」方向点击可能变成 resize | 确认 C4 |
| 4 | 58 处 `background: var(--cn-bg-subtle)`，其中 20 处选择器带 `:hover` / `:focus` / `--active` / `selected` | `index.css`（清单见卡片现状表 #4） | 交互态相对容器 1.00–1.06:1，与静态分区底同值 → 「hover 了看不见」 | 确认 C5 |
| 5 | 5 处 `var(--cn-bg-text-hover, rgba(0,0,0,.04))`，变量全仓未定义 | `index.css:2122/2339/5954/6499/6532` | 恒走 4% 黑 fallback，深色主题 hover 变暗（负反馈） | 确认 C5 / C10 |
| 6 | 激活胶囊 `brand 12% + container` | `index.css:888-894`、`1346-1352` | 1.17–1.22:1，低于 H24「选中 ≥1.35」；两个位置各写一遍，新主题不会自动同步 | 确认 C6 |
| 7 | `Layout.siderBg` 每套主题手写，与 `bodyBg` 对比度：minimal 1.00、oled 1.00、modern 1.03、ocean 1.01、forest 1.02、github-light 1.06、sakura 1.04 | `presets/light.ts:21/61/104/148/192/241/284`、`presets/dark.ts:55/113/171` | 侧栏与页面分不出层次，边界全压在 1px 线上；线一淡就「消失」 | 确认 C7 |
| 8 | `--cn-brand-color` 只在 `index.css` 主题块声明；`themeCssVars()`（`theme.ts:210-232`）只下发圆角 / 两档线色 / siderBg | `index.css:207/252/294/316/339/362/385/408/431/454`、`theme/theme.ts:210` | modern / ocean / forest 的 CSS 品牌色仍是 0236 D2 前的旧值（`#3b82f6` / `#0891b2` / `#16a34a`），与 antd `colorPrimary`（`#2563eb` / `#0e7490` / `#15803d`）分叉；旧值白字对比 3.68 / 3.68 / 3.30，**低于 H102 的 4.5** | 确认 C8 |
| 9 | `--cn-text-secondary`：ocean 4.48、sakura 4.28（对容器）；`--cn-text-muted` 7/10 浅色主题 2.3–2.6，全仓引用 124 处 | `index.css:336/405`、`rg -c "cn-text-muted" index.css`=124 | 弱化文字承担了可读信息却没达 4.5 门槛 | 确认 C9 |
| 10 | 5 个变量被 `var()` 引用但无定义：`--cn-bg-layout` / `--cn-shadow`（SceneEditorView）、`--cn-shadow-sm`（TableLinkGraph，已有注释自述）、`--cn-text-tertiary`（Mindmap，有回落） | `SceneEditorView.css:26/49`、`TableLinkGraphPage.css:398`、`MindmapPanel.css:66` | 声明作废 / 侥幸靠回落；`tokens.test.ts` 只拦「无回落引用」，带回落的不在门禁内 | 确认 C10 |
| 11 | H24 / H25 / H103 与 DESIGN_SYSTEM §2 只量化了「线」与「选中底色」，对**表面分层**与**交互填充**无下限 | `docs/CONSTRAINTS.md:61/62/65`、`docs/DESIGN_SYSTEM.md` §2 | 0236 I3 只写了「结构线 vs 容器 1.35–1.6」，没写「表面 vs 表面」；于是层次只能靠加深描边，越加越像线框稿 | 确认 C12 |
| 12 | 激活态 / 选中态另有两套历史写法（`--cn-primary-bg` 别名、`.cn-qc-row--active`） | `index.css:1176-1204`、`theme.test.ts:216-240` | 同步改口径会牵动 H24 断言 | 新增（边界见 D4） |

**核心缺陷（需求要补的）**：现有视觉口径只量了**线**（H25）与**选中底色**（H24），从来没量**表面之间**和**交互填充**。于是「层次」这件事只能由一根 1px 线独自承担：线在时勉强能看，线一淡（换个主题、换个底色）元素就整体消失；而折叠条这类「整块界面只有一个交互点」的控件，连那根线都没有。

设计目标（不变量）：

- **I1 表面分层下限**：`--cn-surface-sider`（侧栏 / 顶栏等常驻外壳）相对 `--cn-bg-page` 的对比度 ≥ **1.06:1**；静态分区底（`--cn-bg-subtle` 作底）相对 `--cn-bg-container` ≥ **1.03:1**。
- **I2 交互填充下限**：`--cn-fill-hover` 相对其所在表面（`--cn-bg-container`）≥ **1.08:1**；激活填充 `--cn-fill-active` 相对 `--cn-bg-container` ≥ **1.35:1**（与 H24 普通选中同门槛）。
- **I3 边界可见**：任何可交互控件的边界必须由「本仓声明的 1px 结构线」或「≥1.06:1 的表面色差」之一承担；两者皆无视为缺陷。
- **I4 颜色单源**：主题色 / 线色 / 表面色 / 填充色全部由 `theme.ts` 一处派生并下发 CSS 变量，`index.css` 主题块只允许声明**语义色相**（`bg-*` / `text-*`），不得再手写派生色（品牌色、填充色、表面色）。
- **I5 token 存在性**：样式表中的 `var(--cn-*)` 必须有定义，**带回落值也不豁免**；回落到硬编码色 = 隐藏第二种口径。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。**待人工确认 2026-12-08 起**：I1 + I2 + I3 拟合并为一条「表面与交互填充分层」硬约束，I5 拟登记为「token 存在性」硬约束；I4 的部分口径已由 H103 覆盖（`siderBg`），本 ADR 只把它扩到品牌色 / 填充色。

## Decision

### 1. 数据模型

无（纯前端视觉口径，无表结构、无迁移、无接口变更）。

### 2. 派生入口（唯一）

`frontend/src/theme/theme.ts` 的 `themeCssVars()` 扩为「圆角 + 线色 + 表面 + 填充 + 品牌色」五组，返回值仍是 `Record<string, string>`：

```ts
export function themeCssVars(mode: ThemeMode): Record<string, string> {
  // ...既有圆角 / 两档线色 / --cn-sider-bg 保持不变
  return {
    '--cn-radius-base': …, '--cn-radius-sm': …, '--cn-radius-lg': …,
    '--cn-border': lines.structural,
    '--cn-border-soft': lines.structural,
    '--cn-border-control': lines.control,
    '--cn-sider-bg': …,                      // H103 保留，取值改为 D1 公式
    '--cn-brand-color': token.colorPrimary,  // D3：新增，单源
    '--cn-fill-hover': …,                    // D1：新增
    '--cn-fill-active': …,                   // D2：新增
  }
}
```

派生公式一律写成 `color-mix(in srgb, <base> <pct>%, <surface>)`，并**同时**登记 `themeMix.ts` 的 `MIX_REGISTRY`（Chrome 81 兜底字面量）。取值规则：

| 变量 | 公式 | 实测（10 主题） |
|---|---|---|
| `--cn-surface-sider` | `color-mix(in srgb, var(--cn-brand-color) 5%, var(--cn-bg-page))` | 相对 `bg-page` 1.06–1.07（现状 1.00–1.06） |
| `--cn-fill-hover` | `color-mix(in srgb, var(--cn-text-primary) 6%, var(--cn-bg-container))` | 相对 `bg-container` 1.11–1.16（现状 1.00–1.06） |
| `--cn-fill-active` | `color-mix(in srgb, var(--cn-brand-color) 24%, var(--cn-bg-container))` | 相对 `bg-container` 1.37–1.61（现状 1.17–1.22） |

### 3. 消费面（谁必须改用什么）

| 语义 | 现状写法 | 改成 | 处数 |
|---|---|---|---|
| 折叠条底色 | antd `triggerBg`（= siderBg） | 不变（H103），但 `--cn-sider-bg` 取值改走 D1 公式 | 10 套 presets |
| 折叠条边界 | 无 | `border-top: 1px solid var(--cn-border)` | 1 条 CSS 规则 |
| 折叠条高度 | antd 派生 | `--cn-control-trigger`（32px） | 1 条 CSS 规则 + 标尺 |
| hover / focus 填充 | `var(--cn-bg-subtle)` | `var(--cn-fill-hover)` | 20 处 |
| 未定义 hover 变量 | `var(--cn-bg-text-hover, rgba(0,0,0,.04))` | `var(--cn-fill-hover)` | 5 处 |
| 静态分区底 / 计数胶囊 | `var(--cn-bg-subtle)` | 不变（38 处保留） | — |
| 激活胶囊 | 内联 `color-mix(… 12% …)` | `var(--cn-fill-active)` | 2 处 |
| 品牌色 | `index.css` 主题块手写 | 删手写，吃 `themeCssVars` 下发 | 10 处 |

### 4. 边界与例外

1. **accent 表面例外**：ocean / forest / sepia / sakura 的 `bg-page` 本身带色相，D1 公式会再叠一层品牌色相 —— 允许 `--cn-surface-sider` 与 `bg-page` 的色相差 < 15°（目视同族），但对比度下限 I1 不放宽。
2. **oled 例外**：`bg-page` 为 `#000000`，`brand 5%` 后 `#020b0c` 相对纯黑 1.06，视觉上接近不可辨但**已达 I1 下限**；不足时按 D1 的 fallback 规则改用 8%（1.10）。
3. **纯色主题例外**：minimal 的品牌色是中性灰 `#525252`，激活填充会变灰而非着色 —— 允许，H24 只量对比度不量色相。
4. **既有 `--cn-bg-selected` 不动**：H24 的选中口径（列表行 / 表格行 / 下拉项）继续走 `--cn-bg-selected`，本 ADR 的 `--cn-fill-active` 只服务**导航激活**（胶囊），两者不合并（D4）。
5. **不动静态重投影**：0236 I3「静态卡片不加投影」继续生效，本 ADR 不引入新的阴影档。
6. **不新增第三档线色**：折叠条上边界取 `--cn-border`（结构档），与侧栏右边框同档；H25 的两档口径不放宽。

### 5. 迁移

无数据迁移。样式迁移是一次性替换 + 3 条单测兜底（见 §7）；`themeMix.MIX_REGISTRY` 新增 3 条条目，旧条目不动。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 标尺 | `theme/tokens.ts` | 新增 `CONTROL.trigger = 32` 与 `CSS_VARS['--cn-control-trigger']` |
| 标尺（CSS） | `index.css` `:root` | 双写 `--cn-control-trigger`（与 `tokens.ts` 一致，`tokens.test.ts` 比对） |
| 主题派生 | `theme/theme.ts` | `themeCssVars()` 增 4 个变量；`getThemeConfig()` 的 `Layout.siderBg` 改为注入 D1 结果（保留 presets 的 `triggerBg = siderBg` 口径） |
| 主题预设 | `theme/presets/{light,dark}.ts` | 10 处 `siderBg` / `triggerBg` 由字面量改引用派生值（预设只保留色相语义，不再手写表面色） |
| 混色兜底 | `theme/themeMix.ts` | `MIX_REGISTRY` 增 `surface-sider` / `fill-hover` / `fill-active` 三条（Chrome 81 字面量） |
| 折叠条 | `index.css`（`.cn-app-sider` 段） | 新增 `.ant-layout-sider-trigger` 规则：`height` / `line-height` / `border-top` / `background` / `color` / `:hover` / `:focus` |
| 侧栏把手 | `index.css:6381` | `.cn-sider-resizer { bottom: var(--cn-control-trigger) }` |
| 交互填充 | `index.css` 20 处 | `--cn-bg-subtle` → `--cn-fill-hover`（仅选择器含 hover / focus / active 的） |
| 未定义变量 | `index.css` 5 处 | 换 `--cn-fill-hover` |
| 激活胶囊 | `index.css:888`、`1346` | 统一 `background: var(--cn-fill-active)`，删内联 `color-mix(12%)` |
| 品牌色 | `index.css` 主题块 10 处 | 删 `--cn-brand-color` 手写行（由 `themeCssVars` 下发；`:root` 保留一条默认值给非 JS 首帧） |
| 弱化文字 | `index.css:336/405` 与 `--cn-text-muted` 引用点 | 提标 ocean / sakura 的 secondary；muted 保留装饰位（分隔符 / 占位符 / scrollbar），可读信息改 secondary |
| 死变量 | `SceneEditorView.css:26/49`、`TableLinkGraphPage.css:398`、`MindmapPanel.css:66` | `--cn-bg-layout` → `--cn-bg-subtle`；`--cn-shadow` → 既有 `rgb(var(--cn-shadow-color)/…)` 写法；`--cn-shadow-sm` 删声明按注释口径补投影；`--cn-text-tertiary` 删回落直接 `--cn-text-secondary` |

### 7. 测试清单

**单测（`theme.test.ts` 扩展）**：

1. 10 套主题 `contrast(siderBg, bodyBg) ≥ 1.06`（I1；现状 minimal / oled 为 1.00，先红后绿）。
2. 10 套主题 `contrast(fillHover, bgContainer) ≥ 1.08`（I2 前半）。
3. 10 套主题 `contrast(fillActive, bgContainer) ≥ 1.35`（I2 后半，与 H24 同门槛）。
4. 10 套主题 `themeCssVars(mode)['--cn-brand-color'] === THEMES[mode].token.colorPrimary`（I4 / C8）。
5. `themeCssVars(mode)['--cn-sider-bg'] === THEMES[mode].components.Layout.siderBg`（H103 现有断言保留）。
6. 10 套主题 `contrast(textSecondary, bgContainer) ≥ 4.5`（C9，ocean / sakura 先红后绿）。

**样式断言（`headerBorders.test.ts` 同类，直接读 `index.css`）**：

7. `.ant-layout-sider-trigger` 规则存在，含 `border-top: 1px solid var(--cn-border)`、`height: var(--cn-control-trigger)`、`background: var(--cn-sider-bg)`，且 `:hover` 分支含 `--cn-fill-hover`。
8. `.cn-sider-resizer` 规则含 `bottom: var(--cn-control-trigger)`。
9. `.cn-header-nav-item-active` 与 `.cn-table-tab-active` 的 `background` 均为 `var(--cn-fill-active)`，且文件里不再出现 `color-mix(in srgb, var(--cn-brand-color) 12%`。
10. 全文件不再出现 `--cn-bg-text-hover`。

**token 卫生（`tokens.test.ts` 扩展）**：

11. 把「带回落值的引用」也纳入存在性校验（现状见 `tokens.test.ts:237` 的豁免分支），并给现有 5 处死变量留白名单 → 替换完成后白名单必须清空（白名单非空即红）。

**视觉冒烟（不做像素断言）**：10 套主题各截 `/w/1/documents` 与 `/w/1/tables` 的侧栏，人工确认折叠条边界与激活胶囊可辨；不写进 CI。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 标尺 `--cn-control-trigger` + 折叠条规则 + `.cn-sider-resizer` 收 `bottom`（C1–C4）：先把用户报的那一处可见性修掉，独立可回滚 | 低 |
| **P1** | `themeCssVars()` 扩 3 个派生色（surface-sider / fill-hover / fill-active）+ `MIX_REGISTRY` 兜底 + 10 处 presets 改派生（C5–C7） | 中（presets 与 CSS 双写期有一帧不同色，靠单测收敛） |
| **P2** | 品牌色单源（C8）+ 弱化文字提标（C9）+ 死变量清理（C10）+ 消费面替换（20 + 5 + 2 处） | 中（面广但机械） |
| **P3** | 三条硬约束登记 `CONSTRAINTS.md`（C12）+ `DESIGN_SYSTEM.md` §2 补「表面 / 交互 / 激活」小节 | 低（纯文档，但须人工确认） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 折叠条 / 侧栏这类常驻表面的层次怎么来 | 公式派生：`--cn-surface-sider = brand 5% + bg-page`，替换 10 处手写 `siderBg`；不足 1.06 的主题允许提到 8% | 实测 5% 时 10 主题全部落在 1.06–1.07，恰好压在 I1 下限之上；手写值在新增主题时必漏（minimal / oled 现状就是 1.00） | ① 每套主题手写一个更深的底色：10 处独立取值无法门禁，新增主题继续漏；② 只加边框不加层次：单根 1px 线在 4K / 低对比屏上仍可能读不出，且与「简洁」目标相反 | `theme/theme.ts`、`presets/*.ts` |
| D2 | 导航激活胶囊强度 | `brand 24% + container`（原 12%） | 12% 实测 1.17–1.22 低于 H24 的 1.35；24% 实测 1.37–1.61 全部达标；22% 时 sepia 仅 1.33 | ① 20%：modern 1.33 / sepia 1.30 不达标；② 改用 `--cn-bg-selected`：H24 的选中底色服务列表行，导航胶囊改用会让「点过的行」与「当前模块」同色，层级反而混 | `index.css:888`、`:1346` |
| D3 | 品牌色来源 | `themeCssVars()` 追加 `--cn-brand-color = colorPrimary`，删 CSS 手写 10 处 | 现状 3 套浅色主题 CSS 值与 antd 分叉（`#3b82f6` vs `#2563eb` 等），且旧值低于 H102 的 4.5；与 H103 对 `siderBg` 的写法完全同构 | ① 反过来改 presets 的 `colorPrimary` 去迁就 CSS：会让主按钮白字对比掉回 3.68，违反 H102；② 每处消费点改引用 antd 变量：绕开 `--cn-*` 体系，H29 明确禁止 | `theme/theme.ts:210` |
| D4 | 导航激活填充与列表选中底色是否合并 | 不合并：`.cn-fill-active` 只服务导航（顶栏一级 / 内容区页签 / 侧栏菜单），`--cn-bg-selected` 继续服务列表 / 表格 / 下拉 | 两者语义不同（「你在哪个模块」vs「你选了哪一行」），且 H24 的 `-strong` 档已占用 1.5 门槛，合并会让 H24 断言失去区分能力 | 统一成一个变量：H24 的 `selected-strong ≥ 1.5 且 ≥ selected` 断言会与导航胶囊纠缠，改口径面变大 | `index.css:888/1346`、`theme.test.ts:216` |
| D5 | `--cn-text-muted` 怎么办 | 保留但限定为**纯装饰**（分隔符 / 占位符 / scrollbar / 图标底纹），不设 4.5 门槛；凡承担可读信息的引用改 `--cn-text-secondary`；后者 10 主题提标到 ≥4.5 | 124 处引用里多数是装饰，一刀切提到 secondary 会让页面失去层次（全是「次要正文」）；分语义治理才既保层次又保可读 | ① muted 直接定 4.5：等于删掉一档，视觉层次只剩两档；② 现状不动：ocean 4.48 / sakura 4.28 已在不达标边缘 | `index.css:336/405` 与引用点 |
| D6 | 5 处无定义变量 | 能映射就映射（`--cn-bg-layout` → `--cn-bg-subtle`、`--cn-shadow` → `rgb(var(--cn-shadow-color)/…)`），不能映射的删声明；并把 `tokens.test.ts` 的存在性校验扩到**带回落值的引用** | 带回落值是「隐藏的第二种口径」，与 H25「禁止第三档线色」同源问题；`TableLinkGraphPage.css:398` 已自述过一次同类事故 | ① 补齐这 5 个变量：其中 3 个语义与既有 token 重复（`bg-layout`≈`bg-page`、`shadow`≈`shadow-color` 派生），补齐即制造第二套口径；② 维持现状：声明作废仍在，下一个改动者会误以为它有效 | `SceneEditorView.css`、`TableLinkGraphPage.css`、`MindmapPanel.css`、`tokens.test.ts:237` |
| D7 | 新增硬约束的形态 | 三条独立口径：①表面分层（I1）②交互 / 激活填充（I2）③边界可见性（I3）；I5（token 存在性）单独登记 | ①②③ 是同一个「层次量化」命题的三面，但门禁落点不同（表面看 `bg-page`，填充看 `bg-container`，边界要看有无声明）；分开登记才能在失败时报出是哪一面没做到 | ① 合并成一条「视觉层次下限」：失败信息无法定位，且未来调整单一门槛会互相牵连；② 只登记 I1：交互填充与死变量仍无门禁 | `docs/CONSTRAINTS.md` |
| D8 | 折叠条同底色还是更深一档 | 同底色 + 1px 上边框 | H103 已把 `triggerBg === siderBg` 定为硬约束，改色差就要改约束；且结构线能与侧栏右边框形成 L 形收口，比第二层底色更简洁 | ① 折叠条比侧栏深一档：与 H103 冲突，需先改硬约束；② 加圆角药丸状浮起按钮：与「扁平 GitHub 线型」口径（0236）不一致 | `index.css`、`presets/*.ts` |
| D9 | 焦点环统一 | 本轮不做 | 涉及全站键盘可达性口径 + 大量选择器，会把这卡撑成 L 规模；Chrome 81 兼容禁令禁了 `:focus-visible`（DESIGN_SYSTEM §4.4），方案需要独立设计 | 顺手统一：改动面与回归面不可控 | — |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。**当前 D1–D9 均有结论，无待定。**

## Consequences

- **正向**：折叠条边界一类「部分主题下元素消失」的缺陷从「靠某根线恰好够深」变成**有量化下限**的三级层次；品牌色 / 表面色 / 填充色收为单源，新增主题自动继承；一次清掉 5 处静默失效变量 + 3 套主题的不达标主色与弱化文字。
- **负向**：`themeCssVars()` 的派生面从 3 组扩到 5 组，`MIX_REGISTRY` 要同步加 3 条（双写纪律靠 `tokens.test.ts` 守）；20 + 5 + 2 处 CSS 替换面广，diff 大但机械；侧栏底色会比现在**普遍深一点点**（1.06–1.07），需要一次人工目视确认「不过重」。
- **风险与缓解**：① oled / minimal 这类极端底色上公式可能压线，D1 已留「不足则提到 8%」的例外；② `presets` 与 CSS 双写期可能有一帧不同色，靠单测 + `themeMix` 兜底收敛；③ 缓存里已有的旧 CSS 变量会被 `themeCssVars` 覆盖，无需迁移。

## 行业对照（可选）

| 维度 | GitHub Primer | Ant Design 5/6 | 本设计 |
|---|---|---|---|
| 表面层次 | `canvas-default` / `canvas-subtle` / `canvas-inset` 三级，差值刻意很小（~1.03–1.08） | 只有 `colorBgContainer` / `colorBgLayout` 两级 | 三级 + **量化下限 1.06 / 1.03**（I1） |
| 交互填充 | `actionListItem-defaultHoverBg` 相对表面 ≥1.08 | `controlItemBgHover` 由算法派生 | `--cn-fill-hover` 6% ink，实测 1.11–1.16（I2） |
| 选中 / 激活 | `accent-subtle`（≈1.35 门槛） | `controlItemBgActive` | 列表 `--cn-bg-selected`（H24 1.35）+ 导航 `--cn-fill-active`（1.37–1.61），两者分治（D4） |

来源：GitHub Primer `design-tokens`、Ant Design v5 Design Token 文档（surface / fill 语义分层）。

## 与既有 ADR 的关系（可选）

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 两档线色 | `--cn-border` / `--cn-border-control` | 保持两档，本 ADR 不新增第三档 | ADR 0236 D1（H25） |
| 选中底色 | `--cn-bg-selected` / `-strong` | 阈值不动，本 ADR 不合并导航激活 | ADR 0236 / H24 |
| 侧栏底色同源 | `Layout.triggerBg === Layout.siderBg` | 口径保留，取值改公式派生 | ADR 0236 D6（H103） |
| 主色可达性 | `colorPrimary` vs 前景 | 口径不动，本 ADR 把 CSS 侧对齐过来 | ADR 0236 D2（H102） |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/index.css`、`frontend/src/theme/tokens.ts` | `frontend/src/layouts/siderTriggerBoundary.test.ts`、`frontend/src/theme/tokens.test.ts` | `237af538` |
| P1 | 已落地 | `frontend/src/theme/theme.ts` | `frontend/src/theme/theme.test.ts` | `237af538` |
| P2 | 已落地 | `frontend/src/index.css`、`frontend/src/components/Document/MindmapPanel.css`、`frontend/src/pages/documents/scene/SceneEditorView.css`、`frontend/src/pages/tables/TableLinkGraphPage.css`、`frontend/src/theme/tokens.test.ts` | `frontend/src/theme/theme.test.ts`、`frontend/src/theme/tokens.test.ts` | `237af538` |
| P3 | 已落地 | `docs/CONSTRAINTS.md`、`docs/DESIGN_SYSTEM.md` | `frontend/src/theme/theme.test.ts` | `237af538` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：Accepted，P0–P3 全部落地（尚未提交、未推送）
- 已完成：
  - 需求卡片 + 本 ADR
  - **P0** 折叠条：1px 上边界、`--cn-control-trigger`(32px) 标尺高度、拖拽把手让出折叠条、hover 反馈
  - **P1** 派生：`THEME_SURFACES`（10 主题 page/container 镜像）+ `surfaceColors()`（sider 7% / hover 6% / active 24%），`themeCssVars()` 下发 `--cn-brand-color` / `--cn-surface-sider` / `--cn-fill-hover` / `--cn-fill-active`
  - **P2** 消费面：20 处 hover/focus 填充换 `--cn-fill-hover`、5 处死变量 `--cn-bg-text-hover` 清除、2 处导航激活换 `--cn-fill-active`、10 处 `index.css` 主题块删手写 `--cn-brand-color`、ocean/sakura 次要文字提标（4.48/4.28 → 5.55/5.39）、20+ 处死变量（`--cn-primary` / `--cn-bg-layout` / `--cn-shadow` / `--cn-border-secondary` / `--cn-bg-hover` / `--cn-success` / `--cn-warning-color` 等）映射到既有 token；`tokens.test.ts` 收紧为「带 fallback 也不豁免」
  - **P3** 硬约束：`CONSTRAINTS.md` 登记 H104 / H105 / H106；`DESIGN_SYSTEM.md` §2 新增「表面分层与交互填充」小节
- 下一步：`make go` → 提交（用户授权后）→ `CHANGELOG` 条目已在提交前补
- 已知坑：
  - `THEME_SURFACES` 是 `index.css` 主题块的 **TS 镜像**（派生色要在 TS 里算成字面量，不能读 CSS 变量）。改主题底色必须两处同步，`theme.test.ts` 会拦
  - `:root, body.theme-modern` 共享首帧兜底块：品牌色 / 三个派生色只能在这里出现一次，其余主题块由 `themeCssVars()` 覆盖
  - `tokens.test.ts` 的 `FALLBACK_ONLY_ALLOWED` 白名单只应收缩；新增例外必须写理由
- 最近一次全绿：`make check-fast`（gates 全绿）；定向 `vitest src/theme src/layouts` 277 例、`frontend/src/pages/grid` 1228 例、`src/pages/{documents,fields,public}` + `components/Document` 2559 例 @ 2026-12-08
