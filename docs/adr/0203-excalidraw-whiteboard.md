# ADR 0203: 白板（场景）作为文档新体裁（kind 矩阵 + 内置场景模板 + 三态导出 + 沙箱子应用）

Status: Implemented（2026-12-03 人工确认「按建议，开工」；P0-P4 与 P2b 全部落地，2026-11-30 白板编辑链路缺陷修复轮已回填；I1 / I2 已登记为 H76 / H77，按 README「全期落地即 Implemented」口径回填）
Date: 2026-12-03
Related: `src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/services/content/write.py`、`src/cndb/plugins/documents/services/content/fts.py`、`src/cndb/plugins/documents/services/content/links.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/plugins/documents/routers/public.py`、`src/cndb/plugins/documents/services/charts/inline.py`、`src/cndb/plugins/documents/services/content_builtins.py`、`src/cndb/plugins/documents/services/obsidian.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`frontend/src/components/Document/docFormat.ts`、`frontend/src/pages/documents/DocumentsPage.tsx`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/vite.config.ts`、`frontend/scripts/browser-baseline.mjs`、`frontend/scripts/check-browser-compat.mjs`、`frontend/scripts/bundle-budget.json`、`docs/adr/0025-document-asset-formats.md`、`docs/adr/0026-chrome81-compat.md`、`docs/adr/0052-document-chart-inline-embed.md`、`docs/adr/0177-document-template-integration.md`、`docs/adr/0185-content-template-builtin-library.md`
需求卡片: `docs/requirements/0203-excalidraw-whiteboard.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落；整节不适用写「无」。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用（git 历史可追溯），不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「新建增加 Excalidraw 类别」 | 新增常量 `CONTENT_TYPE_SCENE = "scene"`（**中性格式名，不绑第三方品牌**，D14）与唯一判定入口 `documents/kinds.py::kind_of()`（四类 `text / scene / asset / folder`）；`write` / `fts` / `links` / `serialize` / `routers` 一律读 kind（D2） |
| C2 | 同上（新建入口） | `DocumentCreate.content_type` 白名单 `{"markdown","scene"}`（缺省 `markdown`）；文件夹忽略；前端新建下拉三档（D3） |
| C3 | 同上（仓储形态） | 场景 JSON 落 `document_versions.content`（沿用 `gz:` 内联压缩 + 外存分级），**不设** `asset_file_key`（D1） |
| C4 | 同上（写路径） | 新增 `services/scene/validate.py::validate_scene()`：JSON 可解析、`version == 1`、元素 ≤ 2000、体积 ≤ 2 MiB；失败 400 `scene_invalid`；内容未变走既有 `no_changes` 409（H35） |
| C5 | 同上（读者兼容） | 前端 `DOC_KINDS` 镜像 + 未知 `content_type` 改为「只读 + 升级提示」，不再回落 Markdown 编辑器（D5） |
| C6 | 同上（检索） | 场景跳过 front-matter / 摘要 / TOC；FTS 只索引标题 + 文本卡片的 `text`（`_scene_index_text()`，64KB 截断口径不变） |
| C7 | 同上（双链） | `kind_of() != text` 的文档不进 `resolve_outgoing_links` / `build_link_graph`；图谱前端按 kind 过滤（D6） |
| C8 | 「模板」 | **MVP 只做代码常量只读内置库**（零迁移、零备份变更、仅一个只读端点 `GET …/document-scene-templates/builtin`）；用户自定义白板模板的表与 CRUD **延后**，触发条件见 D8 |
| C9 | 「模板」（入口） | 模板页三区 `?kind=export\|content\|scene`；「白板模板」区本期**只读展示内置库 + 另存为白板**（不自定义编辑） |
| C10 | 「模板」（缩略图） | 内置库的缩略图为**代码常量 SVG**（随应用发布、经服务端消毒后下发）；列表一律以 `<img>` 渲染，禁止内联注入（D15） |
| C11 | 「同类应用」 | 编辑器功能集见正文 §6（P2a 只读渲染 → P2b 编辑）；引擎跑在**独立沙箱子应用**内 |
| C12 | 同上（依赖与基线） | 引擎产物**不进入主站 `dist/assets`**（独立子应用 + iframe 沙箱），主站体积与 CSS 门禁零增量；子应用自带同一套兼容门禁与体积上限，不得成为门禁盲区（D7） |
| C13 | 同上（权限） | 白板与 Markdown 同权：`resolve_capabilities` 的 `data_role` 唯一判定（H64），双轨制写路径零改动（D10） |
| C14 | 同上（导出） | `format=md\|docx\|pdf` 对白板 400 `scene_not_exportable`；新增 `format=png\|svg\|scene`（D11） |
| C15 | 同上（导入） | `.excalidraw` 直存；Obsidian `.canvas` 走 `services/scene/canvas.py` 转换，未知字段保留在 `_original`（D12） |
| C16 | （不丢能力） | Markdown / 原件族行为逐条不变：`ASSET_CONTENT_TYPES`、`ensure_text_document`、既有 `content_type` 常量名零改动 |
| C17 | （测试与文档） | 见 §7 测试清单 + §8 分期；回填 `CONTEXT.md` / `USER_DOC_MAP.md` / 帮助教程 / `CHANGELOG.md` |
| C18 | （安全） | 一切用户可控 SVG（缩略图 / 嵌入）必须服务端消毒 + 前端 `<img>` 渲染，禁止 `innerHTML` / `dangerouslySetInnerHTML`（D15） |
| C19 | （范围封口） | 本期**不做**清单见 §4 末表；不做项写入 ADR 而非仅留在卡片，防止后续被当成遗漏 |
| C20 | （评审可用性） | 白板修改申请在 **P1** 即提供元素级变化摘要（新增 / 删除 / 文本改动），不停留在整份 JSON 全文对比 |

决策结论只在「决策记录」写一次；本节与正文不再罗列「已确认决策」。

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。编号沿用卡片「现状影响面」，逐条给结论；ADR 新发现条目追加编号。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | `content_type` 为 `String(32)` 自由文本，默认 `markdown`；原件族为 6 元组常量 | `src/cndb/plugins/documents/models.py:43-68`、`:99` | 新体裁零迁移；但「体裁语义」目前只靠原件族集合隐式表达 | 确认（C1） |
| 2 | 前端镜像 `DOC_ASSET_CONTENT_TYPES`，未知类型回落 `FALLBACK{asset:false}` → 按 Markdown 打开 | `frontend/src/components/Document/docFormat.ts:38-73`、`DocumentEditorPage.tsx:1218` | 后端先上、前端未更新时，白板会被文本编辑器打开并写回，**直接毁场景** | 确认（C5） |
| 3 | 建文档无条件 front-matter / 摘要 / TOC 解析 + `sync_fts(content)` | `services/content/write.py:78-113`、`content/fts.py:16-38` | 场景 JSON 被当正文：假 TOC、乱码摘要、整段 JSON 进 FTS | 确认（C6） |
| 4 | 写守卫只看 `asset_file_key` | `services/content/write.py:146-153` | 版本正文形态的白板不会被误拦（方案成立的前提），但缺 JSON 合法性 / 体积校验 | 确认（C4） |
| 5 | 读路径普遍只看 `is_folder`：公开分享、导出、双链扫描 | `routers/public.py:83,199`、`routers/documents.py:867-949`、`content/links.py:70` | 白板会被 `/export?format=md` 吐 JSON、被 `[[…]]` 扫描造出假边 | 确认（C7 / C14） |
| 6 | 已有 `` ```chart `` 正文内嵌块范式（JSON + 错误码 + 上限 + 降级） | `services/charts/inline.py:25-45`、`frontend/src/components/Document/chartBlock.ts` | 「结构化 JSON 落在版本正文」已被本项目接受；错误码 / 上限 / 降级口径可直接沿用 | 新增（D4 复用其范式） |
| 7 | 模板双表不合并；内容模板只存 Markdown 骨架；另有只读内置库（代码常量） | `models.py:480-511`、`services/content_builtins.py`、ADR 0177 / 0185 | 场景模板无法复用 `content_markdown`；但「只读内置库」这一层**零迁移**即可先落地 | 确认（C8–C10 / D8） |
| 8 | 浏览器基线 `chrome81`，构建后扫 `dist/assets` **全部 CSS**，禁 `:where()` / `:focus-visible` / 逻辑属性 / `inset` | `frontend/scripts/browser-baseline.mjs:9`、`frontend/scripts/check-browser-compat.mjs:54-88`（`:71` 无条件 `readdirSync(assetsDir)`） | 引擎 CSS 若进 `dist/assets`，命中任一禁用项即构建失败；门禁无白名单机制 | 确认（C12 / D7） |
| 9 | 体积预算按 chunk 硬上限，调整需 `--reason`；重型依赖必须 lazy | `frontend/scripts/bundle-budget.json`、H21 / H31 / H32 | 引擎必须不落在主站 chunk；预算条目只跟踪主站产物 | 确认（C12） |
| 10 | Obsidian `.canvas` 已能导入（转 Markdown，原 JSON 兜底） | `services/obsidian.py:135,571-640` | 已有转换先例；升级为「`.canvas` → 真白板」成本可控，放 P4 | 确认（C15） |
| 11 | 设计模块 `manifold-3d` WASM 先例：lazy chunk + 预算单列 + `THIRD_PARTY_NOTICES` | `frontend/src/pages/design/designKernel/index.ts`、`THIRD_PARTY_NOTICES.md`、ADR 0195（已随 ADR 0211 移除） | 可复用的「重型前端依赖落地」路径，但它仍在主站 bundle 内，**不能**解决 CSS 门禁问题 | 新增（D7 的对比项） |
| 12 | 备份为**不升版本 + 未知键忽略**的加法式演进 | `src/cndb/plugins/workspaces/services/workspace_backup.py:57-62`、`:822` | 本期不新增备份键（模板表延后），备份契约零变更 | 新增（D8） |
| 13 | `docs/adr/README.md` 编号缺口须显式登记（H8） | `docs/adr/README.md:14-17` | 0203 必须同时进索引行与需求卡片，否则 `make adr-check` 报缺口 | 新增（收工项） |
| 14 | SVG 属于**可执行文档**（可含 `<script>` / `<foreignObject>` / `on*`），本项目现有 SVG 预览（图片原件族）走的是 `<img>` / `blob:` 而**不是**内联注入 | `frontend/src/pages/documents/DocumentAssetView.tsx:80-190` | 缩略图若用 `dangerouslySetInnerHTML` 直出，等于用户可控脚本执行（存储型 XSS） | 新增（D15） |
| 15 | 主站 bundle 与 CSS 门禁只覆盖 `dist/assets`；`frontend/public/` 下的静态文件原样复制到 `dist/` 根目录，不参与这两道门禁 | `frontend/vite.config.ts`（`build.outDir` / 静态复制）、`frontend/scripts/bundle-budget.mjs`（`assetPattern` 只匹配 `dist/assets`） | 「独立子应用」在门禁上是**真的不可见**——这既提供了绕开门禁污染的机制，也要求我们自建子应用门禁，否则只是把风险藏起来 | 新增（D7） |

**核心缺陷（需求要补的）**：现有体裁只有「Markdown 活文档」与「原件只读」两档，缺少「**结构化可视内容**」——它必须同时具备 Markdown 的活文档性质（版本链 / 双轨制 / 回收站 / 复制 / 跨区移动 / 备份）与原件族的「不被文本管线解析」的保护，而当前代码里这个语义只能靠 `is_folder` 与 `asset_file_key` 两个布尔拼凑，任何新体裁都会被文本管线误伤。

设计目标（不变量）：

- **I1 体裁判定单一入口**：`content_type` → kind 的映射只在 `documents/kinds.py::kind_of()` 一处定义；任何写 / 读 / 索引 / 导出路径只许读 kind，不许新增裸 `content_type == "..."` 分支（存量原件族分支随 P0 一并收敛）。
- **I2 未知体裁 fail-safe**：前端遇到不认识的 `content_type` 一律按**只读**渲染（禁止回落 Markdown 编辑器）；后端遇到未知 `content_type` 一律拒绝写入。宁可少一个入口，不可毁一份数据。
- **I3 白板与文本同权**：白板的权限、可见性、双轨制、分享、回收站、备份口径与 Markdown 文档**逐条相同**，不新增能力位、不新增旁路。
- **I4 白板永不进文本管线**：TOC / 摘要 / front-matter / 双链 / 知识图谱 / docx·pdf·md 导出对白板一律不适用，且必须**显式**排除（不靠「恰好没命中」）。
- **I5 重型引擎不进口袋**：引擎产物不进入主站 `dist/assets`（独立沙箱子应用），主入口 / 文档编辑器 / 文档列表 chunk 的体积增量必须为 **0**；子应用的兼容与体积由**同等口径的自建门禁**守住。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)，来源写 `ADR 0203 I#`（H27，ADR 0119）；本 ADR 作废删除前，先迁移仍在生效的 H 条目。
>
> **已登记（2026-12-03）**：I1 → `H76`（体裁判定单一入口）、I2 → `H77`（未知体裁 fail-safe），见 [CONSTRAINTS.md](../CONSTRAINTS.md) 的「设计与前端」表。登记起因是实测撞上了真实事故：[`H76`](../../src/cndb/plugins/documents/services/importers/importer.py) 所辖的导入链路当时仍写着裸 `content_type == "scene"` 比较，ADR 0212 新增的 bpmn 体裁被漏掉，导致「导入同名 Markdown 把流程图正文换成文本」（修法与回归用例见提交 `f4641b4c` 与 `tests/test_documents_kind_single_entry.py`）。I3 / I4 / I5 由接口层与结构测试守住，不进 H 台账——每加一条 H 都是永久的 grep 与 constraint-check 成本，只有「会被反复写歪且后果不可逆」的口径才值得登记。

## Decision

### 1. 数据模型

**新增常量与判定入口**（`src/cndb/plugins/documents/kinds.py`，P0）：

```python
KIND_TEXT = "text"      # markdown：解析 / 编辑 / 导出 md·docx·pdf / 进双链
KIND_SCENE = "scene"    # 场景（白板）：JSON schema / 沙箱编辑器 / 导出 png·svg·json / 不进双链
KIND_ASSET = "asset"    # 原件族（pdf / image / xlsx / pptx / mhtml / word）：只读
KIND_FOLDER = "folder"

def kind_of(content_type: str | None, is_folder: bool = False) -> str: ...
def text_content_types() -> tuple[str, ...]: ...   # ("markdown",)
def is_writable_text(content_type: str) -> bool: ...
```

- `CONTENT_TYPE_SCENE = "scene"` 加在 `models.py` 常量区（D14）；**不改** `ASSET_CONTENT_TYPES`（C16）。
- 零迁移：`Document.content_type` 已是 `String(32)`，无需 alembic 改表。
- **本期不新增任何表**：用户自定义白板模板延后（D8）；内置库是代码常量。

### 2. 判定算法（唯一入口）

```python
# documents/kinds.py
def kind_of(content_type: str | None, is_folder: bool = False) -> str:
    if is_folder: return KIND_FOLDER
    key = (content_type or "").strip().lower()
    if key == CONTENT_TYPE_SCENE: return KIND_SCENE
    if key in ASSET_CONTENT_TYPES: return KIND_ASSET
    return KIND_TEXT   # markdown 与历史未知值都按 text 处理（读路径兼容）
```

写路径的**白名单**另置（I2）：

```python
WRITABLE_CONTENT_TYPES = (CONTENT_TYPE_MARKDOWN, CONTENT_TYPE_SCENE)

def assert_writable_content_type(content_type: str) -> None:
    if content_type not in WRITABLE_CONTENT_TYPES:
        raise BadRequestError(f"不支持的文档类型: {content_type}")
```

必须复用该入口的路径（P0 一次收敛，禁止另写判断）：

| 路径 | 位置 | 改动 |
|---|---|---|
| 建 / 改正文 | `services/content/write.py::create_document` / `update_content` | 按 kind 分流：`scene` 走 `validate_scene()`，跳过元数据解析 |
| FTS | `services/content/fts.py::sync_fts` | `scene` 用 `_scene_index_text(content)` 代替原文 |
| 双链 | `services/content/links.py:70`、`content/graph.py` | 查询条件从 `is_folder == False` 追加 `content_type != CONTENT_TYPE_SCENE` |
| 序列化 | `services/content/serialize.py:142` | 输出 `kind` 字段（**加法式**，不改既有字段口径） |
| 导出 | `routers/documents.py:867-949` | 按 kind 与 format 交叉判定（D11） |
| 公开分享 | `routers/public.py:83,199` | 白板允许只读分享，分享页走只读白板渲染（P4） |
| 复制 / 移动 / 回收站 | `content/duplicate.py`、`trash.py` | 走既有文本路径即可（P1 加回归用例，不改逻辑） |

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `POST /{wid}/documents` | `DocumentCreate` 增 `content_type`（白名单，缺省 `markdown`）；`scene` 时 `content` 必须是合法场景 JSON，否则 400 `scene_invalid` |
| `GET /{wid}/documents/{id}` | 响应增 `kind`（加法式；既有字段零变更） |
| `PUT /{wid}/documents/{id}/content` | `scene` 文档走场景校验；未变化仍 409 `no_changes`；viewer 仍 202 转修改申请（零分支改动） |
| `GET /{wid}/documents/{id}/export` | 白板：`md` / `docx` / `pdf` → 400 `scene_not_exportable`；新增 `png` / `svg` / `scene`（`scene` 返回 `.excalidraw` JSON） |
| `GET /{wid}/document-scene-templates/builtin` | **唯一新增端点**：只读内置场景模板库（代码常量，`{categories:[…]}`，成员可读，沿用 ADR 0185 D4）。自定义模板的 CRUD 本期不提供（D8） |

实现注意：`/builtin` 与其它静态段路由必须声明在 `/{doc_id}` / `/{template_id}` **之前**（ADR 0185 已踩过 `builtin` 被当 int 解析成 422 的坑）。

### 4. 边界与例外

1. **未知 `content_type` 的读路径**：`kind_of` 回落 `text`（保证历史数据行为不变），`content_type` 原样返回；前端见「不在 `DOC_FORMAT_META` 且 `kind != text`」才进只读兜底。**未知类型不写**：写路径按 `WRITABLE_CONTENT_TYPES` 白名单拒绝（I2）。
2. **白板与修改申请**：`proposed_content` 存整份场景 JSON，但申请卡片**必须**展示元素级摘要——`compare_scene_elements()` 在 **P1** 落地（纯函数，输出 `{added, removed, text_changed, moved}` 计数与文本前后对比）。不做语义级三方合并（不做清单第 3 项）。
3. **白板的 `export_template_ref`**：白板不使用排版模板，`create_document` 时 `kind == scene` → 强制 `export_template_ref=None`，并允许 PATCH 传 `null` 清除。
4. **白板标签 / 状态 / 置顶 / 分享**：全部与 Markdown 一致（标签计数、`status` 三档、`pinned`、游客分享照旧），不新增列。
5. **场景内文档引用**：`scene_json` 内若含 `[[标题]]` 字面量，仅作纯文本渲染，不做解析、不进图谱（I4）；导入时 Excalidraw 的 `link` 属性（外链 URL）原样保留在元素上，不主动改写、不预取。
6. **SVG 安全（D15 / C18）**：一切用户可控 SVG 上库前服务端消毒（白名单标签与属性，剔除 `script` / `foreignObject` / `on*` / `href="javascript:"` / DOCTYPE 实体），前端一律 `<img src="data:image/svg+xml;base64,…">` 或 `blob:` 渲染；**禁止** `dangerouslySetInnerHTML` / `innerHTML`。内置库的 SVG 也是常量字符串，同样过消毒（防常量里误引入外链）。
7. **体积上限**：单篇场景 JSON ≤ 2 MiB（超限 413，非 400——与既有上传配额口径一致），元素数 ≤ 2000，单文本卡片 ≤ 20 000 字符；三项在 `services/scene/limits.py` 单点调整。

**本期不做（C19，写在这里而不是只留在卡片）**：

| # | 不做项 | 理由 | 重启条件 |
|---|---|---|---|
| 1 | 实时协同（OT / CRDT） | 与 `BACKLOG.md` §三「暂缓」一致；需块级模型先落地 | 0178 块模型立项后另评 |
| 2 | 白板内 `[[双链]]` **活引用**（卡片解析成文档链接 / 进图谱） | 场景 JSON 进 `iter_wikilinks` 会产生大量假边并污染图谱缓存（D6） | 块模型或专用解析器落地后再评 |
| 3 | 场景级语义三方合并 | 元素 id 由引擎生成、顺序不稳定，合并冲突不可判定 | 有真实的多人并发编辑诉求时 |
| 4 | `.canvas` **反向**导出（场景 → Obsidian Canvas） | 跨产品私有格式，非需求项 | 有明确迁移诉求时 |
| 5 | 白板 → `md` / `docx` / `pdf` 导出 | 白板无法表达为线性文本（D11） | 永不（如需留痕用 PNG） |
| 6 | 用户自定义白板模板（表 + CRUD） | MVP 价值集中在内置几套（D8） | 见 D8 触发条件 |
| 7 | 白板内容的全文检索（仅索引文本卡片） | 元素 JSON 无检索价值且膨胀 FTS | 永不 |

### 5. 迁移

无。`content_type` 列已存在；本期不新增表、不新增备份键，`workspace_backup.py` 零改动。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 格式判定 | `frontend/src/components/Document/docFormat.ts` | 新增 `DOC_KINDS` 镜像与 `scene` 条目（图标 `HighlightOutlined`，色 `#d4691e`，`asset: false`，`kind: 'scene'`）；`formatMeta` 增 `kind` 返回；新增 `isSceneContentType()`；未知类型不再当作可编辑 Markdown（I2） |
| 新建入口 | `frontend/src/pages/documents/DocumentsPage.tsx` | 桌面/移动新建下拉三档：新建文档 / 新建白板 / 新建文件夹；白板子项「从内置模板新建」；创建后跳白板页 |
| 侧栏入口 | `frontend/src/layouts/MainLayout.tsx` | 侧栏「新建」保留文档；白板不放侧栏（避免侧栏按钮膨胀），由列表页与命令面板提供 |
| 命令面板 | `frontend/src/components/commands.ts` | 新增「新建白板」命令（`/w/:wid/documents?create=scene`） |
| 白板宿主 | `frontend/src/pages/documents/scene/`（新增） | `ScenePage.tsx`（壳：顶栏 / 保存态 / 只读判定 / 承载 iframe）/ `sceneBridge.ts`（`postMessage` 协议 + origin 校验）/ `sceneApi.ts`（取场景、保存、导出）/ `sceneValidate.ts` / `sceneDiff`（展示元素级摘要）/ `sanitizeSvg.ts`（纯前端兜底，主权威在后端） |
| 沙箱子应用 | `frontend/scene-app/`（新增独立构建） | 引擎 + 画布 + 工具栏；**只**通过 `postMessage` 与宿主通信，**不**直连 API、不持有 token（D7） |
| 模板区 | `frontend/src/pages/documents/DocumentTemplatesPage.tsx`、`MainLayout.tsx:606-620` | `?kind=scene` 第三区；只读展示内置库 + 「用它新建白板」；页签顺序「导出模板 / 内容模板 / 白板模板」 |
| 路由 | `frontend/src/App.tsx` | `documents/:docId` 内部按 kind 分派到 Markdown 编辑器或 `ScenePage`（lazy），不新增顶层路由 |
| 样式 | `frontend/src/index.css` | 白板宿主容器 / 顶栏 / 只读横幅，只用 `--cn-*` token（H29）；**不**引入引擎样式到主站样式树 |
| 帮助 | `frontend/src/pages/help/content/tutorials.tsx` | 新增「白板」小节：新建 / 从内置模板 / 导出 / 与文档的区别（不进双链、不进知识图谱、不支持 md 导出） |

**引擎接入方式（D7 = 独立沙箱子应用，P2a 的技术前提）**：

- 宿主只负责：取场景 JSON → 传给 iframe → 收保存请求 → 以**宿主身份**调 API（鉴权留在宿主，子应用不持有 token）。
- 通信：`postMessage`，双向严格校验 `event.origin` + `event.source === iframe.contentWindow`；消息体带 `type` / `requestId`；场景数据只做数据传递，不传代码。
- iframe 设 `sandbox="allow-scripts"`（**不给** `allow-same-origin`，避免子应用触达宿主 DOM / cookie），**不**预加载：`src` 在用户首次打开白板时才赋值。
- 构建：`pnpm build` 先跑主站构建，再跑 `pnpm scene:build`（独立 vite 配置，`outDir` 落到 `frontend/public/scene/`，最终随主站产物复制到 `dist/scene/`）。子应用 `package.json` **不定义 `build` 脚本**：构建只经主站 `pnpm scene:build`（`cd scene-app && vite build`，直接调 vite 二进制，不读子应用自己的 build 脚本），这样 fspack 打包时不会把 `frontend/scene-app/` 误判为独立前端项目（见「已知坑」）。
- 门禁（**不得省略**）：子应用自带 `scene-app/scripts/check-compat.mjs`（复用主站 `FORBIDDEN_IN_CSS` 列表，扫 `dist/scene/**/*.css`）与体积上限检查（`scene-budget.json`，gzip 超限即失败）；主站 `scripts/scene-gate.mjs` 把这道门禁接进 `pnpm build` 与 `make check-frontend`。理由见 Context #15：`dist/scene/` 不在主站两道门禁的扫描范围内，不自建门禁就是**把风险藏起来**而不是解决它。

**D7 spike 实测结论（`@excalidraw/excalidraw@0.18.1`）**：

| 指标 | 实测 | 结论 |
|---|---|---|
| 引擎 CSS 命中基线禁令 | `:focus-visible` 19 处、`margin-inline` 10 处、`padding-inline` 6 处、`inset:` 14 处 | **A 路线（进主站 chunk）不可行**，会被 `check-browser-compat` 硬拦；与 D7 预判一致 |
| 入口体积 | 入口 JS 456 KiB gzip + CSS 22 KiB gzip；按需 chunk（mermaid 方言 / 语言包 / 字体）另外按需拉取 | 主站体积增量确实为 **0**；子应用自身设 515 KiB 上限 |
| 引擎文件 `version` | `VERSIONS.excalidraw = 2` | **必须归一化**：内部 schema 只认 `version: 1`，否则导入件与引擎保存都会被 `validate_scene` 拒绝（实现见下「引擎版本归一化」） |
| 依赖现代 API | `Array.prototype.at` / `Object.hasOwn` / `String.prototype.replaceAll`（未见 `structuredClone` / `randomUUID` / `Promise.any`） | 子应用自带 `src/compat.ts` 补这三个（与主站 `compat/polyfills.ts` 同口径） |

**CSS 达标方式（关键取舍）**：不关掉门禁、不删规则，而是在子应用构建期用 `scene-app/postcss.chrome81.mjs` 把越界写法**降级为旧内核等价物**——`inset` → `top/right/bottom/left`、逻辑属性 → 物理属性（固定 zh-CN / LTR）、`inline-size` → `width`、`:where(…)` 展开、`:focus-visible` → `:focus`。构建后门禁实测 0 违规，现代内核行为不变；唯一可见差异是旧内核上焦点态在鼠标点击时也会出现（仅样式，不涉及数据与权限）。

### 7. 测试清单

**判定层（单测）**

- `tests/test_documents_kind_matrix.py`（新）：四类 kind 映射；`WRITABLE_CONTENT_TYPES` 白名单；`ASSET_CONTENT_TYPES` 集合逐项等于既有 6 个（C16 锁死）。
- `tests/test_documents_scene.py`（新）：`validate_scene()` 的 JSON 非法 / `version` 不支持 / 元素超限 / 体积超限 / 文本卡片超长逐项报错码；`_scene_index_text()` 只抽出 `type=="text"` 的内容；`compare_scene_elements()` 摘要（新增 / 删除 / 文本改动）——**P1 必交付**（C20）。
- `tests/test_documents_scene_svg.py`（新）：SVG 消毒剔除 `script` / `foreignObject` / `on*` / `javascript:` href / DOCTYPE 实体；正常 `path` / `rect` 保留；超限丢弃不报错。
- `tests/test_documents_scene_builtins.py`（新）：内置库 key 唯一、分类归属存在、`sort_order` 决定顺序、key 集合与导出 / 内容模板内置库无交集。

**接口层**

- 白板创建（201）/ 非法类型（400）/ 文件夹传 `content_type` 被忽略（201 + `content_type=folder`）。
- 白板保存：合法 200；坏 JSON 400 `scene_invalid`；未变化 409 `no_changes`；viewer 202 + 申请载荷（`proposed_content` 为场景 JSON，且响应含元素级摘要）。
- 导出矩阵：`scene` 文档 × `{md,docx,pdf}` → 400 `scene_not_exportable`；× `{png,svg,scene}` → 200 且 `Content-Type` / 魔数正确。
- 白板**不进**双链：文本卡片含 `[[目标]]` 时，`GET /documents/{id}/links/outgoing` 返回空、目标文档 backlinks 不含该白板、知识图谱无该节点。
- 可见性：草稿白板对非创建者 404（H33）；已发布白板创建分享成功、归档后分享失效（H34）。
- 检索：搜索 `"type":"rectangle"` 不命中白板；搜索文本卡片内的中文可以命中。
- `GET …/document-scene-templates/builtin`：成员 200、结构与常量一致、不被 `/{doc_id}` 遮蔽（不返回 422）。

**迁移 / 备份**

- 无迁移、无新备份键：既有 `tests/test_workspace_backup_*.py` 零改动通过。
- 备份往返：白板正文（元素 / 视口 / `version`）逐字节一致。

**前端单测**

- `docFormat.test.ts` 扩展：`scene` 元数据 / `isSceneContentType` / 未知类型返回「只读兜底」而非 Markdown。
- `sceneValidate.test.ts` / `sceneDiff.test.ts` / `sanitizeSvg.test.ts` / `sceneBridge.test.ts`（纯逻辑，进 pure-tests 清单）。
- `DocumentsPage` 新建下拉三档 + 内置模板选择器；`DocumentTemplatesPage` 三个 `?kind=` 各自渲染且页签激活态正确。
- `DocumentEditorPage.*.test.tsx` 存量用例零放宽（C16 回归）。

**e2e（前端）**

- `critical/document-scene-whiteboard.spec.ts`（新）：P2a 打开白板 → 只读渲染 → 导出 PNG；P2b 新建白板 → 加文本卡片与矩形 → 连线 → 保存 → 刷新还原；`viewer` 保存出现「已提交修改申请」。
- `smoke` 追加：主站 `index.html` 不含 `scene/` 资源预加载（读 `index.html` 断言），主站 chunk 体积零增量（`bundle-budget` 全绿）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 后端：`kinds.py` 单一入口 + `CONTENT_TYPE_SCENE` + 白名单校验 + 文本管线排除（fts / links / graph / serialize）+ 存量原件族分支收敛到 kind；`test_documents_kind_matrix.py` | 低（不改用户可见行为，纯收敛） |
| **P1** | 后端：`services/scene/`（validate / limits / index_text / **diff** / svg 消毒）+ `create_document` / `update_content` 分流 + 导出矩阵；接口层测试 | 中（写路径分流是唯一会碰既有行为的地方） |
| **P2a** | 前端只读态：`docFormat` 镜像 + fail-safe 兜底 + 新建入口三档（文档 / 白板 / 文件夹） + `scene/` 纯逻辑（`sceneModel` 同口径解析 / `sceneSvg` 静态 SVG 渲染 / `sceneValidate` 前端校验） + `SceneReadonlyView` 只读视图 + 编辑器按 kind 分派 + 导出 SVG；**不引入引擎**——只读态用静态 SVG，引擎不可用时白板照样能看（D7 的 C 路线兜底）。沙箱子应用（`frontend/scene-app/`）随 **P2b** 一起落地，因为只有编辑需要引擎 | 中（新逻辑面 + 编辑器分派，但无新依赖、无构建链变更） |
| **P2b** | 前端编辑：沙箱 iframe 子应用（`frontend/scene-app/`，独立构建 → `dist/scene/` + 自建 compat / 体积门禁） + `sceneBridge`（`postMessage` 协议 / origin 与 source 双向校验 / `sandbox="allow-scripts"` 不给 `allow-same-origin`） + 工具栏与编辑能力 + 保存链路（双轨制 202 / 冲突提示）+ 元素级摘要展示；e2e 编辑链路 | **高**（新构建链 + 引擎兼容 + React 版本解耦，见 D7） |
| **P3** | 模板：内置库代码常量 + `GET …/document-scene-templates/builtin` + 模板页第三区 + 「从内置模板新建」；帮助教程 | 低（零迁移、零备份变更） |
| **P4** | 导入导出收尾：`.excalidraw` / Obsidian `.canvas` → 白板；白板分享页只读渲染；`USER_DOC_MAP` / `CONTEXT` 回填 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 白板的仓储形态 | **版本正文**（`document_versions.content` 存场景 JSON，不设 `asset_file_key`） | 白板是活文档：免费获得版本链 / 回滚 / 回收站 / 复制 / 跨区移动 / 备份；既有 `gz:` 内联压缩 + 外存分级已能承载 | ① **原件族**（`asset_file_key`）：`ensure_text_document` 会让保存直接 409，白板无法反复编辑；② **独立插件 + 新表**：与文档树 / 搜索 / 分享 / 备份全部脱钩，需重写 6 条既有能力 | `services/content/write.py`、`models.py` |
| D2 | 体裁判定 | 引入 `kind_of()` 单一入口（`text / scene / asset / folder`），读路径只读 kind | 现状体裁语义散落在 `is_folder` 与 `asset_file_key` 两个布尔上，新体裁必然多点 `content_type ==` 判断，正是 H70「单一可变状态」要防的形态 | 在各处直接判 `content_type == "scene"`：新增第 5 个体裁时又要全仓 grep，且必然漏点 | `documents/kinds.py`（新） |
| D3 | 新建入口形态 | 列表页新建下拉三档 + 命令面板；侧栏不放白板按钮 | 侧栏按钮已被 0190 收过一次（空间紧张）；白板是低频新建 / 高频编辑的体裁 | 单独一级导航模块「白板」：白板与文档同属文档域，独立模块会造成树 / 搜索 / 备份双轨 | `DocumentsPage.tsx`、`commands.ts` |
| D4 | 场景 JSON 的校验层级 | 服务端**权威校验**（`validate_scene`），前端同构实现只做即时提示 | 前端校验可被绕过；后端已有 `` ```chart `` 块的服务端校验范式可复用 | 只做前端校验：坏数据可直写版本链，数据不可恢复 | `services/scene/validate.py` |
| D5 | 未知 `content_type` 的读行为 | 前端**只读兜底 + 升级提示**，禁止回落 Markdown 编辑器 | 现状 `FALLBACK{asset:false}` 会让新体裁被文本编辑器打开并写回（毁数据），是本方案最高危点 | 保持现状回落：一次前后端发布错位即造成不可逆数据损坏 | `docFormat.ts`、`DocumentEditorPage.tsx` |
| D6 | 白板与双链 / 知识图谱 | **不参与**（既不作源也不作目标） | 场景 JSON 进 `parse.iter_wikilinks` 会把元素属性里的 `[[` 当链接，产生大量假边并污染图谱缓存 | 允许白板作目标（被 `[[白板名]]` 引用）：见不做清单第 2 项 | `content/links.py`、`content/graph.py` |
| D7 | 引擎落地形态与 Chrome 81 基线 | **默认走 B：独立沙箱子应用（iframe + 独立构建）**。引擎产物与 CSS 落在 `dist/scene/`，不进主站 `dist/assets`；宿主负责鉴权与 API，子应用仅收发场景数据；子应用**自建**同一套兼容与体积门禁 + `chrome81-smoke` 用例。A（引擎直接进主站 lazy chunk）仅作 spike 验证，**不作为路线** | `check-browser-compat.mjs:71` 无条件扫 `dist/assets` 全部 CSS 且无白名单；引擎面向现代内核，命中 `:where()` / `:focus-visible` 即构建失败。沙箱额外解决三件事：主站体积零增量（H21 / H31 自然满足）、引擎 React 版本与主站 React 19 解耦（peer 范围跨 17/18/19）、引擎样式不污染 `--cn-*` token 树 | ① **A 路线**（主站 lazy chunk）：需放宽或加白名单到 CSS 门禁（H 级口径变更），且 React 版本耦合与体积风险都在主站；② **C 路线**（只读降级）：直接牺牲需求，只在 B 的 spike 证明引擎在 Chrome 81 完全不可用时才启用，届时回写本 ADR | `frontend/scene-app/`（新）、`frontend/src/pages/documents/scene/`、`frontend/vite.config.ts`、`frontend/package.json` |
| D8 | 模板载体 | **MVP：仅代码常量只读内置库**（零迁移、零备份变更、仅 `GET …/builtin` 一个只读端点）。用户自定义白板模板表 `documents_scenetemplate` 与 CRUD **本期不做** | 首批价值集中在内置几套（流程图 / 架构图 / 时间线 / 泳道）；新建表要连带迁移 + 备份契约 + 面板 UI + 副本端点，成本远大于收益；内置只读库在 ADR 0185 已验证 | ① 本期就建 `documents_scenetemplate` 三件套：整期成本压在最不确定的需求上；② 复用 `documents_contenttemplate` 加 `kind` 列：异构内容压进同一列，读侧必判类型，既有「名称唯一」语义被混用 | `services/scene_builtins.py`（新）、`routers/scene_templates.py`（仅 builtin） |
| D9 | 模板入口 | 模板页第三区 `?kind=scene`（页签「白板模板」），不新建页面 | 与 ADR 0177 D4「单页双区」同范式，扩到三区成本最低；用户「模板」心智一处收敛 | 独立 `/documents/scene-templates` 页：三套模板分散在两个页面，找不到 | `DocumentTemplatesPage.tsx`、`MainLayout.tsx` |
| D10 | 权限与写路径 | 完全复用既有：`resolve_capabilities` + 双轨制 `resolve_write_mode` | H64 / H35 / H33 / H34 口径零改动即满足；白板不需要任何特权 | 为白板新增能力位（如 `EDIT_SCENE`）：无需求驱动，且扩大 H64 判定面 | 不改（0 行） |
| D11 | 导出能力边界 | `png` / `svg` / `scene` 三态；`md` / `docx` / `pdf` 明确 400 | 白板无法表达为线性文本；硬转成 md（图片化）会误导下游 | 「白板 → Markdown 文本摘要」导出：语义丢失且与 Obsidian Canvas 的「原 JSON 兜底」不一致 | `routers/documents.py`、`services/export/` |
| D12 | 导入范围 | P4 做 `.excalidraw` 直存 + `.canvas` 转换；未知字段保留 `_original` | Obsidian 导入已证明「结构文件 + 原 JSON 兜底」可行；`.excalidraw` 与内部 schema 同源，直存成本低 | P0 就支持双向（含场景 → `.canvas` 导出）：见不做清单第 4 项 | `services/importers/scene.py`（新）、`services/obsidian.py` |
| D13 | 分期与提交节奏 | P0 → P1 → **P2a（只读）→ P2b（编辑）** → P3 → P4，每期一个提交 | P2 的三重风险（新构建链 / 兼容 / React 耦合）几乎全在编辑态；拆开后只读态即使引擎不可用也能降级为「导出图 + 下载 JSON」，不出现功能黑洞 | 一次性大提交：体积 / 兼容 / 迁移三类风险混在一起无法定位，且 P2b 回退会连带丢掉只读能力 | — |
| D14 | `content_type` 取值名 | `scene`（中性格式名），**不用** `excalidraw` | 该值会进 DB / API / 备份包 / 前端镜像，是最难改的一处；同域既有取值全是格式名（`pdf` / `xlsx` / `pptx` / `mhtml` / `word`），无一为产品名。换成中性名后引擎可替换、`.excalidraw` 与 `.canvas` 都只是**导入格式**，且规避第三方商标在数据模型中的绑定 | `excalidraw`：把第三方品牌写死进数据契约，换引擎或加原生 `.canvas` 支持都要改数据；且在商标政策上不必要地引入风险 | `models.py` |
| D15 | 缩略图 / SVG 的安全口径 | 服务端**白名单消毒**（剔 `script` / `foreignObject` / `on*` / `javascript:` / DOCTYPE 实体）+ 前端**只用 `<img>` 渲染**；禁止 `dangerouslySetInnerHTML`；内置常量 SVG 同样过消毒 | SVG 是可执行文档，缩略图内容由用户可控（模板 / 导入），内联注入即存储型 XSS；`<img>` 上下文不执行脚本，是最低成本的根治 | ① 只限体积 256 KiB：体积不是安全边界；② 前端用 DOMPurify 擦：多一个依赖且服务端仍会存脏数据，别的消费方（导出 / 分享页）仍会中招 | `services/scene/svg.py`、`frontend/src/pages/documents/scene/sanitizeSvg.ts` |
| D16 | 不做清单的存放位置 | 写进本 ADR §4 末表（含理由与重启条件），不只留在需求卡片 | 卡片是需求原文副本，读 ADR 的人看不到；不做项散落后会被当成「遗漏」，反复被重新提案 | 只写卡片「未决问题」：实现期翻 ADR 的人看不到 | 本文件 §4 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：文档域获得结构化可视体裁，白板天然继承文档树 / 版本 / 回收站 / 复制 / 跨区移动 / 备份 / 分享 / 双轨制全部能力（零新增能力位）；`kind_of()` 把散落的体裁语义收敛成一处，为后续体裁（看板 / 思维导图）留出扩展点；沙箱形态让主站体积与 CSS 门禁零增量，引擎可独立升级甚至替换；模板只做内置库，整期零迁移、零备份契约变更。
- **负向**：多一条独立构建链（`scene-app`），构建时长与 CI 步骤增加；父子页面通信需要维护一套协议与 origin 校验；场景 JSON 的修改申请摘要弱于 Markdown 的逐行 diff；`docFormat` 两处镜像（后端常量 / 前端表）仍需 CI 断言维持一致。
- **风险与缓解**：
  - **Chrome 81 兼容**（最大风险）→ D7 走沙箱，主站门禁不受影响；但**必须**给子应用自建同口径门禁 + `chrome81-smoke` 用例，否则只是把风险藏起来。若引擎在 Chrome 81 完全不可用 → 启用 C 路线（只读降级）并回写 ADR。
  - **门禁盲区**（沙箱的副作用）→ 子应用门禁脚本纳入 `make check-frontend`，与主站同一套 `FORBIDDEN_IN_CSS` 常量（单一来源，避免两套口径漂移）。
  - **前后端发布错位毁数据** → D5 fail-safe（未知类型只读），发布顺序要求：后端先上（只拒绝写入新类型）再上前端。
  - **白板污染检索 / 图谱** → I4 显式排除 + 三条回归用例（「不命中 `"type":"rectangle"`」「无双链」「不进图谱」）。
  - **大场景性能** → 元素数 / 体积上限前置（400 / 413）；前端做虚拟化与分帧渲染，P2b 若实测 > 100 ms 才启动优化（先量后改）。
  - **XSS**（D15）→ 服务端消毒为唯一权威，前端 `<img>` 渲染，导出 / 分享页复用同一条消毒路径。

## 行业对照

| 维度 | Obsidian Canvas | Excalidraw（官方 app） | Notion / FigJam | 本设计 |
|---|---|---|---|---|
| 载体 | 独立 `.canvas` 文件，与笔记并列 | 独立 `.excalidraw` 文件 | 独立 block | **文档体裁**（D1）：进文档树、走版本链 |
| 与笔记关系 | 卡片可嵌 `[[双链]]` / 嵌入笔记 | 文件卡片链到外部 | 可嵌页面 | 字面量不解析（D6 / 不做清单 2） |
| 版本 / 历史 | 依赖文件同步工具 | 无内建版本 | 页面历史 | 复用文档版本链 + 双轨制修改申请（D10） |
| 模板 | 无内置模板 | Library 素材库 | 模板库 | 只读内置库（D8），自定义延后 |
| 导出 | 无（截图） | PNG / SVG / JSON | PNG / PDF | PNG / SVG / `.excalidraw` JSON（D11） |
| 权限 | 库内 | 端到端加密房间 | 页面级 | 工作区角色 + 行级不动（D10） |
| 检索 | 全文（笔记） | 无 | 全文 | 仅标题 + 文本卡片（D4 / I4） |
| 前端集成 | 原生 | 官方 library / 嵌入 | 原生 | **沙箱 iframe 子应用**（D7） |

来源：Obsidian Canvas 官方格式说明（`nodes` / `edges` / `type ∈ {text,file,link,group}`）；Excalidraw 文件格式（`type:"excalidraw"` / `version` / `elements` / `appState`）；两者字段语义高度同构，因此内部 schema 直接采用该结构，`content_type` 取中性名 `scene`（D14），`.excalidraw` 仅作为导入格式。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 体裁与收藏格式 | `Document.content_type` | 新增 `scene`，不改既有 6 个原件族常量 | ADR 0025 |
| 浏览器基线与 CSS 门禁 | `chrome81` + `check-browser-compat` | 不为单一功能放宽；引擎移出主站 `dist/assets`，子应用自建同口径门禁 | ADR 0026 |
| 正文内嵌结构化块 | `` ```chart `` | 白板**不**复用内嵌块（独立成篇），但其错误码 / 上限 / 降级范式被 `validate_scene` 复用 | ADR 0052 |
| 模板表 | `documents_exporttemplate` / `documents_contenttemplate` | 本期不新增表；白板模板只做内置常量 | ADR 0177 / 0185 |
| 内置只读库 | 代码常量 + `builtin:<key>` | 白板模板沿同一范式，key 集合与另两者无交集 | ADR 0185 |
| 重型依赖落地 | manifold-3d | 复用其懒加载 + 预算登记 + 许可声明路径，但白板改为**独立子应用**（不占主站预算） | ADR 0195（已随 ADR 0211 移除） |
| 备份契约 | v17 加法式演进 | 本期不新增键，备份零变更 | ADR 0075 / 0177 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/services/content/write.py`、`src/cndb/plugins/documents/services/content/fts.py`、`src/cndb/plugins/documents/services/content/links.py`、`src/cndb/plugins/documents/services/content/graph.py`、`src/cndb/plugins/documents/services/content/serialize.py`、`src/cndb/plugins/documents/services/search.py`、`src/cndb/plugins/documents/services/references.py`、`src/cndb/plugins/documents/routers/documents.py`、`src/cndb/plugins/documents/routers/public.py` | `tests/test_documents_kind_matrix.py`、`tests/test_documents_scene_api.py`、`tests/test_documents_content_split.py`、`tests/test_document_public_share.py` | `7c175a26` |
| P1 | 已落地 | `src/cndb/plugins/documents/services/scene/limits.py`、`src/cndb/plugins/documents/services/scene/validate.py`、`src/cndb/plugins/documents/services/scene/diff.py`、`src/cndb/plugins/documents/services/scene/svg.py`、`src/cndb/plugins/documents/services/content/write.py`、`src/cndb/plugins/documents/services/change_requests.py`（**C14 三态导出**于 P2b 补齐，落点见 P2b 行） | `tests/test_documents_scene.py`、`tests/test_documents_scene_api.py`、`tests/test_documents_scene_export.py` | `f0680286` |
| P2a | 已落地 | `frontend/src/components/Document/docFormat.ts`、`frontend/src/pages/documents/scene/sceneModel.ts`、`frontend/src/pages/documents/scene/sceneSvg.ts`、`frontend/src/pages/documents/scene/sceneValidate.ts`、`frontend/src/pages/documents/scene/SceneReadonlyView.tsx`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/documents/DocumentsPage.tsx`、`frontend/src/components/commands.ts`、`frontend/src/index.css` | `frontend/src/pages/documents/scene/sceneModel.test.ts`、`frontend/src/pages/documents/scene/sceneSvg.test.ts`、`frontend/src/pages/documents/scene/sceneValidate.test.ts`、`frontend/src/pages/documents/scene/SceneReadonlyView.test.tsx`、`frontend/src/components/Document/docFormat.test.ts` | `3f86cec5` |
| P2b | 已落地 | `frontend/scene-app/src/SceneEditor.tsx`、`frontend/scene-app/src/normalize.ts`、`frontend/scene-app/src/protocol.ts`、`frontend/scene-app/src/compat.ts`、`frontend/scene-app/postcss.chrome81.mjs`、`frontend/scene-app/scripts/check-compat.mjs`、`frontend/scene-app/scripts/scene-budget.json`、`frontend/scripts/scene-gate.mjs`、`frontend/scripts/browser-compat-rules.mjs`、`frontend/src/pages/documents/scene/SceneEditorView.tsx`、`frontend/src/pages/documents/scene/SceneEditorView.css`、`frontend/src/pages/documents/scene/sceneBridge.ts`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/package.json`、`frontend/eslint.config.js`、`src/cndb/plugins/documents/services/scene/export.py`、`src/cndb/plugins/documents/services/scene_export.py`、`src/cndb/plugins/documents/routers/documents.py` | `frontend/src/pages/documents/scene/sceneBridge.test.ts`、`frontend/tests/e2e/critical/document-scene-whiteboard.spec.ts`、`tests/test_documents_scene_export.py` | `9dac1b1f` |
| P3 | 已落地 | `src/cndb/plugins/documents/services/scene_builtins.py`、`src/cndb/plugins/documents/services/scene_templates.py`、`src/cndb/plugins/documents/routers/scene_templates.py`、`src/cndb/plugins/documents/plugin.py`、`frontend/src/api/sceneTemplates.ts`、`frontend/src/pages/documents/SceneTemplatePanel.tsx`、`frontend/src/pages/documents/DocumentTemplatesPage.tsx`、`frontend/src/layouts/MainLayout.tsx` | `tests/test_documents_scene_builtins.py`、`frontend/src/pages/documents/SceneTemplatePanel.test.tsx`、`frontend/src/pages/documents/DocumentTemplatesPage.test.tsx`、`frontend/src/layouts/MainLayout.test.tsx` | `6553aeb4` |
| P4 | 已落地 | `src/cndb/plugins/documents/services/scene/importers.py`、`src/cndb/plugins/documents/services/importers/reader.py`、`src/cndb/plugins/documents/services/importers/formats.py`、`src/cndb/plugins/documents/services/importers/importer.py`、`frontend/src/pages/public/PublicSharePage.tsx`、`frontend/src/api/documents.ts`、`frontend/src/api/publicShare.ts` | `tests/test_documents_scene_import.py`、`frontend/src/pages/public/PublicSharePage.test.tsx` | `4b54d537` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：**P0-P4 与 P2b 全部落地**，按 README 口径置 `Implemented`（不变量 I1 / I2 已登记为 H76 / H77）。
- 已完成（按提交顺序）：
  - **P0** `7c175a26`：`kinds.py` 体裁判定单一入口 + `CONTENT_TYPE_SCENE="scene"` + 写入口白名单 + 文本管线排除（fts / links / graph / references / 搜索重建）+ 导出 400 守卫 + 响应带 `kind`
  - **P1** `f0680286`：`services/scene/`（limits / validate / diff / svg）+ 写路径权威校验（建行前拒绝、不留痕迹）+ 修改申请元素级摘要 + SVG 白名单消毒（DOCTYPE / ENTITY 预检拒绝）
  - **P2a** `3f86cec5`：前端 `DocKind` 镜像 + **未知体裁 fail-safe 只读** + 静态 SVG 渲染器 + 只读视图 + 新建白板三档入口 + 编辑器按 kind 分派并禁用 Markdown 编辑
  - **P3** `6553aeb4`：内置白板模板库（4 套代码常量）+ 单一只读端点 + 模板页第三区 + 页签与列表入口（零迁移、零备份变更）
  - **P4** `4b54d537`：`.excalidraw` / Obsidian `.canvas` 导入 + 同名不同体裁按改名处理 + 分享页 `kind=scene` 只读渲染
  - **P2b**：沙箱子应用 `frontend/scene-app/`（独立 vite 构建 → `public/scene/` → `dist/scene/`）+ `postMessage` 协议（宿主/子应用双向校验 `source`）+ 编辑态宿主 `SceneEditorView`（引擎失败自动降级只读）+ 保存链路（提交/草稿前向引擎索取当前画布）+ 白板未保存提示 + 引擎文件版本归一化 + **C14 三态导出**（`svg` / `png` / `scene`，服务端独立渲染）+ 子应用自建 CSS/体积门禁接入主站构建链
- D7 spike 已执行，结论见 §6「D7 spike 实测结论」：A 路线被基线门禁硬拦，B（沙箱）成立，C（只读降级）作为引擎故障时的兜底保留。
- 下一步（可选，均未开工）：
  1. `chrome81-smoke` 补一条白板用例（当前按 D7 要求「子应用自建门禁 + 主站构建链接入」已满足最小口径，真实 Chromium 81 冒烟仍缺白板项）；
  3. 元素级摘要（C20）已由 P1 的 `diff.py` 提供，请求侧 UI 展示可继续打磨。
- 已知坑：
  - **未知 `content_type` 必须只读兜底**（`docFormat.ts` 的 `FALLBACK`），这是本方案最高危点；发布顺序必须「后端先、前端后」。
  - `/document-scene-templates/builtin` 若将来加 CRUD，必须声明在 `/{template_id}` **之前**（ADR 0185 已踩过 `builtin` 被当 int 解析成 422）。
  - `check-browser-compat` 与 `bundle-budget` 都只看 `dist/assets`：P2b 的沙箱子应用落在 `dist/scene/` 对它们**不可见**——子应用门禁必须自建，且与主站共用同一份 `FORBIDDEN_IN_CSS` 常量，别写成第二份口径。
  - iframe 的 `sandbox` 不要加 `allow-same-origin`；`postMessage` 必须双向校验 `origin` 与 `source`。
  - **校验勿用 `payload.get(...) or []`**：`{}` / `""` 是 falsy，会被静默当成「空场景」通过（P1 已踩过）。
  - 渲染用户可控 SVG **只能** data URL + `<img>`，禁 `dangerouslySetInnerHTML`（P3 已自纠过一次）。
  - 备份是加法式演进：本期零变更；将来若加模板表，新增键**不升** `BACKUP_VERSION`。
  - **引擎文件版本 ≠ 内部 schema 版本**（P2b 踩过两次）：`serializeAsJSON` 与 `.excalidraw` 文件的 `version` 是引擎自己的（0.18 为 `2`），内部只认 `1`。导入侧在 `services/scene/importers.py::normalize_scene_payload` 归一化，子应用侧在 `scene-app/src/normalize.ts::normalizeScene` 归一化；来源版本存 `source_version`（校验不读）。漏掉任一处，表现都是「改完存不上 / 导入后一保存就 400」。
  - **子应用 `postMessage` 的目标 origin 只能是 `'*'`**：`sandbox="allow-scripts"`（无 `allow-same-origin`）下子应用自身 origin 是字符串 `"null"`，无法指定目标 origin；安全性**完全依赖宿主侧 `event.source === iframe.contentWindow` 校验**（`sceneBridge.ts::isFromSceneFrame`），这条不可省。
    - **同一条约束在浏览器扩展侧的表现（勿误判为本仓 bug）**：白板页面控制台出现 `Uncaught (in promise) SyntaxError: Failed to execute 'postMessage' on 'Window': Invalid target origin 'null'`（栈里是 `content_main.js` 之类的文件名）。该文件**不在本仓**——是扩展（翻译 / 划词一类）注入子应用 iframe 的 content script，它按 `postMessage(msg, location.origin)` 的常见写法发消息，而沙箱内 `location.origin === "null"`（`"null"` 不是合法 targetOrigin，只有 `'*'` / `'/'` / 真实 origin 才行），于是必抛；扩展又拿不到宿主 origin，无法自救。**判据**：`grep -r content_main` 全仓无命中 + 本仓三处 `postMessage` 全部硬编码 `'*'`（本文件 / `SceneEditor.tsx` / `designWorker` 走 Worker 无 targetOrigin）+ 干净 Playwright 环境跑 `document-scene-whiteboard.spec.ts` 全绿。**处置**：不改代码（不影响白板功能），复现请用无痕窗口或对该站点禁用扩展；**不得**为消除这条报错给 iframe 加 `allow-same-origin`——那会让子应用触达宿主同源 DOM / cookie，沙箱失效，违反 D7 与 `CONSTRAINTS.md` 的安全口径。
  - **子应用产物不入库**：`frontend/public/scene/` 已加进 `.gitignore`（约 8 MB），由 `pnpm scene:build` 生成；`pnpm build` 自动先构建子应用，单独跑 `pnpm build:main` 会跳过它。
  - **子应用 `package.json` 不得定义 `build` 脚本**（2026-12-01 发布 v0.5.9 时 fspack 打包连红）：fspack 按「目录含 `package.json` 且有 `scripts.build`」自动识别独立前端项目，会把 `frontend/scene-app/` 也当作待打包前端——跑完 `pnpm run build` 后去 `scene-app/{dist,deploy}` 找产物，但子应用 vite `outDir` 是 `../public/scene`（产物根本不落自身目录），于是报「前端构建完成但产物目录仍为空」，`release.yml` 的 `pack-windows` / `pack-linux` 双双失败。子应用构建**只**经主站 `pnpm scene:build`（`cd scene-app && vite build`），不读子应用自己的 build 脚本，故删掉该脚本即可让 fspack 跳过它；**勿再补回**，否则下一次打 tag 发布会再次连红。
  - **子应用入口必须是站点绝对路径 `/scene/index.html`**（2026-12-03 修复）：`iframe.src` 的相对路径按**宿主文档 URL** 解析，而白板页在 `/w/:wid/documents/:docId`，相对值 `scene/index.html` 会变成 `/w/1/documents/scene/index.html` —— 命中后端 SPA 回退，把**主站** index.html 塞进沙箱 iframe（现象：控制台报 `@vite/client` 跨源 + 白板白屏）。`SCENE_APP_PATH` 与它的单测已锁死「以 `/` 开头」。
  - **`/scene/**` 必须带 `Access-Control-Allow-Origin: null`**（同批修复）：`sandbox="allow-scripts"`（不给 `allow-same-origin`，D7 刻意为之）让子应用落在**不透明 origin**，其 `Origin` 是字符串 `"null"`，于是里面的 `<script>` / `<link rel=stylesheet>` 按 CORS 规则加载，响应缺 ACAO 即被浏览器拦掉。生产在 `app.py::_scene_app_cors` 补、dev 在 `vite.config.ts::sceneAppCorsPlugin` 补，**只覆盖 `/scene/` 前缀**、值写 `null` 而非 `*`（不与 H36 的 `CORS_ORIGINS` 混为一谈）。两处缺任一处都是「白板打不开」，且两条报错文案相似，排查时先看**iframe 实际 URL** 再看响应头。
  - **`app.py::_scene_app_cors` 必须无条件注册，不能放进 `if _SPA_READY:` 块**（2026-11-30 修）：该块的条件是 `src/cndb/static/{assets,index.html}` 是否存在，本机前端已 build 所以恒绿；CI 的 `Test (Python 3.12)` job 不构建前端，整块不执行 → `/scene/**` 一个 CORS 头都不带，`tests/test_scene_app_cors.py` 只在 CI 红（run 46361288586：`2 failed`）。中间件的语义与「前端是否构建」无关（404 也要带头，否则浏览器把 404 报成 CORS 错误），因此注册放在模块级；回归用例 `TestSceneAppCorsRegistration` 断言 `app.user_middleware` 里挂着它，不依赖静态文件存在。
  - **`eslint` 必须忽略 `public/scene`**：那是压缩后的引擎产物，不忽略会把上万条压缩代码报成 lint 错误。
  - **白板图片（`files`）随场景 JSON 落库（2026-12-12 修复）**：子应用 / 导入器只保留 `data:image/(png|jpeg|gif|webp);base64` 位图，SVG 一律丢弃（可携带脚本）；图片元素 `fileId` 同步保留，只读渲染器按 `files[fileId].dataURL` 画 `<image>`。体积仍受 2 MiB 上限约束——图片过大时保存返回 413（显式失败），不再静默丢图导致裂图。
  - **引擎 UI 中文化 + 自定义控制条（2026-12-12）**：`Excalidraw` 传 `langCode="zh-CN"`，帮助弹窗 / 菜单 / tooltip 随 locale 显示中文；背景与主题做成与 `.help-icon` 同尺寸的图标按钮，portal 到 `.layer-ui__wrapper__footer-right` 左侧（`order:-1`），同一 flex 行、复用 `--island-bg-color` / `--lg-button-size` 等引擎变量，和帮助按钮同风格同位置；主题支持「跟随页面 / 浅色 / 深色」，宿主切换主题时通过 `{type:'theme'}` 消息实时同步。隐藏 `.dropdown-menu-button` / `.layer-ui__wrapper__top-right` / `.sidebar` / `.default-sidebar` / `.sidebar-trigger(s)`（右侧大纲默认不出现），原生帮助按钮（`.help-icon`）与 `?` 弹窗也隐藏（其条目未完全汉化且含当前不可用操作），替换为自建中文帮助面板，只列已验证可用的操作；保留形状工具栏、撤销重做。
  - **查看态深色底必须反色（2026-12-12）**：「深色」只换背景会让默认深色线条 / 文字消失。`sceneSvg` 在深色底（显式 `invertColors` 或背景亮度 < 0.45）按 HSL 明度反转元素颜色，保留色相 / 饱和度，透明色不变。
  - **模板 / 导入正文先过 `restoreElements`（2026-12-12）**：历史模板元素缺 `versionNonce` / `seed` / `isDeleted` 等字段，直接 `updateScene` 会出现空白与不可拖动；子应用在 `applyScene` 前调用引擎 `restoreElements(..., { repairBindings: true, refreshDimensions: true })`。
  - **查看态必须用 Blob URL，不能再用 SVG data URL（2026-12-12）**：含内嵌图片的 SVG 经 `encodeURIComponent` 后轻易超过 Chromium 的 URL 长度上限，`<img>` 解码失败（编辑态由引擎 canvas 正常渲染，故只在查看态报「渲染失败」）。`SceneReadonlyView` / `SceneThumbnail` 统一走 `URL.createObjectURL(new Blob([svg]))`；`sceneSvgDataUrl` 只保留给无内嵌图片的小体积内置模板预览。
  - **默认模式不能只看 `status`（2026-12-12）**：未发布但已提交的文档 `status` 仍是 `draft`，先前的「draft → 默认编辑」让用户每次点开都被拉回编辑态。现口径：有服务端草稿，或 `version_number <= 1`（从未提交的新文档）才默认编辑；已提交（`>1`）默认查看，需继续编辑时手动点「编辑」。
  - **保存中 / 保存失败时禁止切查看（2026-12-12）**：切查看会卸载 iframe，草稿保存未完成时只读视图拿到的是保存前正文（`files` 尚未落库 → 预览失败 / 图片不全，刷新后才恢复）。`handleModeChange` 现在：`draftMut.isPending` 时拒绝切换并提示；否则 `await mutateAsync` 成功后才切，失败留在编辑态并展示 `saveError`（如 413 体积超限）。`SceneReadonlyView` 对「图片元素存在但 `files` 缺失」给明确 Alert（返回编辑再保存 / 2 MiB 上限提示）。
  - **宿主侧三处状态判据必须看 ref / 净变化，不能看 state / 原始值**（2026-11-30 缺陷修复轮，四个现象同源）：白板编辑链路上「引擎是否就绪」「有没有用户改动」「落库的基准是什么」这三件事都不能用朴素写法，否则分别表现为「引擎正常却 8s 后被降级」「保存按钮永远是灰的」「切查看看不到刚画的东西」。
    - **超时兜底读 ref 不读 state**：`handleLoad` 里 `setTimeout` 的回调闭包捕获的是**挂载时**的 `engineReady`（恒 `false`），引擎握手成功后既不清定时器也不改闭包 → 必然在 8s 后自我降级。判据用 `engineReadyRef`，并在 `ready` / `error` / 卸载 / 重试四处 `clearTimeout`。任何「X 秒后检查某个 state」的兜底都要先问：这个 state 在闭包里会不会是旧值。
    - **白板的脏标记是宿主判定的唯一来源**：用户改动只存在于 iframe 内，`content` state 要等落库才更新，所以 `hasChanges = content !== latestContent` 对白板**恒为 false** —— 保存 / 提交按钮永远是灰的。`hasChanges` / `hasUnsaved` 必须并入 `sceneHasEdits`（体裁是 scene 且引擎回报 dirty）。
    - **引擎侧「脏」要按净变化算**：`updateScene`（程序化载入）同样触发 `onChange`，直接上报会让宿主一打开白板就显示「未保存」。用 `getSceneVersion` 记基线，且**先上基线再 `updateScene`**（顺序反了，`onChange` 里读到的仍是旧基线）。宿主落库成功后发 `synced` 上移基线。
    - **切模式必须先取正文再卸载**：`setViewMode('view')` 会卸载 iframe，之后再 `getScene()` 没人应答、超时回落旧 state —— 用户看到的就是「编辑后不可查看 / 保存后再编辑丢内容」。顺序固定为「取正文 → `setContent` → 切模式 → 落草稿」；`draftMut.onSuccess` 的「已保存」基准用**实际提交的 body**，不是调用方手里的旧 state。
    - **降级 UI 与重试按钮必须留在编辑器内部**：宿主页面在 `sceneEngineFailed` 时把 `SceneEditorView` 换成 `SceneReadonlyView`，编辑器连同它自己的「重试」按钮一起被卸载，用户只能刷新页面。降级视图与重试归 `SceneEditorView` 管，页面只按 `viewMode` 分派；`handleReload` 还要回调 `onEngineUnavailable('')` 清掉宿主标记。
    - **老用例可能靠缺陷在过**：`document-scene-whiteboard.spec.ts` 的「只读态用静态 SVG 渲染元素」原先等的是「引擎被 8s 误降级后出现的 `scene-view`」，修掉误判后立刻红。这类用例要在修复时一起改口径（显式点「查看」），否则修好一处、门禁红一片，容易被误判成回归。
  - **台账收口（H27）**：I1 / I2 已登记进 `CONSTRAINTS.md`（H76 / H77）。登记不是形式动作——2026-12-03 实测发现 `services/importers/importer.py` 仍用裸 `content_type == "scene"` 比较，ADR 0212 新加的 bpmn 体裁因此被漏掉（导入同名 Markdown 会把流程图正文覆盖成文本），已按 I1 收口为 `kind_of` 判据并补结构守卫 `tests/test_documents_kind_single_entry.py`。
- 2026-11-30 缺陷修复轮（白板编辑链路，四个现象 / 五个根因，全部落在宿主与桥接层）：新增 `SceneEditorView.test.tsx` 10 例、`DocumentEditorPage.sceneSave.test.tsx` 3 例，e2e `document-scene-whiteboard.spec.ts` 5 → 8 例。详见 CHANGELOG「【文档 / 白板】白板编辑后不可查看…」条目。
- 2026-12-01 发布修复轮（CICD）：v0.5.9 的 `release.yml` 因 fspack 把 `frontend/scene-app/` 误判为独立前端项目而 `pack-windows` / `pack-linux` 连红（根因见「已知坑」）；修复为删除子应用 `package.json` 的 `build` 脚本，经 fspack `_detect_frontends` 复验只识别到 `frontend/`，`pnpm build` 全链（scene:build → tsc → vite → sync-static → compat → scene-gate）全绿。
- 最近一次全绿：2026-11-30，`make check-fast`（gitkeep / adr / constraint / ruff / pyrefly / 前端 tsc + eslint + pure-tests 清单）/ 前端全量 `vitest run` 326 文件 4162 例 / `tsc -b` 0 error / `scene-gate`（CSS 无基线违规，入口 468.3 KiB ≤ 515.0 KiB）/ Chromium 81 兼容 0 warning / e2e `document-scene-whiteboard.spec.ts` 真机 8 例。
