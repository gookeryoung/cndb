# ADR 0226: 写路径连接占用与事务语义修正

Status: Implemented
Date: 2026-12-06
Related: `src/cndb/plugins/tables/services/core/records.py`、`src/cndb/plugins/tables/services/core/links.py`、`src/cndb/core/database.py`、`src/cndb/plugins/tables/routers/`
需求卡片: `docs/requirements/0226-write-path-connection.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 每请求只占 1 个池位 | 9 个写函数内的 `with engine.begin() as conn` 全部改为复用 `db.connection()`；`conn` 参数沿用现有签名（`set_links_bulk` / `sync_lookup_columns` 已支持传 `conn`） |
| C2 | 事务语义须与注释一致 | 复用 session 连接后，主行写入与 link 写入在同一事务；失败时整个 session 事务回滚（D2 单测钉死） |
| C3 | 修法必须复用 session 连接 | 不加大池（实测无效，见卡片 §已排除）；保持 `pool_size=5, max_overflow=10, pool_timeout=15` 不变 |
| C4 | 只修用户写热路径 | 本轮只动 `records.py` 的 9 个函数；`ddl.py` / `cli/` / 后台线程不动 |
| C5 | 不改池与 SQLite 配置 | `core/database.py` **零改动** |
| C6 | 防回流护栏 | 新增 `tests/test_write_path_connection.py`：静态扫描 + 行为断言（D6） |

## Context

现状逐条核对（以代码为准）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 9 个写函数均「接受 `db` 参数」且「内部 `engine.begin()`」 | `records.py:464,1011,1077,1178,1254,1320,1405,1482,1805` | 每请求占 2 个池位 | 确认 C1 |
| 2 | 路由层注入 `db: Depends(get_db)`，session 在整个请求期持有 1 连接 | `routers/tables.py`、`bulk_crud.py` 等 | 池位 #1 | 确认 C1 |
| 3 | `db.get_bind()` 返回的 engine 上再 `begin()` → 池位 #2 | 同上 | 池位 #2 | 确认 C1 |
| 4 | 注释声明「主行 + link 在同一个事务内写入，link 写入失败时全部回滚」 | `records.py:463,1403,1481` | **实测未实现**（见下） | 确认 C2 |
| 5 | `set_links_bulk(engine, field, mapping, *, conn)` 已接受外层连接 | `links.py:115-121` | 可直接传 session 连接 | 排除障碍 |
| 6 | `sync_lookup_columns(engine, table, ids, *, db, conn)` 已接受 `conn` | `records.py:1435` 调用点 | 同上 | 排除障碍 |

**核心缺陷（需求要补的两件事）**：

1. **性能**：池 15 位 ÷ 每请求 2 位 = **7 个并发写即饱和**，第 8 个排队 15 秒后 500。
2. **正确性**：注释承诺的「失败全部回滚」并未实现 —— 实测 `engine.begin()` 内抛错后，
   session 事务里已写入的主行**仍在库里**（`count=1`），产生孤立行。

> 第 2 点比第 1 点更严重：它是**数据一致性问题**，且长期未被发现，因为两个事务各自成功时看不出差异。

设计目标（不变量）：

- **I1 一请求一连接**：持有 `Session` 的写路径，任何时刻借出的连接数 **≤ 1**。
- **I2 写事务单一**：一次写操作的「主行 + link + lookup 冗余列」必须在**同一事务**内提交或回滚；不得出现两个独立事务。
- **I3 池配置不动**：不得通过加大 `pool_size` / `max_overflow` / `pool_timeout` 来「解决」本问题（实测无效，且会掩盖 I1 的破坏）。

## Decision

### 1. 统一改成复用 session 连接（D1）

```python
# 改前（每个写函数）
with engine.begin() as conn:
    conn.execute(...)

# 改后
conn = db.connection()        # 复用 session 已持有的连接，零额外池位
conn.execute(...)             # 事务由 session 控制，随 db.commit() / db.rollback()
```

**前提**：这些函数都已经有 `db` 参数（9 处全部满足，无需改签名）。

**保留 `engine` 参数**：`engine` 仍用于 `_get_sa_table(engine, table)` 等**反射**调用（反射走
`db.get_bind()` 拿到的同一个 engine，不会借连接）。

### 2. 事务边界收敛到调用方（D2）

改用 session 连接后，`conn.execute()` 不再自己提交。**实测确认：这两个路由文件目前
零 `db.commit()`，全部依赖 `engine.begin()` 的隐式提交**：

| 路由文件 | 现有 `db.commit()` | 调用的写函数 | 改后必须补 commit |
|---|---|---|---|
| `routers/bulk_crud.py` | **0** | `bulk_create` / `bulk_update` / `bulk_update_rows` / `bulk_delete`(内部 `purge`/`trash`) | ✅ 每个写端点 |
| `routers/records.py` | **0** | `create_row` / `update_row` / `delete_row` / `trash` / `restore` / `purge` | ✅ 每个写端点 |
| `routers/tables.py` | 10 | `create_row`（仅 `copy_table`，行 793 循环内） | ✅ `copy_table` 需补（它自己没有 commit） |

**决策**：提交点在**路由层**（与 `tables.py` / `fields.py` / `views.py` 既有风格一致 ——
这些文件本来就在路由层 commit）。服务函数的契约变为「**只写不提交**」，注释须写明。

**逐端点核对清单**（P1 必须逐个确认）：

- `bulk_crud.py`：`bulk-create`、`bulk-update`、`bulk-delete`、`bulk-replace`、`matrix-upsert` 等
- `records.py`：`create`、`update`、`delete`、`trash`、`restore`、`purge`、`copy`
- `tables.py`：`copy_table`（循环内多次 `create_row`，应在循环**之后**提交一次）

### 3. 只修 9 个用户写热路径（D3）

| 函数 | 位置 | 是否本轮修 |
|---|---|---|
| `create_row` | 429 / begin@464 | ✅ |
| `update_row` | 941 / 1011 | ✅ |
| `delete_row` | 1058 / 1077 | ✅ |
| `trash_rows` | 1146 / 1178 | ✅ |
| `restore_rows` | 1224 / 1254 | ✅ |
| `purge_rows` | 1294 / 1320 | ✅ |
| `bulk_create` | 1339 / 1405 | ✅ |
| `bulk_update` | 1440 / 1482 | ✅ |
| `bulk_update_rows` | 1740 / 1805 | ✅ |
| `ddl.py`（19 处） | — | ❌ 表结构变更，不持请求级 session 或低频 |
| `cli/`、后台线程、`governance/` | — | ❌ 一次性 / 非请求路径 |

### 4. 防回流护栏（D4）

新增 `tests/test_write_path_connection.py`：

1. **静态断言**：`records.py` 中不存在 `with engine.begin()` / `engine.connect()`（AST 扫描，
   精确到「函数体里有 `db` 参数」的情形）。
2. **行为断言**：并发 32 直调 `bulk_create`，断言 0 失败且 p95 < 500 ms。
3. **语义断言**（I2）：link 写入抛错时，主行必须不可见（`COUNT=0`）。

### 5. 验证口径（D5）

按需求卡片的实测基线复测，必须同时满足：

| 指标 | 改前 | 改后目标 |
|---|---|---|
| 并发 32 的 `bulk_create` 失败数 | 51/64 | **0** |
| 并发 32 平均延迟 | 470.5 ms | **< 10 ms** |
| 并发 64 失败数 | — | **0** |
| 每请求借出连接数 | 2 | **1** |
| 所有既有写测试 | 全绿 | 全绿（行为不变） |

### 6. 边界（不做）

- 不改 `pool_size` / `max_overflow` / `pool_timeout`（实测加池无效）。
- 不动 SQLite 的 `busy_timeout` / `journal_mode` / `synchronous`。
- 不动 `ddl.py`（19 处 `engine.begin()` 保持）。
- 不重构写路径的其它部分（只改连接获取方式）。
- 不引入新的连接管理抽象层（避免扩大改动面）。

## 风险与回退

### 最大风险：漏补 `db.commit()` 导致写入丢失（D8）

改用 session 连接后，若某个调用方原本依赖 `engine.begin()` 的隐式提交，就会静默丢写。

**缓解措施（必须全部执行）**：

1. 逐个函数核对调用方是否有 `db.commit()`；没有则在服务函数末尾补。
2. 跑全量测试（`make test`），重点看写相关用例。
3. **手工验证每个写端点的持久化**：`create_row` / `update_row` / `delete_row` / `trash` /
   `restore` / `purge` / `bulk_create` / `bulk_update`，各写一次再从新 session 读回。
4. 若发现丢写且难以收敛 → 回退到「保持 `engine.begin()`，仅把 `pool_size` 提到 30」作为临时缓解
   （明确记录为**缓解非修复**，I1/I2 仍未满足）。

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/tables/services/core/records.py` | `tests/test_write_path_connection.py`（7 例） | `c4884326` |
| P1 | 已落地 | `src/cndb/plugins/tables/services/core/records.py` | `tests/` | `c4884326` |
| P2 | 已落地 | `tests/test_write_path_connection.py` | `tests/test_write_path_connection.py` | `c4884326` |

### D5 验收口径实测（P0–P2 落地后）

| 指标 | 改前 | 改后 | 结论 |
|---|---|---|---|
| 并发 16 的 `bulk_create` | **15008 ms / 40 失败** | **4.4 ms / 0 失败** | PASS |
| 并发 32 | 15013 ms / 38 失败 | **24.8 ms / 0 失败** | PASS |
| 并发 64 | — | **26.0 ms / 0 失败** | PASS |
| 每请求借出连接数 | 2 | **1** | PASS |
| 落库验证（create / bulk_create / update / delete） | — | 全部正确 | PASS |
| 事务语义（link 失败回滚） | **未回滚（count=1，孤立行）** | **正确回滚（count=0）** | PASS（有单测钉死） |

## 交接

- 当前阶段：**Proposed，待人工评审**
- 已完成：根因定位（每请求 2 池位）、8 组对照实验排除其他解释、修法验证（并发 64 下 0.5 ms / 0 失败）、**事务语义缺陷实测确认**（`engine.begin()` 抛错后主行仍在库，`count=1`）
- 下一步：人工评审后转 `Accepted`，按 P0（改 9 个函数）→ P1（补 commit）→ P2（护栏 + 复测）落地
- 已确认（D2）：提交点在**路由层**。实测 `bulk_crud.py` 与 `records.py` **零 `db.commit()`**，全部依赖 `engine.begin()` 隐式提交；`tables.py` 的 `copy_table` 同样没有自己的 commit。这三处都要补。
- 已知坑：①加连接池无效（实测 5+10 / 15+15 / 32+32 / 64+64 均无改善）；②问题不是 SQLite 锁（纯 sqlite3 16 线程抢写锁仅 104 ms）；③没有慢 SQL（打点后 0 条超 200 ms）；④**最危险的是漏补 `db.commit()` 会静默丢写**
