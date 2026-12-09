# ADR 0265: 企业级导航外壳与主题体系 v3（52 顶栏 / 单横栏 / 外壳分层 / 三套企业主题）

Status: Implemented（2026-12-09 用户「按计划实施」确认；P0–P2 全部落地，提交 `41e78d35`）
Date: 2026-12-09
Related: `frontend/src/theme/tokens.ts`、`frontend/src/theme/theme.ts`、`frontend/src/theme/meta.ts`、`frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts`、`frontend/src/index.css`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/theme/theme.test.ts`、`frontend/src/theme/tokens.test.ts`、`frontend/src/layouts/headerBorders.test.ts`、`frontend/src/layouts/MainLayout.test.tsx`、`docs/DESIGN_SYSTEM.md`、`docs/CONSTRAINTS.md`、`docs/adr/0236-ui-visual-baseline.md`、`docs/adr/0246-theme-surface-layering.md`
需求卡片: `docs/requirements/0265-enterprise-nav-and-theme.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「顶部导航……更符合企业应用」 | 顶栏 `CONTROL.header` 44→52；新增 `CONTROL.headerItem = 32` 覆盖搜索 / 图标 / 主按钮；一级模块项高取 `--cn-control-lg` 36、字号 14；水平 padding 20（`--cn-space-2xl`）、组间距 16（`--cn-space-xl`）。移动端只收 padding，不改高度、不新增断点（D2 / D3） |
| C2 | 「二级菜单」 | `.cn-ws-tabs` 底色改 `--cn-bg-page`，删 inline `background` / `borderBottom`；`.cn-ws-tabs .ant-tabs-nav::before` 置 `border-bottom: none`；ink bar 3→2px（D4） |
| C3 | 「顶部导航和二级菜单」 | 一级胶囊、二级 2px 下划线、侧栏填充 + 3px 左条三套语言分工；文档子页从胶囊底改 2px 下划线（D4） |
| C4 | 「二级菜单」 | 文档子页 7→5 常驻 + 「更多」；文档结构 / 知识图谱 / 质量检查 / 文档模板 / 附件常驻，修改申请 / 问题清单进 Dropdown（D5，P1） |
| C5 | 「更符合企业应用」 | `Layout.headerBg` / `siderBg` / `triggerBg` 一律取容器表面（`--cn-bg-container` / `THEME_SURFACES.container`）；`--cn-surface-sider` 改为 container，H104 观测实际 `siderBg`；`minimal` / `forest` 两套 page 微调（`#F4F4F4` / `#F4F8F7`），其余 8 套不动；`github-light` / `github-dark` 仅对齐 preset `bodyBg` 死值（`#F6F8FA` / `#0D1117`）（D6） |
| C6 | 「主题风格……进一步美化」 | 10 个 ID 不变；`modern` → 企业蓝、`github-dark` → 石墨、`forest` → 青瓷；推荐组 = auto + 3 套，其余 7 套进「更多」；选择器改预览卡（D7 / D9） |
| C7 | 「主题风格」 | 品牌色只进主操作 / 激活 / 焦点环；外壳去品牌 tint；可读弱化文字继续 `--cn-text-secondary`，`--cn-text-muted` 仅装饰（D6 / D8） |
| C8 | 「主题风格……进一步美化」 | 企业蓝 `#1D4ED8`、石墨 `#3B82F6`（深字 `#0D1117`，需设 `colorTextLightSolid`，否则主按钮白字 3.68 不过 H102）、青瓷 `#0F766E`；10 套逐主题过 H102 / H104 / H105（D8） |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

现状逐条核对（以代码为准；对比度按 WCAG 相对亮度公式计算，色值取自 `presets` / `index.css` 主题块）。编号沿用卡片「现状影响面」。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 顶栏高 44px；一级导航项 24px；搜索框 28px；antd 控件 30px；顶栏图标按钮 32px | `theme/tokens.ts:102`、`index.css:181`、`index.css:929`、`index.css:1006`、`tokens.ts:98`、`index.css:848` | 同一顶栏并存 24 / 28 / 30 / 32 / 44 五个尺度；导航项胶囊过矮，13px 标签像「贴」在 44px 条上 | 确认 C1 |
| 2 | `.cn-ws-tabs` 由 TSX 内联写 `background: var(--cn-bg-container)` + `borderBottom: 1px solid var(--cn-border)`；顶栏另有 1px 底线；antd Tabs 全局 `::before` 再画一条 | `MainLayout.tsx:1513-1517`、`index.css:758-766`、`index.css:9774-9777` | 顶栏与页签行同为白底、各画一条线 → 读成两层外壳；内容画布被压到第三层 | 确认 C2 |
| 3 | 二级页签 ink bar 3px 品牌色；文档子页激活为 `--cn-fill-active` 胶囊底；移动端两类二级入口还可能同处一条横滑行 | `index.css:1287-1290`、`index.css:1423-1428`、`MainLayout.tsx:1531-1553` | 同一导航层级出现「墨条」与「胶囊」两种当前态；3px 墨条与侧栏 3px 左条又撞语言 | 确认 C3 |
| 4 | 文档区 7 个子页平铺：文档结构 / 知识图谱 / 质量检查 / 文档模板 / 附件 / 修改申请 / 问题清单 | `MainLayout.tsx:92-106`、`MainLayout.tsx:1534-1552` | 1440 可排 7 个，1024 需横滑；低频治理入口与高频浏览入口同权 | 确认 C4 |
| 5 | `surfaceColors().sider` 用品牌色 + page 派生；但实际侧栏底色仍由 presets 手写 `Layout.siderBg`；H104 单测只读 `--cn-surface-sider` | `theme/theme.ts:260-272`、`presets/light.ts:19-27`、`presets/dark.ts:53-61`、`theme/theme.test.ts:509-515` | 实际 `siderBg` vs page：github-light 1.000、github-dark 1.000、minimal 1.000、oled 1.000、modern 1.028、ocean 1.011、forest 1.016、sepia 1.046、sakura 1.042、midnight 1.040 —— **10/10 低于 H104 1.06**；单测读派生 tint 却名义通过。外壳与画布融合，层次全压在 1px 右边框上 | 确认 C5 / 新增（观测分叉） |
| 6 | 10 套主题平权，主要靠换品牌色相；选择器是文字胶囊，无预览 | `theme/meta.ts:8-19`、`theme/presets/light.ts` / `dark.ts`、`pages/settings/SettingsModal.tsx:406-424` | 没有「企业默认 / 扩展皮肤」层级；新用户面对 10 个同等选项，选不出「哪个是给工作用的」 | 确认 C6 / C8 |
| 7 | `--cn-text-muted = #9CA3AF`，白底 2.54:1；0246 D5 已限定为纯装饰 | `index.css:210`、`docs/CONSTRAINTS.md:66-68` | 可读信息误用 muted 时不可读；但本期不重开 0246 的语义治理 | 部分确认 C7（仅守住「不承载信息」） |
| 8 | 一级「数据表」与二级首个页签「数据列表」同屏 | `MainLayout.tsx:484-489`、`MainLayout.tsx:513-524` | 同屏两个近义词，读者需自行推断层级 | 排除（改名另立需求，本期不动） |
| 9 | 「工作区设置」占一级导航 4 个模块之一 | `MainLayout.tsx:484-499`、`MainLayout.tsx:573` | 设置是低频管理入口，占企业级产品一级位；移出会牵动路由 / 权限 / 移动抽屉 | 排除（D10，另立需求） |
| 10 | 断言密集：顶栏边界、页签、H102/H103/H104/H105/H106 均在单测中 | `layouts/MainLayout.test.tsx`（约 97 KB）、`theme/theme.test.ts`（约 28 KB）、`layouts/headerBorders.test.ts` | 任何尺度 / 表面改动都会触发大量断言；必须先补「实际 siderBg」断言，否则改了也测不出 | 确认（回归面） |

**核心缺陷（需求要补的）**：外壳不是「分」出来的，是「画」出来的 —— 实际侧栏 10/10 与画布低于 H104，H104 却只量了一个派生 tint；二级导航又靠「再加一条同色横栏」表达层级，最终只能靠线宽（1px vs 3px）和填充（胶囊）区分。几何、表面、激活三件事没有各自唯一的判定入口。

设计目标（不变量）：

- **I1 顶栏尺度**：桌面端 header 52px；头部控件 32px；一级模块项 36px、字号 14px；水平 padding 20px、组间距 16px；不新增断点。
- **I2 唯一横栏**：桌面端只有顶栏一条常驻横栏；工作区二级页签落在 `--cn-bg-page`，不得有独立白底或第二条 1px 底线。
- **I3 外壳真实分层**：`Layout.headerBg = Layout.siderBg = Layout.triggerBg = 容器表面（--cn-bg-container / THEME_SURFACES.container）`；`--cn-surface-sider` 同值；外壳相对 `--cn-bg-page` ≥1.06:1（H104 观测实际值，不看派生 tint）。
- **I4 主题两轴**：主题按「明暗 × 品牌色」组织；10 个 ID 不增删，推荐组 3 套 + auto，其余 7 套为扩展；auto 落到 `modern` / `github-dark`。
- **I5 品牌纪律**：品牌色只用于主操作、激活指示、焦点环；常驻外壳、静态分区、正文与边界一律中性色；可读弱化文字 ≥4.5:1。
- **I6 约束稳定**：H24 / H25 / H102 / H103 / H104 / H105 / H106 的文字与阈值不动；不引入新依赖、新断点、新主题 ID、静态投影。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。本 ADR 的 I1–I6 均落在既有 H24/H25/H102–H106 口径内，**不需要新增或修改 H 条目**。

## Decision

### 1. 数据模型

无（纯前端视觉口径；无表结构、无接口、无权限变更）。

### 2. 派生入口（唯一）

| 入口 | 文件 | 职责 |
|---|---|---|
| 尺度 | `theme/tokens.ts` → `:root` | `CONTROL.header = 52`、`CONTROL.headerItem = 32`；`--cn-control-header` / `--cn-control-header-item` 双写；一级项高复用 `--cn-control-lg` 36 |
| 表面 | `theme/theme.ts::surfaceColors()` | `sider = container`（不再是品牌色 + page 的派生 tint）；`hover` / `active` 公式不变（ink 6% / brand 24%） |
| 下发 | `theme/theme.ts::themeCssVars()` | `--cn-surface-sider` / `--cn-sider-bg` 均取 container；`--cn-brand-color` 取新 `colorPrimary`；首帧兜底同步 modern |
| 激活 | `index.css` | 一级 `.cn-header-nav-item-active` 继续 `--cn-fill-active`；二级 ink bar 2px；文档子页 2px 下划线；侧栏 3px 左条不变 |

### 3. API 变更清单

无。

### 4. 边界与例外

1. **顶栏底线保留**：顶栏仍是 `border-bottom: 1px solid var(--cn-border)`（H25）；「单横栏」去掉的是**页签行**的白底与第二条底线，不是顶栏分界线。
2. **2px 是状态指示，不是静态粗描边**：二级下划线只在激活项出现，属 H25 明文允许的状态指示条；不得把它扩成整行 2px 静态边框。
3. **oled 压线**：`#0A0A0A` 外壳对 `#000000` 画布 1.061:1，恰在 H104 下限；不得为了「更黑」把外壳调回 `#000000`（会回到 1.00）。
4. **两套有效 page 微调**：`minimal` `#FAFAFA → #F4F4F4`（为过 H104）、`forest` `#F2F7F3 → #F4F8F7`（青瓷语义）；`github-dark` 的 CSS page 已是 `#0D1117`，只把 preset `Layout.bodyBg` 的 `#010409` 死值对齐过来（有效视觉不变）；其余 7 套 page 不动，避免大面积视觉漂移。
5. **主题 ID 稳定**：`modern` / `github-dark` / `forest` 只改 label、description、色值；localStorage 里的 `modern` / `github-dark` / `forest` 继续命中，不写迁移。
6. **auto 落点变更**：`AUTO_LIGHT = modern`、`AUTO_DARK = github-dark`；只影响「跟随系统」解析结果，不新增偏好值。
7. **移动端**：header 仍 52px；767.98px 只把 padding 收到 8px、gap 收到 6px；不新增断点（ADR 0123）。
8. **设置不移、密度不做**：`工作区设置` 继续留在一级导航；不引入 density 三档；两者另立需求（D10）。
9. **选中底色不动**：列表 / 表格 / 下拉继续 `--cn-bg-selected`（H24）；`--cn-fill-active` 仍只服务导航激活，24% 比例不变（H105）。
10. **Chrome 81**：`sider = container` 是字面量，不新增 `color-mix` 注册；`hover` / `active` 公式不动，`MIX_REGISTRY` 不加条目。

### 5. 迁移

无数据迁移、无 localStorage 迁移。样式迁移分三期，旧主题 ID 与旧偏好全部兼容；`--cn-surface-sider` 的首帧兜底由 `#E6EDF9` 改 `#FFFFFF`，`--cn-brand-color` 由 `#2563EB` 改 `#1D4ED8`，`--cn-fill-active` 由 `#CBDAFA` 改 `#C9D5F6`。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 标尺 | `theme/tokens.ts`、`index.css:root` | `CONTROL.header` 44→52；新增 `CONTROL.headerItem = 32` / `--cn-control-header-item`；一级项高用 `--cn-control-lg` 36 |
| 顶栏 | `index.css` `.cn-app-header` | `padding: 0 var(--cn-space-2xl)`、`gap: var(--cn-space-xl)`；`.cn-app-header .ant-btn` 高度锁 `--cn-control-header-item`；`.cn-gs-box` 高 28→32；`.cn-header-nav-item` 高 24→36、字号 13→14 |
| 页签 | `MainLayout.tsx:1513-1517` | 删 inline `background` / `borderBottom`；保留 flex / overflow；`tabBarStyle` 的内边距迁到 CSS |
| 页签 | `index.css` | 新增 `.cn-ws-tabs { background: var(--cn-bg-page); }`；`.cn-ws-tabs .ant-tabs-nav::before { border-bottom: none; }`；ink bar 3→2px；文档子页 `.cn-table-tab-active` 去胶囊底，加 2px `::after` 品牌下划线 |
| 文档入口 | `MainLayout.tsx:92-106`、`:1534-1552` | P1：`DOCUMENT_SUBPAGES` 拆「常驻 5 / 更多 2」；「更多」用 Dropdown，激活项在更多内时触发器显示当前项并保留下划线 |
| 主题表面 | `presets/light.ts`、`presets/dark.ts` | 10 套 `Layout.headerBg` / `siderBg` / `triggerBg` 一律取各自容器表面（`--cn-bg-container` / `THEME_SURFACES.container`）；`headerHeight` 52 |
| 主题派生 | `theme/theme.ts` | `surfaceColors().sider = container`；`themeCssVars()` 下发 `--cn-surface-sider` = container；首帧兜底同步 modern |
| 主题值 | `presets/light.ts`、`presets/dark.ts`、`index.css` 主题块 | `modern` 品牌 `#1D4ED8`；`github-dark` 品牌 `#3B82F6`、page `#0D1117`、container `#161B22`、`colorTextLightSolid #0D1117`；`forest` 品牌 `#0F766E`、page `#F4F8F7`、label 青瓷；`minimal` page `#F4F4F4` |
| 主题元信息 | `theme/meta.ts` | 3 套 label / description；`AUTO_LIGHT = modern`、`AUTO_DARK = github-dark`；`THEME_MODES` 不变 |
| 选择器 | `pages/settings/SettingsModal.tsx` | 推荐组（auto + 企业蓝 + 石墨 + 青瓷）用预览卡；其余 7 套折叠进「更多配色」；不改持久化键 |

### 7. 测试清单

**单测（`theme/tokens.test.ts`）**：

1. `CONTROL.header === 52`、`CONTROL.headerItem === 32`；`CSS_VARS['--cn-control-header']` / `['--cn-control-header-item']` 双写一致。

**单测（`theme/theme.test.ts`）**：

2. 10 套 `contrast(siderBg, bodyBg) ≥ 1.06`；`--cn-sider-bg === --cn-surface-sider === Layout.siderBg`（I3；minimal 先红，page 改 `#F4F4F4` 后绿）。
3. 10 套 `contrast(fillActive, bgContainer) ≥ 1.35`（H105；石墨 `#3B82F6` 24% = 1.38）。
4. 10 套 `contrast(colorPrimary, SEGMENTED_ON_PRIMARY) ≥ 4.5`（H102；企业蓝 6.70、石墨 5.15、青瓷 5.47）。
5. `THEME_MODES` 长度仍 10；`AUTO_LIGHT === 'modern'`、`AUTO_DARK === 'github-dark'`；3 套 label 为 企业蓝 / 石墨 / 青瓷；`ThemeProvider.test.tsx` 的 auto 解析断言同步更新。
6. `--cn-brand-color` / `--cn-fill-active` / `--cn-surface-sider` 的 `:root` 兜底与 `themeCssVars('modern')` 一致；重钉 3 套主色：`modern #1D4ED8`、`github-dark #3B82F6`、`forest #0F766E`，`ocean / github-light / minimal / sepia / sakura / midnight / oled` 不动；`Segmented.itemSelectedBg` 同步。
7. `THEME_SURFACES` 的 page/container 镜像与 `index.css` 主题块一致；`minimal` page `#F4F4F4`、`forest` page `#F4F8F7`；`github-light` / `github-dark` 的 preset `bodyBg` 对齐 CSS 页面底；石墨补 `colorTextLightSolid: '#0D1117'`（H102 主按钮）。

**样式断言（`layouts/headerBorders.test.ts`）**：

8. `.cn-app-header` 仍含 `border-bottom: 1px solid var(--cn-border)`、`background: var(--cn-bg-container)`、`box-shadow: none`；高 52 走 `--cn-control-header`。
9. `.cn-header-nav-item` 高 36、字号 14；激活仍 `--cn-fill-active`、无 box-shadow；图标按钮仍 32×32。
10. `.cn-ws-tabs` 主背景为 `--cn-bg-page`、无 `border-bottom`；`.cn-ws-tabs .ant-tabs-nav::before` 为 `none`；ink bar 2px。
11. `.cn-table-tab-active` 不含 `background: var(--cn-fill-active)`，含 2px 品牌下划线（`::after`）；hover 仍用 6% 品牌混合。

**组件 / 交互（`layouts/MainLayout.test.tsx`）**：

12. 文档上下文只渲染 5 个常驻 `role="tab"` + 1 个「更多」触发器；修改申请 / 问题清单在菜单内；从「更多」进入后触发器显示当前项。
13. 390px 视口下顶栏 padding 收窄、页签行可横滑、无横向溢出。
14. `pages/settings/SettingsModal.test.tsx`：推荐组为 auto + 企业蓝 + 石墨 + 青瓷 4 项；「更多配色」7 项；选择后 `THEME_KEY` 仍写原 ID。

**视觉冒烟（不进 CI）**：1440 / 1024 / 390 三视口 × 企业蓝 / 石墨 / 青瓷三主题，检查：无双白条、无双底线、无 3px 墨条、外壳与画布可辨、文档「更多」可点。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 顶栏 52 / 控件 32 / 导航 36 / 字号 14 / 留白 20+16；页签落回画布、2px 下划线；文档子页去胶囊底改下划线（C1–C3） | 低（纯尺度与样式，独立可回滚） |
| **P1** | 文档子页 5 + 更多（C4） | 低–中（Dropdown 激活态与键盘可达） |
| **P2** | 外壳 = container、H104 观测实际、`minimal` / `forest` 两套 page 微调；企业蓝 / 石墨 / 青瓷三套重调；选择器预览卡（C5–C8） | 中（10 套主题表面值 + 3 套主色 + 偏好页） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案选型 | 一次重排「几何 + 表面 + 主题」三件事，分 P0/P1/P2 落地；不做只换色的表面美化 | 现状 10/10 外壳低于 H104、二级页签双横栏、10 套主题平权，是同一套「外壳没有结构」的三个面；只换色会把结构问题留在原地 | ① 只调主题色：页签双横栏与 24px 导航不动；② 只调页签：外壳融合仍在；③ 一次性全改：回归面不可控 | 本 ADR 全部 |
| D2 | 顶栏高度 | 52px | 36px 导航项上下各留 8px；比 44 多 8px，能容纳 14px 标签 + 图标；比 56 少 4px，不牺牲内容区 | ① 44：现状，导航胶囊 24px 过矮；② 56：企业感更强但 1440×900 内容区少 12px，收益不抵成本 | `tokens.ts`、`presets/*` |
| D3 | 头部控件与导航尺度 | 控件 32 / 导航 36 / 字号 14 / padding 20 / gap 16 | 32 是 4px 网格、也是指针最小目标；36 复用既有 `CONTROL.lg`，不再新增 34 这类非网格档；20/16 让品牌块与导航块之间出现「组」而不是「一串」 | ① 24/28/30 现状：五个尺度并存；② 控件 36：搜索框与图标过壮，挤压品牌区；③ 新增 34：非 4px 网格，标尺继续碎 | `tokens.ts`、`index.css` |
| D4 | 二级页签形态 | 落回 `--cn-bg-page`，去白底 / 去第二条底线，ink bar 2px；文档子页改 2px 下划线 | 二级是「内容内的切换」，不是第二条外壳；2px 与顶栏胶囊拉开层级，又比 3px 墨条轻；同一层级不再混胶囊 | ① 维持双白条：两层外壳，画布第三层；② 并进顶栏：4 个模块 + 6 个页签会挤爆 1024；③ 保留 3px：与侧栏 3px 左条撞语言 | `MainLayout.tsx`、`index.css` |
| D5 | 文档子页密度 | 5 常驻 + 更多（文档结构 / 知识图谱 / 质量检查 / 文档模板 / 附件；修改申请 / 问题清单进更多） | 前 5 是浏览与创作高频入口；后 2 是治理低频入口；5 + 更多在 1024 不需横滑即可看全 | ① 7 个全平铺：现状，1024 横滑；② 全部进侧栏：IA 大改，文档树与子页混层；③ 全部收进「更多」：高频入口被藏 | `MainLayout.tsx`、`index.css` |
| D6 | 外壳表面与 H104 观测 | header / sider / trigger 取 container；`surface-sider` 改 container；H104 观测实际 `siderBg`；`minimal` / `forest` 两套 page 微调（`#F4F4F4` / `#F4F8F7`），`github-light` / `github-dark` 仅对齐 bodyBg 死值 | 实际 siderBg 10/10 <1.06；container 外壳对 page 10/10 ≥1.06（最低 oled 1.061）；中性外壳让 10 套主题的品牌色只进内容强调 | ① 保留手写 tinted sider：10/10 融合，且新增主题继续漏；② 按品牌色 + page 派生：单测好看但实际 siderBg 仍手写，观测继续分叉；③ 加深 page 10 套：视觉漂移面大 | `theme.ts`、`presets/*`、`index.css` |
| D7 | 主题模型与 ID | 10 个 ID 不变；`modern` / `github-dark` / `forest` 重调为 企业蓝 / 石墨 / 青瓷；auto 落 modern / github-dark；其余 7 套进更多 | 保留 ID = 不迁移 localStorage；3 套推荐 = 新用户有默认；7 套扩展 = 老用户不丢选择 | ① 新增 3 个 ID：主题数 13，测试与偏好面变大；② 删除旧主题：已存偏好失效；③ 10 套平权：现状，选择器无层级 | `meta.ts`、`presets/*`、`SettingsModal.tsx` |
| D8 | 三套推荐主题取值 | 企业蓝 `#1D4ED8` / page `#F5F7FA` / container `#FFF`；石墨 `#3B82F6` / page `#0D1117` / container `#161B22` / 深字 `#0D1117` + `colorTextLightSolid`；青瓷 `#0F766E` / page `#F4F8F7` / container `#FFF` | 企业蓝白字 6.70、青瓷白字 5.47；石墨深字 5.15、24% 填充 1.38；10 套 shell/page 全部 ≥1.06（见下表） | ① 石墨 `#2563EB`：白字 5.17 过 H102，但 24% 填充仅 1.27，H105 不过；② 纯黑 oled 外壳：1.00，H104 不过；③ 企业蓝沿用 `#2563EB`：白字 5.17 可过，但企业识别弱于 `#1D4ED8` | `presets/*`、`index.css` 主题块 |
| D9 | 主题选择器 | 推荐组 4 项（auto + 3 套）用预览卡；其余 7 套折叠进「更多配色」；不改持久化键 | 预览卡让「页签 / 侧栏 / 画布」三层在选主题时就可见；分组把「工作用」与「玩皮肤」分开；零新依赖 | ① 维持文字胶囊：无预览，10 项平铺；② 下拉框：更省空间但失去视觉选择的意义；③ 引入截图缩略图：增加构建产物与缓存成本 | `SettingsModal.tsx` |
| D10 | 范围边界 | 不移「工作区设置」、不做密度三档、不新增主题 ID / 依赖 / 断点、不改 H24/H25/H102–H106 阈值 | 设置移出牵动路由 / 权限 / 移动抽屉；密度要新增控件标尺与 antd 映射；两项都会把本卡撑成两个 S2 | ① 顺手重排 IA：回归面不可控；② 顺手做密度：控件尺寸出现第二套口径；③ 顺手改 H104 门槛：为视觉方便放宽硬约束 | — |

**D8 的 10 套外壳 / 画布实测**（`siderBg = container`，page 如下）：

| 主题 | 外壳 | page | 对比度 |
|---|---|---|---|
| 企业蓝（modern） | `#FFFFFF` | `#F5F7FA` | 1.073 |
| github-light | `#FFFFFF` | `#F6F8FA` | 1.065 |
| minimal | `#FFFFFF` | `#F4F4F4` | 1.100 |
| ocean | `#FFFFFF` | `#F0F8FA` | 1.076 |
| 青瓷（forest） | `#FFFFFF` | `#F4F8F7` | 1.071 |
| sepia | `#FBF6EA` | `#EFE7D2` | 1.143 |
| sakura | `#FFFFFF` | `#FDF5F9` | 1.071 |
| 石墨（github-dark） | `#161B22` | `#0D1117` | 1.094 |
| midnight | `#1D1830` | `#100D1A` | 1.120 |
| oled | `#0A0A0A` | `#000000` | 1.061 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。**当前 D1–D10 均有结论，无待定。**

## Consequences

- **正向**：顶栏从「五个尺度拼在一起」变成 52 / 32 / 36 / 14 一条节奏；二级页签从「第二层白条」回到画布，层级由一条顶栏 + 一条纵栏承担；外壳 10/10 过 H104（实际值，不再靠派生 tint 蒙混）；3 套推荐主题让新用户有企业默认，老主题全部保留；品牌色从外壳退到内容，10 套主题不再「换色相 = 换皮」。
- **负向**：10/10 主题的侧栏会从「带色相的浅底」变成中性 container，皮肤感下降；顶栏 +8px、导航 +12px，1440×900 内容区少 8px；3 套主色变化会让现有截图的观感变一次；`minimal` / `forest` 两套 page 微调。
- **风险与缓解**：① oled 1.061 压线 —— 单测固定为 1.06 下限，不为「更黑」调回纯黑；② 1024 顶栏 4 模块 + 36px 项可能挤 —— 既有 `cn-header-compact` / `cn-header-narrow` 已收标签，P0 后补 1024 截图；③ 主题 ID 改名让老用户困惑 —— 只改 label，ID 与偏好不动，选择器保留「更多」；④ 文档「更多」藏低频入口 —— 触发器显示当前项，键盘可达。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 1px 线与静态投影 | `--cn-border` / `box-shadow: none` | 顶栏 1px 底线保留；不新增静态投影；2px 只作激活指示 | ADR 0236 I1（H25） |
| 顶栏高度 | `CONTROL.header` | 44 → 52，修订 0236 的顶栏值；两档线色与主色口径不动 | ADR 0236（部分修订） |
| 表面分层 | `--cn-surface-sider` / `--cn-sider-bg` | 公式由 brand + page 改为 container；H104 阈值 1.06 不变，观测对象改为实际 `siderBg` | ADR 0246 I1（部分修订） |
| 交互填充 | `--cn-fill-hover` / `--cn-fill-active` | 公式与 24% 比例不动；新品牌色下逐主题重验 H105 | ADR 0246 I2（沿用） |
| 一级胶囊 / 侧栏左条 | `.cn-header-nav-item-active` / 3px 左条 | 保留；仅二级 3px 墨条改 2px 下划线 | ADR 0190 C3 / C8（沿用） |
| 主题偏好 | `THEME_PREFERENCES` / `AUTO_*` | 10 个 ID 不变；auto 落点改 `modern` / `github-dark` | ADR 0066（部分修订） |
| 移动断点 | 767.98 / 575.98 | 不新增断点，只收 padding | ADR 0123（沿用） |
| 待办 / 通知 | `/inbox` | 不新增顶栏通知、不改一级导航项 | ADR 0229 D13 / D14（沿用） |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/theme/tokens.ts`、`frontend/src/index.css`、`frontend/src/layouts/MainLayout.tsx` | `frontend/src/theme/tokens.test.ts`、`frontend/src/layouts/headerBorders.test.ts` | `41e78d35` |
| P1 | 已落地 | `frontend/src/layouts/MainLayout.tsx`、`frontend/src/index.css` | `frontend/src/layouts/MainLayout.test.tsx` | `41e78d35` |
| P2 | 已落地 | `frontend/src/theme/theme.ts`、`frontend/src/theme/meta.ts`、`frontend/src/theme/presets/light.ts`、`frontend/src/theme/presets/dark.ts`、`frontend/src/index.css`、`frontend/src/pages/settings/SettingsModal.tsx` | `frontend/src/theme/theme.test.ts`、`frontend/src/theme/tokens.test.ts`、`frontend/src/pages/settings/SettingsModal.test.tsx`、`frontend/src/theme/ThemeProvider.test.tsx` | `41e78d35` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：Implemented（`41e78d35`）；P0–P2 全部落地，`make pre-push` 全绿。
- 已完成：需求卡片 0265、本 ADR、README 索引行；P0 尺度 / 单横栏 / 2px 下划线、P1 文档子页 5+更多、P2 外壳 container + H104 实际观测 + 企业蓝 / 石墨 / 青瓷 + 主题预览卡。
- 下一步：推送后由 CI 跑全量；tag 与生产部署仍为人工卡点。
- 已知坑：`THEME_SURFACES` 是 `index.css` 主题块的 TS 镜像，改 page 要两处同步；`minimal` / `forest` 的 page 已同步；`github-light` / `github-dark` 的 preset `bodyBg` 已对齐 CSS 页面底；石墨已设 `colorTextLightSolid: '#0D1117'`，主按钮同用深字。
- 最近一次全绿：2026-12-09 `make pre-push`（frontend-build 67.10s；full suite 333 files / 4441 tests），`make check-fast` 通过。
