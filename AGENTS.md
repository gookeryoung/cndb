# AI 开发入口（cndb）

> 唯一执行契约：只写「做什么 / 何时停 / 去哪里看」，不写历史与实现细节。
> 阶段细则 → [AI_DRIVEN_DEV_FLOW](docs/AI_DRIVEN_DEV_FLOW.md)；硬约束 H1..Hn → [CONSTRAINTS](docs/CONSTRAINTS.md)。
> 工具适配只靠原生约定：`AGENTS.md` + `.agents/skills/*/SKILL.md`（Pi / Trae / WorkBuddy 均自动发现）。同一规则只在一个文件维护，其它位置只写摘要 + 链接 / H#。

## 1. 唯一来源

| 内容 | 唯一来源 |
|---|---|
| 执行契约（开工、定级、实施、收工） | `AGENTS.md` |
| 阶段流水线 A–G | `docs/AI_DRIVEN_DEV_FLOW.md` |
| 硬约束 H1..Hn（`make constraint-check` 校验） | `docs/CONSTRAINTS.md` |
| 术语（按域分片，生成物） | `CONTEXT.md` → `docs/context/<domain>.md` |
| 决策 / 不变量 / 落地状态 / 交接 | `docs/adr/NNNN-*.md`；速查 `docs/adr/INDEX.md` |
| 需求原文与 C1..Cn | `docs/requirements/NNNN-*.md` |
| 4 个角色操作卡 | `.agents/skills/*/SKILL.md` |
| 读什么 / 体积 / 上下文成本 | `.agents/README.md` |

## 2. 开工顺序（换会话 / 换 Agent 必做）

1. 读本文件，给出 S 级 + L 级（第 3 节），再决定是否写卡片 / ADR。
2. **按需读取，不整读大文件**：术语只读本域分片；H 按编号检索（`rg -n "H31" docs/CONSTRAINTS.md`）；ADR 用 `make adr-find Q=<关键词>`，命中后只读「落地状态 / 交接」两节。体积与读法见 `.agents/README.md`。
3. 跑 `make preflight`（≤2s，环境 + 脏工作区 + 上一轮失败 + F0）。`PREFLIGHT FAIL` 先修基线，不把红带进新改动。
4. 设计触碰任一 H# 时先核对口径；S1 / S2 先出卡片 / ADR，等人工确认再写码（H5）。

## 3. 分级：先定性，再选流程

### 3.1 需求级（S）

| 级别 | 判定 | 产物 | 人工卡点 |
|---|---|---|---|
| **S0 小改** | bug 修复、文案 / 样式微调、单点改动，无数据 / 接口 / 权限口径变化 | 无卡片、无 ADR | 意图确认 |
| **S1 常规功能** | 跨 2+ 模块，多约束但无架构分叉 | 需求卡片（方案并入） | 需求确认 |
| **S2 重大项** | 数据 / 迁移 / 备份、权限 / 安全、架构 / 对外契约变化，或方案有实质分叉 | 需求卡片 + ADR | 需求确认 + ADR 评审 |

拿不准升一级；实现中发现设计分叉，S1 升 S2 补 ADR。

### 3.2 门禁级（L，按改动路径判定）

| 级别 | 范围 | 必跑 |
|---|---|---|
| **L0 文档** | 仅 `*.md` | `make check-docs`（治理门禁 + 文档质量 + 生成物新鲜度；单跑文档质量用 `make doc-lint`） |
| **L1 配置** | `Makefile`、依赖 / lock、`scripts/`、CI、`deploy/`、前端配置 | `make check-fast`；触及测试发现 / 依赖 / 打包 / CI 行为时加 `make test`，或推分支让 CI 跑 |
| **L2 代码** | `src/`、`tests/`、`frontend/src`、`frontend/tests`、`migrations/` | `make go`；动 `frontend/` 时预推送前 `make pre-push`；阶段收尾 / 发版 / 改覆盖率口径 / 离线时才 `make check` |

- 混合改动按最高级；拿不准按 L2（fail-safe）。
- **本地只做快反馈，CI 是唯一全量裁判**：CI 的 `changes` job 按 `backend` / `frontend` / `adr` / `runtime` 分流，无关 job 不陪跑。本地重复全量只会把反馈周期拉长。
- L2 执行链按 H4：`make check-fast` → `make go` → 更新文档 → `make push`；全量 `make test` / `make check` 由 CI 裁定。
- CI 的 `frontend-build` 尾部（`check-browser-compat --strict` + `scene-gate` + `bundle:budget`）由 `make pre-push` 内的 `gates.py --build` 本地覆盖（动前端才触发）。

### 3.3 反馈速度与耗时预算

F 级只决定「多快拿到反馈」，**不减免 3.2 的验证集**：

| 级 | 命令 | 用途 | 预算 |
|---|---|---|---|
| **F0 静态** | `make check-fast` | 每轮改完立刻跑 | ≤2s |
| **F1 定向** | `make go`（F0 + 本次变更相关测试）；`make cov-changed`；`make test-frontend DIR=<路径>` | 日常内环 | ≤60s |
| **F2 预推送** | `make pre-push`（F0 + 定向 + 动前端才 build / budget） | 提交前一次 | ≤2min |
| **F3 收尾 / 离线** | `make flow` / `make check` / `make e2e-affected` | 阶段收尾、发版、CI 不可用 | 按需 |

- 开工先 `make preflight`；F0 是单进程 `scripts/gates.py`，成功一行，无前端改动不跑前端链。
- `make go` 用 `--strict-targeted`：变更无法收窄时 exit 3 并指到 `make pre-push` / `make flow`，不把快检悄悄变成 3 分钟。
- 不要用全量当反馈：前端改动先 `make test-frontend DIR=<目录>`；`make check-frontend` 只在收尾 / CI 跑。
- `verify-changed` 命中共享设施、筛面 >60% 或零命中时回退全量（宁慢不漏）；`go` 据此拒绝，而不是替你跑全量。
- 只重跑失败：`make retest`；覆盖率内环：`make cov-changed`（阈值与全仓一致，H10 不放宽）。
- 不要手写 `-k` 自查；不跳过用例、不注释断言、不放宽覆盖率、不用 `--no-verify`（H1、H9–H12）。
- 需要全量结论时早推功能分支让 CI 并行跑（未授权不直推 main/master，H6）；e2e 本地复现用 `make e2e-reuse SPEC=...`，全量 e2e 归 CI。

## 4. 实施循环

1. **方案**：S1 落卡片；S2 写 ADR 并人工评审为 Accepted（H5）。
2. **小步**：S2 按 P0 → P1 → P2，每期一个内聚改动。
3. **内环**：每改完 `make go`；红了先修，不堆代码。
4. **测试同轮**：单测 / 接口 / 迁移与备份 / 前端 / e2e 按 H12 分层补齐，不留「以后再补」。
5. **回填**：每期更新 ADR「落地状态 / 交接」；需求变更先改 ADR 再改代码。
6. **移除（作废即删）**：ADR 被替代或需求作废时，**删除 ADR 文件 + `docs/adr/INDEX.md` / `README.md` 索引行 + 全仓引用**（代码注释、测试、CSS 注释、文档、prompts）；已落地且无 ADR / 无代码 / 无其它卡片引用的 S0/S1 需求卡一并删除（追溯走 git log）。不保留 `Superseded` / `Deprecated`；删除前先迁移仍生效的 H 条目 / 不变量（H8、H26、H27）。编号不复用，缺口是正常历史。

## 5. 收工与提交

1. 按 3.2 跑到对应级别全绿；CI 同口径通过。
2. 用 `make changelog-add` 写 `CHANGELOG.md`（不整读）：一条一语 + `(ADR NNNN Pn)`，≤1 KB，细节写 ADR / 提交信息；历史在 `docs/releases/`，发版用 `make changelog-archive VERSION=x.y.z`。
3. conventional commits（H2）：L0 `docs:`；L1 `chore:` / `ci:` / `build:`；L2 `feat:` / `fix:` / `refactor:` / `test:`。
4. 禁止 `--no-verify`、跳过 prek、改 git config、未授权 force push / 直推 main / 打 tag（H1、H6）。
5. 打 tag 与生产部署是人工卡点，未确认不执行。

## 6. 角色

| 阶段 | Skill | 产出 | 人工卡点 |
|---|---|---|---|
| A 需求 + B 方案 | `spec-writer` | 需求卡片；S2 的 ADR | 需求确认 / ADR 评审 |
| C 实现 + D 测试 | `implementer` | 代码、迁移、测试 | — |
| E 门禁 | `gate-runner` | 全绿门禁与自愈记录 | — |
| F 发布 + G 部署 | `release-manager` | 推送、tag、发布、部署 | 上线 tag |

阶段输入 / 产出 / 门禁的完整表以 `docs/AI_DRIVEN_DEV_FLOW.md` 为准。

## 7. 红线

- 先方案后代码：S1 / S2 未经人工确认不得进入实现（H5）。
- 门禁失败只修根因：不跳过用例、不放宽覆盖率、不注释断言、不用参数绕过（H1、H9–H12、H23）。
- 红线口径以 `docs/CONSTRAINTS.md` 为准；规则冲突时从严，与 ADR 冲突时先改 ADR 与台账再写码。H 条目增改删须人工确认，LLM 不得自行放宽。
- **ADR 作废即删**：被替代 / 需求作废的 ADR 连同索引行与全仓引用一起删除，不写「已废弃」文档（H8）。
