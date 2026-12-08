# ADR 0239: 团队「迁入工作区」（既有工作区改归属，不复制数据）

Status: Implemented（2026-12-08 人工确认「按建议，确认」；P0-P2 全部落地）
Date: 2026-12-08
Related: `src/cndb/plugins/workspaces/routers/workspaces.py`、`src/cndb/plugins/workspaces/routers/teams.py`、`src/cndb/plugins/workspaces/routers/deps.py`、`src/cndb/plugins/workspaces/permissions.py`、`src/cndb/plugins/workspaces/services/teams.py`、`src/cndb/plugins/workspaces/services/workspace_import.py`、`src/cndb/plugins/workspaces/schemas/models.py`、`src/cndb/core/events.py`、`frontend/src/pages/team/TeamPage.tsx`、`frontend/src/pages/team/TeamSections.tsx`、`frontend/src/api/teams.ts`
新增（本期拟创建）：`src/cndb/plugins/workspaces/services/team_import.py`、`frontend/src/components/ImportWorkspaceToTeamModal.tsx`
需求卡片: `docs/requirements/0239-team-workspace-import.md`（需求原文与约束编号的唯一副本）
上游：ADR 0153（团队层 + `Workspace.team_id` 单值归属 + 团队不进备份）、ADR 0161（团队归属变更仅 owner，`DELETE_WORKSPACE`）、ADR 0047（403 文案单一出口）、ADR 0075（工作区归档导入，与本期**边界不同**）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C10。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「迁入工作区」 | 只改 `Workspace.team_id` 一列（加 `updated_at`）；工作区 `id` 与全部子表（表 / 视图 / 行 / 文档 / 版本 / 附件 / 成员 / 链接）原样不动（D1） |
| C2 | 「团队除了新建工作区外…增加『迁入工作区』的操作」 | 三处入口与「新建工作区」并列同级；共用 `ImportWorkspaceToTeamModal`（D5） |
| C3 | 「把其他团队或者个人的工作区」 | `GET /v1/teams/{tid}/imports/candidates` 只列「本人为 owner 且不属于本团队」的工作区（D2） |
| C4 | 「迁移进来」 | `POST /v1/teams/{tid}/imports/workspaces`（`{workspace_id}`）；已在目标团队 → 400（D2） |
| C5 | （权限同口径） | 双条件：目标团队 `owner`/`admin`（`require_team_role(ADMIN)`）+ 源工作区 `DELETE_WORKSPACE` 能力位；落库复用 `update_workspace` 的既有校验序列（抽为服务函数，D3） |
| C6 | （团队策略不失控） | `ensure_modules_allowed(policy, ws.modules)` → 400；`default_storage_quota_bytes` 不参与迁入（D4） |
| C7 | （可见范围说清） | 预检 `GET /v1/teams/{tid}/imports/preview?workspace_id=` 回「迁入后团队成员可见来源」；确认后写 `team.workspace_import` 事件（D4 / I3） |
| C8 | （缓存一致性） | 复用 `_invalidate_team_caches` + `invalidate_workspace_list_cache` + 检索缓存 + 主页摘要（D6） |
| C9 | （存量与备份） | 无 schema 变更、无迁移；归档备份仍不带团队（ADR 0153 D7 原文不变，I5） |
| C10 | （边界） | 不做跨主体「申请-批准」握手流；403 文案给出正确处置路径（D3 / 边界 §4.3） |

决策结论只在「决策记录」写一次；本节不重复。

## Context（现状核实）

| # | 现状 | 位置 | 对本设计的影响 |
|---|---|---|---|
| 1 | 工作区归属已是单列 `Workspace.team_id`（可空，`ON DELETE SET NULL`） | `src/cndb/plugins/workspaces/models.py`（`Workspace.team_id`） | 「迁入」= 改一列，无需新表 / 迁移 |
| 2 | `PATCH /workspaces/{wid}` 已支持 `team_id` 挂载 / 解绑，且已含：`DELETE_WORKSPACE` 能力位、目标团队成员校验、`allowed_modules` 校验 | `src/cndb/plugins/workspaces/routers/workspaces.py:434` | 迁入**不得**另写一套判定，抽出同一函数复用（D3） |
| 3 | 归属变更门控为 `DELETE_WORKSPACE`（owner-only），团队管理员不可改他人工作区归属 | `src/cndb/plugins/workspaces/routers/workspaces.py:455-475`、ADR 0161 D3 | 决定 C5 的第二条条件与 D3 的否决理由 |
| 4 | 团队页有三处「新建工作区」入口（头部 / 工作区分区页头 / 分区空态） | `frontend/src/pages/team/TeamSections.tsx:97`、`:166`、`:521` | 「迁入工作区」在这三处并列 |
| 5 | 团队页所有 query 失效集中在 `TeamPage.invalidateTeam()` | `frontend/src/pages/team/TeamPage.tsx:85` | 迁入 mutation 挂同一处 |
| 6 | `ensure_modules_allowed` 的 docstring 已写「新建 / 迁入」但只有创建路径调用 | `src/cndb/plugins/workspaces/services/teams.py:151` | 迁入补上真实调用点 |
| 7 | 工作区归档导入（`workspace_import.py`）默认**不挂团队** | `src/cndb/plugins/workspaces/services/workspace_import.py` | 与本期正交：导入产生新工作区，迁入改既有工作区 |
| 8 | 团队管理员有管理面无数据面（H49） | `src/cndb/plugins/workspaces/permissions.py:222` | 迁入后团队管理员仍读不到数据（I2） |

**核心缺陷（需求要补的）**：团队只能「从零新建」工作区，既有工作区想收进团队必须由 owner 逐个进设置页改「所属团队」下拉——入口藏在单工作区设置里，团队侧没有任何「收进来」的动作，多工作区整理时不可达也无提示。

设计目标（不变量）：

- **I1 迁入即改归属**：迁入只改变 `Workspace.team_id`；工作区 id、成员行、表 / 文档 / 版本 / 附件、配额、`visibility`、`allow_edit`、`modules` 一律不变（`updated_at` 除外）。
- **I2 权限不放大**：迁入不新增工作区成员、不授予团队管理员数据面；团队成员可见性仍完全由 `resolve_capabilities` 与既有 `visibility` / 团队策略决定（H49 / H50 口径不变）。
- **I3 双主体同意**：一次迁入必须同时具备「目标团队管理面」（`team_owner` / `team_admin`）与「源工作区所有者」（`DELETE_WORKSPACE`）；缺任一侧 403，不允许任一方单方面改变归属。
- **I4 团队策略可拦住但不静默改写**：`allowed_modules` 越界直接 400 并列出模块名，不自动裁剪工作区模块；配额默认值只对新工作区生效。
- **I5 存量不变**：无 schema 变更、无数据迁移；不调用迁入时行为与升级前逐条一致（H13 / H14 不触发）。

> I2 / I3 与既有 H49 / H50 同轴（团队层天花板 + 权限可归因），本 ADR 不新增 H 条目，只登记（H27 仅要求跨需求**新增**规则进位）。

## Decision

### 1. 数据模型

无变更。复用 `Workspace.team_id`（单值可空，ADR 0153 D3 / I7 不变）；不建 `workspace_team` 关联表，不建导入任务表。

### 2. 判定算法（唯一入口）

新增 `services/team_import.py`，全站唯一迁入判定与落库入口：

```python
def import_candidates(db, team, user) -> list[Workspace]:
    """本人为 owner 且 team_id != team.id 的工作区（按 updated_at 倒序）。"""

def preview_import(db, team, workspace, user) -> ImportPreview:
    """预检：权限 + 策略 + 迁入后团队成员可见来源（只读，不写库）。"""

def import_workspace_into_team(db, team, workspace, user) -> ImportResult:
    """执行迁入：双条件校验 → ensure_modules_allowed → 改 team_id → 事件 → 提交。"""
```

- 判定复用既有函数，不重写：`require_team_role(db, team, user, TeamRole.ADMIN)`、
  `require_capability(WorkspaceCapability.DELETE_WORKSPACE, db, workspace, user, requirement=...)`、
  `ensure_modules_allowed(team_policy_for(team), ws.modules)`。
- 「迁入后可见来源」由 `resolve_capabilities` 决定，但**只看可见性 / 策略路径**（不查成员行，避免把
  「用户自己在源工作区的成员角色」误当成「团队成员可读」的理由）：

| 工作区 `visibility` | 团队策略 `default_workspace_role` | 团队成员（非工作区成员）迁入后 | `sources.data` |
|---|---|---|---|
| `public` | 任意 | `viewer` 只读 | `workspace_public` |
| `member` | `none`（默认） | 无数据面（读 404） | — |
| `member` | `viewer` / `editor` | 按策略 | `team_default:<role>` |
| `private` | 任意 | 无数据面（仅 owner） | — |

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/teams/{tid}/imports/candidates?q=` | 新增：候选工作区（`{id, name, visibility, modules, team, updated_at, member_count}`）；非团队成员 404 |
| `GET /api/v1/teams/{tid}/imports/preview?workspace_id=` | 新增：预检（只读），回 `{workspace, source_team, target_team, modules_blocked[], effective_read:{role, source}, warnings[]}` |
| `POST /api/v1/teams/{tid}/imports/workspaces` | 新增：执行迁入（`{workspace_id}`），201 → `{workspace, source_team, target_team, effective_read, imported_at}` |
| `PATCH /api/v1/workspaces/{wid}` | 不变（`team_id` 仍可改，内部改为调用同一服务函数，对外契约零变化） |

### 4. 边界与例外

1. **已在目标团队**：400「该工作区已属于此团队」，不产生事件、不改 `updated_at`。
2. **个人工作区自身就是目标**：不适用（个人无团队成员身份）。
3. **跨主体（源工作区 owner 不是调用者）**：403，文案按 ADR 0047 模板给出两条路径——「由源工作区所有者自行迁入」或「先转让所有权（`POST /workspaces/{wid}/owner`）」。不做申请-批准握手流（C10 边界，需要时另立 ADR，对齐 ADR 0154 范式）。
4. **目标团队策略拦模块**：400，`detail` 列出被拦模块中文名，不裁剪、不静默改 `modules`。
5. **源团队**：不需要源团队管理员同意——个人 / 团队的归属由工作区 owner 决定（ADR 0161 D3）；事件里记录源团队名便于追溯。
6. **工作区链接（ADR 0154）**：迁入不影响既有链接与团队数据授权（`WorkspaceTeamAccess` 按团队匹配，与被授团队的归属无关）。

### 5. 迁移

无（无 schema 变更，无数据回填）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| API 封装 | `frontend/src/api/teams.ts` | 新增 `importCandidates` / `importPreview` / `importWorkspace` |
| 弹窗 | `frontend/src/components/ImportWorkspaceToTeamModal.tsx`（新） | 搜索 + 单选候选 → 预检（显示模块拦截、迁入后可见范围、警告）→ 确认；防重复提交 |
| 团队页 | `frontend/src/pages/team/TeamPage.tsx` | 新增 `importOpen` 状态 + mutation；成功后调 `invalidateTeam()` |
| 团队页分区 | `frontend/src/pages/team/TeamSections.tsx` | 三处「新建工作区」旁加「迁入工作区」按钮（`data-testid`：`team-header-import-workspace` / `team-import-workspace` / `team-overview-import-workspace`） |
| 空态文案 | 同上 | 空态由「该团队还没有工作区」改为「还没有工作区」+ 两个并列动作（新建 / 迁入） |
| 帮助文案 | `frontend/src/pages/help/content/quickStart.tsx` | 团队工作区一节补「迁入既有工作区」一句与边界说明（不做跨主体） |

### 7. 测试清单

**服务层单测**（`tests/test_team_workspace_import.py`）：候选筛选（owner-only / 排除目标团队 / 跨团队归属）、
预检可见来源四档矩阵、`allowed_modules` 拦截、已在目标团队 400、双条件 403 四组合。

**接口层**（同上）：个人 → 团队、团队 A → 团队 B、`?q=` 搜索、非团队成员 404、迁入后
`GET /workspaces?team_id=` 与 `GET /teams/{tid}/workspaces` 一致（缓存失效）。

**回归**：`tests/test_teams_api.py::test_move_workspace_into_team_and_out` 语义不变（PATCH 路径）；
`tests/test_workspace_backup_team.py` 不改（备份仍不带团队）。

**前端单测**：三处入口打开同一弹窗；预检警告渲染；成功 toast + `workspaces` query 失效。

**e2e**：团队页「迁入工作区」→ 选个人工作区 → 确认 → 团队工作区列表出现该工作区，且原数据URL 不变。

## 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 服务层 `team_import.py`（候选 / 预检 / 迁入）+ 三个端点 + 服务层与接口层测试 + 事件 | 中（权限双条件，须逐组合测试） |
| **P1** | 前端弹窗 + 三处入口 + API 封装 + 前端单测 | 低（纯增量） |
| **P2** | e2e + 帮助文案 + `CONTEXT.md` 术语补「迁入工作区」 | 低 |

> 实施记录：P0 的 `PATCH /workspaces/{wid}` 归属校验已抽为 `services/team_import.py::attach_workspace_to_team`，
> 迁入端点与 PATCH 共用同一序列（`tests/test_team_workspace_import.py::TestPatchTeamIdUnchanged` 钉死语义不变）。

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/workspaces/services/team_import.py`、`src/cndb/plugins/workspaces/routers/teams.py`、`src/cndb/plugins/workspaces/routers/workspaces.py`、`src/cndb/plugins/workspaces/schemas/models.py` | `tests/test_team_workspace_import.py` | `57b312f2` |
| P1 | 已落地 | `frontend/src/components/ImportWorkspaceToTeamModal.tsx`、`frontend/src/pages/team/TeamPage.tsx`、`frontend/src/pages/team/TeamSections.tsx`、`frontend/src/api/teams.ts` | `frontend/src/components/ImportWorkspaceToTeamModal.test.tsx`、`frontend/src/pages/team/TeamPage.test.tsx` | `57b312f2` |
| P2 | 已落地 | `frontend/tests/e2e/critical/team-import-workspace.spec.ts`、`frontend/src/pages/help/content/tutorials/teams-and-access.tsx` | `frontend/tests/e2e/critical/team-import-workspace.spec.ts` | `57b312f2` |

## 决策记录（唯一决策台账）

| # | 决策 | 取舍理由 | 替代方案与否决原因 |
|---|---|---|---|
| **D1** | 迁入 = 只改 `Workspace.team_id`，不复制数据 | C1；工作区是数据与权限边界（ADR 0153），复制会产生两套 id、两套成员、两套附件，且配额翻倍 | 归档导出→导入为新工作区：id 全变、成员要重建、旧链接与分享失效；用户说的是「迁移进来」不是「复制一份」 |
| **D2** | 新端点挂在 `/teams/{tid}/imports/*`，不复用 `PATCH /workspaces/{wid}` 对外契约 | C2 / C3；发起方是团队，语义是「把工作区收进本团队」，载荷与错误文案都按团队视角写；候选枚举天然属于团队侧 | 前端只调 `PATCH`：候选列表无处取（`GET /teams/{tid}/workspaces` 只回已属本团队的），且「已属于本团队」等错误口径要挤进通用 PATCH |
| **D3** | 权限双条件（目标团队 admin+ 且 源工作区 `DELETE_WORKSPACE`），落库复用既有校验序列（抽服务函数） | C5；ADR 0161 D3 已定归属仅源 owner 可改，团队侧再加一条团队管理面，两侧都不能单方面拉/被拉 | 只校验目标团队管理面：团队管理员可把任意（哪怕不是自己 member 的）工作区拉进团队，等于管理面生产数据面的旁路（违反 ADR 0153 I1 / H49）；只校验源 owner：无团队权限的人也能往别人团队塞工作区 |
| **D4** | 策略只拦模块（400 不静默裁剪），配额默认值不作用于迁入 | C6 / I4；静默改 `modules` 会改变用户已配置的导航与功能开关；配额默认值是「新建工作区」的默认值，不是治理手段 | 迁入时按 `allowed_modules` 自动裁剪：用户回到工作区发现文档模块消失，且备份里模块与线上不一致；迁入时重置配额：可被用来绕过管理员已分配的空间 |
| **D5** | 「迁入」与「新建」三处并列、共用一份弹窗 | C2；需求原句就是「除了新建…还需要迁入」，两者同级；需求 0204 C5 已确立「入口可以多处、实现只能一份」 | 只放进设置页下拉（现状）：团队侧不可达，正是本需求要修的问题 |
| **D6** | 迁入后不自动加成员、不改 `visibility`，但预检必须展示「迁入后团队成员可见范围」 | C7 / I2；「加成员」会凭空授予数据面（H49 红线）；而 `public` / 策略默认确实会让团队成员可读，用户签署前必须知道 | 迁入时把团队成员批量加为 `viewer`：管理动作直接生产数据面，违反 ADR 0161 I1；不展示可见范围：用户以为「只是归档到团队」，实际放松了可见性 |
| **D7** | 不做跨主体「申请 → 批准」握手流（C10） | 边界；握手流需要新表（申请单）+ 新状态机 + 到期 / 撤回，与 ADR 0154 链接审批同量级，属独立决策 | 本期塞进同一端点：一个端点两种语义（直迁 / 申请），门控与文案分叉，测试矩阵爆炸 |

## 交接

- 当前阶段：**全期落地**（P0 服务层 + 三端点 / P1 弹窗 + 三处入口 / P2 e2e + 帮助文案）
- 下一步：无（评审已通过，2026-12-08「按建议，确认」）。延伸项按需另立 ADR：跨主体「申请-批准」握手流（C10 边界）、团队页批量迁入
- 已知坑：
  ① **不要另写一套归属判定** —— `update_workspace` 里的四道校验（`DELETE_WORKSPACE`、目标团队成员、`allowed_modules`、解绑例外）是既有口径，迁入必须复用（抽 `services/team_import.py` 后由 PATCH 与迁入端点共同调用），否则两条路径迟早漂移
  ② **缓存失效要四件套** —— 工作区列表、工作区统计、跨工作区 / 团队检索、主页摘要；只清 `ws-list` 会让团队页与首页显示旧归属（ADR 0153 P2 / 0160 I4）
  ③ **事件 `detail` 不落数据** —— `team.workspace_import` 的 `detail` 只放 `workspace_id` / `source_team_id` / `target_team_id` / `effective_read`，不落工作区内容（H38 口径）
  ④ **备份仍不带团队** —— 迁入不能顺手把 `team` 写进归档（ADR 0153 D7 / H14），跨环境恢复时归属由人决定
  ⑤ **预检不能写库** —— `preview` 端点用于弹窗即时反馈，任何缓存写、事件写都会让「取消」留下痕迹
