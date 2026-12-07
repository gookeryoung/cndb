# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 文档
- 立项需求 0227 / ADR 0227《多 worker 并发（单例组件跨进程化）》（Proposed）：把 ADR 0218 的「带病运行」变成真支持。8 项单例中 **4 项属正确性问题**（限流三处、导入写闸、三个定时 refresher、后台线程去重），改用 SQLite 表 + `BEGIN IMMEDIATE` 跨进程共享；缓存与慢查询保留进程内但须在 `/api/health/ready` 的 `degraded_components` 如实标注。**两个关键方案已实测**：跨进程限流 4 进程 limit=30 恰好通过 30（精确，单次 2.61 ms ≈ 登录 bcrypt 170 ms 的 1.5%）、跨进程写闸 4 进程抢同表仅 1 个成功。记载 8 worker 读吞吐 **1983/s（5.4x）**。登记不变量 H83–H86。
- 立项需求 0226 / ADR 0226《写路径连接占用与事务语义修正》（Proposed）：实测发现 9 个写函数「持有 session 又 `engine.begin()`」，每请求占 **2 个连接池位**（池 15 → 并发写 7 即饱和，第 8 个排队 15 s 后 500；直调 `bulk_create` 并发 16 时 p50 15008 ms、40/60 失败）。同时实测确认一个**长期未发现的数据一致性缺陷**：注释承诺「主行 + link 同一事务、失败全部回滚」，实际是两个独立事务 —— `engine.begin()` 抛错后 session 事务里的主行仍在库（`count=1`），产生孤立行。修法已验证：复用 `db.connection()` 后并发 64 下 470 ms/51 失败 → **0.5 ms/0 失败**。附 8 组对照实验排除其他解释（SQLite 锁仅 104 ms、busy_timeout 无差异、加池 5+10→64+64 均无改善、0 条慢 SQL），登记不变量 H80–H82。
- `docs/PERF_BASELINE.md` 新增「首屏时间的真实构成」（CDP 限速实测）：正常 first-paint **804 ms** / 屏蔽 entry JS 672 ms / 屏蔽 CSS 1632 ms / **注入骨架屏仅 784 ms（省 20 ms，2.5%）**。据此**实测否决**四条曾被列入候选的优化方向：首屏骨架屏（渲染阻塞在 CSS 下载与 JS 执行，骨架写进 HTML 不会让 CSS 更早到达，且首帧本来就不是白屏）、entry 拆并行 chunk（ES module 依赖链强制串行，数学上不成立）、HTML 内联关键资源（HTML 变 250 KiB 不可缓存，与 ADR 0224 的 immutable 分层缓存冲突）。同时记录一条**方法论教训**：曾从 `index.html` 的 `<div id="root"></div>` 是空的推断「首屏 848 ms 纯白屏」，实测首帧其实已是完整表单 —— 未验证的推断不能作为立项依据。附复现命令与「本地不限速测不出差异（DCL 仅 92 ms）」的前置条件。

### 修复
- 多 worker P3：运行时形态口径收口（ADR 0227 D1/D5 / H86）。`SingletonComponent` 新增 `shared` 字段区分「已跨进程共享」（限流 / 写闸 / 三个 refresher / 后台线程）与「允许每 worker 一份」（缓存、慢查询聚合）；新增 `degraded_components()` 只列未共享项，接入 `/api/health/ready` 与 `/admin/info` 的 `_runtime_shape` —— 多 worker 下**不再为空**（实测输出 `["list_cache","slow_query_registry"]`），避免把可降级组件伪装成已共享而误导排障。启动告警文案同步改为「限流 / 写闸 / 定时任务已跨进程共享（ADR 0227）」并列出仅剩的降级项。
- 多 worker P2：三个定时 refresher 跨进程去重（ADR 0227 D4 / H85）。新增 `single_flight(name, ttl_seconds)` 上下文管理器（拿不到租约返回 `False` → 该轮跳过而非阻塞，避免线程堆积），接入存储用量快照 / FTS 一致性校验 / 帮助图示重建三处：多 worker 下同一轮只执行一次，不再 N 份重复统计与重复写盘。租约不可用时恒返回 `True`（每 worker 都跑，如实降级）。修导入写闸的测试隔离：`conftest` 新增 `_bind_lease_store` 在用例开始前绑定并清空租约表 —— 写闸主键是表 id，测试库自增归零会让不同用例拿到同一 id，残留租约导致与本用例无关的「仍在执行写入」偶发失败。
- 多 worker P1：跨进程租约（ADR 0227 D3/D4 / H84 H85）。新增 `core/singleton_lease.py`（`SqliteLeaseStore`：写闸 `acquire_gate`/`release_gate` + 定时任务 `acquire_lease`/`release_lease`，均用 `BEGIN IMMEDIATE` 原子占位、按 owner 释放、带 TTL 可接管），导入写闸改为跨进程互斥（store 不可用时退回进程内锁并告警）。**实测 4 进程抢同一表恰好 1 个成功**（进程内实现会 4 个全成 → 同表并发导入数据损坏）。修一个实测出的设计缺陷：过期判定原用「本次调用的 ttl」而非「租约自身 expires_at」，导致不同 TTL 交替时误判；改为表内存 `expires_at` 自解释。
- 多 worker P0：登录限流改为跨进程共享（ADR 0227 D2 / H83）。新增 `core/ratelimit_store.py`（SQLite + `BEGIN IMMEDIATE` 保证「判 + 写」原子），`SlidingWindowLimiter` 加 `store` 参数（None = 退回进程内并如实降级），`auth.py` 惰性绑定当前 engine。**实测 4 进程各试 50 次、limit=30 → 恰好通过 30 次**（进程内实现会是 120，防爆破失效），单次判定 2.61 ms（登录 bcrypt 170 ms 的 1.5%）。修测试隔离：`conftest.py` 新增 `_bind_ratelimit_store` 在用例开始前把 store 绑到测试内存库并清空，否则计数会落全局磁盘库、跨用例残留成「莫名其妙的 429」。（P1–P3 待做）
- 同时修掉同源的**数据一致性缺陷**：注释承诺「主行 + link 同一事务、失败全部回滚」，实际是两个独立事务 —— 实测 `engine.begin()` 抛错后 session 事务里的主行仍在库（`count=1`），留下孤立行。改用 session 连接后事务单一，新增 `tests/test_write_path_connection.py` 7 例钉死（含 AST 静态防回流、并发不崩、失败必回滚三个维度）。
- 修写路径每请求占 2 个连接池位的缺陷（ADR 0226 P0–P2，H80–H82）：9 个写函数原用 `with engine.begin()` 另借连接，叠加请求级 session 后池 15 位 ÷ 2 = **并发写 7 即饱和**，第 8 个排队 15 s 后 500。新增 `_write_conn(engine, db)` 上下文管理器：`db` 非空时复用 `db.connection()`（1 池位）并在块末 `db.commit()`、异常时 `db.rollback()`；`db` 为空（CLI/后台任务）保持原 `engine.begin()`。另修 `bulk_update` 的读校验同样另借连接的问题。**实测：并发 16 从 15008 ms/40 失败 → 4.4 ms/0 失败；并发 32 从 15013 ms/38 失败 → 24.8 ms/0 失败；并发 64 → 26.0 ms/0 失败**。
- 修 `scripts/verify_changed.py` 的缺口：它只认 `frontend/src/` 的 TS 改动，`frontend/tests/e2e/*.spec.ts` 的改动被当成「无 TS 变更」静默跳过 —— 改了 e2e 在本地毫无反馈，容易误以为已验证。现新增 `plan_e2e`：列出受影响的 spec 并给出可复制的 `pnpm e2e` 命令（不自动执行，Playwright 需要 webServer，超出 F1 内环职责），同时修正末行「nothing to run」与实际提示矛盾的问题。补 4 例单测。


## 历史版本

- [0.6.3](docs/releases/0.6.3.md)
- [0.6.2](docs/releases/0.6.2.md)
- [0.6.1](docs/releases/0.6.1.md)
- [0.6.0](docs/releases/0.6.0.md)
- [0.5.13](docs/releases/0.5.13.md)
- [0.5.12](docs/releases/0.5.12.md)
- [0.5.11](docs/releases/0.5.11.md)
- [0.5.0](docs/releases/0.5.0.md)
- [0.2.7](docs/releases/0.2.7.md)
- [0.2.6](docs/releases/0.2.6.md)
- [0.2.5](docs/releases/0.2.5.md)
- [0.2.4](docs/releases/0.2.4.md)
- [0.2.3](docs/releases/0.2.3.md)
- [0.2.2](docs/releases/0.2.2.md)
- [0.2.1](docs/releases/0.2.1.md)
- [0.2.0](docs/releases/0.2.0.md)
- [0.1.14](docs/releases/0.1.14.md)
- [0.1.13](docs/releases/0.1.13.md)
- [0.1.12](docs/releases/0.1.12.md)
- [0.1.11](docs/releases/0.1.11.md)
- [0.1.10](docs/releases/0.1.10.md)
- [0.1.9](docs/releases/0.1.9.md)
- [0.1.8](docs/releases/0.1.8.md)
- [0.1.7](docs/releases/0.1.7.md)
- [0.1.6](docs/releases/0.1.6.md)
- [0.1.5](docs/releases/0.1.5.md)
- [0.1.4](docs/releases/0.1.4.md)
- [0.1.3](docs/releases/0.1.3.md)
- [0.1.2](docs/releases/0.1.2.md)
- [0.1.1](docs/releases/0.1.1.md)
- [0.1.0](docs/releases/0.1.0.md)
