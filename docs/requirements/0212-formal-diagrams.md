# 需求卡片：正式流程图 / 泳道图的离线可部署方案

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0212（S2，需 ADR 评审）
- 来源 / 提出人：用户（2026-12-12 会话）
- 日期：2026-12-12
- 关联 ADR：`docs/adr/0212-formal-diagrams.md`（Proposed）

## 需求原句（逐字）

> 对于流程图、泳道图等，有无更正式的离线可部署的方案，用Excalidraw不正式。请给出方案选型。

> 可以

（按：第二句是对「先写需求卡片 + ADR」提议的确认。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「更正式」 | 采用有公开标准的格式与语义模型，而不是只有图形的画布：主方案 BPMN 2.0（XML），节点 / 连线 / 池 / 泳道 / 事件 / 网关有类型与互操作能力 | `docs/adr/`、`frontend/`、`src/cndb/plugins/documents/` | 产出的 XML 可被 bpmn.io / Camunda 等外部工具打开；池 / 泳道是模型对象而非手画矩形 |
| C2 | 「离线可部署」 | 依赖全部随构建产物落盘，无 CDN / 无 SaaS；Windows 离线包与容器部署均可用；不新增 Java / 外部渲染服务 | `frontend/package.json`、`deploy/` | 断网环境启动、编辑、查看、导出全链路可用 |
| C3 | 「流程图、泳道图等」 | 覆盖业务流程图、审批流、池 / 泳道；文档内轻量流程图 / 时序图 / ER 用 Mermaid 文本图补充 | `frontend/src/pages/documents/`、`src/cndb/plugins/documents/` | 两类场景各有可运行样例与测试 |
| C4 | 「用 Excalidraw 不正式」 | 不替换 Excalidraw 自由白板；正式图作为**新文档体裁**并行存在，两者权限 / 版本 / 备份口径一致 | `documents/kinds.py`、`documents/services/`、`frontend/src/pages/documents/` | 新体裁接入 `kind_of()` 后，文本管线（FTS / 双链 / md·docx·pdf 导出）显式排除 |
| C5 | （工程约束）Chrome 81 与体积预算 | 新依赖必须通过 `check-browser-compat --strict` 与 `bundle:budget`；编辑器 / 只读渲染均走独立 lazy chunk，不挤占首屏 | `frontend/scripts/`、`frontend/package.json` | `make check-build` 绿；首屏与现有 chunk 预算零回退 |
| C6 | （工程约束）存储与安全 | 正文为文本 XML，沿用 `document_versions.content`、草稿、修改申请、回收站、备份；服务端校验 XML 合法性 / 体积 / 禁止 DOCTYPE 与外部实体；导出 SVG 走白名单消毒 | `documents/services/`、`documents/routers/` | 非法 / XXE XML 返回 400；备份恢复后仍可打开；导出物无脚本 |
| C7 | （工程约束）选型可落地 | 主方案 bpmn-js（MIT）；补充方案 Mermaid（MIT）；GoJS / JointJS+ 商业授权、PlantUML 需 JRE、draw.io 体积过大均不作为本期主方案 | `docs/adr/0212-formal-diagrams.md` | ADR 选型矩阵与不选理由可复核；许可证清单进 `THIRD_PARTY_NOTICES.md` |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 文档体裁单一入口 `kind_of()` 与常量矩阵 | `src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/models.py` | 需新增正式图体裁，并确保文本管线显式排除 |
| 2 | 白板体裁（`scene`）的写入 / 校验 / 导出范式 | `src/cndb/plugins/documents/services/scene/`、`documents/routers/documents.py` | 正式图可复用「文本正文 + 服务端校验 + 多态导出」骨架 |
| 3 | 文档编辑器按体裁分派 | `frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/components/Document/docFormat.ts` | 未知体裁必须 fail-safe 只读，发布顺序后端先、前端后 |
| 4 | 前端体积与兼容门禁 | `frontend/scripts/bundle-budget.mjs`、`check-browser-compat.mjs`、`docs/BUNDLE_BUDGET.md` | bpmn-js / Mermaid 均为中大型依赖，需 lazy chunk 与兼容验证 |
| 5 | 离线交付与依赖清单 | `pyproject.toml`（Python 侧无新增）、`THIRD_PARTY_NOTICES.md`、`deploy/` | 新增前端 MIT 依赖需登记许可；不引入 Java / 外部服务 |

## 未决问题

- 无。选型已在 ADR D1 / D2 定案（bpmn-js 主方案 + Mermaid 补充）；若 P0 spike 的 Chrome 81 或体积门禁不通过，按 ADR 的回退条款降版本或推迟 P2，不改变体裁与存储口径。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
