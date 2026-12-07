# ADR 0229: 维护任务的分发与审查（待办收件箱 + 显式指派 + 审查留痕）

Status: Implemented（全期落地，2026-12-07）
Date: 2026-12-07
Related: `src/cndb/plugins/workspaces/services/home_summary.py`、`src/cndb/plugins/workspaces/routers/home.py`、`src/cndb/plugins/change_requests/models.py`、`src/cndb/plugins/change_requests/services.py`、`src/cndb/plugins/change_requests/routers/change_requests.py`、`src/cndb/plugins/change_requests/schemas.py`、`src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/services/change_requests.py`、`src/cndb/plugins/tables/services/core/access.py`、`src/cndb/core/events.py`、`src/cndb/cli/ops/tasks/tick.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`frontend/src/pages/changeRequests/ChangeRequestsPage.tsx`、`frontend/src/pages/documents/DocumentChangeRequestsDrawer.tsx`、`frontend/src/components/HomeNav.tsx`、`frontend/src/App.tsx`
新增（本期创建）：`src/cndb/plugins/workspaces/services/inbox.py`、`src/cndb/plugins/workspaces/routers/inbox.py`、`frontend/src/pages/inbox/`、`frontend/src/api/inbox.ts`
需求卡片: `docs/requirements/0229-review-dispatch-and-inbox.md`（需求原文与约束编号的唯一副本）
上游：ADR 0005（修改申请同行合并与冲突裁决）、ADR 0139 / 0140（软删 + 行版本 `_rev`）、ADR 0160（主页待办聚合）、ADR 0161（工作区权限边界与 `resolve_capabilities` 单一入口）、ADR 0188（字段业务元数据 `DataField.owner_id` 先例）、ADR 0227（跨进程租约范式）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。卡片约束沿用 C1..C16 编号，本表只补「设计怎么落地」。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 分发：跨工作区收件箱 | 新增 `GET /api/v1/inbox`（跨工作区）与 `GET /{wid}/inbox`（工作区级），载荷 `items[] + counts + partial`，条目只含 `kind / workspace_id / table_id / target_id / title / age_hours / reasons[]`（D2 / D3） |
| C2 | 分发：不得两套口径 | 把 `home_summary._workspace_pending` 拆为 `inbox.collect_pending(db, workspace, user)` 单一入口，`/home/summary` 只消费它的 `counts`，`/inbox` 消费它的 `items`（D4） |
| C3 | 责任人派生 | `assignable_users()`（单一入口）：表 `owner_id` → 字段 `owner_id` → 工作区 owner；文档 `created_by_id` → 工作区 owner（D5） |
| C4 | 指派合法性 | 指派目标须 ∈ `assignable_users()`，否则 400 `invalid_assignee`；指派权限 = `_require_reviewer` 同口径 + 表 owner（D6） |
| C5 | 不得自审 | 审批路径前置 `assert_not_self_review()`，命中 403 `self_review_forbidden`；`close` 不受限（D7 / I1） |
| C6 | 不得出现孤儿 | 创建申请时若无「可审且非提交人」用户 → 400 `no_eligible_reviewer`（D8 / I2） |
| C7 | 审查留痕 | `core/events.py` 新增 `ACTION_CHANGE_REQUEST_*` / `ACTION_DOCUMENT_CHANGE_REQUEST_*` 与 `TARGET_CHANGE_REQUEST`；六个动作点写 `record_event`（尽力而为，不牵连业务事务）（D9 / I3） |
| C8 | 过期基准不放行 | 表侧 `merge_request` 前置 `if cr.stale: 409 stale_requires_update_base`（文档侧已有 409 `document_change_request_stale`，对齐文案与 code）（D10） |
| C9 | 审批带基准 | `POST .../{id}/merge` 与 `rows/{row_id}/merge` 接受可选 `If-Match`，复用 ADR 0140 的 `_etag` 口径，失配 409 `record_stale`（D10） |
| C10 | 文档责任人 | `Document.maintainer_id`（可空），解析链 NULL → `created_by_id` → 工作区 owner；写入需 editor+（D11） |
| C11 | 文档复审节律 | `Document.review_cycle_days`（可空 = 不参与）+ `last_reviewed_at`；只产出收件箱 `doc_review_due` 条目，**不进任何写路径判定**（D11 / I5） |
| C12 | 存量零迁移 | 单条幂等迁移补列（全部可空 / 带默认），`downgrade` 逐列 `drop_column`；备份 `fields[]` / `change_requests[]` 增键，旧包缺键按 NULL / `normal` 还原，备份版本号不变（D12） |
| C13 | 越权与泄露 | 收件箱逐工作区复用 `readable_tables` / `get_visible_document_or_404` / `resolve_capabilities`；不可读工作区整块不出现（不返回 0 占位）；不输出字段名与行值（D3 / I4） |
| C14 | 不做通知表 | 不新增通知表；超期摘要由 `cndb ops tick --task inbox.overdue` 写 `core_event`，跨进程去重复用 ADR 0227 的租约（D13） |
| C15 | 不做第二判定源 | 不引入审批人白名单表、不改 `open/merged/closed` 状态机（D13） |
| C16 | 前端 | 收件箱页 `pages/inbox/InboxPage.tsx`（rail 徽标 → `/inbox`）、申请卡片展示责任人 / 优先级 / 期限、审批按钮按 `can_review` 禁用（D14） |

## Context

现状逐条核对（以代码为准），沿用卡片「现状影响面」编号：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 修改申请只有提交人 / 审阅人，无 assignee / priority / due_at | `src/cndb/plugins/change_requests/models.py:38-75` | 待审队列没有责任人概念 | 确认 C3 / C4 |
| 2 | 文档修改申请同构 | `src/cndb/plugins/documents/models.py:282-321` | 文档侧同样无人负责 | 确认 C3 |
| 3 | `/home/summary` 只回计数，白名单明确排除条目与 id（ADR 0160 I3） | `services/home_summary.py:124-150` | 有数字无明细，用户仍需逐表翻 | 确认 C1；**排除**「改 0160 载荷」（新端点承载明细，0160 契约不变） |
| 4 | `_require_reviewer` 只判 `workspace_data_role ∈ {OWNER, EDITOR}` | `change_requests/services.py:483-489` | 自提自批可行 | 确认 C5 |
| 5 | `merge_request` 只写 `ChangeRequestAction`，`core/events.py` 无 `change_request.*` | `services.py:340-417`、`core/events.py:40-53` | 统一事件流看不到审批，跨插件追溯断裂 | 确认 C7 |
| 6 | `Document` 无维护责任人 | `documents/models.py:84-150` | 「谁维护这篇文档」无处落 | 确认 C10 |
| 7 | `DataField.owner_id` 已存在且有校验范式 | `tables/models.py:274-283`、`routers/fields.py:200-209` | 派生责任人可直接复用 | 确认 C3 |
| 8 | 站内通知表因「唯一产生方消失」被删 | `alembic/versions/2c3d4e5f6a70_drop_collaborator_and_notification.py` | 通知类表极易变死表 | 确认 C14（本期不做） |
| 9 | `home_summary` 已排除自己提交的 open | `services/home_summary.py:88-99` | 「待我处理」口径雏形 | 确认 C2（抽公共入口，不重写） |
| 10 | 文档侧 stale merge 已有 409 且带 code | `documents/services/change_requests.py:371-375` | 表侧缺同口径 | 确认 C8（对齐而非新造） |

**核心缺陷（需求要补的）**：现有协作模型只有「谁能审」（角色）与「谁提交了」（作者），**没有「谁该审、审没审、什么时候必须审」**；`/home/summary` 只给计数不给明细，`core_event` 不记审批 —— 于是待办无人认领、审查无法追责、跨插件审计看不到审批动作。

设计目标（不变量）：

- **I1 不可自审**：审批（merge / 通过）时 `submitted_by_id == actor` 必须 403 且不落库；`close`（提交人自关）不受此限。
- **I2 无孤儿申请**：任一 `open` 申请在其创建时刻必须存在至少一个「可审且非提交人」用户，否则拒绝创建（400）。
- **I3 审批留痕统一**：提交 / 指派 / 改派 / merge / close / reopen 六个动作在 `core_event` 中各留一条（`actor` + `target` + `summary`），事件写入失败不得影响业务结果。
- **I4 收件箱同权不外泄**：条目集合恒等于「该用户在既有判定下本来就能处理的对象」；不可读工作区 / 表 / 文档不出现（不返回 0 计数占位）；载荷不含字段名与行值。
- **I5 复审不阻断**：`review_cycle_days` 只影响收件箱「待复审」条目，不参与任何读写 / 发布 / 可见性判定。

> I1–I5 已登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)：**H87–H91**（来源写 `ADR 0229 I#`，人工确认 2026-12-07）。本 ADR 作废删除前先迁移这 5 条。

## Decision

### 1. 数据模型

全部为可空列 / 带默认值，存量零迁移（H13）：

| 表 | 新增列 | 语义 |
|---|---|---|
| `change_requests_changerequest` | `assignee_id`（FK user, `ON DELETE SET NULL`）、`assigned_by_id`、`assigned_at`、`priority`（`str(8)`，默认 `normal`，枚举 `low/normal/high`）、`due_at`（可空） | `assignee_id IS NULL` = 未指派，回退派生规则 |
| `documents_changerequest` | 同上五列 | 同口径 |
| `documents_document` | `maintainer_id`（FK user, `ON DELETE SET NULL`）、`review_cycle_days`（`int`，可空）、`last_reviewed_at`（可空） | 责任人 + 复审节律 |

- 不新增表；不新增唯一约束（同一申请只有一列 `assignee_id`，天然单值）。
- `priority` 复用现有 `String` 列范式（与 `status` 同级），不引入 DB 枚举（SQLite 上 enum 迁移成本高于收益）。

### 2. 判定算法（唯一入口）

三个函数，全部落在服务层，路由与前端只消费结果：

1. `inbox.collect_pending(db, workspace, user) -> {"counts": {...}, "items": [...]}`（`plugins/workspaces/services/inbox.py`）
   - 由 `home_summary._workspace_pending` 原地抽取；`/home/summary` 取 `counts`，`/inbox` 取 `items`（C2）。
   - 四个来源：表修改申请、文档修改申请、问题清单、链接审批；每源复用既有判定（`readable_tables` / `can_write_directly` / 文档可见性 / `resolve_capabilities`）。
2. `change_requests.services.assignable_users(db, table) -> list[User]`（表侧）/ `documents.services.change_requests.assignable_users(db, workspace_id, doc) -> list[User]`（文档侧）
   - 顺序：表 `owner_id` → 表内 `DataField.owner_id`（去重、仅活跃字段）→ 工作区 owner；文档 `created_by_id` → 工作区 owner。
   - **只做候选排序，不做放行**：最终能否审仍由 `_require_reviewer` 判定（H64 不放宽）。
3. `change_requests.services.assert_not_self_review(cr, user) -> None`：`submitted_by_id == user.id` → 403 `self_review_forbidden`（I1）。
   - 调用点：`merge_request`、`merge_row_requests`、文档侧 `merge_request`。`close_request` 不调用。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/inbox` | 新增。跨工作区待办明细；查询参 `kind`（可重复）/ `limit`（默认 100，上限 200） |
| `GET /{wid}/inbox` | 新增。工作区级同口径 |
| `GET /api/v1/home/summary` | **不变**（继续只回计数，ADR 0160 I3 维持） |
| `POST /{wid}/tables/{tid}/change-requests` | 新增可选 `priority` / `due_at`；无人可审 → 400 `no_eligible_reviewer` |
| `POST /{wid}/tables/{tid}/change-requests/{id}/assign` | 新增。体 `{assignee_id: int \| null, note?: str}`；权限 = owner/editor 或表 owner；目标不在 `assignable_users` → 400 |
| `POST /{wid}/document-change-requests/{id}/assign` | 新增。同口径 |
| `POST .../{id}/merge`、`POST .../rows/{row_id}/merge` | 新增可选 `If-Match`；`stale=true` → 409 `stale_requires_update_base`；自审 → 403 `self_review_forbidden` |
| `PATCH /{wid}/documents/{doc_id}` | 新增可写 `maintainer_id` / `review_cycle_days`（editor+）；`last_reviewed_at` 由「标记已复审」动作写 |
| `POST /{wid}/documents/{doc_id}/mark-reviewed` | 新增。写 `last_reviewed_at = now()`，需 editor+ 或 maintainer 本人 |

响应字段（`/inbox`）：

```json
{
  "items": [
    {
      "kind": "table_change_request",
      "workspace_id": 3,
      "table_id": 12,
      "target_id": 88,
      "title": "修改行 #1024",
      "status": "open",
      "stale": false,
      "assignee_id": null,
      "priority": "normal",
      "due_at": null,
      "age_hours": 31.5,
      "reasons": ["table_owner", "ws_owner"]
    }
  ],
  "counts": {"table_change_request": 3, "document_change_request": 1, "issue": 7, "link_request": 0, "doc_review_due": 2, "total": 13},
  "partial": false
}
```

`kind` 枚举：`table_change_request` / `document_change_request` / `issue` / `link_request` / `doc_review_due`。

### 4. 边界与例外

1. **自审唯一例外**：提交人可 `close` 自己的申请（撤回语义），但不可 `merge`；`reopen` 需 owner/editor，提交人不可自行重开。
2. **可审者集合为空**（只有提交人具备审批权）→ 创建即 400；已有存量申请出现该情形时收件箱不显示为「待我处理」，`/home/summary` 计数同步不增加（两处同源，C2 保证一致）。
3. **指派给已失去权限的人**：读取时校验 `assignee_id ∈ assignable_users()`；不在集合内按「未指派」处理并回退派生规则（不报错、不改库），避免成员降级后申请永久卡死。
4. **`due_at` 只做展示与超期摘要**：不阻断审批、不自动升级优先级。
5. **`doc_review_due`**：`review_cycle_days IS NULL` 的文档永不进该队列；`last_reviewed_at IS NULL` 按文档 `updated_at` 起算。
6. **`/inbox` 分页**：按 `age_hours` 降序、`kind` 次序固定；超过 `limit` 时 `counts` 仍是全量计数（分页不影响计数）。

### 5. 迁移

单条 alembic 迁移（`add_review_dispatch_columns`）：

- 六张表的列增量（见 §1）；`op.add_column` 逐列执行，`server_default` 仅用于 `priority`（`'normal'`）。
- `downgrade` 逐列 `op.drop_column`（SQLite 走 `batch_alter_table`，与 ADR 0211 的 drop 迁移同范式，H75）。
- 幂等：执行前 `sa.inspect(op.get_bind()).get_columns()` 判断列是否存在（与 ADR 0188 `a7b8c9d0e1f2` 同范式）。
- 备份：`workspace_backup` 的 `change_requests[]` / `documents_change_requests[]` / `documents[]` 各增键；`backup_io` 导入时缺键按 NULL / `normal` 还原；**备份版本号不变**（旧程序按缺键容忍，H74）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 页面 | `frontend/src/pages/inbox/InboxPage.tsx`（新）、`inboxFilters.ts`（新） | 收件箱列表：按 kind 分组的段控 + 条目行（标题 / 归属理由 / 等待时长 / 责任人）+ 「去处理」跳转 |
| 入口 | `frontend/src/components/HomeNav.tsx` | 现有「待我处理」徽标点击进 `/inbox`（当前只展开计数） |
| 路由 | `frontend/src/App.tsx` | 注册 `/inbox` |
| API | `frontend/src/api/inbox.ts`（新） | `fetchInbox()` / `fetchWorkspaceInbox()`，类型与后端对齐 |
| 申请卡片 | `frontend/src/pages/changeRequests/ChangeRequestCard.tsx`、`ChangeRequestsPage.tsx` | 责任人 / 优先级 / 期限展示；指派下拉（选项来自 `assignable_users`）；`can_review=false` 时审批按钮禁用并给原因文案 |
| 文档侧 | `frontend/src/pages/documents/DocumentChangeRequestsDrawer.tsx`、`DocumentEditorPage.tsx` | 同口径；文档设置区加「维护人 / 复审周期」与「标记已复审」 |
| 样式 | `frontend/src/index.css` | 复用既有 `cn-*` token，不新增裸值（H29 / H30） |

### 7. 测试清单

**判定层（单测）**

- `assignable_users`：表 owner 优先、字段 owner 去重、回退工作区 owner；空集场景。
- `assert_not_self_review`：提交人 merge → 403；他人 merge → 放行；`close` 不受限。
- `collect_pending`：四种来源计数与条目一一对应；`/home/summary` 与 `/inbox` 数字逐条相等（C2）。
- `doc_review_due`：`review_cycle_days IS NULL` 不入队；超期入队；`mark-reviewed` 后出队。
- `core_event`：六个动作各留一条，业务回滚不影响事件（I3）。

**接口层**

- `GET /api/v1/inbox`：多工作区多表聚合；非成员 / 私有工作区条目不出现；载荷不含行值。
- `POST .../assign`：指派 viewer → 400；viewer 调指派 → 403；指派给已降级成员 → 按未指派处理。
- `POST .../merge`：自审 403；stale 409；`If-Match` 失配 409；正常路径仍 200。
- `POST .../change-requests`：无可审者 → 400 `no_eligible_reviewer`。
- `PATCH /documents/{id}`：viewer 改 `maintainer_id` → 403；`mark-reviewed` 权限口径。

**迁移 / 备份**

- 迁移 upgrade → downgrade → upgrade 幂等（H13 / H75）。
- 新备份含新键；旧备份（缺键）导入后列值为 NULL / `normal`，版本号不变（H14 / H74）。
- 新增列的存量数据不受影响（存量零迁移）。

**e2e（前端）**

- `frontend/tests/e2e/critical/inbox.spec.ts`：提交申请 → 收件箱出现 → 指派 → 处理 → 收件箱消失。
- 自审场景：owner 提交后审批按钮禁用（断言文案与禁用态）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `collect_pending` 抽取 + `GET /api/v1/inbox` + 收件箱页（零迁移，先让「有哪些活」可见） | 低（纯读，判定全复用） |
| **P1** | 迁移补列 + `assignable_users` + 指派端点 + 不可自审 + `core_event` 双写 | 中（触碰审批写路径，需 H12 分层测试齐全） |
| **P2** | `Document.maintainer_id` / `review_cycle_days` + 待复审队列 + `ops tick --task inbox.overdue` 超期摘要 | 中（新队列 + 后台任务去重） |
| **P3** | 前端指派控件 / 优先级 / 期限 / 自审禁用全量铺开 + e2e | 低 |

站内通知（真推送）**不在本期**，若需要另立 ADR（C14 / D13）。

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案选型 | 分三块补齐：明细收件箱（P0）+ 显式指派与不可自审（P1）+ 文档维护责任人（P2）；不引入独立审批引擎 | 现状已有双轨制写入、冲突裁决、待办计数三块底座，缺的是「责任落到人」与「明细可见」 | ① 独立审批流引擎（状态机重写，牵动 ADR 0005 / H35 / H48）② 直接加站内通知表（历史已因唯一产生方消失被删，`2c3d4e5f6a70`） | 全部 |
| D2 | 明细放在哪 | 新端点 `/api/v1/inbox` 与 `/{wid}/inbox`，**不改** `/home/summary` 载荷 | 0160 的白名单（I3 不外泄 id / 标题）是主页首屏契约，改动会破坏既有测试与缓存口径 | 扩展 `/home/summary` 返回 items（破坏 0160 I3，且主页首屏变重） | `routers/inbox.py` |
| D3 | 收件箱载荷字段 | 只给 `kind / workspace_id / table_id / target_id / title / status / stale / assignee_id / priority / due_at / age_hours / reasons[]` | 需要跳转与判断「为什么是我的」，但不需要行数据；`reasons[]` 让分派可解释 | 返回行快照 / 字段名（破 H17 / H53 隐藏裁剪） | `services/inbox.py` |
| D4 | 口径唯一 | `collect_pending` 为唯一入口，`/home/summary` 与 `/inbox` 共用 | 两处数字必须逐条相等，否则用户看到「有 5 条」但列表 3 条 | 各写一套 SQL（历史教训：口径分散在三个插件） | `services/home_summary.py`、`services/inbox.py` |
| D5 | 责任人来源 | 派生：表 owner → 字段 owner → 工作区 owner；文档 created_by → 工作区 owner | `DataField.owner_id` 已存在（ADR 0188），无需新表；派生保证「永远有人可审」 | 独立「责任人」表（多一个判定源，H51 / H64 风险） | `change_requests/services.py`、`documents/services/change_requests.py` |
| D6 | 指派权限 | owner/editor（`_require_reviewer` 同口径）+ 表 owner；目标须 ∈ `assignable_users` | 与审批权同源，避免「能派不能审」 | 允许任意成员指派（越权分发） | `routers/change_requests.py` |
| D7 | 不可自审范围 | 仅 `merge`（含行组批量）禁止；`close` 允许提交人 | 撤回自己的申请是正当行为；自批则是职责冲突 | 全禁（提交人无法撤回自己的申请） | `services.py`、`documents/services/change_requests.py` |
| D8 | 无孤儿申请 | 创建时若无「可审且非提交人」用户 → 400 | 宁可当场拒绝，也不产生永远无人能审的申请 | 允许创建 + 收件箱不显示（产生静默积压） | `services.py` |
| D9 | 审查留痕载体 | `core_event` 双写（保留 `ChangeRequestAction` 给域内时间线） | `core_event` 是跨插件唯一审计流；`Action` 表已存在不宜废弃 | 只写 `Action`（跨插件不可见） | `core/events.py` |
| D10 | 过期基准与并发 | 表侧补 stale 409 与可选 `If-Match`，口径对齐文档侧与 ADR 0140 | 两侧行为必须一致，否则审批人踩不同坑 | 新造审批专用版本号（重复实现 `_rev`） | `services.py`、`routers/change_requests.py` |
| D11 | 文档维护责任人 | `maintainer_id` + `review_cycle_days` + `last_reviewed_at`，解析链 NULL → `created_by_id` → 工作区 owner | 与表侧对称；复审只产队列条目 | 新增「文档责任人」表（同 D5 理由） | `documents/models.py` |
| D12 | 迁移与备份 | 单条幂等迁移、全可空列、备份增键且版本号不变 | H13 / H14 / H74 口径 | 升备份版本号（旧程序无法读新包） | `alembic/versions/`、`backup_io.py` |
| D13 | 提醒与边界 | 不做通知表；超期只做 `ops tick` 摘要写 `core_event`；不改状态机、不引白名单 | 通知表极易变死表；状态机改动牵动 ADR 0005 / H35 / H48 | 站内通知 / 邮件推送（另立 ADR） | `cli/ops/tasks/tick.py` |
| D14 | 前端入口 | 主页 rail 徽标 → `/inbox`；申请卡片就地指派与禁用审批 | 复用既有入口，不新增一级导航 | 新增一级导航项（信息架构膨胀） | `frontend/src/pages/inbox/`、`HomeNav.tsx` |

## Consequences

- **正向**：待办从「计数」变成「可操作明细」；责任落到具体人；审批动作进入统一审计流；文档与表两侧口径一致；不可自审消除职责冲突。
- **负向**：新增两条读路径与六列模型，`/inbox` 需逐工作区聚合（沿用 0160 的 20s 缓存与 `partial` 降级）；审批写路径新增两个前置校验，存量测试需补自审用例。
- **风险与缓解**：多工作区聚合的 N+1 → 复用 0160 的逐工作区单查询 + 缓存；指派后成员降级导致卡死 → 读取时回退派生规则（§4.3）；`core_event` 写入失败 → 尽力而为，不影响业务（I3）。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 审批权判定 | `_require_reviewer` / `resolve_capabilities` | 不变，只在其上增加「不可自审」前置 | ADR 0161（H64） |
| 冲突裁决 | `resolutions` / `detect_row_conflicts` | 不变，收件箱跳转到既有冲突处理页 | ADR 0005 |
| 待办计数 | `/home/summary` | 契约不变，内部改调 `collect_pending` | ADR 0160 |
| 并发基准 | `_rev` / `_etag` / `If-Match` | 复用，审批路径接入 | ADR 0140（H48） |
| 后台任务去重 | 跨进程租约 | 复用 | ADR 0227（H85） |
| 字段责任人 | `DataField.owner_id` | 复用为派生来源 | ADR 0188 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/workspaces/services/inbox.py`、`src/cndb/plugins/workspaces/routers/inbox.py`、`frontend/src/pages/inbox/InboxPage.tsx` | `tests/test_inbox.py`（21 例）、`frontend/src/pages/inbox/InboxPage.test.tsx`（11 例） | `8f83c425` |
| P1 | 已落地 | `src/cndb/plugins/change_requests/models.py`、`src/cndb/plugins/change_requests/services.py`、`src/cndb/plugins/change_requests/schemas.py`、`src/cndb/core/events.py`、`src/cndb/alembic/versions/d4964118e486_add_review_dispatch_columns.py` | `tests/test_review_dispatch.py`（23 例）、`tests/test_migration_review_dispatch.py`（3 例） | `8f83c425` |
| P2 | 已落地 | `src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/services/change_requests.py`、`src/cndb/cli/ops/tasks/tick.py` | `tests/test_review_dispatch.py`、`tests/test_inbox.py` | `8f83c425` |
| P3 | 已落地 | `frontend/src/pages/changeRequests/ChangeRequestDetailPage.tsx`、`frontend/src/components/HomeNav.tsx`、`frontend/src/App.tsx`、`frontend/src/api/inbox.ts`、`frontend/src/api/changeRequests.ts` | `frontend/src/pages/inbox/InboxPage.test.tsx`、`frontend/tests/e2e/critical/inbox.spec.ts` | `8f83c425` |

## 交接（会话结束更新）

- 当前阶段：全期落地（P0 / P1 / P2 / P3 已落地）
- 已完成：P0 `collect_pending` 抽取（`/home/summary` 与 `/inbox` 同源，C2 已由 `test_inbox.py` 逐条对拍）+ `GET /api/v1/inbox` / `GET /{wid}/inbox` + 收件箱页；P1 迁移补列（revision `d4964118e486`）+ `assignable_users` / `assignable_reasons` / `assign_request` / 不可自审 / `core_event` 六动作留痕；P2 `Document.maintainer_id` / `review_cycle_days` / `last_reviewed_at` + 待复审队列 + `ops tick --task inbox.overdue` 超期摘要；P3 收件箱页 + rail 徽标改挂 `/inbox` + 详情页自审禁用与指派信息
- 下一步：人工确认 `Status` 是否改 `Implemented`；e2e（`frontend/tests/e2e/critical/inbox.spec.ts`）由 CI 跑
- 已知坑：① `/home/summary` 载荷**未扩张**（ADR 0160 I3 维持），计数改为消费 `inbox.collect_pending`；② `_require_reviewer` 仍是唯一放行口，`assignable_users` 只排序不做放行（H64）；③ 文档侧「可见性优先于审批资格」——他人草稿上的申请不进收件箱（实测构造：owner 建草稿、editor 提交，editor 收件箱不出现）；④ `assignable_users` 末尾追加了「全部 owner/editor」兜底，否则「能审但三种归属都不命中」的人无法被指派；⑤ `doc_review_due` 的周期只能经 `PATCH /documents/{id}` 设置（创建端点不接该字段）；⑥ 新增迁移 `d4964118e486` 在 `cov-changed` 中被显式豁免行覆盖（alembic 经 `exec_module` 加载，coverage 记录不到），与既有全部迁移同口径
- 最近一次全绿：`make check-fast`（total 6.75s）+ `make cov-changed`（16 files ≥95%）+ `make test` exit 0（8906 passed / 17 skipped）+ `npm run check` @ 本轮（2026-12-07）
- 备份往返（C12 / H14）：`documents[]` 带 `maintainer_username` / `review_cycle_days` / `last_reviewed_at`；`doc_change_requests[]` 带 `assignee_username` / `priority` / `due_at`；**`change_requests[]` 整表进备份**（此前从未进过，属既有缺口）。用户名而非 id（跨库必悬空）；行引用按 `old_row_id_map` 重绑；旧包缺键按 NULL / normal 还原；v8 降采样出口剔除新键；**不重放 core_event**。测试 `tests/test_backup_dispatch_fields.py`
- 演示数据（需求 0232）：`examples/datasets/工作区-协作演练/` + `src/cndb/cli/seed/reviews.py`。seed 后 admin 收件箱 **12 条**（表申请 4 / 文档申请 1 / 问题 5 / 链接审批 1 / 待复审 1），把 I1（不可自审）、归属理由三档、超期、待复审、冲突、终态留痕全部变成可演示数据；`tests/test_seed_reviews.py` 13 例钉住演示矩阵。**新增工作区必须同步更新 `scripts/build_demo_packs.py` 的 `SCENARIOS`**，否则帮助页导出的包仍无分发数据
