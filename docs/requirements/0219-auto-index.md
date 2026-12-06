# 需求卡片：动态表自动索引（上限 + 淘汰 + 可观测）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0219（S2，方案见 `docs/adr/0219-auto-index.md`）
- 来源 / 提出人：用户（健壮性 / 性能增强建议，批次 3 第 2 项）
- 日期：2026-12-06
- 关联 ADR：`docs/adr/0219-auto-index.md`（Proposed，待评审）

## 需求原句（逐字）

> 批次 3：**动态表自动索引**。写放大 vs 读性能的产品取舍。

（上文为提案原文，逐字保留；本轮实现目标由下方 C1..Cn 收敛。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「动态表自动索引」 | **不新增"自动推断哪列该建索引"**：项目已有两套按需索引（视图排序 / 数据源 match_keys），缺的是统一上限与可观测。本轮只补这两件事 | `tables/services/core/ddl.py`、`datasource/services/write.py` | 单测：未超限时索引行为与现在完全一致 |
| C2 | 「写放大」 | 每张物理表的二级索引总数与 match_keys 索引数都必须有**显式上限**且可配置；超限按「最近未使用」淘汰，不是「最早创建」 | 新增 `index_policy.py` | 单测：超限时淘汰 LRU 项；受保护索引不被淘汰 |
| C3 | 「阈值需界定」 | 三类索引阈值写进决策表：视图排序 3（沿用）、match_keys 6（新增）、lookup 恒建；单表二级索引总数 12（新增） | `core/config.py`、`index_policy.py` | 单测：默认值可读；配置覆盖生效 |
| C4 | 「可观测」 | 新增运维任务 `cndb ops repair --task tables.indexes`：列出每张表的索引（名称 / 列 / 来源 / 体量 / 是否孤儿）；`--write` 时清理孤儿索引 | `cli/ops/tasks/repair.py` | 接口测试：dry-run 只读、write 清理孤儿、非 SQLite 降级 |
| C5 | 边界 | 不做：自动推断索引、周期重建、索引推荐算法、PostgreSQL 体量统计、在线重建、管理台面板 | — | 需求方确认 |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 视图排序索引（有上限 3，按槽位淘汰） | `tables/services/core/ddl.py:619`、`:702` | 淘汰判据是「最早创建」而非「最久未用」 |
| 2 | 数据源 match_keys 复合索引 | `datasource/services/write.py:155` | 索引名固定 `ix_{table}_match` + `IF NOT EXISTS` → 同表**只有第一个 match_keys 生效**，其余静默失效 |
| 3 | lookup 冗余列索引（单列恒建） | `tables/services/core/ddl.py:262` | 读路径前提，保留但需在诊断里可见 |
| 4 | 进程内已建索引缓存 | `datasource/services/write.py:38`、`ddl.py:622` | 多 worker 各自首轮重建，`IF NOT EXISTS` 幂等 |
| 5 | 字段删除路径 | `ddl.py:346` `drop_column` | 只清 lookup 索引；match_keys / 排序索引未清 → 删被索引字段时 SQLite 直接报错，用户得到 500 |
| 6 | 运维修复任务框架 | `cli/ops/tasks/repair.py` | 已有 4 个 repair 任务，新增可复用 |
| 7 | 慢查询聚合 | `core/slow_query.py` | 读得出「哪条慢」，读不出「是否缺索引」 |

> 编号与 ADR「Context」表对齐；本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 是否做自动推断索引：**不做**。见 ADR D1。
- [x] 上限阈值：单表 12 / match_keys 6 / 排序 3 / lookup 恒建。见 ADR D3。
- [x] `last_used` 存哪：**进程内 Map + 慢查询聚合反推**，不落库。见 ADR D6。
- [x] 是否进管理台：**不进**，只做运维 CLI。见 ADR D7。
- [x] 字段删除后的孤儿索引：`drop_column` 显式清理 + 诊断任务兜底历史遗留。见 ADR D8。
- [ ] 需求方确认卡片与 ADR（S2：需求确认 + ADR 评审，H5）

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [ ] 未决问题全部有结论，需求方确认（等人工确认后进入实现，H5）
