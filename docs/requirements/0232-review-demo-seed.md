# 需求卡片：分发与审查的典型演示数据（seed）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0232
- 来源 / 提出人：实施 ADR 0229 时的自检发现（演示环境五类待办全空，收件箱只能看到空态）
- 日期：2026-12-07
- 关联 ADR：ADR 0229（本卡是其演示数据补齐，不新增设计决策）

## 需求原句（逐字）

> （无独立用户原句；由 ADR 0229 的落地验收倒推）收件箱在演示环境必须有可看的真实数据，
> 且每条数据都必须体现 ADR 0229 的不变量，不能是「看起来像」的假数据。

## 可实施约束（C1..Cn）

| # | 约束 | 涉及模块 | 验收方式 |
|---|---|---|---|
| C1 | 新增「协作演练」演示工作区：3 张业务表 + 5 篇文档 + 视图 / 字段配置 + `review-seeds.json` | `examples/datasets/工作区-协作演练/` | `cndb seed` 后工作区存在且表 / 文档齐全 |
| C2 | 五类待办齐全：表修改申请 4 / 文档修改申请 1 / 问题 5 / 链接审批 1 / 待复审 1（共 12 条进 admin 收件箱） | `src/cndb/cli/seed/reviews.py` | `tests/test_seed_reviews.py` 断言各类计数 |
| C3 | **不可自审（ADR 0229 I1 / H87）**：admin 自提交并指派给自己 → 不进自己收件箱、进 `sec_admin`（5 vs 4 条表申请） | 同上 | 单测断言两边计数差异 |
| C4 | 归属理由三档各一条：表 owner / 字段 owner / 工作区 owner | 同上 | 单测断言 `assignable_reasons` 三类均出现 |
| C5 | 超期用**相对时间**（`due_in_days: -2`），任何一天 seed 都成立；复审用 `review_cycle_days` + `last_reviewed_days_ago` | 同上 | 单测断言 `due_at < now` |
| C6 | 冲突场景：同表同行同字段两条申请写不同值 | 同上 | 单测断言两条申请命中同一 `(table, row, field)` |
| C7 | 终态留痕：merged / closed 真的落库且 `core_event` 有 merge 记录；merged 要求 `reviewed_by ≠ submitted_by`（I1），closed 允许提交人自撤 | 同上 | 单测断言终态与事件 |
| C8 | **全部经服务层注入**（`create_request` / `assign_request` / `merge_request` / `close_request` / `create_issue` / `create_link_request`），不直插 ORM —— 直插会绕过 I1/I2/I3，种出来就是违规状态 | 同上 | 代码走查：seed 内无直接 `db.add(ChangeRequest(...))` |
| C9 | `scripts/build_demo_packs.py` 的 `SCENARIOS` 同步加 `collab`，帮助页导出的演示包带分发数据 | `scripts/build_demo_packs.py` | `tests/test_seed_reviews.py` 断言场景存在 |
| C10 | 不造 105 条假数据凑分页（超 20 条即噪音），分页截断交 e2e 现造 | — | 需求方确认 |

## 落地状态

已落地 `eef2945a`。实现中撞出并修根因的两个真实缺陷：

1. **含日期字段的表上任何用户提交修改申请都会 500** —— `base_values` 里的 `datetime.date`
   不能进 JSON 列；已在 `_snapshot_row_fields` 统一做 JSON 归一（date / datetime / Decimal）。
2. **链接申请此前只在 router 内联构造** —— 任何「造一条 pending 链接」的路径只能复制校验或绕过它；
   已下沉为服务层 `create_link_request`，路由与 seed 共用同一实现。

## 卡点

- [x] 每条约束可验收（C1..C10）
- [x] 无未决问题
- [x] 需求方确认（随 ADR 0229 一并确认）
