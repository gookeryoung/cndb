# ADR 0238: Visio 图文档（VSDX）查看与多页放映

Status: Implemented（全期落地，2026-12-08）
Date: 2026-12-08
Related: `src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/services/importers/formats.py`、`src/cndb/plugins/documents/services/preview/pdf_worker.py`、`src/cndb/plugins/documents/services/preview/pdf_converter.py`、`src/cndb/plugins/documents/services/preview/office.py`、`deploy/Dockerfile.pdf-worker`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/documents/pptxPdf.ts`、`frontend/src/pages/documents/PptxSlideshow.tsx`、`frontend/src/pages/documents/PptxSlideshow.test.tsx`
新增（本期拟创建）：`frontend/src/pages/documents/Slideshow.tsx`、`frontend/src/pages/documents/Slideshow.css`、`frontend/src/pages/documents/Slideshow.test.tsx`
需求卡片: `docs/requirements/0238-visio-document-viewer.md`（需求原文与约束编号的唯一副本）
上游：ADR 0025（原件族原样存档）、ADR 0129（服务端 PDF 衍生预览 / pdf-worker 容器）、ADR 0203 D14（体裁取中性格式名）与 I1（`kind_of()` 唯一入口）、ADR 0087（原件存档模式先例）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C10。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「visio 图文档」 | 新增 `CONTENT_TYPE_VSDX = "vsdx"` 入 `ASSET_CONTENT_TYPES`；`kind_of()` 自动归 `asset`（D1） |
| C2 | 「visio 图文档」 | `ASSET_FORMATS` 加 `.vsdx` / `.vsd` 两条（D1） |
| C3 | 「查看」 | 复用 pdf-worker 容器；源文件名按扩展名生成，不写死 `source.pptx`（D2） |
| C4 | 「查看」 | 复用 `PptxPdfState` 七态状态机，未就绪时与 PPTX 同款降级提示（D3） |
| C5 | 「不同页放映切换」 | 抽 `Slideshow` 通用组件，PPTX / PDF / VSDX 三方共用（D4） |
| C6 | 「不同页放映切换」 | VSDX 的「页」= 转出 PDF 的页，不解析 `pages/pages.xml`（D5） |
| C7 | 「不同页放映切换」 | Esc / 关闭按钮 / 退出全屏三条退出路径，退出回原页（D4） |
| C8 | （隐含：不进文本管线） | `asset` kind 天然排除，`kind_of()` 既有保证（D1） |
| C9 | （隐含：备份往返） | 原件族走既有 `asset_file_key` 备份链路，无需新分支（D6） |
| C10 | （隐含：体积） | 沿用 `MAX_ASSET_BYTES` = 32 MB，不单独放宽（D1） |

决策结论只在「决策记录」写一次；本节不重复。

## Context（现状核实，非推测）

| # | 事实 | 位置 | 对本设计的影响 |
|---|---|---|---|
| 1 | 全仓零 Visio 代码，仅 5 处「对标 Visio 模板」文案 | `bpmn_builtins.py:129` 等 | 从零开始，无历史兼容负担 |
| 2 | 现有 10 种 `content_type`，无 visio / vsdx | `models.py:43-58` | 新增 1 个常量 |
| 3 | `kind_of()` 是体裁判定唯一入口（ADR 0203 I1）；`ASSET_CONTENT_TYPES` 成员自动归 `asset` | `kinds.py:60-76` | 只需加集合成员，**零分支改动** |
| 4 | `ASSET_FORMATS` 已有 12 条扩展名映射 | `importers/formats.py:52-74` | 加 2 条 |
| 5 | pdf-worker 已存在，源文件名写死 `source.pptx` | `pdf_worker.py:158-159` | 改 3 行支持任意后缀 |
| 6 | PPTX 放映已完整：全屏降级 / 键盘翻页 / 0.5–2.5x 缩放 / 页码记忆 / 标记笔 | `PptxSlideshow.tsx` | 抽出后三方共用 |
| 7 | 前端无 VSDX 解析库 | `frontend/package.json` | 排除路线 A |
| 8 | `DocumentEditorPage` 按 `content_type` 分派，PPTX 走 `isPptxAsset` | `DocumentEditorPage.tsx:1454` | VSDX 同处分派 |
| 9 | LibreOffice 原生支持 VSDX 导入 | LibreOffice 官方能力 | 路线 B 可行 |

## 决策记录（唯一决策台账）

| # | 决策 | 取舍理由 | 替代方案与否决原因 |
|---|---|---|---|
| **D1** | 体裁取值 `vsdx`（非 `visio`），入 `ASSET_CONTENT_TYPES`；扩展名 `.vsdx` + `.vsd` 共用该 `content_type` | ADR 0203 D14 已定「体裁用中性格式名而非第三方产品名」，与 `pdf` / `pptx` / `xlsx` 一致。`.vsd` 与 `.vsdx` 都是 Visio 图，同归一类，靠 `asset_suffix` 区分（与 `.ppt`/`.pptx` 同款处理） | `visio`：违反 D14；分设 `vsd`/`vsdx` 两个 type：无能力差异，徒增分支 |
| **D2** | 转换复用 pdf-worker 容器，源文件名按扩展名生成 | 零新增基础设施；LibreOffice 原生读 VSDX；与 ADR 0129 架构一致。**不**在 API 进程内跑 soffice（ADR 0129 的安全边界） | 新起 visio-worker：重复容器与运维面；API 内联转换：破坏隔离边界 |
| **D3** | 前端复用 `PptxPdfState` 七态状态机 | 同一套「转换排队 / 就绪 / 不可用」语义，用户心智一致；不因 VSDX 再发明一套状态 | 新写一套状态：两处状态机漂移 |
| **D4** | 抽 `Slideshow` 通用组件，PPTX / PDF / VSDX 共用 | 翻页 / 缩放 / 全屏降级 / 页码记忆只有一份实现；PDF 顺带获得放映能力（净收益）。`PptxSlideshow` 改为其调用方，现有断言须全绿（重构不破行为） | 只给 VSDX 写一套：三套翻页逻辑，改一处漏两处 |
| **D5** | VSDX 的「页」= 转出 PDF 的页，**不**解析 `pages/pages.xml` | LibreOffice 转 PDF 时已按 Visio 页序分页，一页对一页；自解析 VSDX 需实现 ZIP 解包 + XML 解析 + 页序判定，且与渲染结果可能不一致（渲染走 LibreOffice） | 自解析分页：两套页序来源，必然分家 |
| **D6** | 备份走既有原件族链路，不新增分支 | `asset` kind 已由 `asset_file_key` 覆盖；`content_type` 是自由字符串列，无枚举约束 | 新增备份分支：违反「单一实现」 |
| **D7** | `.vsd`（旧二进制格式）支持导入但标注保真度风险 | LibreOffice 能读，但旧格式的复杂形状可能降级；`.vsdx` 是推荐格式 | 只支持 `.vsdx`：用户手里的旧文件无处安放；静默支持 `.vsd` 不标注：出问题无法解释 |

## 决策细节

### D1 体裁与导入

- `models.py`：`CONTENT_TYPE_VSDX = "vsdx"`，加进 `ASSET_CONTENT_TYPES`
- `kinds.py`：**零改动**（集合成员自动归 `asset`，这是 I1 的设计意图）
- `importers/formats.py`：
  ```python
  ".vsdx": AssetFormat(CONTENT_TYPE_VSDX, "application/vnd.ms-visio.drawing", "Visio"),
  ".vsd":  AssetFormat(CONTENT_TYPE_VSDX, "application/vnd.ms-visio.drawing", "Visio"),
  ```
- 体积：沿用 `MAX_ASSET_BYTES`（32 MB），不单独放宽

### D2 转换入口

`pdf_worker.py:158-159` 现为：

```python
source = workdir / "source.pptx"
```

改为按调用方传入的扩展名生成（LibreOffice 靠后缀识别格式，文件名本身无所谓）：

```python
source = workdir / f"source{suffix}"
```

`pdf_converter.py` 的客户端请求需带后缀（或由 API 侧按 `asset_suffix` 传入）。**Dockerfile 不改**：LibreOffice 镜像本身已支持 VSDX 导入过滤器。

### D3 前端状态机

复用 `pptxPdf.ts` 的 `PptxPdfState` 七态（`pending` / `ready` / `disabled` / `unsupported` / `too_large` / `failed` / `busy`）与轮询退避（2s → 3s → 5s，累计 ≤60s）。VSDX 只在 `content_type` 判定处分流到同一套读取逻辑，不复制轮询代码。

### D4 通用放映组件

从 `PptxSlideshow.tsx` 抽出以下能力到 `Slideshow.tsx`：

| 能力 | 现状（PptxSlideshow） | 抽出后 |
|---|---|---|
| 全屏 | `requestFullscreen` + 失败降级固定覆盖层 | 保留，组件内 |
| 翻页 | 键盘 / 按钮 / 左右点击区 | 保留，组件内 |
| 缩放 | 0.5–2.5x，步进 0.25 | 保留，组件内 |
| 页码记忆 | `storageKey` → localStorage | 保留，组件内 |
| 标记笔 | canvas 覆盖 | **PPTX 专属**，以 `renderAnnotation` 之类的插槽保留；PDF / VSDX 不启用 |
| 页面渲染 | `renderSingleSlide(index)`（pptx-preview 库） | **插槽化**：`renderPage(index) => ReactNode` |

`PptxSlideshow` 改为 `Slideshow` 的调用方，传 pptx 专属的 `renderPage` + 标记笔；PDF / VSDX 传各自的页渲染。**验收**：`PptxSlideshow.test.tsx` 现有断言全绿（重构不破行为）。

### D5 页序

VSDX → PDF 由 LibreOffice 按 Visio 页序输出；前端只需按 PDF 页数翻页。**不**读 `pages/pages.xml`。

### D6 备份

`content_type` 在 `documents` 表是 `String(32)` 自由列，无 CHECK 约束；备份按 `asset_file_key` 是否非空判定原件族，与 `content_type` 取值无关。**结论：备份代码零改动**，但需补一条往返测试确认 VSDX 文档能被正确导出 / 导入。

### D7 `.vsd` 保真度

在导入提示与文档帮助里写明：旧版 `.vsd` 能打开，但复杂形状（自定义模具 / 部分连接点公式）可能降级；建议另存为 `.vsdx`。**不**在技术上阻止 `.vsd` 导入。

## 影响面

**数据**：无表结构变更（`content_type` 是自由字符串列，新增取值不需要迁移）。历史数据不受影响。

**接口**：`POST /api/v1/workspaces/{wid}/documents/import` 的白名单扩展；`GET /{wid}/documents/{did}/asset/pdf` 的转换入口扩展（按后缀分发）。响应结构不变。

**前端**：导入文件选择器加 `.vsdx` / `.vsd`；`DocumentEditorPage` 增加 VSDX 分派；`PptxSlideshow` 重构为 `Slideshow` 调用方。

**体积**：无新增前端依赖（放映组件是自研抽取，不引库）；pdf-worker 镜像不变（LibreOffice 已支持）。

**安全**：VSDX 与 PPTX 走同一隔离容器（非 root / 只读根 / tmpfs / 无外网 / 超时 / 体积上限 / 并发 1），边界不放松。

## 测试策略

| 层 | 覆盖 |
|---|---|
| 后端单测 | `test_documents_kind_matrix.py` 补 vsdx 行；`test_documents_import_formats.py` 补 `.vsdx`/`.vsd` 映射；`test_pptx_pdf_worker.py` 补后缀传递与转换命令 |
| 后端集成 | 备份往返含一条 VSDX 文档 |
| 前端单测 | `Slideshow.test.tsx`（翻页 / 缩放 / 页码记忆 / 退出）；`PptxSlideshow.test.tsx` 现有断言全绿（重构不破行为）；VSDX 七态渲染 |
| e2e | 导入 `.vsdx` → 转换就绪 → 看到首页 → 翻到第 2 页（页码与内容变化）→ 进放映 → Esc 退出回原页 |

## 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端体裁 + 导入白名单 + pdf-worker 后缀支持 + 单测 | 低（纯增量，不动既有分支） |
| **P1** | 前端 VSDX 分派 + 复用 PDF 状态机 + 七态渲染单测 | 低（复用既有链路） |
| **P2** | 抽 `Slideshow` 通用组件 + `PptxSlideshow` 改调用方 + PDF/VSDX 接入 + e2e | 中（重构既有组件，须保证 PPTX 行为不破） |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/services/importers/formats.py`、`src/cndb/plugins/documents/services/preview/pdf_worker.py` | `tests/test_documents_kind_matrix.py`、`tests/test_documents_import_formats_registry.py`、`tests/test_pptx_pdf_worker.py` | `cdda15f1` |
| P1 | 已落地 | `frontend/src/pages/documents/DocumentAssetView.tsx`、`frontend/src/components/Document/docFormat.ts`、`frontend/src/api/documents.ts` | `frontend/src/pages/documents/DocumentAssetView.test.tsx`（3 例） | `d17081fa` |
| P2 | 已落地 | `frontend/src/pages/documents/Slideshow.tsx`、`frontend/src/pages/documents/PptxSlideshow.tsx`、`frontend/src/pages/documents/VisioSlideshow.tsx` | `frontend/src/pages/documents/Slideshow.test.tsx`、`frontend/src/pages/documents/VisioSlideshow.test.tsx`、`frontend/src/pages/documents/PptxSlideshow.test.tsx`（11+7+10 例） | `f640e441` |

## 交接

- 当前阶段：**全期落地**（P0 `cdda15f1` / P1 `d17081fa` / P2 本提交）
- 下一步：P0 后端体裁 + 导入白名单 + pdf-worker 后缀支持 → P1 前端分派 → P2 抽 Slideshow（评审确认：D4 接受重构、D7 支持 .vsd、P0+P1 先上线）
- 已知坑：
  ① **`kind_of()` 不得新增分支** —— 把 `vsdx` 加进 `ASSET_CONTENT_TYPES` 就会自动归 `asset`，这是 ADR 0203 I1 的设计意图；写裸 `content_type == "vsdx"` 会让新体裁被文本管线误伤
  ② **pdf_worker 的源文件名不能写死** —— LibreOffice 靠后缀识别格式，写死 `source.pptx` 会让 VSDX 被当 PPTX 解析后报 422
  ③ **抽 `Slideshow` 时 PPTX 行为必须不破** —— `PptxSlideshow.test.tsx` 现有断言是回归网，重构前先跑一遍确认全绿
  ④ **标记笔是 PPTX 专属** —— PDF / VSDX 不启用，抽组件时用插槽而非开关，避免“三个体裁都渲染一个用不上的 canvas”
  ⑤ **`.vsd` 旧格式保真度有限** —— LibreOffice 能读但复杂形状可能降级，导入提示与帮助文档必须写明，不能静默降级
  ⑥ **页序只认 PDF** —— 不读 `pages/pages.xml`；两套页序来源必然分家（D5）
- 评审结论（2026-12-08 人工确认）：
  1. D4 抽 `Slideshow` 重构**接受** —— 三方共用一套翻页逻辑，PDF 顺带获得放映能力
  2. D7 `.vsd` **支持**，按 D7 写明保真度风险
  3. 分期：**P0 + P1 先上线**（能看），**P2 放映重构单独一期**
