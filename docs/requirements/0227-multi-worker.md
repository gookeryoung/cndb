# 需求卡片：多 worker 并发（单例组件跨进程化）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0227（S2，方案见 `docs/adr/0227-multi-worker.md`）
- 来源 / 提出人：用户（性能排查中实测出的最大剩余收益点）
- 日期：2026-12-07
- 关联 ADR：`docs/adr/0227-multi-worker.md`（Proposed，待评审）

## 需求原句（逐字）

> 性能方面还有无可行的方向，继续判断

> 先验证

> 按建议

> 继续

> 解决待办 2

（「解决待办 2」= 落地上一轮列出的第 2 项：多 worker 立项。前几句引出实测与根因。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「多 worker」实测 5.4x | 允许 `CNDB_WORKERS > 1` 作为**受支持**形态（当前是「显式授权后带病运行」的告警态） | `core/runtime_mode.py`、`cli/main.py` | `/api/health/ready` 的 `singleton_state` 变为 `ok` 而非 `forced` |
| C2 | 安全机制不得退化 | **限流必须跨进程共享**：`ratelimit` 的滑窗计数不得每 worker 各一份（否则实际阈值 × N，防爆破失效） | `core/ratelimit.py`、`plugins/accounts/routers/auth.py` | 单测：两个 limiter 实例（模拟两 worker）共享计数，超限必拒 |
| C3 | 幂等性不得退化 | **同表导入写闸必须跨进程互斥**：`table_write_gate` 不得每 worker 各一把锁（否则同表并发导入不再互斥） | `plugins/tables/services/importing/import_tasks.py` | 单测：两个「进程」抢同一表锁，第二个必被拒 |
| C4 | 后台线程不得重复 | 三个定时 refresher（`storage_refresher` / `fts_refresher` / `help_figure_refresher`）与 `background_threads` 须**跨进程去重**或明确「只由主 worker 执行」 | `core/storage_refresh.py`、`core/fts_refresh.py`、`plugins/help/services/figures/store.py`、`core/task_runner.py` | 单测：多实例启动后同一轮刷新只执行一次 |
| C5 | 可观测性不得失真 | `slow_query_registry` 与缓存**允许**每 worker 一份（只影响观测精度与命中率，不影响正确性），但必须在 `/api/health/ready` 与启动日志里**如实标注** | `core/slow_query.py`、`core/cache.py` | 文档 + 端点字段一致性 |
| C6 | 不改单例判定口径 | 不删除 `_SINGLETON_COMPONENTS` 里任何一项；只把「真需要共享的」改成共享实现，把「允许各一份的」保留并注明后果 | `core/runtime_mode.py` | `runtime_mode` 单测全绿 |
| C7 | 边界 | 不引入 Redis / 消息队列等外部依赖；共享状态一律落在**现有 SQLite**（与 ADR 0218 的「不加基础设施」一致） | 全部 | 需求方确认 |
| C8 | 边界 | 不改 `pool_size` / 数据库连接配置（ADR 0226 H82）；不碰写路径（ADR 0226 已修） | `core/database.py` | 需求方确认 |

## 现状影响面（已核实，代码为准）

| # | 现状 | 位置 | 影响 | 严重度 |
|---|---|---|---|---|
| 1 | `LoginRateLimiter` 用进程内 `TTLCache[str, deque[float]]` | `core/ratelimit.py:33` | 每 worker 独立计数 → 实际阈值 × N | 🔴 高 |
| 2 | `_login_limiter` 模块级单例 | `plugins/accounts/routers/auth.py:54` | 同上 | 🔴 高 |
| 3 | `_exchange_limiter` 模块级单例（微信；已随 ADR 0262 随端点一并删除） | ~~`plugins/accounts/routers/wechat.py:47`~~ | 同上 | 🔴 高 |
| 4 | `_write_guard_lock = threading.Lock()` + `_write_guard_owner: dict` | `importing/import_tasks.py:85-86` | 跨进程失效 → 同表并发导入 | 🔴 高 |
| 5 | `_exclusive_table_write` 两处调用均已有 `db_session` 在手 | `import_tasks.py:392,422` | 改成 DB 级互斥**无阻碍** | — |
| 6 | `login` 端点已有 `db: Session = Depends(get_db)` | `routers/auth.py:207` | 改成 DB 计数**无阻碍** | — |
| 7 | 三个 refresher 为模块级定时线程 | `core/storage_refresh.py` 等 | N 份重复统计 / 重复写库 | 🟠 中 |
| 8 | `slow_query_registry` 进程内 | `core/slow_query.py` | 管理台只看到部分统计 | 🟡 低 |
| 9 | `list_cache` / `meta_cache` / `search_cache` 进程内 | `core/cache.py` | 命中率 1/N，写后读旧值窗口变大 | 🟡 低 |

## 本轮实测数据

### 多 worker 吞吐（真实 uvicorn，同一 DB）

| worker | 并发1 | 并发8 | 并发16 | 峰值吞吐 | 相对 1 worker |
|---|---|---|---|---|---|
| **1** | 2.5 ms | 20.2 ms | 42.8 ms | **367/s** | 1.0x |
| **2** | 2.8 ms | 9.8 ms | 22.4 ms | **682/s** | **1.86x** |
| **4** | 3.4 ms | 6.6 ms | 11.3 ms | **1182/s** | **3.22x** |
| **8** | 3.9 ms | 4.2 ms | 7.5 ms | **1983/s** | **5.40x** |

### 写并发（与 ADR 0226 交叉验证）

| worker | 并发32 写 p95 | 写失败 |
|---|---|---|
| 1（改前，每请求 2 池位） | **15327 ms** | **50/80** |
| 8 | 186 ms | 0 |

> 注：ADR 0226 修完后 1 worker 的写并发已降至 26 ms / 0 失败，故 worker 数带来的写收益会被稀释；
> 但**读吞吐 5.4x** 仍然成立。

### 现状告警（已实测触发）

```
WARNING [runtime] workers=8，非显式授权……
无状态组件已降级为「每 worker 一份」：
list_cache、ratelimit、background_threads、storage_refresher、
fts_refresher、help_figure_refresher、table_write_gate、slow_query_registry
```

`/api/health/ready` 返回 `"workers":8,"singleton_state":"forced"`。

## 与既有 ADR 的关系

- **ADR 0218**（并发模型）：立项了自检与单例清单，但按当时决定「只告警不阻断」。
  本需求是它的**续作** —— 把「带病运行」变成「真支持」。
- **ADR 0226**（写路径连接）：已修完写并发崩塌。本需求的读吞吐收益与之独立、可叠加。
- **ADR 0225**（依赖抬版）：阶段二（fastapi/starlette）已否决，本需求不受其影响。
