# 需求卡片：演示文稿（Slides）作为文档新体裁

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0254（**S2**：新增文档体裁 `content_type=slides` + 新增对外导出契约（PPTX / PDF / PNG / 源格式）+ 新前端编辑器 chunk，且「画布 vs 结构化」存在实质方案分叉 → 必须出 ADR 并人工评审）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：`docs/adr/0254-slides-deck.md`（**待写**：需求确认后立项，H5）
- 上游：ADR 0203（新体裁 + `kind_of()` 单一入口 + 内置模板库范式）、ADR 0185（内置只读模板库）、ADR 0249（进程内 reportlab 出保真 PDF）、ADR 0238（通用 `Slideshow` 放映外壳）、ADR 0186 / H72（单一权威范式，本卡 C8 沿用其精神）
- 状态：**需求已确认（2026-12-09），未开工**（H5：未写 ADR、未进入实现；需求方明示「暂不开始」）

## 需求原句（逐字）

> 增加演示类文档用于实现 Slides，结合同类应用推荐的设计方案，采取结构化描述，能够导出PPTX、PDF等格式。基于可组合的页面设计，以及不同主题，提供典型的模板供选用。请给出建议。

需求方对建议的处置（逐字）：

> 按建议写需求，先不实施。

需求方对卡片的确认（逐字）：

> 确认，暂不开始。

即：**C1..C12 口径照准，本期只停在卡片**，不写 ADR、不进入实现；开工时机另行指令。

## 同类应用方案对照（C7 的依据：需求要求「结合同类应用推荐」）

| 方案族 | 代表产品 | 在本项目的可行性 |
|---|---|---|
| 绝对坐标画布 | PowerPoint / Google Slides / Keynote / Canva | 否：无结构 → 换主题、换模板、重建都不可做，与「结构化描述」直接冲突 |
| Markdown-first | Marp / Slidev / reveal.js | 否：靠 DSL + CSS 出主题，组合性弱，PPTX 出口保真差 |
| **结构化 block + 布局引擎** | **Gamma / Pitch / Beautiful.ai** | **采纳**：内容与版式解耦，换主题不破版，几何由求解产出才可能出「可编辑」的 PPTX |

结论（C7 的落地口径）：走「结构化 block + 布局引擎 + 主题 token」，出口语义对齐 PowerPoint（可编辑 PPTX）。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「增加演示类文档用于实现 Slides」 | 新增体裁：`content_type="slides"`（中性格式名，ADR 0203 D14 口径，不叫 `reveal` / `gamma`）。`kinds.py::kind_of()` 增 `KIND_SLIDES` 分支，`WRITABLE_CONTENT_TYPES` 增一行（H76：禁裸 `content_type == "…"` 分支）；正文 = deck JSON 存 `document_versions`，版本链 / 备份 / 复制 / 跨区移动 / 分享全部走既有通道，**零新表**；新建入口进 `docCreateTypes.ts` 统一弹窗（需求 0250 / 0252） | `documents/kinds.py`、`documents/models.py`、`routers/documents.py`、`pages/documents/docCreateTypes.ts` | `tests/test_documents_kind_matrix.py` 扩矩阵；`make go` |
| C2 | 「采取结构化描述」 | deck JSON 为**唯一真相**：`{kind:"cndb-slides", version:1, size, theme, masters, slides[]}`；每页 `{id, master, layout, notes, blocks[], overrides}`；block 只声明内容 + 目标 slot 名，**不含绝对坐标、不含 raw HTML / 内联样式串**；文本一律按纯文本渲染 | 新增 `frontend/src/pages/documents/slides/deckSchema.ts`、服务端写入口校验 | schema 校验单测（合法 / 缺键 / 超限）；非法 deck 写入口 400 |
| C3 | 「基于可组合的页面设计」 | 三层组合：master（页级框架 / 安全区 / 页码页脚槽，P0 四种：cover / section / content / end）→ layout（slot 骨架，P0 三种：title / split-left / bullets-only）→ block（P0 八种：text / bullets / image / tableRef / chartRef / quote / code / kpi）。block 声明 `accepts: slotKind[]`，求解器据内容推荐布局；用户覆盖只给有限维度（`overrides: {gap, align, emphasis}`），不给 xywh | 新增 `slides/blocks.ts`、`slides/slidesLayout.ts`、`slides/SlideRenderer.tsx` | 布局求解纯函数测试：同一 deck 幂等、越界为 0、无重叠 |
| C4 | 「不同主题」 | 主题 = token 集（色 6 角色 / 字体对 / 字号阶 8 档 / 圆角 / 密度 / 页标记），首期内置 6 套；token 定义**单一来源**，Python 与 TS 只读同一 key 集（键集由测试钉死，类比 `fieldTypeMeta` 的键集测试）；主题只改视觉，不改页序与文案 | 新增 `slides/theme.ts` + 服务端镜像常量 `slides/services/themes.py` | 键集一致性测试（Python ↔ TS）；6 套主题各出一份 golden 导出 |
| C5 | 「提供典型的模板供选用」 | 内置只读模板库（代码常量、不入库、无写端点、可「另存为自定义」——同 `content_builtins.py` / `scene_builtins.py` 范式）：分类 → 模板两级；首批 6 套（经营复盘 / 项目路演 / 里程碑周报 / 教学课件 / 产品发布 / 数据分析结论），每套 = deck preset（封面 / 目录 / 章节 / 内容 / 图表 / 结尾 + theme id + master 组合） | 新增 `documents/services/slides_builtins.py`、`frontend/src/pages/documents/slides/` | `builtin:` key 集合与内容模板 / 导出模板 key **无交集**（沿用 ADR 0185 I3 口径）；无写端点断言 |
| C6 | 「能够导出PPTX、PDF等格式」 | 导出矩阵：`pptx`（受控 OOXML emitter，可编辑）/ `pdf`（reportlab 直接绘制）/ `png`（逐页 zip，前端 html2canvas-pro 快照）/ `slides`（源 JSON 自往返）/ `md`（大纲 + 讲稿降级）。格式集合单点声明 `SUPPORTED_SLIDE_FORMATS`，MIME / 扩展名 / 别名分层同 `scene_export.py`（薄路由 + 纯服务） | `documents/services/slides_export.py`、`services/slides/{layout,pptx,pdf}.py`、`routers/documents.py` | golden deck 导出：zip 部件齐全、XML 可解析、坐标在页内；`make go` |
| C7 | 「结合同类应用推荐的设计方案」 | 采纳「结构化 block + 布局引擎 + 主题 token」；明确**不**做绝对坐标画布、**不**引入第三方幻灯片引擎（pptxgenjs / PptxGenJS 类）、**不**用 LibreOffice 把自家 deck 转 PPTX（字体替换与几何不可控） | — | 依赖 / diff 审查：`pyproject.toml` / `package.json` 无新增幻灯片依赖 |
| C8 | （工程口径·单一几何来源） | 布局求解**唯一实现**（TS 纯函数 `slidesLayout.ts`，前端权威）；PPTX / PDF / 预览 / 缩略图 / 放映只消费同一份 LayoutTree；导出请求上传已求解 LayoutTree，服务端**只做机械翻译、不做排版决策**；服务端必须先校验（schema / 页数 ≤100 / 元素数 / 坐标在页内 / 文本长度 / asset key 白名单），畸形输入 400。设计空间 1280×720 CSS px（16:9），换算 **1px = 9525 EMU** 只写一处 | `slides/slidesLayout.ts`、`services/slides/layout.py`（仅校验与换算） | 交叉断言：同一 LayoutTree 经 PPTX 与 PDF 两条出口后元素数量 / 位置 / 字号一致 |
| C9 | （数据面·必须守住） | `tableRef` / `chartRef` 在导出瞬间按**导出者**权限取数并冻结为静态快照（表格或 PNG，图表复用 `charts/raster.to_png`）；无权 / 已删 / 失效 → 占位说明 + 进响应 `degraded[]`，禁止回退创建者权限（H59 / H64 同口径）；冻结后 PPTX / PDF 内不存在活引用 | `services/slides/snapshot.py`、`routers/documents.py` | 权限矩阵测试：他人私有表 / 已删表 / 链接数据源 → 占位且 `degraded` 非空 |
| C10 | （检索口径） | slides 参与全文检索（标题 + 讲稿 + 页文本），**不参与**双链 / 知识图谱 / TOC / 摘要；为此 `kinds.py::excluded_types()` 必须拆成 `excluded_from_links()` 与 `excluded_from_fts()`（现状是单一集合），并同步全部调用方；H33 可见性裁剪照旧 | `documents/kinds.py`、`services/search.py`、`services/parse.py` | 测试：deck 内 `[[…]]` 不造边；正文关键词可被 `/search` 命中；他人草稿不返回 |
| C11 | （工程边界·不复用） | 不复用 ADR 0177 的导出模板表（`documents_exporttemplate` 是 Markdown 排版配置，语义不同）；不复用 ADR 0129 / 0240 的 `.pptx` → PDF 衍生快路径（那是原件族预览通道）；不新装字族（只做名称映射回落）、不新增容器（H107 口径延伸） | `services/export/*`（不改）、`services/preview/pptx_pdf.py`（不改） | `git diff` 不含上述文件；`build-demo` / 镜像体积无增量 |
| C12 | （明确不做·本期） | 不做：`pptx → slides` 导入（默认仍走原件存档）、自由画布 block、多人实时协同、幻灯片级 ACL / 分享口令变更、无头（无浏览器）导出、结构化版本 diff 视图、工作区自定义主题 / 模板**落表**（P2 再议） | — | 需求方确认（见「未决问题」） |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 体裁判定单一入口 | `src/cndb/plugins/documents/kinds.py:45`（`WRITABLE_CONTENT_TYPES`）、`:57`（`kind_of`）、`:93`（`excluded_types`） | `excluded_types` 是**单一集合**，C10 要求拆分；新增 kind 必须同时改矩阵测试 |
| 2 | 体裁常量 | `src/cndb/plugins/documents/models.py:47`、`:50`、`:64` | 新增 `CONTENT_TYPE_SLIDES`，不得并入 `ASSET_CONTENT_TYPES`（原件族只读，slides 可写） |
| 3 | 创建写入口 | `src/cndb/plugins/documents/routers/documents.py:286`（docstring 仍写「白名单 markdown / scene」）、`:301` | 注释与白名单需同步，否则下一个体裁又会漏 |
| 4 | 导出格式注册 | `src/cndb/plugins/documents/services/export/__init__.py:70`（`_EXPORTERS`） | Markdown 管线；slides 需平行注册，不混进同一白名单 |
| 5 | 多格式导出分层先例 | `src/cndb/plugins/documents/services/scene_export.py:29`、`routers/documents.py:1040` | 格式归一化 / MIME / 扩展名的分层照搬 |
| 6 | 内置模板库范式 | `services/content_builtins.py:68`、`:313`；`services/scene_builtins.py:70` | 代码常量 + `builtin:` 前缀 + 无写端点，直接复用范式 |
| 7 | 服务端图表光栅化 | `services/charts/raster.py:108`（`to_png`）、`charts/svg.py:101` | `chartRef` 导出快照复用，不新写绘制 |
| 8 | 进程内 PDF 先例 | `services/export/pdf.py`（reportlab，ADR 0249） | slides PDF 同范式，不经 pdf-worker |
| 9 | 放映外壳 | `frontend/src/pages/documents/Slideshow.tsx`（ADR 0238） | 复用放映交互，不复用原件 PDF 快路径 |
| 10 | 新建文档类型表 | `frontend/src/pages/documents/docCreateTypes.ts:24`、`:57` | 加 `slides` 选项与 `contentTypeForCreate` 映射 |
| 11 | 编辑器体裁分派 | `frontend/src/pages/documents/DocumentEditorPage.tsx:1479`、`:1513` | 现有 `isSceneDoc` / `isBpmnDoc` 两条分支，slides 需第三条 + 独立 lazy chunk（H31 / H96） |
| 12 | 前端重型导出依赖 | `frontend/package.json`（`jspdf` / `html2canvas-pro` 已在） | PNG 快照复用，导出点击时动态 import |
| 13 | 备份 / 复制 / 移动 / 分享 | `services/workspace_backup.py`、`services/move.py`、`routers/public.py` | 预期按 kind 走既有通道、零改动，ADR 逐条确认 |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 范围承诺（首批）

- 主题 6 套、模板 6 套、master 4 种、layout 3 种、block 8 种、导出 5 种格式。
- 分期（细节归 ADR）：**P0** 体裁 + deck 模型 + 求解器 + 预览 / 放映 + PPTX / PDF 出口；**P1** 讲稿面板与放映备注、PNG zip、分享页只读渲染、检索接入；**P2** 工作区自定义模板与主题（随备份往返）、结构化版本 diff、权限矩阵补全；**P3** 无头导出（Python 求解器 + 与 TS 版 golden 对拍）。

## 未决问题

- [x] 布局求解放哪一端 → **前端唯一实现**，导出上传 LayoutTree（C8）；无头导出延后到 P3。
- [x] P0 的 block 是否 8 个够用 → 够用，长尾（timeline / columns / callout / icon-grid）进 P1（C3 / C12）。
- [x] 是否引入 PPTX 生成库 → 不引入，自研受控 OOXML emitter（C6 / C7）。
- [x] 主题 / 模板 P0 是否落表 → 不落表，P0 只读常量；自定义落表进 P2（C5 / C12）。
- [x] 是否支持 `pptx` 导回编辑 → 不做，原件仍走存档 + 预览通道（C12 / C11）。
- [x] 是否复用 pdf-worker → 不复用，零容器增量（C11）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09 确认，口径照准；开工时机另行指令）

> 下一卡点不在本卡片：ADR `docs/adr/0254-slides-deck.md` 需先出并人工评审 Accepted（H5、H27），才可交 implementer。
