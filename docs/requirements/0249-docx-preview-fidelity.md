# 需求卡片：DOCX 原件预览的保真度（PDF 衍生预览 + HTML 兜底修缺）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0249（与 ADR `docs/adr/0249-docx-pdf-preview-fidelity.md` 同号）
- 来源 / 提出人：需求方（2026-12-10 会话）
- 日期：2026-12-10
- 关联 ADR：0249（立项后回填）

## 需求原句（逐字）

> DOCX格式文档的预览与实际差异很大，请分析并给出建议

需求方在方案分析后确认：「按建议推进」——即采纳下述 P0（docx 走服务端 PDF 衍生预览）+ P1（HTML 兜底预览修内容丢失）+ P2（字体映射）三期方案。

## 现状实测（本卡片的事实基线，非推测）

用 `python-docx` 构造样本跑 `preview/office.py:build_document_html`，逐项比对原件文本量与预览输出：

| 造件内容 | 原件字数 | 预览字数 | 结论 |
|---|---|---|---|
| 超链接段落「前缀 **参见设计文档** 后缀」 | 12 | 6 | 链接文字整段静默丢失 |
| 文本框 `w:txbxContent` | 14 | 2 | 86% 内容丢失 |
| 修订 `w:ins`/`w:del` + 公式 + 脚注 | 12 | 5 | 58% 内容丢失 |
| 三列合并表头 | 1 | 4 | 合并格被重复 4 次 |
| 嵌套表格 | 内表 1 格 | 0 | 嵌套表格整块丢失 |

排版属性（对齐 / 缩进 / 行距 / 字号 / 字体 / 文字颜色 / 高亮 / 删除线 / 上下标 / 图片实际尺寸 / 空段落间距 / 多级列表层级 / `numPr` 列表 / 表格列宽与底纹 / 页眉页脚 / 分页分节 / 浮动图片定位）**全部丢失**。现状只映射 6 类元素：标题 / 段落 / 加粗斜体下划线 / 列表 / 表格 / 图片。

根因不是代码缺陷而是路线选择：`python-docx` 是 OOXML 对象模型库，不是排版引擎，不实现「样式继承 → 行高 → 断行 → 分页」链条；用它逼近 Word 观感的成本随保真度需求指数上升。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「预览与实际差异很大」 | `content_type=word` 且原件为 `.docx`（OOXML）时，预览首选路径改为**服务端 PDF 衍生件**并复用 ADR 0129/0240 的缓存 / 队列 / 状态机；`ready` 时渲染 PDF，`disabled` / `failed` / `busy` / `too_large` 时**静默回落**现有 HTML 预览（不弹错误、不阻断阅读） | `documents/services/preview/pptx_pdf.py`、`documents/services/preview/pdf_worker.py`、`documents/routers/documents.py`、`frontend/src/pages/documents/DocumentAssetView.tsx` | 后端单测（体裁入列 / 后缀映射 / 状态判定）+ 前端单测（ready 走 PDF、disabled 走 HTML）+ e2e |
| C2 | 「预览与实际差异很大」 | 旧版二进制 `.doc`（`application/msword`）**不纳入** PDF 链路，保持现有下载卡与 400 口径（LibreOffice 对老 `.doc` 的版式还原不可靠，纳入会把「看起来能预览」变成新的失真来源） | `documents/services/preview/office.py`、`documents/routers/documents.py` | 后端单测：`LEGACY_MIMES` 仍拒绝 |
| C3 | 「预览与实际差异很大」 | HTML 兜底预览**不得静默丢内容**：超链接文字、文本框 / 内容控件、修订插入与删除、公式、脚注、嵌套表格必须至少提取纯文本或结构化呈现；合并单元格必须 `colspan` / `rowspan`，不得重复内容 | `documents/services/preview/office.py` | 后端单测：逐类造件，断言预览文本覆盖率 ≥ 原件（不含图片） |
| C4 | 「预览与实际差异很大」 | HTML 兜底预览补齐**可量化排版**：段落对齐 / 缩进 / 行距 / 段前段后、运行字号 / 字体名 / 文字颜色 / 高亮 / 删除线 / 上下标、图片 `wp:extent` 实际尺寸、空段落间距、列表层级嵌套（`ilvl`）、`numPr` 列表识别（不只看样式名） | `documents/services/preview/office.py` | 后端单测：断言输出含对应内联样式与嵌套结构 |
| C5 | 「预览与实际差异很大」 | 字体：pdf-worker 补装 `libreoffice-writer` 与中文常用字体（宋体 / 黑体 / 仿宋 / 楷体族），并建立 **Word 字体名 → Linux 可用字体** 的映射（`/usr/share/fonts` 别名或 `fontconfig` 别名配置）；映射表是单一常量，供 PDF 链与 HTML 链共用 | `deploy/Dockerfile.pdf-worker`、`documents/services/preview/office.py` | worker 镜像冒烟：`fc-match 宋体` 命中预期字体；转换样本后文本行数与 Word 差异有记录 |
| C6 | （边界口径） | `.docx` 走 PDF 链路的**前置条件**与既有 PPTX 完全一致：`PPTX_PDF_CONVERTER_URL` 已配置、原件存在、体积未超 `PPTX_PDF_MAX_SOURCE_BYTES`；不新增开关、不新增配置项；未部署 worker 的环境行为与今天完全相同（纯 HTML 预览） | `documents/services/preview/pptx_pdf.py` | 后端单测：`is_configured()` 为假时返回 `disabled` |
| C7 | （有界与安全口径） | PDF 链路的安全口径沿用 ADR 0129 D2/D8（不可信原件只在隔离容器解析、容器无外网 / 非 root / 只读根 / 单并发 / 宏安全级别 3）；HTML 兜底预览的「全量 `html.escape` + 输出体积上限 + 图片张数与字节上限」不变 | `deploy/Dockerfile.pdf-worker`、`documents/services/preview/office.py` | 既有安全单测回归通过 |
| C8 | （兼容口径） | 不改数据模型、不改导入模式默认值、无 DDL / 无备份协议变更；Excel（xlsx）预览路径不受影响；`/asset/preview` 端点契约不变（仍是自包含 HTML），新增能力只在 `/asset/pdf` 的体裁集合上体现 | `documents/models.py`、`documents/routers/documents.py` | 既有 `tests/test_documents_asset_import.py` 全绿 |
| C9 | （文档口径） | 帮助教程「文档导入」补一句「Word 原样存档优先走 PDF 高保真预览，未启用转换服务时退回 HTML 简化预览（不含页眉页脚 / 分页）」；`CONTEXT.md` 术语把 `word` 从「HTML 预览」改为「PDF 衍生预览优先」；CHANGELOG 记录 | `frontend/src/pages/help/content/tutorials/documents.tsx`、`CONTEXT.md`、`CHANGELOG.md` | `make check-docs` |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | Word 原件预览走 `python-docx` → 自写 HTML 映射 | `src/cndb/plugins/documents/services/preview/office.py:408`（`build_document_html`） | 保真上限低，根因所在 |
| 2 | 可转 PDF 体裁白名单只有 PPTX / Visio | `src/cndb/plugins/documents/services/preview/pptx_pdf.py:41` | C1 需扩 `word` |
| 3 | 体裁 → worker 后缀映射表 | `src/cndb/plugins/documents/services/preview/pptx_pdf.py:45` | C1 需加 `.docx` |
| 4 | worker 输入后缀白名单 | `src/cndb/plugins/documents/services/preview/pdf_worker.py:108` | C1 需加 `.docx` |
| 5 | 路由按体裁拒绝非 PPTX/VSDX | `src/cndb/plugins/documents/routers/documents.py:1387,1426,1456` | C1 跟随常量自动生效 |
| 6 | pdf-worker 只装 `libreoffice-impress` | `deploy/Dockerfile.pdf-worker:38` | C5 需加 writer + 字体 |
| 7 | 前端 `usesDerivedPdf` 只含 PPTX / Visio | `frontend/src/pages/documents/DocumentAssetView.tsx:102` | C1 需加 word |
| 8 | 前端 Office 预览判定与渲染分派 | `frontend/src/pages/documents/DocumentAssetView.tsx:105`、`:518` | C1 需改为「PDF 优先、HTML 兜底」 |
| 9 | HTML 预览逐 run 取文本，绕过 `w:hyperlink` | `src/cndb/plugins/documents/services/preview/office.py:370-388` | C3 缺陷点 |
| 10 | 表格按 `row.cells` 平铺，合并格重复 | `src/cndb/plugins/documents/services/preview/office.py:390-406` | C3 缺陷点 |
| 11 | 列表只认样式名，不认 `w:numPr` | `src/cndb/plugins/documents/services/preview/office.py:344-353` | C4 缺陷点 |
| 12 | 段落属性（对齐 / 缩进 / 行距）完全未读 | `src/cndb/plugins/documents/services/preview/office.py:408-481` | C4 缺陷点 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] ① 走哪条路线？**结论**：PDF 衍生预览为主（复用 pdf-worker），HTML 预览降级为兜底。
- [x] ② HTML 兜底是否同批修？**结论**：同批（P1）—— 未部署 worker 的环境仍是今天的观感，只修 PDF 链等于只修一半。
- [x] ③ 字体问题是否同批？**结论**：同批（P2），但 P2 允许独立回滚（字体映射表是纯常量）。
- [x] ④ 是否扩到 `.doc` / `.rtf`？**结论**：不扩（C2）。`.doc` 版式还原不可靠，会把「能预览」变成新的失真源。
- [x] ⑤ 是否需要新开关控制 docx 走不走 PDF？**结论**：不需要（C6）。复用 `PPTX_PDF_CONVERTER_URL` 的「配置即启用」语义，避免配置项爆炸。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-10「按建议推进」）
