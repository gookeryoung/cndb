# 需求卡片：Visio 图文档（VSDX）查看与多页放映

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0238
- 分级：**S2**（新增文档体裁 + 复用转换容器改公共入口 + 抽出跨体裁放映组件，存在实质方案分叉；须 ADR 评审）
- 来源 / 提出人：用户（会话 2026-12-08）
- 日期：2026-12-08
- 关联 ADR：`docs/adr/0238-visio-document-viewer.md`（Proposed，等评审）
- 关联前序：
  - `docs/adr/0025-document-asset-formats.md`（原件族：PDF / 图片 / Excel / PowerPoint 原样存档、正文只读）
  - `docs/adr/0203-excalidraw-whiteboard.md` D14（**体裁取值用中性格式名而非第三方产品名**）、I1（`kind_of()` 是体裁判定唯一入口）
  - `docs/adr/0129-pptx-async-pdf-preview.md`（服务端 PDF 衍生预览：pdf-worker 容器 + 状态机 + 前端降级）
  - `docs/adr/0087-word-archive-mode.md`（原件存档模式先例）
- 状态：**Proposed（等 ADR 评审）**

## 需求原句（逐字）

> 补充 visio 图文档的查看和不同页放映切换功能

**口径澄清**（已与需求方确认，2026-12-08）：

- 对象是 **Microsoft Visio 图文档（`.vsdx`，含旧版 `.vsd`）**，不是"泛指的可视化图表"。
- 「查看」= 在文档阅读器里打开即可看到图，不需要装 Visio。
- 「不同页放映切换」= VSDX 内部**多个页（page）**之间可以前后翻页，并支持全屏放映态。
- **不做编辑**：Visio 编辑需要完全不同的技术栈（形状库 / 模具 / 连接点语义），明确排除在本卡之外。
- 参照物是**已有的 PPTX 放映**（`PptxSlideshow.tsx`）——同一套交互心智。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「visio 图文档」 | 新增 `CONTENT_TYPE_VSDX = "vsdx"`，加入 `ASSET_CONTENT_TYPES`；`kind_of()` 自动归 `asset`，**不得**新增 kind 分支（I1） | `models.py`、`kinds.py` | `test_documents_kind_matrix.py` 补 vsdx 行；`make go` |
| C2 | 「visio 图文档」 | 导入白名单 `ASSET_FORMATS` 增加 `.vsdx` / `.vsd` 两条（MIME `application/vnd.ms-visio.drawing`），前端文件选择器同步 | `importers/formats.py`、前端导入组件 | `test_documents_import_formats.py` 补例 |
| C3 | 「查看」 | VSDX 转 PDF 走**现有 pdf-worker 容器**，不新起服务：`pdf_worker` 的源文件名从写死 `source.pptx` 改为按扩展名生成（LibreOffice 原生支持 VSDX） | `services/preview/pdf_worker.py`、`deploy/Dockerfile.pdf-worker` | `test_pptx_pdf_worker.py` 补 vsdx 例（转换命令 / 输出文件名） |
| C4 | 「查看」 | 前端查看器复用 PDF 渲染链路（`PptxPdfState` 状态机：pending / ready / disabled / unsupported / too_large / failed / busy），转换未就绪时给出与 PPTX 一致的降级提示，**不得**出现空白页 | `DocumentEditorPage.tsx`、`pptxPdf.ts` | 单测覆盖 7 种状态渲染 |
| C5 | 「不同页放映切换」 | 页切换为**通用能力**：从 `PptxSlideshow` 抽出跨体裁放映组件（PPTX / PDF / VSDX 共用），页码记忆、键盘翻页、全屏降级、缩放四处行为单一实现 | 新 `Slideshow.tsx`、`PptxSlideshow.tsx` 改为其调用方 | `PptxSlideshow.test.tsx` 现有断言全绿（重构不破行为）+ 新组件单测 |
| C6 | 「不同页放映切换」 | VSDX 的「页」= PDF 的「页」（LibreOffice 转出后一页对一页），**不**解析 VSDX 内部 `pages/pages.xml` 自行分页 | 同上 | e2e 断言翻页后页码与内容变化 |
| C7 | 「不同页放映切换」 | 放映态必须可退出（Esc / 关闭按钮 / 退出全屏），退出后回到阅读器原页 | 同上 | e2e 断言 Esc 退出后回到阅读态 |
| C8 | （隐含：不进文本管线） | VSDX 属 `asset` kind，天然不进双链 / 图谱 / 全文索引 / Markdown 导出；**不得**让它被文本管线误伤（I1 的既有保证） | `kinds.py` | `test_documents_kind_matrix.py` |
| C9 | （隐含：备份往返） | VSDX 作为原件族进备份（`asset_file_key` 已覆盖 asset 族，`content_type` 需在备份枚举里出现） | `workspace_backup.py` / `backup_io.py` | 备份往返测试补 vsdx 一条 |
| C10 | （隐含：体积） | `.vsdx` 单文件上限沿用 `MAX_ASSET_BYTES`（32 MB），**不**单独放宽 | `importers/formats.py` | 单测断言超限拒绝 |

## 现状核实（非推测）

| # | 现象 | 位置 | 影响 |
|---|---|---|---|
| 1 | 项目**零 Visio 代码**：全仓 `rg "\bvisio\b\|\bvsdx\b\|\bvsd\b"` 仅 5 处「对标 Visio 模板」文案 | `bpmn_builtins.py:129` 等 | 从零开始，无历史包袱也无既有实现可抄 |
| 2 | 现有 10 种 `content_type`，无 visio / vsdx | `models.py:43-58` | 需新增常量 + 入 `ASSET_CONTENT_TYPES` |
| 3 | `kind_of()` 是体裁判定**唯一入口**（ADR 0203 I1），`ASSET_CONTENT_TYPES` 成员自动归 `asset` | `kinds.py:60-76` | 只需把 `vsdx` 加进集合，**无需**改 `kind_of` 分支 |
| 4 | `ASSET_FORMATS` 已有 12 条扩展名映射，`.pptx` / `.ppt` 为现成范例 | `importers/formats.py:52-74` | 加两条 `.vsdx` / `.vsd` 即可 |
| 5 | **pdf-worker 容器已存在**，但源文件名写死 `source.pptx` | `pdf_worker.py:158-159` | 改 3 行即可支持任意后缀；LibreOffice 原生支持 VSDX 导入 |
| 6 | **PPTX 放映已完整实现**：全屏降级 / 键盘翻页 / 0.5–2.5x 缩放 / 页码 localStorage 记忆 / 标记笔 | `PptxSlideshow.tsx`（全文） | 抽通用组件后 PPTX / PDF / VSDX 三方共用，避免三套翻页逻辑 |
| 7 | 前端**无 VSDX 解析库**（`package.json` 无 jszip / fflate / pako） | `frontend/package.json` | 排除「前端自解析 VSDX」路线（Visio 形状库庞大，自绘不可行） |
| 8 | `DocumentEditorPage` 按 `content_type` 分派渲染，PPTX 走 `isPptxAsset` 分支 | `DocumentEditorPage.tsx:1454` | VSDX 需在同处分派，走 PDF 链路 |
| 9 | PDF 查看器已存在且支持多页 | 前端 PDF 渲染链路 | C5 抽出放映组件后，PDF 也顺带获得放映能力（净收益） |

## 方案取舍（详见 ADR 0238）

| 路线 | 做法 | 结论 |
|---|---|---|
| **A. 前端解析 VSDX** | `fflate` 解 ZIP → 解析 `pageN.xml` → 自绘 SVG | **排除**：Visio 形状库（模具 / 连接点 / 几何公式）远超自绘能力边界，保真度不可接受 |
| **B. 服务端转 PDF**（采纳） | 复用 pdf-worker 的 LibreOffice，VSDX → PDF → 现有 PDF 查看器 + 抽出放映组件 | **采纳**：保真度最高、零新增基础设施、与 ADR 0129 架构一致 |
| **C. 仅原件存档 + 外部打开** | 当普通 asset 下载后用 Visio 打开 | **排除**：不满足「查看 + 页切换」 |

## 未决问题

- [x] **Q1 体裁取值**：`vsdx` 还是 `visio`？→ **`vsdx`**（ADR 0203 D14「用中性格式名而非第三方产品名」，与 `pdf` / `pptx` / `xlsx` 一致）
- [x] **Q2 转换路线**：→ **B（服务端 LibreOffice 转 PDF）**
- [x] **Q3 放映组件**：只给 VSDX 写一套，还是抽通用组件？→ **抽通用组件**（PPTX / PDF / VSDX 共用，避免三套翻页逻辑；PDF 顺带获得放映能力）
- [x] **Q4 是否支持编辑**：→ **不支持**，明确排除（技术栈完全不同）
- [x] **Q5 旧版 `.vsd`**：→ **支持导入**（LibreOffice 能读），但转换保真度低于 `.vsdx`，ADR 里写明风险

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论（Q1–Q5 见上）
- [ ] 需求方确认卡片（S2：确认后进入 ADR 评审，H5）
- [ ] ADR 0238 评审通过（Accepted）后方可写码
