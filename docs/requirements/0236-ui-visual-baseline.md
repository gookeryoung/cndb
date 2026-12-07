# 需求卡片：界面视觉基线 v2（两级描边 / 主色可达性 / 表面层次）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0236（与 ADR `docs/adr/0236-ui-visual-baseline.md` 同号，卡片存 `docs/requirements/0236-ui-visual-baseline.md`）
- 来源 / 提出人：产品方（2026-12-07 会话：页面主题配色与 UI 美化评审）
- 日期：2026-12-07
- 关联 ADR：`docs/adr/0236-ui-visual-baseline.md`

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 请针对页面主题配色以及UI美化，结合同类应用，给出可行建议，使其更加美观专业

评审过程（同一会话）确认落实的批次范围：先出 ADR，再按分期实施；本卡片记的是**经评审收敛后的可实施范围**，未收敛的项见「未决问题」的结论列（明确排除，不在本期）。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「主题配色……更加美观专业」 | 每套主题「主色底 + 反色文字」的对比度 ≥ 4.5:1（13px 正文口径）；不达标主题换同色系深一档 | `frontend/src/theme/presets/` | `frontend/src/theme/theme.test.ts` 遍历 10 套主题断言 |
| C2 | 「UI 美化」 | 静态边界分两级：结构线（卡片 / 列表 / 表格 / 分割线）与控件线（输入 / 按钮 / 选择 / 日期）各自一档，仍为 1px | `frontend/src/theme/theme.ts`、`frontend/src/index.css` | 同上 + `--cn-border` / `--cn-border-control` 双值断言 |
| C3 | 「结合同类应用」 | 线色口径对齐 GitHub Primer 的 `border-default` / `border-control` 两级，而不是只取其中一级 | `frontend/src/theme/` | ADR「行业对照」表 + 单测取值 |
| C4 | 「美观专业」 | 表面层次靠底色差而非描边深浅：页面 / 容器 / 次底三级，静态卡片不加投影 | `frontend/src/index.css` | 结构线相对容器 1.35:1–1.6:1、页面↔容器 ≥ 1.02:1 |
| C5 | 「页面主题配色」 | 主题色只在 `presets/` 与 `index.css` 主题块定义；antd token 与 `--cn-*` 变量由同一入口派生，presets 里被覆盖的死值一并删除 | `frontend/src/theme/` | `tokens.test.ts` 双写比对 + `make frontend-coverage` |
| C6 | 「UI 美化」 | Layout 子区域（折叠条等）不得落回 antd 默认色板（实测 `#002140`），必须取主题 `Layout` 色板 | `frontend/src/theme/presets/` | 单测断言 `triggerBg === siderBg` |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 全站线色归一化到单值 | `frontend/src/theme/theme.ts:145` | `lineColor()` 把 `colorBorder` / `colorBorderSecondary` / `colorSplit` 全压成一档 |
| 2 | presets 声明的线色是否生效 | `frontend/src/theme/presets/light.ts:14`、`frontend/src/theme/presets/dark.ts:16` | 疑似被上一行覆盖成死值（实测 30 处） |
| 3 | CSS 主题块的线色是否生效 | `frontend/src/index.css:200`、`frontend/src/index.css:244` | 疑似被 `themeCssVars()` 覆盖 |
| 4 | 主色与反色文字对比度 | `frontend/src/theme/theme.ts:104`、`frontend/src/theme/presets/light.ts:10` | `SEGMENTED_ON_PRIMARY` 与 `colorPrimary` 组合待实测 |
| 5 | 侧栏折叠条底色 | `frontend/src/theme/presets/light.ts:21` | `Layout` 未设 `triggerBg`，落回 antd 默认 |
| 6 | 线色硬约束与单测 | `docs/CONSTRAINTS.md:62`、`frontend/src/theme/theme.test.ts:243` | H25 与单测都把「单值」写死，改口径要同步 |
| 7 | 选中态硬约束 | `docs/CONSTRAINTS.md:61` | 若调 `--cn-bg-selected` 须保持 H24 阈值 |

## 未决问题

- [x] 「一次性全站换皮」还是「按批次」？→ 结论：按 P0/P1/P2 分批，每批独立可验收；本 ADR 只覆盖配色与描边体系，不含页头结构与标签调色板。
- [x] 是否放宽 `1px` 与「禁止静态重投影」？→ 结论：**不放宽**，只把「单一线色」改为两级线色，1px 与禁粗描边 / 禁重投影保持原样。
- [x] 是否引入 Tailwind / 新依赖？→ 结论：不引入（`docs/DESIGN_SYSTEM.md` §5 的既有结论继续有效）。
- [x] 页头三条横栏合并、表格标签彩虹降噪、主题选择器预览重做是否并入？→ 结论：**不并入**，各自另立需求（视觉体系先落地，否则标签与排版改动会被反复返工）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [ ] 未决问题全部有结论，需求方确认（结论已填，待需求方确认 H25 口径修订）

> 「决策记录表无待定」是 ADR 的卡点，不在本卡片判定。
