# ADR 0117: 低版本浏览器性能专项（Chromium 81 交互时延与兜底成本）

Status: Implemented（2026-11-28 人工评审确认全期落地）
Date: 2026-11-07
Related: `frontend/src/theme/themeMix.ts`、`frontend/src/index.css`、`frontend/src/compat/flexGap.ts`、`frontend/src/compat/index.ts`、`frontend/src/main.tsx`、`frontend/scripts/chrome81-smoke.mjs`、`frontend/scripts/browser-baseline.mjs`、`frontend/src/pages/grid/gridTableSection.tsx`、`docs/adr/0026-chrome81-compat.md`、`docs/adr/0116-frontend-performance-program.md`
需求卡片: `docs/requirements/0117-legacy-browser-performance.md`（需求原文与约束编号的唯一副本）

> 无需求卡片（需求直接立项）时，本行写「无卡片」，「口径」中逐字粘贴原句并就地编号 C1..Cn；补卡片时再迁回卡片。
>
> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）；无卡片时在此粘贴。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「针对 CHROME81 等低版本浏览器」 | 硬基线继续由 `BROWSER_BASELINE = 'chrome81'` 单点定义；本 ADR 只优化 Chromium 81 的交互时延，其他低版本仅保「可打开」 |
| C2 | 「性能优化提升」 | 冒烟采集 `PerformanceObserver('longtask')` 最长任务 + 「点击→下一帧」时延；参考数据集 5000 行 × 20 列；基线存本 ADR「落地状态」附注 |
| C3 | 「性能优化提升」 | 主题切换：`applyThemeMixVars` 一次计算样式快照（读）→ 批量写；按主题缓存 `--cn-mix-*` 结果，切回同主题命中缓存不重写 |
| C4 | 「性能优化提升」 | flex-gap 垫片：待扫描根去重；扫描前先判 `display:flex`，非 flex 根不再展开整棵子树；空闲回调切片预算 ≤ 8ms；保留现场熔断开关 |
| C5 | 「性能优化提升」 | 复用现有虚拟化（主表 / 看板 / 甘特）；本 ADR 只加「参考规模下 DOM 上限」的 e2e 断言，不新增渲染路径 |
| C6 | 「制定可行方案」 | 新增 `frontend/scripts/perf-budget.mjs` 存放阈值常量；`chrome81-smoke.mjs` 增加断言段，超限 `process.exitCode = 1` |
| C7 | 「CHROME81 等低版本」 | 能力探测收敛到 `frontend/src/compat/capabilities.ts`（`supportsColorMix` / `isFlexGapSupported` 等），主题与垫片只调用该模块；禁止新增 UA 版本判断 |
| C8 | 「性能优化提升」（不回归） | 现代内核路径不变：原生 `color-mix()`、原生 flex gap、主题平滑过渡保持；降级只由能力探测与 `@supports` 触发 |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论；ADR 新发现的条目追加编号。无需求卡片时，「与卡片的关系」列改为「对应约束」（C1..Cn）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | flex-gap 垫片监听 `body` 子树 `childList` + `class/style`，新增节点走 `querySelectorAll('*')` 全量展开，每个容器 / 子元素多次 `getComputedStyle` | `frontend/src/compat/flexGap.ts:153-158`、`:196-214`、`:87-129` | 旧内核常驻成本随 DOM 规模与交互频率放大；弹窗 / 表格滚动时反复触发扫描 | 确认 |
| 2 | 主题 `--cn-mix-*` 兜底重算已改为「快照读 + 批量写」，且写入前比对内联值、值未变不重写 | `frontend/src/theme/themeMix.ts:124`、`:259-286` | 同步样式重算由上百次降为一次；切回同一主题不再重复写样式 | 确认（C3 已完成） |
| 3 | 全页主题过渡已收进能力门控 | `frontend/src/index.css:44` | Chromium 81 跳过该规则，瞬时换色；现代内核保持平滑渐变 | 确认（C8 已满足） |
| 4 | 旧内核冒烟只断言功能 / 视觉，无时延与长任务断言；`browser-compat.spec.ts` 无 performance 断言 | `frontend/scripts/chrome81-smoke.mjs:170-357`、`frontend/tests/e2e/critical/browser-compat.spec.ts` | 性能回退不可见，只能靠人工体感 | 确认 |
| 5 | 主表已开虚拟滚动，看板 / 甘特用 `useVirtualizer` | `frontend/src/pages/grid/gridTableSection.tsx:224`、`frontend/src/pages/grid/views/kanban/KanbanColumn.tsx:50`、`frontend/src/pages/grid/views/GanttView.tsx:236` | 可排除「整表重挂」为旧内核卡顿主因 | 排除（C5 只补断言） |
| 6 | 兼容层在首次渲染后按能力动态加载，唯一入口 `initCompat()` | `frontend/src/main.tsx:101-102`、`frontend/src/compat/index.ts:10-15` | 现代内核不下载垫片；旧内核的垫片与主题兜底是常驻成本 | 确认 |
| 7 | 图表 / Dashboard 在主题切换时**不重建实例**：`ChartCanvas` 只在挂载时 `init` 一次，主题变化走 `setOption(option, true)`；每个图表每次切换读 4 个主题色 | `frontend/src/pages/grid/views/dashboard/chart/ChartCanvas.tsx`、`widgets/ChartWidget.tsx` | 旧内核切主题的图表成本是「4 次 getComputedStyle + 一次 option 全量下发」，无实例销毁 / 重建 | 确认（P0 核实，无需改渲染路径） |

**核心缺陷（需求要补的）**：现有兼容层只解决「能不能用」（功能与视觉等价），没有「够不够快」的口径、预算与门禁；而兜底实现（mix 变量、flex-gap 观察器）本身是旧内核的常驻成本，既无量化基线，也无随 DOM 规模解耦的约束。

设计目标（不变量）：

- **I1 时延可判定**：旧内核关键交互（主题切换、视图切换、首屏可交互）有固定阈值，由命令退出码判定，不依赖人工体感。
- **I2 兜底成本可解耦**：主题切换的同步样式读取次数为常数，不随 DOM 规模增长；垫片扫描按空闲切片且有熔断。
- **I3 现代内核不降级**：原生 `color-mix()`、原生 flex gap、平滑过渡在现代内核保持，不因本 ADR 新增降级路径。
- **I4 降级可回滚**：每项降级都有能力探测入口或开关，关闭后功能仍可用（视觉可接受）。

## Decision

### 1. 数据模型

无。

### 2. 判定算法（唯一入口）

| 入口 | 签名 | 职责 |
|---|---|---|
| `frontend/scripts/perf-budget.mjs` | `export const PERF_BUDGET = { themeSwitchMs, viewSwitchMs, firstInteractiveMs, themeLongTaskMs, viewLongTaskMs, viewLongTaskByModeMs }` | 旧内核性能阈值唯一来源；冒烟与 e2e 共用，禁止散落数字 |
| `frontend/src/compat/capabilities.ts` | `supportsColorMix()` / `isFlexGapSupported()` | 运行时能力探测唯一入口；主题兜底与垫片只调用它 |
| `initCompat()` | `(): void` | 兼容层装载唯一入口（保持 ADR 0026 口径），不新增第二入口 |
| `applyThemeMixVars()` | `(root?: HTMLElement): void` | `--cn-mix-*` 唯一写入方；内部保证「先读完、再统一写」 |

### 3. API 变更清单

无。

### 4. 边界与例外

1. 低版本定义：Chromium 81 / Edge 81（含内嵌 WebView）为硬基线；Firefox ESR / Safari 等只保「可打开、无未捕获异常」。
2. 参考数据集：5000 行 × 20 列、10 个视图；固定机器（CI runner）采集，跨机器数字不作横向比较，只比同机基线。
3. 阈值按首次同机实测标定（D7）：主题切换 ≤ 200ms、视图切换 ≤ 800ms、首屏可交互 ≤ 3000ms、主题长任务 ≤ 250ms、视图长任务 ≤ 250ms（看板单独 ≤ 1000ms）。测量前先预热一轮，首次懒加载 chunk 不计入「切换（不含网络）」口径；标定后只允许收紧，放宽须在「决策记录」追加理由。
4. 允许的降级：旧内核关闭装饰性过渡 / 阴影 / 模糊；不允许牺牲文字与背景的对比度、边框可见性等可读性口径。
5. 主题兜底缓存以「主题模式 + 字体等影响 token 的偏好」为键；仅当输入变化时重算并重写。
6. 垫片熔断：`window.__CNDB_DISABLE_FLEX_GAP_SHIM__ = true` 后，已写入的 margin 在下一轮扫描还原；冒烟验证熔断后页面仍可操作。

### 5. 迁移

无。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 主题兜底 | `frontend/src/theme/themeMix.ts` | 快照读 + 批量写；写入前比对内联值，值未变不写 |
| 主题过渡 | `frontend/src/index.css` | 全页过渡由 `@supports (color-mix(...))` 门控 |
| 兼容探测 | `frontend/src/compat/capabilities.ts`（新增） | 收敛 `supportsColorMix` / `isFlexGapSupported`；删除旧的 `flexGapSupport.ts` |
| flex-gap 垫片 | `frontend/src/compat/flexGap.ts` | 待扫描根去重、class/style 变更浅扫（不展开子树）、深扫按元素在 8ms 预算处断点续扫、自身写入不触发重扫 |
| 旧内核冒烟 | `frontend/scripts/chrome81-smoke.mjs` | 性能段：预热后采集首屏可交互 / 主题切换 / 视图切换时延与按视图划分的长任务，超阈值非 0 退出 |
| 阈值常量 | `frontend/scripts/perf-budget.mjs`（新增） | 阈值单点定义 |
| 图表主题 | `frontend/src/pages/grid/views/dashboard` | 已核实：图表实例复用、仅 `setOption`，无需改渲染路径 |

### 7. 测试清单

**判定层（单测）**：`themeMix` 快照读次数（mock `getComputedStyle` 计数，断言 1 次）与值未变不重写；`flexGap` 新增子树扫描、class/style 变更不展开子树、自身写入不触发重扫、深扫预算耗尽后断点续扫；`capabilities` 在各能力缺失时的返回值。

**接口层**：无。

**迁移 / 备份**：无。

**e2e（前端）**：`chrome81-smoke.mjs` 性能断言（首屏可交互、主题切换、视图切换、按视图划分的最长任务；预热后测量，阈值取 `perf-budget.mjs`）；`browser-compat.spec.ts` 保持功能断言；`perf/journeys.spec.ts` 断言主表挂载行数 ≤ 100、DOM 元素 ≤ 8000（与数据规模无关的虚拟化上限）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 基线与门禁：`perf-budget.mjs` + 冒烟性能段 + 基线表；核实图表重建热点 | 低 |
| **P1** | 主题与探测收敛：`--cn-mix-*` 缓存与不重写、`capabilities.ts` 单一探测（快照读与过渡门控已完成） | 低 |
| **P2** | 垫片预算与熔断验证、长列表 DOM 上限断言、图表 / Dashboard 热点修复 | 中 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 覆盖范围 | 只把 Chromium 81 / Edge 81 作为硬基线，其他低版本仅保可打开 | 与 ADR 0026 C6 一致；维护多版本性能矩阵成本过高 | 全浏览器版本矩阵（无对应 CI 资源，且需求原文只点名 Chrome 81） | `frontend/scripts/browser-baseline.mjs` |
| D2 | 优化顺序 | 先建立可判定基线（P0），再按测量结果优化 | 避免凭体感猜热点；`browser-compat.spec.ts` 已证明只有功能断言会漏掉时延回退 | 直接改疑似热点（无法证明收益，也无法防回退） | `frontend/scripts/chrome81-smoke.mjs` |
| D3 | 主题切换策略 | 能力探测 + 快照读写分离 + 旧内核跳过全页过渡 | Chrome 81 无 `color-mix()`，兜底变量必须运行时算；全树 transition 是旧内核主要放大项 | 旧内核也保留全页过渡（大量过渡属性建立，主线程被占）；构建期预生成 mix 变量（主题受字体 / 偏好驱动，无法穷举） | `frontend/src/theme/themeMix.ts`、`frontend/src/index.css` |
| D4 | flex-gap 垫片 | 保留运行时垫片，加去重 / 短路 / 预算 / 熔断 | ADR 0026 已落地且 e2e 覆盖；构建期 CSS 后处理需改写 200+ 处写法，风险高 | 移除垫片（旧内核间距塌陷）；构建期转换（改动面与回归成本过大） | `frontend/src/compat/flexGap.ts` |
| D5 | 性能门禁载体 | `chrome81-smoke.mjs` 增性能断言，阈值集中在 `perf-budget.mjs` | 已有 Chromium 81 真实内核冒烟与定时 CI，复用成本最低 | 仅靠人工体验记录（不可判定、不可回归）；只看 Web Vitals 上报（旧内核无 INP / Event Timing） | `frontend/scripts/chrome81-smoke.mjs` |
| D6 | 长列表 | 沿用现有虚拟化，只补规模断言 | 主表、看板、甘特已虚拟化，无证据表明需另建路径 | 为旧内核单独实现渲染路径（维护双路径，收益未证实） | `frontend/src/pages/grid/gridTableSection.tsx` |
| D7 | 首次同机标定与视图分级预算 | 长任务预算拆为主题 / 视图两类；视图默认 ≤ 250ms，看板 ≤ 1000ms；视图与主题测量前各预热一轮，首次懒加载 chunk 不计入「切换（不含网络）」口径；同轮把垫片深扫改为按元素断点续扫 | Chromium 81 本地实测：看板切换长任务 367–401ms（预热后 354ms，CI run 16 为 837ms）；关闭垫片 377ms、overscan 5→2 仅 −5%、移除 55 个 `Progress` 仅 −22%，证明是引擎渲染成本而非懒加载或垫片缺陷；阈值留 20% 余量 | 维持单值 250ms（500 行看板在 Chromium 81 不可达，门禁长期红）；放宽为全局 1000ms（削弱其他视图的回归检测）；并发时间切片（需 S2 改渲染架构，Chrome 81 收益未验证） | `frontend/scripts/perf-budget.mjs`、`frontend/scripts/chrome81-smoke.mjs`、`frontend/src/compat/flexGap.ts` |
| D8 | 旧内核主题切换跳过过渡类与强制回流 | `.theme-switching` 与 `void root.offsetHeight` 仅在 `supportsColorMix()` 为真时执行；Chromium 81 路径直接跳过 | 2026-11-21 同会话 A/B（Chromium 81 r737027，flow 视图，各 10 次取中位数）：190.9ms → 164.5ms（−26.4ms，−14%）；切换内强制回流单次计时 36–46ms；CI 自 2026-11-17 起 themeSwitch 稳定 213–215ms 越过 200ms 阈值，回退与 0137（MainLayout/TablesList/CSS +800 行）同批，该项是其中可无损移除的一段 | 保留回流（旧内核没有过渡可记录，属白算一次全文档样式）；放宽 200ms 阈值（用户明确要求不放宽） | `frontend/src/theme/ThemeProvider.tsx`、`frontend/src/theme/ThemeProvider.test.tsx` |
| D9 | 旧内核按主题缓存 mix 求值结果 | `applyThemeMixVars(root?, cacheKey)` 增加按主题的结果缓存：命中后整轮跳过 `getComputedStyle`，只写变量；只有全部规格都解析成功才入缓存（样式表未就绪的半成品不缓存） | D8 落地后 CI run 44853809455 仍为 203.7ms（超 3.7ms），本地冒烟 184ms —— 剩余成本里仍有一次「读计算样式强制全文档重算」。按 C3 的「按主题缓存」补齐实现后：本地 Chromium 81 冒烟 themeSwitchMs 184 → 142 / 145ms（连跑两次）；CI run 44854999958（`c4bac5fe`）166ms、重跑 160ms，阈值 200ms 下留 34–40ms 余量。冒烟预热本就会切到被测的两个主题，测量段全部命中缓存，不依赖「只测冷启动」的口径 | 每次现读（旧内核每次换主题多一次全文档样式重算，CI 已实测压不过阈值）；构建期预生成 mix 变量（D3 已否决）；把 mix 写入推迟到下一帧（会掉一帧兜底色，视觉回退） | `frontend/src/theme/themeMix.ts`、`frontend/src/theme/ThemeProvider.tsx`、`frontend/src/theme/themeMix.test.ts` |
| D10 | 视图切换时延的采样口径 | 阈值 800ms、逐视图覆盖与逐视图长任务断言都不动；测量改为「6 个视图轮转 5 轮 → 每视图取中位数 → 各视图中位数取最大」，且每次点击前等「最近 500ms 无长任务」（上限 3s）；日志额外打印每视图中位数与原始样本 | 本机同会话轮转采样（Chromium 81，6 视图 × 5 轮）：kanban 490–550ms、grid 162–209ms、其余 44–119ms，各视图单次最大值只比中位数高 10–31ms，离 800ms 尚有 250ms 以上余量 —— 指标本身稳定；而 CI 同一份代码读数 1100 / 723 / 759 / 729 / 694 / 862ms，run 44854999958 首次 862 重跑即 741，属 runner 抢占叠加「单次点击取最大」的尾部噪声。静默门控依据：本机实测上一视图的收尾长任务可拖到点击后约 1.5s 才消失，固定 1200ms sleep 在慢机器上会切进忙窗口 | 放宽 800ms 阈值（用户明确要求不放宽）；只加样本仍取最大（尾部噪声仍会随机变红）；删除该断言或减少视图覆盖（用户明确要求不减）；改用 INP / Event Timing（Chromium 81 无该 API） | `frontend/scripts/chrome81-smoke.mjs`、`frontend/scripts/perf-budget.mjs` |
| D11 | 绝对阈值按当次 runner 速度换算 | 冒烟在视图测量前、主题测量后各跑一次定长 CPU 校准（同段代码 3 次取最小）；系数 = 校准读数 / 参考 65ms，限幅 [1, 1.8]；首屏 / 主题 / 视图 / 长任务预算都乘该系数，日志打印 `budget: ×1.42（calib …）`。阈值数字本身不变，只是换算到当次机器速度 | 同一提交 `9d254e44` 两次 CI：run 44865429283 各项正常（首屏 803 / 主题 144 / 视图 619 / kanban 长任务 526），run 44865700440 全部指标同时 ×1.67（首屏 1082 / 主题 248 / 视图 1031 / kanban 879），且首屏在视图测量之前就已抬高 —— 是 runner 被抢占，不是代码回归；正常 runner 校准读数 65.6 / 65.7 与 62.9 / 62.8，轮内两次差 ≤0.2ms，标尺本身稳定。本机 CDP 限速对照：rate1 校准 52.4 / kanban 517，rate2 105.8 / 1177（归一化 723），rate3 160.6 / 1880（被 1.8 上限截断后 1044）—— 归一化能吸收整体变慢，帧率受限的极端环境仍会红，符合「环境不合格要可见」 | 失败自动重跑（靠运气变绿，用户明确反对）；只做中位数采样（D10 已做，无法吸收全局变慢）；直接把 200 / 800 放宽到 2 倍（用户明确要求不放宽，且削弱回归检测）；用 INP / Event Timing（Chromium 81 无该 API） | `frontend/scripts/chrome81-smoke.mjs`、`frontend/scripts/perf-budget.mjs` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：旧内核卡顿有量化口径与 CI 门禁，回归可见；主题切换与垫片的兜底成本与 DOM 规模解耦；能力探测单点收敛，后续低版本适配不再散落版本判断。
- **负向**：旧内核牺牲全页过渡等装饰效果；新增常量与探测模块；CI 定时任务耗时增加（真实 Chromium 81 冒烟）。
- **风险与缓解**：阈值受 runner 性能波动影响 → 只比同机基线并留 20% 余量；垫片改动可能造成间距回归 → 保留 `flexGap.test.ts` 与冒烟间距实测。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 兼容基线 | `.browserslistrc`、`browser-baseline.mjs` | 复用 Chromium 81 基线，不新增版本矩阵 | ADR 0026 |
| 现代内核性能 | 首屏 / 预取 / 包体预算 | 0116 管现代内核首屏与包体；本 ADR 管旧内核交互时延与兜底成本，互不替代 | ADR 0116 |
| 兼容层入口 | `initCompat()` | 不新增第二装载入口 | ADR 0026 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/scripts/perf-budget.mjs`、`frontend/scripts/chrome81-smoke.mjs` | `.github/workflows/chrome81-smoke.yml` | `6cec1837` |
| P1 | 已落地 | `frontend/src/theme/themeMix.ts`、`frontend/src/index.css`、`frontend/src/compat/capabilities.ts` | `frontend/src/theme/themeMix.test.ts`、`frontend/src/theme/ThemeProvider.test.tsx`、`frontend/src/compat/capabilities.test.ts` | `6cec1837` |
| P2 | 已落地 | `frontend/src/compat/flexGap.ts`、`frontend/tests/e2e/perf/journeys.spec.ts` | `frontend/src/compat/flexGap.test.ts`、`frontend/tests/e2e/perf/journeys.spec.ts` | `6cec1837` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

### 基线（Chromium 81，同机采集）

阈值唯一来源 `frontend/scripts/perf-budget.mjs`；冒烟每次运行打印 `[chrome81] perf: {...}`，CI 日志留存读数，只允许与同机历史比较。2026-11-21 起阈值按当次 runner 校准系数换算（D11），日志同时打印 `[chrome81] budget: ×…（calib …）`。

| 指标 | 采集口径 | 阈值 | 首次实测 |
|---|---|---|---|
| 首屏可交互 | 导航开始 → 应用头部出现且内容非空 | ≤ 3000ms | CI run 16 885ms；本地 719–764ms |
| 主题切换 | 预热后，点击主题卡片 → 下一帧（React 提交 + 主题变量重算 + 重绘） | ≤ 200ms | 预热前 CI 350ms；预热后本地 159–169ms |
| 主题长任务 | 预热后 `PerformanceObserver('longtask')` 最长 duration | ≤ 250ms | 预热前 CI 294ms；预热后本地 110–127ms |
| 视图切换 | 预热后，点击视图按钮 → 下一帧（同步渲染，不含网络） | ≤ 800ms | CI 120ms；本地 394–430ms |
| 视图长任务（看板） | 预热后，看板切换窗口内的最长 duration | ≤ 1000ms | 预热前 CI 837ms；预热后本地 342–379ms |
| 视图长任务（其他视图） | 预热后，各视图切换窗口内的最长 duration | ≤ 250ms | 本地 0–114ms |

> 读数来自 2026-11-08 本地 Chromium 81 r737027 与 CI run 16（`0a6ce34a`）；跨机器数字不作横向比较，只与同机历史比较。

## 交接（会话结束更新）

- 当前阶段：P0 / P1 / P2 全部落地；D7 首次同机标定已回填基线表，D8（旧内核主题切换去掉过渡类与强制回流）、D9（按主题缓存 mix 求值结果）、D10（视图切换改中位数 + 静默门控）、D11（阈值按 runner 速度校准）已落地，均待 CI 复测与人工确认 `Status` 是否改 `Implemented`
- 已完成：冒烟性能段（longtask + 首屏 / 主题 / 视图时延，超阈值非 0 退出）；`perf-budget.mjs` 阈值单点；`applyThemeMixVars` 快照读 + 批量写 + 值未变不写；全页过渡能力门控；`capabilities.ts` 收敛能力探测；flex-gap 垫片去重 / 浅扫 / 深扫断点续扫 / 自写抑制；图表主题核实为实例复用；D7：阈值按实测拆分为主题 / 视图两类，看板单独 1000ms，测量前预热；D8：旧内核跳过过渡类与强制回流（同会话 A/B median 190.9 → 164.5ms，−14%）；D9：按主题缓存 mix 求值结果，命中后不再读计算样式（本地冒烟 themeSwitchMs 184 → 142ms）；D10：视图切换改为轮转 5 次取中位数 + 点击前静默门控，阈值与覆盖不变，日志输出每视图中位数与样本；D11：视图测量前 / 主题测量后各采一次定长 CPU 校准，阈值按 `clamp(calib/65ms, 1, 1.8)` 换算到当次 runner
- 下一步：D10 已在 CI 连跑两次通过（run 44865429283 viewSwitch 619ms、run 44866555668 637ms，均含每视图中位数日志）；D11 也已连跑两次通过（run 44867152769 / 44867429515，calib 62.4 / 62.2、`budget: ×1.00`、view 616 / 638、theme 155 / 167），正常 runner 上系数恒为 1，读数与旧口径一致；若遇到被抢占的 runner，先看 `budget: ×…` 与 `calib` 是否同步抬升再判断。后续若同机读数回归，先确认 D8–D11 生效与当次校准读数，再区分 runner 抖动与真实回退，按 D7 流程调整；如确需重新标定，必须写明 0137（MainLayout/TablesList/CSS +800 行）带来的整体上移与 CI 相对本地的余量，不得只用本地数字定阈值
- 已知坑：Chromium 81 无 Event Timing / INP，只能用 `PerformanceObserver('longtask')` + `requestAnimationFrame` 手工计时；无头 Chromium 81 无 WebGL，设计预览走降级提示；运行后端测试前需 `unset LD_LIBRARY_PATH`；本地复现需 `CNDB_CHROME81_PATH` 指向 r737027 快照（系统 glib 冲突时用 `env -u LD_LIBRARY_PATH`）；看板切换在 Chromium 81 上是渲染热点（500 行 × 55 张卡片），预热与垫片优化都无法降到 250ms
- 最近一次全绿：本地 Chromium 81 冒烟（themeSwitchMs 140，viewSwitch 507，budget ×1.00）+ `frontend/src/theme` 109 个测试 + `eslint` + `make adr-check` @ 2026-11-21（D8–D11 改动）；CI `chrome81-smoke` run 44867429515 @ 2026-11-21（success，theme 167 / view 638，calib 62.2，budget ×1.00）
