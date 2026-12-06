# 性能基线（可复现）

> 目的：半年后再做性能工作时**不用从零调研** —— 这里记录了实测数字、复现命令、
> 以及**已经被实测否决的方向**（避免重复走弯路）。
>
> 最近更新：2026-12-06（批次 3 收尾）

## 1. 怎么复现

```bash
# 后端基准（构建数据集 → 查询计划 → 索引收益 A/B → API → 导入）
uv run python scripts/bench_perf.py --rows 50000 --out perf.json

# 只跑索引收益对比（最快，用来验证「该不该为某类查询建索引」）
uv run python scripts/bench_perf.py --rows 50000 --skip-startup --skip-import

# 前端体积 / 首屏预算
make frontend-build
cd frontend && pnpm bundle:budget
```

脚本在系统临时目录建独立 SQLite，**不碰** `data/cndb.db`。

## 2. 索引收益（ADR 0219 / 0221 的核心证据）

50,000 行真实表，同一查询分别在「无索引 / 建索引后」采样取中位数：

| 查询形态 | 无索引 | 有索引 | 加速比 | 用上索引 |
|---|---|---|---|---|
| `WHERE x = 'G3'`（等值） | 0.10 ms | 0.10 ms | 1.1× | ✅ |
| `WHERE n >= 100 ORDER BY n`（范围+排序） | 0.70 ms | **0.09 ms** | **7.6×** | ✅ |
| `WHERE s LIKE 'x%'`（开头是） | 0.52 ms | 0.56 ms | **0.9×** | ❌ |
| `WHERE s LIKE '%x%'`（包含） | 0.11 ms | 0.14 ms | **0.8×** | ❌ |

**关键结论**：`LIKE` 系建索引后 SQLite **仍走全表扫**（`case_sensitive_like` 默认 OFF）。
这就是 ADR 0221 白名单排除 `LIKE` 的全部理由 —— 建了不但没用，反而多一次写入维护成本。

大表（更多行）时等值与范围的收益会显著拉开；小表（<5000 行）全扫本来就快，
所以 ADR 0221 的 `FILTER_INDEX_MIN_ROWS` 默认 5000。

## 3. 端到端 API（20,000 行）

```
list_default         p50= 6.36ms     # 首页
list_warm            p50= 3.50ms     # 缓存命中（进程内 list_cache）
list_sorted          p50= 6.63ms
list_filter          p50= 6.57ms
list_contains        p50= 6.05ms
list_deep_offset     p50= 5.17ms     # OFFSET 40000
detail               p50= 3.39ms
lookup_list          p50= 6.38ms
lookup_filter        p50= 7.00ms
lookup_sort          p50= 7.04ms
search               p50= 9.48ms
```

**SQL 条数**（同一份 `bench_api` 输出）：`list_*` 各 6 条、`lookup_*` 15 条、
`workspace_detail` 11 条、`tables_list` 14 条。

> `lookup_*` 的 15 条是 lookup 冗余列解析（ADR 0131）的固有成本；`tables_list` 的 14 条
> 是每表一次行数统计（ADR 0046 D5 已做 UNION ALL 合并，但表少时收益不明显）。

## 4. 写入吞吐

| 场景 | 实测 |
|---|---|
| `upsert_rows` 批量写（10,000 行/批） | **62,700 行/秒** |
| 导入（无关联字段） | 158,490 行/秒 |
| 导入（含关联字段） | 15,393 行/秒 |
| lookup 冗余列回填 | 26,086 行/秒 |

SQLite 的 `synchronous` 档位实测**无明显差异**（NORMAL 69.7k / OFF 65.3k / FULL 60.4k
行/秒）—— WAL 模式下已经很快，**不值得为它牺牲持久性**。

## 5. 前端首屏（ADR 0220 / 0222）

| 指标 | 值 |
|---|---|
| 首屏总传输（entry JS + CSS + 首屏字体，gzip/br） | **324.28 KiB**（上限 408.20） |
| entry JS（br） | 169.4 KiB（原始 617.9） |
| entry CSS（br） | 21.6 KiB（原始 188.2） |
| 首屏字体 | **95.17 KiB**（上限 150） |

静态资源 Brotli 相对 gzip：top8 chunk **再省 16.4%**（235.3 KiB）。

### entry chunk 的构成（原始字节，已无可拆项）

| 模块 | 体积 | 说明 |
|---|---|---|
| `react-dom-client.production.js` | 610.5 KiB | 框架底座，不可拆 |
| `src/index.css` | 260.9 KiB | 全站样式（br 后 21.6） |
| `@remix-run/router` | 193.6 KiB | 框架底座，不可拆 |
| `react-router` + `react-router-dom` | 114.4 KiB | 同上 |
| 其余 ~450 个模块 | 已 lazy / 小模块 | — |

## 6. 已被实测否决的方向（**别再试**）

| 方向 | 结论 | 证据 |
|---|---|---|
| **路由层按需拆分** | ❌ 不可行 | `App.tsx` 40+ 页面**已全部 lazy**；剩下 308 KiB router 是框架本身，任何页面（含登录页）都要它；即便全移除 gzip 也只省 ~28 KiB |
| **`react-dom` 拆分** | ❌ 不可行 | 框架底座 610.5 KiB |
| **中文字体子集化** | ❌ 前提不存在 | 7 个 woff2 **全是 `-latin-`**；中文走 `system-ui`（苹方/微软雅黑），零下载 |
| **Outfit 也 variable 化** | ❌ 反而更差 | 静态 2 字重 27.5 KiB → variable 31.5 KiB（+4 KiB） |
| **COUNT 缓存** | ❌ 收益可忽略 | 50k 行 `COUNT(*)` 仅 **0.03 ms**；带 total 的查询 7.28 vs 8.61 ms |
| **`synchronous=OFF` 提速写入** | ❌ 无差异 | 65.3k vs 69.7k 行/秒，不值得牺牲持久性 |
| **brottli 在线压 q11** | ❌ 灾难 | 618 KiB 需 **617 ms**（q5 只需 9 ms） |
| **woff2 再 br 压缩** | ❌ 无收益 | 实测 99.8%（已压缩格式） |
| **`LIKE` 系建索引** | ❌ 0 收益 | 见 §2，建了仍 SCAN |

## 7. 仍开放的方向

| 方向 | 预期 | 风险 |
|---|---|---|
| `index.css` 剩余 176 个 `[style*=]` 属性选择器 | 属性选择器匹配开销 + CSS 体积 | 已清掉 105 条（ADR 0223）。剩余部分覆盖的颜色（`#e5e7eb` / `#f0f0f0` 等）在组件里**仍有**真实硬编码，或来自 antd 内部渲染 —— 需先改那些组件才能删 |
| 深翻页 OFFSET | 5.17 ms（20k 行） | 已支持 keyset 游标（需求 0148），但含 lookup 筛选时不可用 |
| `tables_list` 的 14 条 SQL | 表多时叠加 | ADR 0046 D5 已 UNION ALL 合并，表少时无收益 |
| HTTP/2 | 边际（Brotli 后 entry 仅 169 KiB） | 生产 nginx 是否启用待确认（按需求本轮不做） |

## 8. 单实例并发上限（ADR 0218）

`workers=1` 时的四类「只在一个进程里成立」的假设（详见 ADR 0218）：

1. 进程内缓存（命中率随 worker 数下降）
2. 进程内限流（实际阈值 ×N）
3. 进程内线程登记表（后台任务 N 份并发）
4. 导入的「同表写闸」（跨进程失效）

排查入口：`GET /api/health/ready` 的 `workers` / `singleton_state`，
管理台「系统信息 → 运行时」，`cndb ops repair --task tables.indexes`。

## 9. 观测手段（找瓶颈用）

| 手段 | 命令 / 入口 |
|---|---|
| 慢查询 Top-N | 管理台「慢查询」面板，或 `GET /api/v1/admin/slow-queries` |
| 写锁冲突 | 同上，`total_lock_errors` 字段（ADR 0218 D6） |
| 缓存命中率 | `GET /api/v1/admin/cache/stats` |
| 索引清单 | `cndb ops repair --task tables.indexes [--write]`（ADR 0219） |
| 查询计划统计 | `cndb ops repair --task database.optimize` |
| 完整基准 | `scripts/bench_perf.py` |

## 10. 已交付的优化（按收益排序）

| 优化 | 收益 | ADR |
|---|---|---|
| 过滤字段自动索引 | 范围+排序 **7.6×**（大表更明显） | 0221 |
| 索引名带列签名（修 bug） | 修掉「同表只有第一个 match_keys 索引生效」 | 0219 |
| 删列前清索引（修 bug） | 修掉「删被索引字段报 500」 | 0219 |
| Inter variable 字体 | 会话字体 **−50%**（94.5 → 47.1 KiB） | 0222 |
| Brotli 静态预压缩 | 静态资源 **−16.4%**，且请求期零 CPU | 0220 |
| Brotli q5 动态压缩 | 比 gzip-6 更快且更小 | 0220 |
| 慢查询聚合 + 写锁冲突观测 | 排障能力（原来只能翻日志） | 0218 / 0220 |
| 深色主题兜底层收口 | 删 105 条 `[style*=]` 选择器，CSS −5.4 KiB | 0223 |
| 限流表有界 / `pool_pre_ping` / 请求体上限 | 健壮性 | — |
