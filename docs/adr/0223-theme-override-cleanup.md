# ADR 0223: 收口深色主题的「属性选择器兜底层」（组件改用 CSS 变量，删 105 条覆盖选择器）

Status: Implemented
Date: 2026-12-06
Related: `frontend/src/index.css`、`frontend/src/components/AuthedFile.tsx`、`frontend/src/pages/fields/FieldManager/index.tsx`、`frontend/src/pages/grid/layout/RowDetailDrawer.tsx`、`docs/DESIGN_SYSTEM.md`、`docs/PERF_BASELINE.md`

> 需求变更时**先改本 ADR 再改代码**。ADR 被替代或需求作废时**直接删除本文件**，同步删除索引行与全仓引用；编号不复用。

## 口径

| 需求片段 | 本设计的落地 |
|---|---|
| 「性能批次剩下的候选」 | 处理 `index.css` 里 281 个 `[style*=]` 属性选择器中最死的那批：组件改用 CSS 变量，删掉对应覆盖规则（D1） |
| 「不该混在性能批次里」 | 只做「已确认无残留」的子集（105 条），不做全量主题重构（D2） |
| 边界 | 不做：把主题预设里的颜色 token 化（那是主题定义，本该有颜色）、`editorThemes.ts` 的编辑器配色、`SettingsModal` 的主题预览色卡 |

## Context

现状（实测）。

| # | 现状 | 位置 | 影响 |
|---|---|---|---|
| 1 | 281 个 `[style*=]` 属性选择器，14.6 KiB | `index.css` 深色主题兜底块 | 属性选择器无法被浏览器优化，每帧对每个元素做子串匹配 |
| 2 | 它们覆盖的是 **15 个特定颜色** × 8 个深色主题 | 同上 | 120 个「带颜色的」选择器 |
| 3 | 这些颜色的来源是组件里的硬编码 inline style | `MarkdownLiveEditor` / `RowDetailDrawer` / `FieldManager` / `AuthedFile` 等 | 组件写死浅色 → 深色模式下用 CSS 兜底 |
| 4 | **已有完整的 CSS 变量体系** | `index.css` 的 10 个主题块均有 `--cn-bg-subtle` / `--cn-border-soft` / `--cn-bg-warning-subtle` 等 | 不需要新建变量，只需组件改用它们 |

**关键调研结论**（推翻了初始判断）：

- 初始以为「373 处硬编码颜色」，实际**大部分在主题定义文件**（`presets/light.ts` 142 处、`editorThemes.ts` 108 处），那是**本来就该有颜色**的地方；
- 排除主题定义后，真正与这 15 个颜色相关的组件硬编码只有 **10 处**；
- 其中只有 **3 个文件**需要改（`AuthedFile` / `FieldManager` / `RowDetailDrawer`），其余早已用 `var(--cn-..., #fallback)` 形式。

所以这不是「373 处的大重构」，而是**10 处的小收口**。

设计目标（不变量）：

- **I1 视觉零变化**：改完后所有主题下渲染结果不变（浅色主题取值相同，深色主题本来就该用变量值）。
- **I2 只删确认无用的选择器**：删除前必须验证「该颜色在组件里已无纯硬编码」。
- **I3 变量命名沿用既有体系**：不新增 `--cn-warning-bg` 这类同义变量（`--cn-bg-warning-subtle` 已存在）。

## Decision

### 1. 组件改用既有 CSS 变量

| 文件 | 改动 | 变量 |
|---|---|---|
| `AuthedFile.tsx` | 占位块背景 `#f1f5f9` | `--cn-bg-subtle` |
| `FieldManager/index.tsx` | 行分隔线 `#f5f5f5` | `--cn-border-soft` |
| `FieldManager/index.tsx` | 跳过/低置信度提示底 `#fffbeb` ×2 | `--cn-bg-warning-subtle` |
| `FieldManager/index.tsx` | 提示块下边框 `#f0f0f0` | `--cn-border-soft` |
| `RowDetailDrawer.tsx` | 3 处 `<hr>` 分隔线 `#f1f5f9` | `--cn-border-soft` |
| `RowDetailDrawer.tsx` | 引用项下边框 `#f8fafc` | `--cn-border-soft` |

共 **10 处**，涉及 3 个文件。

### 2. 删除已死的覆盖选择器

用脚本按「规则块 → 选择器」粒度处理（不是正则删行 —— 那会把混合块的选择器列表弄坏，已实测会让 CSS 语法报错）：

- 遍历每个 `selector { body }` 块；
- 若选择器含 `[style*="<已清空颜色>"]` 则移除该选择器；
- 选择器全被移除时整块删除（保留前置注释）；
- 结果：**删 105 个选择器**（其中 4 条规则整块移除）。

`[style*=]` 总数 **281 → 176**；`index.css` **189.3 → 183.9 KiB**。

### 3. 保留的部分（D2）

以下**不动**：

1. **主题预设里的颜色**（`presets/light.ts` 等）：那是主题定义，颜色本就该在那里；
2. **编辑器配色**（`editorThemes.ts`）：CodeMirror 主题色，不是 inline style 兜底；
3. **`SettingsModal` 的主题预览色卡**：展示用，颜色是数据不是样式；
4. **剩余 176 个 `[style*=]` 选择器**：它们覆盖的颜色（如 `#e5e7eb` / `#f0f0f0` / `#fafafa`）在组件里**仍有**硬编码，或来自 antd 内部渲染 —— 需要先改那些组件才能删。

### 4. 迁移

无后端改动 / 无 alembic。

### 5. 测试

| 层 | 内容 |
|---|---|
| 构建 | `vite build` 通过（CSS 语法验证） |
| 单元 | `frontend/src/theme` / `frontend/src/pages/fields` / `frontend/src/pages/grid` 共 1424 个用例通过 |
| 预算 | `bundle:budget` 首屏 323.76 KiB（比基线还小 0.52 KiB） |
| **删除安全性** | 脚本验证「被删选择器覆盖的 12 个颜色在组件里已无纯硬编码残留」 |

## 决策记录

| # | 议题 | 结论 | 依据 | 被否决项 | 代码落点 |
|---|---|---|---|---|---|
| D1 | 是否做这次收口 | **是**，但只做已确认安全的子集 | 10 处改动换 105 条死选择器 + 5.4 KiB CSS，收益/风险比合理 | 不动（死代码长期累积，下次更难清） | 3 个组件 + index.css |
| D2 | 是否顺手清掉全部 281 个 | **不** | 剩余 176 个覆盖的颜色仍有真实硬编码（含 antd 内部渲染的），删了会真的坏样式 | 全量清理（需要改 antd 内部行为，风险不可控） | — |
| D3 | 是否新建 `--cn-warning-bg` 变量 | **不新建**，用已存在的 `--cn-bg-warning-subtle` | 初版误加了同名不同义的变量，查证时发现 10 个主题块早已定义 | 新建同义变量（命名分裂） | `index.css` |
| D4 | 删除方式 | **按规则块 + 选择器粒度脚本处理** | 正则删行会把混合块的选择器列表弄坏（实测 CSS 语法报错两次） | 正则删行（已证伪） | 一次性脚本（未提交） |
| D5 | 是否补视觉回归测试 | **本轮不补**，但记录为风险 | 项目当前没有主题视觉 e2e；补一套截图对比的成本 > 本次收益。用「删除前验证无残留」作为替代保障 | 本轮补视觉基线（范围太大，应独立立项） | — |

## Consequences

- **正向**：105 条属性选择器消失（减少每帧匹配成本）；CSS 减 5.4 KiB；组件不再依赖「深色模式靠 CSS 兜底」的隐式契约，而是显式用变量。
- **负向**：无功能变化；剩余 176 条依然存在（技术债部分偿还）。
- **风险与缓解**：删错选择器会导致某组件在深色主题下浅色背景突兀 → 用「被删颜色在组件里已无纯硬编码」的脚本验证兜底；无视觉 e2e 是已知缺口（D5）。

## 行业对照

| 维度 | 常规做法 | 本设计 |
|---|---|---|
| 主题色 | CSS 变量 / design token | **CSS 变量**（已有体系，本轮只是让组件真的用上） |
| 深色模式适配 | 变量优先 | 变量优先 + 少量历史兜底（逐步偿还） |
| 属性选择器兜底 | 反模式 | 反模式，本轮删除 105 条 |

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 设计 token 口径 | `docs/DESIGN_SYSTEM.md`「有没有第二个使用者」 | 变量优先，局部样式不进全局表 | DESIGN_SYSTEM |
| 首屏 CSS 预算 | `firstScreen` 门禁 | 基线随实测更新（324.28 → 323.76） | ADR 0116 / 0222 |
| 性能基线记录 | `docs/PERF_BASELINE.md` §7 | 本条从「仍开放」移入「已交付」 | — |

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| 单期 | 已落地 | `frontend/src/components/AuthedFile.tsx`、`frontend/src/pages/fields/FieldManager/index.tsx`、`frontend/src/pages/grid/layout/RowDetailDrawer.tsx`、`frontend/src/index.css` | `frontend/src/theme/fontAssets.test.ts`、`frontend/src/theme/tokens.test.ts`、`frontend/src/pages/fields/FieldManager/FieldManager.test.tsx`、`frontend/src/pages/grid/layout/RowDetailDrawer.test.tsx` | `db5efb39` |

## 交接

- 当前阶段：已落地，Status=Implemented
- 已完成：10 处组件硬编码改变量；删除 105 条死选择器；CSS −5.4 KiB
- 下一步：剩余 176 条 `[style*=]` 需要先改对应组件的硬编码才能删。清单：`#fafafa`（`AiResultDrawer` / `MarkdownLiveEditor` / `MarkdownPreview` —— 都是 `var(..., #fafafa)` 兜底形式，实际可安全删）+ `#e5e7eb` / `#f0f0f0` 等（需逐一核实来源，含 antd 内部渲染）
- 已知坑：①**不要用正则删 CSS 选择器行**，混合块会被弄坏（实测两次 CSS 语法报错），必须按规则块粒度；②`--cn-bg-warning-subtle` 早就存在于全部 10 个主题块，别再新建同义变量；③主题预设文件里的颜色**不该**被 token 化（那是主题定义）；④本轮没有视觉回归 e2e，删选择器前务必跑「颜色残留」验证脚本
- 最近一次全绿：`make pre-push` @ `db5efb39`（2026-12-06）
