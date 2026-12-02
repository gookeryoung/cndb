---
description: 门禁自愈：只修根因，不绕过
---
按 `.agents/skills/gate-runner/SKILL.md` 执行，只报告：根因一句话 + 修法 + 验证命令与结论。

- 先 `make env-guard` 排除环境问题（H23）。
- 不跳过 / 排除用例、不注释断言、不放宽覆盖率、不手改 `bundle-budget.json`（H9–H12、H32）。
- 先重跑失败项（`make retest`），再跑完整对应级别门禁（AGENTS §3.2）。
- 本机绿 / CI 红时先查环境差异（缺 CJK 字体、4 vCPU、真 runner 性能读数），不要先改断言。
- 不通过删落地表 / 改回未开始让 `adr-check` 变绿（H7 / H8）。
