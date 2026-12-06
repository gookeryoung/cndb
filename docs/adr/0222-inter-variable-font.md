# ADR 0222: Inter 改用 variable 字体（一次会话少下 47 KiB）+ 首屏字体预算口径修正

Status: Implemented
Date: 2026-12-06
Related: `frontend/src/main.tsx`、`frontend/src/index.css`、`frontend/src/theme/tokens.ts`、`frontend/src/theme/fontAssets.test.ts`、`frontend/vite.config.ts`、`frontend/scripts/bundle-budget.mjs`、`frontend/package.json`、`docs/adr/0116-frontend-performance-program.md`、`docs/adr/0220-brotli.md`

> 需求变更时**先改本 ADR 再改代码**。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除索引行与全仓引用，不保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

| 需求片段 | 本设计的落地 |
|---|---|
| 「首屏再快一点」 | Inter 改 variable 字体：一个 47.1 KiB 的 `wght` 文件覆盖 100-900 全部字重，替代 4 个静态字重（94.5 KiB） |
| 「不要为了数字好看而放宽门禁」 | 只更新基线记录实测，**budget 上限一个都没动**；同时修掉门禁把「按需下载子集」误算成首屏的缺陷 |
| 边界 | 不做：Outfit / JetBrains Mono 的 variable 化（见 D3）、中文字体子集化（中文走系统字体，见 D5） |

## Context

现状逐条核对（真实测数据）。

| # | 现状 | 位置 | 影响 |
|---|---|---|---|
| 1 | Inter 按 4 个静态字重引入 | `main.tsx:12-15` | 每字重一个文件，字形数据高度重复 |
| 2 | 界面实际用到 4 个字重 | `index.css` 的 `--cn-weight-*`（semibold 37 次 / medium 33 次 / regular 3 次 / bold 1 次） | 4 个都真的会下载 |
| 3 | 首屏只 preload 400 / 500 | `vite.config.ts` 的 `font-preload` 插件 | 600 / 700 要等 CSS 解析 + 渲染命中后才下载（多一次 RTT） |
| 4 | 无中文字体文件 | `@fontsource` 全部 `-latin-` 子集 | 中文走 `system-ui`（苹方 / 微软雅黑），**零下载** |
| 5 | 字体预算按「CSS 里出现的 woff2」算 | `bundle-budget.mjs` 的 `fonts` 与 `firstScreen` | variable 字体的 cyrillic / greek / latin-ext 声明会被误算成首屏（虽带 `unicode-range`，实际不下载） |

**实测数据**：

| 字体 | 改动前 | 改动后（variable） |
|---|---|---|
| Inter 400 | 23.1 KiB | — |
| Inter 500 | 23.7 KiB | — |
| Inter 600 | 23.9 KiB | — |
| Inter 700 | 23.8 KiB | — |
| Inter variable（100-900） | — | **47.1 KiB** |
| **合计** | **94.5 KiB** | **47.1 KiB（−50%）** |

首屏预算实测：**371.11 → 324.28 KiB（−46.83）**。

设计目标（不变量）：

- **I1 字重语义不变**：界面仍可用 400-900 任意字重，不因换字体而出现「权重回退到 normal」的视觉退化。
- **I2 首屏关键资源不增加**：preload 字节数不得因本次改动上升。
- **I3 预算上限不放宽**：只允许更新基线（记录真实值），`budget` 字段一律不动（H32 口径）。
- **I4 中文字形零下载**：中文继续走系统字体，不得为「统一字体」而引入中文字体包。

## Decision

### 1. 数据模型

无（纯前端资源）。

### 2. Inter → `@fontsource-variable/inter`

| 项 | 改动 |
|---|---|
| 依赖 | 删 `@fontsource/inter`，加 `@fontsource-variable/inter` |
| 引入 | 4 行 `latin-{400,500,600,700}.css` → 1 行 `wght.css` |
| 字体栈 | `'Inter Variable', 'Inter', system-ui, sans-serif`（保留裸 `Inter` 作为系统已装字体的回退） |
| preload | 匹配规则 `inter-latin-(400|500)-normal-*` → `inter-latin-wght-normal-*` |

### 3. 首屏字体预算口径修正（D2）

`bundle-budget.mjs` 原来把「CSS 里出现的每个 `url(*.woff2)`」都算首屏。variable 字体的 CSS 同时声明 cyrillic / greek / latin-ext / vietnamese 等子集（每个都带 `unicode-range`，中文与英文用户永远不下载），导致**误报约 191 KiB**（比真实首屏还大）。

新口径（`downloadableFontsIn`）：

- 带 `unicode-range` 且**不含** `U+0000-00FF` 的 `@font-face` **不计入**首屏；
- 理由：任何页面渲染都必然用到基本拉丁（数字 / 标点 / 英文标识），这些子集一定会被下载；其余子集只在特定语言下才下载。

`fonts` 与 `firstScreen` 两个 resolve 共用这一个判定函数（抽出来正是为了不再各写一份）。

### 4. API / CLI 变更

无。

### 5. 边界与例外

1. **Outfit / JetBrains Mono 不 variable 化**（D3）：它们只有 2 / 1 个字重，variable 文件反而更大（实测 Outfit 27.5 KiB → 31.5 KiB）。
2. **不引入中文字体包**（D5）：中文字体动辄 2-5 MB，且系统字体（苹方 / 微软雅黑）质量足够。
3. **不 preload 非基本拉丁子集**：它们按需下载，preload 只会浪费带宽。
4. **不做字体子集化工具链**（如 `glyphhanger`）：维护成本高于收益，且拉丁子集已由 @fontsource 切好。

### 6. 迁移

无 alembic `/ 无后端改动`。前端依赖变更随 `pnpm-lock.yaml` 生效。

### 7. 前端测试

| 文件 | 改动 |
|---|---|
| `fontAssets.test.ts` | Inter 从「4 字重文件」改为「1 个 wght 文件」；新增断言 `font-weight: 100 900`、静态包已移除、不得退回逐字重引入 |
| 其余 | 无 |

### 8. 测试清单

- **字体资产**：variable 文件存在且 >1 KiB；`wght.css` 覆盖 `100 900`；`main.tsx` 不再引用静态 Inter。
- **预算门禁**：`fonts` 与 `firstScreen` 都按新口径计算，且**上限未变**。
- **回归**：`tokens.test.ts` 的字体栈断言仍通过（保留裸 `Inter` 回退）。

### 9. 分期

单期完成（改动集中在 5 个前端文件 + 1 个脚本）。

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | Inter 是否 variable 化 | **是** | 实测 94.5 → 47.1 KiB（−50%），且 4 个字重都真的被用到 | 保持静态（每加一个字重就多 24 KiB） | `main.tsx`、`package.json` |
| D2 | 预算口径怎么算 variable 的多语言子集 | **按 `unicode-range` 过滤**，只算含基本拉丁的子集 | 不计的话误报约 191 KiB；直接抬上限则是用门禁失灵换绿灯（H32 禁止） | 抬 budget 上限（把门禁改松）；或干脆统计全部（误报） | `bundle-budget.mjs` |
| D3 | Outfit / JetBrains Mono 是否也 variable | **不** | 实测 Outfit 27.5 → 31.5 KiB（变大），只有 2 个字重不值得 | 三个字体统一 variable（Outfit 反而更重） | — |
| D4 | 是否保留静态 `@fontsource/inter` 依赖 | **删除** | 无引用后留着只会让 lockfile 与 node_modules 多一份字体 | 保留「以防回退」（回退只需改一行 import + 加回依赖） | `package.json` |
| D5 | 是否引入中文字体包 | **不** | 中文子集动辄 2-5 MB；系统字体（苹方 / 微软雅黑）已足够；零下载是当前最大的性能优势 | 引入 Noto Sans SC 子集（体积换不来视觉收益） | — |
| D6 | preload 是否 preload 全部 language 子集 | **不** | 非基本拉丁子集按需下载即可，preload 会浪费带宽 | preload 全部（纯浪费） | `vite.config.ts` |

## Consequences

- **正向**：一次会话字体下载 94.5 → 47.1 KiB（−50%）；`@font-face` 从 4 条变 1 条；后续要用 800/900 字重零成本；首屏预算 371.11 → 324.28 KiB。
- **负向**：`dist` 内 Inter 相关文件从 4 个变 7 个（多了 cyrillic / greek 等），但都不在首屏路径（有 `unicode-range`）。
- **风险与缓解**：字体栈改名（`Inter` → `Inter Variable`）→ 保留裸 `Inter` 回退，且 `tokens.test.ts` 断言仍在；preload 匹配规则失效 → 新增测试与预算门禁双重看守。

## 行业对照

| 维度 | 常规做法 | 本设计 |
|---|---|---|
| 字体字重 | 按需引入静态字重 | **variable 单文件**（字重越多优势越大） |
| 中文字体 | 引 Noto Sans SC 子集（MB 级） | **不引**，走系统字体（零下载） |
| 预算口径 | 按文件总量 | 按 **`unicode-range` 实际会下载的子集** |

来源：MDN `unicode-range`、@fontsource-variable 文档、Google Fonts 的 variable font 指南。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 首屏字体预算 | 150 KiB 上限 | 上限不变，只更新基线（95.17 KiB） | ADR 0116 |
| 首屏总传输预算 | 418000 B 上限 | 上限不变，基线 380015 → 332064 | ADR 0116 / 0220 |
| 压缩 | Brotli / gzip | 字体是 woff2（已压缩），**不参与** br 压缩（实测 99.8%，无收益） | ADR 0220 |
| Chromium 81 | 兼容门禁 | variable 字体（`woff2-variations`）自 Chrome 62 支持，81 无风险 | ADR 0026 |

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| 单期 | 已落地 | `frontend/src/main.tsx`、`frontend/src/index.css`、`frontend/src/theme/tokens.ts`、`frontend/vite.config.ts`、`frontend/scripts/bundle-budget.mjs`、`frontend/package.json` | `frontend/src/theme/fontAssets.test.ts`、`frontend/src/theme/tokens.test.ts` | `6330fa4b` |

## 交接

- 当前阶段：已落地，Status=Implemented
- 已完成：Inter variable 化（−47.4 KiB/会话）；预算口径修正（消除 191 KiB 误报）；删除静态包；preload 匹配规则同步
- 下一步：无。若将来要覆盖 `latin-ext`（波兰语 / 越南语等），当前已按需下载，无需额外工作
- 已知坑：①**preload 匹配规则必须与字体文件名同步改**，否则 preload 会静默消失（用总量优化换来启动变慢）；②`dist` 里 Inter 文件变多不等于传输变多（看 `unicode-range`）；③不要为了「统一」把 Outfit 也 variable 化（实测反而 +4 KiB）；④woff2 已压缩，别指望 br 再省（实测 99.8%）
- 最近一次全绿：`make pre-push` @ `6330fa4b`（2026-12-06）
