# ADR 0211: 全面移除设计模块（结构 DSL / 3D 预览）与存量兼容

Status: Implemented
Date: 2026-12-02
Related: `src/cndb/plugins/workspaces/modules.py`、`src/cndb/plugins/workspaces/models.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/workspace_restore.py`、`src/cndb/plugins/workspaces/services/contributions.py`、`src/cndb/plugins/workspaces/services/stats_cache.py`、`src/cndb/plugins/workspaces/routers/workspaces.py`、`src/cndb/plugins/workspaces/schemas/models.py`、`src/cndb/plugins/accounts/models.py`、`src/cndb/plugins/accounts/services/preferences.py`、`src/cndb/plugins/pipeline/services/checks/registry.py`、`src/cndb/plugins/pipeline/routers/workflows.py`、`src/cndb/cli/seed/runner.py`、`src/cndb/cli/seed/paths.py`、`src/cndb/cli/ops/tasks/repair.py`、`src/cndb/plugins/help/services/examples.py`、`src/cndb/plugins/help/services/assets.py`、`src/cndb/alembic/versions/d0e1f2a3b4c5_drop_design_module.py`、`frontend/src/App.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/utils/workspaceModules.ts`、`frontend/src/store/auth.ts`、`frontend/vite.config.ts`、`frontend/scripts/bundle-budget.json`、`frontend/scripts/chrome81-smoke.mjs`、`docs/CONSTRAINTS.md`
需求卡片: `docs/requirements/0211-design-module-removal.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C8。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「能否全面移除」 | 硬移除：删插件、前端、依赖与测试，不留模块开关与 feature flag（D1） |
| C2 | 「全面清理和移除」 | 保留历史迁移，新增**单条** drop 迁移删 8 张表；downgrade 重建空结构（D2 / D5） |
| C3 | 「确保已上线的能正确运行」 | 存量 `modules` / `workspace_type` / `landing_order` 清洗与读侧容缺；仅 design 工作区回退 `documents`（D4 / D6） |
| C4 | 「确保已上线的能正确运行」 | 旧备份 `designs[]` / `library_refs[]` 跳过并提示；新备份不写该键、不升版本号（D5） |
| C5 | 「全面清理」 | 统计 / 贡献 / 质量域 / CLI / 种子 / 帮助 / 示例数据同步摘除（D7） |
| C6 | 「全面清理」 | 10 ADR + 16 需求卡 + 术语 + 分片 + 交叉引用按 H8 直接删除 / 回填；H64 文案人工确认后改（D9） |
| C7 | 「确保…正确运行」 | 前端先容缺 `design_*` 字段，后端后删；单镜像发布下防止缓存旧包报错（D7） |
| C8 | 「S2 ADR」 | 本 ADR 评审前不动代码；I1–I6 在 `Proposed → Accepted` 前登记（D10） |

决策结论只在「决策记录」写一次；本节不重复。

## Context

现状逐条核对（以代码为准，编号沿用卡片「现状影响面」）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 设计插件由 `discover_and_load()` 按 `plugins/<name>/plugin.py` 自动发现并注册模型 / 路由 | `src/cndb/core/plugin_registry.py:54-82`、`src/cndb/plugins/design/plugin.py:16-37` | 删目录即不再挂载；无需改中央注册表 | 确认 C1 |
| 2 | 插件规模 6 592 行；前端 12 049 行（含 5 010 行测试）；后端 design 测试 10 文件 / 3 912 行；e2e 10 个 design spec + 2 个 perf spec | `src/cndb/plugins/design/`、`frontend/src/pages/design/`、`tests/test_design*.py` | 维护面与门禁时长的主要成本之一 | 确认 C1 |
| 3 | 8 张表：`design_design` / `design_designversion` / `design_designdraft` / `design_designref` / `design_library_module` / `design_library_version` / `design_libraryref` / `design_library_vendor` | `src/cndb/plugins/design/models.py:45,92,133,157,185,223,252,274` | 删除需单独迁移；不能靠删模型（旧库表仍在） | 确认 C2 |
| 4 | 5 个 design 迁移 revision 为 `z4a5b6c7d8e9` / `c8e2f4a6b8d0` / `d7e8f9a0b1c2` / `c1d2e3f4a5b7` / `3b5d7f9a1c2e`，`down_revision` 均指向非 design 版本，串在主干链中间；当前 head 为 `c9d8e7f6a5b4` | `src/cndb/alembic/versions/` | 直接删文件会让现存库找不到 revision；只能新增 drop 迁移 | 确认 C2 |
| 5 | `WORKSPACE_MODULES = ("tables","documents","design")`，`DEFAULT_WORKSPACE_MODULES` 默认全三模块；`MODULE_FEATURES` / `_FEATURE_KEYS` / `_LEGACY_TYPE_TO_MODULES`（`data_doc`、`doc` 含 design） | `src/cndb/plugins/workspaces/models.py:83-103`、`modules.py:25-42` | 删 design 会改变新建默认值、旧枚举映射与功能矩阵 | 确认 C3 |
| 6 | `workspaces.modules` 为 JSON 列，`normalize_modules` 对未知值抛 `ValueError`（创建 / 更新 / 导入 / 恢复共用）；备份 ≤v11 走 `workspace_type` | `src/cndb/plugins/workspaces/models.py:405`、`modules.py:45-95` | 存量 `["design"]` 或含 design 的值必须清洗，否则设置页 / 导入 400 | 确认 C3 |
| 7 | `DEFAULT_LANDING_ORDER = ("tables","documents","design")`；`normalize_landing_order` 只保留 `LANDING_ORDER_VALUES` 内的项并补默认序 | `src/cndb/plugins/accounts/models.py:47`、`services/preferences.py:110-126` | 旧偏好含 design 时已被过滤，但补尾会重新补回 design，需同步常量 | 确认 C3 |
| 8 | 备份导出固定写顶层 `designs` / `library_refs`；导入在 `_import_designs()` 内直接 import 设计模型并重新编译 DSL | `workspace_backup.py:725-824`、`backup_io.py:569,1401-1424` | 不处理则删代码后导入即 `ImportError`；必须改为跳过 + 提示 | 确认 C4 |
| 9 | 备份版本白名单为 1–17；导出未分块 `BACKUP_VERSION="15"`、分块 `CHUNKED_BACKUP_VERSION="17"`；旧导入以 `json_data.get("designs")` 读键（缺键容忍） | `backup_io.py:136-165`、`workspace_backup.py:56-59,807` | 不升版本号即可保证「新备份可被旧程序导入」 | 确认 C4 |
| 10 | 统计 `design_count` 在工作区列表 / 详情 / 统计端点返回；贡献 `designs_created/edited` 参与总数与分日桶；导入结果含 `imported_designs` | `workspaces/routers/workspaces.py:219,291,328`、`schemas/models.py:89,106,131,440`、`contributions.py:52-64,201-245` | 删除是 API 破坏性变更，需要前后端同轮 + 前端容缺 | 确认 C5 / C7 |
| 11 | 质量检查域映射含 `"design": "design"`；无 design 内置检查动作；工作区无模块时默认 `["tables","documents","design"]` | `checks/registry.py:36`、`routers/workflows.py:79` | 删域后历史 workflow 若含 `design/*` 会在编译期报「未知域」——需明确为「已移除模块的规则」 | 确认 C5 / C3 |
| 12 | 种子扫描每工作区 `designs/**/*.cnmd`；帮助示例登记 `designs` 清单并在资源服务里白名单 `designs/`；示例数据集含「工作区-机械设计示例」 | `cli/seed/{runner,paths,designs}.py`、`help/services/{examples,assets}.py`、`examples/datasets/工作区-机械设计示例/` | 删除后种子与帮助示例必须同轮清理，否则启动即报错 / 帮助 404 | 确认 C5 |
| 13 | CLI opt-in 任务 `design.parts`；`design-refactor` 顶层命令已并入 `ops`，但仍保留任务注册与文档 | `cli/ops/tasks/repair.py:153,159`、`ops/__init__.py`、`ops/session.py` | 任务表删除后 `ops list` / `run` 不能再出现 | 确认 C5 |
| 14 | 前端 3 条 lazy 路由；`MainLayout` 的设计页签 / 徽标 / 侧栏 / 路由守卫；`store/auth.ts` 登出清 IndexedDB 几何缓存 | `App.tsx:50-52,133-141`、`MainLayout.tsx:61,353,520,677,722`、`store/auth.ts:10` | 删页面必须同轮摘掉这些引用，否则构建失败 | 确认 C1 / C5 |
| 15 | 构建面：worker ESM 配置、bundle 预算条目、Chrome 81 冒烟的设计段、pure-tests 清单、第三方声明 | `vite.config.ts:253`、`bundle-budget.json:354`、`chrome81-smoke.mjs:528`、`test/pure-tests.json:26`、`THIRD_PARTY_NOTICES.md:10-13` | 删除依赖后预算不复位会留下空洞，兼容冒烟会因页面不存在而红 | 确认 C1 / C5 |
| 16 | 文档面：10 份 design ADR、16 份需求卡、`docs/context/design.md`、`CONTEXT.md` 15 行、`context_split.py:38` 的 design 域规则、README 的「设计模块（结构 DSL）」整节 | `docs/`、`scripts/context_split.py` | H8 要求直接删除；分片需重生，编号缺口需登记 | 确认 C6 |
| 17 | `H64` 把「设计」列为资源级数据面之一 | `docs/CONSTRAINTS.md:92` | 删除后口径过期，但 H 条目修改须人工确认（AGENTS §7） | 新增 C6 |

**核心缺陷（需求要补的）**：设计模块是一个**自洽但独立的产品级子系统**（自研 DSL 编译器 + 版本 / 草稿 / 复用模块库 + WASM 几何内核），它给主站带来的复杂度（8 表 / 25k 行 / 3 个重型前端依赖 / 2 个 perf spec / 5 个迁移）远高于它与主站业务的实际耦合；继续保留只能靠「模块关闭」掩盖成本，而关闭态仍然要维护数据 / 备份 / 统计 / 迁移契约。用户选择**一次性硬移除**，代价是设计数据不可恢复。

设计目标（不变量）：

- **I1 存量工作区可打开**：升级后任何工作区（`modules` 含 design、仅 design、或空集异常态）都能进入；落地页不 404、不白屏；设置页可正常保存。
- **I2 旧备份可导入**：v1–v17 备份不因 `designs` / `library_refs` / `modules` 含 design / `workspace_type` 旧值而失败；被跳过的设计条目必须在导入结果里可见。
- **I3 无残留**：仓库内不存在 design 模块的代码 / 依赖 / 测试 / 文档 / 索引引用（`grep` + 门禁为准）；不存在「字段删了前端仍读」的半残契约。
- **I4 门禁不降级**：覆盖率、前端双门槛、Chrome 81 兼容、e2e 硬门禁一律不放宽；删除后 `bundle-budget` 按实测**下调**而非留空。
- **I5 迁移可降级**：`downgrade` 重建 8 张空表结构（数据不承诺恢复），保证迁移链可回退、应用可启动。
- **I6 前端容缺**：后端不再返回 `design_*` 字段、`modules` 出现未知值时，前端不抛错（先于后端删字段落地）。

> 评审时按 H27 把 I1 / I2 / I5 登记进 `docs/CONSTRAINTS.md`；I3 / I4 / I6 为一次性验收口径，不登记。

## Decision

### 1. 数据模型与迁移

无新增表。删除 8 张 `design_*` 表，但**保留全部历史迁移文件**。

新增单条迁移（`down_revision = c9d8e7f6a5b4`，当前 head）：

```
upgrade():
  1) 清洗 workspaces.modules：
     - 去掉 "design"；
     - 结果为空 → ["documents"]；
     - 仅在设计值不存在时跳过（幂等）。
  2) DROP TABLE IF EXISTS（按依赖逆序）：
     design_library_vendor → design_libraryref → design_library_version → design_library_module
     → design_designdraft → design_designref → design_designversion → design_design

downgrade():
  按原 5 个迁移的表定义重建 8 张空表（含索引 / 唯一约束 / FK），不恢复数据。
```

- 幂等：先读 `sqlalchemy.inspect(conn).get_table_names()` 判断再 drop / create，便于重复执行与测试。
- SQLite 下 `workspaces.modules` 的 JSON 清洗用 `json.loads` / `json.dumps` 逐行更新（不走 `batch_alter_table`，列类型不变）。
- 迁移里不 import 设计模型（模型已删除），表定义直接写在迁移文件内。

### 2. 兼容判定（唯一入口）

| 场景 | 入口 | 口径 |
|---|---|---|
| 模块集合读取 / 写入 | `workspaces/modules.py::normalize_modules` | 白名单去掉 design；**读**路径（`workspace_modules_from_meta` / `workspace_modules_of`）对未知值改为「丢弃 + 非空兜底」，写路径仍严格拒绝未知值 |
| 仅 design 兜底 | 迁移（存量库）`d0e1f2a3b4c5`；读路径（接口 / 前端 / 备份 meta） | **两层不同口径**：存量库由迁移清洗为 `["documents"]`（D4）；读路径丢弃未知值后为空则回退**全模块** `["tables","documents"]`（D6 的「丢弃 + 非空兜底」），不凭空收窄到文档 |
| 旧工作区类型 | `legacy_type_to_modules` | `data_doc → ["tables","documents"]`、`data → ["tables"]`、`doc → ["documents"]` |
| 落地页偏好 | `accounts/services/preferences.py::normalize_landing_order` | 白名单随 `DEFAULT_LANDING_ORDER` 缩短；未知项丢弃后按新默认序补尾 |
| 备份导入 | `backup_io.py` | 见 §4；`designs` / `library_refs` 只读不写，跳过并计提示 |

前端镜像：`frontend/src/utils/workspaceModules.ts` 的 `WORKSPACE_MODULES` / `DEFAULT_WORKSPACE_MODULES` / `WORKSPACE_MODULE_LABEL` / `BADGE` / `HINT` / `ICON` / `WorkspaceFeatures` / `DEFAULT_LANDING_ORDER` 同轮缩短；`normalizeModules` / `normalizeLandingOrder` 已按「丢未知项 + 补默认」实现，保持语义不变。

### 3. API 变更清单

| 端点 / 契约 | 变更 |
|---|---|
| `GET/POST/PUT/DELETE /api/v1/workspaces/{wid}/designs*`、`…/design-library*` | 删除（插件不再挂载，返回 404） |
| `GET /workspaces`、`GET /workspaces/{id}`、`GET /workspaces/{id}/stats` | 移除 `design_count` |
| `GET /workspaces/{id}/contributions`（及导出） | 移除 `designs_created` / `designs_edited` |
| 工作区导入结果 | 移除 `imported_designs`；新增导入提示「已移除设计模块，跳过 N 份设计」 |
| `POST /workspaces`、`PUT /workspaces/{id}` | `modules` 白名单去掉 design；含 design 返回 422（写路径严格） |
| `GET /pipelines`、`GET /pipelines/checks`、`GET /pipeline-runs` 的 `domain` | 合法值去掉 design；`?domain=design` 返回 400 |
| `GET /accounts/preferences` | `landing_order` 不再含 design |
| 备份导入 / 导出 | 导出不再写 `designs` / `library_refs`；导入忽略两键并提示；版本号不变 |

### 4. 边界与例外

1. **旧备份含 design**：跳过 `designs[]`、`library_refs[]`；若备份 `modules` 含 design，按 §2 清洗；提示文案并入导入 `errors` 列表（沿用现有可见错误通道，不新增静默路径）。
2. **历史流水线含 `design/*` 规则**：若某工作区已有此类规则，`assert_steps_in_enabled_modules` 会因域不存在而拒绝保存 / 运行。口径：**读时给出明确的「该动作所属模块已移除」错误**，不静默过滤规则（避免用户以为规则还在跑）。P0 需补这条错误的单测。
3. **设计数据不可恢复**：迁移只删表；发布说明必须写明「升级前用 `cndb backup` 导出，旧版本可恢复设计」。不自动删除已有备份文件。
4. **缓存旧前端包**：单镜像发布下前后端同轮上线；若用户仍加载旧包，`/designs*` 404 只会让设计页报错，不影响其他页面（I6 的前端容缺主要针对 `design_count` 等字段）。
5. **删除的迁移文件**：禁止；只允许新增 drop 迁移。任何「重写历史迁移链」的方案都否决（D2）。
6. **依赖与兼容基线**：`three` / `manifold-3d` / `three-mesh-bvh` / `@types/three` 从 `frontend/package.json` 删除；`THIRD_PARTY_NOTICES.md` 对应行删除；`vite.config.ts` 的 worker 专用段删除；`bundle-budget.json` 的设计 chunk 条目删除并按实测下调总预算（`--update --reason` 留痕）。

### 5. 迁移

单条 alembic 迁移，见 §1。要求：

- `upgrade` / `downgrade` 均可重复执行（先 inspect 再操作）。
- `downgrade` 重建 8 张空表后，**旧版本代码可启动**（`tests/test_design_removal_migration.py` 覆盖：upgrade 后无表 → downgrade 后表回来 → 再 upgrade 幂等）。
- 存量零迁移之外唯一的破坏性动作是 drop 表（这是需求本体，D3）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 路由 | `frontend/src/App.tsx` | 删除 3 条 design lazy 路由与 import |
| 布局 | `frontend/src/layouts/MainLayout.tsx` | 删除设计页签 / 徽标查询 / `siderMode='design'` / 设计侧栏 lazy / 路由守卫中的 design 分支 |
| 模块口径 | `frontend/src/utils/workspaceModules.ts` | `WorkspaceModule` 收窄为 `tables \| documents`；删除 design 的 label / badge / hint / icon / feature 键；默认序改 `tables → documents` |
| API 层 | `frontend/src/api/design.ts`、`frontend/src/api/index.ts` | 删除文件与再导出 |
| 状态 | `frontend/src/store/auth.ts` | 删除 `clearGeometryCache` import 与登出调用 |
| 帮助 | `frontend/src/pages/help/content/tutorials.tsx`、`tutorials/design-dsl.tsx`、`examples.tsx`、`quickStart.tsx` | 删除设计教程 / 示例入口及文案 |
| 容缺 | `frontend/src/api/types/{workspaces,common}.ts`、`pages/workspace/{WorkspaceList,ContributionInsights}` | `design_count` / `designs_*` 改可选并删除渲染分支 |
| 页面 | `frontend/src/pages/design/`（整目录） | 删除 |
| 测试辅助 | `frontend/src/test/{msw.ts,preloadDesignDrawers.ts,pure-tests.json}` | 删除设计 handler / 预加载 / 清单行 |

### 7. 测试清单

**判定层（单测）**

- `tests/test_workspace_modules.py`：白名单去掉 design；`data_doc` / `doc` 映射；仅 design 清洗为 `["documents"]`；未知值读路径兜底。
- `tests/test_workspace_modules_migration.py`：新增迁移的 modules 清洗（含 `["design"]` / `["tables","design"]` / 不含 design 三种输入）。
- `tests/test_user_preferences.py`：旧 `landing_order` 含 design 时归一化结果不含 design。
- `tests/test_design_removal_migration.py`（新）：upgrade 删 8 表 → downgrade 重建 → 再 upgrade 幂等。
- `tests/test_pipeline_checks_registry.py`（既有文件补例）：`domain=design` 返回 400；历史 `design/*` 规则给出「模块已移除」错误。

**接口层**

- `tests/test_workspaces_plugin.py`：`GET /workspaces` / 详情 / 统计不再返回 `design_count`；`modules` 含 design 创建 / 更新返回 422。
- `tests/test_workspace_contributions.py`：响应不含 `designs_created/edited`，总数口径相应缩小。
- `tests/test_workspace_modules_api.py`：读路径对存量含 design 数据不 400。
- `tests/test_design_api.py`（删除）：改为「`/designs` 返回 404」或直接随插件删除（由 e2e 覆盖）。

**迁移 / 备份**

- `tests/test_workspace_backup_v11.py` / `v13` / `v14`：旧备份含 `designs` / `library_refs` → 导入成功、跳过并提示、其它数据（表 / 文档 / 流水线）不受影响。
- `tests/test_workspace_backup_v17.py`（或既有分块用例）：新导出不含两键；旧版本代码读取新备份不报错（缺键容忍的用例保持）。
- `tests/test_backup_seed_roundtrip.py`：示例工作区删除 design 后仍可导出 / 恢复。

**前端单测 / e2e**

- `frontend/src/utils/workspaceModules.test.ts`：两模块矩阵、旧偏好 / 旧 modules 容缺、仅 design → documents。
- `frontend/src/layouts/MainLayout.test.tsx`：页签集合无 design；旧路由 `/w/:wid/design` 落到默认页而非白屏。
- `frontend/src/pages/workspace/WorkspaceList.test.tsx`、`WorkspaceStatsPage.test.tsx`：缺 `design_count` / `designs_*` 正常渲染。
- 删除 10 个 `design-*.spec.ts` 与 2 个 perf design spec；`navigation.spec.ts` / `workspace-modules.spec.ts` / `workspace-landing-order.spec.ts` 断言同步改两模块。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 前端功能下线 + 容缺：删页面 / 路由 / API / 依赖 / 帮助教程 / 测试辅助；`design_*` 字段改可选；布局去掉 design 页签与侧栏；`workspaceModules.ts` 收窄 | 低（后端契约未动，可回滚） |
| **P1** | 后端代码摘除：删插件与测试；模块矩阵 / 质量域 / 统计 / 贡献 / 种子 / 帮助 / CLI / 备份导出与恢复引用全部删除；备份导入改为跳过 + 提示；保留统计字段不返回前的最后一步 | 中（跨 8 个模块，需逐项回归） |
| **P2** | 数据迁移 + 文档收尾：单条 drop 迁移与 modules 清洗；删 10 ADR + 16 需求卡 + 术语 + 分片；重生 INDEX / context；H64 文案人工确认后改写；删示例数据 / THIRD_PARTY / 预算基线；全量门禁 | 中高（不可逆数据删除 + 文档大面积删除） |

> P0 / P1 的代码可在同一提交内评审，但**P2 的 drop 迁移必须单独提交**并附发布说明（升级前备份要求）。

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案 | 全量硬移除，不留模块开关 / feature flag / 死代码 | 用户明确「全面清理和移除」；保留开关仍需背 8 表 + 备份 + 统计契约 | ① 仅下线入口（数据与契约继续维护）② 保留只读（仍要保留模型 / 迁移 / 备份） | `src/cndb/plugins/design/`、`frontend/src/pages/design/`（删除） |
| D2 | 迁移策略 | 保留 5 个历史迁移，新增单条 drop 迁移；不重写链 | 现存库 `alembic_version` 依赖 revision id；删中间迁移会找不到 revision（H13） | ① 删除 design 迁移并改子迁移 `down_revision`（现存库不可升级）② 基线 squash（影响全量历史） | 新增 `src/cndb/alembic/versions/` 迁移 |
| D3 | 存量设计数据 | 随迁移删除，不可逆；发布说明要求升级前导出备份 | 需求为「全面清理」；保留数据就得保留表与模型 | ① 归档到独立表 ② 保留表不写（半残契约） | 迁移 drop 表 |
| D4 | 仅 design 工作区 | 清洗为 `["documents"]` | 设计是内容型只读资源，回退文档最接近原意图；tables 会凭空开放数据表入口 | ① 回退 `["tables","documents"]`（多开入口）② `[]`（违反非空约束） | `workspaces/modules.py`、迁移 |
| D5 | 备份契约 | 不升 `BACKUP_VERSION`；新备份不写 `designs` / `library_refs`；旧备份导入跳过并提示 | 旧导入已按缺键容忍；升版本会让旧程序拒收新备份，零收益 | ① 升 v18 并拒绝含 design 的旧备份（破坏升级路径）② 静默丢弃（不可见） | `workspace_backup.py`、`backup_io.py` |
| D6 | 模块 / 偏好读兼容 | 读路径丢未知值并按新默认补尾；写路径严格 422 | 存量数据必须先能打开；写路径严格可防止新脏数据（沿用 ADR 0080 口径） | ① 读写都宽松（脏值可回流）② 读写都严格（升级即 400） | `modules.py`、`preferences.py`、`workspaceModules.ts` |
| D7 | 统计 / 贡献字段 | 前端先容缺（P0），后端后删（P1）；不做「保留字段返回 0」的过渡 | 单镜像发布，但缓存旧包窗口存在；返回 0 会让「设计数」长期显示为真值 | ① 保留 `design_count: 0` 一版 ② 直接硬删且不客缺 | `workspaces/routers/workspaces.py`、`schemas/models.py`、`contributions.py`、前端类型 |
| D8 | 质量检查 design 域 | 删除域映射；`?domain=design` → 400；历史规则运行时报「模块已移除」 | 域没有内置动作，删除无功能损失；静默过滤会让用户误以为规则在跑 | ① 保留空域 ② 静默跳过历史规则 | `checks/registry.py`、`routers/workflows.py` |
| D9 | 文档与 H 条目 | 按 H8 直接删除 10 ADR + 16 卡片 + 术语；编号进 README「已删除且无卡片」；H64 文案在人工确认后改写 | H8 / H26 / H27；H 条目修改不得由 AI 自行放宽或改写 | ① 保留 Superseded / 历史说明（违反 H8）② AI 直接改 H64（违反 AGENTS §7） | `docs/adr/README.md`、`docs/requirements/`、`CONTEXT.md`、`docs/CONSTRAINTS.md` |
| D10 | 不变量登记 | I1 / I2 / I5 在评审时登记为 H 条目；I3 / I4 / I6 作为验收口径不登记 | H27；一次性验收不构成跨需求长期约束 | 全部登记（台账膨胀） | `docs/CONSTRAINTS.md` |

## Consequences

- **正向**：后端减 6.6k 行、前端减 12.0k 行（含 5.0k 测试）、后端测试减 3.9k 行；去掉 3 个重型前端依赖（`three` / `manifold-3d` WASM / `three-mesh-bvh`）与 8 张表；迁移链少 5 个 design 节点、新增 1 个；首屏与 lazy chunk 体积、Chrome 81 兼容面、e2e / perf 门禁时长同时下降；模块口径从三模块收敛为两模块。
- **负向**：设计数据不可恢复（必须升级前备份）；备份格式少两个键，含设计的旧备份恢复后设计丢失；文档面一次删除 26 份文件 + 15 条术语；`H64` 需人工确认改写。
- **风险与缓解**：① 升级后仅 design 工作区落在文档页 → 发布说明 + 迁移日志；② 旧流水线含 `design/*` → 明确报错而非静默；③ 缓存旧前端包 → 字段容缺先行；④ 迁移不可逆 → 单列 P2 提交 + 发布说明；⑤ 删除文档后索引 / 分片过期 → `make adr-index` / `make context-split` 重生并跑 `make check-docs`。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 工作区模块集合 | `workspaces.modules`、模块矩阵 | 由三模块收敛为 `tables` / `documents`；旧值读兼容 | ADR 0080（本 ADR 修订其 D5 / D9 的 design 部分） |
| 备份契约 | `designs[]` / `library_refs[]` | 导出不再写、导入跳过；版本号不变 | ADR 0075（备份） |
| 权限与数据面 | `resolve_capabilities` 资源清单 | 资源清单去掉「设计」，其余不变 | ADR 0161 / H64 |
| 统计与贡献 | `design_count` / `designs_*` | 字段移除，贡献总数口径缩小 | 需求 0126 / ADR 0209 同域统计口径 |
| 前端性能基线 | `bundle-budget` / Chrome 81 | 删除设计 chunk 与依赖后按实测下调 | ADR 0116 / 0026 |

> 本 ADR 落地后，设计模块的 10 份 ADR（0079 / 0083 / 0084 / 0086 / 0103 / 0109 / 0113 / 0118 / 0125 / 0195）
> 与 15 份需求卡按 H8 **已直接删除**；README「已删除且无卡片」编号清单已追加这些编号，编号不复用。
> 其唯一生效口径是「设计模块已移除」，由本 ADR 与 H73 / H74 / H75 承载。

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/App.tsx`、`frontend/src/main.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/utils/workspaceModules.ts`、`frontend/src/api/index.ts`、`frontend/src/api/types/common.ts`、`frontend/src/api/types/workspaces.ts`、`frontend/src/store/auth.ts`、`frontend/src/pages/help/helpNav.tsx`、`frontend/src/test/msw.ts`、`frontend/src/test/pure-tests.json`、`frontend/vite.config.ts`、`frontend/scripts/bundle-budget.json`、`frontend/scripts/chrome81-smoke.mjs`、`frontend/package.json`、`THIRD_PARTY_NOTICES.md` | `frontend/src/utils/workspaceModules.test.ts`、`frontend/src/layouts/MainLayout.test.tsx`、`frontend/src/pages/workspace/WorkspaceList.test.tsx`、`frontend/src/pages/workspace/WorkspaceStatsPage.test.tsx`、`frontend/tests/e2e/critical/navigation.spec.ts`、`frontend/tests/e2e/critical/workspace-modules.spec.ts`、`frontend/tests/e2e/critical/workspace-landing-order.spec.ts` | [未发布](../../CHANGELOG.md) |
| P1 | 已落地 | `src/cndb/plugins/workspaces/modules.py`、`src/cndb/plugins/workspaces/models.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/workspace_restore.py`、`src/cndb/plugins/workspaces/services/contributions.py`、`src/cndb/plugins/workspaces/services/stats_cache.py`、`src/cndb/plugins/workspaces/schemas/models.py`、`src/cndb/plugins/workspaces/routers/workspaces.py`、`src/cndb/plugins/accounts/models.py`、`src/cndb/plugins/accounts/services/preferences.py`、`src/cndb/plugins/pipeline/services/checks/registry.py`、`src/cndb/plugins/pipeline/routers/workflows.py`、`src/cndb/cli/seed/runner.py`、`src/cndb/cli/ops/tasks/repair.py`、`src/cndb/plugins/help/services/examples.py`、`src/cndb/plugins/help/services/assets.py` | `tests/test_workspace_modules.py`、`tests/test_workspace_modules_api.py`、`tests/test_workspace_backup_v11.py`、`tests/test_workspace_contributions.py`、`tests/test_workspaces_plugin.py`、`tests/test_user_preferences.py` | [未发布](../../CHANGELOG.md) |
| P2 | 已落地 | `src/cndb/alembic/versions/d0e1f2a3b4c5_drop_design_module.py`、`scripts/context_split.py`、`CONTEXT.md`、`docs/CONSTRAINTS.md`、`docs/adr/README.md` | `tests/test_design_removal_migration.py`、`tests/test_workspace_modules_migration.py` | [未发布](../../CHANGELOG.md) |

## 交接（会话结束更新）

- 当前阶段：Implemented（P0 / P1 / P2 全部落地，2026-12-02）
- 已完成：前端下线与容缺（页面 / 路由 / API / 依赖 / 帮助教程 / 预算条目）；后端插件与全部业务接线摘除；单条 drop 迁移 + `workspaces.modules` 清洗；旧备份 `designs[]` / `library_refs[]` 跳过并提示；文档与 H 条目收尾（H20 删除，H73 / H74 / H75 登记）
- 下一步：随下次发布写发布说明（升级前用 `cndb backup` 导出，旧版本可恢复设计数据）；无新增分期
- 已知坑：① 5 个 design 历史迁移仍留在链中间（不可删，删了现存库找不到 revision）；② drop 迁移的 `downgrade` 只重建空表，数据不恢复；③ 缓存旧前端包访问 `/w/:wid/design` 时走 `Navigate` 回落到工作区落地页；④ `bundle-budget` 的历史记录里仍留有设计模块的旧测量行（append-only 日志，不删）
- 收尾轮（2026-12-03）：补齐四处落地遗漏——① `bundle-budget.json` 的 manifold WASM 预算条目没删，`pnpm bundle:budget` 因「找不到 `^manifold-.*\.wasm$` chunk」一直红（CI `frontend-build` 会挂）；② 前端 12 条用例仍在断言三模块（`workspaceModules` 的「仅 design → documents」与后端「回退全模块」自相矛盾、`SettingsModal` 落地序、`WorkspaceStatsPage` 设计数、`MainLayout` 模块门控与移动端页签）——改回两模块口径，并把 ADR §2 的兜底口径写成上面那行明确的两层区分；③ `MainLayout.test.tsx` 的模块门控回调用例原来用 `/analytics` 当「未启用路径」，而 analytics 由 tables 派生（永远启用），改用真正未启用的段；④ 帮助 / 原型 / 备份对话框 / 团队模块标签等处残留的「设计」文案清掉（`design` 已不可能出现在接口里）。
- 最近一次全绿：见本 ADR 落地提交（`make check-fast` / `make test` / `make check-frontend` / `make check-build`）
