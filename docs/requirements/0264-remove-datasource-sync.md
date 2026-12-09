# 需求卡片：移除数据同步功能

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0264
- 来源 / 提出人：用户（会话原句，见下）
- 日期：2026-12-10
- 关联 ADR：立项后回填（`docs/adr/0264-remove-datasource-sync.md`）

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 移除数据同步功能

2026-12-10 定级说明（S2）：改动跨 2+ 模块且触及数据（删 3 张表）、对外契约（`/api/v1/workspaces/{wid}/datasource/*` 14 个端点消失、工作区功能矩阵少一项、备份顶层少两个键）、安全口径（`core/crypto.py` 字段级加密只为凭证会话存在），按 AGENTS 3.1 定为 S2，须卡片 + ADR 评审后进入实现（H5）。

## 可实施约束（C1..C10）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 移除数据同步功能 | 物理删除后端插件 `src/cndb/plugins/datasource/`（44 文件 / 4 455 行：models / plugin / providers / routers / schemas / services），`/api/v1/workspaces/{wid}/datasource/*` 全部端点 404（无 410 / 无空壳转发）；插件按 `plugins/<name>/plugin.py` 自动发现，删目录即不再挂载，不改中央注册表 | `plugins/datasource/**`、`core/plugin_registry.py` | 14 个端点全 404；`/api/plugins` 不含 datasource |
| C2 | 移除数据同步功能 | 数据层按「单条迁移删表」收口：`drop datasource_sync_run` / `datasource_sync_job` / `datasource_session`（含显式索引，幂等）；`downgrade` 重建当前形态空表（数据不承诺恢复）；历史迁移文件（`0a1b2c3d4e5f` / `1b2c3d4e5f60` / `c4d5e6f7a8b9` / `a9d4e8f1c2b6` / `19d835337b45` / `2a4c6e8f0b1d`）保留不动（修订链不断） | `alembic/versions/*_remove_datasource*.py`、`plugins/datasource/models.py` | up / down 往返 + 重复执行幂等；`Base.metadata` 无三表 |
| C3 | 移除数据同步功能 | 工作区功能矩阵去 `datasource`：后端 `MODULE_FEATURES` / `_FEATURE_KEYS` 去掉该项，`resolve_features` 输出少一个键；前端 `WorkspaceFeatures` 去 `datasource` 字段与 `workspaceModulesFeatures` 赋值；备份读侧容缺（旧备份 `modules` 不含该值，无需清洗）；`workspace_type` 旧枚举映射不变 | `plugins/workspaces/modules.py`、`frontend/src/utils/workspaceModules.ts` | 后端 / 前端功能矩阵逐项一致（现有一致性测试覆盖）；旧备份导入不报错 |
| C4 | 移除数据同步功能 | 删除前端入口：路由 `/w/:wid/datasource`（`App.tsx`）、页面目录 `frontend/src/pages/datasource/`（3 130 行含测试）、`api/datasource.ts` + `api/index.ts` 导出、`main.tsx` 预热分支、`MainLayout.tsx` 二级页签与门控（`wsFeatures.datasource` / `inDatasource` 重定向）、`index.css` 的 `cn-datasource-*` 样式块（20 条）、`test/msw.ts` 的 `datasource-sync` 处理器、`test/pure-tests.json` 两条目 | `frontend/src/**` | 前端无 `/w/:wid/datasource` 路由；`make pre-push` 通过（含 bundle 预算不超） |
| C5 | 移除数据同步功能 | 删除后端周边接入面：`core/events.py` 的 `ACTION_DATASOURCE_SYNC` / `TARGET_DATASOURCE` 与三处 `action.startswith(...)` 白名单项、`core/config.py` 的 `DATASOURCE_SECRET_KEY`、`cli/ops/tasks/datasource.py`（`datasource.jobs` / `datasource.run`）、`cli/ops/tasks/tick.py` 的 `tick_datasource_sync`、`cli/ops/__init__.py` 导入、`cli/seed/datasource.py` + `paths.py` 的 `_get_workspace_datasource_configs` + `seed/{__init__,runner}.py` 调用与计数文案、`deploy/ops.sh` 的 `datasource.sync` 任务示例、`examples/datasource/` 示例 | `core/**`、`cli/**`、`deploy/ops.sh`、`examples/` | `grep -rn "datasource" src deploy examples` 仅剩历史迁移与排除项；`ops list` 无 datasource 任务；`cndb seed` 正常 |
| C6 | 移除数据同步功能 | `core/crypto.py` 随功能删除：其唯一消费者是凭证会话密钥列（`core/crypto.py` 的 salt `cndb.datasource.secrets`、`DATASOURCE_SECRET_KEY` 配置、错误文案指向「数据同步 → 凭证会话」）；`core/security.py` 的 `cryptography` 依赖判定保留（`tests/test_check_deps_policy.py` 引用）；`pyproject.toml` 的 `cryptography` 依赖保留不动（`core/security.py` 仍用它） | `core/crypto.py`、`core/config.py`、`tests/test_core_crypto.py` | `tests/test_core_crypto.py` 删除；`grep -rn "core.crypto" src tests` 零命中；`make go` 绿 |
| C7 | 移除数据同步功能 | 备份 / 恢复收口：`workspace_backup.py` 不再写 `sync_jobs` / `datasource_sessions` 两键、不 import datasource 模型；`backup_io.py` 删 `_import_sync_jobs` 与 v9 extras 的会话 / 游标还原；`schemas/models.py` 两个响应模型的 `imported_sync_jobs` 字段与 `workspace_import.py` / `routers/workspaces.py` 的传值同步删除；**备份版本号不升**（旧包多出的两键按未知键忽略，向前兼容口径沿用 ADR 0211 D5 / 0261 D2） | `plugins/workspaces/**` | 导出包无两键；旧包（含两键）导入不报错、按跳过处理；往返一致测试回归 |
| C8 | 移除数据同步功能 | 流水线事件去 `sync.finished`：`pipeline/services/triggers.py` 删 `EVENT_SYNC_FINISHED` 与 `SUPPORTED_EVENTS` 项（`__all__` 同步）；`pipeline/services/scheduler.py` 不再从 datasource 借 `cron_matches` / `ProviderError`（改为 pipeline 自带或内联，口径见 ADR D5）；`docs/PIPELINE_DSL.md` 删 `sync.finished` 相关示例与表行；存量 workflow 定义里残留 `sync.finished` 在编译期按「未知事件」处理（不 500），行为对齐 ADR 0211 的已移除模块口径 | `plugins/pipeline/**`、`docs/PIPELINE_DSL.md` | 含 `sync.finished` 的旧定义可加载 / 不崩；`make go` 绿 |
| C9 | 移除数据同步功能 | 帮助与文档按 H8 清理：`help/services/figures/{registry,builders}.py` 删 `datasource-sync` 图（`ScheduleMode` 数据摘要一并无源）；前端帮助删 `configuration.tsx` 的 `datasource` 主题 + `helpNav.tsx` 条目 + `quickStart.tsx` / `troubleshooting.tsx` / `quality-checks.tsx` 的链接与正文段；`docs/USER_DOC_MAP.md` 行、`docs/context/analytics.md` 与 `CONTEXT.md` 的数据同步相关术语行、`scripts/context_split.py` 的 `datasource` 域关键词；10 份专属 ADR（0006 / 0034 / 0035 / 0037 / 0039 / 0041 / 0043 / 0099 / 0104）与 10 份专属需求卡片、`docs/adr/{README,INDEX}.md` 索引行、以及其它 ADR（0023 / 0046 / 0075 / 0076 / 0100 / 0219 / 0261）里指向已删文件的 `Related` / 落点引用一并删除；`docs/releases/**` 只读不动（H99）；CHANGELOG 只加一条 | `docs/**`、`frontend/src/pages/help/**`、`scripts/context_split.py` | `grep -rin "数据同步\|datasource"` 仅剩历史迁移 / `docs/releases/**`；`make check-docs` / `make adr-check` 全绿 |
| C10 | 移除数据同步功能 | 不回归：人工导入（`Importer` 的 `light` / `preview` / `sync_options` 参数**保留**，只是 datasource 不再是其调用方——见 ADR D6）、数据表 CRUD / 视图 / 分析、工作区创建与模块选择、备份导入导出（除两键）、流水线（record/document 两类事件）、help 其它图、`cndb seed` 其它种子逐条不变；覆盖率仍 ≥95%，不得靠白名单 / 注水 / 跳过用例达标 | 全仓 | `make go`；动前端后 `make pre-push`；CI 全量裁定 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 插件主体 | `src/cndb/plugins/datasource/`（44 文件 / 4 455 行） | `plugin.py` 由注册表自动发现 |
| 2 | 端点 14 个 | `plugins/datasource/routers/{sync_jobs,sessions,providers}.py`（`prefix="/{workspace_id}/datasource"`） | jobs CRUD 6 + run/preview/runs 3 + sessions 4 + providers 1 |
| 3 | 三张表 | `models.py:59/80/142`（`datasource_session` / `datasource_sync_job` / `datasource_sync_run`） | 六条历史迁移建表加列，须一条反向迁移 |
| 4 | 工作区功能矩阵 | `plugins/workspaces/modules.py:23/32`、`frontend/src/utils/workspaceModules.ts:70/92` | `MODULE_FEATURES` 的 `{"tables","analytics","datasource"}` |
| 5 | 备份 / 恢复 | `workspace_backup.py:183/660-710/837-838/864`、`backup_io.py:604/876-940/1220`、`schemas/models.py:481/541` | 两键 + `imported_sync_jobs` |
| 6 | 审计事件 | `core/events.py:48-49/70/230/234/243` | 三条 `startswith` 白名单含 `datasource.` |
| 7 | 字段级加密 | `core/crypto.py`（整份）、`core/config.py:271` | 唯一消费者是 datasource 会话密钥 |
| 8 | CLI | `cli/ops/tasks/{datasource,tick}.py`、`cli/seed/datasource.py`、`seed/{paths,runner,__init__}.py` | 两个 ops 任务 + 一个种子 + tick 子命令 |
| 9 | 流水线 | `pipeline/services/triggers.py:39-43`、`pipeline/services/scheduler.py:22-23` | `sync.finished` 事件 + 借用 `cron_matches` / `ProviderError` |
| 10 | 帮助图 | `help/services/figures/{registry,builders}.py` | `datasource-sync` 图 + `build_datasource_sync` |
| 11 | 前端入口 | `App.tsx:48/128`、`layout/MainLayout.tsx:441/456/537/669`、`main.tsx:54`、`pages/datasource/**`、`api/datasource.ts`、`index.css:8956-9110` | 路由 + 页签 + 预热 + 样式 |
| 12 | 测试 | 后端 20 文件（`tests/test_datasource_*.py`、`test_seed_datasource.py`）+ `tests/test_core_crypto.py` + 6 个混合用例；前端 3 个专属测试 + 4 个混合测试 + e2e `critical/datasource.spec.ts` | 混合用例须同轮改写 |
| 13 | 文档 | 10 份 ADR + 10 份需求卡片 + `docs/adr/{README,INDEX}.md` + `docs/PIPELINE_DSL.md` + `docs/USER_DOC_MAP.md` + `CONTEXT.md` / `docs/context/*.md` + `scripts/context_split.py` | 按 H8 删除 |
| 14 | 其它 ADR 的已删引用 | 0023 / 0046 / 0075 / 0076 / 0100 / 0219 / 0261 | 只删指向已删文件的字句，不重写结论 |
| 15 | 示例 / 部署 | `examples/datasource/weather-open-meteo.json`、`deploy/ops.sh:9/15` | 示例与 cron 示例行 |
| 16 | `Importer` 的同步专用参数 | `tables/services/importing/importer.py:181/233/304/319/332`（`light` / `preview` / `sync_options`）、`index_policy.py` 的 `SOURCE_MATCH_KEYS`、`core/database.py::checkpoint_wal` | **排除**（见 ADR D6）：参数保留，人工导入默认行为不变 |

> 编号与 ADR「Context」表对齐：ADR 逐条用「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 移除层级：**整块移除**（插件 / 端点 / 三表 / 前端页面与页签 / CLI / 种子 / 帮助图 / 备份两键），不做「保留只读」「保留历史数据查询」的中间态——用户原句为「移除功能」，且该功能的所有下游（会话密钥、审计动作、事件、备份键）都只服务于它。
- [x] 存量数据：迁移删表，不做数据导出 / 不迁移到其它表；历史运行留痕随表消失（追溯走 `git log -- docs/adr/0006-*`）。
- [x] 兼容端点：不保留，直接 404（与 ADR 0261 D2 / 0262 同口径）。
- [x] `core/crypto.py`：随功能删除（唯一消费者是 datasource 会话密钥）；`cryptography` 依赖保留（`core/security.py` 仍用）。
- [x] `Importer` 的 `light` / `preview` / `sync_options` 参数、`index_policy` 的 `SOURCE_MATCH_KEYS` 配额、`core/database.py::checkpoint_wal`：**保留**（ADR D6）——它们是数据表写路径的通用能力，删掉会伤及人工导入的既有契约与质量检查口径。
- [x] 流水线的定时调度：`cron_matches` 现借自 datasource，删除后 pipeline 需自带实现（ADR D5 决定内联到 pipeline 模块，口径不变）。
- [x] 备份版本号：不升（旧包多出的 `sync_jobs` / `datasource_sessions` 按未知键跳过）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）。
- [x] 需求方确认本卡片（2026-12-10 确认，ADR Accepted，进入实现，H5）。

> 「决策记录表无待定」是 ADR 的卡点，不在本卡片判定。
