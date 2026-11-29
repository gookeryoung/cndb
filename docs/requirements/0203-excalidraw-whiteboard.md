# 0203 Excalidraw 白板（文档新体裁 + 场景模板 + 导出）

- 编号：0203
- 来源 / 提出人：用户（会话 2026-12-03，「模板，文档，新建增加Excalidraw类别，请参考obsidian等同类应用，给出实施建议」→「按建议」）
- 日期：2026-12-03
- 级别：**S2**（新增文档体裁 + 新表 + 新依赖 + 新导出路径；方案见 `docs/adr/0203-excalidraw-whiteboard.md`）
- 关联 ADR：`docs/adr/0203-excalidraw-whiteboard.md`
- 上游：ADR 0025（原件族）/ 0052（正文内嵌 ```chart 块范式）/ 0177 + 0185（模板表不合并与内置只读库）/ 0026（Chrome 81 基线）/ 0116 + H21 / H31 / H32（体积与 lazy 口径）
- 门禁级：**L2**（代码 + 新依赖 + 构建产物体积与兼容基线）

> 本卡片是需求原文与约束编号的唯一副本：需求变更后先改这里，再改 ADR 与代码（H26）。

## 需求原句（逐字）

> 模板，文档，新建增加Excalidraw类别，请参考obsidian等同类应用，给出实施建议。

> 按建议

结论：三处入口都要，「Excalidraw」作为**文档新体裁**落地（不是原件族、不是独立插件），并配套**场景模板**与**导出**能力。

## 现状影响面（诊断，已核实 `file:line`）

| # | 现状 | 位置 | 后果 |
|---|---|---|---|
| 1 | `content_type` 是自由 `String(32)`，默认 `markdown`；原件族集合硬编码 6 个 | `src/cndb/plugins/documents/models.py:43-68` | 加体裁**零迁移**，但集合散落在后端常量 + 前端镜像两处 |
| 2 | 前端镜像 `DOC_ASSET_CONTENT_TYPES`，未知类型回落 `FALLBACK`（`asset: false`） | `frontend/src/components/Document/docFormat.ts:38-73` | 后端先上、前端未镜像时，新体裁会被**当 Markdown 打开并写回**，直接毁场景数据 |
| 3 | 建文档无条件解析 front-matter / 摘要 / TOC 并 `sync_fts(原文)` | `src/cndb/plugins/documents/services/content/write.py:78-113`、`content/fts.py:16-38` | 场景 JSON 会被当成正文：假 TOC、乱码摘要、整段 JSON 进索引 |
| 4 | 写守卫只看 `asset_file_key`（原件族只读） | `content/write.py:146-153` | 走「版本正文」的场景不会被误拦，但也没有任何 JSON 合法性 / 体积校验 |
| 5 | 读路径普遍只看 `is_folder`：公开分享、导出、双链扫描 | `routers/public.py:83`、`routers/documents.py:867-949`、`content/links.py:70` | 场景会被 `/export?format=md` 吐成 JSON、被 `[[…]]` 扫描造出假边 |
| 6 | 已有「正文内嵌结构化块」范式：```` ```chart ```` + JSON，前后端同构解析、坏块降级 | `services/charts/inline.py:25-45`、`frontend/src/components/Document/chartBlock.ts` | 说明「JSON 落版本正文」在本项目已被接受，可复用其错误码 / 上限 / 降级口径 |
| 7 | 模板双表不合并，内容模板只存 Markdown 骨架；另有代码常量只读内置库 | `models.py:480-511`、`services/content_builtins.py` | 场景模板**不能**塞进 `content_markdown`，需第三张模板表（沿用同口径） |
| 8 | 浏览器基线 `chrome81`，构建后静态门禁扫 **dist 全部 CSS**，禁 `:where()` / `:focus-visible` / 逻辑属性 / `inset` | `frontend/scripts/browser-baseline.mjs:9`、`frontend/scripts/check-browser-compat.mjs:54-88` | Excalidraw 的 dist CSS 极可能直接打红此门禁（它面向现代内核） |
| 9 | 体积预算按 chunk 硬上限，调整必须带 `--reason` | `frontend/scripts/bundle-budget.json`、H21 / H32 | 白板引擎是百 KB gzip 级，必须单独登记上限并 lazy |
| 10 | Obsidian `.canvas` 导入已存在（转 Markdown，原 JSON 兜底保留） | `services/obsidian.py:135,571-640` | 「同类应用对照」已有先例；`.canvas → 场景` 可作为 P2 增强而非 P0 |

**核心缺陷**：当前只有「Markdown 活文档」与「原件只读」两种体裁，缺少「**结构化可视内容**」这一档——它既要像 Markdown 一样可反复编辑 / 走版本链 / 走双轨制写路径，又要像原件一样不被文本管线解析。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「新建增加 Excalidraw 类别」 | 新增 `CONTENT_TYPE_SCENE = "scene"`（**中性格式名，不绑第三方品牌**）；后端唯一判定入口 `documents.kind_of(content_type) -> text / scene / asset / folder`，`write` / `fts` / `links` / `export` / `public` / `serialize` 一律读 kind，**禁止新增裸 `content_type ==` 分支** | `plugins/documents/models.py`、`services/content/{write,fts,links,serialize}.py`、`routers/{documents,public}.py` | `tests/test_documents_kind_matrix.py` 断言四类 kind 映射与「场景不进 Markdown 写路径」 |
| C2 | 同上（新建入口） | 新建菜单三档：`新建文档` / `新建白板` / `新建文件夹`（+ 既有「从模板新建」）；`DocumentCreate` 增 `content_type` 白名单（`markdown` / `scene`），非法 400；文件夹忽略该字段 | `routers/documents.py:285-320`、`schemas/__init__.py:13-26`、`DocumentsPage.tsx:1499-1515` | 接口层用例：白板创建 201、非法类型 400、文件夹传该字段被忽略 |
| C3 | 同上（仓储形态） | 场景 JSON 存 `document_versions.content`（沿用既有内联压缩 `gz:` + 外存分级），**不设** `asset_file_key`：白板是活文档，必须获得版本链 / 回滚 / 回收站 / 复制 / 跨区移动 / 备份 | `services/content/write.py`、`content/duplicate.py`、`workspaces/services/workspace_backup.py` | 备份往返用例：白板正文（元素 / 视口 / 版本号）逐字节一致；副本 / 跨区移动用例复用既有断言 |
| C4 | 同上（写路径） | 场景写入口必须做 schema 校验：JSON 可解析、`version` 白名单、元素数上限、单篇体积上限；失败 400（`code=scene_invalid`）不 500；未修改不产生新版本（复用 `no_changes` 409 口径，H35） | 新增 `services/scene/{schema,validate}.py`、`routers/documents.py` 保存路径 | 单测：坏 JSON / 未知 version / 超元素数 / 超体积逐项 400；同内容重存 409 `no_changes` |
| C5 | 同上（读者兼容） | 前端 `docFormat.ts` 增 `scene` 并**镜像后端 kind**；未知 `content_type` 从「按 Markdown 打开」改为**只读 + 提示刷新 / 升级前端**（fail-safe）；新增镜像一致性单测（后端枚举 ⊇ 前端镜像） | `frontend/src/components/Document/docFormat.ts`、`pages/documents/DocumentEditorPage.tsx:1218-1242` | `docFormat.test.ts` 与 `tests/test_documents_kind_matrix.py` 双向断言；未知类型不渲染 Markdown 编辑器 |
| C6 | 同上（检索） | 场景不进 `extract_toc` / `extract_summary` / front-matter 解析；FTS 只索引标题 + 从 JSON 抽出的文本元素（`type=="text"` 的 `text` 字段，截断沿用 64KB 口径） | `services/content/write.py`、`content/fts.py`、`services/search.py` | 单测：场景文档 `toc_json == []`、`summary` 不含 JSON、FTS 命中文本卡片内容而不命中 `"type":"rectangle"` |
| C7 | 同上（双链） | 场景不参与 `[[双链]]` 解析与知识图谱节点 / 边（避免整段 JSON 进图；`documents/links/graph` 与反链抽屉同时排除） | `services/content/{links,graph}.py`、`frontend/src/pages/documents/DocumentGraphPage.tsx` | 单测：含 `[[X]]` 字面量的场景不产生出链 / 不再被当作目标节点 |
| C8 | 「模板」 | **MVP 只做代码常量只读内置库**（零迁移、零备份变更、仅一个只读端点 `GET /{wid}/document-scene-templates/builtin`）；用户自定义白板模板的表 `documents_scenetemplate` 与 CRUD **延后**（触发条件见 ADR D8） | `services/scene_builtins.py`（新）、`routers/scene_templates.py`（仅 builtin） | 接口层：内置库结构与常量一致、key 唯一、不被 `/{doc_id}` 遮蔽；**无迁移、无新备份键** |
| C9 | 「模板」（入口） | 模板页扩为三区：`?kind=export` / `content` / `scene`（页签「导出模板 / 内容模板 / 白板模板」，白板在最后）；「新建白板 → 从模板新建」在 `DocumentsPage` 新建下拉里作为白板子项 | `pages/documents/DocumentTemplatesPage.tsx`、`DocumentsPage.tsx`、`layouts/MainLayout.tsx:606-620` | 单测：三个 `?kind=` 各自渲染、白板模板只读（可「用它新建白板」，不提供自定义编辑）；路由与页签激活态一致 |
| C10 | 「模板」（缩略图） | 内置库缩略图为**代码常量 SVG**（随应用发布，经服务端消毒后下发）；列表一律 `<img>` 渲染，**不加载引擎、不内联注入** | `services/scene_builtins.py`、`frontend/src/pages/documents/DocumentTemplatesPage.tsx` | 单测：列表接口不触发引擎加载；内置库 key 唯一且与导出 / 内容模板 key 集合无交集；消毒后无 `script` / `on*` |
| C11 | 「同类应用」 | 编辑器能力对齐 Obsidian Canvas / Excalidraw 最小集：文本卡片（支持 `[[双链]]` 字面量但**不解析**，P2 再评估）、矩形 / 椭圆 / 菱形、连线（带箭头与标签）、自由绘制、图片、分组、缩放平移、撤销重做、对齐吸附、导出 PNG / SVG / `.excalidraw` JSON | `frontend/src/pages/documents/scene/` | e2e：新建白板 → 拖两个形状连一条线 → 刷新后还原 → 导出 PNG |
| C12 | 同上（依赖与基线） | 引擎走**独立沙箱子应用**（iframe + 独立构建，产物落 `dist/scene/`），**不进主站 `dist/assets`**：主站体积与 CSS 门禁零增量；子应用**自建**同一套兼容与体积门禁（复用主站 `FORBIDDEN_IN_CSS` 常量，不得另写一份口径）+ `chrome81-smoke` 白板用例 | `frontend/scene-app/`（新）、`frontend/src/pages/documents/scene/`、`frontend/vite.config.ts`、`frontend/scripts/browser-baseline.mjs` | 主站 `pnpm build` + `check-browser-compat` + `bundle-budget` 全绿且体积零增量；子应用 compat / 体积检查纳入 `make check-frontend`；`chrome81-smoke` 抽一条白板冒烟 |
| C13 | 同上（权限） | 白板与 Markdown 文档**同权**：`resolve_capabilities` 的 `data_role` 决定读写（H64），双轨制写路径不新增分支（viewer 保存 → 202 修改申请）；可见性 H33、分享 H34 口径逐条不变 | `services/change_requests.py`、`routers/documents.py` | 接口层：viewer 保存白板 202 + 申请载荷；草稿 / 归档白板按 H33 404 |
| C14 | 同上（导出） | `GET /{doc_id}/export?format=md` 对白板返回明确 400（`code=scene_not_exportable`），提示改用 `png` / `svg` / `scene`（`.excalidraw` JSON）；新增 `format=png|svg|scene`（权限同 `/export`）；docx / pdf 对白板同样 400 | `routers/documents.py:867-949`、`services/export/__init__.py` | 接口层：四种 format 的 200 / 400 矩阵；PNG 为合法 PNG 魔数、JSON 与保存内容一致 |
| C15 | 同上（导入） | `.excalidraw`（Excalidraw 原生 JSON）与 Obsidian `.canvas` 导入到白板：`.excalidraw` 直存为场景版本；`.canvas` 走转换器（节点 → 形状 / 文本卡片，边 → 连线），无法映射的字段保留在 `_original` 中不丢弃 | `services/importers/scene.py`、`services/obsidian.py`、`frontend/src/api/documents.ts:516` | 单测：两种源文件导入后元素数 / 文本内容 / 连线端点正确；未知字段保留 |
| C16 | （不丢能力） | 既有 Markdown 与原件族行为**逐条不变**：`ASSET_CONTENT_TYPES` 集合不变、`ensure_text_document` 口径不变、既有 `content_type` 常量不改名；白板以外的接口响应字段零变更 | 全仓 | `make test` 全绿且不新增 skipped；`tests/test_documents_*.py` 存量用例零放宽 |
| C17 | （测试与文档） | 同轮补：`test_documents_kind_matrix.py`（新）/ `test_documents_scene.py`（新）/ `test_documents_scene_svg.py`（新）/ `test_documents_scene_builtins.py`（新）；前端 `docFormat.test.ts` + `scene/*.test.ts` + `DocumentTemplatesPage.test.tsx`；e2e `document-scene-whiteboard.spec.ts`（新）；回填 `CONTEXT.md`、`USER_DOC_MAP.md`、帮助教程、`CHANGELOG.md` | 测试与文档 | `make flow` + `make check-frontend` 全绿 |

| C18 | （安全） | 一切用户可控 SVG（缩略图 / 导入素材）必须服务端**白名单消毒**（剔 `script` / `foreignObject` / `on*` / `javascript:` / DOCTYPE 实体）+ 前端 `<img>` 渲染；禁止 `dangerouslySetInnerHTML` / `innerHTML`；内置常量 SVG 同样过消毒 | `services/scene/svg.py`（新）、`frontend/src/pages/documents/scene/sanitizeSvg.ts` | 单测：消毒后 `script` / `on*` 归零，正常 `path` / `rect` 保留 |
| C19 | （范围封口） | 本期**不做**：实时协同、白板内 `[[双链]]` 活引用、场景级语义三方合并、`.canvas` 反向导出、白板 → `md`/`docx`/`pdf` 导出、用户自定义白板模板、元素 JSON 进全文检索。不做清单连同理由与重启条件写入 ADR §4，不只留在卡片 | ADR 0203 §4 | 评审时能逐条对上 ADR 的不做表 |
| C20 | （评审可用性） | 白板修改申请在 **P1 即提供元素级变化摘要**（新增 / 删除 / 文本改动计数 + 文本前后对比），不停留在整份 JSON 全文对比 | `services/scene/diff.py`（新）、`frontend/src/pages/documents/scene/` | 单测：`compare_scene_elements()` 三类变化计数正确；接口层：202 响应含摘要 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 同类应用对照（结论）

| 维度 | Obsidian Canvas | Excalidraw | Notion / FigJam | 本设计取值 |
|---|---|---|---|---|
| 载体 | 独立 `.canvas` 文件，与笔记并列 | `.excalidraw` JSON 文件 | 独立 block | **文档体裁**（ADR D1）：复用文档树 / 版本 / 权限 / 备份 |
| 与笔记关系 | 卡片里嵌 `[[双链]]` | 文件卡片引外部 | 可嵌页面 | P0 不解析双链（C7），P2 再评估「卡片 → 文档」活引用 |
| 模板 | 无内置模板 | Library 素材库 | 模板库 | **只读内置库**（C8–C10，零迁移），自定义模板延后 |
| 导出 | PNG / 无 PDF | PNG / SVG / JSON | PNG / PDF | PNG / SVG / `.excalidraw` JSON（C14），不做 docx / pdf |
| 协作 | 无 | 付费端到端加密 | 实时协同 | 复用既有双轨制修改申请（C13），不做实时协同（ADR §4 不做清单第 1 项） |
| 前端集成 | 原生 | 官方 library / 嵌入 | 原生 | **沙箱 iframe 子应用**（C12 / ADR D7）：主站体积与 CSS 门禁零增量 |

## 未决问题

1. 是否允许「白板内嵌进 Markdown 正文」作为 ```` ```scene ```` 围栏块？——**本轮不做**：内嵌块要额外解决双向同步与体积上限，先让白板独立成篇；需要时按 H8 另开卡片。
2. `.canvas → 场景` 是否需要反向（场景 → `.canvas`）导出？——**本轮不做**：导出只给 PNG / SVG / `.excalidraw`，`.canvas` 是 Obsidian 私有形态，反向导出属跨产品兼容，等有明确迁移需求再评估（ADR §4 不做清单第 4 项）。
3. 用户自定义白板模板（表 + CRUD）是否本期就要？——**本轮不做**：MVP 价值集中在内置几套，建表要连带迁移 / 备份契约 / 面板 UI / 副本端点（ADR D8 给了重启条件）。
4. 引擎落在主站 lazy chunk 还是独立沙箱子应用？——**沙箱**：主站 CSS 门禁扫 `dist/assets` 全部文件且无白名单，引擎样式面向现代内核必然命中禁用项（ADR D7）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论（均为「本轮不做 + 重启条件」）
- [x] 2026-12-03 二轮评审意见已并入（`content_type=scene`、SVG 消毒、模板表延后、P2 拆 P2a/P2b、D7 定沙箱、H 登记降为 I1/I2、P1 做元素级 diff、不做清单入 ADR）
- [ ] 需求方确认后进入 ADR `Proposed → Accepted` 评审（H5：评审前不得写代码）
