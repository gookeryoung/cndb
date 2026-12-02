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
| 决策、不变量、落地状态、已知坑 | `make adr-find Q=<关键词>` 定位；速查表 [`docs/adr/INDEX.md`](../docs/adr/INDEX.md) |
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

## Pi 调优口径（`.pi/settings.json`）

只调「Pi 怎么用模型」，**不改模型元数据**（窗口 / 单价由 provider 提供，`modelOverrides` 只能改压缩参数）。

| 项 | 值 | 为什么 |
|---|---|---|
| `compaction.reserveTokens` | `120000` | 窗口是 1M，默认 16384 意味着到 ~984k 才压缩，长会话一次未命中前缀 prefill 极贵；提前到 ~880k 收口 |
| `compaction.keepRecentTokens` | `20000` | 压缩时保留最近 20k 不摘要（默认值，显式写下来避免以后误改） |
| `modelThinkingLevels` | `low` | `deepseek-flash` 的 `thinkingLevelMap` 是 `{low:"low", medium:null, high:"high", max:"max"}`——**`medium` 是 `null`（不可用）**，写 `medium` 会被静默钳制。跨文件推理时手工 `/thinking high` |

### 上下文成本：先查体积，再谈模型

每轮必读项的实际体积（2026-11-30）：

| 文件 | 体积 | 处理方式 |
|---|---|---|
| `CHANGELOG.md` | 450 KB（仅「未发布」；已发布在 `docs/releases/`） | **永不整读**：写入用 `make changelog-add`；发版用 `make changelog-archive` |
| `CONTEXT.md` | 76 KB | **读分片**：`docs/context/<domain>.md`（约 1–4 KB/域，由 `make context-split` 生成） |
| `docs/CONSTRAINTS.md` | 16 KB | **按编号检索**：`rg -n "H31" docs/CONSTRAINTS.md`（连带上下文读到下一条 H 编号） |
| `docs/adr/*.md` | 单份 59 KB / 全目录 2.6 MB | **只读需要的节**：「落地状态 / 交接」两节；先看 `INDEX.md` 定位 |
| `docs/adr/INDEX.md` | 26 KB | 一行一 ADR，可整读；找条目也可 `adr_index.py --grep` |
| `AGENTS.md` | 11 KB | 必读，合理 |
| `make test` 输出 | 约 10.9 KB / 137 行 | 无压缩：117 行是 xdist 进度点，真正的信息是最后一行汇总 |
| `make frontend-coverage` 输出 | 42950 B → **152 B** | 同上，前端版（`VITEST_VERBOSE=1` 看明细） |

真正拉高成本的是 **1.1 MB 的 CHANGELOG**，不是模型参数——先把它从读路径里拿掉，再谈 thinking 档位和窗口。
