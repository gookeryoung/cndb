# 需求卡片：团队入口的可见性与发现性（未加入团队时不可感知 + 新建团队入口提升）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0204
- 分级：**S1（P0 / P1，纯前端导航与布局）** + **S2（P2，新增加入通道，须另立 ADR）**
  - P0「入口纠偏」/ P1「团队页与其他模块的入口对齐」：只改前端入口与空态，方案并入本卡片，无 ADR；
  - P2「未加入者如何真正加入团队」：新增邀请链接 / 加入申请，动数据模型与对外契约，**必须**另立 ADR 并人工评审（H5）。
- 来源 / 提出人：用户（会话 2026-12-02，「请为我的团队提供合适的入口，避免用户在未加入团队时无法感知其存在。团队管理页面结合其他模块进行优化，如提供新建团队入口（而不是藏在切换团队下）。请结合最佳实践给出优化建议。」）
- 日期：2026-12-02
- 关联 ADR：承接 [ADR 0153](../adr/0153-multi-workspace-team-model.md)（团队层口径与两平面分离不变）；移动端断点沿用 [ADR 0123](../adr/0123-mobile-responsive-adaptation.md)
- 关联前序卡片：**修订** [0157](0157-team-navigation-and-layout.md) C2（「团队 / 工作区切换收敛为一个主入口」→ 收敛为「一个交互范式 + 多条发现入口」）与 [0160](0160-home-navigation-layout.md) C1（「rail 明确不放团队入口」→ rail 常驻「我的团队」分区，含空态引导）
- 状态：**P0 + P1 已落地**（2026-12-02，需求方确认「一起做 / 个人保持不变 / 移动端按推荐收口」）；P2 未开工（须 ADR）
- 前置实现：`frontend/src/components/HomeNav.tsx`、`frontend/src/components/ScopeSwitcher.tsx`、`frontend/src/pages/workspace/WorkspaceList.tsx`、`frontend/src/pages/team/{TeamPage,TeamSections}.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/components/commands.ts`

## 需求原句（逐字）

> 请为我的团队提供合适的入口，避免用户在未加入团队时无法感知其存在。团队管理页面结合其他模块进行优化，如提供新建团队入口（而不是藏在切换团队下）。请结合最佳实践给出优化建议。

## 背景（现状核实，非推测）

「感知不到」不是文案问题，是**入口被数据门控 + 动作藏在二级面板**两件事叠加：

| # | 现象 | 根因（已核实） | 位置 |
|---|---|---|---|
| 1 | 用户不在任何团队时，主页**侧边 rail 完全不渲染「我的团队」分区** | 分区整体包在 `if (teams.length > 0)` 里 | `components/HomeNav.tsx:249` |
| 2 | 同上，主页内容区**不渲染「我的团队」板块** | 同上门控 | `pages/workspace/WorkspaceList.tsx:502` |
| 3 | 工作区列表空态**不出现「我的团队」按钮** | 按钮包在 `teams.length > 0` 里 | `pages/workspace/WorkspaceList.tsx:407-410` |
| 4 | 页头在无团队时只渲染一个**不可点的静态「个人」标签**，没有任何团队入口 | 分支只有文案，无交互 | `layouts/MainLayout.tsx:1317` |
| 5 | **新建团队**只能在「已进入团队页」之后找到，且默认藏在团队切换器的 Popover 底部 | `TeamSwitcher` 的 footer 按钮 | `pages/team/TeamPage.tsx:361` |
| 6 | 另一处**新建团队**只存在于 `/teams` 空态，而 `/teams` 本身要靠切换器底部「团队」或移动端抽屉「管理团队」才到 | 无常驻直达入口 | `pages/team/TeamPage.tsx:172`；`components/ScopeSwitcher.tsx:186-195`；`layouts/MainLayout.tsx:1225` |
| 11 | 移动端抽屉里团队**有两套并存**（`HomeNav` 的「我的团队」分区 + `renderMobileTeamsNav` 的「团队 → 工作区」折叠组），无团队时前者被门控隐藏、后者渲染空标题 | 两套实现未收口 | `layouts/MainLayout.tsx:1595-1598`、`:1200-1260` |
| 7 | 顶栏切换器 footer 只有「全部工作区 / 新建（工作区）/ 团队 」，**没有「新建团队」** | footer 未登记该动作 | `components/ScopeSwitcher.tsx:180-195` |
| 8 | 命令面板（`>` 模式）**没有团队类命令** | `buildCommands` 只登记表 / 文档 / 工作区 / 主题 / 设置 | `components/commands.ts:35-` |
| 9 | 团队入口当前实际有 **7 处**（面包屑 / 切换器组头齿轮 / 切换器底栏 / 主页 rail / 主页板块 / 工作区空态 / 移动端抽屉），但对**非成员全部不可见**，且彼此不等价 | 分散且各自带门控 | 见 #1–#7 |
| 10 | 后端**没有任何「加入团队」通道**：`GET /teams` 只返回本人所属团队，团队详情对非成员一律 404；成员只能由 owner/admin 按 username 添加 | 只有「被加入」，没有「申请 / 邀请链接」 | `src/cndb/plugins/workspaces/routers/teams.py`（`list_teams` / `get_team` / `add_team_member`） |

**核心缺陷（需求要补的）**：「团队」在主入口上**只在用户已经是团队成员时才存在**，因此「你可能该有个团队」这件事对新用户、对被移出团队的老用户、对被邀请前的人都是**不可知**的；而唯一能建立团队的动作用「新建团队」这种一级动作的身份被放进了二级面板。

### 已排除的伪解法（重要，写清以免误做）

**不能靠「列出所有团队」来制造感知**：`GET /teams` 只返回本人所属团队，团队详情与成员列表对非成员统一 404，这是 [ADR 0153](../adr/0153-multi-workspace-team-model.md) D4 / [CONSTRAINTS](../CONSTRAINTS.md) H49、H50 的硬口径（不得泄露团队存在性）。因此本轮「可感知」只能由**常驻入口 + 空态说明 + 一级创建动作**承担，**不得**新增枚举 / 模糊搜索团队名 / 团队目录页。

## 可实施约束（C1..Cn）

| # | 需求片段 | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「未加入团队时无法感知其存在」 | **团队概念常驻**：主页侧边 rail 的「我的团队」分区去掉 `teams.length > 0` 门控，**始终渲染**；无团队时该分区内给出**一行引导**（文案说明团队是什么 + 「新建团队」「加入团队」两个动作位，其中「加入团队」在 P2 落地前显示为占位说明而不发请求） | `components/HomeNav.tsx` | 单测：`teams=[]` 时 `home-nav-team-empty` 可见、`home-nav-all` 仍可见；`teams.length>0` 时行为与现状逐字一致 |
| C2 | 「无法感知其存在」 | **主页内容区同步**：`WorkspaceList` 的「我的团队」板块同样去掉门控，空态用与「我的工作区」同范式的引导卡（不是 `Empty` 空壳）；工作区列表空态里的团队按钮去掉门控并改文案为「新建团队」 | `pages/workspace/WorkspaceList.tsx` | 单测：`teams=[]` 时 `home-teams-panel` 与 `home-teams-empty` 可见；既有 `home-team-row-<id>` 用例零改动 |
| C3 | 「提供新建团队入口（而不是藏在切换团队下）」 | **新建团队升为一级动作**，四处直达、均不依赖"已在团队页"：① 顶栏 `ScopeSwitcher` 面板新增「我的团队」分组，组内常驻「新建团队」行（无团队时该组只有这一行 + 说明）；② 页头无团队时的「个人」标签改为可点 `Dropdown`，菜单含「新建团队」「打开团队列表」；③ 命令面板新增「新建团队」命令（`new-team`）；④ 移动端抽屉分区标题由「团队」改为「我的团队」，并常驻「新建团队」 | `ScopeSwitcher.tsx`、`layouts/MainLayout.tsx`、`components/commands.ts` | 单测：四处入口存在且点击后打开同一个新建弹窗 / 同一路由；命令面板 `new-team` 在无 `wid` 上下文也可执行 |
| C4 | 「新建团队」 | **单一实现**：`CreateTeamModal` 从 `TeamPage.tsx` 抽出为共享组件（`components/CreateTeamModal.tsx`），所有入口复用同一表单与同一 `teamApi.create` 调用；**禁止**在任一处新增第二份创建表单 | `components/CreateTeamModal.tsx`（新）、`pages/team/TeamPage.tsx` | 单测：`data-testid="create-team-modal"` 全站唯一；创建成功后统一跳 `/teams/<id>` 并 invalidate `['teams']` |
| C5 | 「团队管理页面结合其他模块进行优化」 | **团队页头部补一级动作**：`TeamHeader` 在「新建工作区」「团队设置」之外常驻「新建团队」按钮（owner / member 均可见，与后端「任意登录用户可建团队」一致）；团队切换器 Popover 底部保留同名入口但**不再作为唯一可达路径** | `pages/team/{TeamPage,TeamSections}.tsx` | 单测：`team-header-create-team` 对 `member` 角色同样可点 |
| C6 | 「结合其他模块」 | **跨模块双向入口**：① 工作区设置「所属团队」下拉旁补「新建团队」次级按钮（当前该下拉只列已加入团队，未加入者无处可去）；② 团队页「工作区」分区每行保留「管理」链接，并在概览卡片里给出「去工作区设置改归属」的说明锚点；③ 项目内既有的「团队数据授权」（`TeamAccessCard`）在无团队时给出「先去创建团队」的引导，而不是只报错 | `pages/settings/{WorkspaceSettingsContent,TeamAccessCard}.tsx`、`pages/team/TeamSections.tsx` | 单测：无团队时下拉旁按钮可见且不改变下拉现有选项口径 |
| C7 | （口径修订，避免与既有卡片冲突） | **显式修订两处既有口径**：① 0157 C2「团队 / 工作区切换收敛为一个主入口」→ 收敛为「**同一交互范式（一条路由 + 同一弹窗）**，允许多处发现入口」；② 0160 C1「rail 不放团队入口」→ rail 常驻「我的团队」。本卡片为唯一新口径来源，落地时同步在两卡追加「已由 0204 修订」注记（H26：只在一个文件维护完整口径） | `docs/requirements/{0157,0160}-*.md` | `make check-docs`；人工核对两卡注记存在且不复制完整口径 |
| C8 | （硬约束：不泄露） | **不得**为「制造感知」新增任何暴露团队存在性的读端点或前端请求：不新增团队目录 / 模糊搜索 / 计数；`GET /teams`、`GET /teams/{id}` 门控保持不变（非成员 404）；空态文案不得暗示"系统里有多少个团队" | 全链路 | 后端测试零改动；前端单测断言 `teams=[]` 时无任何团队相关请求发出（`msw` 计数器为 0） |
| C9 | （可访问性 / 移动端） | 空态与入口均为键盘可达：rail 空态行用 `Menu` 条目语义，页头「个人」下拉有 `aria-label`，移动端触控目标 ≥32px，390px 宽度无横向溢出；不新增 `:where()` / `:focus-visible` / 逻辑属性（Chrome 81 基线） | `index.css`、`MainLayout.tsx` | `pnpm build` 的 `[compat]` 零 warning；断点单测 |
| C10 | （门禁） | P0 / P1：`make check-fast` → `make test` → `make check-frontend`（含覆盖率门槛）；`make verify-changed` 做定向回归；`make check-docs` | 全链路 | 全绿 |

非目标（本期不做）：

- **团队嵌套 / 树形团队**、团队目录页、跨团队工作区归属（ADR 0153 否决项）。
- **P2 之前不实现任何「加入团队」真实通道**（邀请链接 / 申请审批）——入口先以说明位占位，避免做出"点了没反应"的死按钮；P2 另立 ADR。
- 团队页新增业务能力（团队级审计、成员批量导入）。
- 后端接口、权限判定、两平面口径、403 文案的任何变更（C8 已钉死）。

## 最佳实践对照（选型依据）

| 实践 | 参照 | 本方案如何取用 |
|---|---|---|
| 组 / 组织在**一级导航常驻**，空态给"创建 + 加入"双动作 | GitHub 顶栏 `+` → New organization；GitLab 抽屉 `Groups` 分区空态 | C1 / C2：rail 与主页板块常驻，空态两动作位 |
| 创建类一级动作**不进二级面板** | GitHub 首页仓库空态直接给 `New repository`；Notion 「New workspace」在切换器**顶部**而非底部 | C3 / C5：「新建团队」出现在面板分组内、页头按钮、命令面板三处，且不是 Popover 底栏小字 |
| **发现性 ≠ 可枚举性**：不能为了让用户看到组织而列出全部组织 | Slack / Linear 只列"你已加入的 workspace / team"，加入靠**邀请链接** | C8：只做常驻入口 + 空态说明；真正的加入靠 P2 的 token 化邀请链接 |
| 空态即引导（与同页其他空态同范式） | 本仓库既有的 [0160](0160-home-navigation-layout.md) C5「空态即引导」 | C2：复用工作区空态的按钮组范式，不用 `Empty` 空壳 |
| 同一动作一份实现，多处入口 | 本仓库 0197「改名一份实现三处入口」范式 | C4：`CreateTeamModal` 抽公共组件 |
| 入口唯一性按**交互范式**而非**位置**收敛 | 本仓库 0157 C2 原始意图 | C7：把口径从"一个入口"修订为"一个范式 + 多条发现路径" |

## 分期

| 期 | 范围 | 级别 | 关卡 |
|---|---|---|---|
| **P0** | C1 / C2 / C3 / C4：常驻入口 + 空态引导 + 新建团队一级化 + 弹窗抽公共组件 | S1 前端 | 无 ADR；本卡片确认即实施（✅ 2026-12-02 已落地） |
| **P1** | C5 / C6 / C9：团队页头部动作、跨模块入口、可访问性与移动端 | S1 前端 | 同上（✅ 2026-12-02 已落地） |
| **P2** | 「加入团队」真实通道：邀请链接（token，管理员签发、单次/限时）与加入申请（用户按团队 slug 或链接发起、owner 审批） | **S2** | **必须先立 ADR 并人工评审**（H5）；动 `workspaces_team*` 表、新端点、审计事件、备份契约 |

P2 必须在 ADR 中回答的问题（本卡片不预设结论）：

- 邀请链接是否可枚举团队（令牌熵、过期、单次、可见范围）？
- 加入申请是否需要「已知团队 slug」前置（防止按名称枚举）？
- 与 `allow_member_invite`（团队内工作区自助加入，`routers/workspaces.py:366`）的关系：团队级加入是否沿用同一开关语义？
- 加入后是否自动成为团队下工作区成员？（按 H49 默认应为**否**，只给管理面/无数据面）

## 未决问题（已结论，2026-12-02 需求方确认）

- [x] P0/P1 是否一次做完 → **一起做**（用户：「1 一起」）。
- [x] 页头「个人」标签改为下拉是否会与「个人工作区」语义混淆 → **不改**（用户：「个人即标识个人工作区」）。页头保持静态标识，团队入口由顶栏切换器 + rail + 主页板块承担（C3 的第 ② 条随此结论**撤销**）。
- [x] 移动端抽屉两套团队区是否收口 → **按推荐收口为一份**：`siderMode === 'home'` 时只渲染 `HomeNav` 的「我的团队」分区，`renderMobileTeamsNav` 仅在非主页上下文渲染（`MainLayout.tsx` 调用点 `siderMode !== 'home'`）。

## 落地结果（2026-12-02）

| 约束 | 落点 | 测试 |
|---|---|---|
| C1 | `components/HomeNav.tsx`：去掉 `teams.length > 0` 门控，分区恒常驻；无团队时渲染 `home-nav-team-empty-hint` + `home-nav-team-empty-create`（链 `/teams?create=1`） | `HomeNav.test.tsx`：无团队常驻 + 点新建跳转 + 接口 500 仍保留分区（原「静默隐藏」用例按新口径改写） |
| C2 | `pages/workspace/WorkspaceList.tsx`：`home-teams-panel` 去门控，空态为 `home-teams-empty`（说明 + `home-teams-empty-create` / `home-teams-empty-open`）；工作区空态入口 `empty-teams-entry` 文案按有无团队切换 | `WorkspaceList.test.tsx` 3 例新增 |
| C3 | 顶栏 `ScopeSwitcher`：底栏常驻 `scope-create-team`「新建团队」+ 无团队时 `scope-group-teams-empty` / `scope-team-empty` / `scope-team-empty-create`；命令面板 `new-team` / `open-teams`；移动端抽屉 `mobile-create-team`；`/teams?create=1` 经 `useCreateParam` 打开同一弹窗 | `ScopeSwitcher.test.tsx` 4 例、`commands.test.ts` 1 例、`MainLayout.test.tsx` 3 例、`TeamPage.test.tsx` 1 例 |
| C4 | 新增 `components/CreateTeamModal.tsx`（共享表单）+ `hooks/useTeamCreate.ts`（共享提交链）；`TeamPage` 内原本地实现删除，`MainLayout` 挂全站唯一实例 | `TeamPage.test.tsx`：`create-team-modal` 全站唯一、页内无第二份表单 |
| C5 | `TeamSections.tsx` 的 `TeamHeader` 新增 `team-header-create-team`（member 角色同样可点） | `TeamPage.test.tsx` member 角色可见可点 |
| C6 | 工作区设置「所属团队」旁 `ws-settings-create-team` + 无团队提示 `ws-settings-team-empty-hint`；`TeamAccessCard` 无团队时 `team-access-no-team` 引导 | `make check-fast`（tsc / eslint）+ 设置域既有用例全绿 |
| C9 | 新增样式全部走 `--cn-*` token，无 `:where()` / `:focus-visible` / 逻辑属性 / `inset`；触控目标沿用既有按钮尺寸 | `pnpm build` 的 `[compat]` 零 warning |
| C10 | `make check-fast` ✅、`make test` ✅（8052 passed / 17 skipped）、`make check-frontend` ✅（核心 97.67% / branches 100%，全局 84.01%）、`make check-docs` ✅ | — |

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-02）
- [x] P2 已拆出并标注「须 ADR + 人工评审」
- [x] C7 的口径修订已在 0157 / 0160 两卡追加注记
