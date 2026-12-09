# 需求卡片：数据表排序口径修正（自动编号文本按数值序 · 关联字段可排序）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0260
- 级别：**S1**（跨 `query` / `records` / `lookups` / `lookup_sync` / `dashboard_data` 多个模块，但无表结构 / 迁移 / 权限 / 架构分叉 → 方案并入本卡，不出 ADR；若实现中需要新增冗余排序列或迁移，立即升 S2 补 ADR）
- 来源 / 提出人：用户（会话 2026-12-09，缺陷反馈）
- 日期：2026-12-09
- 关联 ADR：无（S1，方案并入本卡）；相关既有口径：ADR 0131（lookup 冗余列下推）、ADR 0046 D4（视图排序索引）、ADR 0028（自动编号推算）
- 状态：**已实现（2026-12-09）**

## 需求原句（逐字）

> 数据表，包含关联字段时，自动编号的文本关联字段排序功能异常。

需求方对本轮范围的处置（逐字）：

> 按建议写卡片

即：本轮按上一轮结论修「自动编号文本按数值序 + 关联字段按目标显示值排序」，`_lk_` 风格的新增冗余排序列后置，不做。

## 复现与现状（2026-12-09 实测）

| 场景 | 期望 | 现状 |
|---|---|---|
| 自动编号文本字段（`PRJ-1 / PRJ-2 / PRJ-10`，补零 0 位）升序 | `PRJ-1, PRJ-2, PRJ-10` | `PRJ-1, PRJ-10, PRJ-2`（字典序） |
| 引用（lookup）字段，源为上述自动编号文本 | 同上数字序 | 同上字典序 |
| 关联（link）字段点列头升序 / 降序 | 按目标行显示值排序 | 两次返回**同一顺序**（排序被整段丢弃） |

默认补零 4 位时字典序恰好等于数字序，缺陷只在补零位数不足（如 0）、编号超出补零位数或手动改号时暴露；关联字段排序则任何数据量下都不生效。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「自动编号的文本」 | **自动编号文本字段按数值序排序**：仅 `field_type=text` 且 `config.default_mode=auto_increment` 的字段。解析口径与 `next_increment_value` 完全一致（`re.escape(increment_prefix) + (\d+)` 全匹配 `str(v).strip()`，单一来源，禁止另写一套）。asc：数字键升序 → 未匹配值按原文升序排在其后 → NULL 恒最后；desc：数字键降序 → 未匹配值按原文降序 → NULL 恒最后。同键次级按原文、再按 `id ASC`，保证翻页稳定 | `services/core/query.py`、`field_types/text.py`、`services/core/records.py` | 单测：`PRJ-1 / PRJ-2 / PRJ-10` 双向；空值、`PRJ-1A`、无前缀值各一例 |
| C2 | 「文本关联字段」 | **引用（lookup）字段排序同口径**：单值按源值排序，源字段是自动编号文本时走 C1 数字序；多值 asc 取集合最小值、desc 取集合最大值，比较口径按源字段类型（自动编号按数字）。`_lk_first/_lk_max` 的写同步改用同一比较函数，存量由既有 `cndb lookup backfill` 幂等校正（**不新增列**） | `services/core/query.py`、`services/core/lookup_sync.py`、`cli/lookup.py` | 单测：单值 / 多值双向往返；新旧回填对拍；空值恒最后 |
| C3 | 「关联字段排序功能异常」 | **关联（link）字段排序生效**：排序键取目标行显示值（`config.display_field_id` 解析的字段值；未配置时按目标行 `id`）。单值直接比较，多值 asc 取最小 / desc 取最大；比较口径按显示字段类型（自动编号文本走 C1）。无关联、目标行已软删一律视为空值，恒最后 | `services/core/query.py`、`services/core/links.py`、`services/core/records.py` | 接口测试：单值 / 多值 / 空值 / 软删目标行四类；asc 与 desc 结果互为反序 |
| C4 | （口径单一） | **排序键单一来源**：SQL 下推、内存回退（`sort_rows_in_memory`）、仪表盘组件（`dashboard_data.apply_widget_query`）、排序索引判定（`ensure_sort_index`）共用同一「排序键」定义与同一比较函数；三种读路径必须新单测对拍一致 | `services/core/query.py`、`services/core/lookups.py`、`services/core/dashboard_data.py`、`services/core/ddl.py` | 对拍测试：同一夹具在三路径下顺序逐项相等 |
| C5 | （分页 / 游标） | 含关联字段排序时列表响应**不下发 `next_cursor`**（前端按 offset 翻页；游标已在排序变化时被 `GridPage` 清空，无需改前端）；请求 `after` 与关联排序同时出现 → 400，文案沿用「含 lookup 字段的筛选 / 排序不支持 keyset 翻页」口径；计数缓存签名不变（sorts 已在签名内） | `routers/records.py`、`services/core/records.py` | 接口测试：带 after 400；分页三页拼接无重复 / 无遗漏 |
| C6 | （索引不改） | 排序索引保持「无物理列 / 表达式排序不建索引」：关联字段与自动编号表达式排序均**不新建 / 不改名 / 不占槽位**；`ensure_sort_index` 的槽位与淘汰策略零改动 | `services/core/ddl.py` | 单测：link / 自动编号排序后表上索引集合不变 |
| C7 | （性能） | 关联字段排序必须 **SQL 下推**（相关子查询聚合目标显示值），禁止并入 `needs_post` 做整表内存排序；不得因排序触发 `POST_FILTER_SCAN_LIMIT` 的 400。15k 行夹具上排序请求的耗时不超过同表普通文本排序的 3 倍（记录读数，不作硬门禁） | `services/core/query.py`、`services/core/records.py` | `scripts/bench_perf.py` 读数；`EXPLAIN QUERY PLAN` 不含对主表的全表重扫重排 |
| C8 | （零结构变更 / 零回归） | 不新增列、不新增迁移、不改备份格式、不改 API 请求 / 响应结构；普通文本、数字、日期、选项字段的排序结果逐字节不变（回归对拍）；前端列头排序与视图排序字段下拉维持现状（本已对 link 开放，见 `buildColumns.tsx:267` / `ViewConfigDialog.tsx:85`） | 全链路 | 既有 `test_filter_sort_api.py` / `test_lookup_field.py` 全绿 + 新增对拍 |
| C9 | （明确不做） | 不做：`_lk_` 风格新增冗余排序列或物化排序键；跨表多字段复合排序优化（link 与物理列混合仍按声明顺序各下推）；keyset 支持关联排序；中文拼音 / 本地化排序；修改排序索引槽位策略；仪表盘维度排序之外的 analytics 排序口径 | — | `git diff` 不含表结构 / 迁移 / 依赖 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 方案要点（并入本卡，S1 不单出 ADR）

1. **排序键表达式（单一函数）**：新增 `services/core/sort_keys.py`，提供
   `auto_increment_sort_key(field) -> (numeric_expr, raw_col)` 与
   `value_sort_key(field_type, config, value)`（内存侧），SQLite / PostgreSQL 共用
   `substr + cast` 的同构表达式；非法值解析为 NULL，靠「数字键 IS NULL」把未匹配值排到数字值之后。
2. **lookup 下推**：`compile_sorts` 的 lookup 分支不再直接 `_lk_first/_lk_max` 裸列排序，而是对这两列套用源字段的排序键表达式（源为自动编号文本时即 C1 数字序）；多值聚合的写同步改用同一比较函数。
3. **link 下推**：`compile_sorts` 新增 link 分支，构造
   `SELECT MIN/MAX(<display sort key>) FROM <link 表> JOIN <目标表> ... WHERE link.row_id = 主表.id`
   的相关标量子查询作为 ORDER BY 键；目标行已软删在子查询 WHERE 里排除。
4. **内存回退与仪表盘**：`_lookup_sort_rank` / `_compare_values` 收敛到同一 `value_sort_key`，保证「同一数据、三条路径同一顺序」。
5. **游标**：`_list_response` 判定含 link 排序时跳过 `next_cursor` 编码；`records.list_rows` 在 `after` + link 排序时抛既有 ValueError 文案。

## 现状影响面（候选，开工前实现者核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 排序条件编译（lookup 分支 / 无物理列跳过） | `src/cndb/plugins/tables/services/core/query.py:585-637` | link 在 `col is None` 分支被 `continue` 丢弃（627-630） |
| 2 | 记录列表排序应用 | `src/cndb/plugins/tables/services/core/records.py:920-922` | `query.order_by(*compile_sorts(...))` |
| 3 | 内存回退排序 | `src/cndb/plugins/tables/services/core/lookups.py:474-524` | `_lookup_sort_rank` 列表按 `key=str` 取极值，字典序 |
| 4 | lookup 冗余列排序语义 | `src/cndb/plugins/tables/services/core/lookup_columns.py:1-13`、`lookup_sync.py:103-125` | 文本源按文本排序；多值 `min/max` 默认字符串比较 |
| 5 | 仪表盘组件排序 | `src/cndb/plugins/tables/services/core/dashboard_data.py:85-98`、`:157-176` | 数值优先、否则字符串；列表按 `str(list)` 比较 |
| 6 | 游标生成 / keyset 拒绝 | `src/cndb/plugins/tables/routers/records.py:356-365`、`records.py:902-908` | link 值是非 None 的 dict 列表，会生成不可反解的游标 |
| 7 | 排序索引 | `src/cndb/plugins/tables/services/core/ddl.py:676-711` | 无物理列直接 `return None`（C6 保持） |
| 8 | 自动编号推算口径 | `src/cndb/plugins/tables/field_types/text.py:46-86` | 排序解析必须复用同一正则 / 配置 |
| 9 | 前端排序入口 | `frontend/src/pages/grid/cells/buildColumns.tsx:267`、`view-config/ViewConfigDialog.tsx:85` | 已对 link 开放，无需改动 |
| 10 | 前端游标重置 | `frontend/src/pages/grid/GridPage.tsx:605-616` | 排序变化即清空游标（C5 无需改前端） |

> 本阶段只粗查，精查归实现者；`make preflight` 通过后再开工。

## 未决问题

- [x] 覆盖哪些字段类型 → 自动编号文本、引用（lookup）、关联（link）三类；普通文本 / 数字 / 日期等不变（C8）。
- [x] 非法值（不匹配「前缀 + 数字」）怎么排 → 排在该方向的数字值之后，按原文比较；NULL 恒最后（C1）。
- [x] 多值怎么聚合 → asc 取最小、desc 取最大，与 lookup / link 既有聚合语义一致（C2 / C3）。
- [x] link 未配置显示字段怎么排 → 按目标行 `id`，保证确定性（C3）。
- [x] 是否引入冗余排序列或迁移 → 不做，本轮全部用 SQL 表达式（C9）；若实现中发现无法下推再升 S2。
- [x] 是否支持 keyset 游标 → 不支持，含 link 排序时不下发 `next_cursor`，保持 offset 翻页（C5）。
- [x] 排序索引是否重建 → 不建、不改（C6）。
- [x] 仪表盘组件是否同口径 → 是，与列表共用同一比较函数（C4）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09「按建议写卡片」）
- [x] 开工前 `make preflight` 通过

## 落地状态（2026-12-09，S1）

- 新增 `services/core/sort_keys.py`：自动编号数字表达式（SQLite `substr + CAST`、PostgreSQL 正则）、
  内存侧 `ScalarKey` / `RowSortSpec`、`build_sort_specs`、`keyset_unsupported`。
- `query.compile_sorts` 增加 `engine` / `db` 入参（默认 None，向后兼容）：link 走相关标量子查询，
  lookup 的 `_lk_*` 套用源字段排序键，自动编号文本走表达式排序。
- `records.list_rows` 传入 `engine` / `db`；含表达式排序时 `after` 直接 400（C5）。
- `lookups.sort_rows_in_memory` 接收 `specs`；`dashboard_data` 组件排序复用同一比较器（C4）。
- `lookup_sync.encode_lookup_values` 多值 first/max 改为数字序取极值（存量用 `cndb lookup backfill` 校正）。
- `ddl.ensure_sort_index` 对自动编号文本返回 None（C6）。
- 实施期对 C5 的一处补强：`next_cursor` 的抑制范围从「仅 link」扩到「所有无物理列字段 +
  自动编号文本」，因为 keyset 按裸列定位在这些排序上同样会错页 / 400（不新增语义，只避免错数据）。
- 测试：`tests/test_sort_auto_increment_link.py`（12 例）；回归 `test_query_filter` / `test_lookup_field` /
  `test_filter_sort_api` / `test_keyset_and_export_cap` / `test_dashboard_data` 等 495 例全绿。
