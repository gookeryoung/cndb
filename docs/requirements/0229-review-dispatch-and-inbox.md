# 需求卡片：维护任务的分发与审查（待办收件箱 + 显式指派 + 审查留痕）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0229（S2，方案见 `docs/adr/0229-review-dispatch-and-inbox.md`）
- 来源 / 提出人：用户（针对数据表与文档维护的分发 / 审查环节提出的改进需求）
- 日期：2026-12-07
- 关联 ADR：`docs/adr/0229-review-dispatch-and-inbox.md`（Proposed，待评审）

## 需求原句（逐字）

> 请针对数据表和文档的维护，尤其是新增和修改任务的分发以及审查等方面，给出可行的方案建议。

> 按建议，确认

（第一句是需求本身；第二句确认采纳上一轮给出的方案建议全文，方案要点已逐条落为下方 C1..C16，ADR 不再另立口径。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「新增和修改任务的分发」 | 提供**跨工作区**只读收件箱 `GET /api/v1/inbox` 与工作区级 `GET /{wid}/inbox`，把「待我处理」的明细（不只是计数）一次拉全；载荷只含条目摘要 + 归属理由，不含行数据 | `plugins/workspaces/routers/inbox.py`、`plugins/workspaces/services/inbox.py` | 接口测试：多工作区多表 → 单次请求返回全部可处理条目；响应体断言不含行值 |
| C2 | 「分发」的判定不得另立一套 | 收件箱与待办计数**共用同一查询入口**：把 `home_summary._workspace_pending` 的逐源口径抽成公共函数，`/home/summary` 与 `/inbox` 都调它，禁止两套口径 | `plugins/workspaces/services/home_summary.py`、`services/inbox.py` | 单测：同一用户同一时刻两处数字逐条相等 |
| C3 | 「审查」责任落到人 | 修改申请（表 / 文档）新增可空 `assignee_id`，NULL = 未指派（回退派生规则）；**派生候选责任人**顺序：表 `owner_id` → 表内字段 `owner_id` → 工作区 owner；文档：`created_by_id` → 工作区 owner | `plugins/change_requests/models.py`、`plugins/documents/models.py` | 单测：无指派时 `assignable_users()` 返回派生集合且顺序稳定 |
| C4 | 「审查」分派合法 | 指派目标必须 ∈ 可审者集合（能直编该表 / 该工作区 `EDIT`），否则 400；指派 / 改派仅 owner/editor 与表 owner 可执行 | `plugins/change_requests/services.py` | 接口测试：指派给 viewer → 400；viewer 调指派 → 403 |
| C5 | 「审查」质量：不得自审 | 审批（`merge` / 文档 `merge`）时 `submitted_by_id == 当前用户` 一律 403（`code=self_review_forbidden`）；`close` 仍允许提交人自关 | `plugins/change_requests/services.py`、`plugins/documents/services/change_requests.py` | 单测 + 接口测试：owner 提交后自己 merge → 403 |
| C6 | 「审查」不得出现孤儿 | 任一 `open` 申请在生效时刻必须至少存在一个「可审且非提交人」的用户，否则创建即 400（不允许产生无人可审的申请） | 同上 | 单测：只有提交人一人可审的表 → 创建申请 400 |
| C7 | 「审查」可追溯 | 提交 / 指派 / 改派 / merge / close / reopen 全部写 `core_event`（`change_request.*` / `document_change_request.*`），与既有 `ChangeRequestAction` 双写（后者留给域内时间线） | `core/events.py`、两个 change_requests 服务层 | 单测：每次动作后 `core_event` 有一条对应 action，且业务回滚不牵连事件 |
| C8 | 「审查」不放行过期基准 | `stale=True` 的申请禁止 merge（表侧与文档侧同口径），必须先 `update-base`；行组批量审批沿用 ADR 0005 的 `resolutions` 必填 | `change_requests/services.py` | 单测：stale 申请 merge → 409 |
| C9 | 「审查」带基准落库 | `merge` 接受可选 `If-Match` 行版本（复用 ADR 0140 的 `_rev` / `_etag`），版本不符 → 409 `record_stale`，不落库 | `change_requests/routers/change_requests.py` | 接口测试：拿旧 etag 审批 → 409 |
| C10 | 「文档的维护」责任人 | `Document` 新增可空 `maintainer_id`（NULL → `created_by_id` → 工作区 owner），修改需 editor+ | `plugins/documents/models.py`、`routers/documents.py` | 接口测试：viewer 改 maintainer → 403 |
| C11 | 「文档的维护」复审节律 | `Document` 新增 `review_cycle_days` + `last_reviewed_at`，只产出「待复审」收件箱条目，**不阻断编辑 / 发布** | `plugins/documents/models.py`、`services/inbox.py` | 单测：超期文档进收件箱但保存正文仍 200 |
| C12 | 存量零迁移 | 所有新列可空且带默认；旧数据不迁移、不重算；旧备份缺键按 NULL / 默认还原，备份版本号不变 | `alembic/versions/*`、`services/backup_io.py` | 迁移往返测试 + 旧备份导入测试（H13 / H14 / H74） |
| C13 | 越权与泄露 | 收件箱每条都经既有判定（`resolve_capabilities` / `readable_tables` / 文档可见性），不可读即不出现（不返回 0 计数占位）；不改 H17 / H53 / H64 / H66 任何口径 | `services/inbox.py` | 接口测试：非成员 / 私有工作区 → 条目缺失；隐藏字段名与值均不出现 |
| C14 | 不做通知表 | 本期不新增站内通知表 / 推送；超期提醒只做 `cndb ops tick` 的只读摘要（写 `core_event`），站内通知若要做须另立 ADR 写清唯一产生方 | `cli/ops/tasks/tick.py` | 代码检索：无新建通知表 |
| C15 | 不做第二判定源 | 不引入「审批人白名单」表或独立审批状态机；可审者恒由角色规则派生 | 全部 | 代码检索 + 评审 |
| C16 | 前端可操作 | 新增待办收件箱页（主页 rail 徽标入口）、申请卡片展示责任人 / 优先级 / 期限、不可自审时审批按钮禁用并给原因 | `frontend/src/pages/inbox/`、`pages/changeRequests/`、`pages/documents/`、`components/HomeNav.tsx` | 前端单测 + e2e |

## 现状影响面（已核实，代码为准）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 修改申请只有 `submitted_by_id` / `reviewed_by_id`，无 assignee / priority / due_at | `src/cndb/plugins/change_requests/models.py:38` | 待审队列「人人可见、无人负责」 | C3、C4 |
| 2 | 文档修改申请同构，同样无指派 | `src/cndb/plugins/documents/models.py:282` | 同上（文档侧） | C3 |
| 3 | 待办只有聚合计数，载荷白名单不含条目（ADR 0160 I3） | `src/cndb/plugins/workspaces/services/home_summary.py:124` | 知道「有几条」但不知道「是哪条」 | C1、C2 |
| 4 | `_require_reviewer` 只判角色，**不禁止自审** | `src/cndb/plugins/change_requests/services.py:483` | owner/editor 可自提自批 | C5 |
| 5 | `merge_request` 只写 `ChangeRequestAction`，`core/events.py` 无任何 `change_request.*` 常量 | `services.py:340`、`src/cndb/core/events.py:40` | 统一事件流看不到审批行为 | C7 |
| 6 | `Document` 只有 `created_by_id` / `updated_by_id`，无维护责任人 | `src/cndb/plugins/documents/models.py:84` | 「这篇文档谁维护」无处落 | C10 |
| 7 | `DataField.owner_id` 已存在（ADR 0188） | `src/cndb/plugins/tables/models.py:274` | 派生责任人可直接复用，无需新列 | C3 |
| 8 | 站内通知表曾因「唯一产生方消失」被删 | `src/cndb/alembic/versions/2c3d4e5f6a70_drop_collaborator_and_notification.py` | 通知回潮须单独评审，不能顺手加 | C14 |
| 9 | `home_summary` 已排除「自己提交的 open」 | `services/home_summary.py:88` | 「我的待办」口径雏形，收件箱复用而非重写 | C2 |

## 未决问题

无（P0–P3 范围与边界已在 ADR「决策记录」D1–D13 定稿；站内通知明确不在本期）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-07 用户「按建议，确认」）
