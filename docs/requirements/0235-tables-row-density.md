# 需求卡片：数据表列表行高紧凑化（拥有者 / 我的角色改单行）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0235
- 来源 / 提出人：用户（「数据表列表，行高显示不够紧凑，拥有者/我的角色占高度太多」）
- 日期：2026-12-07
- 关联 ADR：无（S0 表现层微调，不改数据 / 接口 / 权限口径）。上游口径沿用 ADR 0228 C8 的列合并决策。

## 需求原句（逐字）

> 数据表列表，行高显示不够紧凑，拥有者/我的角色占高度太多

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「占高度太多」 | `.cn-table-owner-cell` 由 `flex-direction: column` 改 `row`：0228 C8 合列时选了竖向堆叠，实测把每行从 20px 撑到 ~44px，表格密度被这一列单方面决定 | `frontend/src/index.css` | 前端单测断言 `flexDirection === "row"` |
| C2 | 「不够紧凑」 | 拥有者与角色之间改用竖向发丝线（`.cn-table-access::before`，1px × 10px）分隔语义，替代换行 —— 比换行省高度，又保留「谁拥有 / 我能做什么」的读法 | `frontend/src/index.css` | 目视 + C1 单测 |
| C3 | 「占高度太多」 | 头像从 antd `size="small"`（24px）改 `size={16}`：24px 高于 20px 行高基准，光改 flex 方向仍会顶高整行 | `frontend/src/pages/workspace/TablesList.tsx` | 同上 |
| C4 | 「不够紧凑」 | `.cn-table-list-owner` 的 `width: 100%` 改 `flex: 0 1 auto`：横排时 `100%` 会把角色读数挤成省略号 | `frontend/src/index.css` | 目视 |
| C5 | 「不够紧凑」 | 列宽 176 → 196 并同步 `TABLE_SCROLL_X`（横排更宽，不加会在中等宽度挤掉角色文字）；纵向省下的行高远大于这点列宽代价 | `TablesList.tsx` | 单测断言列宽与 `TABLE_SCROLL_X` 一致 |
| C6 | 边界（不做） | 不改列语义（仍是一列两项）、不改 `accessOf` / 权限口径、不改 ADR 0228 的其它列合并、不动行高基准 `line-height: 20px` | — | 需求方确认 |
| C7 | （测试约束） | 断言**方向**不断像素：像素受 token / 主题影响，`flexDirection` 是契约。jsdom 不回退 CSS 变量，头像宽度只断言「不再是 antd 默认变量」 | `TablesList.test.tsx` | `make test-frontend DIR=...` 绿 |

## 现状影响面（已核实）

| # | 现状 | 位置 | 对应约束 |
|---|---|---|---|
| 1 | `.cn-table-owner-cell { flex-direction: column }` 让单元格堆两行 | `frontend/src/index.css:2203` | C1 |
| 2 | 头像 `size="small"` = 24px > 行高基准 20px | `TablesList.tsx:765` | C3 |
| 3 | `.cn-table-list-owner { width: 100% }` 横排时挤压角色段 | `frontend/src/index.css:2693` | C4 |
| 4 | 列宽 176 与 `TABLE_SCROLL_X` 的 176 项 | `TablesList.tsx:95`、`:756` | C5 |

## 落地状态

已落地 `b018fcb1`。行高 ~44px → ~24px，列宽 +20px。

## 卡点

- [x] 每条需求句都有 C 编号约束
- [x] 无未决问题
- [x] 需求方确认（用户提出即确认；S0 单点改动，H5 只要求意图确认）
