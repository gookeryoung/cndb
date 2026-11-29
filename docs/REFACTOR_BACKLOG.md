# 冗余梳理与精简：已执行项与待办清单

> 生成时间：2026-10-14（持续更新；2026-11-05 刷新第一节行数与全量清单，删除已不存在的
> `cli/seed/samples.py` 条目，优先候选新增 obsidian.py / DocumentEditorPage.tsx / DatasourcePage.tsx）。
> 本文件记录「证据驱动」的冗余梳理与精简：
> 已完成的改动见 CHANGELOG「未发布」，下面只列**已分析清楚但尚未执行**的项，
> 每条都附可复现证据与风险判断，便于后续按优先级推进。

## 已完成（本轮）

- 死代码 / 死配置：Sphinx 文档骨架、`.readthedocs.yaml`、`tox.ini`、
  `plugins/{forms,workflows}` 空目录、`.gitignore` 的 `.tox/` 与重复 `.mypy_cache/`
- 未使用依赖：前端 zod / @tanstack/react-table / react-hotkeys-hook / zundo / immer
- 重复实现：后端 CSV 编码探测统一到 `decode_bytes_auto`（并修掉 import_tasks 的
  硬编码 utf-8 缺陷）；前端抽出 `utils/{paletteColor,datetime,formatSize}`
- 测试收敛：删除 12 个与主测试重复的补覆盖率用例、2 个零引用 fixture、1 个空壳测试
- 覆盖率口径：Makefile `cov` 与 CI 统一为 `--cov=cndb`（此前本地裸 `--cov` 虚高到 97.9%）
- 超大文件拆分：`cli/seed.py`、`api/types.ts`、
  `ImportPanel.tsx`、`GridCell.tsx`、`GanttView.tsx`、
  `DocumentsPage.tsx`、`CalendarView.tsx`、`KanbanView.tsx`、`workspaces/routers/workspaces.py`、
  `tables/services/fields/field_ops.py`、`tables/routers/bulk.py`、
  `tables/services/transfer/normalize.py`、`cli/users.py`、`cli/restore.py`、
  `FileImportPreview.tsx`（部分，见下）（详见 CHANGELOG「未发布」）
- 前端死导出清理：`LoginResponse`、`WorkspaceTrashResponse`、`getTagColor`、
  `ANTD_COLOR_NAMES`、`loadTableSettings`/`saveTableSettings`（后者与 zustand persist
  共用同一个 localStorage key `cndb_table_settings`，双写隐患已消除）
- 重复类型收敛：`ViewMode`（store 副本删除）、`WorkspaceRole`（页面内副本删除）
- 配置一致性：`ruff==0.16.8` 精确固定、`ci.yml` 用 YAML 锚点去重 paths、
  `Makefile .PHONY` 补齐、`pytest.ini` 补 `--dist` 生效条件说明
- 配置文件去重：覆盖率阈值收敛到 `pyproject.toml` 一处（`Makefile` / 两套 CI 不再重复传
  `--cov-fail-under`）、`.gitignore` 重复与失效规则（`frontend/node_modules/`、重复 `.idea/`、
  Sphinx 残留）、`.dockerignore` 的 tox 残留、coverage `omit` 里恒无效的 `tests/*`；
  `docker-compose.prod.yml` 修正 `CNDATABASE_URL` → `DATABASE_URL` 拼写

## 一、超大文件拆分：剩余候选

以下为仍超过 500 行的源码文件中**优先处理的候选**（按收益排序）；全量 >500 行清单见
本节末尾的「其余 >500 行文件」。（数据刷新：2026-11-05）

### 后端

| 文件 | 行数 | 建议拆分 |
|---|---|---|
| `src/cndb/plugins/documents/services/obsidian.py` | 1691 | 现为全仓最大源码文件，按导入 / 导出 / 库（vault）操作三族拆 `obsidian/{import_,export,vault}.py`；导出族与 `export/` 目录职责重叠，需先收口 |
| `src/cndb/plugins/tables/services/core/records.py` | 1357 | 拆 `core/{row_values,row_crud,row_bulk}.py`；**本项循环导入风险最高**（与 `query.py`/`ddl.py` 互依，现靠函数内延迟 import 规避，拆分须保留） |
| `src/cndb/plugins/tables/services/importing/importer.py` | 1207 | `Importer` 类单类超大，可按方法族拆 mixin |
| `src/cndb/plugins/documents/services/content.py` | 1529 → 已拆完 | **已落地（ADR 0180 P0-P3 全部完成）**：原单文件拆成 `content/` 包下 `storage` / `access` / `write` / `trash` / `links` / `tags` / `fts` / `serialize` / `graph` / `duplicate` 十个模块 + `__init__.py`（最大模块 315 行，`_legacy.py` 过渡文件已删除）。拆法：按 AST 实测调用图拆 `content/{storage,access,write,trash,links,tags,fts,serialize,graph,duplicate}.py` 十个内聚模块 + `__init__.py` 显式 `__all__`；原「`crud` 一段」经评估过粗（约 700 行），原 6 段口径缺 `graph` / `duplicate`。FTS / 软删子树 / 标签计数的高耦合改为「分层单向依赖 + 6 个横切点显式化」处理 |
| `src/cndb/gui/main_window.py` | 1060 | 按 Tab 拆 `gui/tabs/{serve,backup,info}.py`；**`main` 必须留在 `main_window.py`**（`pyproject` 的 `cndbw` entry point 指向它）。coverage 已 omit `gui/**`，无覆盖率风险，也没有 gui 测试（缺少回归网，拆分后务必手工冒烟 `cndbw info`） |

### 前端

| 文件 | 行数 | 建议拆分 |
|---|---|---|
| `src/pages/documents/DocumentEditorPage.tsx` | 2065 | 现为前端最大文件，编辑器页面状态与工具栏逻辑可抽 hook / 子组件 |
| `src/pages/datasource/DatasourcePage.tsx` | 1955 | 同步任务 / 运行记录 / 推送配置三区块可各自抽组件 |
| `src/pages/grid/GridPage.tsx` | 1510 | 外置 `gridFallbacks.tsx`、`modeSwitch.ts`、`useGridPageRows.ts`、`useGridPageModals.ts`；主组件主要是状态与回调，抽 hook 有一定回归风险 |
| `src/pages/grid/view-config/viewOptionSchema.ts` | 679 | 按视图拆 `options/{kanban,calendar,gantt,wbs,matrix,chart}.ts`；**测试要求保留 7 个具名导出** |
| `src/pages/grid/views/WbsView.tsx` | 593 | 树构建与渲染行两分 |

### 其余 >500 行文件（完整清单）

以上为优先候选。全仓共 91 个 >500 行的源码文件（后端 50 + 前端 41，不含 `frontend/src/test/**`
测试基建），其余 81 个如下 ——
多数是拆分后落在 500–770 行、或本身就是数据/注册表性质的文件，暂不作为优先候选。

**后端（45）**：

- `src/cndb/plugins/documents/services/charts/registry.py` 1392
- `src/cndb/plugins/workspaces/services/backup_io.py` 1324
- `src/cndb/plugins/datasource/services/runner.py` 1210
- `src/cndb/plugins/documents/routers/documents.py` 1164
- `src/cndb/plugins/documents/services/charts/layouts.py` 1007
- `src/cndb/plugins/tables/routers/views.py` 985
- `src/cndb/plugins/tables/services/core/dashboard_data.py` 963
- `src/cndb/plugins/analytics/services/recommend.py` 936
- `src/cndb/plugins/change_requests/services.py` 918
- `src/cndb/plugins/documents/services/charts/render.py` 875
- `src/cndb/plugins/workspaces/services/workspace_backup.py` 812
- `src/cndb/plugins/documents/services/importers/html.py` 789
- `src/cndb/core/http.py` 788
- `src/cndb/plugins/tables/services/core/dashboard_config.py` 769
- `src/cndb/plugins/design/services/dsl/compile.py` 769
- `src/cndb/plugins/analytics/services/formula.py` 757
- `src/cndb/plugins/tables/routers/tables.py` 750
- `src/cndb/plugins/tables/routers/fields.py` 742
- `src/cndb/plugins/tables/services/importing/import_tasks.py` 696
- `src/cndb/plugins/tables/services/transfer/table_create.py` 680
- `src/cndb/plugins/design/routers.py` 680
- `src/cndb/plugins/tables/services/fields/field_import.py` 670
- `src/cndb/plugins/tables/models.py` 663
- `src/cndb/plugins/workspaces/services/templates/engine.py` 661
- `src/cndb/plugins/workspaces/routers/workspaces.py` 656
- `src/cndb/plugins/tables/services/core/ddl.py` 633
- `src/cndb/plugins/tables/services/core/view_access.py` 608
- `src/cndb/plugins/design/services/refactor.py` 604
- `src/cndb/cli/backup.py` 601
- `src/cndb/plugins/tables/schemas/models.py` 588
- `src/cndb/plugins/tables/routers/bulk_import.py` 584
- `src/cndb/plugins/tables/services/core/links.py` 574
- `src/cndb/plugins/tables/services/importing/field_mapping.py` 573
- `src/cndb/plugins/design/services/dsl/parse.py` 562
- `src/cndb/gui/checks.py` 560
- `src/cndb/plugins/design/services/dsl/constraints.py` 556
- `src/cndb/plugins/tables/services/core/lookups.py` 541
- `src/cndb/plugins/datasource/services/pipeline.py` 531
- `src/cndb/cli/users/commands.py` 525
- `src/cndb/plugins/workspaces/services/templates/spec.py` 522
- `src/cndb/plugins/tables/routers/records.py` 513
- `src/cndb/plugins/accounts/services/user_bulk.py` 513
- `src/cndb/plugins/tables/services/fields/select_options.py` 508
- `src/cndb/plugins/documents/services/preview/office.py` 501

**前端（36）**：

- `src/pages/documents/DocumentsPage.tsx` 1393
- `src/pages/help/content/tutorials.tsx` 1135
- `src/pages/analytics/AnalyticsPage.tsx` 1131
- `src/pages/documents/ChartDesignerModal.tsx` 1106
- `src/layouts/MainLayout.tsx` 1072
- `src/pages/workspace/WorkspaceList.tsx` 1000
- `src/pages/admin/UsersPage.tsx` 1000
- `src/pages/import-export/ImportExportDialog/ImportPanel.tsx` 916
- `src/pages/workspace/TablesList.tsx` 879
- `src/components/Document/MarkdownLiveEditor.tsx` 876
- `src/api/documents.ts` 863
- `src/pages/grid/permissions/PermissionEditor.tsx` 805
- `src/pages/fields/FieldManager/index.tsx` 771
- `src/pages/fields/FieldManager/typeConfigPanel.tsx` 765
- `src/pages/grid/views/dashboard/DashboardConfigDrawer.tsx` 756
- `src/pages/documents/DocumentTree.tsx` 741
- `src/pages/grid/views/dashboard/DashboardView.tsx` 696
- `src/pages/grid/views/ChartView.tsx` 673
- `src/pages/grid/views/dashboard/dashboardModel.ts` 670
- `src/pages/grid/views/GanttView.tsx` 664
- `src/components/Document/codeHighlight.ts` 663
- `src/pages/settings/WorkspaceSettingsContent.tsx` 614
- `src/pages/settings/TableSettingsPage.tsx` 600
- `src/pages/pipelines/PipelinesPage.tsx` 600
- `src/pages/settings/SettingsModal.tsx` 590
- `src/pages/dataFlow/DataFlowPage.tsx` 566
- `src/pages/settings/LlmConfigPanel.tsx` 564
- `src/pages/grid/gridViewBar.tsx` 557
- `src/pages/admin/AdminPanel.tsx` 546
- `src/pages/pipelines/PipelineRunDetail.tsx` 528
- `src/components/GlobalSearch.tsx` 520
- `src/pages/grid/views/chartBoard.ts` 519
- `src/pages/grid/layout/RowDetailDrawer.tsx` 519
- `src/pages/grid/views/dashboard/chart/option.ts` 513
- `src/pages/documents/DocumentImportModal.tsx` 511
- `src/pages/grid/governance/GovernanceDialog.tsx` 507

> 拆分通用的两条约束（多次拆分已验证，H28）：
> 1. **monkeypatch / mock 目标必须指向 canonical 模块**。把实现移出后，若测试仍 patch 原模块的同名属性，patch 会静默失效（seed 的 `_get_datasets_dir`、reports 的 `_run_command` / `_cjk_font_candidates` 都踩过）。
> 2. 测试使用的具名导出要在原文件 `export { ... } from '...'` 或 `__all__` 里保留（GridCell 4 个、DocumentsPage 的 `buildSeriesStats`、DocumentTree 4 个、viewOptionSchema 7 个、FieldManager 2 个、ViewConfigDialog 的 `FilterRule`/`SortRule`）。

## 二、僵尸 Alembic 迁移（4 个，需谨慎）

`forms` / `workflows` 插件源码已删除，但 4 个迁移仍在链上，会在纯迁移链库中建出 6 张没人用的表
（`forms_formdefinition`、`workflows_workflow*`、`workflows_approvalinstance/action`），随后由
`e8f9a0b1c2d3_github_issue_pr_refactor.py` 全部 drop —— 对新库净效果为零，属历史包袱。

- 涉及文件：`62817ea574fa_add_workflows_tables.py`、`b8a7c6d5e4f3_add_forms_formdefinition.py`、`c1d2e3f4a5b6_add_form_approval.py`、`d5c6a7b8e9f0_add_change_request_fields.py`
- **不能直接删文件**：迁移链是单链，删节点会断链。需改 `949b0d8ddf3f` 的 `down_revision` 为 `6399e5f0f61f`、`d5c6a7b8e9f0` 的为 `a9c0d1e2f3b4`，或改为在链尾追加 drop 迁移。
- 建议：**暂不执行**。收益（少量迁移文件）低于风险（已有部署库升级路径），除非确认无存量库依赖该链。

## 三、测试层的剩余重复

- **跨文件重复的同类 fixture**（16 个文件各自重写 `ws` + `table`，12 个文件各自重写 `owner`/`auth_owner`，7 个文件各自重写 `ws_with_auth` 家族，6 个文件各自重写 `test_session`）。可上提到 `tests/conftest.py`，但会改动大量测试文件的可见 fixture 名，属高风险 churn —— 建议按文件分批做，每批跑一次覆盖率对比。
- **e2e 与单测重叠**：`frontend/tests/e2e/critical/navigation.spec.ts:22-65`（Tab 顺序/可见性/路由）与 `MainLayout.test.tsx:138-208` 覆盖同一行为，且单测更强（还断言激活态）。e2e 独有价值的是「seed 数据下的表行数=8」等用例。可删 navigation 的 3 个重叠用例；e2e 目前 `continue-on-error: true`，删除零风险但也零收益。
- **前端测试样板未收敛**：26 个测试文件各自 `import { http, HttpResponse } from 'msw'` + `server.use(...)`；4 个文件（`api/hooks.test.tsx`、`api/hooks.placeholder.test.tsx`、`WorkspaceList.test.tsx`、`WorkspaceSettingsContent.test.tsx`）自建 Provider 栈而不用 `src/test/render-providers.tsx`。

## 四、已决策并执行：删除 `is_primary` 与 6 个伪系统字段类型

**结论（2026-10-14，用户确认「无存量库使用」）**：这些分支全部是恒假分支，已删除
（提交 `eaf2de0`，19 文件 +51/-100）。

证据链（决策时的完整依据）：

- 后端权威字段类型清单共 19 种（`tables/field_types/registry.py`）：
  text / longtext / number / float / boolean / date / datetime / select / multiselect /
  email / url / phone / percentage / timestamp / link / lookup / attachment / image / json。
  **没有** `auto_id`、`formula`、`created_time`、`updated_time`、`created_by`、`updated_by`。
- `FieldResponse`（`tables/schemas/models.py`）**没有** `is_primary` 字段；
  `grep -r is_primary src/cndb` 命中 0，6 个伪类型作为字段类型同样 0 命中。
- 关键前提：`registry.normalize_field_type` 对**未知类型原样放行**，所以这些分支只可能
  来自存量库的 `tables_datafield.field_type` 行 —— 用户确认无此依赖后即可安全删除。

删除范围：`FieldType` 联合类型中的 6 个类型名、`Field.is_primary`、`fieldTypeMeta` 的
6 条系统类型兜底、`cellValueUtils` 的只读集合（现只剩 `lookup`）、`fieldValueFormat` 的
标题字段优先、`viewOptionSchema` 的伪类型匹配与 **`includePrimary` 选项**（其唯一作用
就是回退到 is_primary 字段）、`FieldList`/`FieldManager` 的 PK 徽标与相关禁用逻辑、
`calendarUtils`/`MatrixView` 的标题回退。测试同步删 3 个前提已消失的用例、改写 2 个、
清理 10 个文件的 mock。

**保留**：`long_text` / `decimal` / `multi_select`（后端 `_FIELD_TYPE_ALIASES` 的真实别名）
与 `json`（registry 真实类型）；`created_by` / `updated_by` 作为**记录元数据**的用法
（`RowResponse` 字段与剥离元数据的解构）逐处核对后原样保留。

> 若将来确需"主键/系统列"能力，应由后端补 `is_primary` 或系统字段类型，而不是让前端空判。

## 五、配置与门禁的剩余项

- **coverage omit 盲区**：`pyproject [tool.coverage.run].omit` 排除了 `cli/main.py`、`cli/seed/**`、`gui/**`、
  `tables/routers/files.py`。其中 seed 包与 gui 共约 3000 行不参与 95% 门禁。当前 `--cov=cndb` 实测 95.46%
  （阈值 95%，余量约 0.46pp），如需提高可信度可先把 `gui/checks.py` 纳入统计。
- **`frontend/scripts/bundle-budget.json`**：三条基线的 `commit` 字段全为 `""`，与其 `_readme` 宣称的
  可追溯性不符；`assetPattern` 依赖 Rollup 自动 chunk 命名，拆包后可能失配（历次拆分后仍匹配）。
- **e2e 不在 tsconfig 项目内**：`tsconfig.app.json` 只 include `src`，`tsconfig.node.json` 只 include
  `vite.config.ts` → `pnpm typecheck` 不覆盖 `frontend/tests/e2e/**` 与 `playwright.config.ts`。
- **`pytest.ini` 的 `--dist worksteal`**：原先仅在调用方传 `-n` 时生效（Makefile / CI 都传，裸 `pytest` 串行）；
  现在 `addopts` 已带 `-n auto --maxprocesses=32`，裸 `pytest` / 编辑器集成 / 一次性 `-k` 命令同样并发
  （命令行显式 `-n <n>` / `-n 0` 仍优先）。

## 六、版本存储与对象存储评估（2026-11-26）

### 6.1 现状

`documents/services/content.py` 每版全量快照，按体积分级（本次调整后）：

| 区间 | 存储方式 | 备注 |
|---|---|---|
| ≤4KB | DB 原文内联 | 本次由 50KB 下调到 4KB，减少「长文档多版本」占用 |
| 4KB–2MB | DB 内联 `gz:` + base64 | base64 有 33% 膨胀，但读取路径已有 |
| >2MB | gzip 落 `data/docs/{doc_id}/v{n}.md.gz` | DB 只存路径 |

空保存已按 `content_hash` 去重（`update_content` 内容未变不建版本），因此增量收益只在
「大文档 + 多版本 + 小改动」场景。

### 6.2 增量版本方案对比

| 方案 | 收益 | 成本 / 风险 | 结论 |
|---|---|---|---|
| A 全量 + 压缩（现状 + 4KB 起压缩） | 零格式变更、读取最简单 | 存储随版本线性增长 | **当前采用** |
| B diff 链 + 周期基线 | 长文档多版本节省最大 | 链式重建放大随机读；删除 / 备份 / 回滚需处理链完整性；任一环损坏影响后续版本 | 暂不实施 |
| C 内容寻址去重（hash → 内容表） | 跨版本 / 跨文档重复内容只存一份；实现比链简单 | 需新表与 GC；删除引用计数；备份需重建索引 | 触发后优先评估 |

**决策**：本期不实施 B / C，先做 A（4KB 起压缩）。触发条件（任一满足再做 ADR）：

1. 任一工作区 `document_versions` 体积（`content` + 外存文件）> 2GB；
2. 单文档版本重建（`load_content` 链式 / 外存读）P95 > 200ms；
3. 备份包体积中 `document_versions` 占比 > 60% 且月增 > 20%。

满足时优先 C（无链式放大、实现简单），B 仅作为 C 无法覆盖「逐字小改」时的补充。

### 6.3 对象存储评估

- 现状：附件与原件落本地 `UPLOAD_DIR/{workspace_id}`，单机 / 桌面部署足够；`files/services.resolve_workspace_file`
  已是唯一路径解析入口。
- 引入对象存储的代价：凭据与签名 URL、网络失败重试、测试替身、备份 / 恢复跨端一致性、私有部署默认无对象存储。
- **决策**：暂不实施。触发条件：多实例共享附件目录、单工作区上传量 > 50GB、需要 CDN / 浏览器直传。
  届时以 `resolve_workspace_file` 为适配点抽 storage backend，不改业务表。

### 6.4 数据采集

当前仓库无生产库，无法实测体积分布。上线后建议统计：

```sql
-- 各工作区版本存储量（content 列近似；外存需另计目录大小）
SELECT d.workspace_id, COUNT(*) AS versions, SUM(LENGTH(v.content)) AS inline_bytes
FROM documents_documentversion v JOIN documents_document d ON d.id = v.document_id
GROUP BY d.workspace_id ORDER BY inline_bytes DESC;
```
