---
description: 开工：恢复上下文 + 定级 + 基线检查（cndb）
argument-hint: "[关键词]"
---
按 AGENTS §2 / §3 恢复上下文，只做定级与方案，**不要动代码**。

1. 术语只读本域分片 `docs/context/<domain>.md`；找 ADR 用 `make adr-find Q=${1:-关键词}`，命中后只读「落地状态 / 交接」。
2. 跑 `make preflight`（≤2s）；`PREFLIGHT FAIL` 先报基线问题。
3. 给出 S0/S1/S2 + L0/L1/L2 各一句理由，列出预计触碰的 H#。
4. S1 / S2 先出卡片 / ADR，等确认后再实现（H5）。

输出 ≤15 行：定级 + 受影响文件 + 待确认问题。
