# ADR 0218: 并发模型（先让多 worker 变安全，再谈开不开）

Status: Proposed（P0/P1/P2 已落地，待人工确认转 Accepted）
Date: 2026-12-05
Related: `src/cndb/cli/main.py`、`src/cndb/app.py`、`src/cndb/core/config.py`、`src/cndb/core/cache.py`、`src/cndb/core/ratelimit.py`、`src/cndb/core/task_runner.py`、`src/cndb/core/slow_query.py`、`src/cndb/core/database.py`、`deploy/Dockerfile.pdf-worker`、`docker-compose.prod.yml`、`docs/adr/0129-pptx-async-pdf-preview.md`、`docs/adr/0043-datasource-write-path-overhead.md`
需求卡片: `docs/requirements/0218-concurrency-model.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「`workers=1` 是最大天花板」 | 保留默认 1；新增 `CNDB_ALLOW_MULTI_WORKER`（默认 false）作为**唯一**开启多 worker 的闸门，且在 lifespan 里做启动期校验（D3） |
| C2 | 「长任务外置」 | 复用 `pdf-worker` 的形态，把「导出 docx/pdf」与「导入解析」标记为 `LONG_RUNNING_PATHS`，由 `CNDB_LONG_TASK_MODE`（`inline` 默认 / `defer`）控制；`defer` 下返回 202 + 任务标识（**本轮只落开关与降级路径，不重写导出实现**，D5） |
| C3 | 「进程内缓存 / 限流器 / 线程登记表」 | lifespan 启动期自检：列出会被「多 worker 各持一份」破坏的组件；默认**拒绝启动**并给出迁移指引（D3） |
| C4 | 「WAL 写锁」 | 慢查询聚合新增锁冲突计数（`database is locked` 单独归类），`/api/health/ready` 增加 `workers` 与 `singleton_state` 诊断字段（D6） |
| C5 | 「三种落法代价差异大」 | 只落 A 案；B（Redis）/ C（只读副本）写触发条件与代价（D4），不实现 |
| C6 | 边界 | 不拆真实导出进程、不引 Redis、不做读写分离、不做多实例压测基线 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论；ADR 新发现的条目追加编号。无需求卡片时，「与卡片的关系」列改为「对应约束」（C1..Cn）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 默认 `--workers 1`，`reload` 时强制 1 | `cli/main.py:283`、`:132` | 单进程单核是吞吐上限；CPU 密集请求互相排队 | 确认（C1） |
| 2 | 进程内 TTL+LRU 缓存（`list_cache` / `meta_cache`） | `core/cache.py:101`（`TTLCache`） | 多 worker 各持一份 → 命中率≈1/N；写后读到旧值窗口变大（TTL 10s 兜底仍在） | 确认（C3） |
| 3 | 进程内滑窗限流（已用 `cachetools` 有界） | `core/ratelimit.py:20` | 多 worker 各算各的 → 实际阈值 × N，**防爆破实际失效** | 确认（C3） |
| 4 | 线程登记表 `_threads` | `core/task_runner.py:30` | 每 worker 独立；`join_all` 只等自己那份，且**同一后台任务会 N 份并发**（导入写同表已有写闸，但治理 / 流水线没有） | 确认（C3） |
| 5 | 启动期常驻线程：存储快照 / FTS 校验 / 帮助图示 | `app.py:85`、`app.py:104`、`help/services/figures/store.py:276` | 多 worker 会起 N 份定时线程，**重复写库** | 新增：必须纳入自检清单 |
| 6 | SQLite `busy_timeout=5000` + WAL | `core/database.py:83`、`:87` | 多 worker 写竞争加剧；`database is locked` 概率上升但**不必然崩**（有 busy 等待） | 确认（C4） |
| 7 | 已有外置容器先例：`pdf-worker`（仅内网、独立镜像、token 鉴权） | `deploy/Dockerfile.pdf-worker`、`docker-compose.prod.yml:104`、ADR 0129 | 长任务外置的形态已存在且被验证过，不需要新造 | 确认（C2 / D5） |
| 8 | 定时调度已外置为 cron 调 `cndb ops tick` | `deploy/ops.sh:9` | 「调度」不在 web 进程里，多 worker 不影响它 | 排除：无需改造 |
| 9 | 慢查询聚合（2026-12-05 新增） | `core/slow_query.py` | 天然的锁冲突观测落点，且有界、零开销 | 确认（C4） |
| 10 | 导入有「同表写闸」`_exclusive_table_write` | `tables/services/importing/import_tasks.py:91` | 单进程内有效；**多 worker 下失效**（跨进程） | 新增：多 worker 的隐藏风险 |
| 11 | 数据源同步已用 DB 租约单飞 | `datasource/services/scheduler.py:62`（`acquire_lease`） | 多 worker 下**仍然安全**（租约是 DB 行级原子 UPDATE） | 排除：无需改造 |

**核心缺陷（需求要补的）**：`workers=1` 让所有请求排在同一核上，而项目里同时存在 4 类「只在一个进程里成立」的假设（缓存 / 限流 / 线程登记 / 单表写闸）。直接抬 `--workers` 会静默破坏它们——**不是崩，而是阈值失效、任务重复、写闸失灵**，这类故障最难从现象反推原因。

设计目标（不变量）：

- **I1 默认安全**：默认配置（`workers=1`）下行为与今天**逐字相同**，零回归。
- **I2 多 worker 必须显式**：开多 worker 需要同时满足「显式环境变量 + 通过启动期自检」，任何一项不满足即**拒绝启动**并给出可执行指引（而不是带病运行）。
- **I3 单实例语义可判定**：每个「必须单实例」的组件都要能被自检枚举出来（清单在代码里，不在文档里），新增组件必须登记，否则自检漏判。
- **I4 长任务外置可回退**：`CNDB_LONG_TASK_MODE=defer` 出问题时可一键回 `inline`，不涉及数据迁移。
- **I5 观测先行**：多 worker 的代价（锁冲突、缓存命中率下降、任务重复）必须能从现有诊断端点读到，不靠猜。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）。本 ADR **不新增 H 条目**：I1–I5 由单测直接覆盖，且「多 worker」目前不是生产形态（默认关闭），登记成 H 会长期占用 grep 成本而当下无判定价值。

## Decision

### 1. 数据模型

无新表 / 新列 / 迁移。`CNDB_LONG_TASK_MODE` 只影响请求路径，不改任何持久化结构。

### 2. 判定算法（唯一入口）

新增 `core/runtime_mode.py`，提供**唯一**的运行时形态判定（避免各处各自判断）：

| 函数 | 作用 |
|---|---|
| `worker_count()` | 当前配置的 worker 数（`serve --workers` / 环境变量）；`reload` 恒为 1 |
| `multi_worker_requested()` | 是否显式请求多 worker（`CNDB_ALLOW_MULTI_WORKER=1` 且 `workers>1`） |
| `singleton_components()` | 返回「必须单实例」的组件清单（**代码里维护的常量**，I3） |
| `assert_runtime_safe()` | 启动期自检：多 worker + 存在单例组件 → 抛 `RuntimeConfigError`，附指引 |
| `long_task_mode()` | `inline` / `defer` |

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/health/ready` | 新增 `workers`、`singleton_state`（`ok` / 被绕过时的 `forced`）字段；**不改变就绪判定**（多 worker 不是不健康，只是受限） |
| `GET /api/v1/admin/slow-queries` | `top[]` 与总量里新增 `lock_errors`（`database is locked` 计数，从归一化语句里单独归类） |
| 其余端点 | 无变更（`defer` 模式下导出 / 导入返回 202 属新增路径，见 D5） |

### 4. 边界与例外

1. `--reload`（开发模式）恒单 worker，自检放过。
2. `LOCAL_MODE`（单机免登录）恒单 worker，自检放过。
3. 显式 `CNDB_ALLOW_MULTI_WORKER=1` 时自检不再阻断，但打 **WARNING 并列出被降级的组件**（缓存命中率、限流阈值、后台任务重复）。
4. `CNDB_LONG_TASK_MODE=defer` 在未部署外置 worker 时**必须能自检发现**（比对 `PPTX_PDF_CONVERTER_URL` / 新增 `CNDB_LONG_TASK_ENDPOINT`），否则静默退化为 `inline` 并打 WARNING。
5. 数据源同步的 DB 租约**不在**单例清单里（它本来就跨进程安全），这是区分「真单例」与「伪单例」的样例。

### 5. 迁移

无 alembic 迁移。部署侧新增两个环境变量到 `deploy/.env.prod.example`（默认值 = 今天的行为），因此**存量部署零改动**。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 管理台 · 系统信息 | `frontend/src/pages/admin/AdminPanel.tsx` | 「系统信息」区新增「运行时形态」行：worker 数 + 单例状态（`正常` / `已强制绕过`），只读展示 |
| 管理台 · 慢查询 | `frontend/src/pages/admin/SlowQueriesPage.tsx` | 总量指标新增「锁冲突」一项（>0 时标红并给排查提示） |

### 7. 测试清单

**判定层（单测）**：`runtime_mode` 五个函数的组合矩阵（默认 / reload / local / 多 worker 未授权 / 多 worker 授权 / defer 缺端点）；`assert_runtime_safe` 的阻断与放行；`singleton_components()` 非空且每项都有可读说明（I3 的结构性断言）。

**接口层**：`/api/health/ready` 新字段存在且不改变 200/503 判定；`/admin/slow-queries` 的 `lock_errors` 归并正确（`database is locked` 进计数，不进普通 Top-N 语句）。

**迁移 / 备份**：无改动（结构测试：新配置项不出现在备份 manifest）。

**前端单测**：系统信息新增行的两种状态文案；慢查询面板锁冲突 >0 时的着色与提示。

**e2e（前端）**：默认部署下管理台系统信息显示 `workers=1`（不阻断既有用例）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `core/runtime_mode.py` + 启动期自检 + `/health/ready` 诊断字段 + 单测 | 低（默认路径行为不变，只多一次自检） |
| **P1** | 慢查询锁冲突归类 + 管理台两处展示 + 前端单测 | 低 |
| **P2** | `LONG_TASK_MODE` 契约与自检 + 部署文档；**不改导出 / 导入请求路径**（D5b） | 低（只加配置与文档，主路径零改动） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 是否提高默认 worker 数 | **不改**，默认 1 | 单机 SQLite + 进程内状态是既有限制；默认值一变，所有既有部署都会踩到 I2 之外的风险 | 默认 2~4（静默改变既有部署行为，且需求方未要求吞吐 SLA） | `cli/main.py`、`core/runtime_mode.py` |
| D2 | 本轮落哪个方案 | **A 案**：长任务外置开关 + 启动期自检 + 观测先行 | 三项都是「让未来能安全扩」的前置条件，且都能在单 worker 下零回归验证 | 直接上 B（Redis）或 C（只读副本）（当前无多实例需求，纯增运维成本） | 本期全部 |
| D3 | 多 worker 的默认行为 | **拒绝启动**，除非 `CNDB_ALLOW_MULTI_WORKER=1` | 阈值失效 / 任务重复 / 写闸失灵是最难反推的故障类型，宁可不启动 | 允许启动 + 只打 WARNING（生产上没人看启动日志） | `core/runtime_mode.py`、`app.py` |
| D4 | B / C 案的触发条件 | ①**B（Redis）**：需要多实例水平扩，或限流必须跨进程一致；②**C（只读副本）**：读 QPS 成为瓶颈且写已不是瓶颈 | 把「什么时候才值得引 Redis」写成可判定条件，避免下次又从头讨论 | 现在就引（无实际需求，且 `core/cache.py` 已留 `RedisBackendPlaceholder` 接入点） | 文档（本节） |
| D5 | 长任务外置的范围 | **只落「开关 + 契约 + 自检」，不落 202 派发**：`LONG_TASK_MODE=defer` 在没有外置 worker 时**自动回落 `inline`**（见 D5a） | 重写导出要动 reportlab / python-docx 大量代码，风险远超收益；且**没有真实外置 worker 时返回 202 等于「提交了但没人处理」**，比不做更糟 | ①本轮直接把导出搬到独立进程（改面大，无吞吐压力证据）；②本轮就返回 202（无 worker 承接 = 静默丢任务） | `core/runtime_mode.py`、`services/export`（不改） |
| D6 | 锁冲突观测方式 | 并入既有慢查询聚合（`lock_errors` 字段），不新建指标系统 | `slow_query.py` 已有归一化 + 有界表 + 管理台面板（2026-12-05 落地），复用它成本最低 | 新建 Prometheus 指标（需要额外依赖与采集链路） | `core/slow_query.py`、`core/system_api.py` |
| D7 | 单例组件清单放哪 | **代码常量**（`runtime_mode.singleton_components()`），不放文档 | 放文档必然漂移；放代码则新增组件时会被 code review 提醒登记（I3） | 写在 ADR / README（漂移后自检漏判） | `core/runtime_mode.py` |

| D5a | `defer` 的可激活条件 | 仅在 **`LONG_TASK_MODE=defer` 且 `LONG_TASK_ENDPOINT` 非空**时 `long_task_mode()` 才返回 `defer`；否则回落 `inline` 并 WARNING。**本轮没有任何代码读这个值去派发任务** —— 它是给下一期的契约占位，激活前必须同时补上派发实现与承接 worker | 防止「配了开关就以为外置了」；也防止本轮落下一条 202 但无人承接的静默失败路径 | 本轮实现 202 派发（无 worker 承接，任务丢失） | `core/runtime_mode.py:long_task_mode` |
| D5b | 本轮 P2 的交付物 | 观测与契约先行：常量化 `defer` 语义、自检告警、部署示例与文档；**导出 / 导入请求路径零改动** | `inline` 是唯一真跑过的路径，动它就是拿主路径换一个还没人用的能力 | 本轮改 `routers/documents.py` 加 202 分支（无收益、有风险） | `deploy/.env.prod.example`、`docs/DEPLOY_TENCENT.md`、`tests/test_runtime_mode.py` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：多 worker 从「静默带病」变成「要么安全、要么明确拒绝」；长任务外置有了可回退的开关；锁冲突从不可见变成管理台一行数字。
- **负向**：多三个环境变量与一个自检清单（新增后台组件时需登记，否则自检漏判）；`defer` 模式增加一条请求路径。
- **风险与缓解**：自检误判导致正常部署起不来 → 自检只在「显式请求多 worker」时阻断，默认路径不经过；清单漏登记 → 用「组件必须带说明字符串」的结构测试兜底。

## 行业对照

| 维度 | Gunicorn / uvicorn 默认 | Celery 生态 | 本设计 |
|---|---|---|---|
| 多进程 | 默认多 worker，无副作用假设 | 靠 broker 与 worker 解耦 | **默认 1**，多 worker 需显式授权 + 自检 |
| 后台任务 | 进程内（同本项目） | 独立 worker + broker | 进程内 + DB 租约（已安全）+ 长任务可外置 |
| 状态共享 | 靠外部存储（Redis 等） | broker | 单机进程内（有界）+ 诊断端点暴露降级代价 |

来源：uvicorn `--workers` 文档、Gunicorn 部署指南、Celery 架构文档。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 长任务外置形态 | `pdf-worker` 容器 + token 鉴权 + 仅内网 | 复用同一形态，不另造 | ADR 0129 |
| 并发写幂等 | `_rev` / `If-Match` / 幂等键 | 多 worker 下写冲突依赖既有乐观锁，不新增机制 | ADR 0140 |
| 同步单飞 | DB 租约（`lease_owner` / `lease_until`） | 已在多实例下安全，不进单例清单 | ADR 0034 / 0043 |
| 慢查询观测 | `core/slow_query.py` + 管理台面板 | 锁冲突并入该聚合 | 需求 0207（2026-12-05 落地） |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/core/runtime_mode.py`（新增）、`src/cndb/app.py`、`src/cndb/core/config.py`、`src/cndb/cli/main.py` | `tests/test_runtime_mode.py` | `pending` |
| P1 | 已落地 | `src/cndb/core/slow_query.py`、`src/cndb/core/database.py`、`src/cndb/core/system_api.py`、`frontend/src/pages/admin/AdminPanel.tsx`、`frontend/src/pages/admin/SlowQueriesPage.tsx` | `tests/test_slow_query_registry.py`、`frontend/src/pages/admin/SlowQueriesPage.test.tsx`、`frontend/src/pages/admin/AdminPanel.test.tsx` | `pending` |
| P2 | 已落地 | `deploy/.env.prod.example`、`docs/DEPLOY_TENCENT.md`、`src/cndb/core/runtime_mode.py` | `tests/test_runtime_mode.py` | `pending` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0/P1/P2 全部落地，等人工确认后把 Status 改为 Accepted / Implemented
- 已完成：卡片与 ADR；P0（运行时形态判定 + 启动期 WARNING 自检 + `/health/ready` 诊断字段）；P1（写锁冲突单独归类 + 管理台「运行时形态」与「慢查询 → 锁冲突」展示）；P2（部署模板与排障文档 + `defer` 契约占位）
- 下一步：评审确认后即可改 Status；长任务真正外置（202 派发 + 承接 worker）另立需求
- 已知坑：⓪**P2 不实现 202 派发**（D5b）：`defer` 目前只是契约占位，激活前必须同时补派发实现与承接 worker，否则会变成「提交了没人处理」；①单例清单必须放代码（D7）；②数据源同步租约**不要**加进清单（它本来就跨进程安全）；③`--reload` 与 `LOCAL_MODE` 恒单 worker，自检不得误拦；④导入的「同表写闸」是进程内的，多 worker 下失效（Context #10），属于 C3 清单必列项；⑤`defer` 模式若没配外置端点必须能自检发现并回落 `inline`
- 最近一次全绿：`make pre-push` @ `086f257b`（2026-12-05）
