---
description: 开工：恢复上下文 + 定级 + 基线检查（cndb）
argument-hint: "[关键词]"
---
按 cndb 的开工顺序恢复上下文，然后只做定级与方案，**不要动代码**。

1. 读 `AGENTS.md` §2（开工顺序）与 §3（S/L 分级）。
2. 术语只读本域分片 `docs/context/<domain>.md`；找 ADR 用 `docs/adr/INDEX.md`，或 `python scripts/adr_index.py --grep ${1:-关键词}`，**不要整目录遍历** `docs/adr/`。命中的 1–2 份读「落地状态 / 交接」。
3. 跑 `make preflight`（≤2s）。`PREFLIGHT FAIL` 就先报基线问题，不要把它带进新改动。
4. 给出：需求级 S0/S1/S2 + 门禁级 L0/L1/L2，各写一句理由；列出预计触碰的 H# 条目。
5. 若是 S1/S2：先出方案（S2 还要 ADR），等我确认后再实现（H5）。

输出控制在 15 行以内，重点是「定级 + 受影响文件 + 待确认问题」。
