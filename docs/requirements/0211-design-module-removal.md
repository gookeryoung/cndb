# 需求卡片：全面移除设计模块（结构 DSL / 3D 预览），并保证已上线实例升级后正确运行

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0211（S2，需 ADR 评审）
- 来源 / 提出人：用户（2026-12-02 会话）
- 日期：2026-12-02
- 关联 ADR：`docs/adr/0211-design-module-removal.md`（Proposed）
- 前序调研：同会话已核对设计模块规模与耦合面（后端 6.6k LOC / 前端 12.0k LOC / 8 张表 / 10 份 ADR / 16 份需求卡 / 5 个串在主干链上的迁移）

## 需求原句（逐字）

> 项目的设计模块是否复杂度较高且和本项目的设计耦合不大，能否全面移除。

> 请险些S2 ADR，要全面清理和移除，同时确保已上限的能正确运行。

> 按：原文中的「险些」「已上限」按上下文理解为「编写」「已上线」；其余逐字保留。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「能否全面移除」 | 判定为**全量硬移除**：不留 design 模块开关、不留「隐藏但可恢复」的 feature flag；后端插件、前端页面、依赖、测试一并删除 | `src/cndb/plugins/design/`、`frontend/src/pages/design/`、`frontend/package.json` | `grep` 无残留引用；插件自动发现不再加载 design；前端无 `design` 路由 / 页签 / 入口 |
| C2 | 「要全面清理和移除」 | 8 张 `design_*` 表删除；**不删历史迁移文件**（迁移链不能重写），新增单条 drop 迁移；`downgrade` 重建 8 张空表结构（数据不承诺恢复） | `src/cndb/alembic/versions/`、`src/cndb/plugins/design/models.py` | 全新建库无 `design_*` 表；旧库 upgrade 后表消失；`alembic downgrade -1` 后表结构回来且应用可启动 |
| C3 | 「确保已上线的能正确运行」 | 存量兼容：① `workspaces.modules` 含 `design` 自动清洗（仅 design 的工作区回退到 `documents`）；② `workspace_type` 旧枚举映射去掉 design；③ `preferences.landing_order` 含 design 时前端 / 后端忽略未知项并补默认序；④ 未知模块值不得让读 / 写路径 400 | `src/cndb/plugins/workspaces/modules.py`、`src/cndb/plugins/accounts/services/preferences.py`、`frontend/src/utils/workspaceModules.ts` | 升级后含 design 的工作区可正常打开、可改设置；仅 design 工作区的落地页不 404、不白屏；旧偏好不报错 |
| C4 | 「确保已上线的能正确运行」 | 旧备份兼容：v1–v17 备份中的 `designs[]` / `library_refs[]` 视为**已移除模块的数据**跳过，导入不失败且返回可见提示；新备份不再写这两个键，旧程序仍可导入（旧代码按缺键容忍） | `src/cndb/plugins/workspaces/services/backup_io.py`、`workspace_backup.py` | 旧备份导入成功且给出「跳过 N 份设计」提示；新备份可被旧版本导入（不恢复设计，不报错） |
| C5 | 「全面清理」 | 所有 design 的业务接线同步摘除：工作区模块矩阵、统计 / 贡献字段、质量检查 `design` 域、CLI `design.parts` 任务与 `design-refactor` 命令、种子、帮助示例与教程、示例数据集 | `workspaces/`、`pipeline/`、`help/`、`cli/`、`examples/`、`frontend/src/pages/help/` | 相关端点 / 字段 / 命令 / 页面不再出现；无「半残契约」（字段删了前端仍读、域删了旧规则仍跑） |
| C6 | 「全面清理」 | 文档按 H8 直接删除：10 份 design ADR、16 份 design 需求卡、`docs/context/design.md` 与 `CONTEXT.md` 中 15 条设计术语；索引 / 分片 / 交叉引用重生或回填；H64 文案中的「设计」需人工确认后改写 | `docs/adr/`、`docs/requirements/`、`CONTEXT.md`、`docs/CONSTRAINTS.md`、`docs/context/` | `make adr-check` / `make check-docs` 绿；索引不再有 design 行；编号缺口按 README 约定登记 |
| C7 | 「确保已上线…正确运行」 | 前端先容缺再删字段：删除 design 页面的同一轮把 `design_count` / `designs_created` / `designs_edited` 读取改为可选，避免灰度 / 缓存旧包时崩；随后后端删除字段 | `frontend/src/api/types/`、`frontend/src/pages/workspace/`、`src/cndb/plugins/workspaces/schemas/models.py` | 后端不返回这些字段时前端不抛错；e2e / 单测覆盖缺字段渲染 |
| C8 | （过程）「S2 ADR」 | 先卡片 + ADR 评审，`Status: Proposed → Accepted` 前不得改业务代码（H5）；不变量按 H27 在评审时登记 | `docs/adr/`、`docs/CONSTRAINTS.md` | ADR 决策表无「待定」；人工评审通过 |

## 现状影响面（已核实）

| # | 受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 设计插件本体（模型 / DSL / 路由 / 版本 / 草稿 / 复用模块库 / 重构） | `src/cndb/plugins/design/`（6 592 行） | 插件自动发现，删目录即不再挂载 |
| 2 | 设计前端（列表 / 编辑器 / 结构树 / 预览 / 版本 / 模块库 / 导出） | `frontend/src/pages/design/`（12 049 行，含 5 010 行测试） | 含 `three` / `manifold-3d` / Worker / IndexedDB |
| 3 | 工作区模块枚举、默认值与派生矩阵 | `src/cndb/plugins/workspaces/models.py:83-103`、`modules.py:25-42` | `DEFAULT_WORKSPACE_MODULES` 默认含 design |
| 4 | 备份 / 恢复 / 导入 | `workspace_backup.py:725`、`workspace_restore.py:136`、`backup_io.py:569,1401` | 备份 v11–v14 顶层 `designs[]` 与 `library_refs[]` |
| 5 | 统计与贡献 | `stats_cache.py:108`、`contributions.py:27,201-245`、`workspaces/routers/workspaces.py:219,291,328`、`schemas/models.py:89,106,131,440` | 前端公共类型同改 |
| 6 | 质量检查域映射 | `src/cndb/plugins/pipeline/services/checks/registry.py:36`、`routers/workflows.py:79` | `design` 域无内置动作，仅映射与默认值 |
| 7 | 种子 / 示例 / 帮助 | `cli/seed/designs.py`、`cli/seed/paths.py:78`、`cli/seed/runner.py:186`、`help/services/{examples,assets}.py`、`help/schemas.py`、`examples/datasets/工作区-机械设计示例/` | 示例工作区仅设计，删除后需同步 demo pack |
| 8 | CLI 运维 | `cli/ops/tasks/repair.py:153,159`、`cli/ops/__init__.py`、`cli/ops/session.py` | `design.parts` 为 opt-in 任务 |
| 9 | 前端路由 / 布局 / 状态 | `App.tsx:50-52,133-141`、`MainLayout.tsx:61,353,520,677,722`、`store/auth.ts:10`、`api/index.ts:176,205` | `auth.ts` 直接 import 设计几何缓存 |
| 10 | 前端构建 / 门禁 | `vite.config.ts:253`、`bundle-budget.json:354`、`chrome81-smoke.mjs:528`、`test/pure-tests.json:26`、`THIRD_PARTY_NOTICES.md:10-13` | 删依赖后预算与冒烟需下调 / 删段 |
| 11 | 迁移链 | `alembic/versions/{z4a5b6c7d8e9,c8e2f4a6b8d0,d7e8f9a0b1c2,c1d2e3f4a5b7,3b5d7f9a1c2e}_*.py` | 5 个 design 迁移串在主干链中间，不可直接删 |
| 12 | 文档与术语 | 10 份 ADR、16 份需求卡、`docs/context/design.md`、`CONTEXT.md` 15 行、`scripts/context_split.py:38` | README 索引与生成物同步 |
| 13 | 测试面 | `tests/test_design*.py`（10 文件 / 3 912 行）、10 个 design e2e、2 个 perf e2e | 另有跨模块备份 / 模块 / 贡献测试引用设计模型 |

## 未决问题

- [x] 是否保留 design 模块作为「隐藏开关」→ 不保留：用户选择全面清理，留开关会继续背 8 张表与备份契约。
- [x] 存量设计数据如何处置 → 随迁移删除，不可逆；发布说明要求升级前导出备份（旧版本可恢复）。
- [x] 仅 design 的工作区升级后落到哪 → `documents`（内容型、只读风险最低）；替代方案「tables + documents」会凭空打开数据表入口，否决。
- [x] 旧备份是否继续接受 → 接受 v1–v17，跳过 design 键并提示；不升级备份版本号，保证新备份可被旧程序读取。
- [x] 是否删除历史迁移文件 → 不删，新增 drop 迁移；否则现存库 `alembic_version` 找不到 revision。
- [x] H64 中的「设计」是否改写 → 是，但属 H 条目修改，须人工确认后随 P2 执行。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-02：「要全面清理和移除，同时确保已上线的能正确运行」）
