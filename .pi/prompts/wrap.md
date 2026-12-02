---
description: 收工：门禁 + 生成物重生 + 文档回填（不提交）
---
按 AGENTS §3.2 / §3.3 与 `.agents/skills/gate-runner/SKILL.md` 收尾，**不 commit / push**（H6）。

1. L0 `make check-docs`；L1 `make check-fast`；L2 `make go`，动前端再加 `make pre-push`。全量 pytest / 覆盖率 / e2e 归 CI，阶段收尾才跑 `make flow` / `make check`。
2. 改过 `CONTEXT.md` 或增删 ADR → `make context-split` / `make adr-index`，再跑 `make check-docs`。
3. `CHANGELOG.md` 用 `make changelog-add` 写（不整读，一条 ≤1 KB）；已发布历史在 `docs/releases/`。
4. 回填相关 ADR 的「落地状态 / 交接」。
5. 报告：改动文件、门禁逐条结论、未做 / 已知风险。红了只修根因（禁 `-k` / `--ignore` / `--no-verify` / 注释断言 / 放宽覆盖率）。
