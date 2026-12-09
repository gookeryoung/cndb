# 需求卡片：企业级导航外壳与主题体系 v3（顶栏尺度 / 单横栏 / 表面分层 / 两轴主题）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0265（**S2**：重排常驻导航外壳的尺度与表面口径，并改动 10 套主题的派生值；跨布局、主题、测试与文档，需出 ADR 并人工评审）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0265-enterprise-nav-and-theme.md`（Implemented，2026-12-09）
- 上游：ADR 0236（视觉基线 v2：两档描边 / 主色可达性）、ADR 0246（表面分层与交互填充 / H104–H106）、ADR 0190（三层导航：一级胶囊、二级墨条、侧栏左条）、ADR 0123（移动端断点与 CSS 承样式）、ADR 0066（主题偏好与跟随系统）
- 状态：**已实施（2026-12-09「按计划实施」；提交 `41e78d35`，待推送 CI）**（H5：已获用户确认，进入实现）

## 需求原句（逐字）

> 当前的顶部导航和二级菜单设计，能否设计得更符合企业应用，且主题风格能否进一步美化。请给出建议。

需求方对建议的处置（逐字）：

> 可以
>
> 按计划实施

说明：2026-12-09「可以」授权起草需求卡 + ADR；同日「按计划实施」确认进入实现。ADR 已按确认转为 Implemented，P0–P2 已落地，代码与测试见 ADR「落地状态」。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「顶部导航……更符合企业应用」 | 桌面端顶栏 52px；头部控件统一 32px（搜索 / 图标按钮 / 主按钮）；一级模块项 36px、字号 14px；头部左右内边距 20px、区块间距 16px。只复用现有断点（767.98px 仅收 mobile padding），不新增断点 | `frontend/src/theme/tokens.ts`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/index.css` | `tokens.test.ts` 断言 `CONTROL.header = 52`、`CONTROL.headerItem = 32`；`headerBorders.test.ts` 断言顶栏仍 1px 底线、无投影；1440 / 1024 / 390 视口截图 |
| C2 | 「二级菜单」 | 工作区二级页签容器落回 `--cn-bg-page`：去掉独立白底、去掉容器第二条 1px 底线；激活态为 2px 品牌下划线（替代现 3px 墨条） | `MainLayout.tsx`（`cn-ws-tabs`）、`index.css` | 计算样式断言：`.cn-ws-tabs` 不含 `--cn-bg-container` 主值、无 `border-bottom`；`.ant-tabs-ink-bar` 高 2px；视觉截图无「双白条 + 双底线」 |
| C3 | 「顶部导航和二级菜单」 | 同一导航层级只用一种激活语言：一级 = 胶囊填充 `--cn-fill-active` + 品牌字；二级 = 2px 品牌下划线；侧栏 = `--cn-bg-selected` 填充 + 3px 品牌左条（沿用 0190 C8）。统一表上下文的 3px 墨条与文档上下文的胶囊底，删除二级页签 3px 墨条 | `index.css`、`MainLayout.tsx` | `headerBorders.test.ts` 断言一级导航无 box-shadow、使用 `--cn-fill-active`；新增断言 `.cn-table-tab-active` 不再使用 `background: var(--cn-fill-active)` |
| C4 | 「二级菜单」 | 文档区 7 个子页不得全部横排：常驻 5 个（文档结构 / 知识图谱 / 质量检查 / 文档模板 / 附件），修改申请与问题清单进「更多」；「更多」为键盘可达的 Dropdown，激活项在「更多」内时触发器显示当前项并保留下划线。工作区页签沿用横滑，不另做 overflow | `MainLayout.tsx::DOCUMENT_SUBPAGES`、`index.css` | `MainLayout.test.tsx` 断言文档页只渲染 5 个常驻按钮 + 1 个「更多」；`getByRole('tab')` 数量与激活路径断言；390px 视口无横向溢出 |
| C5 | 「更符合企业应用」 | 常驻外壳（顶栏 + 侧栏 + 折叠条）取容器表面（`--cn-bg-container` / `THEME_SURFACES.container`）；画布沿用各主题 `--cn-bg-page`，只要求外壳相对画布 ≥1.06:1 可辨（不强制谁深谁浅）；H104 观测**实际** `Layout.siderBg`，不再只看派生 tint；静态不加投影（H25）；`minimal` / `forest` 两套 page 各微调一档（`#F4F4F4` / `#F4F8F7`），其余 8 套 page 不动；`github-light` / `github-dark` 仅把 preset `bodyBg` 死值对齐 CSS 页面底（`#F6F8FA` / `#0D1117`，有效页面不变） | `theme/presets/{light,dark}.ts`、`theme/theme.ts`、`index.css` 主题块 | `theme.test.ts` 断言 10/10 `contrast(siderBg, bodyBg) ≥ 1.06`、`triggerBg === siderBg`；`headerBorders.test.ts` 断言侧栏 `background: var(--cn-sider-bg)`、无静态阴影 |
| C6 | 「主题风格……进一步美化」 | 主题收敛为「明暗 × 品牌色」两轴：推荐组 = 跟随系统 + 企业蓝（`modern`）+ 石墨（`github-dark`）+ 青瓷（`forest`）；其余 7 套保留为「更多配色」。10 个主题 ID 不增不删，只改这 3 套的标签 / 描述 / 色值；选择器改为预览卡 + 分组 | `theme/meta.ts`、`theme/presets/*`、`pages/settings/SettingsModal.tsx` | `theme.test.ts` 断言 `THEME_MODES` 仍 10 个、`AUTO_LIGHT/DARK` 为新落点；`SettingsModal.test.tsx` 断言推荐组 4 项（含 auto）与「更多」7 项；截图 3 套预览卡 |
| C7 | 「主题风格」 | 品牌色只用于三处：主操作 / 激活指示 / 焦点环；表面、文字、边界由中性色阶承担，不再用品牌色染常驻外壳；承担可读信息的弱化文字用 `--cn-text-secondary`（≥4.5:1），`--cn-text-muted` 按 0246 D5 只做装饰，不承载信息 | `theme/theme.ts`、`index.css`、`docs/DESIGN_SYSTEM.md` | `theme.test.ts` 断言 10 套 `textSecondary vs container ≥4.5`；`rg` 检查外壳不再出现 brand 混合；截图目视 |
| C8 | 「主题风格……进一步美化」 | 三套推荐主题达到企业基线：企业蓝 `#1D4ED8`（白字 6.70:1）、石墨 `#3B82F6`（深字 `#0D1117` 5.15:1，需设 `colorTextLightSolid`，否则 antd 主按钮白字仅 3.68 不过 H102）、青瓷 `#0F766E`（白字 5.47:1）；24% 激活填充相对容器 ≥1.35（H105）。具体 page / container 取值与 10 套对比度见 ADR D8 | `theme/presets/{light,dark}.ts`、`theme/theme.ts`、`theme.test.ts` | `theme.test.ts` 逐主题断言 H102 / H104 / H105；`make go` |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 顶栏高度与控件节奏 | `frontend/src/theme/tokens.ts:102`（header 44）、`index.css:181`（`--cn-control-header: 44px`）、`index.css:929`（导航项 24）、`index.css:1006`（搜索 28）、`tokens.ts:98`（antd 控件 30）、`index.css:848`（图标按钮 32） | 同一顶栏并存 24 / 28 / 30 / 32 / 44 五个尺度，无 4px 节奏 |
| 2 | 二级页签双横栏 | `frontend/src/layouts/MainLayout.tsx:1513-1517`（inline `background: container` + `borderBottom: 1px`）、`index.css:758`（顶栏底线）、`index.css:9774-9777`（Tabs 全局底线） | 顶栏与页签行同为白底且各画一条线，形成「两层外壳」 |
| 3 | 激活语言混用 | `index.css:1287-1290`（3px 墨条）、`index.css:1423-1428`（胶囊底）、`MainLayout.tsx:1531-1553`（同一行内同时渲染 Tabs 与胶囊子页） | 二级页签同时存在 3px 墨条与胶囊两种「当前」 |
| 4 | 文档子页密度 | `MainLayout.tsx:92`（`DOCUMENT_SUBPAGES` 7 项）、`MainLayout.tsx:1534-1552` | 1440 可排 7 个，1024 需横滑；入口平铺无收口 |
| 5 | 外壳表面与 H104 观测分叉 | `presets/light.ts:19-27`（modern siderBg `#FAFAFA`）、`presets/dark.ts:53-61`（github-dark siderBg `#0D1117`）、`theme/theme.ts:260-272`（`surfaceColors()`）、`theme/theme.test.ts:509-515`（H104 只读 `--cn-surface-sider`） | 实际 `siderBg` 与 page 对比 **10/10 <1.06**（github-light / github-dark / minimal / oled 1.00，modern 1.028，ocean 1.011，forest 1.016，sepia 1.046，sakura 1.042，midnight 1.040）；单测读的是品牌色 + page 派生值，H104 名义通过、实际外壳全部融合 |
| 6 | 主题模型 | `theme/meta.ts:8-19`（10 套）、`theme/presets/light.ts` / `dark.ts`、`pages/settings/SettingsModal.tsx:406-424`（胶囊选择器） | 10 套平权，主要靠换品牌色相；没有「明暗 × 品牌」层级，选择器无预览 |
| 7 | 可读弱化文字 | `index.css:210`（`--cn-text-muted: #9CA3AF`） | 白底 2.54:1；0246 D5 已把它限定为装饰，但引用面仍大，需在 ADR 中确认不承载信息 |
| 8 | 命名分叉 | `MainLayout.tsx:484-489`（一级「数据表」）、`MainLayout.tsx:513-524`（二级「数据列表」） | 「数据表 / 数据列表」同屏，读者需自行推断层级；本期不改名，登记为排除项 |
| 9 | 设置一级入口 | `MainLayout.tsx` `headerNavItems`（4 个一级模块含「工作区设置」） | 设置占企业级产品的一级导航位；本期不动，另立需求 |
| 10 | 回归面 | `frontend/src/layouts/MainLayout.test.tsx`（约 97 KB）、`frontend/src/theme/theme.test.ts`（约 28 KB）、`frontend/src/layouts/headerBorders.test.ts` | 顶栏 / 页签 / 主题断言密集，改动需先补断言再改样式 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 「工作区设置」是否移出一级导航 → **本期不动**（D10）。企业级 IA 重排会牵动路由、权限与移动抽屉，另立需求；本卡只做外壳视觉与主题。
- [x] 文档区 7 个子页如何收口 → **5 常驻 + 更多**（C4 / D5）：文档结构 / 知识图谱 / 质量检查 / 文档模板 / 附件常驻，修改申请 / 问题清单进「更多」；不做「全部塞进侧栏」的大改。
- [x] 10 套主题是否删减 → **不删 ID**（C6 / D7）：保留 10 个 ID 兼容已存偏好；只把 `modern` / `github-dark` / `forest` 三套重调为推荐组，其余 7 套进「更多」。
- [x] 是否引入密度三档 → **本期不做**（D10）：密度会新增一套控件标尺与 antd 组件映射，独立立项；本期固定「标准」档。
- [x] H104 是否改门槛 → **不改 1.06**（C5 / D6）：只把观测对象从 `--cn-surface-sider` 派生值改回实际 `siderBg`；不改 H 条目文字与阈值。
- [x] 石墨深色主色用 `#2563EB` 是否可行 → **不可行**：24% 激活填充仅 1.27，低于 H105 1.35；改用 `#3B82F6` + 深字（5.15:1，填充 1.38），并设 `colorTextLightSolid: '#0D1117'` 让 antd 主按钮同用深字。企业蓝浅色仍 `#1D4ED8`。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09「按计划实施」；ADR 已转 Implemented）
