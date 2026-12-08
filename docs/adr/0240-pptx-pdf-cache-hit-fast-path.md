# ADR 0240: PPTX 预览 / 放映的 PDF 缓存命中快路径

Status: Implemented（全期落地，2026-12-09 人工确认后实施）
Date: 2026-12-09
Related: `src/cndb/plugins/documents/services/preview/pptx_pdf.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/core/config.py`、`frontend/src/pages/documents/DocumentAssetView.tsx`、`frontend/src/pages/documents/pptxPdf.ts`、`frontend/src/pages/documents/PptxSlideshow.tsx`、`frontend/src/pages/documents/VisioSlideshow.tsx`、`frontend/src/api/documents.ts`
新增（本期拟创建）：`src/cndb/plugins/documents/services/preview/pdf_cache_meta.py`、`frontend/src/pages/documents/PdfSlideshow.tsx`
需求卡片: `docs/requirements/0240-pptx-pdf-cache-hit-fast-path.md`（需求原文与约束编号的唯一副本）
上游：ADR 0129（PDF 衍生件 / pdf-worker / 七态状态机）、ADR 0238 D4（通用放映层 + PDF 适配层先例）、需求 0128（客户端逐页预览，永久回退）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C11。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「每次加载预览…需要等待」 | 新增 `GET /asset/pdf/status`（轻量 JSON）；前端先查状态，`ready` 直接渲染 PDF，未命中才走原件 + 并行转换（D1 / D5） |
| C2 | 「和放映」 | 新增 `PdfSlideshow.tsx`（`Slideshow` 的 PDF 适配层），PPTX 在 PDF 就绪时用它放映，`pptx-preview` 仅回退（D2） |
| C3 | 「避免临时反复转」 | 命中判定 = 缓存文件存在 + 旁车里的 `asset_file_key` / `workspace_id` 与文档一致；覆盖导入与彻底删除的既有失效钩子保留（D3） |
| C4 | 「避免临时反复转」 | 旁车 `meta.json`（页数 / 字节 / 生成时间 / `CONVERTER_CACHE_VERSION`）随 PDF 原子写入；`200` 直接读旁车，缺失时惰性重建一次（D4） |
| C5 | 「缓存内容应单独存放」 | 路径与配额口径不变：`CACHE_DIR/document-pdf/…`，不新增缓存根目录、不新增配置项（D6） |
| C6 | 「不占用工作区空间」 | 前端只留 objectURL + react-query 内存缓存，不引 IndexedDB / SW，不加依赖（D7） |
| C7 | （有界） | 进程内命中页数热缓存（可选）有上限并按 mtime 淘汰；多 worker 下 `degraded_components` 如实标注（D8） |
| C8 | （补扫一致） | 补扫 `PDF_CONVERTIBLE_CONTENT_TYPES` 全量（PPTX + VSDX）（D9） |
| C9 | （不重复转换） | 命中路径不触达队列；单飞与失败冷却保留（D10） |
| C10 | （可观测） | 响应头 `X-Pdf-Cache: hit/miss` + 固定日志字段 `cache=hit|miss`、`page_count_source=sidecar|parsed`、`bytes`（D11） |
| C11 | （兼容与降级） | `disabled / unsupported / too_large / failed / busy` 一律回退今日路径；桌面端不新增能力（D12） |

决策结论只在「决策记录」写一次；本节不重复。

## Context

现状逐条核对（以代码为准）。编号沿用卡片「现状核实」表，逐条给结论：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 阅读器并行取原件与 PDF，先无条件渲染客户端预览 | `DocumentAssetView.tsx:406-426` | 缓存命中仍付整份解析成本 | 确认（C1） |
| 2 | 放映固定走 `PptxSlideshow`（原件全量解析），Visio 已走 PDF | `DocumentAssetView.tsx:525-544` | 放映完全不利用缓存 | 确认（C2） |
| 3 | 无轻量状态查询，只能拉整份 PDF 才知道是否就绪 | `documents.py:1359-1386` | 前端无法在拉原件前决策 | 确认（C1 / 新增端点） |
| 4 | 每次 200 用 `pypdf` 解析整份 PDF 取页数 | `documents.py:1320-1330` | 每次打开多付一次解析 | 确认（C4） |
| 5 | 补扫只查 `CONTENT_TYPE_PPTX` | `pptx_pdf.py:510` | VSDX 缺补扫 | 确认（C8） |
| 6 | 状态仅进程内，无命中统计 | `pptx_pdf.py:105-108` | 无法评估命中率 | 确认（C10） |
| 7 | 服务端已支持 ETag / 304 与 `private, max-age=3600` | `documents.py:1344-1355` | 浏览器层重复打开已有收益 | 排除（不需要客户端持久缓存，C6） |
| 8 | 缓存已不计配额、不进备份、TTL 30 天、2 GiB 上限 | `storage.py:134`、`tests/test_backup.py:203`、`pptx_pdf.py:440` | 「单独存放 / 不占工作区」已满足 | 排除（C5 只需保持） |
| 9 | 转换队列单飞 + 失败冷却 600s | `pptx_pdf.py:265-285` | 命中路径不能重新入队 | 确认（C9） |

**核心缺陷**：PDF 衍生件只被当作「渐进增强——迟点换上去的画面」，从未被当作**首选渲染源**；于是「缓存有没有」对首屏与放映都不产生影响。

设计目标（不变量）：

- **I1 命中即直用**：缓存命中时预览与放映都直接以 PDF 为渲染源，不再解析原件。
- **I2 缓存可丢**：任何旁车 / 元数据缺失都必须自愈重建，缓存目录被清空只影响性能，不影响可用性。
- **I3 不新增存储面**：不新增缓存根、不定新配额、不进备份与版本；工作区磁盘占用口径不变。
- **I4 降级不变**：未配置 worker、超限、失败、队列满的表现为今日行为（H45）。
- **I5 转换不重复**：命中不触达队列；同文档同内容同一时刻最多一次转换。
- **I6 单进程事实可辨**：进程内缓存多 worker 下不共享，`/ready` 的 `degraded_components` 如实标注（H86）。

> I4 已由 `docs/CONSTRAINTS.md` H45 覆盖（ADR 0129 I3）；I1 / I5 拟登记为新 H 条目，`Proposed → Accepted` 前人工确认。

## Decision

### 1. 数据模型

**零迁移、零新表**。仅新增一个**旁车元数据文件**：

```
CACHE_DIR/document-pdf/<CONVERTER_CACHE_VERSION>/<workspace_id>/<asset_file_key>.pdf
CACHE_DIR/document-pdf/<CONVERTER_CACHE_VERSION>/<workspace_id>/<asset_file_key>.meta.json
```

`<asset_file_key>.meta.json` 字段：

| 字段 | 含义 |
|---|---|
| `schema` | 旁车版本（1） |
| `cache_version` | `CONVERTER_CACHE_VERSION`，不匹配即视为未命中 |
| `workspace_id` | 冗余存一份，用于路径与文档交叉校验 |
| `asset_file_key` | 冗余存一份，覆盖导入换 key 后旧旁车不会被误用 |
| `page_count` | `pypdf` 解析结果，`null` 表示解析失败 |
| `bytes` | PDF 字节数 |
| `generated_at` | 生成时间（epoch 秒） |

旁车与 PDF 用同一套 `.part` + `os.replace` 原子写入：PDF 先落、旁车后落；旁车写失败不影响命中（读路径惰性重建，I2）。

### 2. 判定算法（唯一入口）

`pptx_pdf.py` 新增唯一命中判定：

```python
def cached_pdf_info(workspace_id: int, asset_file_key: str, *, db: Session | None = None) -> PdfCacheInfo | None
```

返回 `None` 表示未命中。判定顺序：

1. `derived_pdf_path` 合法且文件存在、非空；
2. 旁车存在、`schema` / `cache_version` 匹配、`workspace_id` 与 `asset_file_key` 与入参一致；
3. 旁车缺失或损坏 → 惰性重建（解析页数并回写旁车），仍失败则返回 `page_count=None` 但**仍算命中**（文件可用）。
4. 文档层：调用方传入的 `asset_file_key` 必须等于 `document.asset_file_key`（路由已用当前文档字段取路径，故天然成立；显式比对用于防御旁车残留）。

「是否可用 PDF」的判定入口继续收敛在 `ensure_pptx_pdf`（ADR 0129 §2），本 ADR 不改其顺序，只在 `ready` 分支附带 `PdfCacheInfo`。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `GET /{workspace_id}/documents/{doc_id}/asset/pdf/status` | **新增**。轻量 JSON，不返回 PDF 字节：`{"state": "ready|pending|disabled|unsupported|too_large|failed|busy", "page_count": 12, "bytes": 3456789, "cache": "hit"}`；权限与 `/asset/pdf` 同源（`_require_member` + `get_visible_document_or_404`） |
| `GET /{workspace_id}/documents/{doc_id}/asset/pdf` | 行为不变；`200` 追加响应头 `X-Pdf-Cache: hit`，页数改读旁车（缺失时惰性重建），不再每次 `pypdf` 全量解析 |
| `POST /{workspace_id}/documents/{doc_id}/asset/pdf` | 不变 |

状态端点与字节端点分离的理由：前端要在**拉原件之前**决定渲染路径，把「是否命中」塞进字节端点等于逼前端先下整份 PDF。

### 4. 边界与例外

1. 旁车损坏 / 缺失：按「命中但页数未知」处理，预览不受影响；放映退化为官方 PDF 阅读器的默认页码（无总页数时 `Slideshow` 已支持 `count=0` 占位）。
2. 缓存目录被清空 / 换机：全部判为未命中，回到「客户端预览 + 后台补入队」，行为与 ADR 0129 一致。
3. 覆盖导入换 `asset_file_key`：既有 `_drop_previous_asset` 同步删 PDF 与旁车；旁车里的 key 字段是第二道防线。
4. 彻底删除 / 工作区删除：既有 `invalidate_pptx_pdf` 同时删 PDF 与旁车。
5. `CONVERTER_CACHE_VERSION` 升级：旧版本目录整体不命中，由补扫按 TTL 回收（既有行为），旁车的 `cache_version` 保证不误用。
6. 多 worker：`cached_pdf_info` 只读磁盘，可跨进程；仅「页数热缓存」是进程内，标记为 degraded。
7. 桌面端 / 未配置 worker：`/asset/pdf/status` 直接返回 `disabled`，前端行为不变。

### 5. 迁移

无数据库迁移、无备份协议变更、无缓存目录搬迁。旁车为新增可选文件，旧缓存（只有 PDF 无旁车）在第一访问时惰性补齐。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 状态机 | `frontend/src/pages/documents/pptxPdf.ts` | 新增 `fetchPptxPdfStatus()`；`fetchPptxPdf` 增加「命中直取」短路：状态 `ready` 时直接取字节，不再走 202 轮询 |
| API 封装 | `frontend/src/api/documents.ts` | 新增 `assetPdfStatus()` |
| 阅读器 | `DocumentAssetView.tsx` | 先用 status 查询决定渲染源：`ready` → PDF iframe，**不挂载** `PptxPreview`、不发原件请求；非 `ready` → 今日路径不变（原件 + 客户端预览 + 并行转换） |
| 放映 | 新增 `PdfSlideshow.tsx`（`Slideshow` 的 PDF 适配层，`VisioSlideshow` 改为它的薄包装） | PPTX 放映：PDF 就绪走 `PdfSlideshow`，否则回退 `PptxSlideshow`；总页数来自 status 的 `page_count` |
| 预取 | `pptxPrefetch.ts` | 悬停时额外预取 status（体积小），让点击即命中 |

约束：不新增前端依赖；objectURL 在切换 / 卸载时 `revokeObjectURL`；`PptxSlideshow` 的既有 10 例断言零改动。

### 7. 测试清单

**判定层（单测，`tests/test_pptx_pdf_preview.py`）**：

- `cached_pdf_info`：命中 / 无 PDF / 空 PDF / 旁车缺失自愈 / 旁车 schema 或 cache_version 不匹配 / 旁车 key 与入参不一致；
- 旁车写入顺序与原子性；PDF 写失败时旁车被删除；
- `cleanup_cache` 同时清理旁车（孤儿 / TTL / 容量淘汰）；
- 补扫覆盖 VSDX。

**接口层（`tests/test_pptx_pdf_preview_api.py`）**：

- `GET /asset/pdf/status`：权限（未登录 / 非成员 / 不可见 404）、七种状态、`page_count` / `bytes` / `cache` 字段；
- `GET /asset/pdf` 200 带 `X-Pdf-Cache: hit`，且不再触发 `PdfReader`（monkeypatch 断言）；
- 命中路径不产生新转换（队列长度不变）。

**前端单测**：

- `DocumentAssetView.test.tsx`：`status=ready` 时不发 `/asset` 请求、不渲染 `doc-asset-pptx`（客户端预览容器）；直接出现 `doc-asset-pptx-pdf`；
- 非 `ready`（disabled / pending / failed）路径与今日断言一致；
- `PdfSlideshow.test.tsx`：页码 / 总页数 / 退出；
- `PptxSlideshow.test.tsx` 10 例零改动全绿（重构验收线）。

**e2e（`frontend/tests/e2e/critical/pptx-async-pdf.spec.ts`）**：

- 路由拦截 status=ready：打开即 PDF、放映走 PDF 页；
- status=202 → 200：先客户端预览，后切换（既有两条链路保持）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 旁车元数据 + `cached_pdf_info` + 状态端点 + `200` 读旁车 + 补扫覆盖 VSDX + 后端测试 | 低（对外契约只增不改） |
| **P1** | 前端 status 快路径（阅读器命中不解析原件）+ 测试 | 中（首屏分支改变，须守住 H45 降级） |
| **P2** | `PdfSlideshow` + PPTX 放映改走 PDF + 预取 status + e2e + 文档 / CHANGELOG | 中（放映是既有能力，回退路径必须完整） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案 | 把已存在的 PDF 衍生件提升为**首选渲染源**，新增轻量状态端点让前端在拉原件前决策 | 缓存已存在（ADR 0129），缺的只是读取路径的利用 | 新建第二套缓存（重复投资）；只在浏览器做缓存（跨设备 / 跨会话无效） | `pptx_pdf.py`、`documents.py`、`DocumentAssetView.tsx` |
| D2 | 放映渲染源 | PPTX 放映在 PDF 就绪时用 PDF，`pptx-preview` 回退 | PDF 渲染无需重新解析整份 OOXML，首帧稳定；ADR 0238 已用同一手法给 Visio | 继续只用客户端引擎（每次放映都重解析）；强制只留 PDF（PDF 不可用时失去放映） | `PdfSlideshow.tsx`、`DocumentAssetView.tsx` |
| D3 | 缓存键 | 仍按 `asset_file_key` 寻址，不引入内容 sha256 | 读整份原件算哈希的成本 ≥ 收益；覆盖导入已换 key 且显式失效 | 内容哈希寻址（多一次全文件读，收益仅在「同内容重复导入」的窄场景） | `pptx_pdf.py` |
| D4 | 页数来源 | 旁车 `meta.json` 随 PDF 原子落盘，读路径不再 `pypdf` 全量解析 | 每次打开解析整份 PDF 是纯浪费；页数只是元数据 | 每次现场解析（现状，纯成本）；另建表存页数（H14 迁移 + 备份纳入，过重） | `pdf_cache_meta.py`、`documents.py` |
| D5 | 状态查询形态 | 新增 `GET /asset/pdf/status` JSON 子资源 | 前端需要「先判定后取字节」，字节端点无法承担 | 复用 `HEAD /asset/pdf`（语义不清晰、无 `page_count`）；把状态塞进列表接口（泄漏到无关页面） | `documents.py` |
| D6 | 缓存位置 | 沿用 `CACHE_DIR/document-pdf/`，不新增缓存根与配置项 | 需求方明确「整体统筹、不需要分开」；现有口径已满足「单独存放、不占工作区」 | 新增 `PPTX_PDF_CACHE_DIR`（多一层配置与迁移说明，收益有限） | `core/config.py`（不改）、`pptx_pdf.py` |
| D7 | 客户端持久缓存 | 不做：只留 objectURL + 内存缓存 | 服务端 `private, max-age=3600` + ETag 已覆盖浏览器重复使用 | IndexedDB / Service Worker 缓存 PDF（失效逻辑与配额需自建，易留脏数据） | `DocumentAssetView.tsx` |
| D8 | 进程内热缓存 | 只允许「页数 / 旁车」这类可丢元数据，硬上限 + 显式失效；多 worker 标 degraded | H86：可丢组件不得伪装成共享 | 进程内缓存 PDF 字节（内存峰值不可控，多 worker 放大） | `pptx_pdf.py`、`core/runtime_mode.py` |
| D9 | 补扫覆盖 | 补扫 `PDF_CONVERTIBLE_CONTENT_TYPES` 全量 | ADR 0238 引入 VSDX 后补扫漏了它，属既有缺陷 | 只补 PPTX（VSDX 首次打开才转） | `pptx_pdf.py` |
| D10 | 命中后的副作用 | 命中路径不触达队列、不改文档、不写版本 | 命中必须是纯读 | 命中时刷新 mtime（会破坏 LRU 淘汰语义） | `pptx_pdf.py` |
| D11 | 可观测 | `X-Pdf-Cache` 响应头 + 固定日志字段 | 没有命中率就无法回答「缓存是否有效」 | 只加日志不加响应头（前端与 e2e 无法断言） | `documents.py`、`pptx_pdf.py` |
| D12 | 降级口径 | 非 `ready` 状态全部回退今日路径，桌面端不新增能力 | H45 / ADR 0129 I3 的既有承诺 | 命中失败时给错误页（阻断阅读）；桌面端内嵌 LibreOffice（需求方明确不做） | `DocumentAssetView.tsx` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：缓存真正生效——命中时预览与放映都不再解析原件，等待时间从「解析整份 PPTX」降为「取一份 PDF」；页数不再每次全量解析；补扫覆盖 VSDX；命中率可观测。
- **负向**：多一个状态端点（前端多一次小请求，可被悬停预取覆盖）；多一个旁车文件（体积可忽略）；放映渲染源从客户端引擎切到 PDF，复杂动画 / 音视频仍不还原（ADR 0129 C11 的既有边界，需要在界面上继续标注）。
- **风险与缓解**：首屏分支改变可能影响既有 e2e → 保留非 `ready` 路径零改动并以其断言为验收线（`PptxSlideshow.test.tsx` 10 例 + `DocumentAssetView.test.tsx` 既有用例）；旁车与 PDF 不一致 → 旁车只是元数据，缺失 / 损坏自愈，不影响可用性。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| PDF 衍生件与转换容器 | `pdf_worker` / `pptx_pdf.py` | 衍生件怎么生成、怎么治理不变；本 ADR 只改「怎么被用」 | ADR 0129 |
| 通用放映层 | `Slideshow.tsx` | 复用已有插槽，不新增第三套翻页逻辑 | ADR 0238 D4 |
| Visio | `VisioSlideshow.tsx` | 收敛为 `PdfSlideshow` 的薄包装，行为不变 | ADR 0238 D3/D4 |
| 客户端逐页预览 | `PptxPreview.tsx` | 保留为永久回退，命中路径不再挂载 | 需求 0128 |
| 缓存不计配额 / 不进备份 | `storage.py` / `backup_io` | 口径不变 | ADR 0024 / 0075 |
| 多 worker 共享边界 | `/api/health/ready` | 页数热缓存标 degraded | ADR 0227 / H86 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/services/preview/pdf_cache_meta.py`、`src/cndb/plugins/documents/services/preview/pptx_pdf.py`、`src/cndb/plugins/documents/routers/documents.py` | `tests/test_pptx_pdf_preview.py`、`tests/test_pptx_pdf_preview_api.py` | 3fb4b54a |
| P1 | 已落地 | `frontend/src/pages/documents/pptxPdf.ts`、`frontend/src/api/documents.ts`、`frontend/src/pages/documents/DocumentAssetView.tsx` | `frontend/src/pages/documents/DocumentAssetView.test.tsx`、`frontend/src/pages/documents/pptxPdf.test.ts` | 3fb4b54a |
| P2 | 已落地 | `frontend/src/pages/documents/PdfSlideshow.tsx`、`frontend/src/pages/documents/VisioSlideshow.tsx`、`frontend/src/pages/documents/DocumentAssetView.tsx`、`frontend/src/pages/documents/pptxPrefetch.ts` | `frontend/src/pages/documents/PdfSlideshow.test.tsx`、`frontend/src/pages/documents/PptxSlideshow.test.tsx`、`frontend/tests/e2e/critical/pptx-async-pdf.spec.ts` | 3fb4b54a |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0 / P1 / P2 全部落地并提交 `3fb4b54a`（ADR 0240）
- 已完成：需求卡片 0240、本 ADR；P0 旁车 `pdf_cache_meta.py`（`<key>.pdf.meta.json`，页数 / 字节 / 生成时间 / 版本互校验）+ `pptx_pdf.cached_pdf_info` 唯一命中入口 + 旁车随转换落盘 + 失效 / TTL / 孤儿 / 容量淘汰同步删旁车 + 补扫覆盖 VSDX + `GET /asset/pdf/status` 轻量状态 + `GET /asset/pdf` 带 `X-Pdf-Cache: hit` 且页数取旁车；P1 阅读器先查状态命中即直用（不拉原件、不挂载 `PptxPreview`）+ 未命中路径零改动；P2 `PdfSlideshow`（PDF 放映适配层）+ `VisioSlideshow` 收敛为薄包装 + PPTX 放映优先走 PDF + 悬停预取状态 + e2e 两条命中用例
- 下一步：① 人工确认 I1（命中即直用）/ I5（转换不重复）是否登记为 H 条目（H27）；② 推送后由 CI 跑全量（e2e 归 CI）；③ 部署环境实测命中前后首屏与放映耗时，回填本表与 CHANGELOG
- 已知坑：需求方仅生产 docker compose 环境（有 `pdf-worker`），桌面端不新增能力；缓存根整体沿用 `CACHE_DIR`，不拆第二个根；`PptxSlideshow.test.tsx` 10 例与 `DocumentAssetView.test.tsx` 既有用例是 P1/P2 的验收线，任何改动都必须让它们保持全绿
- 已知坑（本轮）：`make go` 因工作区里并存的另一条改动线（团队迁入工作区，改了 `frontend/src/index.css` 等共享文件）无法收窄，exit 3；已用等价定向集替代（后端 `tests/test_pptx_pdf_preview*.py` / `tests/test_backup.py` / `tests/test_app_lifespan.py`，前端 `vitest run src/pages/documents/ src/api/`）。e2e 需 webServer，本地未跑，归 CI
- 最近一次全绿：`make preflight` @ 997bd378（2026-12-09）；后端 `pytest -k "pptx or pdf or preview"` + 前端 `vitest run src/pages/documents/ src/api/`（67 files / 863 tests）@ 2026-12-09
