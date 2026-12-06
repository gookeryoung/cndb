# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 文档
- ADR 0218（并发模型）立项草案：默认保持单 worker，多 worker 需 `CNDB_ALLOW_MULTI_WORKER` 显式授权 + 启动期自检（缓存 / 限流 / 线程登记 / 单表写闸四类单例组件）；长任务外置只落开关与降级；锁冲突并入慢查询聚合。同时回填 0216 P3 的提交 sha。

### 测试
- e2e 导入类用例改为轮询等待文档树落库（3 个 spec / 4 处）：文档树 10s TTL 缓存 + 写前失效存在并发窄窗口，「导入接口成功」不等于「紧接着查树可见」，2026-12-05 CI 因此在 `document-file-import` 出现 `1 flaky`。
- e2e `grid.spec.ts` 的进表路径改为 API 解析 wid/tid 后直达（与 perf 口径一致）：原「点第一个工作区行 → 点侧栏『员工表』」依赖列表排序且四段跳转累计超时（2026-12-05 CI `1 flaky`：首跑 30.1s 超时、重试才过），修复后 1.1s。

### 性能
- 管理台新增「慢查询」分项：把进程内聚合 Top-N（语句形态 / 次数 / 总·平均·最大耗时）接到 UI，单机排障不必再翻日志；空态明确说明「无慢查询属正常」。
- 性能基线 `ci` 段确认已含真 runner 读数（5 条旅程齐全、容差统一 +15%），更正 `$comment` 里过期的「待重采」描述，避免下一个人重复采集。
- bundle 预算新增「首屏总传输量」聚合门禁（entry JS + CSS + 首屏字体，实测 371.07 KiB / 上限 408.20 KiB）：此前 20+ 条 chunk 各有限额，但「首屏一共多少」无人拦。
- 日志支持 JSON 格式（`LOG_FORMAT=json`，默认 text）：生产容器便于采集器按字段过滤；异常仍保留完整 traceback，本地/CI 保持可读文本。
- 慢查询从「只打一条 warning」升级为进程内聚合 Top-N（语句归一化 + 有界表 + 总量指标），并新增 `GET /api/v1/admin/slow-queries` 供管理台/运维直接看，不用再翻日志。
- 新增 `cndb ops repair --task database.optimize`：`PRAGMA optimize` 刷新查询计划统计 + WAL 截断（幂等，可进 cron），避免 WAL 随写入无限膨胀。
- CI 新增依赖漏洞审计 job（`pip-audit`，判据为「不新增」+ 白名单）；E2E 加 `--fail-on-flaky-tests`，把「首次失败、重试才过」暴露出来而不是自动变绿。`make audit-deps` 可本地复跑。

### 修复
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
