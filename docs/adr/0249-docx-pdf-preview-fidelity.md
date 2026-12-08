# ADR 0249: DOCX 原件预览保真度（PDF 衍生预览为主 + HTML 兜底修缺）

Status: Proposed（待评审）
Date: 2026-12-10
Related: `src/cndb/plugins/documents/services/preview/office.py`、`src/cndb/plugins/documents/services/preview/pptx_pdf.py`、`src/cndb/plugins/documents/services/preview/pdf_worker.py`、`src/cndb/plugins/documents/services/preview/pdf_converter.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/plugins/documents/services/importers/docx.py`、`deploy/Dockerfile.pdf-worker`、`frontend/src/pages/documents/DocumentAssetView.tsx`、`frontend/src/pages/documents/OfficeHtmlPreview.tsx`、`frontend/src/pages/documents/pptxPdf.ts`；上游 ADR 0087 / 0129 / 0238 / 0240；需求 0087 / 0129
需求卡片: `docs/requirements/0249-docx-preview-fidelity.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」段落；ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用，不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。
>
> 与 ADR 0087 的关系：0087 定的是「Word 原件可在线预览」这件事与它的安全 / 有界口径（C1–C7），本 ADR **不改**那些口径，只把「用什么渲染」从唯一的 `python-docx → HTML` 改为「PDF 衍生件优先、HTML 兜底」。0087 的导入模式（`docx_mode ∈ {convert, archive}`，默认 `convert`）与 `content_type=word` 枚举不变。
>
> 与 ADR 0129 / 0240 的关系：PDF 衍生预览的缓存路径、进程内队列、状态机、轮询退避、降级链、旁车元数据**全部复用**，本 ADR 只把可转体裁集合从 `{pptx, vsdx}` 扩到 `{pptx, vsdx, word}`。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「预览与实际差异很大」 | `PDF_CONVERTIBLE_CONTENT_TYPES` 加 `CONTENT_TYPE_WORD`，`_SOURCE_SUFFIX[word] = ".docx"`，worker 的 `ALLOWED_SUFFIXES` 加 `".docx"`。前端 `usesDerivedPdf` 加 `word`；渲染分派改为「PDF `ready` → PDF iframe / 否则 → `OfficeHtmlPreview`（HTML 兜底）」。四条判定链（`GET /asset/pdf`、`GET /asset/pdf/status`、`POST /asset/pdf`、补扫）都读同一常量，自动跟随 |
| C2 | 「预览与实际差异很大」 | `LEGACY_MIMES` 保持不变，`_submit` 的 `doc.asset_mime == LEGACY_PPT_MIME` 判定旁增 `LEGACY_MIMES` 判定（`.doc` 直接 `STATUS_UNSUPPORTED`），`/asset/preview` 的 `build_office_preview` 仍先抛 `UnsupportedPreview`。**注意**：`.doc` 的 `content_type` 在导入侧仍是下载卡路径，不走 `word`，因此本项主要是防「有人把 `.doc` 存成 `content_type=word`」的兜底 |
| C3 | 「预览与实际差异很大」 | `build_document_html` 的块遍历从 `paragraph.runs` 改为**递归 `w:p` 子树**：用 `paragraph.iter_inner_content()` 拿 run 与 hyperlink 的文档序，hyperlink 递归其 `w:r`；文本框 / 内容控件 / 修订 / 公式 / 脚注在遍历时按元素类型提取纯文本（`w:t` / `w:delText` / `m:t`）；表格按 `_tr.tc_lst` 的真实 `tc` 序列算 `gridSpan` / `vMerge` 生成 `colspan` / `rowspan`，嵌套表格递归 |
| C4 | 「预览与实际差异很大」 | `_runs_html` 读 `run.font`（`size` / `name` / `color.rgb` / `highlight_color` / `strike` / `subscript` / `superscript`）输出内联 `style`；段落读 `paragraph_format`（`alignment` / `first_line_indent` / `left_indent` / `space_before` / `space_after` / `line_spacing`）与 `paragraph.style` 链出 `text-align` / `margin` / `padding` / `line-height`；图片读 `wp:extent` 的 `cx`/`cy` 折算 CSS 宽高；空段落输出 `<p class="cn-docx-blank"></p>` 保留间距；列表按 `ilvl` 嵌套 `<ul>`/`<ol>`，`_list_kind` 增加 `w:numPr` 判定（`numId` 对应 `numbering.xml` 的 `abstractNum` 格式） |
| C5 | 「预览与实际差异很大」 | `deploy/Dockerfile.pdf-worker` 加 `libreoffice-writer`；字体装 `fonts-arphic-uming`（宋体替代）/ `fonts-wqy-zenhei`（黑体替代）/ `fonts-noto-cjk`；新增常量 `DOCX_FONT_ALIASES`（Word 字体名 → 字族名）与 `fontconfig` 别名文件，`build_document_html` 的 `font-family` 也读同一常量（两条链同一口径） |
| C6 | （边界口径） | 无新开关。`pdf_converter.is_configured()` 为假 → `STATUS_DISABLED` → 前端回落 HTML。前置检查与 PPTX 共用 `_submit` 的同一条链（原件存在 / 体积 / 缓存命中 / 失败冷却） |
| C7 | （有界与安全口径） | 无变更。PDF 链的安全性由 0129 D2/D8 保证（隔离容器、单并发、宏安全级别 3）；HTML 链的 `html.escape` / `MAX_HTML_CHARS` / `MAX_IMAGES` / `MAX_IMAGE_BYTES` 全部保留。C3/C4 新增的元素（文本框 / 公式 / 脚注 / 合并格）**同样全量转义**，样式值只允许来自白名单映射（`alignment` 枚举 / 数值 + 单位），不接受任意字符串 |
| C8 | （兼容口径） | 零迁移、零协议变更。`/asset/preview` 响应契约不变；`/asset/pdf` 的 409 文案「该文档类型不支持服务端 PDF 预览」在 `word` 上不再出现（因为已入列）。Excel 路径与 `build_spreadsheet_html` 不动 |
| C9 | （文档口径） | 帮助教程 `documents.tsx` 与 `CONTEXT.md` 的 `word` 条目改写；CHANGELOG 一条 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。沿用卡片「现状影响面」的编号，逐条给结论：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | Word 原件预览唯一实现是 `python-docx` → 自写 HTML 映射 | `src/cndb/plugins/documents/services/preview/office.py:408`（`build_document_html`） | 只映射 6 类元素，排版属性全丢，保真度受限于手写映射的覆盖面 | 确认（C1 / C3 / C4） |
| 2 | `PDF_CONVERTIBLE_CONTENT_TYPES = (pptx, vsdx)` | `src/cndb/plugins/documents/services/preview/pptx_pdf.py:41` | `word` 走不到 PDF 链 | 确认（C1） |
| 3 | `_SOURCE_SUFFIX = {pptx: ".pptx", vsdx: ".vsdx"}` | `src/cndb/plugins/documents/services/preview/pptx_pdf.py:45` | 无 `.docx` 映射，缺省回落 `.pptx` 会让 LibreOffice 解析失败 | 确认（C1） |
| 4 | `ALLOWED_SUFFIXES = (".pptx", ".ppt", ".vsdx", ".vsd")` | `src/cndb/plugins/documents/services/preview/pdf_worker.py:108` | `.docx` 会被归一化成 `.pptx`，转换必然 422 | 确认（C1） |
| 5 | 三处路由都用 `PDF_CONVERTIBLE_CONTENT_TYPES` 判定 | `src/cndb/plugins/documents/routers/documents.py:1387,1426,1456` | 已读常量，扩常量即生效，无散落分支 | 确认（C1，无需改） |
| 6 | pdf-worker 只装 `libreoffice-impress` + 两款 CJK 字体 | `deploy/Dockerfile.pdf-worker:38-42` | 无 writer 组件，docx 转不出；且无宋体 / 黑体族字体 | 确认（C5） |
| 7 | 前端 `usesDerivedPdf = isPptx \|\| isVisio` | `frontend/src/pages/documents/DocumentAssetView.tsx:102` | `word` 不查 PDF 状态、不拉 PDF 字节 | 确认（C1） |
| 8 | 前端 `isOfficePreview` 直接决定渲染 `OfficeHtmlPreview` | `frontend/src/pages/documents/DocumentAssetView.tsx:105`、`:518` | 没有「PDF 优先」的分派层级 | 确认（C1） |
| 9 | `_runs_html` 只遍历 `paragraph.runs`（`w:r` 直接子元素） | `src/cndb/plugins/documents/services/preview/office.py:370-388` | `w:hyperlink` 包裹的 run 不在 `runs` 里，链接文字静默丢失（实测 12 字 → 6 字） | 确认（C3） |
| 10 | `_table_html` 用 `row.cells` 平铺 | `src/cndb/plugins/documents/services/preview/office.py:390-406` | python-docx 的 `row.cells` 对合并格会**重复返回同一 tc**，导致「表 1 参数总览」×4；且 `cell.text` 不含嵌套表格 | 确认（C3） |
| 11 | `_list_kind` 只按样式名判定 | `src/cndb/plugins/documents/services/preview/office.py:344-353` | Word 里「点项目符号按钮」产生的是 `List Paragraph` + `w:numPr`，样式名不含 `List Bullet` → 渲染成普通段落 | 确认（C4） |
| 12 | 段落属性完全未读 | `src/cndb/plugins/documents/services/preview/office.py:408-481` | 对齐 / 缩进 / 行距 / 段距全丢 | 确认（C4） |
| 13 | 空段落被 `continue` 跳过 | `src/cndb/plugins/documents/services/preview/office.py:449-451` | Word 里用空段落做视觉间距的写法全部塌陷 | 确认（C4） |
| 14 | 列表层级未读 `ilvl` | `src/cndb/plugins/documents/services/preview/office.py:453-460` | 一 / 二 / 三级全平铺成同级 | 确认（C4） |
| 15 | `python-docx 1.2.0` 已提供 `Paragraph.iter_inner_content()` 与 `Paragraph.hyperlinks` | 运行环境实测 | C3 的超链接修法不需要自写 XML 遍历 | 复用 |
| 16 | PDF 衍生链的缓存 / 队列 / 状态 / 降级已完整 | `src/cndb/plugins/documents/services/preview/pptx_pdf.py:255-420`、`pdf_cache_meta.py` | C1 只需扩体裁，不新增机制 | 复用 |
| 17 | 前端 PDF 状态机与轮询已完整，`disabled` / `failed` 已有降级路径 | `frontend/src/pages/documents/pptxPdf.ts`、`DocumentAssetView.tsx:400-430` | C1 的降级不需要新代码，只需把兜底目标从「客户端逐页预览」换成「HTML 预览」 | 复用 |
| 18 | 导入侧 `convert_docx` 也是「只遍历 `paragraph.runs` + `row.cells`」 | `src/cndb/plugins/documents/services/importers/docx.py:96-150` | **本期不改**：convert 模式是有意的语义转换（ADR 0010 I1），丢排版是设计而非缺陷 | 排除（见 D7） |

**核心缺陷（需求要补的）**：Word 原件的预览只有一条「手写 HTML 映射」路径，而手写映射在原理上无法覆盖 OOXML 的排版语言（样式继承 / 分页 / 浮动定位 / 域），因此「差异很大」是路线问题而非实现细节；同时这条路径本身还有 5 类**内容丢失**（超链接文字、文本框、修订、公式脚注、嵌套表格）与 1 类**内容重复**（合并格），后者连「简化预览」的底线都不满足。

设计目标（不变量）：

- **I1 高保真优先、简化兜底**：`content_type=word` 的预览在 PDF 衍生件 `ready` 时必须渲染 PDF；其余状态必须回落 HTML 预览，**任何状态都不得出现空白页、错误弹窗或阻断阅读**（承接 H45 的降级精神，本 ADR 把它扩到 Word）。
- **I2 渲染入口唯一**：Word 原件的 PDF 链只经 `pptx_pdf` 体裁常量与 `pdf_worker.convert_bytes`；HTML 链只经 `office.build_document_html`。前端只做「拿哪个字节流渲染」的分派，不做格式解析。
- **I3 不静默丢内容**：`build_document_html` 对任何含文本的 OOXML 元素必须产出可见文本或结构化占位；遗漏即缺陷（可用「原件文本量 ≤ 预览文本量」的守卫测试判定）。
- **I4 样式值白名单**：HTML 链输出的内联样式值只能来自枚举映射（对齐）或「数值 + 固定单位」（缩进 / 行距 / 字号 / 图片尺寸）；不得把 OOXML 原始字符串直接拼进样式属性。
- **I5 零迁移、零新开关**：无 DDL、无新配置项、无备份协议变更；`PPTX_PDF_CONVERTER_URL` 为空时行为与今天完全一致。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR NNNN I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。

## Decision

### 1. 数据模型

无变更（零迁移）。`content_type` 枚举不扩、不加列。

### 2. 判定算法（唯一入口）

**体裁入列（一处改动，四处生效）**：

```python
# pptx_pdf.py
PDF_CONVERTIBLE_CONTENT_TYPES = (CONTENT_TYPE_PPTX, CONTENT_TYPE_VSDX, CONTENT_TYPE_WORD)
_SOURCE_SUFFIX = {CONTENT_TYPE_PPTX: ".pptx", CONTENT_TYPE_VSDX: ".vsdx", CONTENT_TYPE_WORD: ".docx"}
```

`GET /asset/pdf`、`GET /asset/pdf/status`、`POST /asset/pdf`、补扫 SQL（`pptx_pdf.py:582`）都读该常量，无需逐处改。

**worker 后缀白名单**：`ALLOWED_SUFFIXES` 加 `".docx"`。

**旧版二进制拦截**：`_submit` 的体裁判定处并列检查 `doc.asset_mime in LEGACY_MIMES`（含 `application/msword`）→ `STATUS_UNSUPPORTED`。

**前端分派**（`DocumentAssetView.tsx`）：

```
usesDerivedPdf = isPptx || isVisio || isWord
isOfficePreview = (xlsx && suffix=='xlsx') || (word)   # HTML 兜底仍保留
渲染顺序（word）：
  pdfReady            → PDF iframe（data-testid="doc-word-pdf"）
  pdfState=pending    → 现有 HTML 预览 + 角标「正在生成高清预览…」
  disabled/failed/busy/too_large → 现有 HTML 预览（静默）
  HTML 也失败         → 现有下载卡
```

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /{wid}/documents/{doc_id}/asset/pdf` | `content_type=word` 不再 409，进入转换 / 缓存链；200 返 PDF |
| `GET /{wid}/documents/{doc_id}/asset/pdf/status` | 同上，`state` 对 `word` 有实际语义 |
| `POST /{wid}/documents/{doc_id}/asset/pdf` | 同上，可手动触发 / 重试 |
| `GET /{wid}/documents/{doc_id}/asset/preview` | 契约不变（仍是自包含 HTML），仅内容保真度提升 |

### 4. 边界与例外

1. **`.doc`（`application/msword`）**：不纳入。`LEGACY_MIMES` 拦截 → `unsupported` → HTML 链也 400 → 下载卡。理由：LibreOffice 对 Word 97 二进制版式的还原不可靠，纳入等于用一个新的失真源替换旧的。
2. **`.docm` / `.dotx`**：本期不纳入（导入侧本就不产生这些 `content_type`）。
3. **加密 / 损坏的原件**：PDF 链 `422` → `failed` → 回落 HTML；HTML 链抛 `UnsupportedPreview` → 下载卡。两层都不弹页面级错误。
4. **超体积**：`PPTX_PDF_MAX_SOURCE_BYTES`（默认 100MB）超限 → `too_large` → 回落 HTML（HTML 有自己的 `MAX_HTML_CHARS`）。
5. **worker 未部署**：`STATUS_DISABLED` → 回落 HTML，行为与今天完全一致。
6. **文本框 / 公式的文本提取是有损的**：只取纯文本，不重建布局。这是「兜底」的定位，不是保真承诺；PDF 链才是保真承诺。

### 5. 迁移

无。零 DDL、零数据搬迁。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 页面 | `frontend/src/pages/documents/DocumentAssetView.tsx` | `isWord` 判定；`usesDerivedPdf` 加 `word`；渲染分派改为「PDF 优先 / HTML 兜底」；`officePreviewQuery` 在 `pdfReady` 时禁用（不拉无用 HTML） |
| 常量 | `frontend/src/pages/documents/pptxPdf.ts` | 注释口径更新（state 语义对 word 同样适用）；无逻辑改动 |
| 组件 | `frontend/src/pages/documents/OfficeHtmlPreview.tsx` | 无改动（HTML 兜底渲染器不变） |
| 帮助 | `frontend/src/pages/help/content/tutorials/documents.tsx` | 文案：Word 高保真预览优先，未启用转换服务时退回简化预览（不含页眉页脚 / 分页） |

### 7. 测试清单

**判定层（单测）**：

- `PDF_CONVERTIBLE_CONTENT_TYPES` 含 `word`；`source_suffix_for("word") == ".docx"`；
- `pdf_worker._safe_suffix(".docx") == ".docx"`，非法后缀仍回落 `.pptx`；
- `_submit` 对 `asset_mime = application/msword` 返回 `unsupported`；
- `is_configured()` 为假 → `word` 也返 `disabled`（C6）；
- `build_document_html` 内容覆盖（C3）：超链接文字、文本框、修订插入 / 删除、公式、脚注、嵌套表格 —— 逐类造件，断言 `strip_tags(预览).length >= 原件 w:t 文本量`（容差 0，允许占位文本）；
- `build_document_html` 合并格（C3）：`colspan` 数 == `gridSpan`，内容不重复；
- `build_document_html` 排版（C4）：对齐 → `text-align`；缩进 / 行距 / 段距 → 对应 `margin` / `line-height`；字号 → `font-size`；颜色 → `color`；`strike` / `superscript` → 对应标签；`wp:extent` → `width` / `height`；空段落 → 保留节点；`ilvl=1` → 嵌套 `<ul>`；`numPr` 列表 → `<ul>`；
- `build_document_html` 样式值白名单（I4）：所有输出 `style` 值匹配 `^(left|center|right|justify|[\d.]+(px|pt|em)|#[0-9a-f]{6}|...)$` 白名单正则。

**接口层**：

- `GET /asset/pdf/status` 对 `content_type=word` 返回 JSON `state`（不再 409）；
- `GET /asset/preview` 对 `word` 仍返自包含 HTML 且带 `Content-Security-Policy: sandbox`；
- `word` + `application/msword` → `/asset/pdf` 409 `pdf_preview_unsupported`；
- 既有 `tests/test_documents_asset_import.py` 全绿（C8）。

**部署 / worker**：

- `fc-match 宋体` / `fc-match 黑体` / `fc-match 楷体` 命中预期字族（C5，worker 冒烟脚本）；
- docx 样本转 PDF 成功且行数在容差内（人工测量后回填数值）。

**e2e（前端）**：

- Word 原件：worker 可用 → 渲染 PDF iframe；worker 不可用 → 渲染 `OfficeHtmlPreview`；两者之间不出现空白页与错误弹窗。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | docx 入 PDF 链（常量 + 后缀 + worker 装 writer）；前端「PDF 优先 / HTML 兜底」分派；接口与状态测试 | 低（复用成熟机制） |
| **P1** | HTML 兜底修缺：C3 的 5 类内容丢失 + 合并格 + 嵌套表格；C4 的排版属性与列表层级 | 中（`python-docx` XML 细节多，需逐类造件验证） |
| **P2** | 字体：worker 装宋 / 黑 / 楷族；`DOCX_FONT_ALIASES` + fontconfig 别名；两条链共用 | 低（纯常量，可独立回滚） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 渲染路线：HTML 映射 / PDF 衍生 / 前端库 | **PDF 衍生预览为主，HTML 映射降为兜底** | 基础设施已全在（pdf-worker、缓存、队列、状态机、降级链、PDF iframe），增量只有常量与分派；保真度由排版引擎保证，不靠自己逼近 | ①「继续补 HTML 映射」：无底洞，文本框 / 公式 / 页眉页脚 / 分页仍需手写，永远「大致像」；②「前端 docx-preview / mammoth」：破 `bundle-budget` 基线，ADR 0087 D2 已明确排除 | `pptx_pdf.py`、`pdf_worker.py`、`DocumentAssetView.tsx` |
| D2 | 是否新增「docx 走不走 PDF」的开关 | **不新增**，复用 `PPTX_PDF_CONVERTER_URL` 的「配置即启用」 | 同一台 worker、同一套隔离与限流；多一个开关只会多一种部署组合要测 | 新增 `DOCX_PDF_ENABLED`：配置项爆炸，且与 C6 的「未部署即降级」语义重复 | `pptx_pdf.py` |
| D3 | `.doc`（Word 97 二进制）是否纳入 | **不纳入** | LibreOffice 对老二进制版式的还原不可靠，纳入会产生「能预览但更失真」的新问题；`.doc` 在导入侧本就不进入 `content_type=word` | 一并转换：收益低、新失真源风险高 | `pptx_pdf.py`（`LEGACY_MIMES` 拦截） |
| D4 | HTML 兜底是否同批修 | **同批（P1）** | 未部署 worker 的环境（含开发机、单机部署）行为完全由 HTML 链决定；只修 PDF 等于修了一半 | 分两轮：会让「差异很大」在部分环境长期存在 | `office.py` |
| D5 | HTML 兜底的内容边界：补齐 vs 不静默丢 | **不静默丢内容**（I3）+ **只做可量化排版**（C4），不做页眉页脚 / 分页 / 浮动布局 | 前者是「简化预览」的底线（丢内容比丢样式严重得多）；后者的投入产出比在 PDF 链存在后不成立 | 补齐页眉页脚 / 分页：只有 PDF 链能可靠表达，HTML 链做等于重写排版引擎 | `office.py` |
| D6 | 合并单元格实现 | 按 `_tr.tc_lst` 真实 `tc` 序列算 `gridSpan` / `vMerge` → `colspan` / `rowspan` | 现状用 `row.cells` 会把同一 tc 重复返回，内容重复是最刺眼的缺陷 | 保持现状只去重：`colspan` 缺失会让列数错位，观感同样失真 | `office.py:_table_html` |
| D7 | 导入侧 `convert_docx`（转 Markdown）是否同批修 | **不改** | convert 模式是**有意的语义转换**（ADR 0010 I1「默认行为不变」）：Markdown 表达不了排版，丢样式是设计要求；把它改成保真会破坏「导入即得可编辑正文」的核心价值 | 同步修：会把「文档导入」变成「格式转换器」，偏离产品定位 | 无（`importers/docx.py` 保持） |
| D8 | 字体口径 | **worker 装宋 / 黑 / 楷族 + `DOCX_FONT_ALIASES` 映射，两条链共用** | 字体是保真度最大的残余变量；Word 里的宋体 / 黑体在 Linux 上不存在，不映射会 fallback 到 Noto 导致字形宽度不同、换行位置不同 | ①不装字体只靠 Noto：中文可读但版式偏移明显；②只映射 HTML 链：PDF 链才是主路径，映射只做一半等于没做 | `Dockerfile.pdf-worker`、`office.py` |
| D9 | 样式输出的安全口径 | **I4：值白名单** | HTML 链会把 OOXML 值拼进 `style` 属性，`html.escape` 对属性值有效但不足以防止样式注入式攻击（如 `expression()`）；白名单把面收窄到枚举 | 只靠 `html.escape`：`;` 与 `:` 不在转义集内，属性内可拼新声明 | `office.py` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：Word 原件预览从「手写映射的近似」变成「排版引擎的输出」，差异从「很大」收敛到字体与极少数域；HTML 兜底从「会丢内容」修到「不丢内容」；基础设施零新增（复用 pdf-worker 的全部机制），无 DDL、无备份变更、无新配置项。
- **负向**：pdf-worker 镜像增加 `libreoffice-writer` 与三族字体（约 +150–250MB）；docx 首次打开有 1–3s 转换等待（已有缓存与补扫缓解）；HTML 链代码量上升（合并格、嵌套表、样式映射），`office.py` 会变长，需按职责拆函数。
- **风险与缓解**：
  - *字体仍不完全一致*：Word 专有字体（方正小标宋等）Linux 无对应，只能 fallback。缓解：`DOCX_FONT_ALIASES` 覆盖常用族，非常用族接受 fallback，并在帮助文档说明「不保证与 Word 逐行一致」。
  - *`libreoffice-writer` 攻击面*：与 impress 同一容器同一隔离策略（0129 D2/D8），不额外暴露。
  - *HTML 链复杂度*：用守卫测试（I3 文本覆盖 + I4 样式白名单）替代人工目检，避免逐项回归靠肉眼。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| Word 原件可预览 + 安全 / 有界口径 | `content_type=word`、`/asset/preview` | 不变 | ADR 0087 C1–C7 |
| Word 导入模式（convert / archive，默认 convert） | `docx_mode` | 不变；convert 模式的 Markdown 有损是设计 | ADR 0087 C2 / 0010 I1 |
| PDF 衍生件的缓存 / 队列 / 状态 / 降级 | `pptx_pdf`、`pdf_cache_meta` | 机制不变，体裁集合扩到 `word` | ADR 0129、ADR 0240 |
| 可转体裁常量单一权威 | `PDF_CONVERTIBLE_CONTENT_TYPES` | 继续是唯一处，加 `word` | ADR 0238 D2 |
| 失败必降级 | 前端渲染分派 | 从「PPTX 保客户端预览」扩到「Word 保 HTML 预览」 | ADR 0129 I3、H45 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 未开始 | `src/cndb/plugins/documents/services/preview/pptx_pdf.py`、`.../pdf_worker.py`、`deploy/Dockerfile.pdf-worker`、`frontend/src/pages/documents/DocumentAssetView.tsx` | `tests/test_pptx_pdf_preview.py`、`tests/test_pptx_pdf_preview_api.py`、`frontend/src/pages/documents/DocumentAssetView.test.tsx` | — |
| P1 | 未开始 | `src/cndb/plugins/documents/services/preview/office.py` | `tests/test_documents_asset_import.py` | — |
| P2 | 未开始 | `deploy/Dockerfile.pdf-worker`、`src/cndb/plugins/documents/services/preview/office.py` | worker 冒烟脚本 | — |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：Proposed，等待人工评审。
- 已完成：需求卡片 0249（C1–C9，未决问题清零）；现状实测（HTML 链 5 类内容丢失 + 1 类重复的实证）。
- 下一步：评审通过 → 改 `Status: Accepted` → 登记 I1–I5 到 `docs/CONSTRAINTS.md`（H 条目）→ 按 P0 → P1 → P2 实施。
- 已知坑：`python-docx` 的 `row.cells` 对合并格会重复返回同一 `tc`；`paragraph.runs` 不含 `w:hyperlink` 内的 run（需 `iter_inner_content()`）；补扫 SQL 在 `pptx_pdf.py:582` 也读体裁常量，扩常量即覆盖。
- 最近一次全绿：`make check-fast` @ `a60c87d9`（2026-12-08）。
