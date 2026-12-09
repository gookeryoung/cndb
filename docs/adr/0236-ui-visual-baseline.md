# ADR 0236: 界面视觉基线 v2（两级描边 + 主色可达性 + 表面层次）

Status: Implemented（全期落地，2026-12-07）
Date: 2026-12-07
Related: `frontend/src/theme/theme.ts`、`frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts`、`frontend/src/theme/presets/common.ts`、`frontend/src/theme/tokens.ts`、`frontend/src/theme/ThemeProvider.tsx`、`frontend/src/theme/theme.test.ts`、`frontend/src/theme/tokens.test.ts`、`frontend/src/index.css`、`docs/DESIGN_SYSTEM.md`、`docs/CONSTRAINTS.md`
需求卡片: `docs/requirements/0236-ui-visual-baseline.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「主题配色……更加美观专业」 | 只改不达标的三套浅色主题主色（`modern` / `ocean` / `forest`），D2 给出取值；达标主题一律不动，把视觉变动面压到最小 |
| C2 | 「UI 美化」 | 单值线色拆成两档：结构线 `--cn-border`（= `--cn-border-soft`）与控件线 `--cn-border-control`；静态边界仍 1px，D1 / D3 |
| C3 | 「结合同类应用」 | 按 GitHub Primer 的 `border-default`（结构）/ `border-control`（控件）两级取值，见「行业对照」 |
| C4 | 「美观专业」 | 表面靠底色差分级：`bg-page` / `bg-container` / `bg-subtle` 三级；结构线相对容器压到 1.35–1.6:1；静态卡片仍不加投影，D4 |
| C5 | 「页面主题配色」 | 线色只由 `theme.ts` 一处派生，presets 与 `index.css` 主题块只保留「结构 / 控件」两档取值；D1 / D5 |
| C6 | 「UI 美化」 | 10 套主题的 `Layout` 补 `triggerBg` / `triggerColor`，折叠条不再落回 antd 默认 `#002140`，D6 |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

现状逐条核对（以代码为准，标注文件与行号）；编号沿用卡片「现状影响面」，ADR 新发现的条目续编。

实测手段：本地 `vite` dev + 已 seed 的实例，取 `getComputedStyle` 与 `document.querySelector` 读数（工作区 `/w/1/tables`、`/w/1/tables/1`、`/home`、`/w/1/stats`），对比度按 WCAG 相对亮度公式算。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | `lineColor(mode)` 把 `colorBorder` / `colorBorderSecondary` / `colorSplit` 一律覆盖成同一个值（浅色 `#6e7781` / 深色 `#8b949e`） | `frontend/src/theme/theme.ts:145`、`frontend/src/theme/theme.ts:159` | 卡片 / 列表 / 表格网格 / 输入框 / 按钮共用一档线色；结构线相对白底对比度 **4.55:1**，等于把「控件级描边」用到了所有静态边界上，整页读起来像线框稿 | 确认 C2 / C3 |
| 2 | presets 顶层 `token` 里的 `colorBorder` / `colorBorderSecondary` / `colorSplit` 全部是**死值**：各浅色主题写 `#d1d9e0`（`minimal` `#d4d4d4`、`github-light` `#6e7781`），深色主题写 `#8b949e` | `frontend/src/theme/presets/light.ts:14`、`frontend/src/theme/presets/light.ts:39`、`frontend/src/theme/presets/dark.ts:16` | 作者本意就是「卡片用软线、控件用深线」，被第 1 行无差别覆盖；实测 **30 处**声明永不生效（`light.ts` 21 / `dark.ts` 9），读代码的人会误判当前视觉 | 确认 C5 |
| 3 | `index.css` 各主题块声明的 `--cn-border`（ocean `#cfe2e8`、forest `#d3e4d5`、sepia `#ddcfae`、sakura `#f2d9e5`、midnight `#383150`）与 `--cn-border-soft`（`#d1d9e0` 等）同样是死值 | `frontend/src/index.css:200`、`frontend/src/index.css:244`、`frontend/src/theme/theme.ts:183` | `themeCssVars()` 把两者都写成 `lineColor()`，再由 `ThemeProvider` 内联到 `html` / `body` 压过主题 class；第 2 条的死值同样发生在 CSS 侧 | 确认 C5 |
| 4 | 主色 + 反色文字（13px 正文口径）对比度：`modern #3b82f6` **3.68:1**、`ocean #0891b2` **3.68:1**、`forest #16a34a` **3.30:1**，均低于 WCAG AA 的 4.5:1 | `frontend/src/theme/presets/light.ts:10`、`frontend/src/theme/presets/light.ts:116`、`frontend/src/theme/presets/light.ts:159`、`frontend/src/theme/theme.ts:115` | 主按钮（`新增行` / `全部` / `登录`）与 Segmented 激活项都是这批「白字压浅色」，可读性不达标；`SEGMENTED_ON_PRIMARY` 已按主题硬编码前景色，改主色须同步 | 确认 C1 |
| 5 | `Layout` 组件 token 只声明 `headerBg` / `siderBg` / `bodyBg`，从未声明 `triggerBg` / `triggerColor` | `frontend/src/theme/presets/light.ts:21`、`frontend/src/theme/presets/dark.ts:56` | 侧栏底部折叠条取 antd 默认 `rgb(0,33,64)`（实测），在浅色侧栏 `#f6f8fa` 与深色侧栏 `#0d1117` 上都留下一条与主题无关的深蓝带 | 确认 C6 |
| 6 | H25 把「单一中性线色 + `--cn-border-soft` 同值」写成硬约束，`theme.test.ts` 用同一口径断言 | `docs/CONSTRAINTS.md:62`、`frontend/src/theme/theme.test.ts:243` | 改线色层次 = 改硬约束 + 改单测，属人工卡点，不能在实现期顺手放宽 | 确认 C2 |
| 7 | H24 规定选中态对比度阈值，`--cn-bg-selected` 由 CSS 主题块给定 | `docs/CONSTRAINTS.md:61`、`frontend/src/index.css:207` | 本期不动选中态取值，避免与 H24 阈值打架（边界见 D7） | 排除 |
| 8 | 界面美化相关的另外三块（页头三条横栏、表格标签 14 色相、主题选择器双控件）已定位但不在本期 | `frontend/src/layouts/MainLayout.tsx:1518`、`frontend/src/utils/tagColors.ts:243`、`frontend/src/pages/settings/SettingsModal.tsx` | 与线色 / 主色派生无耦合，另立需求；本期先落视觉底座，避免标签与排版改动反复返工 | 新增（排除出本期） |

**核心缺陷（需求要补的）**：现在只有**一根线色标尺**在表达所有边界语义——「卡片与页面的分界」和「输入框与页面的分界」被压成同一个值，于是表面层次只能靠加深描边来区分，越加越像线框；同时主题文件里为此准备的软线取值全部失效——presets 30 处 + `index.css` 主题块 20 处（`--cn-border` / `--cn-border-soft` 各 10），合计 50 处无人敢删的死声明。

设计目标（不变量）：

- **I1 两档线色，1px 不变**：静态边界仍只用 1px；线色只允许两档——结构档（卡片 / 列表 / 表格 / 分割线）与控件档（输入 / 按钮 / 选择 / 日期 / 搜索）。禁止出现第三档手写线色。
- **I2 主色可达性**：每套主题「主色底 + 该主题规定的前景色」对比度 ≥ 4.5:1，由单测遍历 10 套主题断言，新增主题自动纳入。
- **I3 表面分级**：结构线相对容器的对比度落在 1.35:1–1.6:1 区间（下限保证表格行仍读得清，上限保证不回到线框感），页面底色相对容器 ≥ 1.02:1；静态卡片不加投影。
- **I4 派生唯一入口**：`colorBorder` / `colorBorderSecondary` / `colorSplit` / `--cn-border*` 全部由 `theme.ts` 一处派生，presets 与 `index.css` 主题块不再各自手写线色。
- **I5 Layout 子区域取主题色板**：折叠条等 `Layout` 子区域的底色 / 前景必须由该主题 `siderBg` / 文本色派生，不得落回 antd 默认色板。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR 0236 I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。**已登记（2026-12-07 人工确认）**：I1 + I3 + I4 并入 H25 改写，I2 登记为 H102，I5 登记为 H103。

## Decision

### 1. 数据模型

无（纯前端视觉口径，无表结构、无迁移、无接口变更）。

### 2. 线色派生（唯一入口）

`frontend/src/theme/theme.ts` 把 `lineColor(mode)` 拆成两档并保留旧导出：

```ts
export function lineColors(mode: ThemeMode): { structural: string; control: string }
export function lineColor(mode: ThemeMode): string // 兼容既有 import，返回 structural
```

`getThemeConfig()` 的注入顺序改为「结构档 → 控件档」，不再把三个 token 写成一值：

| antd token | 取值 | 覆盖的组件面 |
|---|---|---|
| `colorBorder` | 控件档 | Input / Select / DatePicker / InputNumber / Button 默认态 / Search |
| `colorBorderSecondary` | 结构档 | Card / List / Table 外框 / Descriptions / Tabs 底线 |
| `colorSplit` | 结构档 | 表格内部网格线 / 分割线 |

`themeCssVars()` 同步下发三个 CSS 变量：

| 变量 | 取值 | 语义 |
|---|---|---|
| `--cn-border` | 结构档 | 静态边界（卡片 / 列表 / 面板 / 表格容器） |
| `--cn-border-soft` | 结构档（与 `--cn-border` 同值） | 保留既有语义「更淡的内部分隔」，不新增第三档 |
| `--cn-border-control` | 控件档 | 可交互控件的边界（手写样式用） |

取值（沿用 Primer 两级，10 套主题共用，不按主题色相派生）：

| 主题组 | 结构档 | 控件档 | 结构相对容器 | 控件相对容器 |
|---|---|---|---|---|
| 浅色（modern / github-light / minimal / ocean / forest / sepia / sakura） | `#d1d9e0`（`minimal` 用 `#d4d4d4`） | `#6e7781` | 1.43:1 | 4.55:1 |
| 深色（github-dark / midnight / oled） | `#30363d` | `#8b949e` | 1.42:1 | 6.15:1 |

`minimal` 的结构档保留其原有的 `#d4d4d4`（该主题的中性灰基调），其余浅色主题统一到 `#d1d9e0`。

### 3. CSS 侧迁移清单（两档线色落地）

`--cn-border` 在 `index.css` 有 170 处引用，绝大多数是静态边界，**默认不改**；只有「边界即控件」与「需要可见性而非边界」的少数规则要换档：

| 类别 | 处理 | 实测命中 |
|---|---|---|
| 手写控件边界 | 改用 `--cn-border-control` | `.ant-btn-default:not(:disabled)`（含 `:hover`）、`.ant-input` / `.ant-input-affix-wrapper`（含 `:hover`）、`.cn-scope-search`、`.cn-header-btn-outlined`、`.cn-seg-scroll-btn` —— 共 8 条规则 |
| 需要可见性的非边界用途 | 改用 `--cn-border-control` 或 `--cn-text-muted` | 滚动条 `scrollbar-color` / `::-webkit-scrollbar-thumb`、`.cn-sider-resizer` 拖拽把手 |
| 静态边界 | 不动 | 卡片、面板、列表、`.cn-app-header` 底线、`.ant-card` / `.ant-modal-content` / `.ant-drawer-content` / `.ant-popover-inner` / `.ant-dropdown-menu` 外框 |
| 由 antd token 驱动的控件 | 不动 | 已由本章 §2 的 `colorBorder` 分档覆盖，无需逐条改 |

### 4. 表面层次

只调底色分级，不动描边宽度与投影口径：

| 面 | 变量 | 取值 | 说明 |
|---|---|---|---|
| 页面底 | `--cn-bg-page` | 浅 `#f6f8fa`（`github-light` / `minimal` 保持自身 `#ffffff` / `#fafafa`）、深 `#010409` | 现有取值微调，与容器底差 1.065:1 |
| 容器 | `--cn-bg-container` | 浅 `#ffffff`、深 `#161b22` | 卡片 / 面板 / 表格容器 |
| 次底 | `--cn-bg-subtle` | 浅 `#f6f8fa`、深 `#0d1117` | 表头、卡片头、侧栏 |

静态卡片与面板不加投影（H25 的「禁止静态重投影」原样保留）；浮层继续用既有的 `--cn-shadow-color` 派生投影。

### 5. API 变更清单

无。

### 6. 边界与例外

1. **不动 1px 与禁重投影**：本期只放宽「单一色值」，H25 的 1px、禁 1.5px 静态粗描边、禁静态重投影三条原样保留。
2. **不动选中态**：`--cn-bg-selected` / `--cn-bg-selected-strong` 取值不变，H24 阈值继续有效（Context #7）。
3. **不动 `minimal` / `sepia` / `sakura` / `github-*` 主色**：仅 3 套浅色主题主色换档；深色主题主色实测 6.30–10.96:1，无需调整。
4. **第三方组件不深改**：bpmn-js / excalidraw / mermaid / codemirror 内部配色走各自既有 token，不在本期收敛。
5. **其它三块明确不在本期**：页头三条横栏合并、表格标签降噪（14 色相 → ≤6 色）、主题选择器预览重做（Context #8）。

### 7. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 主题派生 | `frontend/src/theme/theme.ts` | `lineColor` 拆 `lineColors`；`getThemeConfig` 三 token 分档；`themeCssVars` 增 `--cn-border-control`；`SEGMENTED_ON_PRIMARY` 与主色同步 |
| 主题预设 | `frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts` | D2 的 3 套主色换档；10 套 `Layout` 补 `triggerBg` / `triggerColor`；删除被覆盖的 `colorBorder` / `colorBorderSecondary` / `colorSplit` 死值 |
| 标尺 | `frontend/src/theme/tokens.ts` | `CSS_VARS` 增 `--cn-border-control`（与 `index.css` `:root` 双写，`tokens.test.ts` 校验） |
| 主题注入 | `frontend/src/theme/ThemeProvider.tsx` | 内联变量白名单补 `--cn-border-control` |
| 全局样式 | `frontend/src/index.css` | Decision §3 的 8 条控件规则换档；滚动条 / 拖拽把手换档；各主题块 `--cn-border` 与 `--cn-border-soft` 改为结构档取值 |
| 文档 | `docs/DESIGN_SYSTEM.md`、`docs/CONSTRAINTS.md` | `DESIGN_SYSTEM.md` §「线条与描边」改两级口径（P2 随实现收口）；`CONSTRAINTS.md` 的 H25 改写与 H102 / H103 登记已完成 |

### 8. 测试清单

**判定层（单测）**：

- `theme.test.ts`：`lineColors()` 取值（浅 `#d1d9e0` / `#6e7781`，深 `#30363d` / `#8b949e`，`minimal` 结构档 `#d4d4d4`）；`getThemeConfig` 的 `colorBorder === control`、`colorBorderSecondary === colorSplit === structural`；`lineWidth === 1` 不变。
- `theme.test.ts`：新增「主色可达性」用例，遍历 `THEME_MODES` 断言对比度 ≥ 4.5（沿用 H24 用例的相对亮度函数）。
- `theme.test.ts`：新增「折叠条取主题色板」，遍历 10 套断言 `Layout.triggerBg === Layout.siderBg`。
- `theme.test.ts`：原「`--cn-border` / `--cn-border-soft` 同值」用例改为「三变量两档」断言，并保留 CSS 不含 `1.5px` 静态描边的检查。
- `tokens.test.ts`：`--cn-border-control` 在 `:root` 与 `CSS_VARS` 双写一致。
- `ThemeProvider.test.tsx`：`html` / `body` 内联变量包含 `--cn-border-control`（`--cn-border` 仍写 body 以压过主题 class）。

**接口层**：无（不涉及后端）。

**迁移 / 备份**：无（无表结构变更）。

**e2e（前端）**：**未落地（2026-12-07）**。原计划新增 `frontend/tests/e2e/critical/theme-surface.spec.ts`（对齐 `typography.spec.ts`，断言计算样式而非截图）：卡片计算边框色 = 结构档、输入框计算边框色 = 控件档、`.ant-layout-sider-trigger` 计算底色 = 侧栏底色；两套主题各跑一遍。

> 实际改由单测覆盖等价断言：`theme.test.ts` 的 I4 用例逐主题断言 `colorBorder !== colorBorderSecondary`（漏改即红），H103 用例断言 `Layout.triggerBg === siderBg`。**差额**：单测验的是 token 派生结果，不是浏览器里的计算样式——如果某处 CSS 硬编码线色绕过了 token，单测抓不到而 e2e 能抓到。补 e2e 的触发条件：下一次前端 e2e 套件扩容时一并加。

### 9. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 3 套主色换档 + `SEGMENTED_ON_PRIMARY` 同步 + 10 套 `triggerBg` / `triggerColor` + 主色与折叠条单测（**不动 H25**） | 低（无口径变更，纯取值修正） |
| **P1** | 两级线色：`lineColors` / `getThemeConfig` / `themeCssVars` / `tokens.ts` / `ThemeProvider` + D3 迁移清单 + 各主题块结构档取值 + 单测改写 + e2e | 中（改 H25 与 `theme.test.ts` 口径，触及 170 处 `--cn-border` 的语义，需逐屏目视回归） |
| **P2** | 表面分级取值 + 删除 presets 死值 + `DESIGN_SYSTEM.md` / H25 文档收口 + `make frontend-coverage` 全绿 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 线色模型 | 拆两档（结构 / 控件），`--cn-border` 与 `--cn-border-soft` 同取结构档，新增 `--cn-border-control` | Primer 的 `border-default` / `border-control` 本就是两级；单档无法同时表达「卡片分界要弱」与「输入框边界要清」 | ① 三档（结构 / 控件 / 强调）：第三档无人能稳定判定归属，必然长出第四档；② 保持单档、只整体调浅：输入框与页面底只剩 1.43:1，控件边界消失 | `frontend/src/theme/theme.ts` |
| D2 | 主色修正范围 | 只改 `modern` → `#2563eb`（5.17）、`ocean` → `#0e7490`（5.36）、`forest` → `#15803d`（5.02）；其余主题不动 | 仅这 3 套低于 4.5:1；改达标主题等于无收益的视觉扰动 | ① 全 10 套重排色板：变动面最大、评审成本最高；② 保留原主色、按钮文字改深色：`#1f2937` 压 `#16a34a` 仅 4.45:1，仍不达标 | `frontend/src/theme/presets/light.ts` |
| D3 | 结构档取值 | 浅色 `#d1d9e0`（`minimal` 保留 `#d4d4d4`、`sepia` 用暖调 `#d6cfc0`）、深色 `#30363d` | 相对容器 1.42–1.43:1，落在 I3 的 1.35–1.6:1 区间，且与 GitHub 实际卡片线一致；`sepia` 容器底偏暖（`#fbf6ea`），冷灰 `#d1d9e0` 实测仅 1.32:1 低于 I3 下限，故与 `minimal` 同例保留自身暖调结构档 `#d6cfc0`（1.44:1） | ① 复用各主题色相派生（ocean 青 / forest 绿）：10 套线色冷暖不一，正是既有 属性选择器兜底清理 之外的旧问题；② 直接用 `--cn-bg-subtle` 之外的中性灰 `#e5e7eb`：相对容器仅 1.2:1，弱到看不见 | `frontend/src/theme/theme.ts`、`frontend/src/index.css` |
| D4 | 表面层次手段 | 只靠底色三级 + 结构线，静态卡片不加投影 | H25 禁止静态重投影；底色差 1.065:1 足以分离，投影会把密集表格页变脏 | 卡片加 `0 1px 2px` 轻投影：与 H25 冲突且 500 行表格的滚动性能与视觉噪声都变差 | `frontend/src/index.css` |
| D5 | 死值处理 | 直接删除 presets 与主题块里被覆盖的线色声明，只留两档取值 | I4：同一语义只能有一个人写；保留死值会让下一个人以为改它就能改视觉 | 保留死值并加注释：注释会随下一次改动失效，属于同一类历史债 | `frontend/src/theme/presets`、`frontend/src/index.css` |
| D6 | 折叠条修法 | 10 套主题的 `Layout` 显式声明 `triggerBg`（= 该主题 `siderBg`）与 `triggerColor` | antd 默认 `#002140` 与 10 套主题全不匹配；显式声明后由主题决定 | 用 CSS 兜底覆盖 `.ant-layout-sider-trigger`：会在 10 套主题里各写一遍，且属新增 `[style*]` 式补丁 | `frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts` |
| D7 | 选中态是否同批调整 | 不动 `--cn-bg-selected*` | H24 有明确阈值门禁；本期目标与选中态无关，同批改动会把两类回归混在一起 | 与线色一起调：失败时无法判断是 H24 还是 H25 口径问题 | 无（明确不改） |
| D8 | H25 改写方式 | 保留「1px + 禁 1.5px + 禁静态重投影」，把「线色只用 `--cn-border`、`--cn-border-soft` 同值」改写为「线色只用两档：结构档 `--cn-border`（= `--cn-border-soft`）与控件档 `--cn-border-control`」 | 原约束的目的是防粗描边与重投影，与「几档线色」正交；改成两档不放松任何反例 | 新增一条 H 条目、H25 原样保留：两条约束会互相矛盾，`theme.test.ts` 无法同时满足 | `docs/CONSTRAINTS.md` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。**D8 与 I1 / I2 / I5 的 H 条目登记已于 2026-12-07 经人工确认落地**（H25 改写 + H102 / H103），实现期不得再改写这几条口径。

## Consequences

- **正向**：密集表格页与卡片页不再被同一深灰描边包住，表面层次回到「底色差 + 弱线」；主按钮与 Segmented 激活项达到 AA；50 处死值归零，线色只剩一个派生入口；深色主题的「铁窗感」同步缓解（`#8b949e` → `#30363d`）。
- **负向**：P1 触及 170 处 `--cn-border` 的语义，虽然有 D3 的迁移清单兜底，仍需逐屏目视回归；H25 与 `theme.test.ts` 同批改动，评审要同时看约束与单测。
- **风险与缓解**：① 「某处控件边界忘了换档」→ 由 `theme.test.ts` 的 I4 用例断言 `colorBorder !== colorBorderSecondary`（逐主题），漏改即红；e2e 计算样式层未做，见「测试清单」；② 深色主题结构线过淡导致表格行读不清 → I3 只约束结构线相对容器的对比度不低于 1.35:1 的下限（`#30363d` 实测 1.42:1），低于则回退 `#3d444d`；③ 主色换档影响品牌观感 → P0 单独成期，可单独回滚。

## 行业对照

| 维度 | GitHub Primer | Linear | Notion | 本设计 |
|---|---|---|---|---|
| 结构线（卡片 / 列表） | `border-default #d0d7de`（深色 `#30363d`） | 几乎不用线，靠底色分层 | 极淡 `rgba(55,53,47,0.09)` | `#d1d9e0` / `#30363d`（D3） |
| 控件线（输入 / 按钮） | `border-control #6e7781`（深色 `#8b949e`） | 1px 半透明白 / 灰 | 1px `rgba(55,53,47,0.15)` | `#6e7781` / `#8b949e`（D3） |
| 主色与文字对比度 | 主按钮 `#1f883d` 白字 5.1:1 | 主按钮统一深色底 | 主按钮 `rgba(35,131,226)` 白字 4.7:1 | ≥ 4.5:1（D2 / I2） |
| 表面层次 | page / canvas / inset 三级底色 | 三级底色 + 轻投影 | 三级底色，无投影 | 三级底色，静态无投影（D4） |

来源：[Primer Primitives — border](https://primer.style/foundations/primitives/color)、[Primer color usage](https://primer.style/foundations/color/usage)。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 线宽与静态投影 | `docs/CONSTRAINTS.md` H25 | 保持 1px、禁 1.5px、禁静态重投影；本期只改线色档位 | ADR 0236 D8（改写 H25 的线色子句） |
| 选中态阈值 | `docs/CONSTRAINTS.md` H24 | 不变，本 ADR 不触碰 `--cn-bg-selected*` | 既有 H24 |
| 设计标尺双写 | `frontend/src/theme/tokens.ts` ↔ `index.css` `:root` | 新增 `--cn-border-control` 走同一双写与 `tokens.test.ts` 校验 | ADR 0031 的标尺范式 |
| 属性选择器兜底清理 | `frontend/src/index.css` 的 `[style*]` 兜底 | 本期不新增属性选择器兜底（D6 走 token） | 属性选择器兜底清理 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/theme/presets/light.ts`（3 套主色换档 + 7 套 Layout trigger）、`frontend/src/theme/presets/dark.ts`（3 套 Layout trigger）、`frontend/src/theme/theme.ts`（前景色表改为导出供 H102 单测遍历） | `frontend/src/theme/theme.test.ts`（主色可达性 2 例 + 折叠条 1 例；既有 Segmented 断言随 D2 主色更新） | `2341f2c7` |
| P1 | 已落地 | `frontend/src/theme/theme.ts`（两档派生 + 三 token 分档 + 三变量下发）、`frontend/src/theme/ThemeProvider.tsx`（内联白名单）、`frontend/src/index.css`（10 套主题块结构档 + 控件规则换档）、`frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts`（删顶层线色死值） | `frontend/src/theme/theme.test.ts`（H25 改写为三变量两档 + D3 取值 + I3 对比度 + I4 派生 + D5 无死值）、`frontend/src/layouts/headerBorders.test.ts`（顶栏按钮换控件档） | `2f25027c` |
| P2 | 已落地 | `docs/DESIGN_SYSTEM.md`（线条与描边改两级口径） | `frontend/src/theme/theme.test.ts`（I3 表面分级：页面底/容器 ≥1.02） | `2f25027c` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：已评审 `Accepted`，**未开工**（需求方 2026-12-07 明确「暂不开工」）
- 已完成：需求卡片 0236 + 本 ADR；现状实测（对比度、计算样式、死值定位）写入 Context；H25 改写与 H102 / H103 已登记入 `CONSTRAINTS.md`
- 下一步：接到开工指令后从 P0 起（3 套主色换档 + 折叠条 `triggerBg`，不动 H25 的实现面），P0 可单独回滚
- 已知坑：P1 改 H25 与 `theme.test.ts` 同批，单独改任一处都会红；`--cn-border` 有 170 处引用，Decision §3 清单之外不要顺手改；深色结构线低于 1.35:1 时回退 `#3d444d`
- 最近一次全绿：未开工（本轮仅文档：`make constraint-check` / `make doc-lint` / `make adr-index --check` 绿；`make check-docs` 的 `adr` 步被既有的 0232 / 0235 编号缺口卡住，与本次无关）
