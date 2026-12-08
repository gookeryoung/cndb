# 需求卡片：PPTX 预览 / 放映的 PDF 缓存命中快路径

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0240
- 分级：**S2**（改动缓存契约 + 新增读取端点 + 改动放映引擎选择；涉及缓存口径、不变量与前端降级路径）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0240-pptx-pdf-cache-hit-fast-path.md`（Proposed，等评审）
- 关联前序：
  - `docs/adr/0129-pptx-async-pdf-preview.md`（服务端 PDF 衍生件、pdf-worker、七态状态机）
  - `docs/adr/0238-visio-document-viewer.md` D4（通用 `Slideshow` 放映层与 PDF 适配层先例）
  - 需求 0128（PPTX 客户端逐页渲染，作为永久回退路径）

## 需求原句（逐字）

> pptx文档每次加载预览和放映，都需要等待较长时间，可否设计利用缓存机制存放生成的PDF避免临时反复转，缓存内容应单独存放，不占用工作区空间。

口径澄清（已与需求方确认，2026-12-09）：

- 运行环境是**生产 docker compose 部署**（已有 `pdf-worker` 服务），不是桌面版、不是 `docker-compose.dev.yml`。
- **不考虑桌面版**：本地 / 桌面不做 LibreOffice 转换，桌面端行为保持「无 worker 即降级」不变。
- **缓存整体统筹，不拆第二个缓存根**：沿用 `CACHE_DIR` 下的独立子目录，不新增 `PPTX_PDF_CACHE_DIR` 一类平行配置。

## 现状核实（先说清「已经有了什么」）

服务端 PDF 衍生件 ADR 0129 已落地：缓存目录 `CACHE_DIR/document-pdf/<版本>/<工作区>/<asset_key>.pdf`（`CACHE_DIR` 默认 `~/.cndb/cache`，不在 `UPLOAD_DIR` 下，不计工作区配额、不进备份），带 TTL / 容量淘汰 / 孤儿清理 / 后台补扫。**因此本需求不是「从零做缓存」，而是「缓存已存在但读取路径没用上它」**：

| # | 现状 | 位置 | 后果 |
|---|---|---|---|
| 1 | 阅读器并行索取原件与 PDF，先无条件渲染客户端逐页预览，PDF 就绪后才切换 | `frontend/src/pages/documents/DocumentAssetView.tsx:406-426` | 即使 PDF 已命中磁盘缓存，每次打开仍要下载并解析整份 `.pptx` |
| 2 | 放映固定把原件 blob 交给 `PptxSlideshow`（pptx-preview 全量解析），PDF 就绪也不切换；Visio 反而已走 PDF | `frontend/src/pages/documents/DocumentAssetView.tsx:525-544`、`VisioSlideshow.tsx` | 每次放映都重新解析整份 PPTX，缓存 100% 未被利用 |
| 3 | 想「先知道是否命中」必须发一次性 `GET /asset/pdf` 并承受 200 的整份 PDF 响应；没有轻量状态查询 | `src/cndb/plugins/documents/routers/documents.py:1359-1386` | 前端无法在拉原件之前决定走哪条路 |
| 4 | 每次 200 都用 `pypdf` 解析整份 PDF 只为取页数 | `src/cndb/plugins/documents/routers/documents.py:1320-1330` | 大文件每次打开多付一次全文档解析 |
| 5 | 补扫只覆盖 `CONTENT_TYPE_PPTX`，不含 VSDX | `src/cndb/plugins/documents/services/preview/pptx_pdf.py:510` | VSDX 只能靠首次打开触发转换 |
| 6 | 状态只在进程内，跨进程无缓存命中统计 | `pptx_pdf.py:105-108` | 无法回答「命中率 / 磁盘占用」

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「每次加载预览…需要等待」 | 缓存命中时**不得**再解析原件：阅读器先查轻量状态，`ready` 即直接渲染服务端 PDF；未命中才回到现有「客户端预览 + 并行转换」路径 | `documents.py`、`DocumentAssetView.tsx`、`pptxPdf.ts` | 前端单测：命中路径不发起原件请求、不渲染 `PptxPreview`；未命中路径与今日行为一致 |
| C2 | 「和放映」 | 放映优先使用衍生 PDF：抽出 PDF 放映适配层，PPTX 放映在 PDF 就绪时走它，`pptx-preview` 仅作回退；页码与总页数来自缓存元数据 | `PptxSlideshow.tsx`、`VisioSlideshow.tsx`、新增 PDF 适配层、`DocumentAssetView.tsx` | 前端单测：PDF 就绪 → 渲染 PDF 页且不调用 `pptx-preview`；PDF 不可用 → 回退现有 10 例断言全绿 |
| C3 | 「避免临时反复转」 | 缓存命中判定与原件绑定：路径仍按 `asset_file_key` 寻址，`document.asset_file_key` 与路径不一致即不命中；覆盖导入换 key 与彻底删除按既有钩子失效 | `pptx_pdf.py`、`importer.py`、`content/trash.py` | 单测：key 不匹配不命中；覆盖后旧缓存删除；彻底删除后缓存删除 |
| C4 | 「避免临时反复转」 | 页数 / 大小 / 生成时间 / 转换器版本随 PDF 落盘为旁车元数据，`200` 响应不再每次 `pypdf` 重解析；旁车缺失时惰性重建一次 | `pptx_pdf.py`、`documents.py` | 单测：命中不调用 `PdfReader`；旁车缺失自愈 |
| C5 | 「缓存内容应单独存放」 | 口径不变：只在 `CACHE_DIR/document-pdf/` 下，不计工作区配额、不进备份、不进内容版本；**不新增**第二个缓存根目录或新配置项 | `core/config.py`、`pptx_pdf.py` | 既有 `tests/test_backup.py`、配额用例保持绿 |
| C6 | 「不占用工作区空间」 | 前端只做会话内 objectURL + react-query 内存缓存，不引入 IndexedDB / Service Worker 持久缓存；磁盘缓存是唯一持久层 | `DocumentAssetView.tsx`、`api/documents.ts` | 单测断言无新依赖；`bundle-budget` 不上升 |
| C7 | （有界） | 进程内可选热缓存必须有硬上限与显式失效，且多 worker 下不得伪装成共享（H86 口径） | `pptx_pdf.py`、`core/config.py` | 单测：上限淘汰、失效生效、多 worker 标注 |
| C8 | （补扫一致） | 补扫覆盖全部 `PDF_CONVERTIBLE_CONTENT_TYPES`（PPTX + VSDX），不只 PPTX | `pptx_pdf.py` | 单测：VSDX 缺失缓存被补入队 |
| C9 | （不重复转换） | 命中路径不得触发任何转换；同一文档同内容同时最多一次转换（单飞保留），失败冷却保留 | `pptx_pdf.py` | 单测：命中后队列长度不变 |
| C10 | （可观测） | 至少可回答「命中 / 未命中」「磁盘缓存总量」「转换耗时」，日志字段固定 | `pptx_pdf.py`、`documents.py` | 单测断言响应头 / 日志字段 |
| C11 | （兼容与降级） | 未配置 worker（409 `disabled`）时行为与今日完全一致：客户端预览 + 下载，不出现错误页；桌面端不新增能力 | `DocumentAssetView.tsx`、`pptxPdf.ts` | 既有 409 / 413 / 422 / 503 前端用例全绿 |

## 未决问题

- [x] **Q1 运行环境**：生产 docker compose（已有 `pdf-worker`）→ 不需要新增容器
- [x] **Q2 桌面端**：不考虑 → ADR 不设计本地转换，桌面保持降级
- [x] **Q3 缓存根目录**：整体统筹、不拆分 → 沿用 `CACHE_DIR/document-pdf/`
- [x] **Q4 是否引入内容哈希（sha256）做缓存键**：**不引入**——读整份原件算哈希的成本高于收益，且覆盖导入已通过「换 key + 显式失效」覆盖（ADR 决策 D3）
- [x] **Q5 是否加客户端持久缓存**：**不加**——`Cache-Control: private` + ETag 已覆盖浏览器层，重复实现只会引入失效问题（C6）

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认卡片（S2：确认后进入 ADR 评审，H5；2026-12-09 确认）
- [x] ADR 0240 评审通过（2026-12-09），已按 P0 → P1 → P2 落地
