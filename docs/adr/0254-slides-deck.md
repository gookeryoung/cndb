# ADR 0254: 演示文稿（Slides）体裁：结构化 deck + 前端唯一布局求解 + 受控 OOXML 出口

Status: Accepted（2026-12-11 人工评审通过：D1–D14 确认，H119–H122 已登记；按 P0 → P1 实施）
Date: 2026-12-11
Related: `src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/plugins/documents/services/scene_export.py`、`src/cndb/plugins/documents/services/content_builtins.py`、`src/cndb/plugins/documents/services/charts/raster.py`、`src/cndb/plugins/documents/services/export/pdf.py`、`frontend/src/pages/documents/Slideshow.tsx`、`frontend/src/pages/documents/docCreateTypes.ts`、`frontend/src/pages/documents/DocumentEditorPage.tsx`
新增（本期拟创建）：`frontend/src/pages/documents/slides/deckSchema.ts`、`slides/blocks.ts`、`slides/slidesLayout.ts`、`slides/theme.ts`、`slides/SlideRenderer.tsx`、`slides/SlidesEditor.tsx`、`slides/builtins.ts`、`src/cndb/plugins/documents/services/slides/__init__.py`、`slides/validate.py`、`slides/snapshot.py`、`slides/pptx.py`、`slides/pdf.py`、`src/cndb/plugins/documents/services/slides_builtins.py`、`services/slides_export.py`、`tests/test_documents_slides_*.py`、`frontend/src/pages/documents/slides/*.test.ts(x)`
上游：ADR 0203（新体裁范式 + `kind_of()` 单一入口 + 内置库范式）、ADR 0185（内置只读模板库四不变量）、ADR 0249（进程内 reportlab 出图、零容器）、ADR 0238（通用放映外壳 `Slideshow`）、ADR 0048（图元 → PNG 通道）、ADR 0246（主题 token 与表面分层口径）
需求卡片: `docs/requirements/0254-slides-document.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」段落；ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用，不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。
>
> 与 ADR 0203 的关系：**不改** 0203 的体裁判定范式（`kind_of()` 单一入口、`WRITABLE_CONTENT_TYPES` 白名单、内置库 `builtin:` 前缀）。本 ADR 只新增第四个可写体裁 `slides`，并按要求拆开 0203 留下的**单一 `excluded_types()`**（D9）。
>
> 与 ADR 0238 的关系：放映外壳 `Slideshow` 原样复用（受控页码 + `renderPage(index)` 插槽），**不改**它的交互与快捷键；slides 只是把它接成第二个调用方（原来只有 PPTX / PDF / Visio 原件族）。
>
> 与 ADR 0249 的关系：PDF 出口同样走**进程内 reportlab**，不进 pdf-worker、不做镜像增量（H107 口径延伸）。区别只在「谁决定几何」——0249 是解析既有 DOCX，本 ADR 是消费前端求出的 LayoutTree。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）；同类应用三族对照见卡片 §同类应用方案对照，本 ADR 只在 D1 引用结论。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「增加演示类文档用于实现 Slides」 | 新增 `CONTENT_TYPE_SLIDES = "slides"`（`models.py`）；`kinds.py` 加 `KIND_SLIDES` + 分支；`WRITABLE_CONTENT_TYPES` 追加一行；正文 = deck JSON 存既有 `document_versions`，**零新表、零迁移**；新建入口进 `docCreateTypes.ts`（`value: 'slides'`），`contentTypeForCreate` 直通 |
| C2 | 「采取结构化描述」 | `deckSchema.ts` 定义 `SlideDeck`：`{kind:"cndb-slides", version:1, size, theme, masters, slides[]}`；block 只有 `slot` 名 + 语义内容，**无 xywh、无 raw HTML、无内联样式串**；服务端 `slides/validate.py` 做同一份 schema 的子集校验（写入口 400） |
| C3 | 「基于可组合的页面设计」 | 三层：master（4 种：cover / section / content / end，定义安全区与页码页脚槽）→ layout（3 种：title / split-left / bullets-only，定义 slot 骨架）→ block（8 种：text / bullets / image / tableRef / chartRef / quote / code / kpi）。`overrides` 只允许 `{gap, align, emphasis}` 三个有限维度 |
| C4 | 「不同主题」 | 主题 = token 集（6 色角色 / 字体对 / 8 档字号 / 圆角 / 密度 / 页标记），首期 6 套；TS `theme.ts` 与 Python `slides/services/themes.py` **同一 key 集**，键集由测试钉死（类比 `fieldTypeMeta` 键集测试）；主题只改视觉，不改页序与文案 |
| C5 | 「提供典型的模板供选用」 | 新增 `slides_builtins.py`：分类 → 模板两级，首批 6 套，每套 = deck preset（封面 / 目录 / 章节 / 内容 / 图表 / 结尾 + theme id + master 组合）；代码常量、无写端点、key 与内容 / 导出 / BPMN / 白板四套内置库**无交集** |
| C6 | 「能够导出PPTX、PDF等格式」 | `SUPPORTED_SLIDE_FORMATS = (pptx, pdf, png, slides, md)`；`slides_export.py` 做格式归一化 / MIME / 扩展名（照搬 `scene_export.py` 分层）；`pptx` 走自研受控 OOXML emitter，`pdf` 走 reportlab，`png` 走前端逐页快照打包 zip，`slides` 为源 JSON 自往返，`md` 为大纲 + 讲稿降级 |
| C7 | 「结合同类应用推荐的设计方案」 | 采纳「结构化 block + 布局引擎 + 主题 token」（D1）；**不**做绝对坐标画布、**不**引入第三方幻灯片引擎、**不**用 LibreOffice 转换自家 deck |
| C8 | （工程口径·单一几何来源） | 布局求解**只在 TS**（`slidesLayout.ts` 纯函数）；导出请求上传已求解的 LayoutTree（`POST …/export?format=pptx`，body 含 tree），服务端 `slides/validate.py` 只做 schema / 页数 ≤100 / 元素数 / 坐标在页内 / 文本长度 / asset key 白名单校验，`pptx.py` 与 `pdf.py` 只做机械翻译。设计空间 1280×720 CSS px，`1px = 9525 EMU` 只写一处常量 |
| C9 | （数据面·必须守住） | `tableRef` / `chartRef` 在导出瞬间按**导出者**权限取数并冻结为静态快照（表格 → 行快照；图表 → `charts/raster.to_png`）；无权 / 已删 / 失效 → 页面内占位 + 进响应 `degraded[]`；禁止回退创建者权限（H59 / H64 口径）；冻结后产物内不存在活引用 |
| C10 | （检索口径） | slides 参与全文检索（标题 + 讲稿 + 页文本），**不参与**双链 / 图谱 / TOC / 摘要；为此把 `kinds.py::excluded_types()` 拆成 `excluded_from_links()` 与 `excluded_from_fts()`（现状是单一集合），同步全部 4 处调用方 |
| C11 | （工程边界·不复用） | 不复用 `documents_exporttemplate`（那是 Markdown 排版配置）、不复用 `preview/pptx_pdf.py` 的 `.pptx → PDF` 衍生快路径；不新装字族（只做名称映射回落）、不新增容器 |
| C12 | （明确不做·本期） | 不做：`pptx → slides` 导入、自由画布 block、多人实时协同、幻灯片级 ACL、无头（无浏览器）导出、结构化版本 diff 视图、工作区自定义主题 / 模板落表 |

## Context

现状逐条核对（以代码为准）。沿用卡片「现状影响面」的编号，逐条给结论：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 体裁单一入口有三处需同改：`WRITABLE_CONTENT_TYPES` / `kind_of()` / `excluded_types()` | `kinds.py:45`、`:57`、`:93` | 新增体裁必须三处同时改，漏一处即「写得进去但读成文本」 | 确认（C1）；其中 `excluded_types` 需**拆开**（C10 / D9） |
| 2 | 体裁常量在 `models.py`，原件族集合单列 | `models.py:44-70` | `slides` 可写，绝不能并入 `ASSET_CONTENT_TYPES`（那会让它走只读路径） | 确认（C1） |
| 3 | 创建写入口 docstring 与白名单仍然只提 markdown / scene / bpmn | `routers/documents.py:286`、`:301` | 注释不同步会让下一个体裁又漏改；实现时必须同改 | 确认（C1） |
| 4 | 文本导出 `_EXPORTERS` 是 md/docx/pdf 的 Markdown 管道 | `services/export/__init__.py:70` | slides 必须**平行**注册（新模块），不能混进同一白名单 | 确认（C6 / C11） |
| 5 | 多格式导出分层已有成熟先例：归一化 / MIME / 扩展名 / 别名 + 薄路由 + 纯服务 | `services/scene_export.py:29`、`routers/documents.py:1040` | 照搬这套分层即可，无需发明新结构 | 确认（C6） |
| 6 | 内置库范式：代码常量 + `builtin:` 前缀 + 无写端点 + 导入期自检 | `services/content_builtins.py:68`、`:313`、`scene_builtins.py:70` | slides 模板库直接复用范式（ADR 0185 四不变量） | 确认（C5） |
| 7 | 服务端图元 → PNG 通道（Pillow）与字体候选链 | `charts/raster.py:108`、`export/pdf_fonts.py:104` | `chartRef` 快照与 PDF 出口复用，不新写第二套绘制 | 确认（C9 / C6） |
| 8 | 进程内 reportlab 出保真 PDF 的先例 | `export/pdf.py`、ADR 0249 | slides PDF 同范式 | 确认（C6 / C11） |
| 9 | 放映外壳是受控插槽组件（页码 / 缩放 / 全屏降级 / 标记笔可选） | `frontend/src/pages/documents/Slideshow.tsx:1-60` | slides 直接复用，`renderPage(index)` 渲染自家 `SlideRenderer` | 确认（C6 / P1） |
| 10 | 新建体裁清单与后端白名单是两份手工对齐的表 | `docCreateTypes.ts:24`、`:57` | 加 `slides` 选项 + `contentTypeForCreate` 直通；两侧同改 | 确认（C1） |
| 11 | 编辑器体裁分派目前有 scene / bpmn 两条分支，各自独立 lazy chunk | `DocumentEditorPage.tsx:1479`、`:1513` | slides 需第三条分支 + 独立 chunk（H31 / H96） | 确认（C1） |
| 12 | 前端已有 `html2canvas-pro` / `jspdf`（按需动态 import） | `frontend/package.json` | PNG 逐页快照可复用，无需新依赖 | 确认（C6 / C7） |
| 13 | `excluded_types()` 被 4 处直接引用做 SQL 过滤（图谱 / 反链 / 引用） | `content/graph.py:101`、`content/links.py:74`、`references.py:340`、`search.py`（经 `parse`） | 拆分成两个函数后必须逐处改，且**语义不能互换**（slides 要进 FTS，但不进链接） | 新增（C10 / D9） |
| 14 | 分享页 / 备份 / 复制 / 移动按 kind 走既有通道 | `routers/public.py`、`services/workspace_backup.py`、`services/move.py` | 预期零改动；ADR 要求逐条确认（P1 验收项） | 确认（C1） |

**核心缺陷（需求要补的）**：现有三种可写体裁（markdown / scene / bpmn）都是「一份文本或一份图形正文」，**没有一种体裁能表达「有页序、有版式、换主题不破版、且能导出可编辑 PPTX」的内容**。原件族的 `.pptx` 是只读存档，导不出可编辑结果；Markdown 能用 `---PAGE---` 分页却没有任何版式概念。

设计目标（不变量）：

- **I1 内容与版式解耦**：deck JSON 只表达「这一页有什么内容、进哪个 slot、哪些有限覆盖」；几何一律由求解器产出。换主题 / 换模板 / 换视口不得要求改正文。
- **I2 布局单一实现**：TS `slidesLayout.ts` 是唯一求解器；服务端只校验 + 机械翻译。同一 LayoutTree 经 PPTX 与 PDF 两条出口，元素数量 / 位置 / 字号必须一致。
- **I3 可编辑出口**：PPTX 必须是「标题是标题、正文是正文、图片是图片」的原生形状，不是整页贴一张图。
- **I4 导出瞬间冻结数据**：`tableRef` / `chartRef` 按导出者权限取数并冻结；产物内**不得**残留活引用；无权一律 fail-closed 并进 `degraded[]`。
- **I5 零容器零新依赖**：不新增运行依赖、不新增容器、不新装字族；PPTX 由自研 emitter 写 OOXML，PDF 走 reportlab，PNG 走浏览器快照。
- **I6 体裁单一入口不破**：`content_type → kind` 仍只在 `kind_of()`；新增分支不得引入裸 `content_type == "…"` 比较（H76）。

> 跨需求长期生效的不变量须在 `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)（H27）。**已登记**（2026-12-11 人工确认）：
> - **H119**（I1 + I2）：slides 的几何只由 `slidesLayout.ts` 求解，服务端不得做排版决策；同一 LayoutTree 两类出口的元素数量 / 位置 / 字号必须一致。
> - **H120**（I3）：slides 的 PPTX 出口必须是原生可编辑形状，禁止整页位图化。
> - **H121**（I4）：slides 的 `tableRef` / `chartRef` 导出瞬间按导出者权限冻结，产物内不得残留活引用，无权 fail-closed 并记 `degraded`。
> - **H122**（I5）：slides 零容器 / 零新增依赖 / 不新装字族（H107 延伸），PPTX 用受控 OOXML emitter。
> - 另需拆分既有 **H76 的配套实现**：`excluded_types()` → `excluded_from_links()` / `excluded_from_fts()`（不改 H76 条文，只改它的落点）。

## Decision

### 1. 数据模型

无 DDL、无迁移、零新表。正文是 deck JSON，存在既有 `document_versions.content`：

```jsonc
{
  "kind": "cndb-slides",
  "version": 1,
  "size": { "w": 1280, "h": 720 },        // 固定 16:9 CSS px 设计空间
  "theme": "graphite",                     // 主题 id（6 套之一）
  "masters": ["cover", "content"],         // 本 deck 用到的 master（可裁剪）
  "slides": [
    {
      "id": "s1",
      "master": "cover",
      "layout": "title",
      "notes": "开场 30 秒",
      "blocks": [
        { "id": "b1", "slot": "title", "type": "text", "text": "季度经营复盘" },
        { "id": "b2", "slot": "subtitle", "type": "text", "text": "2026 Q4 · 产品部" }
      ],
      "overrides": { "gap": "md", "align": "center", "emphasis": "high" }
    }
  ]
}
```

| 层 | P0 取值 | 说明 |
|---|---|---|
| master | `cover` / `section` / `content` / `end` | 页级框架：安全区、页码槽、页脚槽。**不含**具体 block 位置 |
| layout | `title` / `split-left` / `bullets-only` | slot 骨架（slot 名 + 相对权重），几何由求解器算 |
| block | `text` / `bullets` / `image` / `tableRef` / `chartRef` / `quote` / `code` / `kpi` | 只声明内容 + 目标 slot |
| overrides | `gap` / `align` / `emphasis` | 三个有限维度，**无 xywh** |

禁项（`deckSchema.ts` 与 `validate.py` 双侧校验）：block 内不得出现 `x` / `y` / `width` / `height` / `style` / `html` / `dangerouslySetInnerHTML` 等键；出现即 400。

### 2. 判定与求解入口（唯一实现）

**体裁判定**（后端，唯一）：

```python
# kinds.py
KIND_SLIDES = "slides"
WRITABLE_CONTENT_TYPES = (..., CONTENT_TYPE_SLIDES)


def kind_of(content_type, is_folder=False) -> str:  # 追加分支
    if key == CONTENT_TYPE_SLIDES:
        return KIND_SLIDES


def excluded_from_links() -> tuple[str, ...]:  # 双链 / 图谱 / 引用
    return (CONTENT_TYPE_SCENE, CONTENT_TYPE_BPMN, CONTENT_TYPE_SLIDES)


def excluded_from_fts() -> tuple[str, ...]:  # 全文索引（正文不能进文本管线的）
    return (CONTENT_TYPE_SCENE, CONTENT_TYPE_BPMN)  # slides 不在内（C10）
```

> `excluded_types()` 保留为**兼容别名**（`return excluded_from_links()`）并标注 deprecated？**不保留** —— 保持单一权威（H72 精神）：拆分时把 4 处调用方按语义各改到正确的那个函数，删掉旧函数，避免「两个名字一个语义」的新歧义。

**布局求解**（前端，唯一）：

```ts
// slides/slidesLayout.ts —— 纯函数、零 DOM、零依赖
export function layoutDeck(deck: SlideDeck, theme: SlideTheme): SlideLayoutTree

export interface SlideLayoutTree {
  size: { w: number; h: number }
  slides: Array<{
    id: string
    frames: Array<{ slot: string; x: number; y: number; w: number; h: number }>
    elements: Array<{
      blockId: string
      kind: 'text' | 'image' | 'table' | 'chart' | 'code' | 'kpi' | 'quote'
      frame: { x: number; y: number; w: number; h: number }
      // 样式已解析成主题 token 的**最终值**（导出端不再查主题）
      fontSize: number; lineHeight: number; color: string; align: 'left'|'center'|'right'
      payload: unknown   // 各 kind 的内容
    }>
  }>
}
```

确定性口径：布局与字体无关（字号由主题字号阶给出，不测量字宽自适应）；所有坐标为整数 px；同一 deck + 同一主题必须逐字节产出同一 LayoutTree。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `POST /{wid}/documents` | `content_type` 白名单接受 `slides`（默认正文为空 deck） |
| `PUT /{wid}/documents/{id}/content` · `/draft` | slides 走**同一**入口，但校验 deck JSON schema（非法 400） |
| `GET /{wid}/documents/{id}/export?format=slides` | 新增：源 JSON 自往返（`application/json`，扩展名 `.slides.json`） |
| `POST /{wid}/documents/{id}/export?format=pptx\|pdf\|png` | 新增：请求体携带前端求解出的 `SlideLayoutTree`；`png` 返回 zip |
| `GET /api/v1/document-templates/slides` · `.../{key}` | 新增：内置模板库列表 / 详情（只读） |
| `GET …/public/share/{token}` | 分享页按 `kind=slides` 渲染只读 deck（P1） |

> 导出为什么用 `POST`：需要携带 LayoutTree（体量随页数增长，塞 URL 不现实）。这是**新增**契约，不改变既有 `GET …/export` 的语义（既有格式仍是 GET）。形式对照：`GET …/export?format=md|docx|pdf` 保持原样。

### 4. 边界与例外

1. **页数上限 100 页、单页元素上限 40、文本块 ≤ 2000 字**：超限写入口 400（不静默截断）。
2. **`tableRef` / `chartRef` 快照**：取数失败不阻断导出，落为占位块 + `degraded[]`；响应头 `X-Export-Degraded: slides:<reason>`。
3. **主题缺失 / 未知名**：回落 `graphite`（默认主题），不报错、不改正文。
4. **LayoutTree 与 deck 不一致**（页数 / blockId 对不上）：400 `layout_mismatch`，不猜。
5. **PNG 导出依赖浏览器**：无头环境（P3 之前）返回 400 `png_requires_browser`，提示用 PPTX / PDF。
6. **分享页是只读**：不复用编辑器 chunk，只加载 `SlideRenderer`（懒加载独立 chunk）。
7. **PDF 字体**：复用 `pdf_fonts` 候选链 + 名称映射回落，未命中走默认字族（不新装字族）。

### 5. 迁移

无。存量文档 `content_type` 不含 `slides`，行为零变化；`excluded_types()` 拆分是纯重构（4 处调用方语义逐一确认后改完，测试矩阵锁死）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 模型 | `slides/deckSchema.ts`（新） | `SlideDeck` 类型 + `parseDeck()` + 禁项校验 |
| 组合 | `slides/blocks.ts`（新） | 8 种 block 的渲染元数据与 `accepts: slotKind[]` |
| 求解 | `slides/slidesLayout.ts`（新） | `layoutDeck()`：master 安全区 → layout slot 骨架 → block 装箱 |
| 主题 | `slides/theme.ts`（新） | 6 套主题 token，键集与 Python 镜像一致 |
| 渲染 | `slides/SlideRenderer.tsx`（新） | `SlideLayoutTree` → SVG / DOM（缩放由外层 `transform: scale`） |
| 编辑 | `slides/SlidesEditor.tsx`（新） | 左页列表 / 中画布 / 右内容与讲稿；独立 lazy chunk（H31 / H96） |
| 内置 | `slides/builtins.ts`（新） | 6 套模板 preset（P1 与服务端 key 对齐） |
| 分派 | `DocumentEditorPage.tsx` | 第三条体裁分支 `isSlidesDoc`，加载 `SlidesEditor` |
| 新建 | `docCreateTypes.ts` | 加 `slides` 选项与直通映射 |
| 放映 | 复用 `Slideshow.tsx` | `renderPage(index)` → `SlideRenderer` |

### 7. 测试清单

**schema / 判定（后端单测）**：`tests/test_documents_slides_schema.py`（合法 deck / 缺键 / 禁项键 / 页数超限 / 文本超长 → 400）；`tests/test_documents_kind_matrix.py` 扩矩阵（`slides` → `KIND_SLIDES`、白名单、`excluded_from_links` 含 / `excluded_from_fts` 不含）。

**布局求解（前端纯函数）**：`slidesLayout.test.ts`（幂等、无重叠、越界 0、6 主题 × 3 layout × 8 block 组合矩阵；golden fixtures）。

**出口**：`tests/test_documents_slides_export.py`（pptx zip 部件齐全 + XML 可解析 + 坐标在页内 + 原生形状数 > 0；pdf 页数正确；`degraded` 响应头）；`tests/test_documents_slides_snapshot.py`（他人私有表 / 已删表 → 占位 + `degraded`，fail-closed）。

**交叉断言（I2）**：同一 LayoutTree 经 pptx 与 pdf 两条出口，元素数量 / 位置 / 字号一致（比对解析后的形状列表）。

**前端集成**：`SlidesEditor.test.tsx`（增删页 / 换 layout / 换主题不丢内容）、`SlideRenderer.test.tsx`、`DocumentEditorPage` 体裁分派回归。

**e2e**：`document-slides.spec.ts`（新建 → 填内容 → 切主题 → 放映翻页 → 导出 pptx 有原生形状）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 体裁 + deck schema + 求解器 + 预览 / 放映 + PPTX / PDF 出口 | 中（受控 OOXML emitter 是全新代码面，需 golden 锁） |
| **P1** | 讲稿面板与放映备注、PNG zip、分享页只读渲染、检索接入、6 套模板 preset、`excluded_types` 拆分落地 | 中（检索口径拆分影响 4 处调用方） |
| **P2** | 工作区自定义模板 / 主题落表（随备份往返）、结构化版本 diff、权限矩阵补全 | 中 |
| **P3** | 无头导出（Python 求解器 + 与 TS 版 golden 对拍），支持 `png` 无浏览器 | 高（双实现漂移，需 fixtures 对拍） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 总体方案 | **结构化 block + 布局引擎 + 主题 token** | 卡片 §同类应用方案对照：只有这条路能同时做到「换主题不破版」与「导出可编辑 PPTX」 | ①绝对坐标画布（PowerPoint / Canva）：无结构，换主题 / 换模板不可做，与 C2 冲突；②Markdown-first（Marp / Slidev / reveal）：靠 DSL + CSS 出主题，组合性弱、PPTX 出口保真差 | `deckSchema.ts`、`slidesLayout.ts` |
| D2 | 体裁命名 | `content_type = "slides"`（中性格式名） | ADR 0203 D14 口径：不叫 `reveal` / `gamma` 等第三方产品名；引擎可换、存储格式稳定 | 用 `pptx` 作体裁名：与原件族 `.pptx` 存档语义撞车 | `models.py`、`kinds.py` |
| D3 | 布局求解放哪一端 | **前端唯一实现**（TS 纯函数），导出上传 LayoutTree | 预览必须零延迟；导出是「把已定好的几何机械翻译」，服务端不该二次排版（二次排版必然与预览不一致） | ①服务端唯一求解（预览要往返或降级为近似）；②双端各解一次（两套几何必然漂移，P3 才用 fixtures 对拍解决） | `slidesLayout.ts`、`slides/validate.py` |
| D4 | PPTX 生成方式 | **自研受控 OOXML emitter** | 需求 C6 要求「可编辑 PPTX」；自研能保证标题 / 正文 / 图片是原生形状，且零新依赖（I5） | ①引入 pptxgenjs 类库（新依赖 + 体积 + Chrome 81 门禁）；②LibreOffice 转自家 deck（字体替换与几何不可控，且要新容器，破 H107） | `slides/pptx.py` |
| D5 | PDF 生成方式 | **进程内 reportlab**（同 ADR 0249） | 复用既有依赖与字体候选链，零容器增量 | 走 pdf-worker：那是 `{pptx, vsdx}` 原件转换容器，语义不同 | `slides/pdf.py` |
| D6 | PNG 生成方式 | **前端逐页快照打包 zip**（`html2canvas-pro` 已在内，按需动态 import） | 零依赖增量；与预览逐像素一致（同一渲染器） | 服务端光栅化 DOM：等于再造一套 HTML 渲染器 | `slides/SlidesEditor.tsx`（导出动作） |
| D7 | 主题与模板是否落表 | P0 / P1 **不落表**（代码常量 + 内置库），P2 再议自定义落表 | 复用 ADR 0185 四不变量（只读 / 无写端点 / key 无交集 / 可移植） | P0 就落表：新增两张表 + 迁移 + 备份往返，收益为零 | `slides/theme.ts`、`slides_builtins.py` |
| D8 | 导出接口形态 | 源格式 `GET`；`pptx` / `pdf` / `png` 用 **`POST` + LayoutTree 请求体** | LayoutTree 体量随页数增长，塞不进 URL；新增契约不影响既有 `GET …/export` 语义 | 全部沿用 `GET`：要么把几何塞 query（超长），要么服务端重解（破 D3） | `routers/documents.py` |
| D9 | `excluded_types()` 单一集合 | **拆成 `excluded_from_links()` 与 `excluded_from_fts()`，删掉旧函数**，4 处调用方按语义各改到正确的那个 | C10 要求 slides 进 FTS 但不进链接；单一集合无法表达。保留旧名当别名会让「一个语义两个名字」成为下次漏改的源头（H72 精神） | 保留 `excluded_types()` 作别名：新增体裁时仍会被误用于错误语义 | `kinds.py`、`content/graph.py`、`content/links.py`、`references.py`、`search.py` |
| D10 | `tableRef` / `chartRef` 的数据权限 | **导出瞬间按导出者权限冻结**，无权 fail-closed 进 `degraded[]` | H59 / H64 口径；冻结后产物内无活引用，避免「分享 PPTX 时把无权数据带出去」 | 回退创建者权限：等于把别人看不到的表塞进分享文件 | `slides/snapshot.py` |
| D11 | 检索口径 | slides 进全文检索（标题 + 讲稿 + 页文本），不进双链 / 图谱 / TOC / 摘要 | 讲稿与页文本是有效检索面；页面之间没有稳定的跨页锚点语义，双链会产出指向不了的目标（同 ADR 0203 对 scene 的结论） | 全进或全不进：全进会产生指向不存在锚点的边 | `kinds.py`、`search.py`、`parse.py` |
| D12 | 与 `Slideshow` 的关系 | **复用**，不改其交互与快捷键 | ADR 0238 已把放映态（全屏 / 键盘 / 缩放 / 页码记忆）抽成受控插槽，slides 正好是第二个调用方 | 另写一套放映：三套翻页逻辑改一处漏两处 | `Slideshow.tsx`（不改）、`slides/SlidesEditor.tsx` |
| D13 | 上限口径 | 页数 ≤100 / 单页元素 ≤40 / 文本 ≤2000 字，**超限 400 不截断** | 静默截断会让用户以为内容丢了；400 配明确文案更可预期 | 自动截断：用户不知道丢了什么 | `slides/validate.py`、`deckSchema.ts` |
| D14 | 分享页渲染 | 只读 `SlideRenderer`（独立 chunk），不加载编辑器 | H31 / H96：分享页不该拉进编辑器 chunk；`SlideRenderer` 无写能力 | 分享页复用编辑器：体积与写入口面都不合适 | `routers/public.py`、`slides/SlideRenderer.tsx` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：项目第一次有了「版式与内容分离」的体裁：换主题 / 换模板 / 换视口都不改正文；PPTX 出口是原生可编辑形状（不是贴图），用户可以拿到 PowerPoint 里继续改；PDF 走既有 reportlab 通道，零容器增量；讲稿与页文本进全文检索，分享页只读可看。
- **负向**：新增一块不小的代码面 —— 一套布局求解器 + 一个受控 OOXML emitter + 一个 PDF 渲染器 + 一套主题 / 模板常量。受控 emitter 是本 ADR 唯一的高风险点：OOXML 的形状 / 文本 / 表格 / 图片四类元素各有自己的 XML 结构，写错一处 PowerPoint 就会提示「需要修复」。
- **风险与缓解**：
  - *PPTX 兼容性*：缓解 = golden 用例断言 zip 部件齐全 + XML 可解析 + 形状数，并把「用 PowerPoint / WPS 打开不报修复」列为人工验收项（自动测试覆盖不到）。
  - *布局求解与导出漂移*：I2 交叉断言（同一 LayoutTree 两类出口逐元素比对）钉死；P3 的双实现用 golden fixtures 对拍。
  - *`excluded_types` 拆分漏改调用方*：拆完立即用矩阵测试锁死每个调用点的语义（图谱 / 反链 / 引用用 `excluded_from_links`，检索用 `excluded_from_fts`）。
  - *PNG 依赖浏览器*：P0 / P1 明确 400 + 文案；无头导出归 P3。

## 行业对照

| 维度 | PowerPoint / Google Slides | Marp / Slidev（Markdown-first） | Gamma / Pitch（结构化） | 本设计 |
|---|---|---|---|---|
| 内容模型 | 绝对坐标画布 | Markdown + DSL | 结构化 block + 布局引擎 | 同 Gamma（D1） |
| 换主题 | 逐页改样式 | 换 CSS | 换 token，不破版 | 同 Gamma（C4） |
| PPTX 出口 | 原生 | 拼装 / 保真差 | 原生 | 原生受控 emitter（D4） |
| 组合性 | 手工 | 弱 | 强 | 强（master × layout × block） |

来源：PowerPoint / Google Slides 帮助中心的页面与母版说明、Marp 与 Slidev 官方文档、Gamma 与 Pitch 的产品说明。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 体裁判定单一入口 | `kinds.py::kind_of()` | 不变；新增 `KIND_SLIDES` 分支 | ADR 0203 I1 / H76 |
| 写入口白名单 | `WRITABLE_CONTENT_TYPES` | 追加 `slides`（可写体裁） | ADR 0203 I2 |
| 内置只读模板库 | `builtins` 四不变量 | 不变；新增第五套库（key 无交集） | ADR 0185 I1–I4 |
| 多格式导出分层 | `scene_export.py` 的分层 | 照搬；**不**混进文本导出 `_EXPORTERS` | ADR 0203 C14 |
| 进程内 PDF | reportlab + `pdf_fonts` | 复用；不进 pdf-worker | ADR 0249 I1 / H107 |
| 放映外壳 | `Slideshow.tsx` 受控插槽 | 复用不改 | ADR 0238 D4 |
| 图元光栅化 | `charts/raster.to_png` | `chartRef` 快照复用 | ADR 0048 D1 / D6 |
| 主题 token 与表面分层 | `--cn-*` 变量与 H25 / H29 / H30 | slides 内部主题**自持**一套 token（不进全局 CSS），渲染面仍遵守品牌色不写死 | ADR 0246 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/services/slides/validate.py`、`src/cndb/plugins/documents/services/slides/pptx.py`、`src/cndb/plugins/documents/services/slides/pdf.py`、`src/cndb/plugins/documents/services/slides_export.py`、`src/cndb/plugins/documents/services/content/write.py`、`src/cndb/plugins/documents/services/content/fts.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/plugins/documents/schemas/__init__.py`、`frontend/src/pages/documents/slides/deckSchema.ts`、`frontend/src/pages/documents/slides/theme.ts`、`frontend/src/pages/documents/slides/slidesLayout.ts`、`frontend/src/pages/documents/slides/SlideRenderer.tsx`、`frontend/src/pages/documents/slides/SlidesEditor.tsx`、`frontend/src/components/Document/docFormat.ts`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/documents/DocumentCreateDialog.tsx`、`frontend/src/pages/documents/docCreateTypes.ts`、`frontend/src/api/documents.ts` | `tests/test_documents_slides_schema.py`、`tests/test_documents_slides_export.py`、`tests/test_documents_slides_api.py`、`tests/test_documents_kind_matrix.py`、`frontend/src/pages/documents/slides/deckSchema.test.ts`、`frontend/src/pages/documents/slides/slidesLayout.test.ts`、`frontend/src/pages/documents/slides/SlideRenderer.test.tsx`、`frontend/src/pages/documents/slides/SlidesEditor.test.tsx`、`frontend/tests/e2e/critical/document-slides.spec.ts` | 未发布 |
| P1 | 已落地 | `src/cndb/plugins/documents/services/slides/snapshot.py`、`src/cndb/plugins/documents/services/slides_builtins.py`、`src/cndb/plugins/documents/services/slides_templates.py`、`src/cndb/plugins/documents/routers/slides_templates.py`、`src/cndb/plugins/documents/routers/documents.py`、`frontend/src/pages/documents/slides/exportPng.ts`、`frontend/src/pages/documents/slides/SlidesPreview.tsx`、`frontend/src/pages/public/ShareSlidesView.tsx`、`frontend/src/pages/public/PublicSharePage.tsx`、`frontend/src/api/slidesTemplates.ts`、`frontend/src/api/documents.ts` | `tests/test_documents_slides_snapshot.py`、`tests/test_documents_slides_builtins.py`、`frontend/src/pages/documents/slides/exportPng.test.ts`、`frontend/src/pages/public/ShareSlidesView.test.tsx`、`frontend/tests/e2e/critical/document-slides.spec.ts` | 未发布 |
| P2 | 已落地 | `src/cndb/plugins/documents/models.py`、`src/cndb/alembic/versions/b1643a751237_add_document_slides_templates.py`、`src/cndb/plugins/documents/services/slides_template_store.py`、`src/cndb/plugins/documents/routers/slides_templates.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/plugins/workspaces/services/workspace_restore.py`、`src/cndb/plugins/workspaces/schemas/models.py`、`frontend/src/pages/documents/slides/deckDiff.ts`、`frontend/src/pages/documents/slides/SlidesDiff.tsx`、`frontend/src/pages/documents/VersionsDrawer.tsx` | `tests/test_documents_slides_template_store.py`、`tests/test_documents_slides_permissions.py`、`frontend/src/pages/documents/slides/deckDiff.test.ts` | 未发布 |
| P3 | 已落地 | `src/cndb/plugins/documents/services/slides/spec_constants.py`、`src/cndb/plugins/documents/services/slides/themes.py`、`src/cndb/plugins/documents/services/slides/layout.py`、`src/cndb/plugins/documents/services/slides/render.py`、`src/cndb/plugins/documents/routers/documents.py` | `tests/test_documents_slides_layout.py`、`tests/test_documents_slides_render.py`、`frontend/src/pages/documents/slides/slidesLayout.fixtures.test.ts`、`frontend/src/pages/documents/slides/__fixtures__/layout/` | 未发布 |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：`Accepted`（2026-12-11 评审通过），**P0 – P3 全部落地**（待人工确认是否转 `Implemented`）。
- 已完成：P3——Python 布局求解器（`spec_constants.py` 常量镜像 + `themes.py` 主题镜像 + `layout.py` 求解）、与 TS 版**同 golden fixtures 对拍容差 0**（8 个用例逐元素比对，主题表也钉住）、无头 PNG 出图（复用既有 `charts` 光栅通道，逐页 zip；图表冻结位图贴到框上）。P2 全部——自定义模板落表（`documents_slidestemplate` + 迁移 + CRUD + 备份往返，**只存 deck 正文**，主题/版式仍在 JSON 里）、结构化版本 diff（`deckDiff.ts` 页/块/元信息三层，按 id 配对，未命中不再按位置硬配）、权限矩阵（可见性 / 写门槛 / 导出 / 复制 / 移动 / 分享 / 备份往返 13 例）。P1 全部——`snapshot.py`（导出瞬间按导出者权限冻结 tableRef / chartRef，fail-closed + `X-Export-Degraded`；PPTX 用**原生表格**、PDF 画真网格、图表贴冻结位图）、6 套内置模板（代码常量 + 导入期自检 + 只读端点）、PNG 逐页导出（浏览器快照 → 服务端标准库 zip，零新依赖）、分享页只读渲染（独立 chunk，不拉编辑器）、新建弹窗模板预览与来源接入。P0 全部——体裁与 `kind_of()` 分支、`excluded_types()` 拆成 `excluded_from_links()` / `excluded_from_fts()`（4 处调用方按语义改完）、deck schema 双侧校验（禁项 / 上限 / 容错）、前端布局求解器（唯一几何来源）、`SlideRenderer` + `SlidesEditor`（编辑 / 放映 / 导出）、受控 OOXML emitter（PPTX 原生形状）、reportlab PDF、`slides` / `md` 降级出口、POST 携带 LayoutTree 的导出契约、新建入口与体裁分派、讲稿进全文检索、帮助文案与 e2e。
- 下一步：无（四期落地）。若要继续提升，下一层是图片字节嵌入 PPTX / 表格样式主题化，属另一件事。
- 已知坑（P2 新增）：① **覆盖恢复必须清 `SlidesTemplate`**——`clear_workspace_content` 漏了它会让「同名模板」在导入时撞唯一键（实测踩到，错误被吞成 imported=0）；② 新增备份键**不升版本号**（旧包缺键按空导入，新包对旧端是未知键忽略）；③ alembic revision id 必须查重（`e9f0a1b2c3d4` / `f7a8b9c0d1e2` 都已被占用）。原坑：① 导出端点里 `pdf` / `png` / `md` 与**文本导出 / 场景 / 流程图**同名，必须**先按体裁分派**再判格式，否则白板的 `png` 会被 slides 分支抢走（已实测踩到）；② OOXML 的 `p:grpSpPr` 里也有一个 `a:off`（恒 0,0），断言形状坐标时必须走 `p:sp/p:spPr/a:xfrm/a:off`；③ `p:nvSpPr` 必须闭合（漏了 `<p:nvPr/>` + `</p:nvSpPr>` 会让 slide XML 变异步格式错误）；④ PPTX 兼容性（PowerPoint 打开是否提示修复）自动测试覆盖不到，需人工验收；⑤ `parseDeck` 的空白 deck 要传文档标题，否则新建页显示「演示文稿」。
- 最近一次全绿：`make check-fast` + 后端 slides/kind 矩阵 4 文件 + 前端 `src/pages/documents` 75 文件 1013 例 @ 2026-12-11。
