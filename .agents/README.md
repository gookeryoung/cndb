# AI 规则入口（.agents）

> **本文件只是地图**：告诉你「想知道什么该读哪里」，不复制正文。
> 唯一契约是 [`AGENTS.md`](../AGENTS.md)，各工具（Pi / Trae / WorkBuddy）均原生读取，无第二份执行卡。

## 读什么

| 你想知道 | 读哪里 |
|---|---|
| 开工顺序 / S-L 分级 / 实施循环 / 收工 / 红线 | [`AGENTS.md`](../AGENTS.md) —— **唯一契约，先读这个** |
| A–G 阶段细则 | [`docs/AI_DRIVEN_DEV_FLOW.md`](../docs/AI_DRIVEN_DEV_FLOW.md) |
| 硬约束 H1..Hn | [`docs/CONSTRAINTS.md`](../docs/CONSTRAINTS.md)，按编号检索 |
| 需求卡片模板 | [`templates/requirement-card.md`](templates/requirement-card.md) |
| 4 个角色操作卡 | [`skills/*/SKILL.md`](skills/) |
| 术语 | `CONTEXT.md`；只读本域分片 `docs/context/<domain>.md` |
| 决策 / 不变量 / 交接 | `make adr-find Q=<关键词>`；速查 [`docs/adr/INDEX.md`](../docs/adr/INDEX.md) |
| 前端样式 / 体积预算 | [`DESIGN_SYSTEM.md`](../docs/DESIGN_SYSTEM.md)、[`BUNDLE_BUDGET.md`](../docs/BUNDLE_BUDGET.md) |
| 冗余梳理待办 | [`backlog.md`](backlog.md) |

## 工具适配

| 工具 | 如何发现 | 额外配置 |
|---|---|---|
| Pi | 原生读 `AGENTS.md` + `.agents/skills/` | 否（`.pi/prompts/` 仅 3 个高频流程模板） |
| Trae | 原生读 `AGENTS.md`；`AI.skills.enableAgentsDir` 默认开启 | 否 |
| WorkBuddy | 原生读 `AGENTS.md`；CLI 扫描 `.agents/skills` | 否 |

新增工具优先用它的**原生约定**，不为此再存副本。

## 上下文成本：先查体积，再读

| 文件 | 体积（实测） | 预算上限（ADR 0231 D6） | 读法 |
|---|---|---|---|
| `AGENTS.md` | 8 KB | **8 KB** | 必读 |
| `CHANGELOG.md` | 6 KB（仅「未发布」；历史在 `docs/releases/`） | **512 KB** | **永不整读**：写用 `make changelog-add`，发版用 `make changelog-archive` |
| `CONTEXT.md` | 70 KB | —（改为只读分片） | 读分片 `docs/context/<domain>.md`（1–23 KB/域，生成物） |
| `docs/context/*.md` | 单分片 1.0–22.6 KB | **25 KB/分片** | 只读本域分片；超限必须先拆域再谈上限（H100） |
| `docs/CONSTRAINTS.md` | 24 KB | — | 按编号检索（`rg -n "H31" docs/CONSTRAINTS.md`） |
| `docs/adr/` | 2.4 MB，最大单份 77 KB | **单份 80 KB** | `make adr-find Q=...` 定位；只读命中 ADR 的「落地状态 / 交接」 |
| `docs/adr/INDEX.md` | 27 KB | — | 需要全貌才读；日常用 `adr-find` |
| `make test` 输出 | 约 11 KB | — | 只看最后汇总行；失败时看 `FAILED` 列表 |

上表的「预算上限」不是摆设：`make check-fast` 的 `docs` step（`scripts/check_docs_quality.py`，
ADR 0231）会逐条判定它，超限先拆文件（H100）。对文档本体的质量判定（断链 / 表格 / 空白 /
死引用 / H79 支持矩阵）也在同一处，用 `make doc-lint` 可单独跑。

先按上表把大文件从读路径里拿掉，再谈模型档位 / 窗口。

## Pi 调优（`.pi/settings.json`）

只调「Pi 怎么用模型」，不改 provider 的窗口 / 单价。

| 项 | 值 | 为什么 |
|---|---|---|
| `compaction.reserveTokens` | `120000` | 1M 窗口默认到 ~984k 才压缩；提前到 ~880k 收口，避免一次未命中前缀 prefill |
| `compaction.keepRecentTokens` | `20000` | 压缩时保留最近 20k 不摘要 |
| `modelThinkingLevels` | `low` | `deepseek-flash` 的 `medium` 是 `null`（不可用）；跨文件推理时手工 `/thinking high` |

## 为什么这些文件不在 .agents 下

`.agents/` 只放纯 AI 产物（技能 / 模板 / 待办 / 本索引）。`DESIGN_SYSTEM`、`BUNDLE_BUDGET`、`DEPLOY_TENCENT` 等是人类读者更多的产品 / 运维文档，留在 `docs/`；`CONSTRAINTS` 与 ADR / 需求卡同层，也不迁。
