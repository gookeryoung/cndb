# 抖动测试登记（Flaky Tests）

> 目的：把「偶发失败」从口头现象变成可追踪、可关闭的工程项。
> 本文件只登记**非代码回归**导致的偶发失败；真实 bug 走正常修复，不进此表。

## 规则

1. **禁止用 CI 自动重跑作为通过条件**。重跑只用于判断是否偶发，不能把红变绿后关闭。
2. 同一测试累计 **2 次**偶发失败，必须二选一：
   - 修根因（优先）；
   - 临时 quarantine（`skip` / 条件跳过）并写下**到期日**，到期必须修或删除 quarantine。
3. 每次登记必须写清：测试文件 / 用例名、首次出现、根因或当前假设、负责人、状态、截止日。
4. 禁止通过以下方式“修复”抖动：
   - 全局 `retry` / `--retry`；
   - 单纯放大 `testTimeout` / `asyncUtilTimeout`；
   - 降低 CI 并发或减少分片；
   - 永久跳过测试。
5. 目标：frontend 分片 flaky rate **< 0.5%**（按周统计失败分片 / 总运行分片）。

## 定位流程

1. 先看 CI 日志里的 `FAIL` / 断言（`default` reporter 已开启）；合流覆盖率看 `vitest-junit-*` artifact。
2. 本地复现：

   ```bash
   make test-flake FILE=src/pages/documents/ContentTemplatePanel.test.tsx N=20
   ```

   首轮失败即停止，不要用后续绿跑覆盖。
3. 判断类型：
   - 异步就绪竞态：`Unable to find ...` / `act(...)` / 只在分片 + 覆盖率下红；
   - 共享状态：同文件不同顺序结果不同（MSW handler、模块级变量、mock 未恢复）；
   - 时间 / 随机：跨秒、跨时区、随机 id；
   - 资源争抢：接近 `testTimeout`，单独跑明显更快。
4. 修复后连续跑 `N=20` 全绿，且 CI 一次通过，才可从登记表移除。

## 当前登记

| 测试 / 范围 | 首次出现 | 现象 | 当前假设 / 根因 | 状态 | 截止 |
|---|---|---|---|---|---|
| `Frontend Test shard 2/4`（原 2/3；用例名待 default reporter 捕获） | run 1113 / `1782c604` | 同分片 5 分钟后退出 1；同 commit 后续 run 1114 与本地 101 文件 / 1210 例全绿 | 尚未拿到用例名：旧 CI 仅 `blob` reporter，日志不含失败用例；下一次失败可直接看 JUnit / default 输出 | 观测中 | 2026-12-10 |
| 导入后台任务三例（`test_data_robustness.py::TestXlsxStructuralGuard::test_task_structural_bad_xlsx_fails_with_message`、`test_import_column_mapping.py::TestColumnMappingImport::test_confirm_with_mapping_writes_target_fields`、`test_import_cleaning_chain.py::TestExecuteImportTaskPassesCleaningActions::test_passes_none_when_empty`） | 2026-12-07（ADR 0229 实施期，`make cov-changed` 两次连跑各红一条，用例不同） | `cov-changed` 的 8900 例全量跑里随机红其中一条；单独跑该文件 / 全量 `make test` 均全绿（exit 0，重跑 3 次一致） | 当前假设：三条都是 `execute_import_task` 的同步路径，`tests/conftest.py` 的 `_sync_import_tasks` 把后台线程改成同步以规避 StaticPool 单连接回滚，但覆盖率插桩 + `-n 32` 下仍偶发（撞到时 `error_message` 为空 / 目标字段未写入）。与本次改动的模块无交集（改的是 workspaces/inbox + change_requests 分发），且全量 `make test` 连跑 3 次全绿（exit 0） | 观测中 | 2026-12-21 |
| `tests/test_link_sweep.py::TestSweep::test_sweep_respects_limit` | 2026-12-08（`make pre-push` 的 backend targeted，916 例并行跑） | 一条 `sqlalchemy` 异常导致该例红；单独跑该文件 6 例全绿 | 当前假设：`-n` 并行 + StaticPool 单连接下的连接复用争抢（与本次改动无交集：0250 只动前端文档新建弹窗与流程图词表，后端零 diff） | 观测中 | 2026-12-21 |
| `frontend/tests/e2e/critical/user-password.spec.ts`「自助改密 → 自动登录，下次展示一次且可登录」（`chromium-authed`） | 2026-12-07（PR #43 的 CI run 47870933063，E2E shard 3） | `--fail-on-flaky-tests` 判红（`1 flaky`）；同 commit 重跑该 shard 即绿，本地连跑 3 次均 4 例全绿 | 假设：账号安全 tab 的弹窗懒加载挂载慢于断言，CI 容器冷启动时超时后由 retry 救回。**非本轮改动引入**——`a6f07c81` 已为该用例加过一次「等待懒加载弹窗挂载」，说明是同类问题的第二次出现（累计 2 次，按规则须处置） | 观测中 | 2026-12-21 |

> 历史已修项不必长期保留；关闭时在 CHANGELOG 或对应 ADR 交接里留一句即可。

## 已关闭

| 测试 | 关闭日期 | 修法 |
|---|---|---|
| `ContentTemplatePanel.test.tsx` 自动选中竞态 | 2026-12-07 | 加 `data-ready` 与统一等待（两个查询就绪前不操作右栏）；`make test-flake FILE=src/pages/documents/ContentTemplatePanel.test.tsx N=20` 连跑 **20 次全绿**（520 例次），按规则 4 关闭。顺带修了 `make test-flake` 在 Windows 上直接 `WinError 2` 的工具缺陷（`pnpm` 实为 `.cmd` 垫片，需 `cmd /c`；与 `verify_changed.py` 同一规则，补 `tests/test_flake_check.py` 6 例） |
