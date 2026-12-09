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

# 首屏时间（**必须限速**，本地不限速测不出差异：DCL 仅 92 ms）
# 用 Playwright + CDP：Network.emulateNetworkConditions(Fast 3G) +
# Emulation.setCPUThrottlingRate(4)，再读 performance.getEntriesByType("paint")
# 注意：连续 evaluate 轮询会阻塞主线程，污染 performance.now() —— 用 tracing 或只取终值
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

### 白板编辑器（`/scene/` 子应用，ADR 0224）

首次进入白板编辑的实测网络请求（Playwright 抓包，11 个）：

| 资源 | br 体积 | 可缓存 |
|---|---|---|
| `assets/index-<hash>.js`（含 Excalidraw 引擎） | **354 KiB** | ✅ immutable（ADR 0224 起带 hash） |
| `assets/index-<hash>.css` | 19 KiB | ✅ immutable |
| 6 个按需小 chunk（file-open / directory-open / file-save / zh-CN / roundRect 等） | 合计 < 30 KiB | ✅ immutable |
| 3 个 Excalidraw 手绘字体 `Assistant-*.woff2` | 合计 ≈ 59 KiB | ✅ immutable |

**`chunk-subset-shared`（br 591 KiB）实测零请求** —— 它是「自定义字体」的懒加载 worker，设计正确。

> ADR 0224 之前 `/scene/*` **完全没有 Cache-Control**，每次编辑都重下 354 + 19 KiB
> 并重解析 1371 KiB。现在第二次起只需一次几百字节的 HTML 协商。

### 首屏时间的真实构成（2026-12-06 实测，CDP 限速）

**测法**：Playwright + CDP `Network.emulateNetworkConditions`（Fast 3G = 1.6 Mbps 下行 /
750 kbps 上行 / 150 ms RTT）+ `Emulation.setCPUThrottlingRate(4)` 模拟中低端设备。
未限速时本地 `DOMContentLoaded` 仅 92 ms，**测不出差异，必须限速**。

| 场景 | first-paint | FCP | DCL | 备注 |
|---|---|---|---|---|
| 正常 | **804 ms** | 未上报 | 1633 ms | 首帧已是完整登录表单 |
| 屏蔽 entry JS | 672 ms | — | 565 ms | 首帧空（root 无子元素） |
| 屏蔽 CSS | 1632 ms | 1632 ms | 1543 ms | 反而更慢 |
| **注入骨架屏** | **784 ms** | 784 ms | 1549 ms | **只省 20 ms（2.5%）** |

关键结论：

1. **没有白屏**。首帧（804 ms）画出的已经是完整表单，不是空白。
   > 曾经的误判：从 `index.html` 里 `<div id="root"></div>` 是空的，推断「首屏 848 ms
   > 纯白屏」。这是**未验证的推断** —— 实测首帧发生在 React 渲染之后。
2. **JS 不是 first-paint 的主因**。屏蔽 entry JS 只让 first-paint 提前 132 ms
   （804 → 672），说明 ~672 ms 是「TTFB + HTML/CSS/字体」的固定成本。
3. **屏蔽 CSS 反而更慢**（1632 ms）。无样式时浏览器要先解析完整个 DOM 才肯绘制，
   证明 CSS 在这条链上是**收益项而非成本项**。

**固定成本的分解**（Fast 3G）：

| 环节 | 耗时 | 可否优化 |
|---|---|---|
| TTFB | 43 ms | 已足够快 |
| entry JS 下载 | 1348 ms（与 CSS/字体并行） | 体积已压到极限（见 §5 构成表） |
| CSS 下载 | 481 ms（并行） | 21.9 KiB br，已压到极限 |
| 字体下载 | 764 ms（并行） | 47.4 KiB，variable 化后已减半 |
| JS 解析执行 | ~132 ms（4x CPU 降速下） | 只能减代码量 |

### entry chunk 的构成（原始字节，已无可拆项）

| 模块 | 体积 | 说明 |
|---|---|---|
| `react-dom-client.production.js` | 610.5 KiB | 框架底座，不可拆 |
| `frontend/src/index.css` | 260.9 KiB | 全站样式（br 后 21.6） |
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

## 7. 逐项实测后否决的方向（2026-12-06 补测）

下面这些「看起来还能优化」的点，都在本轮逐项量化过后判定**不值得做**。
记录在此，避免下次重新评估。

| 方向 | 实测结论 | 判定 |
|---|---|---|
| `index.css` 剩余 176 个 `[style*=]` 属性选择器 | 全部是 `body.theme-<dark> [style*=...]` 后代选择器，只在 4 个**深色**主题下进入匹配；默认主题（modern）**直接剪枝，零开销**。深色下也只有「带 inline style 的元素」（<5%）被检查 | ❌ 不值得（收益接近零，改组件硬编码的风险实在） |
| 深翻页 OFFSET | `OFFSET 40000` 实测 **5.17 ms**（20k 行）；keyset 游标（需求 0148）已覆盖纯物理列排序，仅「含 lookup 筛选/排序」不可用 | ❌ 不值得（5 ms 不是瓶颈，前端也很少翻到 4 万行） |
| `tables_list` 的 14 条 SQL | p50 **3.84 ms**；行数统计已由 ADR 0046 D5 的 UNION ALL 合并，剩余是权限 / 字段 / 视图的元数据查询 | ❌ 不值得 |
| HTTP/2 | 生产模板只有 `listen 80`（`http2 on` 仅出现在 `extra/ssl.conf.example`）；Brotli 后 entry 仅 169 KiB，多路复用收益边际 | ⏸ 未做（若生产走 SSL 可考虑，但不是性能优先项） |
| **首屏骨架屏 / SSR 骨架** | 实测只让 first-paint 804 → 784 ms（**省 20 ms / 2.5%**）。原因：渲染阻塞在 CSS 下载 + JS 执行，骨架屏写进 HTML 不会让 CSS 更早到达；且首帧本来就不是白屏 | ❌ 不值得（ADR 未立项，实测直接否决） |
| **entry JS 拆成多个并行 chunk** | 数学上「2 × 85 KiB 并行 = 2x」不成立：ES module 依赖链强制串行（react → react-dom → router），拆出来的每一块都是下一块的前置依赖 | ❌ 不可行（依赖关系决定，非工程问题） |
| **HTML 内联 CSS + 关键 JS（单请求）** | 理论可省 2 个 RTT（~300 ms），但 HTML 会变成 ~250 KiB 且**不可缓存**，发版即全量失效，与现有 `immutable` 分层缓存（ADR 0224）直接冲突 | ❌ 不值得（缓存收益远大于 300 ms） |
| fastapi 0.165 + starlette 1.10（阶段二） | 内存 155 → 130 MiB、启动 1.71 → 1.32 s 更好，但 **API p50 全线 +5~27%**（starlette 1.10 路由层开销超过 pydantic 收益） | ❌ 按「无预期收益则回退」判据回退（ADR 0225 D1b） |
| Excalidraw 手绘字体（4 × ~20 KiB） | 白板会请求 3 个 ≈ 59 KiB；woff2 已压缩，`.br` 再压无收益（实测 99.8%）；只加载实际字重属 Excalidraw 内部行为 | ❌ 不值得（79 KiB 相对 354 KiB 入口不算大头） |
| `chunk-subset-shared`（br 591 KiB） | **实测零请求**：只在用户真正用「自定义字体」时才加载（懒加载 worker 设计正确） | ✅ 已验证无问题，无需改动 |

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
| 白板加载分层缓存 | `/scene/` 从无缓存头 → 入口 no-cache + 带 hash 产物 immutable；第二次起省 354+19 KiB 下载与 1371 KiB 解析 | 0224 |
| **白板 gzip 回退** | gzip 客户端从 **1371 → 457 KiB**（−67%）；此前 `/scene/` 绕过了压缩中间件 | 0224 D7 |
| **依赖抬版（ADR 0225 阶段一）** | 进程内存 **253 → 155 MiB（−39%）**、冷启动 2.594 → **1.712 s（−34%）**、**13 个 API 端点 p50 全线 −6.2% ~ −32.1%**（JSON parse −32% / dump −30%）；依赖审计白名单 56 → 49 条（cryptography 7 条 CVE 真正修掉） | 0225 |
| 限流表有界 / `pool_pre_ping` / 请求体上限 | 健壮性 | — |
