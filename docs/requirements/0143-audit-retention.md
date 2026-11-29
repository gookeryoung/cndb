# 需求卡片：审计与事件流保留期清理

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0143（规划卡 `0141` 的 P0-2；S1，方案并入本卡片）
- 来源 / 提出人：用户（会话 2026-11-24，数据表健壮性专项 P0-2）
- 日期：2026-11-24
- 关联 ADR：无独立 ADR（S1；口径沿用 ADR 0075 备份不含流水、ADR 0119 台账）

## 需求原句（逐字）

> 请针对数据表功能的健壮性和功能性增强，结合最佳实践给出后续计划

`docs/requirements/0141-table-robustness-roadmap.md` C1 已把「审计与事件流保留期 + 查询端点」列为 P0 承诺项。

## 可实施约束（C1..C6）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「健壮性」 | **保留期可配**：`AUDIT_RETENTION_DAYS` 默认 180，`0` = 关闭（永不自动清理），负值同 0 | `core/config.py` | 单测：默认值 / 0 关闭 / 负数按 0 |
| C2 | 「审计」 | **按保留期清理** `tables_auditlog`：只删 `created_at < now - days` 的行，分批（默认 1000 行/批），返回逐表与总计数 | `services/core/audit_retention.py` | 单测：过期删 / 未过期留 / 分批 / 幂等 |
| C3 | 「事件流」 | 同一入口清理统一事件流 `core_event`（同阈值、同分批）；两张表任一为空也不报错 | 同上 | 单测：两表各自过期行被清理 |
| C4 | （可恢复性） | **`dry_run` 只报告不删除**（默认），`--apply` 才删；CLI 为 `cndb ops clean --task tables.audit [--days N] [--apply] [--json]` | `cli/ops/tasks/clean.py` | 单测：dry-run 不改库 / apply 真删 |
| C5 | （不做的影响） | 流水不参与工作区备份（既有 ADR 0075 口径），因此清理**不影响备份往返**；`tables_auditlog` 仍是行历史的唯一来源，清理后旧记录不可恢复——因此默认 180 天、只按时间不按条数 | 全仓 | 备份测试不受影响（既有用例全绿） |
| C6 | （可观测） | 返回报告含 `cutoff` / `days` / `audit_deleted` / `events_deleted` / `tables`，CLI 人读输出给出一眼可读摘要 | 同上 | 单测：报告字段 + 人读包含关键数字 |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 行审计写入 | `services/core/audit.py::log_action` | 每次行写都插一条，含 `detail` 行快照（大字段），长期无上限 |
| 2 | 统一事件流 | `core/events.py::record_event` | 各域都在写，同样无上限 |
| 3 | 审计读接口 | `routers/audit.py` | 已有按 action / row_id 过滤 + 行级过滤，本期不改 |
| 4 | 备份 | `workspaces/services/workspace_backup.py` | 流水不进备份（ADR 0075），清理与备份互不影响 |

## 未决问题

- [x] ① 默认保留期：**180 天**（2026-11-24 用户确认）。
- [x] ② 清理范围：`tables_auditlog` + `core_event` 两张表，同一阈值。
- [x] ③ 是否提供应用内定时器：不提供，走 CLI + cron（与 `purge-trash` / `sync tick` 同范式，多副本无租约问题）。

## 卡点

- [x] 每条需求句都有 C 编号约束
- [x] 未决问题全部有结论
