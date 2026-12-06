# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### feat
- ADR 0218 P0/P1/P2 落地：新增运行时形态判定与启动期自检（多 worker 只 WARNING 不阻断，显式 `CNDB_ALLOW_MULTI_WORKER=1` 才视为授权）、`/api/health/ready` 与 `/admin/info` 暴露 workers/singleton_state、慢查询新增写锁冲突单独归类（不计入 Top-N 排序）、管理台「系统信息 → 运行时」与「慢查询 → 锁冲突」展示、部署模板与「要不要开多 worker」排障文档。长任务 `defer` 仅为契约占位，未接线（ADR D5b）。

### 文档
- ADR 0220（Brotli）立项草案，附本轮实测：top8 chunk brotli 比 gzip 再省 235 KiB / 16.4%；**brotli q5 比 gzip-6 更小且更快**（9.03 ms vs 13.82 ms），故静态资源走构建期 q11 预压缩、动态响应走 q5；q11 在线压缩 617 ms/618 KiB 明确排除。用 `brotlicffi` 走 Win7 路线，gzip 回退保持不变，首屏预算口径不改。
- ADR 0219 更正两处事实错误（调研实测推翻原判断）：match_keys 索引不是「无上限」，而是索引名固定 + `CREATE INDEX IF NOT EXISTS`，导致同表**只有第一个 match_keys 的索引会建起来**，其余静默失效、幂等键退化为全表扫；`drop_column` 只清 lookup 索引，删被 match_keys / 排序索引覆盖的字段时 SQLite 直接报错，用户得到 500「物理删列失败」——两项均为可复现的正确性 bug。
- ADR 0219（动态表自动索引）立项草案：不引入自动推断，改为收口已有的三套索引 —— 补数据源 match_keys 索引的数量上限（原本无上限、随同步任务数线性增长）、把排序索引淘汰判据从「最早创建」改为「最近未使用」、新增 `cndb ops repair --task tables.indexes` 诊断孤儿索引。
- ADR 0218（并发模型）立项草案：默认保持单 worker，多 worker 需 `CNDB_ALLOW_MULTI_WORKER` 显式授权 + 启动期自检（缓存 / 限流 / 线程登记 / 单表写闸四类单例组件）；长任务外置只落开关与降级；锁冲突并入慢查询聚合。同时回填 0216 P3 的提交 sha。

### 测试
- e2e 导入类用例改为轮询等待文档树落库（3 个 spec / 4 处）：文档树 10s TTL 缓存 + 写前失效存在并发窄窗口，「导入接口成功」不等于「紧接着查树可见」，2026-12-05 CI 因此在 `document-file-import` 出现 `1 flaky`。
- e2e `grid.spec.ts` 的进表路径改为 API 解析 wid/tid 后直达（与 perf 口径一致）：原「点第一个工作区行 → 点侧栏『员工表』」依赖列表排序且四段跳转累计超时（2026-12-05 CI `1 flaky`：首跑 30.1s 超时、重试才过），修复后 1.1s。

### 性能
- ADR 0220 P0–P2 落地：静态资源在构建期预压缩成 `.br`（q11，实测 20.4 MB → 5.4 MB / 26.6%）并由新中间件按 `Accept-Encoding` 直发，运行时零压缩 CPU；API 响应改用协商式压缩（brotli q5 优先、gzip 回退），替换原 `GZipMiddleware`。实测 8 个最大 chunk 的 br 比 gzip 再省 235 KiB / 16.4%；`brotlicffi` 走 Win7 路线。前端门禁新增「`.br` 产物缺失即红」，避免构建漏跑导致线上静默退回 gzip。
- 管理台新增「慢查询」分项：把进程内聚合 Top-N（语句形态 / 次数 / 总·平均·最大耗时）接到 UI，单机排障不必再翻日志；空态明确说明「无慢查询属正常」。
- 性能基线 `ci` 段确认已含真 runner 读数（5 条旅程齐全、容差统一 +15%），更正 `$comment` 里过期的「待重采」描述，避免下一个人重复采集。
- bundle 预算新增「首屏总传输量」聚合门禁（entry JS + CSS + 首屏字体，实测 371.07 KiB / 上限 408.20 KiB）：此前 20+ 条 chunk 各有限额，但「首屏一共多少」无人拦。
- 日志支持 JSON 格式（`LOG_FORMAT=json`，默认 text）：生产容器便于采集器按字段过滤；异常仍保留完整 traceback，本地/CI 保持可读文本。
- 慢查询从「只打一条 warning」升级为进程内聚合 Top-N（语句归一化 + 有界表 + 总量指标），并新增 `GET /api/v1/admin/slow-queries` 供管理台/运维直接看，不用再翻日志。
- 新增 `cndb ops repair --task database.optimize`：`PRAGMA optimize` 刷新查询计划统计 + WAL 截断（幂等，可进 cron），避免 WAL 随写入无限膨胀。
- CI 新增依赖漏洞审计 job（`pip-audit`，判据为「不新增」+ 白名单）；E2E 加 `--fail-on-flaky-tests`，把「首次失败、重试才过」暴露出来而不是自动变绿。`make audit-deps` 可本地复跑。

### 修复
- 修 `make pre-push` 在「删除文件」的改动下直接不可用：`verify_changed.changed_files` 把 `git diff --name-only` 列出的已删除文件也当成变更，于是把不存在的测试文件丢给 pytest，报 `no tests ran`（exit 5）。改为 `--diff-filter=d` + 存在性过滤。另修 ADR 0220 的实现选址：预压缩脚本改写为 Node（`frontend/scripts/precompress-static.mjs`，Node 内置 `zlib.brotliCompressSync`）—— CI 的 Frontend Build job 是纯 Node 环境，Python 版会 `spawnSync uv ENOENT` 直接让构建崩掉。
- ADR 0219 P0–P2 落地，修复两个可复现的正确性问题：①数据源幂等键索引名原为常量 `ix_{table}_match` + `CREATE INDEX IF NOT EXISTS`，导致同表**只有第一个 match_keys 的索引生效**，其余静默失效、upsert 的「先查后写」退化为全表扫（现索引名带列签名，并按 LRU 淘汰、lookup 索引受保护）；②`drop_column` 只清理 lookup 索引，删除被 match_keys / 排序索引覆盖的字段时 SQLite 直接报错（用户得到 500「物理删列失败」），现删列前统一清理引用该列的索引。另新增 `cndb ops repair --task tables.indexes` 诊断（来源 / 列 / `dbstat` 体量 / 孤儿索引，`--write` 清理），排序索引槽位淘汰由「最早创建」改为「最近未使用」。
- 修数据同步「保存并预览」被适配器必填校验静默拦下：上一轮为防表单被重置而加的守卫条件写成了「用户填过任务名就跳过补默认适配器」，而先填名再等 providers 到货正是常见顺序（也是 E2E 的顺序）→ 适配器为空 → 点保存不发请求、抽屉不关、按钮转圈、列表无新任务。判据改为只看「适配器字段本身是否为空」，并补一条能真正复现的回归单测（回退修复即红）。
- 修 `make cov-changed` 的工具缺陷：它没有读取 `pyproject.toml` 的 `[tool.coverage.run].omit`，导致任何一次改 `cli/main.py` 都被误报「not imported by any test」（明明补了用例仍红）。改为与全量门禁同源读取 omit，并显式打印被跳过的文件。
- 专项排查「表单初始化 effect 依赖查询结果」这一 flaky 根因模式：工作区设置页与「个人设置 → 用户资料」「大模型设置」三处回填 effect 改为按 id / 首次收敛（invalidate 重取数据不再把用户未保存的输入冲掉），并补行为守卫测试。
- 修复数据同步抽屉的保存被表单重置打断：初始化 effect 的依赖里带 `providers`，保存后 invalidation 引发 providers 重新取数 → effect 重跑 → 表单被重置成默认任务名、按钮卡在 loading、列表不出现新任务（2026-12-05 CI e2e 首跑必红）。改为 ref 守卫「本次打开只初始化一次」，providers 晚到仅在用户未填写时补默认 provider。
- 依赖审计白名单收口：`certifi` 定向抬到 2026.11.20、`pyasn1` 抬到 0.6.5（显式下限 pin，避免整链 upgrade 把 sqlalchemy 顶到 Windows 不存在的 2.1.x），白名单由 61 条降到 56 条。
- 补齐治理任务与流水线运行的中断回收：容器重建后不再留下永远「运行中」的行（治理任务曾因此让该表再也建不了新任务），启动时统一标为 failed 并给出可读原因。
- 应用内新增请求体上限（`MAX_REQUEST_BODY_BYTES`，默认 64 MiB，超限 413）：nginx 的 `client_max_body_size` 只在走内置代理时生效，直连端口/内网调用此前无任何闸门。
- 数据库连接池开启 `pool_pre_ping`：云上 NAT 掐断空闲连接后不再把死连接交给下一个请求（偶发 500）。
- 进程内限流的 key 表改为有界（cachetools TTLCache，容量 1 万 + 空闲淘汰），修掉「被爆破的随机用户名/IP 永久驻留」的无上界内存增长；淘汰方向只会更严格，不放宽拦截。
- 修工作区链接批准在成员唯一键竞争下报 500：`grant_viewer_members` 用 savepoint 吞掉单行冲突，且不把已存在成员计入 `created_member_ids`（撤回不误删他人身份），补回归测试。


## 历史版本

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
