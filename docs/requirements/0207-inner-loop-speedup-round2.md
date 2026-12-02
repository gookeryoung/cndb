# 需求卡片：开发内环提速第二轮（单进程门禁 / 路径感知 / 增量覆盖率 / 上下文索引）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0207
- 来源 / 提出人：用户（2026-11-30 会话）
- 日期：2026-11-30
- 关联 ADR：无（S1，方案并入本卡片）；承接需求 0181（第一轮验证环节提速）

## 需求原句（逐字）

> 本身已有CICD，请优化开发流程，避免长时间的测试，提升使用大模型的开发效率。请给出建议。

后续确认（m00249）：

> 均按建议。

## 背景实测（2026-11-30，24 核 Windows，缓存热）

| 环节 | 命令 | 墙钟 | 备注 |
|---|---|---|---|
| 静态门禁 | `make check-fast` | **6s / 110+ 行输出** | 6 个 target 各自 `uv run`，每次启动约 0.4s；`adr-check` 一 ADR 一行 |
| 其中前端静态链 | `frontend-static` | **4.45s** | 占 75%，而多数轮次没改前端 |
| 后端全量 | `make test`（8112 例，`-n 24`） | **123.7s** | Top20 慢用例全是迁移 / 旧备份兼容（单例最高 14s） |
| 后端 + 覆盖率 | `make cov` | 与全量同量级 | 95% 门槛挂在全仓 500 个文件上 |
| 前端单目录 | `make test-frontend DIR=src/pages/home` | **5s / 16 例** | 已可用的 F1 快路 |
| `vitest related`（2 个源文件） | — | **29.4s / 542 例** | 图解析是主要成本 |
| `pytest --collect-only` | 全量 | 9s | 只收集 41 个文件时 1s |
| 单文件 pytest（含 `uv run`） | — | 0.93s | 固定开销占大头 |

三个判据问题：

1. **`BACKEND_DANGER` 粒度太粗**：`src/cndb/core/`（19 文件）与 `src/cndb/models/`（16 文件）整目录触发全量；最近 40 个提交命中 3 次，定向价值归零。
2. **`verify_changed` 的后端零命中会回退全量**：最近 40 个提交里有 30 个走「跳过」，说明筛选面还有大量未被识别的模块。
3. **上下文预算**：`CONTEXT.md` 73 KB、`docs/adr/` 2.4 MB / 101 个文件；Agent 每轮无法也不该全读。

另：开工时基线已红（未跟踪测试文件触发 `RUF059`、`documents_scene_api` 2 例红），而流程没有「开工先验基线」的一步，导致发现时已写了一半代码。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「避免长时间的测试」 | 覆盖率内环改**增量**：新增 `make cov-changed`，只对本次变更的 `src/cndb` 文件判 95%，阈值 / 行分支 / 排除规则与 `[tool.coverage.report]` 完全一致；全仓 `fail_under` 仍归 `make cov` / CI（H10 不改） | `scripts/cov_changed.py`、`Makefile` | 改动单个模块时只测该模块且门槛同口径；变更文件无任何测试 import 时判失败 |
| C2 | 「避免长时间的测试」 | 收紧 `BACKEND_DANGER`：`core/` 与 `models/` 退回到 import 前缀粒度，「命中 >60% 回退全量」保留为 fail-safe；danger 只留真正逃出 import 图的部分（conftest / helpers / fixtures / 依赖 / pytest 配置 / app.py / alembic） | `scripts/verify_changed.py` | 改 `core/cache.py` 不再整目录回退；conftest 等仍回退 |
| C3 | 「优化开发流程」 | 新增 `make preflight`：环境 + 脏工作区 + 上一轮失败项 + F0 门禁一次给出，≤2s；失败即先修基线 | `scripts/preflight.py`、`Makefile`、`AGENTS.md` 2 节 | 基线红时 exit 1 并指到具体步骤；绿时一行 `PREFLIGHT ok` |
| C4 | 「避免长时间的测试」 | F0 门禁**单进程 + 路径感知 + 单行输出 + 自测耗时**：新增 `scripts/gates.py`，导入治理脚本、直呼 ruff / pyrefly，无 `frontend/**` 改动则跳过前端链；每次运行写 `.gate/timings.jsonl`，`make gate-report` 看 p50 / p90 | `scripts/gates.py`、`scripts/gate_report.py`、`Makefile` | `make check-fast` ≤2s / 成功 1 行；`make check-docs` ≤0.3s |
| C5 | 「提升使用大模型的开发效率」 | ADR 索引化：生成 `docs/adr/INDEX.md`（一行一 ADR：编号 / 标题 / Status / 需求卡片 / 主代码落点），提供 `--grep`；新鲜度由门禁校验（勿手改） | `scripts/adr_index.py`、`scripts/gates.py`、`AGENTS.md` 2 节 | 全目录 2.4 MB → 索引约 26 KB；新增 ADR 未重生索引即门禁失败 |
| C6 | 「提升使用大模型的开发效率」 | 术语按域分片：生成 `docs/context/<domain>.md`，术语唯一来源仍是 `CONTEXT.md`（单一来源不破），新鲜度由门禁校验 | `scripts/context_split.py`、`AGENTS.md` 1 / 2 节 | 125 条术语一条不少地各落一片；改 `CONTEXT.md` 未重生即门禁失败 |

## 不做的事（与需求方确认的边界）

- 0207 当期不改 CI 结构：前端 3 分片 + e2e 4 分片 + blob 合流已经合理（2026-12-03 的 CI/CD 专项已另行调整，见 CHANGELOG）。
- 不放宽任何门槛：95% 阈值、双覆盖门槛、e2e 硬门禁、`fail_under` 全部不动（H9–H12）。
- 不给迁移 / 备份往返用例打 `slow` 标记（H12 / H13 口径），内环只是换筛选面，不减免必跑项。
- 不引入远端 pre-commit hook、不改 git config、不动 `--no-verify`（H1 / H6）。

## 现状影响面（已核实）

| # | 受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 静态门禁编排 | `Makefile:172`（旧 `check-fast`） | 6 个 target 串行，输出 110+ 行 |
| 2 | 覆盖门口径 | `Makefile:134`（`cov`）、`pyproject.toml:[tool.coverage.report]` | 全仓 95%，内环无增量版本 |
| 3 | 定向筛选 | `scripts/verify_changed.py:63`（`BACKEND_DANGER`） | 整目录 danger |
| 4 | 术语与 ADR 体积 | `CONTEXT.md`、`docs/adr/` | 73 KB / 2.4 MB，无机器可读速查表 |
| 5 | 开工流程 | `AGENTS.md` 2 节 | 缺「先验基线」一步 |

## 落地结果（2026-11-30）

| C | 落地位置 | 实测 / 验收 |
|---|---|---|
| C1 | `scripts/cov_changed.py`、`make cov-changed` | 变更 5 个 `src/cndb` 文件时只判这 5 个（余下 500 个不参与）；无测试 import 的变更文件判失败；`--dry-run` 可先看计划 |
| C2 | `scripts/verify_changed.py` 的 `BACKEND_DANGER` + `plan_frontend_direct` | `core/` / `models/` 不再整目录回退（`tests/test_verify_changed.py` 补钉两条）；纯测试文件的变更直接 `vitest run`，省掉 29s 图解析 |
| C3 | `scripts/preflight.py`、`make preflight`、`AGENTS.md` 2 节 | 本仓库实测：脏工作区 + 2 例 lastfailed + 门禁红 → `PREFLIGHT FAIL` 并指名步骤；`tests/test_inner_loop_tools.py` 5 例 |
| C4 | `scripts/gates.py`、`scripts/gate_report.py`、`make check-fast` / `check-docs` / `gate-report` | 治理 3 步 **0.10s**（原 0.65s）；`check-docs` 0.10s / 2 行；后端改动不再触发 4.45s 前端链；成功输出 1 行；`.gate/timings.jsonl` 已可读出 p50 / p90 |
| C5 | `scripts/adr_index.py`、`docs/adr/INDEX.md`、`make adr-index` | 99 份 ADR → 26 KB 索引；`--grep` 定位模块归属；过期即 `make adr-check` 失败（`tests/test_adr_index.py` 7 例） |
| C6 | `scripts/context_split.py`、`docs/context/*.md`、`make context-split` | 125 条 → 10 个分片（最大 design 15 条 / documents 33 条）；行数守恒有断言；过期即门禁失败（`tests/test_context_split.py` 8 例） |

## 未决问题

- [x] 增量覆盖率会不会放宽口径 → 不会：阈值与排除规则读同一份 `[tool.coverage]` 配置，全仓门槛仍在 CI。
- [x] 生成物会不会变成第二份权威 → 不会：文件头写明「机器生成、勿手改 + 唯一来源」，且过期即门禁失败。
- [x] 路径感知会不会漏跑前端检查 → 不会：任何 `frontend/**` ts/tsx/配置 / lock 改动都触发；CI 侧仍跑全量前端门禁。

## 卡点

- [x] 每条需求句都有 C 编号约束。
- [x] 未决问题全部有结论，需求方（m00249）已确认「均按建议」。
