# ADR 0261: 移除 LLM 与 AI 能力（回到纯确定性数据平台）

Status: Implemented（P0–P2 已落地，待发布）
Date: 2026-12-09
Related: `src/cndb/plugins/datasource/providers/registry.py`、`src/cndb/plugins/datasource/services/runner.py`、`src/cndb/plugins/datasource/services/write.py`、`src/cndb/plugins/datasource/schemas.py`、`src/cndb/plugins/datasource/routers/sync_jobs.py`、`src/cndb/core/config.py`、`src/cndb/alembic/versions/2c9f4d8a7b61_remove_llm_ai.py`、`frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/layouts/MainLayout.tsx`、`docs/adr/0006-periodic-datasource-sync.md`、`docs/requirements/0261-remove-llm-ai.md`
需求卡片: `docs/requirements/0261-remove-llm-ai.md`（需求原文与约束编号的唯一副本）

> 本 ADR 取代 ADR 0014 / 0019 / 0020；评审通过并落地后按 H8 删除这三份 ADR、需求卡片与全仓引用，本 ADR 成为唯一记录。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | LLM…移除 | 物理删除 `plugins/llm/`；`plugin_registry` 不再发现该插件；`/api/v1/llm/*` 四组路由不存在（404）；`/api/plugins` 列表无 `llm` |
| C2 | LLM和AI相关功能移除 | 删除 `POST /workspaces/{wid}/documents/{doc_id}/ai/actions/{action}` 及 `documents/services/ai.py`、`DocumentAiActionRequest`；编辑器删除 AI 入口与结果抽屉接线，编辑 / 保存 / 版本 / 导出路径零改动 |
| C3 | LLM和AI相关功能移除 | 删除 `POST …/tables/{tid}/actions/fill_field`、`POST …/tables/{tid}/import/mapping-suggestion`；保留 `ImportTask.column_mapping` 与导入主流程 |
| C4 | LLM和AI相关功能移除 | 删除 `POST …/analytics/suggest-template`、`POST …/analytics/explain`、`POST …/search/ai/rewrite`；搜索直接用原查询（原实现失败即回退，行为退化可接受） |
| C5 | LLM和AI相关功能移除 | 删除 `providers/llm_prompt.py`（335 行）、registry 登记、sync_jobs 的连接解析与 `validate_llm_request_spec`、`datasource/services/connection.py` 的 LLM 连接、runner / auto_table / write 的 LLM 分支；`PROVIDERS = {http_json}` |
| C6 | 简化设计 | 删除设置页 `llm` 页签、顶栏 / 用户菜单入口、`LlmConfigPanel`、`llmProviders`、`api/llm.ts`、`useLlmConfigured`、`useLlmAction` 与 `components/Ai/**` |
| C7 | LLM和AI相关功能移除 | 删除 `llm_run` / `core_event("llm.invoke")`、CLI `cndb llm *`、`clean llm.runs`、`check` 的 LLM 段；删除 `LLM_CALLS_PER_MINUTE` / `LLM_PRIVATE_HOST_ALLOWLIST` / `LLM_RUN_RETENTION_DAYS`；残留环境变量按未知键忽略 |
| C8 | 迁移删表删列 | 单条 alembic 迁移：删 `llm_run` / `llm_user_config`（含索引，幂等），并把 `provider='llm_prompt'` 的同步任务置 `enabled=false`；不新增其它结构变更 |
| C9 | 简化设计 | 不保留动作注册表 / 网关 / 错误分类 / 解析器 / 提示词常量 / 连接解析 / 限流；`core/http.py`、`core/crypto.py` 保留为通用设施 |
| C10 | 简化设计 | 保留字段智能推荐、智能配色、基础检索、手工列映射、手工标签、模板与图表；不重命名、不改行为 |
| C11 | LLM…移除 | 删除 ADR 0014 / 0019 / 0020、需求卡 0014 / 0019 / 0020、两个索引行、214 处引用；清理 CONTEXT / 生成分片 / README / 部署注释 |
| C12 | 简化设计 | 删除 8 个专属测试 + 混合用例的 AI 分支 + e2e；覆盖率 ≥95% 不放宽；`request_spec` 类型移除 prompt / llm |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 平台插件 16 个文件：个人连接（Fernet）、OpenAI 兼容客户端、唯一网关、动作注册表、JSON / 截断解析、`llm_run` 留痕、四组端点 | `plugins/llm/plugin.py:1`、`models.py:31/54`、`services/gateway.py`、`routers/config.py` | 跨插件依赖、上游调用、限流 / SSRF、错误分类均需长期维护 | 确认 C1 |
| 2 | 文档 AI 端点内联权限校验 + 正文读取 + 网关调用 + 422 映射 | `documents/routers/documents.py:806` | 编辑器工具栏 / 抽屉 / e2e 均依赖 | 确认 C2 |
| 3 | 表格建议值与导入列映射建议：只返回建议、不写库，前端逐行确认 | `tables/services/ai.py:87/101`、`routers/ai.py:39`、`routers/import_ai.py:45` | 导入页存在 AI 映射分支 | 确认 C3 |
| 4 | 分析模板生成 / 结论解读、搜索改写（失败回退原查询） | `analytics/services/ai.py:63/77`、`analytics/routers/ai.py:53/109`、`workspaces/routers/search.py:87` | 分析页 AI 面板、搜索结果受 LLM 配置影响 | 确认 C4 |
| 5 | `llm_prompt` provider 用提示词生成 JSON 行并直接 upsert 落业务表；地址 / 模型 / Key 从个人连接或会话解析 | `datasource/providers/llm_prompt.py:1`、`providers/registry.py:39`、`routers/sync_jobs.py:114-130`、`services/runner.py`、`auto_table.py` | 业务数据来源不可复核；是目前唯一使用 LLM 的写路径 | 确认 C5 |
| 6 | 个人级连接一人一条；设置页 + 顶栏常驻入口；Key 密文只写不回显 | `frontend/src/pages/settings/SettingsModal.tsx:815`、`layouts/MainLayout.tsx:732/1406`、`pages/settings/LlmConfigPanel.tsx` | 无 LLM 时全部入口靠 `useLlmConfigured` 隐藏，属死配置面 | 确认 C6 |
| 7 | `llm_run` 不进工作区备份，但有 CLI、清理任务、`check` 段与三个配置项 | `cli/ops/tasks/llm.py`、`clean.py:73`、`check.py`、`core/config.py:253-258`、`workspace_backup.py:27`、`backup_io.py:661` | 运维面随插件删除一起收口 | 确认 C7 |
| 8 | 前端 30+ 文件：`components/Ai/**`、`useLlmAction`、`aiFillField`、`AnalyticsAiPanel/ExplainDrawer`、`ImportPanel` AI 映射、`llmPromptPresets`、`index.css` AI 样式、`pure-tests.json`、e2e | `frontend/src/**`、`frontend/tests/e2e/critical/ai-entrypoints.spec.ts` | 删除时须同步清 CSS / 测试清单，避免悬挂引用 | 确认 C2–C6、C12 |
| 9 | 8 个专属测试 + 混合用例（导入 / 数据源 / 配置 / CLI / 备份）带 AI 分支 | `tests/test_llm_platform.py` 等 8 个文件、`test_ops_tasks.py`、`test_import_pipeline.py` 等 | 删除代码后测试会大面积红，须同轮清理 | 确认 C12 |
| 10 | 文档：3 个 ADR + 3 张卡 + CONTEXT 5 条 + README + 部署注释；全仓 214 处 ADR 引用 | `docs/adr/{0014,0019,0020}`、`CONTEXT.md:86-93`、`docker-compose.prod.yml:51-54` | H8 要求随作废删除，不保留 Superseded | 确认 C11 |
| 11 | `core/http.py`（http_json / api_fetch 共用）、`core/crypto.py`（数据源会话密钥共用）、`ImportTask.column_mapping`、`analytics/recommend.py`、选项智能配色 | `core/http.py`、`core/crypto.py`、`tables/models.py`、`analytics/services/recommend.py` | 不是 LLM 专用，删除会伤及无关能力 | 排除 C9 / C10 |

**核心缺陷（需求要补的）**：在没有 LLM 使用场景时，平台仍维持一整套跨插件 AI 基础设施（连接、网关、动作目录、留痕、provider、前端组件、迁移与文档），而唯一实际写业务的 `llm_prompt` 又把不可复核的模型输出直接落表；维护成本与数据可信度都不划算。

设计目标（不变量）：

- **I1 业务数据零模型来源**：数据只来自用户操作或确定性解析（`http_json` 响应）；`llm_prompt` 任务必须 fail-closed，不得静默跳过或降级成空结果。
- **I2 未知 provider fail-closed**：保存 / 预览 / 运行遇到 `provider != http_json` 一律 400，错误信息列出可选 provider。
- **I3 零残留**：仓库不出现 `plugins.llm` import、`/api/v1/llm` 路由、`LLM_*` 配置、AI 前端入口、旧 ADR 编号引用；`grep` 门禁。
- **I4 确定性能力不回归**：智能推荐 / 智能配色 / 检索 / 手工映射 / 模板执行的既有测试断言不改、行为不变。
- **I5 降级可建表、不可恢复数据**：`downgrade` 重建空表结构，明文说明密钥与留痕不恢复。

> 未新增 H 条目：I1–I5 为一次性迁移约束，落地后无跨需求效力；若评审认为 I1 需长期生效，再按 H27 增补（须人工确认）。

## Decision

### 1. 数据模型

- 删除表 `llm_user_config`（`user_id` 唯一，base_url / model / api_key 密文 / system_prompt）与 `llm_run`（调用留痕 + 5 个索引）。
- 不新增、不删除其它物理列：LLM 连接与提示词参数都存放在已删表或 JSON 字段（`datasource_sync_job.request_spec`、`datasource_session.secrets`），没有独立列可删。
- `datasource_sync_job` 行保留（含 `request_spec` 审计），仅 `provider='llm_prompt'` 的行置 `enabled=false`；`llm_user_config` / `llm_run` 本来就不进工作区备份。

### 2. 判定算法（唯一入口）

- provider 判定仍只有 `datasource.providers.registry.get_provider(name)`：`PROVIDERS` 只注册 `http_json`；`llm_prompt` → `ProviderError("未知 provider: 'llm_prompt'，可选: ['http_json']")`，由 `sync_jobs` 既有 `except (ProviderError, ValueError)` 映射为 400。
- 保存 / 预览 / 运行三条路径都先过 `get_provider`，不保留 `provider == "llm_prompt"` 特判分支。
- 路由挂载是唯一入口：`tables/routers/__init__.py`、`analytics/routers/__init__.py`、`documents/routers/__init__.py` 删除 AI router 的 `include_router`；`documents.py` 删除单个 AI 端点。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/llm/config` | 删除（404） |
| `PUT /api/v1/llm/config` | 删除（404） |
| `POST /api/v1/llm/config/test` | 删除（404） |
| `GET /api/v1/llm/actions` | 删除（404） |
| `GET /api/v1/llm/runs` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/documents/{doc_id}/ai/actions/{action}` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/tables/{tid}/actions/fill_field` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/tables/{tid}/import/mapping-suggestion` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/analytics/suggest-template` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/analytics/explain` | 删除（404） |
| `POST /api/v1/workspaces/{wid}/search/ai/rewrite` | 删除（404） |
| `POST|PUT /api/v1/workspaces/{wid}/datasource/sync-jobs` | `provider='llm_prompt'` → 400；响应结构不变 |
| `POST …/sync-jobs/{job_id}/run`、`/preview` | 旧 `llm_prompt` 任务 → 400（不执行、不落 run） |
| `GET …/datasource/providers` | 只返回 `http_json` |

### 4. 边界与例外

1. 旧 `llm_prompt` 任务：行保留、`enabled=false`、`request_spec` 原样；CLI `sync tick` 只取 `enabled=true`，不会自动运行；用户手动运行 / 预览得到 400 并提示需改 `http_json` 或停用。
2. 旧工作区备份：v17 包本就不含 `llm_user_config` / `llm_run`；导入端对 `llm_config` 等未知键继续忽略（`backup_io.py:661`），不重建 LLM 表。
3. 旧前端缓存：更新后旧页面调用已删端点得到 404，提示「接口不存在」；不做 410 兼容层（D2）。
4. 文档编辑：删除 AI 工具栏项 / 抽屉后，选区、Markdown、版本、协作、导出路径不变；`DocumentEditorPage` 的懒加载只保留现有非 AI 项。
5. 分析页：`AnalyticsAiPanel` / `ExplainDrawer` 删除；`recommendations`（确定性字段画像与推荐）保留，页面选表后的推荐条不删（C10）。
6. 搜索：删除改写端点；顶栏搜索框直接用用户输入，行为等同于原有「改写失败回退原查询」。
7. 导入：AI 映射按钮与状态删除；手工列映射表、表头识别、字段校验保留。
8. 数据源：`llm_prompt` 从 provider 下拉与预设列表消失；`DatasourcePage` 的 prompt / llm 高级参数、`llmPromptPresets` 删除；会话 `secrets.api_key` 字段保留（通用凭据，`http_json` 也可用）。
9. 配置：`LLM_*` 环境变量不再读取；旧部署带这些变量启动不报错（pydantic settings 忽略未知键）。
10. 迁移降级：`downgrade` 重建空 `llm_user_config` / `llm_run`，不恢复数据；不重新启用已停用的任务。

### 5. 迁移

单条 alembic 迁移（`revision` 取新随机 id，`down_revision = b1643a751237`）：

- `upgrade()`：`UPDATE datasource_sync_job SET enabled=false WHERE provider='llm_prompt'`（幂等）；按索引名逐个 `drop_index`（存在才删）→ `drop_table("llm_run")` → `drop_table("llm_user_config")`（`_table_exists` 守卫，幂等）。
- `downgrade()`：按 `7b8c9d0e1f2a` 的列结构重建两张空表与索引（不搬数据）；不把任务改回启用。
- 存量零迁移：`request_spec` JSON 不动；备份格式不变；`MANIFEST` 不变。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| API | `frontend/src/api/llm.ts`、`api/useLlmConfigured.ts` | 删除 |
| Hook | `frontend/src/hooks/useLlmAction.ts` | 删除 |
| 组件 | `frontend/src/components/Ai/**`（4 个组件 + 4 个测试） | 删除 |
| 设置 | `pages/settings/LlmConfigPanel.tsx`、`llmProviders.ts`、`SettingsModal.tsx`、`store/ui.ts` | 删页签与 `SettingsTab 'llm'` |
| 布局 | `layouts/MainLayout.tsx` | 删顶栏图标、移动端菜单项、`llm-settings-btn` |
| 文档 | `pages/documents/DocumentEditorPage.tsx` | 删 AI 懒加载、工具栏项、三个 hook、抽屉、`ai/actions` 调用 |
| 表格 | `pages/grid/GridPage.tsx`、`aiFillField/**`、`cells/buildColumns*` | 删 `onAiFillField` 入口与抽屉；`buildColumns.aiFill.test` 删除 |
| 导入 | `pages/import-export/ImportExportDialog/ImportPanel.tsx`、`api/importExport.ts` | 删 AI 映射状态 / 按钮 / `aiMappingSuggestion` |
| 分析 | `pages/analytics/{AnalyticsPage,AnalyticsResultView,AnalyticsAiPanel,AnalyticsAiExplainDrawer,analyticsAi}.tsx/ts`、`api/analytics.ts` | 删 AI 面板 / 抽屉 / 类型；保留 recommendations 类型 |
| 数据源 | `pages/datasource/DatasourcePage.tsx`、`llmPromptPresets.ts`、`api/datasource.ts` | 删 `llm_prompt` 选项、prompt / llm 字段与预设 |
| 样式 | `frontend/src/index.css` | 删 AI 专属样式块与选择器 |
| 清单 | `frontend/src/test/pure-tests.json` | 删 `llmPromptPresets` / `llmProviders` / `analyticsAi` 等条目 |
| e2e | `frontend/tests/e2e/critical/ai-entrypoints.spec.ts` | 删除 |

### 7. 测试清单

**判定层（单测）**：`get_provider("llm_prompt")` 报错且错误信息含 `http_json`；`PROVIDERS` 仅 `http_json`；`request_spec` schema 拒绝 `prompt` / `llm` 键；已停用任务不出现在 `due jobs`；`documents/services/ai.py` 等模块 import 失败即删除完成（不写断言型空测试）。

**接口层**：11 个已删端点均 404；`POST|PUT sync-jobs` 传 `llm_prompt` → 400；旧任务 `run` / `preview` → 400；`GET providers` 仅 `http_json`；`/api/plugins` 无 `llm`；设置 / 文档 / 表格 / 导入 / 分析 / 搜索主流程回归。

**迁移 / 备份**：upgrade 后两表不存在、任务停用；downgrade 后空表可建、索引齐全；再 upgrade 幂等；工作区备份导出 / 导入不含 LLM 键，旧 v17 包可导入。

**前端单测**：设置面板无「大模型」；文档工具栏无 AI 项；GridPage 无填充入口；ImportPanel 无 AI 映射；AnalyticsPage 无 AI 面板但推荐条仍在；DatasourcePage provider 列表仅 `http_json`。

**e2e（前端）**：删除 `ai-entrypoints.spec.ts`；保留的 critical 流（登录 / 文档编辑 / 表格 / 导入 / 搜索）全绿。

**覆盖率**：删除代码与专属测试后仍 ≥95%；不得新增 omit / `# pragma: no cover` 放宽。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端删除：插件、6 个领域 AI 服务与端点、`llm_prompt` provider 与关联分支、CLI / 配置 / 留痕；迁移与 schema 收紧；对应后端测试同轮删除 / 改写 | 中（端点与 provider 面广，须一次收口） |
| **P1** | 前端删除：设置 / 布局 / 文档 / 表格 / 导入 / 分析 / 数据源 / 样式 / 清单 / e2e；前端测试同轮 | 中（30+ 文件，懒加载与 CSS 易漏） |
| **P2** | 文档清理：删 3 ADR + 3 卡 + 两个索引行 + 214 处引用；CONTEXT / 分片 / README / 部署注释；CHANGELOG 一条；全门禁 + 覆盖率 + e2e | 低（机械但量大） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案 | 物理删除代码、表、文档，不留兼容层 | 用户选择「全部移除」；无 LLM 使用场景 | 开关下线（保留死代码与配置面）、只读保留（违反简化目标） | 全仓 |
| D2 | 端点处理 | 直接删除路由，返回 404 | 无外部 API 消费者承诺；410 需长期保留占位代码 | 410 / 空实现兼容（维护成本高于收益） | 各 `routers/*.py` |
| D3 | 存量表 | 迁移删 `llm_user_config` / `llm_run` | 用户选择「迁移删表删列」；两表不进备份 | 保留表只停用（留下无主结构） | 新迁移 |
| D4 | 存量 `llm_prompt` 任务 | 保留行与 `request_spec`，置 `enabled=false`，运行 / 预览 400 | 审计可追溯；避免自动改写产生错误数据 | 删除任务（丢失审计）、自动转 `http_json`（提示词语义无法等价映射） | 迁移 + `sync_jobs` |
| D5 | 共用设施 | 保留 `core/http.py`、`core/crypto.py`、`column_mapping`、`recommendations`、智能配色 | 被非 LLM 路径复用 | 一并删除（会破坏 `http_json`、会话密钥、手工映射、推荐） | `core/*`、`tables/*`、`analytics/*` |
| D6 | 文档处理 | 按 H8 删除 3 ADR + 3 卡 + 索引 + 214 处引用 | 项目约定：作废即删，不保留 Superseded | 保留历史 ADR 并标 Deprecated（违反 H8） | `docs/**` |
| D7 | 发布方式 | 后端与前端同轮、单次发布 | 前后端同仓；旧前端 404 只影响已删功能 | 双版本过渡（无必要，功能整体消失） | 发布流程 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：删除约 1.6 万行后端 / 前端代码与 8 个测试文件；消失 11 个端点、1 个 provider、3 个配置项、1 个 CLI 命令族；业务数据不再混入不可复核的模型输出；依赖面与安全面（上游 Key、SSRF 白名单、限流）整体收口。
- **负向**：文档润色 / 摘要 / 标签、表格填充、导入映射建议、分析生成 / 解读、搜索改写、提示词数据同步全部不可用；存量 `llm_prompt` 任务需人工重建为 `http_json` 或放弃；个人连接与调用留痕数据永久丢失。
- **风险与缓解**：214 处文档引用易漏 → 用 `grep` 门禁 + `make check-docs`；前端懒加载 / CSS 漏删 → 删除后跑 `make pre-push`；覆盖率跌破 → 同轮删测试但不得放宽阈值，必要时补确定性路径用例；PG 上 drop 表不可逆 → 发布前做数据库快照，迁移先在生产预演。

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/alembic/versions/2c9f4d8a7b61_remove_llm_ai.py`、`src/cndb/plugins/datasource/providers/registry.py`、`src/cndb/plugins/datasource/services/runner.py` | `tests/test_datasource_*`、`tests/test_datasource_migration.py` | 工作区（未发布） |
| P1 | 已落地 | `frontend/src/pages/settings/SettingsModal.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/api/datasource.ts` | `frontend/src/**/*.test.*`、`frontend/tests/e2e/critical/` | 工作区（未发布） |
| P2 | 已落地 | `docs/**`、`CONTEXT.md`、`README.md`、`deploy/**` | `tests/test_datasource_migration.py` | 工作区（未发布） |

## 交接（会话结束更新）

- 当前阶段：P0–P2 已落地（工作区改动，未提交 / 未发布）。
- 已落地：后端插件与 AI 端点 / provider / 留痕 / CLI / 配置删除，迁移删两表并停用存量任务；前端 AI 入口、组件、API、样式、测试清单与 e2e 删除；ADR 0014/0019/0020 与卡片按 H8 删除，CONTEXT / 分片 / README / 部署文档同步；`make check-fast` 全绿、前端 `npm run typecheck` / `npm run build` 通过。
- 下一步：全量门禁 `make pre-push` 收口后提交。
- 已知坑：迁移 `down_revision` 为 `b1643a751237`；`llm_run` 有 5 个显式索引必须先删；旧备份恢复测试已排除已删表；Windows 无符号链接权限的用例按环境跳过。
- 最近一次全绿：`make check-fast`（2026-12-09，工作区改动）。
