---
description: 门禁自愈：只修根因，不绕过
---
门禁失败了。按 `.trae/skills/gate-runner/SKILL.md` 的口径处理：

1. 先 `make env-guard` 排除环境问题（H23：LD_LIBRARY_PATH 注入的旧 libsqlite3 会让测试挂住），再定位根因。
2. 只改代码 / 测试 / 文档修根因。**禁止**：`--no-verify`、跳过 prek、`-k` / `--ignore` 排除用例、注释断言、放宽覆盖率阈值、手改 `bundle-budget.json`（H32 只能经脚本 + `--reason`）。
3. 修完先重跑失败项（`make retest`），再跑一次**完整**对应级别门禁。
4. 分类判断：是「本机绿 / CI 红」吗？若是，优先查 CI 独有的环境差异（不构建前端、缺 CJK 字体、4 vCPU、真 runner 性能读数），而不是先改断言。
5. 报告：根因一句话 + 修法 + 验证命令与结论。**不要隐瞒未解决项**；确实修不了就说清卡在哪、需要什么。

不通过「删落地表 / 把 ADR 改回未开始」让 `adr-check` 变绿（H7 / H8）。
