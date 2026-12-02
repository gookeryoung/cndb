# AI 驱动开发流（cndb）

> 目标：需求意图 → 方案 → 代码 → 测试 → 门禁 → 发布，全程由 AI 编排、由机器门禁裁定。
> 执行契约与 L/S 分级见 [AGENTS.md](../AGENTS.md)；硬约束编号见 [CONSTRAINTS.md](CONSTRAINTS.md)；角色操作卡见 [.agents/skills/](../.agents/skills/)。

## 1. 核心原则

1. **门禁即裁判**：AI 只认命令退出码与 CI 结果，不靠“我认为做完了”。
2. **单一来源**：规则只在 AGENTS / CONSTRAINTS / 本文件 / ADR / 需求卡片各写一次，其他位置只摘要 + 链接。
3. **阶段化 + 人工卡点**：只保留 3 个人工卡点——需求确认、ADR 评审、上线 tag。
4. **失败自愈**：门禁报错 → 定位根因 → 修复 → 重跑，直到全绿；不绕过。

## 2. 流水线总览

| 阶段 | 输入 / 触发 | AI 动作 | 产出 | 客观门禁 | 人工卡点 |
|---|---|---|---|---|---|
| **A 需求** | 用户口语需求 | 逐句拆 C1..Cn；粗查影响面 | 需求卡片 `docs/requirements/NNNN-*.md` | 每句有 C 编号、未决问题清零 | ✅ 需求确认 |
| **B 方案** | 需求卡片 | 核对代码、定不变量、写决策与分期 | S2 的 ADR（Proposed） | 卡片约束逐条有落点、D 表无待定 | ✅ ADR 评审 |
| **C 实现** | 已确认方案 | 按 P0 → P1 → P2 小步实现 | 代码 / 迁移 / 前端 | `make check-fast` | — |
| **D 测试** | 与 C 同轮 | 分层补测试；本地跑定向验证，全量交给 CI | 单测 / 接口 / 迁移与备份 / 前端 / e2e | `make go`；动前端时 `make pre-push`；全量 pytest / 覆盖率 / e2e 由 CI 分片裁定 | — |
| **E 集成** | C + D 全绿 | 更新文档、回填 ADR、推送后看 CI | CHANGELOG、文档、ADR 交接 | `make pre-push` + CI 全绿（阶段收尾再跑 `make check`） | — |
| **F 发布** | E 全绿 + 人工确认 | `make push`、bump、打 tag | 包 / Release | `release.yml` | ✅ 上线 tag |
| **G 部署** | release 成功 | 观察部署与健康 | 生产实例 | `deploy-tencent.yml` + `/health` | 失败自动回滚 |

S0 / S1 / S2 的裁剪规则以 AGENTS 第 3.1 节为准：S0 直接从 C 开始，S1 从 A 开始但不写 ADR。

## 3. 阶段执行要点

### A 需求

- 需求原句逐字保留，作为唯一原文副本。
- 逐句拆成可实施约束 C1..Cn，每条必须能落到 plugin / 表 / 字段 / 端点 / 页面 / 测试。
- 粗查受影响代码，标候选 `文件:行号`；精查留给 B。
- 产出模板：[`.agents/templates/requirement-card.md`](../.agents/templates/requirement-card.md)。

### B 方案

- 只对 S2 产出 ADR；S1 把方案写入需求卡片即可。
- 口径表沿用 C1..Cn，只补“设计落点”，不复制原文。
- 必须写清：数据模型、判定入口、API、边界与例外、迁移（幂等 + downgrade + 存量零迁移）、前端、测试、分期。
- 决策结论只写 D1..Dn 一处；ADR 结构以 [adr/TEMPLATE.md](adr/TEMPLATE.md) 为准。

### C 实现

- 插件分层：`plugins/<name>/{models.py,routers/,schemas/,services/}`；动态表 DDL 走 SQLAlchemy Core。
- 迁移：幂等 + downgrade 可还原；新表纳入 `backup_io`（H13 / H14）。
- 前端：`frontend/src/`，API 类型与后端对齐。
- 每改完跑 `make go`（F0 + 定向测试，≤60s）；每期完成回填 ADR 的“落地状态 / 交接”。
- 需要更宽反馈时按验证漏斗升级：`make go`（F1）→ `make pre-push`（F2，≤2min，含前端 build 尾校验）→ 推送后由 CI 跑全量 pytest / 前端覆盖率 / e2e。本地只在阶段收尾 / 离线时跑 `make flow` / `make check`。`make go` 遇到需要回退全量的改动会 exit 3 并指到 `make pre-push` / `make flow`，不会静默跑全量。
- 上下文取用：术语只读本域分片 `docs/context/<domain>.md`（`make context-split` 生成）；找 ADR 先查 `docs/adr/INDEX.md` 或 `python scripts/adr_index.py --grep <关键词>`，再读命中的 1–2 份，不整目录遍历。

### D 测试

- 与实现同轮，按 H12 分层：判定层单测 / 接口 / 迁移 / 备份往返 / 前端单测 / e2e。
- 断言行为而非实现细节；覆盖 ADR 的边界与例外。
- 门槛：后端 ≥95%；前端双门槛；e2e 不得跳过用例（H10 / H11）。
- 失败后只重跑失败项：`make retest`（读 pytest `lastfailed`；为空时显式回退全量，不要直接 `pytest --lf`）。
- **不要手写 `-k` 自查**：`-k` 是对「文件路径 + 用例 id」做子串匹配（`-k link` 会带进 `link_source` / `split_links` / `link_sweep`），一条 `-k "a or b or c"` 常常就是全量的 1/4；要定向请用 `make verify-changed`。`pytest.ini` 已默认 `-n auto --maxprocesses=32`，裸 `pytest` 也会并行（命令行显式 `-n 0` 可串行复现）。

### E 集成

- 跑 `make pre-push`；推送后确认 CI 全绿；阶段收尾才跑 `make check`。更新 README / CONTEXT / docs / ADR 索引 / CHANGELOG。
- 改了 `CONTEXT.md` 或新增 / 删除 ADR 后，先跑 `make context-split` / `make adr-index` 重生生成物，再跑 `make adr-check`（落地表、交接节、Related 与索引 Status，含两份生成物的新鲜度）。
- 双 CI：GitHub Actions + CodeUp；ADR Landing job 无 error。

### F 发布 / G 部署

- `make push` 推全部 remote + tags；`make bump patch|minor|major` 更新版本与 tag。
- 打 tag 前必须人工确认；tag 触发 [release.yml](../.github/workflows/release.yml)（PyPI + 原生打包 + GitHub Release）。
- release 成功后 [deploy-tencent.yml](../.github/workflows/deploy-tencent.yml) 下发部署；失败自动回滚，`/health` 为最终判据。

## 4. 角色与驱动机制

四个角色（`spec-writer` / `implementer` / `gate-runner` / `release-manager`）与 A–G 阶段的对应、产出与人工卡点，见 **AGENTS.md 第 6 节**（不在此重复）。

Skill 定义在 `.agents/skills/`（唯一物理副本）。这是 Agent Skills 规范的通用目录：Pi 自动发现、Trae 由默认开启的 `AI.skills.enableAgentsDir` 加载、WorkBuddy CLI 同样扫描 `.agents/skills`，三者共用同一批文件，**不存副本**。契约本身只有 `AGENTS.md` 一份（Pi / Trae / WorkBuddy 都原生读取），无第二份执行卡。Pi 侧另有 `.pi/prompts/` 的 `/preflight`、`/wrap`、`/gate` 三个高频流程模板；其它工具按 AGENTS 第 2 节手动读取。

## 5. 失败闭环

门禁失败 → 定位根因 → 修代码 / 测试 / 文档 → 重跑失败项 → 跑完整级别门禁 → 全绿。

**禁令与卡住时的第一步见 AGENTS.md 第 7 节红线**（含 H23：先跑 `make env-guard` 排除环境）。本节只保留「重跑顺序」这一阶段特有信息。

## 6. 上下文与交接

- 每轮开工按 AGENTS 第 2 节恢复上下文。
- ADR 是方案的唯一载体；需求原文在卡片；术语在 CONTEXT。
- 收工前回填 ADR 交接（做到哪期 / 下一步 / 已知坑），再更新 CHANGELOG 与门禁。
- 需求移除时先删 ADR 与引用，再改代码（H8）。
