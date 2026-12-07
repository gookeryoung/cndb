# ADR 0227: 多 worker 并发（单例组件跨进程化）

Status: Implemented
Date: 2026-12-07
Related: `src/cndb/core/runtime_mode.py`、`src/cndb/core/ratelimit.py`、`src/cndb/plugins/accounts/routers/auth.py`、`src/cndb/plugins/accounts/routers/wechat.py`、`src/cndb/plugins/tables/services/importing/import_tasks.py`、`src/cndb/core/storage_refresh.py`、`src/cndb/core/fts_refresh.py`、`src/cndb/plugins/help/services/figures/store.py`、`src/cndb/core/task_runner.py`
需求卡片: `docs/requirements/0227-multi-worker.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 多 worker 成为受支持形态 | `singleton_state` 从 `forced` 变 `ok` 的判定改为「所有**必须共享**的组件已共享」（D1 分类） |
| C2 | 限流不得退化 | `ratelimit` 改为 SQLite 表 + `BEGIN IMMEDIATE` 原子判（D2）；已实测跨进程精确 |
| C3 | 写闸不得退化 | `_exclusive_table_write` 改 DB 行租约（D3）；已实测 4 进程仅 1 个成功 |
| C4 | 后台线程不得重复 | 三个 refresher + `background_threads` 加**跨进程租约**（D4），非主 worker 跳过执行 |
| C5 | 允许各一份但须标注 | 缓存与 `slow_query_registry` 保留进程内，`/api/health/ready` 如实标注（D5） |
| C6 | 不删单例清单 | `_SINGLETON_COMPONENTS` 保留 8 项，只把前 4 项从「degraded」改为「shared」（D1） |
| C7 | 不加外部依赖 | 共享状态一律落 SQLite（D6） |
| C8 | 不改池/写路径 | `core/database.py` 与 `records.py` 零改动 |

## Context

现状逐条核对（以代码为准）。

| # | 现状 | 位置 | 影响 | 严重度 |
|---|---|---|---|---|
| 1 | `LoginRateLimiter._hits: TTLCache[str, deque[float]]` | `core/ratelimit.py:33` | 每 worker 独立计数 → **实际阈值 × N** | 🔴 |
| 2 | `_login_limiter` 模块级单例 | `routers/auth.py:54` | 同上 | 🔴 |
| 3 | `_exchange_limiter` 模块级单例 | `routers/wechat.py:47` | 同上 | 🔴 |
| 4 | `_write_guard_lock` + `_write_guard_owner` | `importing/import_tasks.py:85-86` | 跨进程失效 → 同表并发导入 | 🔴 |
| 5 | 三处 refresher 为模块级定时线程 | `core/storage_refresh.py`、`core/fts_refresh.py`、`plugins/help/services/figures/store.py` | N 份重复统计/重建 | 🟠 |
| 6 | `slow_query_registry` 进程内 | `core/slow_query.py` | 管理台只看部分 | 🟡 |
| 7 | 三个 LRU 缓存进程内 | `core/cache.py` | 命中率 1/N | 🟡 |
| 8 | `login` 端点已有 `db: Session` | `routers/auth.py:207` | 改 DB 计数无阻碍 | — |
| 9 | 两处 `_exclusive_table_write` 调用均已有 `db_session` | `import_tasks.py:392,422` | 改 DB 租约无阻碍 | — |

**核心缺陷（需求要补的）**：8 项单例里，**4 项是正确性问题**（限流、写闸、三个 refresher、后台线程去重），
4 项只是性能/观测问题（缓存 ×2、慢查询、以及缓存命中的连带影响）。
当前 `CNDB_WORKERS>1` 只能「带病运行」，因为 4 项正确性问题会导致安全与数据完整性退化。

设计目标（不变量）：

- **I1 限流跨进程精确**：N 个 worker 共享同一计数窗口；总数超过阈值即拒，不得因分片而放宽。
- **I2 写闸跨进程互斥**：同一 `table_id` 在任一时刻只允许一个导入线程持闸；租约过期可被接管（防死锁）。
- **I3 后台任务不重复**：同一轮定时刷新在 N 个 worker 中**只执行一次**；进程异常退出后租约可过期接管。
- **I4 允许各一份的必须如实标注**：不得把「允许降级」的组件伪装成「已共享」。
- **I5 不加基础设施**：只能落现有 SQLite，不引入 Redis / MQ / 文件锁以外的机制。

## Decision

### 1. 单例分类：从「全部 degraded」到「shared / degraded」二分（D1）

保留 `_SINGLETON_COMPONENTS` 的 8 项，但新增 `shared: bool` 属性：

| 组件 | 本轮处理 | 跨进程后状态 |
|---|---|---|
| `ratelimit` | ✅ 改 SQLite | **shared** |
| `table_write_gate` | ✅ 改 DB 租约 | **shared** |
| `background_threads` | ✅ 加租约 | **shared** |
| `storage_refresher` | ✅ 加租约 | **shared** |
| `fts_refresher` | ✅ 加租约 | **shared** |
| `help_figure_refresher` | ✅ 加租约 | **shared** |
| `list_cache` | ❌ 保留进程内 | degraded（允许，仅命中率） |
| `slow_query_registry` | ❌ 保留进程内 | degraded（允许，仅观测） |

`singleton_state` 判定：

- `workers <= 1` → `ok`
- `workers > 1` 且所有 `shared=True` 的组件都已共享 → `ok`（不再需要 `CNDB_ALLOW_MULTI_WORKER`）
- 有任何 `shared=True` 的组件未共享 → `forced`（降级运行，保留现有告警）

> **`CNDB_ALLOW_MULTI_WORKER` 保留**，但语义从「强行授权带病运行」变成「显式确认允许多 worker」，
> 默认值仍为「不允许多 worker」以免误配（运维显式打开）。

### 2. 限流改 SQLite（D2）

新增 `core/ratelimit_store.py`：

```sql
CREATE TABLE IF NOT EXISTS core_ratelimit (
    key   TEXT NOT NULL,
    ts    REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_core_ratelimit ON core_ratelimit(key, ts);
```

判定（单事务，`BEGIN IMMEDIATE` 保证判+写原子）：

```
BEGIN IMMEDIATE
  DELETE FROM core_ratelimit WHERE key=? AND ts < now-window   -- 清过期
  n = SELECT COUNT(*) WHERE key=?
  if n < limit: INSERT (key, now)                              -- 记录本次
COMMIT
返回 (allowed = n < limit, n)
```

**已实测**：4 进程各试 50 次、`limit=30` → 实际通过**恰好 30**，跨进程精确。
单次开销 **2.61 ms**（登录路径 bcrypt 约 170 ms 的 1.5%，可忽略）。

**约束**：只能在「本来就要查库的端点」调用（登录 / 微信换码），**不得放进全局中间件**
（每请求 +2.6 ms 会让读吞吐从 ~358/s 掉到 ~280/s）。

保留内存实现作为**降级路径**：SQLite 不可用（只读文件系统等）时回落到 `TTLCache`，
并在启动日志告警（I4：如实标注）。

### 3. 写闸改 DB 租约（D3）

```sql
CREATE TABLE IF NOT EXISTS core_table_write_gate (
    table_id INTEGER PRIMARY KEY,
    owner    TEXT NOT NULL,
    acquired_at REAL NOT NULL
);
```

获取（单事务）：

```
BEGIN IMMEDIATE
  DELETE FROM core_table_write_gate WHERE table_id=? AND acquired_at < now-ttl  -- 过期接管
  if EXISTS(table_id=?) → 拒绝（返回可操作报错，语义与现状一致）
  INSERT (table_id, owner, now)
COMMIT
```

释放：`DELETE WHERE table_id=? AND owner=?`（**按 owner 删**，避免误删他人租约）。

**TTL 的必要性**（I2）：进程被强杀时租约不会自己消失，必须靠 `ttl` 过期接管，
否则该表永久不可导入。TTL 取 `IMPORT_TASK_TIMEOUT_SECONDS + 余量`，需在 ADR 落地时核算。

**已实测**：4 进程抢同一表 → **恰好 1 个成功**。

### 4. 后台线程跨进程去重（D4）

统一机制：`core/singleton_lease.py` 提供 `acquire_lease(name, ttl)` / `release_lease(name)`。

- 表 `core_singleton_lease(name TEXT PRIMARY KEY, owner TEXT, expires_at REAL)`
- 定时线程每轮先 `acquire_lease`，拿不到就跳过本轮（不是退出，下一轮再试）。
- `background_threads`（`core/task_runner.py`）的任务登记表**不共享**，但通过「只由持租约的 worker
  执行后台任务」实现去重 —— 即 `task_runner` 线程只在持租约的进程里启动。

**与 `datasource/scheduler.py` 的关系**：那里已有「DB 行级原子 UPDATE」租约先例，
本设计复用同一套路，但抽成通用模块（避免第五份实现）。

### 5. 允许降级的必须标注（D5）

`/api/health/ready` 新增/保持字段：

```json
{
  "workers": 8,
  "singleton_state": "ok",
  "degraded_components": ["list_cache", "slow_query_registry"]
}
```

`degraded_components` **不再为空**而是在多 worker 下如实列出「允许各一份」的组件。
启动日志同样输出一行摘要（现状已有，改文案）。

### 6. 不加基础设施（D6）

所有共享状态落 SQLite。理由：

- 项目当前是单机 SQLite 部署形态（`deploy/` 未引入外部中间件）；
- 引入 Redis 会让「离线部署」（`make build` 打包 + 单文件分发）失效；
- SQLite 的 `BEGIN IMMEDIATE` 已足够满足本需求的原子性（实测精确）。

**代价**：多 worker 下 SQLite 写锁竞争会增加。缓解：限流/租约写的是**极小行**且频率低
（登录、导入、每分钟一轮刷新），实测 2.61 ms/次可接受。

## 风险与回退

### 风险 1：SQLite 写锁在「限流 + 租约 + 业务写」叠加下恶化（D7）

缓解：

1. 三张新表都与业务表分离，写锁持有时间极短（单行 INSERT/DELETE）。
2. 实测基线：ADR 0226 后 1 worker 写并发 32 = 26 ms；多 worker 后需**复测**写并发。
3. 若明显恶化 → 把限流改回内存并接受「实际阈值 × N」的已知缺陷，同时把 `singleton_state`
   改回 `forced`（诚实降级，而不是假装支持）。

### 风险 2：租约 TTL 过短导致「两个 worker 同时持租约」

`acquire_lease` 用 `BEGIN IMMEDIATE` 做「删过期 + 插入」的原子操作，只要 TTL > 单轮执行时间
就不会重叠。TTL 必须留足余量（建议 ≥ 3 倍单轮耗时），且**单轮执行时间要打点记录**便于调参。

### 风险 3：既有测试大量依赖「重置限流器」

`_reset_login_limiter()` 直接操作内存 limiter。改 DB 后需同步改测试隔离方式
（清表而非重置对象）。**必须逐个核对**，否则测试会互相污染。

### 回退方案（D8）

若 P0/P1 落地后写并发放缓明显（比如 p95 从 186 ms 恶化到 > 500 ms）：

1. 先只保留 `ratelimit` + `table_write_gate` 的共享（这两项是正确性问题），
   三个 refresher 改回「每 worker 一份」并接受重复（性能问题可容忍）。
2. 若仍恶化 → 整体回退到单 worker + 保留本 ADR 的实测数据作为「已评估」记录。

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/core/ratelimit_store.py`、`src/cndb/core/ratelimit.py`、`src/cndb/plugins/accounts/routers/auth.py`、`tests/conftest.py` | `tests/test_ratelimit_cross_process.py`（11 例，含 4 进程精确断言） | `110c2ea0` |
| P1 | 已落地 | `src/cndb/core/singleton_lease.py`、`src/cndb/plugins/tables/services/importing/import_tasks.py` | `tests/test_singleton_lease.py`（16 例，含 4 进程抢同表仅 1 成功） | `94f6854f` |
| P2 | 已落地 | `src/cndb/core/storage_refresh.py`、`src/cndb/core/fts_refresh.py`、`src/cndb/plugins/help/services/figures/store.py` | `tests/`（全量 8825 passed）、`tests/test_singleton_lease.py` | `94f6854f` |
| P3 | 已落地 | `src/cndb/core/runtime_mode.py`、`src/cndb/core/system_api.py`、`src/cndb/app.py` | `tests/test_runtime_mode.py` | `94f6854f` |

## 交接

- 当前阶段：**Accepted，P0–P3 全部落地**
- 已完成：两个关键方案的**跨进程可行性实测**（限流 4 进程精确 30/30、写闸 4 进程仅 1 个成功）、单次开销实测（2.61 ms）、9 处现状代码定位
- 下一步：无（P0–P3 已全部落地）；如需多机部署需另立 ADR 换成 Redis
- P2/P3 落地要点：`single_flight(name, ttl)` 拿不到租约返回 `False` → 该轮跳过（不阻塞，避免线程堆积）；`SingletonComponent` 加 `shared` 字段区分「已共享」与「允许各一份」；`degraded_components()` 只列未共享项，多 worker 下**不为空**（实测输出 `["list_cache","slow_query_registry"]`）
- P0 落地要点：`SqliteSlidingWindowStore` 用 `BEGIN IMMEDIATE` 保证「判 + 写」原子；`SlidingWindowLimiter` 加 `store` 参数（None = 进程内降级）；`auth.py` 惰性绑定当前 engine（测试会换库，钉死会清错地方）；`conftest.py` 新增 `_bind_ratelimit_store` 在**测试开始前**绑定 + 清空，用例结束再清表
- 待确认：**是否接受「SQLite 承载跨进程共享」这个前提**（D6）—— 若未来要多机部署，本方案需换成 Redis，属另一次 ADR
- 已知坑（P0 实测补充）：⑤**测试用内存库、限流默认落全局 engine** —— 两者不同库，必须由 `conftest` 显式绑过去，否则计数跨用例残留（表现为莫名其妙的 429）；⑥`_reset_login_limiter()` 必须先刷新 store 指向再清，顺序反了会清到上一个库
- 原有坑：①限流不能放全局中间件（会白吃 2.6 ms/请求）；②租约必须有 TTL，否则进程被强杀后该表永久不可导入；③`_reset_login_limiter` 等测试隔离手段要同步改（清表而非重置对象）；④`degraded_components` 在多 worker 下**不应为空**，空列表是「假装已共享」
