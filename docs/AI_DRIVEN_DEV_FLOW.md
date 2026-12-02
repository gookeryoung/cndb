# AI 驱动开发流（cndb）

> 阶段细则。执行契约、命令与分级见 [AGENTS.md](../AGENTS.md)；硬约束见 [CONSTRAINTS.md](CONSTRAINTS.md)；角色卡见 [.agents/skills/](../.agents/skills/)。
> 本文件只写「每个阶段特有的输入 / 动作 / 产出」，不重复 AGENTS 的命令、分级与红线。

## 1. 阶段总览

| 阶段 | 输入 | 动作 | 产出 | 人工卡点 |
|---|---|---|---|---|
| **A 需求** | 用户原句 | 拆 C1..Cn；粗查影响面 | 需求卡片 `docs/requirements/NNNN-*.md` | ✅ 需求确认 |
| **B 方案** | 需求卡片 | 核对代码；定不变量与分期 | S2 的 ADR（Proposed） | ✅ ADR 评审 |
| **C 实现** | 已确认方案 | 按 P0 → P1 → P2 小步实现 | 代码 / 迁移 / 前端 | — |
| **D 测试** | 与 C 同轮 | 按 H12 分层补测试 | 单测 / 接口 / 迁移 / 备份 / 前端 / e2e | — |
| **E 集成** | C + D 全绿 | 更新文档、回填 ADR、推送看 CI | CHANGELOG、文档、ADR 交接 | — |
| **F 发布** | E 全绿 + 授权 | push、bump、tag | 包 / Release | ✅ 上线 tag |
| **G 部署** | release 成功 | 观察部署与健康 | 生产实例 | 失败自动回滚 |

S0 / S1 / S2 的裁剪见 AGENTS §3.1：S0 直接从 C 开始，S1 从 A 开始但不写 ADR。

## 2. 阶段要点

### A 需求

- 需求原句逐字保留，作为唯一原文副本。
- 逐句拆 C1..Cn，每条落到 plugin / 表 / 字段 / 端点 / 页面 / 测试；未决问题清零。
- 粗查受影响代码并标候选 `file:line`，精查留给 B。
- 模板：`.agents/templates/requirement-card.md`。

### B 方案

- 只对 S2 产出 ADR；S1 的方案写入需求卡片。
- 口径表沿用 C1..Cn，只补设计落点；写清数据模型、判定入口、API、边界、迁移（幂等 + downgrade + 存量零迁移）、前端、测试、分期。
- 决策只写 D1..Dn 一处；结构以 [adr/TEMPLATE.md](adr/TEMPLATE.md) 为准。

### C 实现

- 插件分层 `plugins/<name>/{models,routers,schemas,services}`；动态表 DDL 走 SQLAlchemy Core；新表纳入 `backup_io`（H13 / H14）。
- 前端 `frontend/src/`，API 类型与后端对齐。
- 每期完成回填 ADR 的「落地状态 / 交接」；命令与预算见 AGENTS §3.3。

### D 测试

- 按 H12 分层：判定层单测 / 接口 / 迁移 / 备份往返 / 前端单测 / e2e；门槛见 H10 / H11。
- 断言行为而非实现细节；覆盖 ADR 的边界与例外。
- 失败只重跑失败项（`make retest`）；定向用 `make go`，不要手写 `-k`。
- 偶发失败（非代码回归）按 [FLAKY_TESTS.md](FLAKY_TESTS.md) 登记与定位：禁止用重跑/retry 变绿，已知文件用 `make test-flake FILE=... N=20` 压力复现。

### E 集成

- 跑 `make pre-push`，推送后确认 CI 全绿；阶段收尾才跑 `make check`。
- 改 `CONTEXT.md` 或增删 ADR 后重生生成物：`make context-split` / `make adr-index`，再 `make check-docs`。
- CHANGELOG 用 `make changelog-add`（不整读）；ADR 交接与落地状态同步回填。

### F 发布 / G 部署

- 先 `make changelog-archive VERSION=x.y.z`，再 `make push`、`make bump patch|minor|major`。
- 打 tag 前必须人工确认；tag 触发 [release.yml](../.github/workflows/release.yml)，成功后 [deploy-tencent.yml](../.github/workflows/deploy-tencent.yml) 下发。
- 部署判据 `/health`；失败先确认自动回滚，再查 TAT / 容器日志。

## 3. 失败闭环

门禁失败 → 定位根因 → 修代码 / 测试 / 文档 → 重跑失败项 → 完整对应级别（`make retest` → AGENTS §3.2）。禁令与红线见 AGENTS §7 与 `CONSTRAINTS.md`。

## 4. 上下文与交接

- ADR 是方案的唯一载体；需求原文在卡片；术语在 `CONTEXT.md`（读本域分片）。
- 交接写「做到哪期 / 下一步 / 已知坑」；需求作废或被替代即删除 ADR、索引行与全仓引用（H8）。
