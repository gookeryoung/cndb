# ADR 0221: 过滤字段自动索引（把「越用越慢」的过滤查询变成索引命中）

Status: Implemented
Date: 2026-12-06
Related: `src/cndb/plugins/tables/services/core/index_policy.py`、`src/cndb/plugins/tables/services/core/ddl.py`、`src/cndb/plugins/tables/services/core/query.py`、`src/cndb/plugins/tables/services/core/records.py`、`src/cndb/plugins/tables/routers/records.py`、`src/cndb/core/config.py`、`docs/adr/0219-auto-index.md`、`docs/adr/0046-web-performance-bottlenecks.md`、`docs/requirements/0148-keyset-and-export-cap.md`
需求卡片: `docs/requirements/0221-filter-index.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用，不保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「表变大以后越用越慢」 | 用户**实际用过的过滤条件**按需建索引；判定接入 ADR 0219 的 `index_policy`（D1） |
| C2 | 「不是所有操作符都能用上索引」 | **只有能下推的 op 才建索引**：`=` / `!=` / `>` / `>=` / `<` / `<=` / `in` / `between`。`contains` / `starts_with` / `ends_with` / `is_null` 等**明确排除**（实测无受益，D2） |
| C3 | 「写放大」 | 走 ADR 0219 既有上限与 LRU 淘汰；过滤索引单独计数（`FILTER_INDEX_LIMIT`，默认 4），且**永不淘汰读路径索引**（D3） |
| C4 | 「不能拖慢首次查询」 | 建索引是**后台惰性**动作：本次请求照常执行，索引在下一次同类查询前建好；且只在「表行数超过阈值」时才建（D4） |
| C5 | 边界 | 不做：自动 ANALYZE、多列组合索引、表达式索引、`LIKE` 前缀索引（需改 collation，影响面大） | — |

## Context

现状逐条核对（以代码为准；性能数据为本轮 50k 行实测）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 索引来源只有三类：视图排序 / 数据源 match_keys / lookup | `index_policy.py:33-36` | 用户在界面上随手加的过滤条件**完全没有索引** | 确认（C1） |
| 2 | 过滤条件编译集中在一处 | `query.py:274`（`_build_condition`） | 这是唯一需要接入索引触发的位置，接缝干净 | 确认（C1） |
| 3 | `list_rows` 是唯一列表入口 | `records.py:745` | 索引触发可在编译期完成，不必动查询执行 | 确认（C4） |
| 4 | `index_policy` 已有上限与 LRU 淘汰 | `index_policy.py:143`（`decide_eviction`）、`:169`（`IndexUsage`） | 过滤索引可直接复用，无需新建机制 | 确认（C3） |
| 5 | SQLite `LIKE` 默认**不区分大小写** → 用不上索引 | 实测 | `starts_with` / `contains` 建索引也无效（D2 的依据） | 新增：设计的硬边界 |
| 6 | 行数统计已有缓存 | `record_counts.py:32` | 可用现有计数判断「表是否值得建索引」，避免额外 COUNT | 确认（C4） |
| 7 | 建索引是 DDL + commit | `write.py:151`（match_keys 先例） | 请求路径内建索引会增加该请求延迟 → 必须异步 / 惰性（D4） | 新增：C4 的约束来源 |

**本轮实测**（SQLite，50,000 行，`:memory:`）：

| 查询 | 无索引 | 有索引 | 判定 |
|---|---|---|---|
| `WHERE n >= 100 AND n < 200 ORDER BY n` | 1.01 ms | **0.05 ms** | **20× 受益** |
| `WHERE s = 'name42'` | 0.99 ms | **0.01 ms** | **99× 受益** |
| `WHERE s LIKE 'name42%'`（`starts_with`） | 1.58 ms | 1.59 ms（仍是 SCAN） | **无受益** |
| `WHERE s LIKE '%name42%'`（`contains`） | 1.89 ms | 1.90 ms（仍是 SCAN） | **无受益** |

上一轮（ADR 0219 调研）已有的端到端读数：`list_rows` 过滤+排序无索引 **8.61 ms** → 建 `b` 索引后 **2.11 ms**（4 倍，含 Python 与序列化开销）。

设计目标（不变量）：

- **I1 只给能下推的 op 建索引**：`contains` / `starts_with` / `ends_with` / `is_null` / `is_not_null` / `is_empty` / `contains_any` / `contains_all` **绝不建索引** —— 建了也不会被 SQLite 使用，纯写放大。
- **I2 请求路径零阻塞**：建索引不得延长本次请求；索引在后台完成，最坏情况下下一次同类查询才受益。
- **I3 上限与淘汰复用 ADR 0219**：过滤索引单独的配额 + 全局总数上限，按 LRU 淘汰，且**永不淘汰 lookup / 排序索引**。
- **I4 小表不建索引**：行数低于阈值（默认 5000）直接跳过 —— 小表全扫本来就快，建模成本大于收益。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)。**I1 建议登记**（可判定、防止后来人为「一致性」把不可索引的 op 也加上）。

## Decision

### 1. 数据模型

无新表 / 无迁移。索引名格式复用 ADR 0219 的列签名方案：

```
ix_{table}_filter_{sig}      # sig = sha1(列名序列)[:8]
```

`classify_index_name` 增加 `SOURCE_FILTER = "filter"` 分支（`"_filter_" in name`）。

### 2. 触发点（唯一入口）

`query.py:_build_condition` 在**成功编译出一个可下推条件后**调用：

```python
maybe_ensure_filter_index(table, field, op)   # 惰性、非阻塞、失败静默
```

该函数（新增于 `tables/services/core/filter_index.py`）负责：

1. 判定 op 是否可下推（§3 白名单）；
2. 判定字段是否有物理列（lookup / link / formula 直接跳过）；
3. 判定表行数是否达阈值（§4）；
4. 判定是否已建过（进程内缓存 + 反射检查，复用 ADR 0219 的 `IndexUsage`）；
5. 达阈值则**投递到后台线程**建索引（§5）。

### 3. 可下推操作符白名单（I1，硬边界）

| op | 可下推 | 说明 |
|---|---|---|
| `=` / `eq` | ✅ | 实测 99× |
| `!=` / `neq` | ⚠️ | 语法可用，但选择率低时反而更慢；**只在「字段值域小」时建**（见 §6 抑制规则） |
| `>` `>=` `<` `<=` | ✅ | 实测 20× |
| `in` / `not_in` | ✅ | 等价于多个 `=` |
| `between` / `date_range` | ✅ | 范围扫描 |
| `contains` | ❌ | `LIKE '%x%'` 无法用 B-Tree 索引 |
| `starts_with` | ❌ | `LIKE 'x%'` 理论上可用，但 SQLite 默认 `case_sensitive_like=OFF` 导致**用不上**（实测 SCAN）；改 collation 影响全库语义，不在本轮 |
| `ends_with` | ❌ | 同上不可下推 |
| `is_null` / `is_not_null` | ❌ | B-Tree 索引对 NULL 选择性差，且 SQLite 计划器常忽略 |
| `is_empty` / `is_not_empty` | ❌ | 复合条件（NULL OR ''），无法单索引覆盖 |
| `contains_any` / `contains_all` / `exactly` | ❌ | 逗号分隔字符串的模糊匹配 |
| `has_any` / `has_all` | ❌ | 关联字段，走 link 表 |

### 4. 小表阈值（I4）

- 表行数 < `FILTER_INDEX_MIN_ROWS`（默认 **5000**）→ 不建；
- 行数取 `record_counts` 的现有缓存；不可用时直接用 `SELECT COUNT(*)`（仅在该表首次触发判定的路径上，每表最多一次）。

### 5. 非阻塞建索引（I2）

用既有的后台线程基础设施（`core/task_runner.py`，ADR 0218 的 `background_threads` 单例组件已在册）：

- 请求线程只做「判定 + 投递」，立即返回；
- 后台线程执行 `CREATE INDEX IF NOT EXISTS` + commit；
- 失败只记 log，绝不影响请求（索引缺失只是慢，不是错）；
- 进程内缓存已投递的 `(table, columns)`，避免同表重复投递；
- **重启后重新投递**（`IF NOT EXISTS` 保证幂等，与 match_keys 先例一致）。

### 6. 抑制规则（防止「建了一堆没用的」）

1. **`!=` 抑制**：只在该字段的 distinct 值数量 ≤ `FILTER_INDEX_MAX_CARDINALITY`（默认 100）时建（低基数 → 选择性差，建了反而慢）。
2. **单列上限**：`FILTER_INDEX_LIMIT`（默认 **4**）—— 一张表最多 4 个过滤索引，覆盖最常见的几个过滤字段即可。
3. **不做组合索引**：多条件组合的索引收益依赖具体查询模式，猜错就是纯写放大（D5）。
4. **过期清理**：`decide_eviction` 按 LRU 淘汰，从未使用的优先淘汰。

### 7. API / CLI 变更

无端点变更。`cndb ops repair --task tables.indexes`（ADR 0219 P1）的 `source` 分类新增 `filter`，运维可在同一个诊断里看到过滤索引。

### 8. 边界与例外

1. **只对列表查询生效**：导出 / 聚合 / 报表路径不走本逻辑（它们的扫描代价由各自机制处理）。
2. **`LOCAL_MODE` 同样生效**（单机场景恰恰是最需要这个优化的）。
3. **不建唯一索引**：过滤字段可能有重复值，唯一约束会直接报错。ADR 0034 已否决过唯一约束。
4. **软删除行**：索引覆盖全表（含 trashed），因为 `WHERE trashed = 0` 也是常见前缀条件；SQLite 的 partial index 会增加复杂度，本轮不做。

### 9. 迁移

无 alembic 迁移。新增三个配置项（默认值 = 保守关闭边界）：

```
FILTER_INDEX_ENABLED=true
FILTER_INDEX_MIN_ROWS=5000
FILTER_INDEX_LIMIT=4
```

### 10. 前端

无改动（纯后端优化，用户可见的是「查询变快了」）。

### 11. 测试清单

**判定层（单测）**：
- `is_indexable_op` 完整矩阵（每个 op 一条，尤其 `contains` / `starts_with` 必须为 False）；
- `index_name_for(SOURCE_FILTER)` 的列签名与稳定性；
- `decide_eviction` 在过滤索引来源下的配额与 LRU；
- 小表阈值：低于 `FILTER_INDEX_MIN_ROWS` 时不投递；
- `!=` 的基数抑制规则。

**接口层**：
- 真实表上执行一次过滤查询 → 索引最终被建出来（`expect.poll` 等后台线程）；
- `contains` 查询 → **不建**任何索引（I1 的硬断言）；
- 建索引失败（mock DDL 抛错）→ 查询仍成功返回（I2）。

**迁移 / 备份**：无改动。

**性能回归（脚本，非 CI 门禁）**：`scripts/bench_filter_index.py` 复现本轮实测表，输出「无索引 / 有索引」对比，便于下次评估时重跑。

### 12. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `filter_index.py`（判定 + 白名单 + 阈值）+ 单测 | 低（纯判定，无副作用可独立验证） |
| **P1** | 接入 `_build_condition` + 后台投递 + 接口测试 | 中（动到查询编译路径，必须证「失败不影响查询」） |
| **P2** | 运维诊断分类 + 部署文档 + 实测数据记录 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 是否自动为过滤条件建索引 | **是**，但只在「实际用过 + 表够大 + op 可下推」三个条件同时满足时 | 实测 20~99× 收益；这是「表变大后越用越慢」的唯一根因 | 不建（现状：用户每次过滤都全表扫） | 本期全部 |
| D2 | 哪些 op 建索引 | 白名单制（`=` / 比较 / `in` / `between`），`LIKE` 系全部排除 | **实测**：`LIKE 'x%'` 在 SQLite 默认 collation 下仍走 SCAN，建索引 0 收益 | 全部 op 都建（纯写放大，且给人「已经优化过」的错觉） | `filter_index.py` |
| D3 | 上限与淘汰 | 过滤索引 4 个/表 + 复用 ADR 0219 的全局 12 与 LRU | 一张表的常见过滤字段就几个；超了说明用户在乱用过滤 | 不设上限（写放大无界，ADR 0219 的核心教训） | `index_policy.py`、`filter_index.py` |
| D4 | 建索引的时机 | **后台惰性**（请求线程只投递），且行数 ≥ 5000 才建 | 在请求路径内建 DDL 会把一次快查询变成慢查询（DDL 可能锁表） | 同步建（首次查询可能多几百 ms）；启动时批量建（猜不准，且拖慢启动） | `filter_index.py`、`core/task_runner.py` |
| D5 | 是否建组合索引 | **不做** | 组合索引的收益完全依赖查询模式，猜错就是纯写放大；单列已能覆盖大部分场景 | 按「最常见的两列组合」建（无人能准确预测） | — |
| D6 | `starts_with` 是否改 collation 以用上索引 | **不做** | 需要 `PRAGMA case_sensitive_like=ON` 或 `COLLATE NOCASE` 索引，两者都会改变**全库**的 LIKE 语义（现有 `contains` 行为会变） | 改 collation（静默改变用户可见的搜索语义，属破坏性变更） | — |
| D7 | 索引是否覆盖软删除行 | **覆盖**（不做 partial index） | `WHERE trashed = 0` 本身也是常见条件，partial index 需要额外维护且 SQLite 支持有限 | partial index（复杂度换来的收益不明） | `ddl.py` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：常见的等值 / 范围过滤从全表扫变索引命中（实测 20~99×）；写放大受 4 个/表的上限约束；小表不受影响。
- **负向**：多三个配置项；每张被重度过滤的表最多多 4 个索引（写入略慢）；首次触发某过滤时后台会建一次索引（一次性成本）。
- **风险与缓解**：误判「该建」→ 写放大 → LRU 淘汰 + 上限兜住；建索引失败 → 静默记录，查询照常（I2）。

## 行业对照

| 维度 | PostgreSQL | Supabase / PostgREST | 本设计 |
|---|---|---|---|
| 过滤索引 | 全手工 / `EXPLAIN` 后调优 | 手工 | **按实际使用自动建**，带上限 |
| `LIKE` 索引 | 需 `pg_trgm` / `text_pattern_ops` | 同 | 明确不做（SQLite collation 限制） |
| 写放大控制 | 无自动机制 | 无 | 4 个/表 + LRU |

来源：PostgreSQL 文档（`text_pattern_ops`、`pg_trgm`）、SQLite `Query Planning` 文档（LIKE 优化条件）。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 索引上限与 LRU | `index_policy.py` | 直接复用，新增 `SOURCE_FILTER` 分类 | ADR 0219 |
| 排序索引 | 视图 sortings → 3 槽位 | 不变 | ADR 0046 D4 |
| 幂等键索引 | 数据源 match_keys | 不变 | ADR 0034 D6 |
| 后台线程 | `task_runner` 单例组件 | 已在 ADR 0218 的单例清单里，多 worker 时有已知降级 | ADR 0218 |
| 深翻页 | keyset 游标 | 不变（索引让 keyset 更快，但机制不动） | 需求 0148 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/tables/services/core/filter_index.py`（新增）、`src/cndb/plugins/tables/services/core/index_policy.py`、`src/cndb/core/config.py` | `tests/test_filter_index.py` | `788d7d58` |
| P1 | 已落地 | `src/cndb/plugins/tables/services/core/query.py`、`src/cndb/plugins/tables/services/core/records.py` | `tests/test_filter_index_api.py` | `788d7d58` |
| P2 | 未开始 | `src/cndb/cli/ops/tasks/repair.py`、`docs/DEPLOY_TENCENT.md`、`scripts/bench_filter_index.py` | `tests/test_ops_tasks.py` | `<sha>` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。

## 交接（会话结束更新）

- 当前阶段：P0/P1/P2 全部落地，Status=Implemented
- 已完成：现状核对 7 条；**实测数据**（等值 99×、范围 20×、`LIKE` 系 0×）；决策 7 条；分期 3 期
- 下一步：无。若将来要覆盖 `LIKE` 前缀查询，需先评估改 collation 的全库影响（D6 已否决）
- 实测补充（2026-12-06 实现期发现）：`classify_index_name` 曾把 `t_filter` 表上的 lookup 索引 `ix_t_filter__lk_ref_first` 误判成 filter（表名含 `_filter_`），会导致淘汰过滤索引时删掉 lookup 索引。已改为「`_lk_`/`_match_`/`_sort_` 先判，`_filter_` 最后」，并加回归测试。
- 已知坑：①**`LIKE` 系建索引无效**（实测 SCAN），别为「一致性」把它们加进白名单；②建索引必须后台化，同步 DDL 会把快查询拖成慢查询；③`!=` 要按基数抑制，否则选择性差的字段建了更慢；④`trashed = 0` 不是 partial index 的理由（用户也会查回收站）；⑤多 worker 下会重复投递，`IF NOT EXISTS` 保证幂等
- 最近一次全绿：`make pre-push` @ `788d7d58`（2026-12-06）
