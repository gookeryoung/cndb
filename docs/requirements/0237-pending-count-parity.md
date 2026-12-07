# 需求卡片：「待我处理」三个入口的数字口径统一与深层链接

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0237（S2：改 `/home/summary` 载荷口径，属对外契约变化）
- 来源 / 提出人：用户（2026-12-07 UI 布局评审的 P0 项）
- 日期：2026-12-07
- 关联 ADR：`docs/adr/0237-pending-count-parity.md`
- 上游：ADR 0160（`/home/summary` 聚合与本卡不动的不外泄白名单）、ADR 0229（`collect_pending` 单一入口 / I4 同权 / 收件箱明细）、需求 0233（收件箱页布局，已落地）

## 需求原句（逐字）

> 待我处理的UI布局需优化，请给出建议

> 按建议

（评审意见中被采纳的两条：**P0-1 三处数字对不上**、**P0-2 首页构成 chip 是死路**。）

## 可实施约束（C1..Cn）

| # | 需求片段（引用） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | P0-1「三处数字互相对不上」 | `GET /api/v1/home/summary` 的 `pending` 覆盖收件箱全部 5 类：新增 `doc_review_due` 计数键，`total` 改为四项之和（`change_requests` 仍 = 表 CR + 文档 CR）。改后**同一用户同一时刻** `pending.total` ≡ `GET /api/v1/inbox` 的 `counts.total` | `services/home_summary.py` | `tests/test_home_summary.py` 白名单键集 + 新增对拍用例 |
| C2 | P0-2「构成 chip 是死路」 | 首页摘要块「待我处理」的每个构成 chip 跳到 `/inbox?kind=<…>`：修改申请 → `table_change_request,document_change_request`；问题 → `issue`；待审链接 → `link_request`；待复审文档 → `doc_review_due`。**不得**再跳 `/w` | `pages/home/HomeLanding.tsx` | 前端单测：四个 chip 的 `to` 断言 |
| C3 | P0-1 同一件事 | 侧栏徽标的 tooltip 由 3 项变 4 项（补「待复审文档」），数字取同一份 `pending` | `components/HomeNav.tsx` | 现有 `HomeNav.test.tsx` 的 tooltip 用例同步 |
| C4 | P0-2 同一件事 | `/inbox` 的类型筛选以 URL 为唯一来源：读 `?kind=`（逗号分隔或重复参数都接受），切换 chip 时回写；未知 kind 忽略；空 → 全部。**刷新 / 后退 / 分享链接都保持同一视图** | `pages/inbox/InboxPage.tsx` | 前端单测：带 `?kind=issue` 进页即筛好；点 chip 后 URL 变化；非法值回落全部 |
| C5 | 上游 I3 / I4 不放宽 | 仍只回计数：不加工作区 id / 名称 / 条目标题 / 行值；不新增端点；不按工作区维度返回（ADR 0160 I3 原样维持） | 后端 | `test_payload_whitelist_has_no_ids_or_names` 继续通过 |
| C6 | 边界（不做） | 不把 `pending` 拆成 5 档（表 CR / 文档 CR 仍合并为 `change_requests`）；不改 `/inbox` 载荷与 `limit` 语义；不做站内通知 / 推送；不改缓存 TTL 与失效路径 | — | 需求方确认 |
| C7 | 测试与文档 | 后端键集断言、前端 chip 深链、`HomeNav` tooltip、新旧口径对拍四处同步；`docs/CONSTRAINTS.md` 不新增 H 条目（I1 是 ADR 0229 I4 的数字面，只在 ADR 登记） | `tests/`、`frontend/src/**/*.test.tsx` | `make check`（CI） |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | `_workspace_pending` 只映射 3 个桶，`doc_review_due` 整类被丢弃；`total` 手写三项相加 | `src/cndb/plugins/workspaces/services/home_summary.py:75-82`、`:100` | 有条目在 `/inbox` 可见却不进徽标 / 首页 KPI，「同权」（ADR 0229 I4）在数字面上不成立 | C1 |
| 2 | 收件箱总数是 `sum(5 类)` | `src/cndb/plugins/workspaces/services/inbox.py:352`、`:385` | 与影响面 1 直接冲突 | C1 |
| 3 | 首页构成 chip 三个都 `to: '/w'` | `frontend/src/pages/home/HomeLanding.tsx:227-229` | 点「修改申请 2」落到全部工作区列表，还得再找一遍；与 0229「明细入口」意图相反 | C2 |
| 4 | 徽标 tooltip 只列 3 项 | `frontend/src/components/HomeNav.tsx:159` | 与 C1 改后的 4 桶不同步 | C3 |
| 5 | `InboxPage` 的 `active` 是纯 `useState`，不读 URL | `frontend/src/pages/inbox/InboxPage.tsx:186` | 筛选态不可分享 / 刷新丢失，C2 的深链落不住 | C4 |
| 6 | `HomePendingCounts` 类型只有 3 个键 | `frontend/src/api/home.ts:10-15` | 需同步扩展 | C1 / C3 |
| 7 | 白名单键集被断言死 | `tests/test_home_summary.py:266` | 加键必须同轮改断言（否则 CI 红） | C7 |

## 未决问题

- [x] **为什么不把 `/inbox` 的 5 类直接摊成 5 个 chip？** 摘要块是 4 格栅格（`index.css` 的 `.cn-home-summary`），且「修改申请」对用户是一个概念（表 / 文档只是落点不同）；拆成 5 类会让 KPI 行在 1024–1599px 折成两排。合并在 ADR D2 记录。
- [x] **深链参数用哪种写法？** `?kind=issue` 与 `?kind=table_change_request,document_change_request`；重复参数（`?kind=a&kind=b`）也接受，两种都落到同一筛选模型（ADR D3）。
- [x] **要做成 S2 吗？** 是：改 `/home/summary` 的字段白名单，属对外契约变化（AGENTS §3.1）。ADR 评审通过前不写码（H5）。
- [x] **这个不变量要不要进位成 H？** 不进：它是 ADR 0229 I4（同权）在数字面的展开，登记在 ADR 0237 的 I1，避免同一规则两处维护（H27 只要求在跨需求长期生效时才登记）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认卡片（2026-12-07「按建议」；S2 仍需 ADR 评审后才能开工，H5）
