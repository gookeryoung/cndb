# 需求卡片：并发模型（单进程单核天花板 → 多 worker / 长任务外置）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0218（S2，方案见 `docs/adr/0218-concurrency-model.md`）
- 来源 / 提出人：用户（健壮性 / 性能增强建议，批次 3 第 1 项）
- 日期：2026-12-05
- 关联 ADR：`docs/adr/0218-concurrency-model.md`（Proposed，待评审）

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 批次 3：**并发模型**：`workers=1` 是最大天花板，但开 `workers>1` 会破坏进程内缓存 / 限流器 / 线程登记表 / WAL 写锁四个既有不变量。三种落法（长任务外置 / Redis 承接 / 只读副本）代价差异大。

（上文为提案原文，逐字保留；本轮实现的目标由下方 C1..Cn 收敛。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「`workers=1` 是最大天花板」 | **不改默认并发度**：`serve --workers` 仍默认 1，多 worker 必须由运维显式开启且伴随 C4 的启动期校验。先做「让多 worker 变安全」的准备工作，再谈开不开 | `cli/main.py`、`core/config.py` | 单测：默认值仍为 1；开启多 worker 时校验逻辑生效 |
| C2 | 「长任务外置」 | 把**已知 CPU 密集 + 长时间**的三类路径从请求线程移出：文档导出（docx/pdf）、PPTX 转 PDF（已有 `pdf-worker` 容器先例）、导入解析。本轮只做**能力开关与降级**，不重写导出实现 | `services/export`、`services/preview/pptx_pdf.py`、`importing` | 单测：开关关闭时行为与现在完全一致（零回归）；开启时走外置路径 |
| C3 | 「进程内缓存 / 限流器 / 线程登记表」 | 为这三类进程内状态加上**多 worker 安全性声明与运行期校验**：启动时若检测到 `workers > 1` 且存在「必须单实例」的组件（定时刷新线程 / 进程内限流 / 线程登记表），**默认拒绝启动**并给出明确迁移指引（可用显式 `CNDB_ALLOW_MULTI_WORKER=1` 强制绕过，代价自负） | `app.py`（lifespan）、`core/cache.py`、`core/ratelimit.py`、`core/task_runner.py` | 单测：单 worker 通过；多 worker 默认拒绝；显式绕过时启动成功并打 WARNING |
| C4 | 「WAL 写锁」 | 多 worker + SQLite 的写锁竞争必须可观测：慢查询聚合里新增 `database is locked` 计数；`/api/health/ready` 暴露当前 worker 数与「进程内状态是否被多次初始化」的结论 | `core/slow_query.py`、`core/database.py`、`app.py` | 单测：锁冲突被计数；ready 载荷含 worker 诊断字段 |
| C5 | 「三种落法代价差异大」 | 本轮**只落 A 案（长任务外置 + 启动期校验）**，B 案（Redis 承接缓存/限流）与 C 案（只读副本）写进 ADR 作为「触发条件 + 代价」，不在本轮实现 | ADR | 评审确认触发条件可判定 |
| C6 | 边界 | 不做：真实拆分导出进程、引入 Redis、读写分离、`workers>1` 的压测基线（需真机多实例，另立需求） | — | 需求方确认 |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 并发度默认值 | `src/cndb/cli/main.py:283`（`--workers` 默认 1）、`:132`（`workers=1 if args.reload else args.workers`） | 单进程单核是当前吞吐上限 |
| 2 | 进程内缓存 | `core/cache.py`（`list_cache` / `meta_cache`，TTL+LRU） | 多 worker 各自持有 → 命中率下降、写后读到旧值窗口变大 |
| 3 | 进程内限流 | `core/ratelimit.py`（`SlidingWindowLimiter`，已用 `cachetools` 有界） | 多 worker 各算各的 → 实际阈值 × N，防爆破失效 |
| 4 | 线程登记表 | `core/task_runner.py`（`_threads` 列表） | 每 worker 独立，`join_all` 只等自己那份；**进程内后台任务会 N 份并发** |
| 5 | 启动期常驻线程 | `app.py:85`（存储快照）、`app.py:104`（FTS 校验）、`services/help/figures` | 多 worker 会起 N 份定时线程，重复写库 |
| 6 | SQLite 写锁 | `core/database.py:83`（`busy_timeout=5000`）、`:87`（WAL） | 多 worker 写竞争加剧，`database is locked` 概率上升 |
| 7 | 已有的外置先例 | `deploy/Dockerfile.pdf-worker`、`docker-compose.prod.yml:104`（`pdf-worker` 容器）、ADR 0129 | 长任务外置不是新概念，可直接复用这套形态 |
| 8 | 定时任务驱动 | `deploy/ops.sh`（cron 调 `cndb ops tick`） | 与 web worker 分离，说明「调度」已经在外置路径上 |
| 9 | 慢查询聚合 | `core/slow_query.py`（2026-12-05 新增） | 天然的锁冲突观测落点 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 本轮落哪个方案：**A 案（长任务外置 + 启动期校验）**，B/C 案只写触发条件。见 ADR D2。
- [x] 是否改默认 `workers`：**不改**（默认 1），多 worker 需显式开启 + 通过校验。见 ADR D1。
- [x] 多 worker 时如何处理常驻线程：**默认拒绝启动**，显式 `CNDB_ALLOW_MULTI_WORKER=1` 可绕过但打 WARNING。见 ADR D3。
- [x] 是否引入 Redis：**本轮不引入**（单机 SQLite 部署下是纯增运维成本），触发条件写进 ADR D4。
- [ ] 需求方确认卡片与 ADR（S2：需求确认 + ADR 评审，H5）

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [ ] 未决问题全部有结论，需求方确认（等人工确认后进入实现，H5）
