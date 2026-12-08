# ADR 0249: DOCX 原件预览保真度（本地报告级 PDF + 分层解析，零镜像增量）

Status: Implemented（2026-12-10 评审通过当日按 P0 → P1 → P2 全部实施）
Date: 2026-12-10
Related: `src/cndb/plugins/documents/services/preview/office.py`、`src/cndb/plugins/documents/services/preview/pptx_pdf.py`、`src/cndb/plugins/documents/services/export/pdf_fonts.py`、`src/cndb/plugins/documents/routers/documents.py`、`frontend/src/pages/documents/DocumentAssetView.tsx`
新增（本期拟创建）：`src/cndb/plugins/documents/services/preview/docx_model.py`、`src/cndb/plugins/documents/services/preview/docx_pdf.py`、`src/cndb/plugins/documents/services/preview/docx_html.py`
上游：ADR 0087（Word 预览与安全 / 有界口径）、ADR 0010 I1（convert 默认有损）、ADR 0152（reportlab 排版与字体发现链）、ADR 0129 / 0238 / 0240（pdf-worker 与衍生件缓存，本 ADR 明确 docx **不**进入）；需求 0087 / 0129
需求卡片: `docs/requirements/0249-docx-preview-fidelity.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」段落；ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用，不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。
>
> 与 ADR 0087 的关系：0087 定的是「Word 原件可在线预览」及其安全 / 有界口径（C1–C7），本 ADR **不改**那些口径，只把「用什么渲染」从「唯一的手写 HTML 映射」改为「分层解析 + 两个渲染后端（保真 PDF / 简化 HTML）」。0087 的导入模式（`docx_mode ∈ {convert, archive}`，默认 `convert`）与 `content_type=word` 枚举不变。
>
> 与 ADR 0129 / 0240 的关系：本 ADR **不把 docx 并入 pdf-worker**。worker 是 `{pptx, vsdx}` → PDF 的远端转换容器，纳入 docx 需在镜像里新增 `libreoffice-writer`，与需求方的「不接受镜像体积增大」直接冲突（D1）。docx 的 PDF 由进程内 `reportlab` 生成，只复用衍生件的**缓存路径与失效钩子**，不复用队列 / 状态机 / 轮询（D3）。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「预览与实际差异很大」 | **零依赖增量**：`pyproject.toml` 与两个 Dockerfile 均不改。可用能力仅为已在依赖内的 `python-docx 1.2.0`（含 `Paragraph.iter_inner_content()`）、`reportlab 5.0.1`、`Pillow`。门禁：`make deps-policy` 绿 + 提交 diff 中 `pyproject.toml` / `Dockerfile*` 无新增行 |
| C2 | 「预览与实际差异很大」 | 新增 `docx_model.py`：唯一 OOXML 解析入口，产出 `DocxDocument`（`blocks: list[Block]`，块为 `Paragraph` / `Table` / `Image` / `PageBreak`）。`docx_html.py` 与 `docx_pdf.py` 只消费模型，不含任何 `docx` 导入。原 `office.build_document_html` 改为薄委派（保持 `importers` 侧与既有测试的调用面不变） |
| C3 | 「预览与实际差异很大」 | 模型层的块遍历改为**递归 `w:p` 子树 + 元素类型分派**：`w:hyperlink` 递归其 `w:r`；`w:ins` 取 `w:t`（接受插入）；`w:del` 取 `w:delText` 并标记 `deleted=True`（渲染端删除线）；`m:oMath` 取 `m:t` 拼为行内纯文本；`w:footnoteReference` 取脚注文本追加为行内上标标记；`w:txbxContent` / `w:sdtContent` 递归为独立块序列；表格按 `_tr.tc_lst` 的真实 `tc` 序列算 `gridSpan` / `vMerge` 得 `colspan` / `rowspan`，嵌套表格递归为 `TableCell.children` |
| C4 | 「预览与实际差异很大」 | 模型字段：`Paragraph{align, indent_first, indent_left, indent_right, space_before, space_after, line_spacing, style_name, heading_level, list{kind, level, num_fmt, start}, runs}`；`Run{text, bold, italic, underline, strike, sub, sup, size_pt, font_name, color, highlight}`；`Image{blob, mime, width_px, height_px}`；空段落保留为 `Paragraph(runs=[])` 并带 `space_after`；`numPr` 的 `numId` → `numbering.xml` 的 `abstractNum` → `numFmt` / `ilvl` 解析为 `list.kind ∈ {bullet, decimal, lowerLetter, ...}` 与 `level` |
| C5 | 「预览与实际差异很大」 | `docx_pdf.py`（reportlab Platypus）：A4 + 页边距取自 `sectPr`（`w:pgSz` / `w:pgMar` 折算 pt）；`PageBreak`；页眉页脚取 `section.header` / `footer` 段落文本；`ParagraphStyle` 承载字号 / 字体 / 颜色 / 对齐 / 缩进 / 行距 / 段距；`backColor` 承载高亮；`<b> <i> <u> <strike> <super> <sub>` 承载运行样式；`Table` + `TableStyle` 的 `SPAN` / `BACKGROUND` / `COLWIDTHS` 承载合并 / 底纹 / 列宽；`Image(width, height)` 用 `wp:extent` 的实际尺寸；列表按 `level` 递增缩进 + 编号前缀 |
| C6 | 「预览与实际差异很大」 | `docx_html.py` 承载现 `_runs_html` / `_table_html` / 列表逻辑并修缺：输出内联 `style`（`text-align` / `margin` / `text-indent` / `line-height` / `font-size` / `font-family` / `color` / `background-color`），`<mark>` 高亮、`<del>` / `<s>` 删除线、`<sub>` / `<sup>`；合并格输出 `colspan` / `rowspan`；样式值白名单（见 I4）。原 `_PAGE_STYLE` 与 `_page` 骨架沿用 |
| C7 | 「预览与实际差异很大」 | 新增 `DOCX_FONT_ALIASES: dict[str, str]`（Word 字体名 → 服务器已装字族名，如 `宋体 → WenQuanYi Micro Hei`、`黑体 → WenQuanYi Zen Hei`、`Times New Roman → Times-Roman`），两个后端共用。PDF 侧已装字族靠既有 `pdf_fonts._cjk_font_candidates()` 发现链注册；未命中回落默认字体，不新装任何字体包 |
| C8 | （边界口径） | `LEGACY_MIMES` 不变。`/asset/preview` 与新增的 docx PDF 端点对 `application/msword` 一律 400 / 下载卡 |
| C9 | （兼容与边界口径） | 无 DDL、无备份变更、无新配置项、无新端点之外的接口变更。docx PDF **不走 `pdf_converter.is_configured()` 门**（它依赖 worker）；改由独立的 `docx_pdf.ensure_docx_pdf()` 判定，缓存路径复用 `pptx_pdf.derived_pdf_path()`，失效钩子复用 `invalidate_pptx_pdf` 的调用点（原件替换 / 删除 / 回收站） |
| C10 | （文档口径） | 帮助教程 `documents.tsx` 与 `CONTEXT.md` 的 `word` 条目改写为「本地排版的保真 PDF 预览 + 简化 HTML 兜底，字体按服务器已装字族最佳匹配，不保证与 Word 逐行一致」；CHANGELOG 一条 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | Word 预览唯一实现把「读 OOXML」与「生成 HTML」写在同一函数 | `src/cndb/plugins/documents/services/preview/office.py:408`（`build_document_html`） | 只映射 6 类元素；新增一类元素必须同时改解析与输出，覆盖面天然不可完备 | 确认（C2 / C3 / C4） |
| 2 | `_runs_html` 只遍历 `paragraph.runs`（`w:r` 直接子元素） | `office.py:370-388` | `w:hyperlink` 包裹的 run 不在 `runs` 里，链接文字静默丢失（实测 12 字 → 6 字） | 确认（C3） |
| 3 | `_table_html` 用 `row.cells` 平铺 | `office.py:390-406` | `python-docx` 的 `row.cells` 对合并格**重复返回同一 tc**，导致「表 1 参数总览」×4；`cell.text` 不含嵌套表格 | 确认（C3） |
| 4 | `_list_kind` 只按样式名判定 | `office.py:344-353` | Word 里「点项目符号按钮」产生 `List Paragraph` + `w:numPr`，样式名不含 `List Bullet` → 渲染成普通段落 | 确认（C4） |
| 5 | 段落属性完全未读 | `office.py:408-481` | 对齐 / 缩进 / 行距 / 段距全丢 | 确认（C4） |
| 6 | 空段落被 `continue` 跳过 | `office.py:449-451` | 用空段落做视觉间距的写法全部塌陷 | 确认（C4） |
| 7 | 列表层级未读 `ilvl` | `office.py:453-460` | 一 / 二 / 三级全平铺成同级 | 确认（C4） |
| 8 | `reportlab` 与 `pdf_fonts` 已在依赖内，具备分页 / 页眉页脚 / `SPAN` / `BACKGROUND` / `COLWIDTHS` / 字号 / 行距 / 对齐 / 缩进 / 颜色 / 底色的完整能力 | `pyproject.toml:33`、`export/pdf.py:395-460`、`export/pdf_fonts.py:104-140` | 保真 PDF 无需新增任何依赖即可实现（本机实测：`ParagraphStyle` + `<b>/<i>/<strike>/<super>/<sub>` + `TableStyle(SPAN/BACKGROUND)` + `Image(w,h)` 一次成功出 PDF） | 复用（C1 / C5） |
| 9 | `derived_pdf_path()` 已是通用的「按 workspace + 原件 key 定位衍生件」 | `preview/pptx_pdf.py:127-139` | docx 可直接复用同一缓存目录与文件名规则，不必自建 | 复用（C9） |
| 10 | 衍生件失效钩子已有固定调用点（导入替换 / 回收站 / 彻底删除） | `preview/pptx_pdf.py`（`invalidate_pptx_pdf`）、`services/content/trash.py`、`services/importers/importer.py` | docx PDF 与 PPTX PDF 同目录同规则，失效自动覆盖 | 复用（C9） |
| 11 | PDF 状态机入口被 `pdf_converter.is_configured()` 门控（依赖 worker URL） | `preview/pptx_pdf.py:288-292` | docx PDF 不依赖 worker，若复用该入口会在未部署 worker 的环境被误判 `disabled` | 确认（C9，需独立判定入口） |
| 12 | 前端渲染分派：`usesDerivedPdf = isPptx \|\| isVisio`；`isOfficePreview` 直接决定渲染 HTML | `frontend/src/pages/documents/DocumentAssetView.tsx:102,105,518` | 没有「PDF 优先 / HTML 兜底」层级 | 确认（C9） |
| 13 | 导入侧 `convert_docx` 同样只遍历 `runs` + `row.cells` | `importers/docx.py:96-150` | 与预览同源的缺陷，但那是**有意的语义转换**（ADR 0010 I1）：Markdown 表达不了排版 | 排除（D7） |
| 14 | `python-docx 1.2.0` 提供 `Paragraph.iter_inner_content()` / `Paragraph.hyperlinks` | 运行环境实测 | C3 的超链接修法不必自写 XML 遍历 | 复用（C2 / C3） |

**核心缺陷（需求要补的）**：Word 预览把「解析」与「渲染」耦合在一个手写映射里，于是①覆盖面由手写枚举决定，OMML / 文本框 / 域永远补不完；②渲染后端只有 HTML 一种，而 HTML 的表达力撑不起分页 / 页眉页脚 / 固定版心，观感必然偏离。同时这条路径本身还有 5 类**内容丢失**与 1 类**内容重复**，连「简化预览」的底线都不满足。

设计目标（不变量）：

- **I1 零镜像增量**：不得新增运行依赖、不得新增容器、不得在两个 Dockerfile 里新装系统包（含 LibreOffice 与新字体）。这是需求方的硬约束，任何与之冲突的设计一律否决。
- **I2 单一解析入口**：OOXML 只在 `docx_model` 解析一次；`docx_html` / `docx_pdf` 是纯渲染，不得导入 `docx` 库、不得读 XML。
- **I3 不静默丢内容**：模型对任何含文本的元素必须产出可见文本或结构化占位；「原件 `w:t` 文本量 ≤ 模型文本量」是可用守卫测试判定的硬指标。
- **I4 样式值白名单**：内联样式值只能是枚举（对齐 / `numFmt`）或「数值 + 固定单位」（缩进 / 行距 / 字号 / 尺寸）；不得把 OOXML 原始字符串拼进样式属性（防样式注入，`html.escape` 不转义 `;` 与 `:`）。
- **I5 不依赖 worker**：docx 的 PDF 预览在 `PPTX_PDF_CONVERTER_URL` 为空时同样可用；未部署 worker 的环境行为从「只有简化 HTML」提升为「保真 PDF」。这本 ADR 不降低任何既有环境的能力。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。

## Decision

### 1. 数据模型

无变更（零迁移）。`content_type` 枚举不扩、不加列、不加配置项。

### 2. 判定算法（唯一入口）

**解析层**（`docx_model.py`）：

```python
@dataclass(frozen=True)
class DocxDocument:
    blocks: tuple[Block, ...]
    header: str
    footer: str
    page_size: tuple[float, float]   # pt，取自 sectPr
    page_margins: tuple[float, float, float, float]

def parse_docx(data: bytes) -> DocxDocument: ...   # 唯一解析入口，失败抛 UnsupportedPreview
```

**渲染层**：

```python
# docx_pdf.py
def render_pdf(doc: DocxDocument) -> bytes: ...

# docx_html.py
def render_html(doc: DocxDocument) -> str: ...
```

**PDF 衍生件判定**（`docx_pdf.py`，与 worker 链完全解耦，I5）：

```python
def ensure_docx_pdf(workspace_id: int, doc_id: int, *, retry: bool = False, db=None) -> PdfJobState: ...
# 判定顺序：原件存在 → 体裁 word 且 mime 非 LEGACY_MIMES → 体积上限 → 缓存命中 → 同步生成 → ready
# 无「disabled」态（I5）；无远程队列（生成在请求线程内完成，reportlab 是纯 CPU 且 docx 通常 < 1s）
```

与 PPTX 状态机的差别（写在 docstring 里，避免后续误改）：

| 项 | PPTX / Visio | Word |
|---|---|---|
| 转换执行者 | 远端 pdf-worker（隔离容器） | 进程内 reportlab |
| 需要 `is_configured()` 门 | 是 | **否**（I5） |
| 状态集合 | queued / running / ready / failed / disabled / unsupported / too_large / busy | ready / failed / unsupported / too_large |
| 缓存路径 | `derived_pdf_path()` | 同（复用） |
| 失效钩子 | `invalidate_pptx_pdf` | 同（复用） |

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /{wid}/documents/{doc_id}/asset/pdf` | 体裁集合加入 `word`；`word` 走本地生成，不查 worker |
| `GET /{wid}/documents/{doc_id}/asset/pdf/status` | 同上；`word` 不会返回 `disabled` |
| `POST /{wid}/documents/{doc_id}/asset/pdf` | 同上（`retry` 清失败冷却后重新生成） |
| `GET /{wid}/documents/{doc_id}/asset/preview` | 契约不变（自包含 HTML），内容保真度按 C3 / C4 / C6 提升 |

### 4. 边界与例外

1. **`.doc`（`application/msword`）**：不纳入（C8）。`LEGACY_MIMES` 拦截 → 两个端点都 400 → 下载卡。理由：Word 97 二进制版式还原不可靠，纳入等于换一个失真源。
2. **`.docm` / `.dotx` / `.rtf`**：本期不纳入（导入侧本就不产生这些 `content_type`）。
3. **加密 / 损坏**：解析失败抛 `UnsupportedPreview` → `/asset/pdf` 与 `/asset/preview` 都 400 → 前端下载卡。不弹页面级错误。
4. **超体积**：沿用 `PPTX_PDF_MAX_SOURCE_BYTES`（默认 100MB）作原件上限；`render_pdf` 另设输出体积上限。超限 → `too_large` → 回落 HTML 简化预览。
5. **生成耗时**：本地 reportlab 对典型 docx 在 100ms 量级；设硬超时（与 worker 同口径，默认 30s）兜住病态输入，超时 → `failed` → 回落 HTML。
6. **字体**：未命中 `DOCX_FONT_ALIASES` 的字体名回落默认字族（CJK 走 `pdf_fonts` 发现链）。**不保证与 Word 逐行一致**，这一点写进帮助文档（C10）。
7. **浮动图片 / 多栏 / 艺术字 / 图表对象 / SmartArt**：模型层提取可提取的（图片字节、文本），其余按占位处理，不静默丢。这类元素的完整还原不在本期范围，PDF 与 Word 的差异会在此处保留。

### 5. 迁移

无。零 DDL、零数据搬迁、零配置新增。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 页面 | `frontend/src/pages/documents/DocumentAssetView.tsx` | `isWord` 判定；`usesDerivedPdf` 加 `word`（`word` 的 PDF 恒可请求，不经 worker 配置判定）；渲染分派改为「PDF `ready` → PDF iframe / 其余状态 → `OfficeHtmlPreview`（简化预览）」；`pdfReady` 时禁用 `officePreviewQuery` 避免白拉 HTML |
| 常量 | `frontend/src/pages/documents/pptxPdf.ts` | `PptxPdfState` 对 `word` 不含 `disabled`；注释口径更新 |
| 组件 | `frontend/src/pages/documents/OfficeHtmlPreview.tsx` | 无改动（简化预览渲染器不变） |
| 帮助 | `frontend/src/pages/help/content/tutorials/documents.tsx` | 文案：Word 为本地排版的保真预览，字体按服务器已装字族最佳匹配 |

### 7. 测试清单

**判定层 / 模型层（单测）**：

- `parse_docx` 内容覆盖（C3）：超链接文字、`w:ins` / `w:del`、`m:oMath`、脚注引用、文本框 `w:txbxContent`、内容控件 `w:sdt`、嵌套表格 —— 逐类造件，断言 `model_text_len >= 原件 w:t 文本量`；
- 合并格（C3）：`colspan` == `gridSpan`、`rowspan` == `vMerge` 跨度、同一 `tc` 不重复产出；
- 排版字段（C4）：对齐 / 首行缩进 / 段前段后 / 行距 / 字号 / 字体名 / 颜色 / 高亮 / 删除线 / 上下标 / 图片 `wp:extent` / 空段落 / `ilvl` 层级 / `numPr` 编号格式；
- 模型层不含 `docx` 导入（I2）：`docx_html.py` / `docx_pdf.py` 的 import 静态检查。

**渲染层（单测）**：

- `render_pdf`：样本 PDF 页数、可提取文本、`SPAN` 合并格数、图片尺寸与 `wp:extent` 一致、页眉页脚文本存在；
- `render_html`：内容覆盖 + 样式白名单正则（I4，所有 `style="…"` 值匹配枚举 / 数值单位白名单）；
- 两个后端对同一模型产出的文本量一致（防止某一端漏块）。

**接口层**：

- `GET /asset/pdf/status` 对 `word` 返回 JSON `state`，且**未配置 worker 时仍为 `ready`**（I5）；
- `GET /asset/pdf` 对 `word` 返回 `%PDF-` 字节；
- `word` + `application/msword` → 两个端点均 400；
- 既有 `tests/test_documents_asset_import.py` 与 `tests/test_pptx_pdf_preview_api.py` 全绿（C9）。

**增量门禁**：

- `make deps-policy` 绿；提交 diff 中 `pyproject.toml`、`deploy/Dockerfile.prod`、`deploy/Dockerfile.pdf-worker` 无新增行（C1，I1）。

**e2e（前端）**：

- Word 原件（worker 未配置环境）：渲染 PDF iframe；损坏原件：回落 HTML 简化预览；两者之间不出现空白页与错误弹窗。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `docx_model.py` 解析层 + 内容不丢（C3）+ 排版字段（C4）+ 模型层守卫测试 | 中（`python-docx` XML 细节多，需逐类造件） |
| **P1** | `docx_pdf.py` 保真 PDF 后端 + `ensure_docx_pdf` 判定 + 路由接入 + 前端「PDF 优先」分派 | 中（reportlab 排版参数映射需打磨，但无新依赖） |
| **P2** | `docx_html.py` 简化预览后端（吃模型，同样修缺）+ 字体映射 `DOCX_FONT_ALIASES` + 文档与帮助 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 保真渲染路线 | **本地 `reportlab` 生成 PDF**（依赖已在 `pyproject.toml:33`，PDF 导出在用） | 需求方硬约束「不接受镜像体积增大」；reportlab 具备分页 / 页眉页脚 / `SPAN` / 背景 / 列宽 / 字号行距对齐缩进 / 上下标 / 删除线的完整能力（本机实测通过）；零新增依赖、零新增容器 | ①**把 docx 并入 pdf-worker（LibreOffice）**：需在 worker 镜像装 `libreoffice-writer`，直接违反 C1 / I1，被否决；②前端 `docx-preview` / `mammoth`：破 `bundle-budget` 基线（0087 D2 已排除），且仍不能分页；③继续补手写 HTML 映射：表达力撑不起分页与页眉页脚，无底洞 | `preview/docx_pdf.py` |
| D2 | 是否保留 HTML 预览 | **保留，作为简化预览与降级路径** | 无 PDF 能力时（损坏 / 超限 / 生成失败）必须有可读内容；且价格低于零（渲染器已在） | 删掉 HTML 只留 PDF：任一次生成失败即空白页，违反 I3 精神 | `preview/docx_html.py` |
| D3 | 是否复用 PPTX 的队列 / 状态机 | **不复用队列与状态机，只复用缓存路径与失效钩子** | docx 生成在进程内、亚秒级且是纯 CPU，套一层队列 / 轮询 / `disabled` 态只会引入「未配 worker 就被判不可用」的错误语义（现状第 11 条） | 复用 `ensure_pptx_pdf`：它被 `is_configured()` 门控，docx 会凭空继承 worker 依赖（违反 I5） | `preview/docx_pdf.py` |
| D4 | 解析与渲染是否分层 | **分层**：`docx_model`（唯一解析）+ `docx_html` / `docx_pdf`（纯渲染） | 现状把两者耦合，导致「补一个元素要改解析 + 改渲染 + 两处可能漂移」；分层后渲染后端不碰 XML，可对同一模型做一致性测试 | 保持单函数：每新增一类元素都要在多处改，且两个后端无法互校 | `preview/docx_model.py` |
| D5 | HTML 后端的内容边界 | **不静默丢内容（I3）+ 只做可量化排版**；不做页眉页脚 / 分页 / 浮动布局 | 前者是底线（丢内容比丢样式严重）；后者在 PDF 后端存在后投入产出比不成立，且 HTML 侧做等于重写排版引擎 | 在 HTML 里补页眉页脚 / 分页：只有分页引擎能可靠表达 | `preview/docx_html.py` |
| D6 | 合并单元格实现 | 按 `_tr.tc_lst` 真实 `tc` 序列算 `gridSpan` / `vMerge` → `colspan` / `rowspan`（PDF 侧映射为 `SPAN`） | 现状 `row.cells` 重复返回同一 tc，内容重复是最刺眼的缺陷 | 只去重不加 span：列数错位，观感同样失真 | `preview/docx_model.py` |
| D7 | 导入侧 `convert_docx`（转 Markdown）是否同批修 | **不改** | convert 模式是**有意的语义转换**（ADR 0010 I1「默认行为不变」）：Markdown 表达不了排版，丢样式是设计要求；改成保真会破坏「导入即得可编辑正文」的核心价值 | 同步修：把「文档导入」变成格式转换器，偏离产品定位 | 无（`importers/docx.py` 保持） |
| D8 | 字体口径 | **只做字体名映射**（`DOCX_FONT_ALIASES`），不新装字族；靠既有 `pdf_fonts._cjk_font_candidates()` 发现链注册 | 装字族违反 C1；而字体名不映射会 fallback 到任意字体、字形宽度不同导致换行位置偏移——映射是零成本的最大收益点 | ①装宋 / 黑 / 楷族：违反 C1；②不做映射：换行位置差异明显，且可在零成本下避免 | `preview/docx_model.py`（常量）、`export/pdf_fonts.py`（复用） |
| D9 | 样式输出的安全口径 | **I4：值白名单** | 内联样式会把 OOXML 值拼进 `style` 属性；`html.escape` 不转义 `;` 与 `:`，属性内可拼新声明 | 只靠 `html.escape`：属性值仍可注入样式声明 | `preview/docx_html.py` |
| D10 | `.doc` 是否纳入 | **不纳入** | Word 97 二进制版式还原不可靠，纳入等于用新失真源替换旧失真源；`.doc` 在导入侧本就不进入 `content_type=word` | 一并支持：收益低、风险高 | `preview/office.py`（`LEGACY_MIMES`） |
| D11 | `docx_model` 的公共面 | 只导出 `DocxDocument` / `Block` / `Run` / `parse_docx` / `DOCX_FONT_ALIASES`；其余为私有 | 与 0180 D4「公开面 = 兼容承诺」同口径，避免内部结构被外部依赖后难改 | 全量公开：内部结构一旦被引用就锁死 | `preview/docx_model.py:__all__` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：Word 预览从「手写 HTML 的近似的 6 类元素」变成「分层解析 + 分页 PDF」，分页 / 页眉页脚 / 对齐缩进 / 合并格 / 列表层级这些与 Word 观感差异最显眼的部分被覆盖；HTML 兜底从「会丢内容」修到「不丢内容」；**零新增依赖、零新增容器、镜像体积零增量**（I1）；docx PDF 不依赖 worker，未部署 worker 的环境能力**提升**（I5）。
- **负向**：`preview/` 目录从 1 个文件变成 4 个（`office` / `docx_model` / `docx_html` / `docx_pdf`），代码量上升；reportlab 的排版参数映射需要打磨，与 Word 的行级差异不能归零（浮动图片 / 多栏 / SmartArt 等仍为占位）。
- **风险与缓解**：
  - *字体仍不完全一致*：Word 专有字体（方正小标宋等）无法映射，只能 fallback。缓解：`DOCX_FONT_ALIASES` 覆盖常用族；帮助文档明确「不保证与 Word 逐行一致」。
  - *复杂版式仍是占位*：浮动定位 / 多栏 / SmartArt / 图表对象。缓解：模型层保证「不静默丢」，输出占位文本；帮助文档列出边界。
  - *进程内生成占用请求线程*：病态输入可能拖住请求。缓解：硬超时（默认 30s，与 worker 同口径）+ 输出体积上限 + 原件体积上限；超时即回落 HTML。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| Word 原件可预览 + 安全 / 有界口径 | `content_type=word`、`/asset/preview` | 不变 | ADR 0087 C1–C7 |
| Word 导入模式（convert / archive，默认 convert） | `docx_mode` | 不变；convert 的 Markdown 有损是设计 | ADR 0087 C2 / 0010 I1 |
| 元件转换容器（远端、隔离、单并发） | pdf-worker | 不变；**docx 不进入** | ADR 0129 D2 / D8 |
| 可转体裁常量单一权威 | `PDF_CONVERTIBLE_CONTENT_TYPES` | 不变（仍 `{pptx, vsdx}`）；docx 有独立判定入口 | ADR 0238 D2 |
| 衍生件缓存路径与旁车元数据 | `derived_pdf_path()`、`pdf_cache_meta` | docx **复用缓存路径与失效钩子**，不写旁车页数（docx 无放映需求） | ADR 0240 |
| PDF 排版能力与字体发现 | `export/pdf.py`、`export/pdf_fonts.py` | docx PDF 复用同一套排版与字体链，不建第二条 | ADR 0152 D7 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/services/preview/docx_model.py` | `tests/test_documents_docx_preview_model.py` | 未发布 |
| P1 | 已落地 | `src/cndb/plugins/documents/services/preview/docx_pdf.py`、`src/cndb/plugins/documents/routers/documents.py`、`frontend/src/pages/documents/DocumentAssetView.tsx` | `tests/test_documents_docx_pdf_preview_api.py`、`frontend/src/pages/documents/DocumentAssetView.test.tsx` | 未发布 |
| P2 | 已落地 | `src/cndb/plugins/documents/services/preview/docx_html.py`、`src/cndb/plugins/documents/services/preview/office.py` | `tests/test_documents_docx_preview_model.py`、`tests/test_documents_asset_import.py` | 未发布 |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0–P2 全部落地，待人工确认是否转 `Implemented`。
- 已完成：P0 解析层（`docx_model`，超链接 / 文本框 / 内容控件 / 修订 / 公式 / 脚注 / 嵌套表格 / 合并格 span / 排版字段 / `numPr` 列表 / 列表层级 / 空段落 / `wp:extent` 图片尺寸）；P1 `docx_pdf`（reportlab 保真 PDF + `ensure_docx_pdf` 独立判定 + 路由三处分流 + 前端「PDF 优先 / HTML 兜底」）；P2 `docx_html`（吃模型、样式白名单）+ `DOCX_FONT_ALIASES`。
- 下一步：无（三期落地）。若要继续提升保真度，下一层是浮动定位 / 多栏 / SmartArt，属另一件事。
- 已知坑（都是实测踩出来的，别重犯）：
  1. `paragraph.runs` 不含 `w:hyperlink` 内的 run —— 必须自己遍历 `w:p` 子元素并处理 `w:hyperlink` / `w:ins` / `w:del` / `w:sdt` / `w:fldSimple`；
  2. `row.cells` 对合并格会**重复返回同一 `tc`** —— 必须走 `_tr.tc_lst` + `gridSpan` / `vMerge`；
  3. `qn("mc:...")` 在部分文档会 `KeyError` —— 用在 `w:r` 的子元素判定里会直接让整份解析失败；
  4. reportlab 的 `ParagraphStyle.alignment` **必须是 `TA_*` 整数**：传字符串会让 `drawPara` 的等值分支全不命中，抛 `UnboundLocalError: dpl`；
  5. 只注册 TTF 字体不登记 `registerFontFamily` 时，`<b>` / `<i>` 会抛 `Can't map determine family/bold/italic`；
  6. `ensure_pptx_pdf` 被 `is_configured()` 门控，docx **不能**复用它（否则未部署 worker 的环境会被误判 `disabled`）。
- 最近一次全绿：`make check-fast` + `uv run pytest tests/` 9051 passed / 18 skipped（2026-12-10）。
