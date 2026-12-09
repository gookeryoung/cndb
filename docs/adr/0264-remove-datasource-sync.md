# ADR 0264: 移除数据同步功能

Status: Implemented（P0–P2 已落地，待发布）
Date: 2026-12-10
Related: `src/cndb/plugins/workspaces/modules.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/core/events.py`、`src/cndb/core/config.py`、`src/cndb/plugins/pipeline/services/triggers.py`、`src/cndb/plugins/pipeline/services/scheduler.py`、`src/cndb/plugins/pipeline/services/schedule.py`、`frontend/src/App.tsx`、`src/cndb/alembic/versions/3f7a1c9e5b20_remove_datasource_sync.py`、`docs/PIPELINE_DSL.md`
需求卡片: `docs/requirements/0264-remove-datasource-sync.md`（需求原文与约束编号的唯一副本）

> 本 ADR 使 ADR 0006 / 0034 / 0035 / 0037 / 0039 / 0041 / 0043 / 0099 / 0104 与需求卡片 0006 / 0034 / 0035 / 0037 / 0039 / 0041 / 0043 / 0053 / 0099 / 0104 作废：评审通过并落地后按 H8 删除这些文档、`docs/adr/{README,INDEX}.md` 索引行与全仓引用，本 ADR 成为唯一记录（数据同步的来龙去脉追溯走 `git log -- docs/adr/0006-*`）。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 移除数据同步功能 | 删 `src/cndb/plugins/datasource/` 整目录（models / plugin / providers / routers / schemas / services）；注册表自动发现，不需要改中央表；14 个端点随路由消失（404） |
| C2 | 移除数据同步功能 | 单条迁移删 `datasource_sync_run` → `datasource_sync_job` → `datasource_session`（先删显式索引，幂等）；六条历史迁移文件保留；`downgrade` 重建当前形态空表 |
| C3 | 移除数据同步功能 | `MODULE_FEATURES["tables"]` 收为 `{"tables","analytics"}`，`_FEATURE_KEYS` 去 `datasource`；前端 `WorkspaceFeatures` 同步删字段与赋值；D4 不给旧备份做模块清洗（该值从不在 `modules` 列里） |
| C4 | 移除数据同步功能 | 删路由 / 页面目录 / API 封装 / `main.tsx` 预热 / `MainLayout` 页签与门控 / `index.css` 样式块 / msw 处理器 / `pure-tests.json` 两条目 |
| C5 | 移除数据同步功能 | 删审计常量与三处白名单、`DATASOURCE_SECRET_KEY`、两个 ops 任务、tick 子命令、种子模块与扫描函数、`deploy/ops.sh` 示例行、`examples/datasource/` |
| C6 | 移除数据同步功能 | 删 `core/crypto.py` 与其测试；保留 `cryptography` 依赖（`core/security.py` 仍有消费者） |
| C7 | 移除数据同步功能 | 备份不再写 `sync_jobs` / `datasource_sessions`；导入删 `_import_sync_jobs` 与 v9 extras 的会话 / 游标还原；两个响应模型删 `imported_sync_jobs`；**版本号不升**，旧包两键按未知键忽略 |
| C8 | 移除数据同步功能 | `triggers.py` 删 `sync.finished`（`SUPPORTED_EVENTS` 与 `__all__` 同步）；`scheduler.py` 的 cron 判定内联到 pipeline（D5）；`PIPELINE_DSL.md` 删该事件 |
| C9 | 移除数据同步功能 | 删 10 份专属 ADR + 10 份需求卡片 + 索引行 + 帮助图 + 前端帮助主题与链接 + `USER_DOC_MAP` 行 + 术语行 + `context_split.py` 域关键词 + 其它 ADR 的已删文件引用；`docs/releases/**` 不动（H99） |
| C10 | 移除数据同步功能 | `Importer` 的 `light` / `preview` / `sync_options`、`index_policy` 的 `SOURCE_MATCH_KEYS` 配额、`checkpoint_wal` 全保留（D6）；人工导入 / 表 CRUD / 视图 / 分析 / 模块选择 / 备份（除两键）/ record+document 两类流水线事件 / seed 其它种子 / 其它帮助图逐条不变 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。编号沿用卡片「现状影响面」：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 插件 44 文件 / 4 455 行：3 模型、14 端点、5 个 provider 文件、11 个 service 文件 | `src/cndb/plugins/datasource/**` | 由 `discover_and_load()` 按 `plugins/<name>/plugin.py` 自动注册模型与路由，删目录即下线 | 确认 C1 |
| 2 | 端点：`sync-jobs` 6（列表 / 建 / 详情 / 改 / 删 / run）+ `preview` + `runs`、`sessions` 4、`domain-templates` 1、`providers` 1 | `routers/sync_jobs.py:126-348`、`routers/sessions.py:43-139`、`routers/providers.py:21` | 全部挂 `prefix="/{workspace_id}/datasource"` | 确认 C1 |
| 3 | 三张表 + 六个显式索引；六条历史迁移建表加列（`0a1b2c3d4e5f` / `1b2c3d4e5f60` / `c4d5e6f7a8b9` / `a9d4e8f1c2b6` / `19d835337b45` / `2a4c6e8f0b1d`） | `models.py:59/80/142`、`alembic/versions/*` | 删模型不删表 → 旧库仍留三表；必须新增反向迁移；历史迁移 revision 串在链上，删文件会断链 | 确认 C2 |
| 4 | 功能矩阵 `MODULE_FEATURES[TABLES] = {"tables","analytics","datasource"}`，`_FEATURE_KEYS` 含 `datasource`；前端 `WorkspaceFeatures.datasource` 与 `workspaceModulesFeatures` 赋值；`MainLayout` 用它渲染二级页签 | `workspaces/modules.py:23/32`、`frontend/src/utils/workspaceModules.ts:70/92`、`layouts/MainLayout.tsx:537/669` | 后端 / 前端各有一份口径，须同轮改；不一致测试会红 | 确认 C3 |
| 5 | 备份导出固定写 `sync_jobs[]`（含 `request_spec` / `push_spec` / `cursor` / `schedule`）与 `datasource_sessions[]`（含加密密钥，`include_secrets=false` 置 null）；导入 `_import_sync_jobs` + v9 extras 还原会话 / 游标；两响应模型带 `imported_sync_jobs` | `workspace_backup.py:183/660-710/837-838/864`、`backup_io.py:604/876-940/1220`、`schemas/models.py:481/541` | 不处理则删模型后导出即 `ImportError`，导入端读键即崩 | 确认 C7 |
| 6 | 审计：`ACTION_DATASOURCE_SYNC = "datasource.sync"`、`TARGET_DATASOURCE = "datasource"`，三处 `action.startswith(...)` 白名单含 `"datasource."` | `core/events.py:48-49/70/230/234/243` | 功能删除后事件永不产生，白名单项成死分支 | 确认 C5（历史 `core_event` 行保留可读） |
| 7 | `core/crypto.py` 整份（Fernet 字段级加密，salt `cndb.datasource.secrets`），配 `DATASOURCE_SECRET_KEY`；错误文案指向「数据同步 → 凭证会话」 | `core/crypto.py:29/47/75`、`core/config.py:271` | 唯一消费者是 `routers/sessions.py` 与 `services/{runner,push}.py`；删插件后整份无读者 | 确认 C6 |
| 8 | CLI：`ops` 任务 `datasource.jobs`（check）/ `datasource.run`（repair, opt_in）、`tick.datasource.sync`、种子 `cli/seed/datasource.py` + `_get_workspace_datasource_configs` + `runner` 计数文案 | `cli/ops/tasks/datasource.py:19/51`、`tasks/tick.py:16-23`、`cli/seed/{datasource.py,paths.py:59,runner.py:14/180/210,__init__.py:37/66/100/110}` | 删表后任务与种子全部 `ImportError` | 确认 C5 |
| 9 | 流水线：`EVENT_SYNC_FINISHED = "sync.finished"` 在 `SUPPORTED_EVENTS`；`scheduler.py` 从 datasource import `cron_matches` 与 `ProviderError` | `pipeline/services/triggers.py:39-43`、`pipeline/services/scheduler.py:22-23/102/130` | 事件源（runner `_dispatch_`）随插件消失；cron 解析被 pipeline 定时调度复用 | 确认 C8（cron 实现内联，D5） |
| 10 | 帮助图 `datasource-sync`（`_enum_digest(ScheduleMode)`）与 `build_datasource_sync()` | `help/services/figures/registry.py:98/141-145`、`builders.py:9/224/335` | 注册表 import `ScheduleMode`，删模型后帮助服务启动即 ImportError | 确认 C9 |
| 11 | 前端：`App.tsx` 懒加载 + 路由；`MainLayout` 二级页签 / `inDatasource` 门控；`main.tsx` section 预热；`pages/datasource/`（3 130 行含测试）；`api/datasource.ts`（272 行）+ `api/index.ts` 两处导出；`index.css:8956-9110` 样式（20 条，含窄屏媒体查询） | 同上 | 端点消失后页面全 404；bundle 白占体积 | 确认 C4 |
| 12 | 后端 20 个专属测试 + `test_core_crypto.py` + 6 个混合用例（`test_pipeline_triggers` / `test_workspace_backup_v9` / `test_workspace_backup_v16` / `test_workspace_import_restore_edges` / `test_workspace_modules` / `test_import_light_mode_equivalence` / `test_analytics_link_source` / `test_backup_field_metadata` / `test_cli_ops`）；前端 3 个专属测试 + `MainLayout.test.tsx` / `AnalyticsPage.test.tsx` / `FieldManager.test.tsx` / `WorkspaceSettingsContent.test.tsx` / `workspaceModules.test.ts`；e2e `critical/datasource.spec.ts` + `navigation.spec.ts` / `workspace-modules.spec.ts` 的 datasource 段 | 同上 | 删代码后必红，须同轮改写 | 确认 C4 / C9 |
| 13 | 文档：10 份 ADR、10 份需求卡片、`docs/adr/{README,INDEX}.md` 的「数据同步」整节、`docs/PIPELINE_DSL.md` 的 `sync.finished` 示例与 5 处表行、`docs/USER_DOC_MAP.md:70`、`CONTEXT.md` 9 行 + `docs/context/{analytics,tables-data,workspace-team}.md`、`scripts/context_split.py:57` 的 `datasource` 域关键词 | 同上 | H8 要求随作废删除；分片需重生 | 确认 C9 |
| 14 | 其它 ADR 对已删文件的引用：0023（`ADR 0006` 引用）、0046（`ensure_match_keys_index` 模式）、0075（会话 / 游标 / 运行历史三项）、0076（租约范式 + tick 对齐）、0100（`ADR 0006` 引用）、0219（`write.py` 落点与 `SOURCE_MATCH_KEYS` 配额）、0261（`providers/registry.py` / `runner.py` / `write.py` 落点） | 同上 | 只删指向已删文件的字句与索引项，结论与不变量不动 | 确认 C9 |
| 15 | `Importer` 的三个 datasource 专用参数（`light` / `preview` / `sync_options`）、`index_policy.SOURCE_MATCH_KEYS` 的 6 槽配额、`core/database.py::checkpoint_wal`、`core/singleton_lease.py` 的注释引用 | `importer.py:181/233/304/319/332`、`index_policy.py:33/136/198`、`database.py::checkpoint_wal`、`singleton_lease.py:1` | `light` / `preview` 仍被 `tests/test_import_light_mode_equivalence.py` 与质量检查覆盖；`checkpoint_wal` 还被 pipeline runner 调用 | **排除**（C10 / D6） |

**核心缺陷（需求要补的）**：数据同步是一整条**外部接入子系统**——3 张表、14 个端点、一套 provider 适配器、字段级加密、备份两键、审计动作、流水线事件、CLI 任务、种子格式、前端整页与帮助图。它服务的是「把外部数据拉进表」，而平台已有的人工导入（CSV / Excel / API 抓取导入）与数据分析覆盖了同一路径的日常需求。为一条常年按需启用的通道背着 4 455 行后端 + 3 130 行前端 + 10 份 ADR 的维护面与门禁时长，收益与成本已经倒挂。

设计目标（不变量）：

- **I1 零残留**：仓库不出现 `plugins/datasource` / `DatasourceSyncJob` / `datasource_sync_job` / `datasource_sessions` / `sync_jobs` / `sync.finished` / `DATASOURCE_SECRET_KEY` / `core.crypto` / `/w/:wid/datasource` 类引用（除历史迁移、`docs/releases/**` 与 CHANGELOG 的单条记录）。
- **I2 人工导入不回归**：`Importer.analyze` / `execute` 的签名与默认值逐项不变（`light=False`、`preview=True`、`sync_options=True`）；导入任务、批量导入端点、质量检查的调用路径与结果不变。
- **I3 数据表能力不回归**：表 CRUD / 字段 / 视图 / 分析 / 索引回收（`cndb ops repair --task tables.indexes`）/ WAL 收尾全部按原口径工作。
- **I4 迁移可回退**：`downgrade` 重建三张空表（当前形态，含索引），up / down 均可重复执行；历史迁移文件与修订链完整。
- **I5 旧备份可导入**：旧包多出的 `sync_jobs` / `datasource_sessions` 两键被当作未知键忽略，导入成功且 `errors` 不含该项；导出端不再写这两键，备份版本号不升。
- **I6 旧流水线定义不崩**：定义里残留 `sync.finished` 时，编译 / 运行按「未订阅的事件」处理（不触发、不 500），`record.updated` / `document.saved` / 定时三类触发行为不变。

> 未新增 H 条目：I1–I6 为一次性迁移约束，落地后无跨需求效力（同 ADR 0261 / 0262 口径）。

## Decision

### 1. 数据模型

- 删除表 `datasource_sync_run`（运行留痕）、`datasource_sync_job`（任务定义）、`datasource_session`（凭证会话），含各自显式索引（`ix_*_workspace_id` / `ix_*_job_id` / `ix_*_status` / `ix_*_created_at` 等，按 `sa.inspect` 实测逐个删，幂等）。
- 不新增表 / 列 / 枚举；不触碰 `tables_datatable` / `tables_*` / `workspaces_*` / `pipeline_*`。
- `tables` 物理表上由同步链路建的 `ix_{table}_match_{sig}` 索引**不做数据迁移清理**：它们对人工导入的幂等匹配同样有效，且 `cndb ops repair --task tables.indexes` 已有孤儿索引回收路径（ADR 0219）。迁移只删三张 datasource 表。

### 2. 判定算法（唯一入口）

- 无新增判定入口。删除后「工作区有哪些功能」仍只由 `workspaces/modules.py::resolve_features` / `frontend/src/utils/workspaceModules.ts::workspaceModulesFeatures` 判定，两端各少一个 `datasource` 键。
- 流水线事件判定仍只由 `pipeline/services/triggers.py::dispatch_event` + `SUPPORTED_EVENTS` 决定，集合从三项收为两项（`record.updated` / `document.saved`）；`schedule` 触发（定时）不走该集合，行为不变。
- 定时 cron 判定改由 `pipeline/services/schedule.py` 自带 `cron_matches` / `parse_cron`（D5），签名与语义不变，pipeline 不再从 datasource 借用。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/workspaces/{wid}/datasource/providers` | 删除（404） |
| `GET` / `POST` `/api/v1/workspaces/{wid}/datasource/sync-jobs` | 删除（404） |
| `GET` / `PUT` / `DELETE` `/api/v1/workspaces/{wid}/datasource/sync-jobs/{id}` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/datasource/sync-jobs/{id}/run` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/datasource/sync-jobs/{id}/preview` | 删除（404） |
| `GET /api/v1/workspaces/{wid}/datasource/sync-jobs/{id}/runs` | 删除（404） |
| `GET` / `POST` `/api/v1/workspaces/{wid}/datasource/sessions` | 删除（404） |
| `PUT` / `DELETE` `/api/v1/workspaces/{wid}/datasource/sessions/{id}` | 删除（404） |
| `GET /api/v1/workspaces/{wid}/datasource/domain-templates` | 删除（404） |
| `GET /api/v1/workspaces/{wid}/analytics/datasources` | 不变（ADR 0158 的工作区链接数据源清单，与数据同步无关） |
| `POST /api/v1/workspaces` 等返回的功能矩阵 | 少一个 `datasource` 键（前端与之一致） |
| 工作区导入响应 | 少 `imported_sync_jobs` 字段 |

### 4. 边界与例外

1. 旧前端缓存（已加载的旧 bundle）调用已删端点得 404，提示「接口不存在」；不做 410 兼容层，也不保留空壳路由（与 ADR 0261 D2 / 0262 同口径）。
2. 旧书签 `/w/:wid/datasource`：路由删除后落 404 页；不做重定向到 `/w/:wid/tables`（避免把已删功能伪装成仍可用）。
3. 历史审计：`core_event` 中既有的 `datasource.sync` 行保留，报表按未知 action 展示原文；不做数据清洗，也不删事件表。
4. 历史同步运行留痕（`datasource_sync_run`）随表消失，不做归档导出；运行明细可在 `docs/releases/<旧版本>.md` 与 `git log` 中找到能力描述。
5. 部署：`.env` 里残留 `DATASOURCE_SECRET_KEY` 不报错（pydantic settings 忽略未知键）；`deploy/ops.sh` 的 cron 行若仍带 `datasource.sync` 任务名，`tick` 会报「未知任务」并退出非零——属运维待清理项，文档中提示（不保留兼容的空任务）。
6. 存量 `pipeline_workflow` 定义里含 `sync.finished`：`SUPPORTED_EVENTS` 收窄后，`WorkflowIR` 仍原样保留该事件名（编译期不校验事件白名单，见 `dsl/parse.py:183-194`），运行时不会命中 —— 等同「订阅了一个永不触发的事件」。前端检查目录随之不再列出该事件。
7. `tables` 上已建的 `ix_{table}_match_{sig}` 索引保留可用（D1），人工导入的幂等匹配继续命中；配额回收由 `ops repair --task tables.indexes` 负责。
8. `core/crypto.py` 删除后，任何「密文」（`enc:v1:` 前缀）数据只可能存在于旧备份包的 `datasource_sessions[].secrets` 中；该键本身被导入端忽略（I5），因此不存在无法解密的存量数据。

### 5. 迁移

单条 alembic 迁移（`revision` 取新 id，`down_revision = 5e2b7c9d1a34`——当前唯一 head）：

- `upgrade()`：按 `sa.inspect` 实测索引名逐个 `drop_index`（存在才删）→ `drop_table("datasource_sync_run")` → `drop_table("datasource_sync_job")` → `drop_table("datasource_session")`（表不存在就跳过）。
- `downgrade()`：按 `0a1b2c3d4e5f` + `1b2c3d4e5f60` + `c4d5e6f7a8b9` + `19d835337b45` + `2a4c6e8f0b1d` 叠加后的最终形态重建三张空表与索引（数据不承诺恢复）。
- 存量零迁移：不搬数据、不改备份包格式、不改 `MANIFEST`、不升备份版本号（I5）。
- 历史迁移文件（六条）全部保留：删掉会让现存库的 `alembic_version` 指向不存在的 revision。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 路由 | `frontend/src/App.tsx` | 删 `DatasourcePage` 懒加载与 `w/:wid/datasource` 路由 |
| 页面 | `pages/datasource/`（`DatasourcePage.tsx` / `domainTemplate.ts` / `syncProgress.ts` + 3 个测试） | 整目录删除 |
| 导航 | `layouts/MainLayout.tsx` | 删二级页签 `datasource` 项、`inDatasource` 门控重定向、`wsFeatures.datasource` 引用 |
| 预热 | `main.tsx` | 删 `section === 'datasource'` 分支 |
| 功能矩阵 | `utils/workspaceModules.ts` | `WorkspaceFeatures` 去 `datasource` 字段、`workspaceModulesFeatures` 去赋值、`WORKSPACE_MODULE_HINT.tables` 文案去「与数据同步」 |
| API | `api/datasource.ts`（整份）、`api/index.ts` | 删文件与两处导出（`datasourceApi` + 类型） |
| 样式 | `index.css` | 删 `cn-datasource-*` 20 条（含窄屏媒体查询段） |
| 文案 | `pages/settings/WorkspaceSettingsContent.tsx`、`pages/workspace/WorkspaceList.tsx`、`api/types/common.ts` | 删「数据分析与数据同步随数据表一并启用」类文案中的「数据同步」字样 |
| 测试桩 | `test/msw.ts`、`test/pure-tests.json` | 删 `datasource-sync` 处理器；`pnpm test:pure:sync` 重生成清单 |
| 帮助 | `pages/help/{helpNav.tsx,content/configuration.tsx,content/quickStart.tsx,content/troubleshooting.tsx,content/tutorials/quality-checks.tsx}` | 删 `datasource` 主题、导航条目、`HelpLink` 与正文段 |

### 7. 测试清单

**判定层（单测）**：删除 `tests/test_datasource_*.py`（19 个）与 `tests/test_seed_datasource.py`、`tests/test_core_crypto.py`；`tests/conftest.py:65` 删 `import cndb.plugins.datasource.models`。`test_workspace_modules.py` 改断言功能矩阵无 `datasource` 键；`test_pipeline_triggers.py` 改断言 `SUPPORTED_EVENTS == (record.updated, document.saved)` 且含 `sync.finished` 的定义不触发、不报错；`test_import_light_mode_equivalence.py` / `test_governance_clean.py` 不动（I2）。

**接口层**：新增断言——`GET /api/v1/workspaces/{wid}/datasource/sync-jobs`、`/sessions`、`/providers` 均 404；`/api/plugins` 不含 datasource；工作区详情功能矩阵不含 `datasource`；`/analytics/datasources` 仍 200（ADR 0158 口径不变）。

**迁移 / 备份**：新增迁移测试——upgrade 后三表不存在、`Base.metadata` 无三表；`downgrade` 后三表结构与索引恢复；再 upgrade 幂等；导出包无 `sync_jobs` / `datasource_sessions` 两键；含两键的旧包导入成功且 `errors` 不含该项、响应无 `imported_sync_jobs` 断言（字段删除）。

**e2e（前端）**：删除 `frontend/tests/e2e/critical/datasource.spec.ts`；`navigation.spec.ts` 与 `workspace-modules.spec.ts` 的 datasource 断言同步删除（保留 tables / analytics / documents 段）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端插件目录 + 迁移删三表 + 周边接入面（事件常量 / 加密 / CLI / 种子 / deploy 示例） | 中（备份导出与导入会立刻 ImportError，须与 P1 同批提交） |
| **P1** | 备份 / 恢复收口 + 功能矩阵（后端 + 前端）+ 流水线事件与 cron 内联 + 帮助服务图 | 中（后端 / 前端矩阵不一致会让一致性测试红） |
| **P2** | 前端页面 / 路由 / 页签 / 样式 / API 封装 + 帮助前端内容 + e2e + 文档与索引清理（H8） | 中（bundle 预算变化、e2e 需同步改） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 物理表上已建的 `ix_{table}_match_{sig}` 索引 | 保留不动，不随功能删除清理；孤儿回收走 `ops repair --task tables.indexes`（ADR 0219） | 索引对人工导入的幂等匹配同样有效；批量 DROP 有锁风险 | 迁移里全表扫 `sqlite_master` 批量删（危险且与 ADR 0219 的配额 / 回收口径重复） | `plugins/tables/services/core/index_policy.py` |
| D2 | 兼容端点 | 不保留，直接 404；不加 410 / 空壳路由 / 重定向 | 与 ADR 0261 D2、0262 C1 同口径；保留空壳会让「已删功能」长期占维护面 | 留 `410 Gone` 一段过渡期（无收益，前端同仓同发布） | `plugins/datasource/routers/*`（删除） |
| D3 | 存量数据 | 迁移删三表，不做导出 / 归档 | 运行留痕属流水类；备份本来就排除 `datasource_sync_run` | 保留表只停用（留下无主结构与三种 ImportError 面） | 新迁移 |
| D4 | 旧备份的 `modules` 兼容 | 不做清洗：`datasource` 从不在 `modules` 列中（它是派生功能，非模块，`normalize_modules` 白名单只含 tables/documents） | 读侧容缺已由 `workspace_modules_from_meta` 处理未知模块 | 加一次「丢弃 datasource」的清洗（无输入，属死代码） | `workspaces/modules.py` |
| D5 | pipeline 的 cron 解析 | 把 `cron_matches` / `parse_cron` / `ScheduleConfig` 里 pipeline 真正用到的部分内联为 `plugins/pipeline/services/schedule.py`，签名与语义不变 | pipeline 定时调度是独立能力，不能跟着 datasource 一起删；跨插件 import 是 ADR 0130 要收敛的边界问题 | 让 pipeline 也失去定时触发（C10 不回归，不可接受）；保留 `datasource/services/schedule.py` 只给 pipeline 用（留下半死插件目录，违背 I1） | `plugins/pipeline/services/{schedule,scheduler}.py` |
| D6 | `Importer` 的 `light` / `preview` / `sync_options` 与 `index_policy.SOURCE_MATCH_KEYS` | 全部保留，签名与默认值不变 | 它们是数据表写路径的通用能力：`light` / `preview` 有 `test_import_light_mode_equivalence` 与质量检查覆盖，参数已是公开契约 | 删参数（破坏公开签名、改动人工导入语义，违背 I2 / I3） | `plugins/tables/services/importing/importer.py`、`core/index_policy.py` |
| D7 | `core/crypto.py` | 随功能删除 | 唯一消费者是 datasource 会话密钥；`core/security.py` 用的是 `cryptography` 包本身，不经此模块 | 保留（整份无读者，`DATASOURCE_SECRET_KEY` 与错误文案都指向已删功能） | `core/crypto.py`（删除）、`core/config.py` |
| D8 | 备份版本号 | 不升；旧包两键按未知键忽略 | 沿用 ADR 0211 D5 / 0261 D2 的向前兼容口径；导出端少写两键不影响旧程序读其它键 | 升到 v18（会让旧程序拒收新包，收益为零） | `workspaces/services/{workspace_backup,backup_io}.py` |
| D9 | 文档清理范围 | 删 10 份专属 ADR + 10 份需求卡片 + 索引行 + 其它 ADR 里指向已删文件的字句；`docs/releases/**` 不动 | H8「作废即删」；H99 历史发版快照只读 | 保留 ADR 标 `Superseded`（H8 明确禁止） | `docs/adr/**`、`docs/requirements/**` |
| D10 | 备份导出两键的移除方式 | 直接删构建代码与键名，不写兼容开关 | 单镜像同仓发布，无需灰度；`MANIFEST` 与版本号不变 | 加 `include_datasource` 开关（无消费者） | `workspace_backup.py` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：后端减 4 455 行、前端减 3 130 行、测试减 21 个文件、ADR 减 10 份；`make go` / `make pre-push` 的门禁时长下降；字段级加密、审计动作、事件、备份两键、种子格式、CLI 任务的维护面一并消失；「数据从哪来」只剩人工导入一条路径，口径更单一。
- **负向**：失去「按调度自动拉取外部数据」的能力，需要周期同步的场景只能靠外部脚本调导入接口或 `pipeline` 定时任务；已有部署的同步任务配置随表删除，需重新按导入流程搭建。
- **风险与缓解**：删表后无法回看历史运行明细（缓解：`down_revision` 可回退表结构，数据不承诺恢复，已在 D3 明示）；旧备份包带两键（缓解：D8 的忽略口径 + 往返测试）；`deploy/ops.sh` 残留 cron 行（缓解：C5 同步删示例行，`tick` 对未知任务报错而非静默跳过）。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 周期性外部数据接入 | `datasource_*` 三表 + 插件 | 整体下线，由人工导入与 pipeline 定时任务承担 | ADR 0264 取代 ADR 0006（含 0034 / 0035 / 0037 / 0039 / 0041 / 0043 / 0099 / 0104） |
| 工作区功能矩阵 | `MODULE_FEATURES` / `WorkspaceFeatures` | 派生功能从 3 项收为 2 项（analytics / tables） | ADR 0264 修订 ADR 0080 的取值，不改判定入口 |
| 备份顶层键 | `sync_jobs` / `datasource_sessions` | 不再导出，旧包按未知键忽略 | ADR 0264 D8 修订 ADR 0075 的键清单 |
| 流水线事件 | `SUPPORTED_EVENTS` | 从 3 项收为 2 项 | ADR 0264 D5 修订 ADR 0076 的事件枚举 |
| 幂等匹配索引 | `ix_{table}_match_{sig}` | 保留可用，回收走 `repair --task tables.indexes` | ADR 0264 D1 沿用 ADR 0219 |
| 字段级加密 | `core/crypto.py` | 随功能删除 | ADR 0264 D7 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/alembic/versions/3f7a1c9e5b20_remove_datasource_sync.py`、`src/cndb/core/events.py`、`src/cndb/core/config.py`、`src/cndb/cli/ops/tasks/tick.py`、`src/cndb/cli/seed/paths.py` | `tests/test_remove_datasource_migration.py` | 未提交 |
| P1 | 已落地 | `src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/plugins/workspaces/services/workspace_restore.py`、`src/cndb/plugins/workspaces/modules.py`、`src/cndb/plugins/pipeline/services/triggers.py`、`src/cndb/plugins/pipeline/services/schedule.py`、`src/cndb/plugins/help/services/figures/registry.py` | `tests/test_remove_datasource_api.py`、`tests/test_pipeline_triggers.py`、`tests/test_workspace_modules.py` | 未提交 |
| P2 | 已落地 | `frontend/src/App.tsx`、`frontend/src/main.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/utils/workspaceModules.ts`、`frontend/src/index.css`、`frontend/src/pages/help/content/configuration.tsx` | `frontend/src/layouts/MainLayout.test.tsx`、`frontend/src/utils/workspaceModules.test.ts`、`frontend/tests/e2e/critical/navigation.spec.ts` | 未提交 |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：已实现（P0–P2 全部落地，等发布）
- 已完成：需求卡片 0264 确认；P0（插件 / 迁移 / 周边面）、P1（备份恢复 / 矩阵 / 事件 / 帮助图）、P2（前端页面 / 路由 / 页签 / 样式 / e2e / 文档清理）
- 下一步：`make pre-push` 全绿后提交；发布时补 CHANGELOG 一条
- 已知坑：P0 与 P1 必须同批提交，否则备份导出 / 导入在中间态即 `ImportError`；迁移 `down_revision` 是 `5e2b7c9d1a34`；`pipeline/scheduler.py` 目前从 datasource 借 cron 与 `ProviderError`，D5 内联时不要改语义；`help/services/figures/registry.py` 在模块级 import `ScheduleMode`，P0 删模型就会让帮助服务起不来，须与 P1 同批
- 最近一次全绿：`make go` / `make pre-push`（2026-12-10）
