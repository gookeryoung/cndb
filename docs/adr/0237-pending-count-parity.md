# ADR 0237: 待办计数的单一口径与收件箱深层链接

Status: Implemented（2026-12-07 人工确认 D2 / D3 / D5：“按建议开始，直接在 main 上”；全期已落地 `8c1948a2`）
Date: 2026-12-07
Related: `src/cndb/plugins/workspaces/services/home_summary.py`、`src/cndb/plugins/workspaces/services/inbox.py`、`frontend/src/api/home.ts`、`frontend/src/components/HomeNav.tsx`、`frontend/src/pages/home/HomeLanding.tsx`、`frontend/src/pages/inbox/InboxPage.tsx`；上游 ADR 0160（`/home/summary` 聚合与不外泄白名单）、ADR 0229（`collect_pending` 单一入口 / I4 同权）、需求 0233（收件箱页布局，已落地）
需求卡片: `docs/requirements/0237-pending-count-parity.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | P0-1「三处数字互相对不上」 | `_workspace_pending` 增 `doc_review_due`（直接取 `collect_pending().counts['doc_review_due']`），`total` 由 `sum(pending.values())` 派生而不是手写三项相加；`/home/summary` 的 `pending` 变 4 桶 + `total` |
| C2 | P0-2「构成 chip 是死路」 | `HomeLanding` 的 4 个 chip 目标改 `/inbox?kind=…`（修改申请为两类逗号合并）；摘要块总数字整块点击 → `/inbox`（无 kind） |
| C3 | P0-1 同一件事 | `HomeNav` tooltip 改 4 项，文案与 `INBOX_KIND_LABELS` 对齐（「修改申请 / 问题 / 待审链接 / 待复审文档」） |
| C4 | P0-2 同一件事 | `InboxPage` 的筛选态改由 `useSearchParams` 承载（读写 URL）；`?kind=` 支持逗号分隔与重复参数；未知值忽略，空 → 全部 |
| C5 | 上游 I3 / I4 不放宽 | 载荷仍只有计数（4 桶 + total）；`test_payload_whitelist_has_no_ids_or_names` 的口径不变，只多一个数值键 |
| C6 | 边界（不做） | 不拆 5 档、不改 `/inbox` 载荷与 `limit`、不新增端点、不做通知表、缓存 TTL 与失效路径不动 |
| C7 | 测试与文档 | 后端键集断言 + 跨端点对拍、前端 chip 深链与 URL 用例、`HomeNav` tooltip 用例；不新增 H 条目（见 I1） |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

沿用卡片「现状影响面」编号逐条给结论。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | `_workspace_pending` 只返回 `change_requests` / `issues` / `link_requests`，`doc_review_due` 不映射 | `src/cndb/plugins/workspaces/services/home_summary.py:75-82` | 「待复审文档」在收件箱可见但不进徽标 / KPI | 确认 C1 |
| 2 | `pending["total"]` 手写三项相加 | `src/cndb/plugins/workspaces/services/home_summary.py:100` | 新增桶时必然忘记同步（这就是本次漏项的机制） | 确认 C1（改派生） |
| 3 | 收件箱 `counts.total = sum(KINDS)` | `src/cndb/plugins/workspaces/services/inbox.py:352`、`:385` | 两套「总数」定义并存 | 确认 C1 |
| 4 | 首页三个构成 chip 全部 `to: '/w'` | `frontend/src/pages/home/HomeLanding.tsx:227-229` | 点 chip 回到工作区列表，等于放弃明细入口 | 确认 C2 |
| 5 | 徽标 tooltip 只列 3 项 | `frontend/src/components/HomeNav.tsx:159` | 与 C1 改后 4 桶不同步 | 确认 C3 |
| 6 | `InboxPage.active` 为 `useState`，不看 URL | `frontend/src/pages/inbox/InboxPage.tsx:186` | 深链落不住：`/inbox?kind=issue` 目前等价于 `/inbox` | 确认 C4 |
| 7 | `HomePendingCounts` 三键 | `frontend/src/api/home.ts:10-15` | 类型不同步会静默取 `undefined` → 前端显示 0 | 确认 C1 / C3 |
| 8 | 白名单键集被断言死 | `tests/test_home_summary.py:266` | 加键必须同轮改断言 | 确认 C7 |
| 9 | 摘要块第 3 项是 `cn-home-summary-item-static`（不可点容器） | `frontend/src/pages/home/HomeLanding.tsx:222` | 总数字是块里最大的目标却点不动 | 新增 C2（整块 → `/inbox`） |
| 10 | `inboxApi.list` 已支持多 `kind` 参数 | `frontend/src/api/inbox.ts:70-82`、`src/cndb/plugins/workspaces/routers/inbox.py` | 多类型筛选后端零改动 | 排除（无需改 API） |

**核心缺陷（需求要补的）**：同一个「待我处理」在三处载体上有两套集合定义——徽标 / KPI 用 3 桶，收件箱用 5 类，而两者的判定其实同源（`collect_pending`）。漏的不是查询，是**映射层手写的桶表**。

设计目标（不变量）：

- **I1 数字同权**：同一用户、同一时刻、无并发写入、无 `partial` 时，`GET /api/v1/home/summary` 的 `pending.total` 恒等于 `GET /api/v1/inbox` 的 `counts.total`；且 `pending` 的 4 桶之和恒等于该 `total`。这是 ADR 0229 I4（条目集合同权）在数字面的展开，**不新增 H 条目**（H27 只在跨需求长期生效时才要求登记）。
- **I2 不外泄不变**：载荷仍只有计数，不含工作区 id / 名称 / 条目标题 / 行值（ADR 0160 I3 原样）。
- **I3 缓存口径不变**：TTL 20s、key `(user_id, db)`、写路径失效入口均不动；只换载荷内容，不换缓存结构。

## Decision

### 1. 数据模型

无变更（不新增表 / 列 / 迁移）。

### 2. 判定算法（唯一入口）

唯一入口仍是 `inbox.collect_pending(db, workspace, user)`；`home_summary` 只在它之上做**全量求和**：

- `_workspace_pending` 逐键映射 `counts`，四桶为 `change_requests = table_change_request + document_change_request`、`issues`、`link_requests`、`doc_review_due`（前两类的合并口径见 D2）。
- `pending["total"] = sum(pending.values())`，**不再手写三项**——这是本次漏项的根因，改为派生后新增桶不会再漏（D1）。
- 前端不得自行相加：摘要块与徽标都直接读后端字段。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/home/summary` | `pending` 新增 `doc_review_due: int`；`pending.total` 语义改为四项之和（数值变大，键集从 4 变 5） |
| `GET /api/v1/inbox` | 不变 |

### 4. 边界与例外

1. `partial=true` 时（某工作区统计失败）两侧都可能少算，I1 不成立——两侧都各自降级，不互相兜底；前端已分别给出「列表可能不完整」提示，本 ADR 只要求两侧各自如实。
2. 并发写入窗口内（写完未失效缓存）可能存在短暂不一致，与既有 20s TTL 同口径，不为此缩短缓存。
3. 新增的 `pending.change_requests` 仍合并表 / 文档两类：摘要块只有 4 格栅格（D2）。
4. `?kind=` 里的未知值（未来 kind 被下线的旧书签）忽略，不报错、不空白。

### 5. 迁移

无（无 schema 变更，无数据回填；前端 / 后端同轮发布即可，旧前端读不到新键时按 0 显示，不崩）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| API 类型 | `frontend/src/api/home.ts` | `HomePendingCounts` 增 `doc_review_due: number` |
| 侧栏 | `frontend/src/components/HomeNav.tsx` | tooltip 4 项；数字仍取 `pending.total` |
| 首页摘要 | `frontend/src/pages/home/HomeLanding.tsx` | 4 个 chip 改深链（D3）；总数字与标签包一层可点区域 → `/inbox`；`0` 值时 chip 不渲染（沿用「不显示 0 条噪音」） |
| 收件箱 | `frontend/src/pages/inbox/InboxPage.tsx` | 筛选态改 URL 驱动（D4）：`?kind=a,b` → `Set<InboxKind>`；chip 点击改写 URL（`replace`，不污染历史）；「全部」清空参数 |
| 样式 | 无新增类 | 复用 `.cn-home-summary*` 与 0233 的 `.cn-inbox-chip*` |

### 7. 测试清单

**判定层（单测）**：无（判定逻辑未变）。

**接口层**：
- `test_home_summary.py`：键集断言加 `doc_review_due`；空用户载荷同步（`total` 仍 0）；新增「同一 workspace 下构造 1 条待复审文档 → `pending.doc_review_due == 1` 且 `total` 含它」。
- 新增跨端点对拍：同一用户连续调用 `/home/summary` 与 `/inbox`，断言 `pending.total == counts.total`（覆盖「有 5 类混合条目」与「空」两组）。

**迁移 / 备份**：无（无 schema 变更）。

**e2e（前端）**：`critical/inbox.spec.ts` 增 1 例——从首页摘要块点「问题」chip，落到 `/inbox` 且该类型 chip 处于选中态；现有 `inbox-filter` / `/全部/` 文本定位不受影响。

**前端单测**：`HomeLanding.test.tsx`（4 个 chip 的跳转目标、0 值不渲染）、`HomeNav.test.tsx`（tooltip 4 项）、`InboxPage.test.tsx`（`?kind=` 初始化 / 点 chip 回写 / 未知值回落 / 多选高亮）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端四桶 + `total` 派生 + 键集与对拍测试 | 低（纯加法，缓存结构不变） |
| **P1** | 前端类型 / tooltip / 摘要块深链 / 收件箱 URL 驱动 + 单测 | 低（表现层，`?kind=` 无破坏性） |
| **P2** | e2e 补 1 例 + CHANGELOG | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 口径怎么统一 | 以 `collect_pending` 为唯一源，`home_summary` 只做求和；`total` 由桶派生 | 漏项的根因是手写桶表，不是查询（I1） | ① 让收件箱 `total` 去减掉 `doc_review_due`（把明细藏起来迁就数字，方向反了）；② 前端相加（两处口径仍在漂移） | `services/home_summary.py` |
| D2 | 摘要块档数 | 保持 4 档：`change_requests` 合并表 + 文档 CR，另加 `doc_review_due` | `.cn-home-summary` 是 4 格栅格；「修改申请」对用户是一个概念 | 拆成 5 档（1024–1599px 折两排，且与 0233 的 chip 行重复） | `HomeLanding.tsx`、`home_summary.py` |
| D3 | 深链参数格式 | `?kind=a,b`，同时接受重复参数 `?kind=a&kind=b` | 可读、可手写、与 API 的多值语义一致 | ① 走 `?filter=` 自定义编码（多一层编解码）；② 只支持重复参数（复制出来很长，不便于分享） | `InboxPage.tsx` |
| D4 | 筛选态存哪 | URL 为唯一来源（`useSearchParams`），点击用 `replace` | 刷新 / 后退 / 分享 / 转发后视图一致；本地状态与 URL 双写必然漂移 | `useState` + 单向同步（回归漂移） | `InboxPage.tsx` |
| D5 | 摘要块能否整块点 | 能：总数字 + 标签包成链接 → `/inbox`（无 kind）；chip 内部 `stopPropagation` | 块里最大的点击目标是数字，当前它是静态容器 | 保持静态（0233 之前的老问题，块看起来可点其实不可点） | `HomeLanding.tsx` |
| D6 | 是否新增 H 条目 | 不新增：I1 是 ADR 0229 I4 的数字面，登记在本 ADR | 同一规则两处维护会漂移（H27 的登记条件未满足） | 新开 H 条目（需要人工逐条确认，收益仅「更好被发现」） | `docs/CONSTRAINTS.md`（不改） |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：徽标 / KPI / 收件箱三处数字可对拍，「有待办」与「点进去看到几条」不再互相打脸；筛选视图可分享、刷新不丢；首页构成 chip 真正通向明细。
- **负向**：`/home/summary` 契约多一键（外部消费者若有硬编码键集会受影响，仓库内只有 `api/home.ts` 一处）；摘要块由静态容器变容器 + 内链，DOM 多一层。
- **风险与缓解**：旧前端读不到 `doc_review_due` 时按 `0` 显示（不崩，只是少一格）——同轮发布，不做版本协商。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 载荷白名单 | `/home/summary` | 只加计数键，**不**加条目 / id / 名称；明细仍只在 `/inbox` | ADR 0160 D2 / I3（本 ADR 不反转） |
| 计数判定 | `collect_pending` | 唯一入口不变，本 ADR 只补映射完整性 | ADR 0229 C2 |
| 数字同权 | 徽标 / KPI / 收件箱 | 三处恒等（I1） | ADR 0229 I4 的数字面 |
| 收件箱 UI | `/inbox` | chip / 盒 / 行态沿用 0233 口径，本 ADR 只把选中态挪进 URL | 需求 0233 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/workspaces/services/home_summary.py` | `tests/test_home_summary.py`、`tests/test_inbox.py` | 8c1948a2 |
| P1 | 已落地 | `frontend/src/api/home.ts`、`frontend/src/components/HomeNav.tsx`、`frontend/src/pages/home/HomeLanding.tsx`、`frontend/src/pages/inbox/InboxPage.tsx` | `frontend/src/components/HomeNav.test.tsx`、`frontend/src/pages/home/HomeLanding.test.tsx`、`frontend/src/pages/inbox/InboxPage.test.tsx` | 8c1948a2 |
| P2 | 已落地 | `frontend/tests/e2e/critical/inbox.spec.ts` | `frontend/tests/e2e/critical/inbox.spec.ts` | 8c1948a2 |

## 交接（会话结束更新）

- 当前阶段：全期已落地（P0–P2，`8c1948a2`）
- 已完成：P0（四桶 + `total` 派生）、P1（类型 / tooltip / 摘要块深链 / 收件箱 URL 驱动）、P2（e2e 闭环 + CHANGELOG）
- 下一步：无；若后续要拆 5 档或加新 kind，先改本 ADR 的 D2 / C1 再动码
- 已知坑：`tests/test_home_summary.py` 的白名单键集断言是硬门禁，加键必须同轮改；`HomeLanding.test.tsx` 的「三构成」用例已随四桶改写；收件箱 chip 的计数数字与标签同属一个父节点，e2e 的 `Number(textContent)` 才取得到
- 最近一次全绿：`make go` @ 工作区（2026-12-07，后端 4060 例 / 前端 163 文件 2163 例）
