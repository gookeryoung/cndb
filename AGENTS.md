# AI 开发入口（cndb）

> 本文件是每轮开发的唯一入口，只写“做什么 / 何时停 / 去哪里看”。
> 阶段细则见 [AI_DRIVEN_DEV_FLOW](docs/AI_DRIVEN_DEV_FLOW.md)，硬约束编号见 [CONSTRAINTS](docs/CONSTRAINTS.md)。
> 工具适配只靠**原生约定**，不存副本：`AGENTS.md`（本文件，Pi / Trae / WorkBuddy 均原生读取）+ `.agents/skills/*/SKILL.md`（Agent Skills 规范目录，三者均自动发现）。Pi 额外的 prompt 模板在 `.pi/prompts/`。
> 同一规则只在一个文件维护；其他位置只写一句摘要 + 链接 / H#，不复制完整口径。

## 1. 唯一来源

| 内容 | 唯一来源 | 说明 |
|---|---|---|
| 执行契约 | `AGENTS.md` | 开工顺序、S/L 分级、实施与收工流程 |
| 阶段流水线 | `docs/AI_DRIVEN_DEV_FLOW.md` | 需求 → 方案 → 代码 → 测试 → 门禁 → 发布 |
| 硬约束 H1..Hn | `docs/CONSTRAINTS.md` | 违反即打回；`make constraint-check` 校验 |
| 术语 | `CONTEXT.md` | 业务 / 架构名词；按域分片 `docs/context/<domain>.md` 由 `make context-split` 生成（勿手改） |
| 决策与交接 | `docs/adr/NNNN-*.md` + `docs/adr/README.md` | 方案、不变量、落地状态、下一步、已知坑；一行一 ADR 的速查表 `docs/adr/INDEX.md` 由 `make adr-index` 生成（勿手改） |
| 需求原文与 C1..Cn | `docs/requirements/NNNN-*.md` | ADR 只引用，不复制 |
| 角色操作卡 | `.agents/skills/*/SKILL.md` | 4 个角色，见第 6 节；Agent Skills 规范目录，Pi / Trae / WorkBuddy 均自动发现，不存副本 |
| AI 规则地图 | `.agents/README.md` | 一行一条「想知道什么 → 读哪里」；不存正文（本表之外唯一的导航入口） |

## 2. 开工顺序（换会话 / 换 Agent 必做）

1. 读本文件（`AGENTS.md` 是唯一契约，各工具均原生读取，无第二份执行卡）。
2. **按需读取，不整读大文件**（体积实测见 `.agents/README.md`「上下文成本」）：
   - 术语：只读本域分片 `docs/context/<domain>.md`（约 1–4 KB，由 `make context-split` 从 `CONTEXT.md` 生成），不要整读 76 KB 的 `CONTEXT.md`。
   - 约束：在 `docs/CONSTRAINTS.md` 里按 H 编号检索（`rg -n "H31" docs/CONSTRAINTS.md`），不整读；需要上下文时连带读到下一条 H 编号为止。
   - 单份 ADR：按需读目标 ADR 的「落地状态 / 交接」两节，不必整份读 200–400 行的正文。
   - 找 ADR：优先 `make adr-find Q=<关键词>`（按标题 / 文件名 / 代码落点，只回匹配行，不必读 26 KB 的 INDEX）；需要全貌时再读 `docs/adr/INDEX.md`（一行一 ADR）；**不要整目录遍历** `docs/adr/`。
3. 对表 `docs/CONSTRAINTS.md`（按 H 编号检索，不整读）：设计触碰任一 H# 时先核对口径。
4. 跑 `make preflight`（≤2s）：环境 / 脏工作区 / 上一轮失败项 / F0 门禁一次给出；它 FAIL 就先修基线。纯文档改动可直接用 `make check-docs`（同一脚本的治理子集）。
5. 先给任务定级（第 3 节），再决定是否写卡片 / ADR。

不要假设上一轮门禁全绿；基线失败先修基线，不把失败带进新改动。

## 3. 分级：先定性，再选流程

### 3.1 需求级（S）

| 级别 | 判定 | 产物 | 人工卡点 |
|---|---|---|---|
| **S0 小改** | bug 修复、文案 / 样式微调、单点改动，无数据 / 接口 / 权限口径变化 | 无卡片、无 ADR | 意图确认 |
| **S1 常规功能** | 跨 2+ 模块，多约束但无架构分叉 | 需求卡片（可轻量），方案并入卡片 | 需求确认 |
| **S2 重大项** | 数据 / 迁移 / 备份、权限 / 安全、架构 / 对外契约变化，或方案有实质分叉 | 需求卡片 + ADR | 需求确认 + ADR 评审 |

拿不准升一级；实现中发现设计分叉，S1 升 S2 补 ADR。

### 3.2 门禁级（L，按改动文件路径判定）

| 级别 | 范围 | 必跑 | 跳过 |
|---|---|---|---|
| **L0 文档** | 仅 `*.md` | `make check-docs`（含生成物 `docs/adr/INDEX.md` / `docs/context/*.md` 的新鲜度） | 测试 / 前端门禁 |
| **L1 配置** | `Makefile`、依赖 / lock、`scripts/`、CI、`deploy/`、前端配置 | `make check-fast`；触及测试发现 / 依赖 / 打包 / CI 行为时加 `make test`（或推分支让 CI 跑） | `cov` / `frontend-coverage` / `e2e` |
| **L2 代码** | `src/`、`tests/`、`frontend/src`、`frontend/tests`、`migrations/` 等 | `make go`（F0 + 定向测试）；动 `frontend/` 时预推送前 `make pre-push`（含 build 尾校验 + 体积预算）；阶段收尾 / 发版 / 改覆盖率口径 / 离线时才 `make check` | — |

- 混合改动按最高级执行；拿不准按 L2（fail-safe）。
- **本地只做快反馈，CI 是唯一全量裁判**：CI 的 `changes` job 按 `backend` / `frontend` / `adr` 分流（`.github/workflows/ci.yml`），后端改动不再拉起前端 job，前端改动不再跑全量 pytest。本地重复 CI 的全量只会把反馈周期拉长数十倍。
- L2 执行链按 H4：`make check-fast` → `make go`（定向）→ 更新文档 → `make push`；全量 `make test` / `make check` 由 CI 裁定，本地只在阶段收尾 / 离线复现时跑。
- **CI 的 build 尾部本地也要能过**：`frontend-build` 跑 `pnpm build`（含 `check-browser-compat --strict` + `scene-gate`）与 `pnpm bundle:budget`，本地由 `make pre-push` 内的 `gates.py --build` 覆盖（动前端才触发，约 25s）。2026-11-29 的教程 chunk 超限（33.70 > 33.69 KiB）、Chromium 81 兼容违规都属于「`make check` 绿、CI 红」这一类。

### 3.3 验证漏斗与耗时预算

内环按成本递增分四级，**只决定「多快拿到反馈」，不减免 3.2 的必跑项**：

| 级 | 命令 | 用途 | 预算 |
|---|---|---|---|
| **F0 静态** | `make check-fast` | 每轮改完立刻跑，红了先修 | ≤2s |
| **F1 定向** | `make go`（=`check-fast` + `verify-changed`）；`make cov-changed`；前端小改用 `make test-frontend DIR=<目录或文件>` | 按 git 变更只跑相关测试与**变更文件**的覆盖率门槛；`test-frontend` 直接把路径交给 vitest、不做 related 图计算，单目录通常几秒 | ≤60s |
| **F2 预推送** | `make pre-push` | F0 + 定向测试 +（动前端才）build 尾校验 + 体积预算；**不跑全量** | ≤2min |
| **F3 收尾 / 离线** | `make flow` / `make check` / `make e2e-affected` | 阶段收尾、发版、CI 不可用时才跑；全量 pytest / 前端覆盖率 / e2e 平时由 CI 分片执行 | 按需 |

- **开工先跑 `make preflight`**（≤2s）：环境 + 脏工作区 + 上一轮失败项 + F0 门禁一次给出。`PREFLIGHT FAIL` 时先修基线，不要把已有红带进新改动。
- **F0 是一个进程**：`make check-fast` 实际执行 `scripts/gates.py`（导入治理脚本 + 直呼 ruff / pyrefly，不再每个检查单独走一次 `uv run`），成功只打一行 `GATE ok ...`，失败才把出错步骤的原输出打出来。纯后端 / 文档改动不再触发前端静态链（旧行为每次都花 4.5s）。
- **F0 耗时自己量**：每次运行追加一行到 `.gate/timings.jsonl`，`make gate-report` 看 p50 / p90；超预算会 warn——慢下来先量再改，不要靠加规则解决。

- **F1 不替代 CI 全量**：`verify-changed` / `test-frontend` 是快速反馈，提交前跑 `make pre-push` 即可；全量 pytest、前端覆盖率、build 尾部与 e2e 由 CI 裁定，只有阶段收尾 / 离线复现才在本地跑 `make flow` / `make check`。
- **早推分支换并行反馈**：需要全量结论时先 `git push` 到功能分支让 CI 并行跑，本地继续下一件事；不要把本地阻塞在全量套件上。推送仍按 H6（未授权不直推 main/master）。
- **F1 偏向多跑**：命中共享基础设施或筛选面过宽时自动回退全量；一个都没筛出也回退，不凭静态分析判定「无需验证」。
- **`make go` 不自作主张跑全量**（`verify_changed.py --strict-targeted`）：需要回退全量时直接 exit 3 并提示改用 `make pre-push`（定向 + 前端 build）或 `make flow`（全量），避免「快检」悄悄变成 3 分钟。
- **内环禁止直接跑 F2 当反馈**（2026-12-02 实例）：改一处前端文案 / 单个组件，就去跑 `make check-frontend`（313 文件 / 约 3900 例 / 3 分钟）属于**用全量当反馈**，既超预算又把反馈周期拉长数十倍。正确顺序是 `make test-frontend DIR=<改动目录>` → 提交前一次 F2。
  - 反例：改 `pages/home/HomeLanding.tsx` 后直接 `make check-frontend`（3min）；正例：`make test-frontend DIR=src/pages/home`（**4.7s**，16 例）。
  - 注意 `scripts/verify_changed.py` 把 `frontend/src/index.css` / `frontend/src/test/*` 等列为「命中即回退全量」——这类改动**不豁免提交前的 F2**，但同样不必每轮都跑，改完仍先用 `test-frontend` 定位红点。
- **只重跑失败**：`make retest` 读 pytest `lastfailed`；`lastfailed` 为空时会显式回退全量（`pytest --lf` 在空缓存下会静默跑全量，别直接用它）。
- **覆盖率内环用 `make cov-changed`**：只对**本次变更的 `src/cndb` 文件**判 95%（阈值 / 行分支 / 排除规则与 `[tool.coverage.report]` 完全一致，不放宽），全仓 `fail_under` 仍归 `make cov` / CI（H10 不变）。变更文件若没有任何测试 import，直接判失败而不是忽略。
- **不要手写 `-k` 自查**：`-k` 是「文件路径 + 用例 id」的子串匹配，一条 `-k "a or b or c"` 常常命中全量 1/4；定向反馈用 `make verify-changed`。`pytest.ini` 已默认 `-n auto --maxprocesses=32`，裸 `pytest` 也并行（细节见 `docs/AI_DRIVEN_DEV_FLOW.md` 3 节）。
- **超预算时先量后改**：打印分段耗时定位固定开销（环境启动、setup、seed），再针对性优化；不得用跳过用例、放宽覆盖率、`--no-verify` 换时间（H9–H12、H1）。
- **e2e 复用**：`make e2e-reuse SPEC=...` 复用已 seed 的服务器，仅本地内环；默认路径与 CI 仍每次全新 seed。

## 4. 实施循环

1. **需求 / 方案**：S1 先落需求卡片；S2 再写 ADR，`Proposed → Accepted` 前完成人工评审。
2. **小步实现**：S2 按 P0 → P1 → P2；每期一个内聚改动，禁止把多期混成一次提交。
3. **内环**：每次改完跑 `make go`（F0 + 定向测试，≤60s）；红了先修，不继续堆代码。
4. **测试同轮**：单测 / 接口 / 迁移与备份 / 前端 / e2e 按 H12 分层补齐，不留“以后再补”。
5. **回填**：每期完成更新 ADR `落地状态` 与 `交接`；需求变更先改 ADR 再改代码。
6. **移除**：需求作废或被替代时，直接删除 ADR、索引行与全仓引用；不保留 Superseded / Deprecated，编号不复用（H8）。

## 5. 收工与提交

1. 按第 3.2 节跑到对应级别全绿；机器类 H 条目的命令必须绿。
2. 更新 `CHANGELOG.md`（带 `(ADR NNNN Pn)`，S0 / S1 正常写条目）与相关文档。**用 `make changelog-add` 写入，不要整读文件**；单条条目控制在 ~1 KB（一句话结论 + 链接），设计细节写 ADR / 提交信息。`CHANGELOG.md` 只保留 `[未发布]`，已发布历史在 `docs/releases/<version>.md`；发版时用 `make changelog-archive VERSION=x.y.z` 把当期条目移出（ADR 落地门禁同时扫描两处）。
3. commit 用 conventional commits（H2）：L0 `docs:`，L1 `chore:` / `ci:` / `build:`，L2 `feat:` / `fix:` / `refactor:` / `test:`。
4. 禁止 `--no-verify`、禁止跳过 prek（H1）；不擅自改 git config；未授权不 force push、不直推 main/master、不打 tag（H6）。
5. 推送按 H4 / H6；打 tag 与生产部署是人工卡点，未确认不执行。

## 6. AI 驱动结构（4 个角色）

| 阶段 | 角色 Skill | 产出 | 人工卡点 |
|---|---|---|---|
| A 需求 + B 方案 | `spec-writer` | 需求卡片；S2 的 ADR | 需求确认 / ADR 评审 |
| C 实现 + D 测试 | `implementer` | 代码、迁移、测试 | — |
| E 门禁 | `gate-runner` | 全绿门禁与自愈记录 | — |
| F 发布 + G 部署 | `release-manager` | 推送、tag、发布、部署 | 上线 tag |

阶段输入 / 产出 / 门禁的完整表以 `docs/AI_DRIVEN_DEV_FLOW.md` 为准。

## 7. 红线（完整口径在 CONSTRAINTS）

- 先方案后代码：S1 / S2 未经人工确认不得进入实现（H5）。
- 门禁失败只修根因：不跳过用例、不放宽覆盖率、不注释断言、不用参数绕过（H9-H12、H23）。
- 数据 / 权限 / 导出 / 部署类改动必须同时满足 `CONSTRAINTS.md` 对应 H 条目。
- 两条规则冲突时从严执行；与 ADR 冲突时先改 ADR 与台账，再写码。
- H 条目新增 / 修改 / 删除须人工确认，LLM 不得自行放宽。
