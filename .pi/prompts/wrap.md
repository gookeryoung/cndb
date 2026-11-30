---
description: 收工：门禁 + 生成物重生 + 文档回填（不提交）
---
按 cndb 的收工流程收尾，**不要 commit / push**（H6），只报告结果。

1. 按 `AGENTS.md` §3.2 跑到对应级别全绿：
   - L0 → `make check-docs`
   - L1 → `make check-fast`
   - L2 → `make flow`；**`frontend/` 有改动时再加 `make check-build`**
2. 为什么第 1 步要有 `check-build`：CI 的 `frontend-build` job 跑 `pnpm build`（尾部含 `check-browser-compat --strict` + `scene-gate`）与 `pnpm bundle:budget`，这两项没有其它 make 目标覆盖。「`make check` 全绿、CI 红」基本都出在这里（如 2026-11-29 教程 chunk 33.70 > 33.69 KiB）。
3. 改过 `CONTEXT.md` 或新增/删除 ADR → `make context-split` / `make adr-index` 重生生成物，再跑 `make check-docs`（生成物新鲜度是门禁项）。
4. 回填 `CHANGELOG.md`（条目带 `(ADR NNNN Pn)`）。**不要读整个文件**——它约 1.1 MB，单条条目 2–7 KB，头部 20 行就 44 KB，整读等于每轮白烧一份上下文。用命令写：
   ```bash
   printf '%s\n' '- **【域】标题（S0）**：说明。' | make changelog-add
   make changelog-add FILE=/tmp/entry.md SECTION=新功能   # 长条目走文件
   ```
   脚本只回报「插在第几行 / 增了多少字节」，不回显正文；默认插在 `### 修复` 段首，`SECTION=` 可换。同时回填相关 ADR 的「落地状态 / 交接」。
5. 汇总：改了哪些文件、跑了哪些门禁（逐条贴结论）、还有什么没做或已知风险。

若任一门禁红，先只修根因再重跑；不要用 `-k` / `--ignore` / `--no-verify` / 注释断言 / 放宽覆盖率绕过（H9–H12、H23）。
