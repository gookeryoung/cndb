# 需求卡片：流程图模板改为正式 BPMN 模板（Excalidraw 仅用于白板）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0215（S2，方案见 `docs/adr/0215-bpmn-template-library.md`）
- 来源 / 提出人：用户
- 日期：2026-12-04
- 关联 ADR：`docs/adr/0215-bpmn-template-library.md`（Proposed，待评审）

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 把基于 exlrdraw 白板的模板改造为更正式的基于 bnmp 的模板。exlrdraw 仅用于白板。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「把基于 exlrdraw 白板的模板改造为更正式的基于 bnmp 的模板」 | 现有白板内置库里**语义是流程图 / 泳道**的两套模板（`builtin:flowchart`、`builtin:swimlane`）改为 **BPMN 2.0 模板**：正文为合法 BPMN XML，必须带 `bpmndi:BPMNDiagram`（能直接进查看器 / 编辑器，见 ADR 0214 P1 的 `ensureBpmnDiagram` 口径），含事件 / 任务 / 网关 / 连线等正式语义；泳道用 `collaboration` + `participant` + `lane` 表达，而不是画三条线 | `src/cndb/plugins/documents/services/bpmn/`（新增内置库模块）、`frontend/src/pages/documents/`（面板） | 后端单测：每套模板过 `validate_diagram()` 且含 `BPMNDiagram`；e2e：用来新建的文档可直接渲染 |
| C2 | 同上 | 新增**只读内置库**「流程图模板」：分类 → 模板两级、代码常量、不入库、无写端点、无迁移、不进备份；引用 `builtin:<key>`，key 与内容模板 / 导出模板 / 白板模板三套 key 集合**无交集**（守卫测试） | 新增 `services/bpmn_builtins.py`、`routers/bpmn_templates.py` | 接口层：`{categories:[…]}` 结构与排序；key 不交集守卫 |
| C3 | 同上 | 入口与服务面：`GET /api/v1/workspaces/{wid}/document-bpmn-templates/builtin`（成员可读，复用 `templates_common.require_member`）；模板页新增分区 `?kind=bpmn`「流程图模板」，工作区文档页签同步；文档「新建」菜单增加「从模板新建流程图」；用它新建得到 `content_type=bpmn` 的文档（沿用既有 `create_document` 契约，不改白名单） | `frontend/src/pages/documents/DocumentTemplatesPage.tsx`、新增 `BpmnTemplatePanel.tsx`、`frontend/src/api/bpmnTemplates.ts`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/pages/documents/DocumentsPage.tsx` | 前端单测：面板调 `documentsApi.create` 时 `content_type=bpmn`；e2e：菜单 → 模板页 → 新建 → 渲染 |
| C4 | 「exlrdraw 仅用于白板」 | 白板内置库只保留**白板专属**模板（`architecture` 系统架构图、`timeline` 时间线）；被移除的 `flowchart` / `swimlane` key 不复用，模板页 / 帮助文档 / `USER_DOC_MAP.md` 中「白板模板含流程图 / 泳道」的表述同步更正；`scene` 体裁本身、白板编辑器、导入导出、白板模板只读端点均不变 | `services/scene_builtins.py`、`docs/help`（帮助内容）、`docs/USER_DOC_MAP.md` | 单测：白板库 key 集合 = {architecture, timeline}；文档检索无「白板流程模板」旧表述 |
| C5 | 同上 | 不做自定义流程图模板（无表 / 无 CRUD / 无副本 / 无备份字段）；模板集首批 15 套（`approval`、`order-to-cash`、`leave-request`、`purchase-approval`、`incident-escalation`、`swimlane`、`feature-delivery`、`bug-triage`、`release-rollback`、`onboarding`、`expense-reimbursement`、`vendor-onboarding`、`customer-support`、`contract-review`、`document-issue`），分 6 个分类，后续新增模板只加常量与测试，不改契约 | 同 C2 模块 | 结构测试：内置库仅暴露只读端点 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 白板内置模板只有 4 套，其中 2 套是流程图语义 | `src/cndb/plugins/documents/services/scene_builtins.py:247`（`flowchart:252`、`swimlane:280`） | 流程图用 Excalidraw 画，没有 BPMN 语义与标准 XML 导出 |
| 2 | 白板模板只读端点 | `src/cndb/plugins/documents/routers/scene_templates.py:32` | 可作为「只读内置库 + 成员可读」的范式直接复用 |
| 3 | 流程图体裁已有校验 / 摘要 / 导出 | `services/bpmn/validate.py:153`（`diagram_summary`）、`services/bpmn/export.py` | 模板可直接复用校验，无需新校验逻辑 |
| 4 | 模板页只有 3 个分区 | `frontend/src/pages/documents/DocumentTemplatesPage.tsx:19-34` | 需新增 `?kind=bpmn` 分区与页签 |
| 5 | 新建菜单有「新建流程图」但没有「从模板新建流程图」 | `frontend/src/pages/documents/DocumentsPage.tsx:1518-1545` | 流程图模板缺少可达入口 |
| 6 | 文档区页签 | `frontend/src/layouts/MainLayout.tsx:97-104` | 新增「流程图模板」页签，位置在白板模板之前 |
| 7 | 内容模板正文受 H71 约束（纯 Markdown） | `docs/CONSTRAINTS.md:62`、`services/content/builtins` | BPMN XML 不能塞进内容模板库，必须独立库 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] 模板放哪：**独立 BPMN 内置库**（不放内容模板库——H71 要求纯 Markdown；不复用白板端点——正文形态不同）。见 ADR D1。
- [x] 首批模板集：15 套 / 6 分类（业务流程、审批与合规、协作与泳道、研发与运维、人事与行政、客户与服务），对标 Visio 常用流程模板，见 ADR D3。
- [x] 白板库是否保留架构图 / 时间线：**保留**（属白板自由绘制，不是流程语义）。见 ADR D4。
- [x] 是否做自定义模板：**不做**（沿用 ADR 0203 D8 的延后口径）。见 ADR D6。
- [x] 需求方确认卡片与 ADR（S2：需求确认 + ADR 评审，H5；2026-12-04「确认」）

## 落地（S2，ADR 见 `docs/adr/0215-bpmn-template-library.md`）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/services/bpmn_builtins.py` | `tests/test_documents_bpmn_templates.py` | `b94d3cc7` |
| P1 | 已落地 | `src/cndb/plugins/documents/routers/bpmn_templates.py`、`frontend/src/api/bpmnTemplates.ts`、`frontend/src/pages/documents/BpmnTemplatePanel.tsx` | `tests/test_documents_bpmn_templates_api.py`、`frontend/src/pages/documents/BpmnTemplatePanel.test.tsx` | `b94d3cc7` |
| P2 | 已落地 | `src/cndb/plugins/documents/services/scene_builtins.py`、`frontend/src/pages/help/content/tutorials/documents.tsx`、`docs/USER_DOC_MAP.md` | `tests/test_documents_scene_builtins.py`、`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts` | `b94d3cc7` |

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-04「确认」，进入实现）
