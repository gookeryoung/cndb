# AI 规则入口（.agents）

> **本文件只是地图**：告诉你「想知道什么该读哪里」，不复制任何正文（AGENTS §1 单一来源）。
> 唯一契约是 [`AGENTS.md`](../AGENTS.md)，各工具（Pi / Trae / WorkBuddy）均原生读取，无第二份执行卡。

## 读什么

| 你想知道 | 读哪里 |
|---|---|
| 开工顺序 / S-L 分级 / 实施循环 / 收工提交 / 红线 | [`AGENTS.md`](../AGENTS.md) —— **唯一契约，先读这个** |
| A–G 阶段细则（需求→方案→代码→测试→门禁→发布） | [`docs/AI_DRIVEN_DEV_FLOW.md`](../docs/AI_DRIVEN_DEV_FLOW.md) |
| 硬约束 H1..Hn（违反即打回） | [`docs/CONSTRAINTS.md`](../docs/CONSTRAINTS.md) |
| 需求卡片模板 | [`templates/requirement-card.md`](templates/requirement-card.md) |
| 4 个角色操作卡 | [`skills/*/SKILL.md`](skills/) |
| 业务 / 架构术语 | [`CONTEXT.md`](../CONTEXT.md)；按域分片 `docs/context/<domain>.md`（生成物） |
| 决策、不变量、落地状态、已知坑 | `docs/adr/NNNN-*.md`；速查表 [`docs/adr/INDEX.md`](../docs/adr/INDEX.md) |
| 前端样式规范（标尺 / 颜色 / 组件） | [`docs/DESIGN_SYSTEM.md`](../docs/DESIGN_SYSTEM.md) |
| 体积预算超限怎么处置 | [`docs/BUNDLE_BUDGET.md`](../docs/BUNDLE_BUDGET.md) |
| 冗余梳理待办 | [`backlog.md`](backlog.md) |

## 为什么这些文件不在 .agents 下

`.agents/` 只放**纯 AI 产物**（技能 / 模板 / 待办 / 本索引）。`DESIGN_SYSTEM`、`BUNDLE_BUDGET`、`USER_DOC_MAP`、`DEPLOY_TENCENT`、`PIPELINE_DSL` 等是**产品与运维文档**，人类读者多于 AI（实测产品侧引用分别是 AI 侧的 1.7× / 3.6×），留在 `docs/` 与 README 并列。`CONSTRAINTS` 与 ADR / 需求卡同层（ADR 的 `Related:` 指它），也不迁。

## 工具适配

| 工具 | 如何发现 | 需要额外配置吗 |
|---|---|---|
| Pi | 原生读 `AGENTS.md`；原生扫描 `.agents/skills/` | 否（`.pi/prompts/` 只有 3 个流程模板） |
| Trae | 原生读 `AGENTS.md`；`AI.skills.enableAgentsDir` 默认开启即加载 `.agents/skills/` | 否 |
| WorkBuddy | 原生读 `AGENTS.md`；CLI 扫描 `.agents/skills/` | 否 |

新增工具时优先找它支持的**原生约定**，不要为此再存一份副本。
