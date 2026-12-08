# 需求卡片：DOCX 原件预览的保真度（本地 PDF 保真渲染 + HTML 简化预览）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0249（与 ADR `docs/adr/0249-docx-pdf-preview-fidelity.md` 同号）
- 来源 / 提出人：需求方（2026-12-10 会话）
- 日期：2026-12-10
- 关联 ADR：0249

## 需求原句（逐字）

> DOCX格式文档的预览与实际差异很大，请分析并给出建议

后续澄清（2026-12-10）：

1. 「按建议推进」——确认要修，不接受「这是转换的固有局限」；
2. **「不接受镜像体积增大」**——方案必须在**零新增依赖、零新增容器、镜像体积不增**的前提下成立。

## 现状实测（本卡片的事实基线，非推测）

用 `python-docx` 构造样本跑 `preview/office.py:build_document_html`，逐项比对原件文本量与预览输出：

| 造件内容 | 原件字数 | 预览字数 | 结论 |
|---|---|---|---|
| 超链接段落「前缀 **参见设计文档** 后缀」 | 12 | 6 | 链接文字整段静默丢失 |
| 文本框 `w:txbxContent` | 14 | 2 | 86% 内容丢失 |
| 修订 `w:ins`/`w:del` + 公式 + 脚注 | 12 | 5 | 58% 内容丢失 |
| 三列合并表头 | 1 | 4 | 合并格被重复 4 次 |
| 嵌套表格 | 内表 1 格 | 0 | 嵌套表格整块丢失 |

排版属性（对齐 / 缩进 / 行距 / 字号 / 字体 / 文字颜色 / 高亮 / 删除线 / 上下标 / 图片实际尺寸 / 空段落间距 / 多级列表层级 / `numPr` 列表 / 表格列宽与底纹 / 页眉页脚 / 分页分节 / 浮动图片定位）**全部丢失**。现状只映射 6 类元素。

根因不是代码缺陷而是路线：`python-docx` 是 OOXML 对象模型库，不是排版引擎；现状把「读模型」与「生成 HTML」混在一个函数里，逐类元素硬编码，因此覆盖面天然不可完备。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「预览与实际差异很大」 | **零镜像增量是硬约束**：不得新增运行依赖、不得新增容器、不得在应用或 worker 镜像里新装系统包（含 LibreOffice / 新字体）。可用的只有已在依赖内的 `python-docx`、`reportlab`、`Pillow` | `pyproject.toml`、`deploy/Dockerfile.prod`、`deploy/Dockerfile.pdf-worker` | `make deps-policy` 绿；`git diff` 里 `pyproject.toml` / `Dockerfile*` 无依赖与系统包新增 |
| C2 | 「预览与实际差异很大」 | 正文解析与渲染**分两层**：`docx_model`（OOXML → 结构化文档模型，唯一解析入口）与两个渲染后端（HTML / PDF）。渲染后端不得再各自解析 XML | `documents/services/preview/docx_model.py`（新） | 单测：模型层用例覆盖全部块类型；两个后端只吃模型 |
| C3 | 「预览与实际差异很大」 | 模型层**不得静默丢内容**：超链接文字、文本框 / 内容控件、修订插入与删除、公式、脚注、嵌套表格必须进入模型；合并单元格必须带 `rowspan` / `colspan`，不得重复内容 | `docx_model.py` | 单测：逐类造件，断言模型文本量 ≥ 原件 `w:t` 文本量 |
| C4 | 「预览与实际差异很大」 | 模型层必须捕获**可量化排版**：段落（对齐 / 首行缩进 / 左右缩进 / 段前段后 / 行距 / 大纲级别）、运行（字号 / 字体名 / 颜色 / 高亮 / 粗斜 / 下划线 / 删除线 / 上下标）、图片（`wp:extent` 实际尺寸）、空段落、列表（`ilvl` 层级 + `numPr` 编号格式） | `docx_model.py` | 单测：断言模型字段值与造件设定一致 |
| C5 | 「预览与实际差异很大」 | **PDF 保真后端**（`reportlab`）：A4 页面与页边距、分页与分页符、页眉页脚、字号 / 字体 / 颜色 / 高亮 / 对齐 / 缩进 / 行距 / 段距、表格跨行跨列与列宽与底纹、图片按原件尺寸、列表按层级缩进与编号 | `documents/services/preview/docx_pdf.py`（新） | 生成样本 PDF，断言页数 / 文本可提取 / 合并格数 / 图片尺寸 |
| C6 | 「预览与实际差异很大」 | **HTML 简化预览**（兜底与无 PDF 场景）同样吃模型层，且同样满足 C3 / C4；样式值只允许枚举或「数值 + 固定单位」白名单 | `documents/services/preview/docx_html.py`（新，承接现 `office.build_document_html`） | 单测：内容覆盖 + 样式白名单正则 |
| C7 | 「预览与实际差异很大」 | 字体：**只做字体名映射**（Word 字体名 → 服务器**已装**字族），不新装字族；映射表是单一常量，两个后端共用。常用 CJK 字族靠既有 `pdf_fonts._cjk_font_candidates()` 发现链 | `docx_model.py`（常量）、`export/pdf_fonts.py`（复用） | 单测：映射表命中 / 未命中回落；`pdf_fonts` 既有用例回归 |
| C8 | （边界口径） | 旧版二进制 `.doc`（`application/msword`）**不纳入**：保持下载卡与 400 口径（版式还原不可靠，纳入会产生新的失真源） | `preview/office.py` | 后端单测：`LEGACY_MIMES` 仍拒绝 |
| C9 | （兼容与边界口径） | 无 DDL、无备份协议变更、无新配置项、不改导入模式默认值；**docx 的 PDF 生成不依赖 pdf-worker**（本地 reportlab 生成），因此未部署 worker 的环境同样获得保真预览；Excel 预览路径不受影响；`/asset/preview` 契约不变 | `documents/routers/documents.py` | 既有 `tests/test_documents_asset_import.py` 全绿 |
| C10 | （文档口径） | 帮助教程与 `CONTEXT.md` 说明「Word 预览为经排版的保真预览，字体按服务器已装字族最佳匹配，不保证与 Word 逐行一致」；CHANGELOG 记录 | `frontend/src/pages/help/content/tutorials/documents.tsx`、`CONTEXT.md`、`CHANGELOG.md` | `make check-docs` |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | Word 预览唯一实现，「解析 + 渲染」耦合在一个函数 | `src/cndb/plugins/documents/services/preview/office.py:408`（`build_document_html`） | 根因所在，需分层 |
| 2 | 逐 run 取文本，绕过 `w:hyperlink` | `office.py:370-388` | C3 缺陷点 |
| 3 | 表格按 `row.cells` 平铺，合并格重复 | `office.py:390-406` | C3 缺陷点 |
| 4 | 列表只认样式名，不认 `w:numPr` | `office.py:344-353` | C4 缺陷点 |
| 5 | 段落属性完全未读 | `office.py:408-481` | C4 缺陷点 |
| 6 | 空段落被 `continue` 跳过 | `office.py:449-451` | C4 缺陷点 |
| 7 | 列表层级未读 `ilvl` | `office.py:453-460` | C4 缺陷点 |
| 8 | 既有 Markdown→PDF 导出栈（reportlab + 字体发现 + 模板排版）可复用 | `export/pdf.py`、`export/pdf_fonts.py` | 零新增依赖的可行性依据 |
| 9 | PDF 衍生件的缓存路径工具已是通用的（按 workspace + asset key） | `preview/pptx_pdf.py:derived_pdf_path` | 可复用，不必重写 |
| 10 | 现 PDF 状态机的入口被 `is_configured()` 门控（依赖 worker） | `preview/pptx_pdf.py:288-292` | docx 不能走这条门，需独立判定入口 |
| 11 | 前端渲染分派只有「PPTX/Visio 走 PDF、xlsx/word 走 HTML」 | `frontend/src/pages/documents/DocumentAssetView.tsx:102,105,518` | 需把 word 并入 PDF 优先 |
| 12 | 导入侧 `convert_docx` 同样只遍历 `runs` + `row.cells` | `importers/docx.py:96-150` | **本期不改**（见未决问题 ④） |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] ① 保真渲染用什么？**结论**：本地 `reportlab`（已在依赖内）生成 PDF；**不引入 LibreOffice**。
- [x] ② 是否新增容器 / 依赖 / 字体包？**结论**：都不新增（C1，需求方明确不接受镜像体积增大）。
- [x] ③ HTML 预览是否保留？**结论**：保留，作为简化预览与降级路径，且必须同样修掉内容丢失（C6）。
- [x] ④ 导入侧 `convert_docx`（转 Markdown）是否同批修？**结论**：不改。convert 模式是**有意的语义转换**（ADR 0010 I1）：Markdown 表达不了排版，丢样式是设计要求。
- [x] ⑤ 是否扩到 `.doc` / `.rtf`？**结论**：不扩（C8）。
- [x] ⑥ 是否新增开关？**结论**：不新增（C9）。docx PDF 不依赖 worker，恒可用。
- [x] ⑦ 页眉页脚 / 分页是否做？**结论**：做（C5）。这是与 Word 观感差异最显眼的一类，且 reportlab 有原生支持；HTML 后端不做（C6 只做可量化排版）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-10「按建议推进」+「不接受镜像体积增大」）
