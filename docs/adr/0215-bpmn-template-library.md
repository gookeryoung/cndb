# ADR 0215: 流程图模板改为正式 BPMN 内置库（Excalidraw 只服务白板）

Status: Implemented（2026-12-04 人工确认「确认」；P0-P2 全部落地，按 README「全期落地即 Implemented」口径回填）
Date: 2026-12-04
Related: `src/cndb/plugins/documents/services/scene_builtins.py`、`src/cndb/plugins/documents/services/scene_templates.py`、`src/cndb/plugins/documents/routers/scene_templates.py`、`src/cndb/plugins/documents/services/bpmn/validate.py`、`src/cndb/plugins/documents/services/bpmn/export.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/plugins/documents/services/templates_common.py`、`frontend/src/pages/documents/DocumentTemplatesPage.tsx`、`frontend/src/pages/documents/SceneTemplatePanel.tsx`、`frontend/src/pages/documents/DocumentsPage.tsx`、`frontend/src/layouts/MainLayout.tsx`、`docs/adr/0203-excalidraw-whiteboard.md`、`docs/adr/0212-formal-diagrams.md`、`docs/adr/0185-content-template-builtin-library.md`
需求卡片: `docs/requirements/0215-bpmn-template-library.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「改造为更正式的基于 bnmp 的模板」 | 新增 `services/bpmn_builtins.py`（元数据 + 导入期自检）与 `services/bpmn_builtin_xml.py`（正文常量）：模板正文是 BPMN 2.0 XML，**必须含 `bpmndi:BPMNDiagram`**（否则 bpmn-js 打不开，见 ADR 0214 P1）；首批 15 套 / 6 分类见 D3 |
| C2 | 同上 | 只读内置库：分类（`process`「业务流程」/ `collaboration`「协作与泳道」）→ 模板；`ref = builtin:<key>`；代码常量、不入库、无写端点、无迁移、不进备份；与内容 / 导出 / 白板三套内置库 key **无交集**（守卫测试） |
| C3 | 同上 | `GET /{workspace_id}/document-bpmn-templates/builtin`（`require_member`，H64）；模板页 `?kind=bpmn` + 页签「流程图模板」；新建菜单「从模板新建流程图」；用模板创建走既有 `POST /{wid}/documents`（`content_type=bpmn`），`create_document` 契约零改动 |
| C4 | 「exlrdraw 仅用于白板」 | 白板库删除 `flowchart` / `swimlane`，保留 `architecture` / `timeline`；删除的 key 不复用；帮助文档 / `USER_DOC_MAP.md` 表述同步；`scene` 体裁与白板编辑器零改动 |
| C5 | 同上 | 不做自定义流程图模板（无表 / CRUD / 副本 / 备份字段）；新增模板只加常量 + 测试 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论；ADR 新发现的条目追加编号。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 白板内置库 4 套，其中 2 套是流程图语义（Excalidraw JSON） | `services/scene_builtins.py:247`（`flowchart:252`、`swimlane:280`） | 流程图没有 BPMN 语义，导不出标准 XML，无法进外部建模工具 | 确认（C1 / C4） |
| 2 | 白板模板端点只读、成员可读 | `routers/scene_templates.py:32`、`services/scene_templates.py:22` | 复用「只读内置库 + `require_member`」范式，不新造门控 | 确认（C2 / C3） |
| 3 | BPMN 已有服务端校验与摘要 | `services/bpmn/validate.py:153`（`validate_diagram` / `diagram_summary`） | 模板可用同一校验自证合法；摘要字段直接复用，不新增解析 | 确认（C1） |
| 4 | 内容模板内置库正文受 H71 约束（纯 Markdown） | `docs/CONSTRAINTS.md:62` | BPMN XML 不能进内容模板库（否则违反 H71） | 新增：必须独立库 |
| 5 | 模板页三区 `export / content / scene` | `frontend/src/pages/documents/DocumentTemplatesPage.tsx:19-34` | 新增 `bpmn` 分区；`resolveTemplateKind` 需扩展 | 确认（C3） |
| 6 | 新建菜单有「新建流程图」，无「从模板新建流程图」 | `frontend/src/pages/documents/DocumentsPage.tsx:1518-1545` | 流程图模板没有可达入口 | 确认（C3） |
| 7 | 文档区页签已有「白板模板」 | `frontend/src/layouts/MainLayout.tsx:97-104` | 新增「流程图模板」，排在白板模板之前（正式体裁在前） | 确认（C3） |
| 8 | 白板模板面板「用它新建白板」直接 `documentsApi.create(content_type='scene')` | `frontend/src/pages/documents/SceneTemplatePanel.tsx:82-93` | 流程图面板同构，只换 `content_type='bpmn'` 与正文键名 | 确认（C3） |
| 9 | `DocumentCreate.content_type` 白名单已含 `bpmn` | `routers/documents.py:293`、`kinds.py` | 创建路径零改动（H76 单一判定入口不变） | 确认（C3） |

**核心缺陷（需求要补的）**：现有「流程图 / 泳道」模板只是白板上的图形约定，没有流程语义（事件 / 任务 / 网关 / 池），也没有可被外部 BPMN 工具打开的标准 XML；`bpmn` 体裁（ADR 0212）已能存、能看、能导出，但没有任何起步模板，「从模板新建流程图」不可达。

设计目标（不变量）：

- **I1 内置只读且不入库**：模板是代码常量；`document-bpmn-templates` 无写端点、无表、无迁移、不进备份（与 ADR 0185 I1 / 0203 D8 同口径）。
- **I2 模板必须可导入真实引擎**：每套模板正文都能通过 `validate_diagram()`，且含 `bpmndi:BPMNDiagram` / `BPMNPlane`，bpmn-js 打开后至少渲染出 1 个图形；禁止只写 `<process>` 而无图形信息（ADR 0214 C4 的根因）。
- **I3 引用前缀唯一且 key 不交集**：一律 `builtin:<key>`；key 扁平、全库唯一；与内容模板 / 导出模板 / 白板模板的 key 集合无交集（守卫测试）。
- **I4 可移植**：模板正文不含工作区 / 文档 / 用户 id、不含 `[[双链]]` / `{{table:…}}` / `/w/` / `documents?`，任意工作区新建都不引入依赖。
- **I5 体裁边界**：`bpmn` 与 `scene` 的正文、校验、导出、编辑器互不串用（H76 / H77）；白板库不再提供流程语义模板。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）。本 ADR 的 I1–I5 均由单测 / 接口测试直接覆盖（同 ADR 0203 对 I3 / I4 的处理），**不新增 H 条目**；若评审认为 I2 值得跨需求长期约束，再登记（不改本 ADR 的 D 行）。

## Decision

### 1. 数据模型

无新表 / 新列 / 迁移。模板是代码常量（`BuiltinBpmnTemplate` / `BuiltinBpmnCategory` dataclass），与 `documents` 表无耦合。

### 2. 判定算法（唯一入口）

无新判定入口。沿用 `kinds.py::kind_of()`（H76）与 `bpmn/validate.py::validate_diagram()`；模板自证合法在测试与模块导入时各跑一次（导入期断言失败即模块加载失败，避免把坏模板发出去）。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /api/v1/workspaces/{workspace_id}/document-bpmn-templates/builtin` | 新增（只读，`require_member`）；返回 `{categories:[{key,name,description,sort_order,templates:[{ref,key,name,description,icon,sort_order,summary,bpmn_xml}]}]}` |
| `POST /api/v1/workspaces/{workspace_id}/documents` | 无变更（`content_type=bpmn` 已在白名单） |

### 4. 边界与例外

1. 模板正文超过 `bpmn/limits.py` 上限属模板缺陷，导入期断言失败（不发版），不提供运行时降级。
2. 白板库删除的 `builtin:flowchart` / `builtin:swimlane` 不保留别名（模板 ref 只在创建时使用，不落库，无兼容包袱）；已用旧模板创建的白板文档不受影响。
3. 模板列表不返回缩略图（服务端不渲染 BPMN，沿用 ADR 0203 D15 的「不存 SVG」口径）；面板选中预览按需懒加载查看器（P1）。

### 5. 迁移

无 alembic 迁移；无备份字段变化。旧版备份恢复不涉及模板。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| API 封装 | `frontend/src/api/bpmnTemplates.ts`（新增） | `bpmnTemplateApi.listBuiltin(wid)` |
| 页面分区 | `frontend/src/pages/documents/DocumentTemplatesPage.tsx` | `TemplateKind` 增 `bpmn`；`?kind=bpmn` 渲染新面板 |
| 面板 | `frontend/src/pages/documents/BpmnTemplatePanel.tsx`（新增） | 复用 `TemplateSplit` / `TemplateListBox` 原语；选中预览懒加载 `BpmnViewer`（只渲染选中项）；「用它新建流程图」`documentsApi.create({content_type:'bpmn', content: bpmn_xml})` |
| 页签 | `frontend/src/layouts/MainLayout.tsx` | 「流程图模板」页签（位于白板模板之前） |
| 新建菜单 | `frontend/src/pages/documents/DocumentsPage.tsx` | 增加「从模板新建流程图」→ `/documents/templates?kind=bpmn` |
| 白板库 | `frontend/src/pages/documents/SceneTemplatePanel.tsx` | 无代码改动（数据变少）；文案「常用图 / 流程图 / 泳道」同步更正 |

### 7. 测试清单

**判定层（单测）**：模板逐套过 `validate_diagram()`；每套含 `BPMNDiagram` + `BPMNPlane`；`summary` 与 `diagram_summary` 一致；I4 禁词扫描；三套内置库 key 不交集；白板库 key 集合 = `{architecture, timeline}`；分类 / 排序稳定。

**接口层**：`GET …/document-bpmn-templates/builtin` 成员 200 且结构 / 顺序正确；非成员 403 / 404 与文档读同口径；无写端点（405/404）。

**迁移 / 备份**：无改动（结构测试：模板常量不出现在备份序列化字段中）。

**前端单测**：模板页 `?kind=bpmn` 渲染；面板「用它新建流程图」→ `content_type='bpmn'`；页签与菜单入口存在；白板面板不再出现流程图 / 泳道。

**e2e（前端）**：菜单「从模板新建流程图」→ 模板页 → 选中 `approval` → 新建 → 编辑器 / 查看器渲染出 SVG（无「加载失败」）→ 保存后正文仍是 BPMN XML；白板模板页只剩架构图 / 时间线。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `bpmn_builtins.py`（2 套模板 + 库结构）+ 导入期校验 + 后端单测 | 低 |
| **P1** | 只读端点 + 接口测试 + 前端 API / 面板 / 分区 / 页签 / 菜单 + 前端单测 | 中 |
| **P2** | 白板库移除流程图 / 泳道 + 文案与帮助同步 + e2e | 中（老用户对「白板流程图」的心理预期） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 模板放在哪套内置库 | **新增独立「流程图模板」只读库**，与内容 / 导出 / 白板三套并列 | 正文形态与语义都不同：BPMN XML、有图形信息要求、走 bpmn 体裁 | ①塞进内容模板库：违反 H71（纯 Markdown）；②复用白板端点：载荷与校验口径不同，会把 scene 校验套到 XML 上；③前端写死常量：无法与后端 `validate_diagram` 共用，坏模板只能等用户点开才发现 | `services/bpmn_builtins.py`、`routers/bpmn_templates.py` |
| D2 | 端点形态 | `GET …/document-bpmn-templates/builtin`，`{categories:[…]}`，成员可读；无写端点 | 与 ADR 0185 D4 / 0203 D8 同一范式；静态段 `/builtin` 先于 `/{id}` 注册（未来加 CRUD 时） | 与内容模板合用 `/document-content-templates?kind=bpmn`（`id` 类型与 `{items,total}` 契约会被污染） | 同上 |
| D3 | 首批模板集 | 6 分类 15 套：业务流程（`approval` 审批流程、`order-to-cash` 订单履约、`leave-request` 请假申请）、审批与合规（`purchase-approval` 金额分流采购、`incident-escalation` 异常上报）、协作与泳道（`swimlane`）、研发与运维（`feature-delivery` 需求交付、`bug-triage` 缺陷闭环、`release-rollback` 发布与回滚）、人事与行政（`onboarding` 员工入职、`expense-reimbursement` 费用报销、`vendor-onboarding` 供应商准入）、客户与服务（`customer-support` 客户工单、`contract-review` 合同评审、`document-issue` 公文签发） | 对标 bpmn.io / Camunda / Flowable 入门示例与 **Visio 常用流程模板**（Onboarding / Expense / Vendor / Help desk / Contract / Document approval）：覆盖顺序流、排他网关、并行 fork/join（含三方会签与汇合）、回调回路（驳回 / 退回 / 重开 / 回滚 / 补充）、池与泳道、消息流 | 只做审批一套（其它部门场景空白）；用 Excalidraw 示意（无标准语义、导出不了 XML） | `bpmn_builtin_xml.py`、`bpmn_builtins.py` |
| D4 | 白板库保留哪些 | 保留 `architecture` / `timeline`；删除 `flowchart` / `swimlane` | 架构图与时间线是自由绘制产物，没有 BPMN 对应语义；流程图与泳道已有正式表达 | 四套全删（白板模板库失去起步价值） | `scene_builtins.py` |
| D5 | 缩略图 | 列表不返回缩略图；选中预览懒加载查看器 | 服务端不渲染 BPMN（沿用 0203 D15：不存用户可控 SVG）；列表期不加载引擎（H31） | 服务端预渲染 SVG（新增渲染器 + 安全面）；列表全量挂引擎（首屏成本） | `BpmnTemplatePanel.tsx` |
| D6 | 自定义流程图模板 | 不做（无表 / CRUD / 副本 / 备份字段） | 沿用 ADR 0203 D8 的延后口径：先有真实需求再建表 | 同步上 CRUD（迁移 + 备份 + 门控成本远超当前价值） | 无 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：流程图模板变成可被外部 BPMN 工具打开的标准 XML；「从模板新建流程图」有正式入口；白板库语义收敛为「自由绘制」，两类体裁边界清晰。
- **负向**：多一套内置库与端点（两份只读样板代码，约 150 行）；白板模板从 4 套减到 2 套，老用户需要一句话解释。
- **风险与缓解**：模板手写 XML 容易缺 DI 或坐标错位 → P0 的导入期断言 + 逐套 e2e 渲染断言兜底；白板模板减少可能被当成功能回退 → 帮助文档与 CHANGELOG 明确「流程图请用流程图模板 / 新建流程图」。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 体裁判定 | `kinds.py` | BPMN / 白板仍是两种体裁，互不串用 | ADR 0203 I1 / 0212 P1（H76 / H77） |
| 内置模板范式 | 代码常量 + `/builtin` 只读端点 | 复用内容模板 / 白板模板的既有范式，新增第四套 | ADR 0185 D1 / D4、ADR 0203 D8 |
| 引擎与图形信息 | `bpmn-js` + `ensureBpmnDiagram` | 模板必须自带 DI；历史无 DI 文档由前端兜底 | ADR 0212 P1、需求 0214 C4 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/services/bpmn_builtins.py`、`src/cndb/plugins/documents/services/bpmn_builtin_xml.py` | `tests/test_documents_bpmn_templates.py` | `b94d3cc7` |
| P1 | 已落地 | `src/cndb/plugins/documents/routers/bpmn_templates.py`、`frontend/src/api/bpmnTemplates.ts`、`frontend/src/pages/documents/BpmnTemplatePanel.tsx`、`frontend/src/pages/documents/DocumentTemplatesPage.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/pages/documents/DocumentsPage.tsx` | `tests/test_documents_bpmn_templates_api.py`、`frontend/src/pages/documents/BpmnTemplatePanel.test.tsx`、`frontend/src/pages/documents/DocumentTemplatesPage.test.tsx` | `b94d3cc7` |
| P2 | 已落地 | `src/cndb/plugins/documents/services/scene_builtins.py`、`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts` | `tests/test_documents_scene_builtins.py`、`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts` | `b94d3cc7` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P2 已落地（P0 – P2 全部交付，2026-12-04）
- 已完成：P0 内置库（2 套模板 + 导入期自检）、P1 只读端点 + 模板页 `?kind=bpmn` + 页签与新建菜单、P2 白板库移除流程图 / 泳道 + 帮助与 USER_DOC_MAP 同步 + e2e
- 下一步：无未落地分期；后续新增模板只加常量 + 测试（D6 不做自定义模板）
- 已知坑：模板 XML 必须自带 `bpmndi:BPMNDiagram`（ADR 0214 C4 的根因）；泳道要用 `collaboration` + `participant` + `lane`，不要用 Excalidraw 的矩形分栏思路；白板库删 key 时不要留下「流程图」旧文案
- 最近一次全绿：`make pre-push`（后端 1829 / 前端定向 532 / e2e 11）@ `b94d3cc7`（2026-12-04）
