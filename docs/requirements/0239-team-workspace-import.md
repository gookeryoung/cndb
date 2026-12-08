# 需求卡片：团队「迁入工作区」（把其他团队 / 个人的既有工作区迁入本团队）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0239（S2：新增对外端点 + 归属变更入口，改团队 / 工作区的管理面口径，属对外契约与权限口径变化）
- 来源 / 提出人：用户（2026-12-08）
- 日期：2026-12-08
- 关联 ADR：`docs/adr/0239-team-workspace-import.md`（Proposed，待人工评审）
- 上游：ADR 0153（团队层与 `Workspace.team_id` 单值归属 D3）、ADR 0161（团队归属变更仅 owner 即 `DELETE_WORKSPACE` D3）、ADR 0047（403 文案单一出口）、需求 0204（团队入口可见性）、需求 0206 / 0208（主页分层与团队页）

## 需求原句（逐字）

> 团队除了新建工作区外，还需要增加【迁入工作区】的操作，能够把其他团队或者个人的工作区迁移进来

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「迁入工作区」 | 「迁入」= 把一个**既有工作区**的团队归属（`Workspace.team_id`）从「无团队（个人工作区）」或「另一个团队」改为目标团队；工作区 **id / 表 / 文档 / 版本 / 成员 / 可见性 / 模块 / 配额 / 附件** 全部原样保留，不复制、不重建、不导出再导入 | `plugins/workspaces`（服务层 + 路由） | 接口层用例：迁入前后 `id` 不变、成员与表 / 文档计数逐条相等 |
| C2 | 「团队除了新建工作区外…增加『迁入工作区』的操作」 | 入口与「新建工作区」**并列且同级**：团队页头部动作区、团队页「工作区」分区页头、该分区空态三处；按钮文案固定「迁入工作区」。全站共用**一份**弹窗实现（对齐需求 0204 C5「入口可以多处、实现只能一份」） | `pages/team/TeamPage.tsx`、`pages/team/TeamSections.tsx`、新增 `components/ImportWorkspaceToTeamModal.tsx` | 前端单测：三处入口均可打开同一弹窗；`data-testid` 固定 |
| C3 | 「把其他团队或者个人的工作区」 | 候选范围 = **当前用户为 owner 的工作区**（个人工作区 + 本 / 其他团队下自己拥有的工作区），排除已属于目标团队者；支持按名称搜索；列表只回当前用户有权的工作区（不枚举无权工作区，不返回「无权但存在」的占位） | 新端点 `GET /v1/teams/{tid}/imports/candidates` | 接口层：非 owner 的工作区不出现；已属目标团队的不出现；非团队成员 404 |
| C4 | 「迁移进来」 | 执行端点 `POST /v1/teams/{tid}/imports/workspaces`，请求体 `{workspace_id}`；成功返回迁入后的工作区载荷 + 迁入前后归属 + 迁入后可见范围摘要。幂等：已在目标团队 → 400「已属于该团队」 | 同上 | 接口层：个人 → 团队、团队 A → 团队 B 两条主路径 |
| C5 | （权限，同口径） | 双条件同时满足才允许：① 调用者是**目标团队的 owner 或 admin**（团队管理面，ADR 0153 D4）；② 调用者是**源工作区的 owner 本人**（`DELETE_WORKSPACE` 能力位，ADR 0161 D3 既有口径）。任一不满足 → 403，走 ADR 0047 文案（说清缺哪一侧） | `routers/teams.py`、`permissions.py` | 接口层：4 个反例（非团队成员 / 团队成员但非 admin / 源非 owner / 跨团队源 owner 但非目标团队 admin） |
| C6 | （团队策略不失控） | 目标团队策略 `allowed_modules` 越界 → 400 并列出不允许的模块（不静默裁剪工作区模块）；`default_storage_quota_bytes` **只对新工作区生效**，迁入不改既有配额（ADR 0153 D7） | `services/teams.py` | 接口层：`allowed_modules=["tables"]` 的团队迁入含 documents 的工作区 → 400 |
| C7 | （可见范围要说清，不隐式放宽） | 迁入**不修改** `visibility` / `allow_edit` / 成员行；但团队策略与可见性组合会让团队成员可读（`public` 或 `default_workspace_role != none`）。故：预检返回「迁入后团队成员可见范围」摘要并在确认弹窗逐条展示；事件 `team.workspace_import` 留痕（含源 / 目标团队、迁入前后可见来源） | `services/`（预检）、`core/events.py` | 接口层：`public` 工作区迁入后团队成员只读（来源 `workspace_public`）；`member` + 策略 `none` 迁入后团队成员仍 404 |
| C8 | （缓存与一致性） | 迁入后立即失效：工作区列表缓存、工作区统计缓存、主页摘要、跨工作区 / 团队内检索；前端失效 `workspaces` / `teams` / `team-workspaces` 三组 query | `routers/teams.py`、前端 mutation `onSuccess` | 接口层：迁入后 `?team_id=` 过滤与团队工作区列表立即一致 |
| C9 | （存量与备份不摇摆） | 无 schema 变更、无迁移；工作区备份**仍不含团队归属**（ADR 0153 D7 / H14 原文不变），迁入不改变备份往返语义 | 全仓 | `make test`（备份往返用例不改） |
| C10 | （跨主体迁入的边界） | 本期只做 C5 的「同主体直迁」（源 owner 与目标团队管理面为同一人）；**不做**「申请 → 源 owner 批准」的跨主体握手流；需要时另立 ADR（对齐 ADR 0154 链接审批范式），本期在弹窗与 403 文案里给出正确处置路径（联系源工作区 owner 或先移交所有权） | — | 需求方确认 + 403 文案用例 |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 工作区归属已可通过设置页 `PATCH /workspaces/{id}` 的 `team_id` 单点切换 | `src/cndb/plugins/workspaces/routers/workspaces.py:434` | 已经存在落库路径，迁入不得另建第二套写库逻辑 |
| 2 | 该 PATCH 已含 owner-only（`DELETE_WORKSPACE`）+ 目标团队成员校验 + `allowed_modules` 校验 | 同上 `:455-475` | 迁入端点应复用同一校验序列（抽出服务函数） |
| 3 | 团队页三处「新建工作区」按钮（头部 / 分区页头 / 分区空态） | `frontend/src/pages/team/TeamSections.tsx:97`、`:166`、`:521` | 「迁入工作区」须与它们并列同级 |
| 4 | 团队页数据与失效集中在 `TeamPage` | `frontend/src/pages/team/TeamPage.tsx:85`、`:153` | 迁入 mutation 应挂同一处，避免第二套失效逻辑 |
| 5 | 团队管理员有管理面但无数据面（H49） | `src/cndb/plugins/workspaces/permissions.py:222` | 迁入后团队管理员仍读不到数据（口径不变） |
| 6 | 工作区备份只在 manifest 记提示性 `team.name/slug`，导入不自动挂团队 | `src/cndb/plugins/workspaces/services/workspace_backup.py`、ADR 0153 D7 | 迁入与备份链路互不影响 |
| 7 | 团队策略 `allowed_modules` 校验函数注释已写「新建 / 迁入」 | `src/cndb/plugins/workspaces/services/teams.py:151` | 现有注释预留了迁入，需落地为真实调用点 |

## 未决问题

- [x] **迁入用新端点还是复用 `PATCH /workspaces/{id}`？** 新端点（`POST /teams/{tid}/imports/workspaces`）：发起方是团队（团队页并列入口），载荷语义是「把某工作区收进本团队」，与「改工作区属性」不同；落库仍调同一服务函数，不新增第二套判定（ADR 0239 D1）。
- [x] **是否要「源团队管理员同意」？** 不要：归属由工作区 owner 决定是 ADR 0161 D3 的既定口径（团队管理员不能改他人工作区的归属）；再引入第三方审批等于新增一条绕过该口径的通路（ADR 0239 D3）。
- [x] **跨主体（把别人拥有的工作区拉进来）本期做吗？** 不做（C10）。正确路径是源 owner 自己迁入或先转让所有权；握手流另立 ADR。
- [x] **迁入后是否把团队成员自动加为工作区成员？** 不加：成员身份与团队身份彼此独立（ADR 0153 D4 / H49），可见性仍由 `resolve_capabilities` 决定（ADR 0239 I2）。
- [x] **配额是否按团队默认值重置？** 不：`default_storage_quota_bytes` 只对新工作区生效（C6，ADR 0153 D7 原文不变）。
- [x] **要不要升 H 条目？** 不新增：C5 双条件复用既有 `DELETE_WORKSPACE` 与团队角色判定，C7 复用 H50 归因；只在 ADR 登记不变量 I1–I5（H27 只对跨需求长期生效的新规则要求进位）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [ ] 需求方确认卡片（含 C10 边界：本期不做跨主体申请-批准）
