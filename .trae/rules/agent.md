# Trae 执行卡（cndb）

> **唯一契约在 [AGENTS.md](../../AGENTS.md)**：开工顺序 §2、S/L 分级 §3、实施循环 §4、收工与提交 §5、红线 §7。
> 本文件只是 Trae 侧的**路由提示**，不重复任何条目——内容一律以 AGENTS.md 为准（AGENTS §1 单一来源）。
> 阶段细则见 [AI_DRIVEN_DEV_FLOW.md](../../docs/AI_DRIVEN_DEV_FLOW.md)，硬约束编号见 [CONSTRAINTS.md](../../docs/CONSTRAINTS.md)。

1. **开工**：AGENTS.md §2 → 定 S0/S1/S2 与 L0/L1/L2 → `make preflight`（FAIL 先修基线）。S1/S2 先出方案等人工确认，未确认不动代码（H5）。
2. **改完**：`make check-fast`（F0，≤2s）。前端小改的下一跳是 `make test-frontend DIR=<改动目录>`（F1，几秒），**不要拿 `make check-frontend` 当反馈**（AGENTS §3.3 反例）。
3. **提交前**：按 §3.2 跑到对应级别全绿；**`frontend/` 有改动时额外跑 `make check-build`**——CI 的 `bundle-budget` / Chromium 81 兼容 / 白板体积只有它覆盖。
4. **只认门禁**：失败只修根因（H9–H12、H23）；禁 `-k` / `--ignore` / `--no-verify` / 注释断言 / 放宽覆盖率。
5. **回填**：ADR「落地状态 / 交接」+ CHANGELOG；改过 `CONTEXT.md` 或 ADR 先跑 `make context-split` / `make adr-index`。
6. **授权边界**：不改 git config；未授权不 force push、不直推 main/master、不打 tag（H6）。H 条目不得自行放宽。

角色操作卡见 `.trae/skills/*/SKILL.md`（4 个角色）；Pi 侧通过 `.pi/settings.json` 复用同一批文件，不另存副本。
