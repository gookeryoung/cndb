# 需求卡片：移除 LLM 与 AI 相关能力（简化设计）

- 编号：0261
- 来源 / 提出人：用户（2026-12-09 会话）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0261-remove-llm-ai.md`

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..C12，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> LLM和AI相关功能移除，简化设计。

2026-12-09 澄清（两问两答，构成约束边界）：

- 移除层级：**全部移除**（平台插件、领域 AI 动作、`llm_prompt` 数据同步、个人设置「大模型」页签、调用留痕一并删除；保留确定性能力）。
- 存量数据：**迁移删表删列**（新迁移删除 `llm_user_config` / `llm_run`；历史 `datasource_*_llm_config` 已在旧迁移中删除；存量 `llm_prompt` 任务按未知 provider 明确报错并停用）。

## 可实施约束（C1..C12）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | LLM…移除 | 删除平台插件 `src/cndb/plugins/llm/` 全目录（models / plugin / routers / services，16 个文件）；`/api/v1/llm/config`、`/config/test`、`/actions`、`/runs` 不再注册；`GET /api/plugins` 不再出现 `llm`；不保留空壳插件或转发路由 | `plugins/llm/**`、`core/plugin_registry` | 端点 404；`grep -r "plugins.llm" src` 零命中；`test_llm_platform.py` 删除 |
| C2 | LLM和AI相关功能移除 | 删除文档 AI：`POST /workspaces/{wid}/documents/{doc_id}/ai/actions/{action}`（polish / summarize / suggest_tags）及 `documents/services/ai.py`、请求 schema、网关调用、AI 结果抽屉接线 | `documents/routers/documents.py:806`、`documents/services/ai.py`、`documents/schemas` | 端点 404；文档编辑 / 保存 / 版本 / 导出测试不变 |
| C3 | LLM和AI相关功能移除 | 删除表格 AI 填充 `POST …/tables/{tid}/actions/fill_field`（`tables/services/ai.py`、`routers/ai.py`）与导入 AI 映射 `POST …/import/mapping-suggestion`（`routers/import_ai.py`）；保留手工列映射（`ImportTask.column_mapping`）与导入主流程 | `tables/services/ai.py`、`tables/routers/{ai,import_ai}.py` | 两个端点 404；手工映射与导入落地测试不变 |
| C4 | LLM和AI相关功能移除 | 删除分析 AI：`POST …/analytics/suggest-template`、`POST …/analytics/explain`（`analytics/services/ai.py`、`routers/ai.py`）；删除搜索改写 `POST …/search/ai/rewrite`（`workspaces/services/ai.py`、`routers/search.py:87`） | `analytics/{services,routers}/ai.py`、`workspaces/{services,routers}` | 三个端点 404；基础搜索与模板执行不变 |
| C5 | LLM和AI相关功能移除 | 删除 `llm_prompt` 数据同步 provider：`providers/llm_prompt.py`、`registry.py` 登记、`sync_jobs.py` 的 LLM 连接解析 / `validate_llm_request_spec`、`services/connection.py`、`runner` / `auto_table` / `write` 的 LLM 分支、`schemas` 的 prompt / llm 类型；`PROVIDERS` 只保留 `http_json` | `datasource/providers/**`、`datasource/services/**`、`datasource/schemas.py`、`routers/sync_jobs.py` | `get_provider("llm_prompt")` 抛 `ProviderError`（HTTP 400）；保存 / 预览 / 运行均 fail-closed；`http_json` 全链路回归 |
| C6 | 简化设计 | 删除个人「大模型」设置：`SettingsTab` 去掉 `llm`，`SettingsModal` 页签、`MainLayout` 顶栏 / 用户菜单入口、`LlmConfigPanel`、`llmProviders.ts`、`api/llm.ts`、`useLlmConfigured`、`useLlmAction` 一并删除 | `frontend/src/{pages/settings,layouts,api,hooks}` | 设置面板无「大模型」页签；顶栏无机器人图标；相关测试删除 |
| C7 | LLM和AI相关功能移除 | 删除调用留痕与运维面：`llm_run` 模型 / 端点 / `core_event("llm.invoke")`、CLI `cndb llm *`（`cli/ops/tasks/llm.py`、命令注册）、`clean llm.runs`、`check` 的 llm 段、`LLM_CALLS_PER_MINUTE` / `LLM_PRIVATE_HOST_ALLOWLIST` / `LLM_RUN_RETENTION_DAYS` 配置与 `docker-compose.prod.yml` 对应环境变量 | `cli/ops/tasks/{llm,clean,check}.py`、`core/config.py:253-258`、`docker-compose.prod.yml:51-54` | `cndb llm --help` 未知命令；`--task llm.runs` 不再注册；旧部署残留 `LLM_*` 环境变量被忽略且不报错 |
| C8 | 迁移删表删列 | 新增单条 alembic 迁移（`down_revision = b1643a751237`）：`drop_table llm_run`、`drop_table llm_user_config`（先删索引，幂等 IF EXISTS）；同迁移把 `datasource_sync_job.provider = 'llm_prompt'` 的行置 `enabled = false`（保留行与 `request_spec` 供审计）；不新增 / 不删除其它物理列（LLM 配置均在 JSON 字段与已删表中） | `src/cndb/alembic/versions/*_remove_llm_*.py`、`plugins/llm/models.py`、`workspace_backup` | 迁移 up / down 往返：up 后两表不存在且任务停用；down 重建空表结构；迁移测试 |
| C9 | 简化设计 | 不保留任何 LLM 专用抽象：动作注册表、网关、错误分类、JSON / 截断解析、提示词常量、连接解析、限流与重试全部随插件删除；`datasource` 内不得再出现 LLM 客户端；`core/http.py`（http_json / api_fetch 共用）与 `core/crypto.py`（数据源会话密钥共用）保留 | `plugins/llm/**`、`datasource/**`、`core/http.py`、`core/crypto.py` | `grep -r "llm\|prompt_tokens" src` 仅剩迁移 / 历史说明；http_json 与数据源会话测试全绿 |
| C10 | 简化设计 | 以下确定性能力**保留不动**：分析字段智能推荐（`GET …/analytics/recommendations`）、选项智能配色、工作区 / 文档 / 表基础检索、导入手工列映射、文档手工标签、模板执行与图表；它们不依赖 LLM，不得随本次误删或改名 | `analytics/services/recommend.py`、`fields` 配色、`workspaces/services/search.py`、`tables/importing` | 对应原有测试不改断言、全绿 |
| C11 | LLM…移除 | 文档口径按 H8 清理：删除 ADR 0014 / 0019 / 0020 与需求卡片 0014 / 0019 / 0020、`docs/adr/README.md` 与 `INDEX.md` 索引行、全仓引用（代码注释 / 测试 / CSS / 文档 / 部署注释）；`CONTEXT.md` 与生成分片、`README.md`、`THIRD_PARTY_NOTICES.md` 中的 LLM 条目同步删除；CHANGELOG 只新增一条，历史记录保留 | `docs/**`、`CONTEXT.md`、`README.md`、`deploy/**` | `grep -rn "ADR 0014\|ADR 0019\|ADR 0020"` 零命中；`make adr-check` / `make check-docs` 全绿 |
| C12 | 简化设计 | 删除专属测试并清理混合用例；覆盖率仍须 ≥95%，不得靠白名单 / 注水 / 跳过用例达标；e2e `ai-entrypoints.spec.ts` 删除；删除后后端无 AI 路由、前端无 AI 入口、`request_spec` 无 prompt / llm 字段 | `tests/**`、`frontend/src/**/*.test.*`、`frontend/tests/e2e/**` | `make go`、动前端时 `make pre-push`；覆盖率门禁 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 平台插件（连接 / 客户端 / 网关 / 动作目录 / 留痕） | `src/cndb/plugins/llm/plugin.py:1`、`models.py:31`、`services/gateway.py`、`routers/config.py` | 16 个文件；含 `/api/v1/llm` 四组端点 |
| 2 | 文档 AI 动作 | `src/cndb/plugins/documents/routers/documents.py:806`、`services/ai.py:104`、`schemas/__init__.py` | 润色 / 摘要 / 标签；结果抽屉 |
| 3 | 表格 AI 填充 / 导入 AI 映射 | `src/cndb/plugins/tables/services/ai.py:87`、`routers/ai.py:39`、`routers/import_ai.py:45` | 建议值 / 列映射建议 |
| 4 | 分析 AI / 搜索改写 | `analytics/services/ai.py:63`、`routers/ai.py:53`、`routers/ai.py:109`、`workspaces/routers/search.py:87` | 生成模板 / 结论解读 / 查询改写 |
| 5 | `llm_prompt` 数据同步 provider | `datasource/providers/llm_prompt.py:1`、`providers/registry.py:39`、`routers/sync_jobs.py:114`、`services/connection.py`、`runner.py` | 外部模型输出直接落表，数据不可复核 |
| 6 | 个人连接与设置入口 | `core/config.py:253`、`frontend/src/pages/settings/SettingsModal.tsx:815`、`layouts/MainLayout.tsx:732`、`pages/settings/LlmConfigPanel.tsx` | 「大模型」页签 + 顶栏图标 |
| 7 | 调用留痕 / 运维命令 | `cli/ops/tasks/llm.py`、`cli/ops/tasks/clean.py:73`、`cli/ops/tasks/check.py`、`workspace_backup.py:27` | `llm_run` 不进备份，但 CLI / 清理任务注册 |
| 8 | AI 前端组件与接线 | `frontend/src/components/Ai/**`、`hooks/useLlmAction.ts`、`pages/grid/aiFillField/**`、`pages/analytics/AnalyticsAi*.tsx`、`pages/import-export/ImportPanel.tsx:267`、`pages/datasource/llmPromptPresets.ts` | 30+ 文件；含 lazy 入口与 e2e |
| 9 | 测试 | `tests/test_llm_platform.py`、`test_documents_ai.py`、`test_tables_ai.py`、`test_analytics_ai.py`、`test_datasource_llm_{config,provider}.py`、`test_ops_datasource_llm.py`、`test_import_ai_mapping.py` | 专属 8 个文件；另有混合用例 |
| 10 | 文档 | `docs/adr/0014,0019,0020`、`docs/requirements/0014,0019,0020`、`CONTEXT.md:86-93`、`README.md`、`deploy` 注释 | 全仓引用 214 处 |
| 11 | 可保留的共用设施（排除） | `src/cndb/core/http.py`、`src/cndb/core/crypto.py`、`tables` 列映射列、`analytics` recommendations、字段智能配色 | 非 LLM 专用，随 C9 / C10 保留 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 移除层级：全部移除（2026-12-09 用户选择）。
- [x] 存量数据：迁移删表；`llm_prompt` 任务停用并 fail-closed（2026-12-09 用户选择）。
- [x] 是否保留兼容端点：否，直接 404（D2）。
- [x] 是否自动把 `llm_prompt` 任务转 `http_json`：否，需人工重配（D4）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）。
- [x] 未决问题全部有结论，需求方确认。
