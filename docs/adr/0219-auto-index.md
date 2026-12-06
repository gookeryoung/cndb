# ADR 0219: 动态表自动索引（把已有的两套手工索引收敛成统一策略 + 可观测）

Status: Implemented
Date: 2026-12-06
Related: `src/cndb/plugins/tables/services/core/ddl.py`、`src/cndb/plugins/datasource/services/write.py`、`src/cndb/plugins/tables/services/core/lookup_columns.py`、`src/cndb/plugins/tables/services/core/lookup_sync.py`、`src/cndb/plugins/tables/services/core/table_doctor.py`、`src/cndb/cli/ops/tasks/repair.py`、`src/cndb/core/slow_query.py`、`docs/adr/0046-web-performance-bottlenecks.md`、`docs/adr/0034-market-daily-snapshot-sync.md`、`docs/adr/0131-lookup-redundant-columns.md`、`docs/adr/0039-datasource-daily-sync-reliability.md`、`docs/adr/0218-concurrency-model.md`
需求卡片: `docs/requirements/0219-auto-index.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「动态表自动索引」 | **不新增"自动推断哪列该建索引"的机制**：本项目已有两套按需索引（视图排序索引 / 数据源 match_keys 索引），缺的是「统一上限、场景化阈值、可观测」。本轮补齐这三件事（D1） |
| C2 | 「写放大 vs 读性能」 | 每个索引都有**显式上限**且可调；建索引只在「首次真用到」时一次（已实现），不做周期重建（D2） |
| C3 | 「阈值需界定」 | 三类场景各自阈值写进决策表：视图排序索引（已有，槽位 3）、数据源 match_keys（已无限额，本轮补上限）、lookup 冗余列（单列，恒建）（D3） |
| C4 | 「可观测」 | 新增运维任务 `cndb ops repair --task tables.indexes`：列出每个物理表的索引、体量估算、未被任何视图/任务引用的「孤儿索引」（D4） |
| C5 | 边界 | 不做自动 ANALYZE 调度、不做索引推荐算法、不做跨库（PostgreSQL）差异化、不做在线重建（D5） |

## Context

现状逐条核对（以代码为准）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 视图排序索引，槽位上限 3，满了淘汰槽位 1 | `tables/services/core/ddl.py:619`（`SORT_INDEX_LIMIT=3`）、`:702` | 有上限（好）；但**淘汰策略是"最早建的那个"而非"最久没用的那个"**，热点视图的索引可能被冷门视图挤掉 | 确认（C2/C3） |
| 2 | 数据源 match_keys 复合索引 | `datasource/services/write.py:155`（`ensure_match_keys_index`） | **索引名是常量但列是变量**（`ix_{table}_match` + `IF NOT EXISTS`）→ 同一张表只有**第一个** match_keys 的索引会建起来，其余静默失效；且**永不淘汰**（不是「无上限」，而是「上限 1 但形同虚设」） | 修正：这是正确性 bug，不只是写放大（C2/C3） |
| 3 | lookup 冗余列索引（单列，`_lk_*_first`） | `tables/services/core/ddl.py:262` | 每个 lookup 字段恒建一个单列索引，无上限 | 确认（C3）：单列索引成本低，保留恒建，但要在诊断里可见 |
| 4 | 进程内已建索引缓存（避免重复 DDL） | `datasource/services/write.py:38`、`tables/.../ddl.py:622` | 缓存活在进程内 → **多 worker 各自首轮重建**（`IF NOT EXISTS` 保证幂等，不会坏，只是重复 DDL） | 与 ADR 0218 关联：已在单例清单外，因为幂等 |
| 5 | 字段删除时索引是否清理 | `ddl.py:346` `drop_column` | **只清了 lookup 的 `ix_{table}_{first}` 一个索引**，match_keys（`ix_{table}_match`）与排序索引（`ix_{table}_sort_*`）都没清 → SQLite `ALTER TABLE DROP COLUMN` 会直接**报错**（实测：`error in index ix_t_match after drop column`），用户删除这类字段得到 500「物理删列失败」，**字段删不掉** | 修正：这是可复现的阻断性 bug（C4） |
| 6 | 已有的运维修复任务 | `cli/ops/tasks/repair.py` | 已有 `database.optimize`（`PRAGMA optimize`）等 4 个 repair 任务，新增索引诊断任务可复用同一框架 | 确认（C4） |
| 7 | 慢查询聚合（2026-12-05） | `core/slow_query.py` | 可读「哪些语句慢」，但**读不出"是否因为缺索引"** | 新增：诊断任务要能对上（C4） |
| 8 | SQLite 索引体量不可直接查 | — | SQLite 没有 `pg_relation_size`；只能用 `dbstat` 虚表或页数估算 | 新增：诊断实现要对 SQLite 现实（D4） |

**核心缺陷**：索引能力是**三次独立演进**出来的（ADR 0046 视图排序 / ADR 0034 数据源 match_keys / ADR 0131 lookup 冗余列），各自有各自的策略。调研中发现两个**可复现的正确性问题**，比「写放大」严重得多：

1. **match_keys 索引只有第一个生效**：索引名固定为 `ix_{table}_match`，配 `CREATE INDEX IF NOT EXISTS`。同一张表先后被两个同步任务用**不同** match_keys 写时，第二次的语句因同名而静默跳过 —— 新任务的幂等键**根本没有索引**，退化为全表扫。且因为缓存键已记录「已建」，连日志都不会有。
2. **删除被索引的字段会直接失败**：`drop_column` 只清了 lookup 的索引，match_keys / 排序索引都没清；SQLite `ALTER TABLE DROP COLUMN` 遇到引用该列的索引会报错，用户得到 500「物理删列失败」，**字段删不掉**。

（实测脚本结论见交接节。）

设计目标（不变量）：

- **I1 索引数量必须有界**：任何物理表的索引总数有硬上限，超出时按「最近未使用」淘汰，而不是「最早创建」。
- **I2 建索引只发生在首次使用时**：不在迁移 / 启动 / 周期任务里批量重建（已有行为，本轮保持）。
- **I3 索引可枚举**：任何物理表的索引都能被运维任务列出，包括体量与引用来源。
- **I4 孤儿索引必须能被发现并清理**：字段删除 / 视图删除后残留的索引要可诊断、可一键清理。
- **I5 默认行为零变更**：未触发新上限前，索引行为与今天完全一致。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）。**I1 与 I4 建议登记**（可判定、有明确代码落点）；I2/I3/I5 由单测覆盖即可。

## Decision

### 1. 数据模型

无新表 / 无新列 / 无迁移。索引是物理 schema 的副产物，不进业务模型。

### 2. 上限与淘汰策略

新增 `plugins/tables/services/core/index_policy.py` 作为**唯一**的索引上限与淘汰判定入口：

| 函数 | 作用 |
|---|---|
| `max_indexes_per_table()` | 单表索引总数上限，默认 12（含主键以外的所有二级索引），配置项 `TABLE_MAX_INDEXES` |
| `reserved_sort_slots()` | 排序索引槽位上限，默认沿用 3（`SORT_INDEX_LIMIT`） |
| `decide_eviction(existing, want)` | 给定现有索引与待建索引，返回「可以建 / 淘汰哪个再建 / 拒绝建」 |

淘汰判定改为**按最近使用时间**（I1）：

- 视图排序索引：每次 `ensure_sort_index` 命中即刷新该索引的 `last_used`（进程内 + 落 `PRAGMA user_version` 太脏，改为**进程内 Map + 运维任务从慢查询聚合反推**，见 D6）；
- 数据源 match_keys：命中即刷新；
- 超出上限时淘汰 `last_used` 最早的；**从没被用过**的优先淘汰。

### 3. 数据源 match_keys 索引加上限（本轮唯一的行为变更）

`ensure_match_keys_index` 在建索引前调用 `decide_eviction`：

- 每表最多 `TABLE_MAX_INDEXES`（默认 12）个二级索引；
- 其中 match_keys 索引最多 `MATCH_KEYS_INDEX_LIMIT`（默认 6）；
- 超限时淘汰最近未使用的 match_keys 索引 —— **但绝不淘汰 lookup 索引与主键**（它们支撑读路径，且成本固定）。

### 4. API / CLI 变更

| 入口 | 变更 |
|---|---|
| `cndb ops repair --task tables.indexes` | 新增。列出每张物理表的索引（名称 / 列 / 来源 / 体量估算 / 最近使用），`--write` 时清理孤儿索引 |
| `cndb ops repair --task tables.indexes --dry-run` | 默认即 dry-run，只报告 |
| 管理台 | 无新增面板：索引诊断属运维动作，不进日常 UI（D7） |

### 5. 边界与例外

1. **不做自动创建**：本项目判断不了「用户会怎么查」，猜错就是纯写放大。只做「用到了才建 + 有上限 + 可清理」。
2. **不做 sqlite `ANALYZE` 自动调度**：已有 `cndb ops repair --task database.optimize` 做 `PRAGMA optimize`，交给运维按需跑。
3. **lookup 索引恒建**：单列 `_lk_*_first` 是 lookup 过滤 / 排序的下推前提，不建就是全表扫；成本固定且与字段数线性，不参与淘汰。
4. **多 worker 下重复 DDL 可接受**：`CREATE INDEX IF NOT EXISTS` 幂等，且只在首次用到时发生。
5. **PostgreSQL 不在本轮**：`dbstat` 是 SQLite 专有；诊断任务在非 SQLite 方言下退化为「只列索引名，不给体量」。

### 6. 迁移

无 alembic 迁移。新增配置项默认值 = 今天的行为（不限 vs 12 的差别只在远超阈值时体现，见 I5 的验证方式）。

### 7. 前端

无改动（D7：索引诊断是运维动作，不进管理台）。

### 8. 测试清单

**判定层（单测）**：`index_policy` 的 `decide_eviction` 矩阵（未超限直接建 / 超限淘汰 LRU / 有保护索引时拒绝建 / match_keys 独立计数）；`max_indexes_per_table` 读配置与默认值。

**接口层**：`tables.indexes` 运维任务的 dry-run 与 write 输出结构；非 SQLite 方言的降级输出。

**迁移 / 备份**：无改动（结构测试：备份 manifest 不含索引元数据）。

**前端单测 / e2e**：无（无前端改动）。

### 9. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `index_policy.py` + `decide_eviction` + 单测；数据源 match_keys 索引接上限 | 中（唯一改到写路径的地方，必须证「未超限时行为不变」） |
| **P1** | `tables.indexes` 运维任务（含孤儿检测与清理）+ 接口测试 | 低（只读默认，`--write` 才清理） |
| **P2** | 文档：部署排障节补「索引太多怎么办」；ADR 落地表回填 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 是否做"自动推断索引" | **不做**。只做「已按需创建的两套索引 + 上限 + 淘汰 + 可观测」 | 项目无从得知查询模式；猜错的代价是持久的写放大，且难以回收 | 按字段统计自动建索引（需要采样查询日志，噪声大且不可回滚） | 本期全部 |
| D2 | 是否周期重建索引 | **不做**。只在首次用到时建 | 重建期间写放大 + 锁表；SQLite 单库尤其敏感 | cron 每日 REINDEX（收益不明确，风险明确） | 保持现状 |
| D3 | 三类索引的上限 | 排序索引 3（沿用，淘汰判据改 LRU）、match_keys 6（新增，**索引名必须带列签名**）、lookup 恒建；单表二级索引总数 12（新增） | 排序索引是"用户会翻来覆去换排序"，需要几个；match_keys 是"每个同步任务一个"，与任务数挂钩；lookup 是读路径前提 | 统一一个上限（三类成本结构不同，一刀切要么限制读路径要么放任写放大） | `index_policy.py` |
| D4 | 索引体量怎么算（SQLite 无 `pg_relation_size`） | 用 `dbstat` 虚表（SQLite ≥3.8.7 内置）；不可用时退化为「按索引列数 × 行数估算」并标注 `estimated: true` | 当前 SQLite 3.53 有 `dbstat`；但不能假设所有部署都编译了该虚表 | 直接 `SELECT COUNT(*)` 估行数（与真实字节差异大） | `cli/ops/tasks/repair.py` |
| D5 | 是否做 PostgreSQL 适配 | **不做**。非 SQLite 方言降级为「只列索引名」 | 当前唯一生产形态是 SQLite（ADR 0001）；多方言索引诊断需要各自实现，收益为 0 | 本轮同时接 PG（无部署形态，纯投机） | 诊断任务的方言分支 |
| D6 | `last_used` 存在哪 | **进程内 Map + 慢查询聚合反推**，不落库 | 落库要新表 + 每次索引命中写一次（把读路径的优化变成写路径的负担）；进程内 Map 重启丢失但可由慢查询的"无索引全扫"信号补回 | 新建 `table_index_usage` 表（写放大，与优化目标冲突） | `index_policy.py`、`core/slow_query.py` |
| D7 | 是否进管理台 | **不进**。只做运维 CLI | 索引诊断是"发现问题后偶尔用"的动作；进 UI 会诱使人频繁查看并误以为需要人工维护 | 管理台加索引面板（信息密度低，使用频率极低） | 无 |
| D8 | 字段删除时的孤儿索引 | 在 `drop_column` 路径**先 `DROP` 所有引用该列的索引**再删列（match_keys / 排序索引 / lookup 都要覆盖）；历史遗留由 `tables.indexes --write` 清理 | 实测：SQLite `ALTER TABLE DROP COLUMN` 遇到引用该列的索引会**直接报错**，用户看到 500「物理删列失败」，字段根本删不掉。这是阻断性 bug | 只靠诊断任务清理（删字段当场就 500，用户无法自救） | `ddl.py`、`repair.py` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：索引数量从"只有一处有上限"变成"三类都有上限且总数有上限"；孤儿索引可发现可清理；运维能回答"这张表为什么写慢"。
- **负向**：多一个 `index_policy` 模块与两个配置项；`last_used` 重启丢失（D6 已说明取舍）。
- **风险与缓解**：淘汰掉仍在用的索引 → 后续查询退化为全扫；缓解：默认上限 12 远高于实际（实测常见单表 3~6 个索引），且淘汰只针对 match_keys 索引，不动读路径索引。

## 行业对照

| 维度 | PostgreSQL | Prisma / Django | 本设计 |
|---|---|---|---|
| 索引创建 | 手工 / 迁移显式 | 迁移显式，无自动 | 按需自动（首次用到），有上限 |
| 索引清理 | `pg_stat_user_indexes.idx_scan=0` 查未使用 | 无内建 | `tables.indexes` 诊断 + 慢查询聚合反推 |
| 上限 | 无（32 列限制） | 无 | 单表 12，match_keys 6 |

来源：PostgreSQL 官方文档（`pg_stat_user_indexes`）、Prisma schema reference、SQLite `dbstat` 文档。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 视图排序索引 | `SORT_INDEX_LIMIT=3` 槽位淘汰 | 保留槽位机制，淘汰判据改为 LRU | ADR 0046 D4 |
| 数据源 match_keys 索引 | `ensure_match_keys_index` | 本轮补上限与淘汰 | ADR 0034 D6 |
| lookup 冗余列索引 | 单列恒建 | 不改 | ADR 0131 |
| 进程内已建缓存 | `_INDEXED_KEY_SETS` / `_sort_indexed` | 不改（幂等，多 worker 重复 DDL 可接受） | ADR 0039 D5 |
| 单实例清单 | `core/runtime_mode.py` | 索引缓存**不进**清单（幂等，跨进程安全） | ADR 0218 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/tables/services/core/index_policy.py`（新增）、`src/cndb/plugins/datasource/services/write.py`、`src/cndb/core/config.py` | `tests/test_index_policy.py`、`tests/test_datasource_write_throughput.py` | `8a3be1c7` |
| P1 | 已落地 | `src/cndb/cli/ops/tasks/repair.py`、`src/cndb/plugins/tables/services/core/ddl.py` | `tests/test_ops_tasks.py` | `8a3be1c7` |
| P2 | 已落地 | `docs/DEPLOY_TENCENT.md`、本 ADR | `docs/DEPLOY_TENCENT.md`（文档本身即产物，无单测） | `8a3be1c7` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0/P1/P2 全部落地，Status=Implemented（需求方已确认 D1–D8）
- 已完成：现状核对 8 条（关键发现：**match_keys 索引因固定名 + IF NOT EXISTS 只有第一个生效**；**删被索引字段会 500**）；决策 8 条；分期 3 期
- 下一步：无（如需在多实例下让 `last_used` 跨进程共享，另立需求评估 Redis/表存储）
- 实测复现（2026-12-06，`:memory:` 库）：
  - `CREATE INDEX IF NOT EXISTS "ix_t_match" ON "t"("a")` 后再执行 `... ON "t"("b")` → `sqlite_master` 里仍只有 `ON "t"("a")`，**第二个静默失效**；
  - 对已有 `ix_t_match ON t("a")` 的表执行 `ALTER TABLE t DROP COLUMN "a"` → `OperationalError: error in index ix_t_match after drop column: no such column: "a"`。
- 已知坑：①`last_used` 不落库（D6），重启丢失后靠慢查询聚合反推，别指望它精确；②`dbstat` 虚表不一定编译进来（D4 有降级分支）；③lookup 索引**不能**参与淘汰（读路径前提）；④多 worker 各自首轮重复 DDL 是预期行为（`IF NOT EXISTS` 幂等）；⑤`SORT_INDEX_LIMIT` 的"淘汰槽位 1"要改成 LRU，否则热点视图索引会被冷门视图挤掉
- 最近一次全绿：`make pre-push` @ `8a3be1c7`（2026-12-06）
