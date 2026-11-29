# 需求卡片：MHTML 内置目录导航失效修复（锚点映射与自身链接判定）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0196（S1，方案并入本卡片，无 ADR）
- 来源 / 提出人：用户（会话 2026-12-01）
- 日期：2026-12-01
- 关联 ADR：无（S1：仅动后端导入转换器 `importers/html.py` / `importers/mhtml.py` 与判定层单测，无数据模型 / 迁移 / 权限 / 对外契约变化）
- 关联前序：`docs/adr/0049-mhtml-import.md`（MHTML 导入与 D9 自身链接）、`docs/requirements/0064-mhtml-preview.md`（MHTML 原件预览）
- 状态：**P0 / P1 已落地**（2026-12-01 用户确认「1」= 直接按 P0+P1 实施）

## 需求原句（逐字）

> 文档，导入mhtml格式的文件，其内置的目录导航无法生效，有无可行改进方案。

后续确认：

> 1

（即：按 P0 + P1 全量实施，P2 可选项不做。）

## 背景（实测，非推测）

以 Chrome「另存为 MHTML」快照与 Word / Office「另存为网页」两种真实形态构造样例，在 `.venv`
直接跑 `convert_mhtml`（convert 模式）与 `build_preview_html`（archive 模式预览），目录导航
失效是**四个独立断点叠加**：

| # | 输入形态 | 现状产物 | 结果 |
|---|---|---|---|
| 1 | 根 part 有 `Content-Location`，目录链 `file:///…/page.html#s01` | `#doc-h-引言` | ✅ 可跳 |
| 2 | 只有**顶层** `Snapshot-Content-Location`（无 part 级 `Content-Location`） | 原样保留 `file:///…/page.html#s01` | ❌ 点了跳出应用 |
| 3 | 相对自身链接 `page.html#s02` / `/doc/page.html#s02` | 原样保留 | ❌ 跳到 `/w/:wid/documents/page.html#s02` → 404 |
| 4 | 旧式命名锚点 `<a name="_Toc123"></a>`（Word / 老式快照主力写法） | 映射到「该锚点之前最近的标题」 | ❌ 指向错误章节（实测「4 结论」跳到「3 结果」） |
| 5 | Word 导出 `<p class=MsoHeading2>结论</p>` | 退化为普通段落 | ❌ 整篇无标题 ⇒ 后端无锚点、前端无大纲 |
| 6 | archive 模式预览 `build_preview_html` | `href` 一律不改写 | ❌ 沙箱 iframe 内点击导航到原站地址 / 无反应 |

### 根因（已定位到函数）

| 根因 | 位置 | 说明 |
|---|---|---|
| 自身链接只认根 part 的 `Content-Location` | `importers/mhtml.py:159-188`（`parse_mhtml_full`） | 顶层 `Snapshot-Content-Location` 完全未读取，`base_url` 为空 → 绝对链接全部落空 |
| 无 scheme 分支比对对象错误 | `importers/html.py:481-511`（`_same_document_fragment`） | 比的是 `ctx.path`（`page.mhtml`）的 basename，永远不等于 `page.html` |
| 锚点索引只认 `id` | `importers/html.py:273-300`（`_anchor_index`） | `<a name="…">` 不入索引 → 退化到「最近标题」导致错指 |
| 标题只认 `h1..h6` | `importers/html.py:646-720`（`_blocks` / `_HEADING_TAGS`） | Office 的 `MsoHeading*` / `role=heading` 不入标题 ⇒ 无锚点、无大纲 |
| 预览链路不碰链接 | `importers/mhtml.py:315-395`（`build_preview_html`） | 只内联素材，`href` 原样输出，沙箱内无法跳转 |

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「目录导航无法生效」 | **自身链接判定补齐 base_url 兜底链**：`parse_mhtml_full` 的根 `Content-Location` 为空时回退顶层 `Snapshot-Content-Location` 头，仍为空则用首个非空 part 级 `Content-Location`；兜底只影响链接判定，不改素材匹配索引 | `importers/mhtml.py` | 单测：只有 `Snapshot-Content-Location` 时 `file:///…/page.html#s01` → `#doc-h-引言`；三处皆空时行为与今天一致 |
| C2 | 同上 | **相对自身链接按 base_url 判定**：`_same_document_fragment` 的无 scheme / 无 netloc 分支改为「basename 与 `base_url` 的 basename 相同（`ctx.path` 兜底）」，覆盖 `page.html#x` / `./page.html#x` / `/doc/page.html#x` 三种写法；basename 不同者仍视为跨文档链接原样保留 | `importers/html.py` | 单测：三种相对写法均改写成 `#doc-h-…`；`other.html#x` 保持原样 |
| C3 | 同上 | **命名锚点入索引**：`_anchor_index` 同时读 `id` 与 `<a name="…">`，`name` 与 `id` 同优先级（`id` 优先，避免同名冲突时覆盖）；`_Toc*` 类锚点仍走既有「所在标题 → 最近标题」退化逻辑，但因索引命中不再错指 | `importers/html.py` | 单测：`<a name="_Toc1"></a><h2>结论</h2>` → 目录链 `#_Toc1` 映射到 `#doc-h-结论`；`id` 与 `name` 同名时取 `id` 所属标题 |
| C4 | 同上 | **Office 标题识别**：`<p class="MsoHeading1..9">` 与 `role="heading"` + `aria-level="1..6"` 视为对应级别标题（参与 `_blocks` 块级渲染、`_anchor_index` 最近标题退化、标题剥离）；**`MsoToc1..9` 显式排除**（目录行不得被当作标题，否则目录会自指） | `importers/html.py` | 单测：`MsoHeading2` → `## 标题` 且 `_Toc` 目录链正确映射；`MsoToc1` 不产生标题；`aria-level=3` → `###` |
| C5 | 「无法生效」 | **死链告警**：转换结束后统计正文中仍为「裸 fragment 且无对应标题锚点」的链接，按 `未映射的文内锚点：N 个（示例：#_Toc9）` 追加一条 warning；只告警不阻断、不改正文 | `importers/html.py` | 单测：无对应标题的锚点产生 1 条 warning 且正文链接保留；全部命中时无告警 |
| C6 | 「目录导航无法生效」 | **归档预览链接改写**：`build_preview_html` 把指向根文档自身的绝对 / 相对 URL（与 C1/C2 同一判定口径）重写为纯 `#fragment`，元素 `id` 保持原样（预览 HTML 是原 HTML，不需要 `doc-h-` 映射）；跨文档链接原样保留 | `importers/mhtml.py` | 单测：`file:///…/page.html#s01` / `page.html#s02` → `#s01` / `#s02`；`https://other/x#y` 保留 |
| C7 | 同上 | **跳转可见反馈**：预览 HTML 注入最小样式 `:target { outline: 2px solid … }`（颜色走 `--cn-*` 变量并带兜底色），零脚本、`sandbox=""` 与 `Content-Security-Policy: sandbox` 均不变 | `importers/mhtml.py` | 单测：产物含 `:target` 规则；响应头口径不变（既有路由测试回归） |
| C8 | （安全约束） | 本卡不放开任何脚本 / 同源能力：预览仍 `sandbox=""` + `CSP: sandbox`，转换产物仍为纯 Markdown；C4 只影响块级渲染与锚点，不引入 raw HTML 直通 | `importers/html.py`、`importers/mhtml.py`、前端 | 既有 mhtml 预览 / 安全单测回归 |
| C9 | （回归约束） | convert 模式既有产物不变：无锚点的普通文档、外链图片、`_assets` 相对引用、`data:` URI 落盘、内联 SVG 落盘等 ADR 0049 已落地行为零变化；archive 模式导入链路（不解析）完全不动 | `importers/` 既有链路 | 既有 143 例 `test_documents_file_import_convert.py` 全绿 |
| C10 | （文档约束） | `CHANGELOG.md` 条目（`(需求 0196)`）；`docs/adr/0049-mhtml-import.md` 交接补一句 D9 口径扩展；`CONTEXT.md` 术语「MHTML 导入」补锚点映射口径 | 文档 | `make check-docs` |

约束编号在实现中原样引用；不重编号、不合并。

## 决策（S1 方案）

- **D1 只修锚点映射，不改标题算法**：`doc-h-<标题 slug>` 是后端 `_heading_anchor` 与前端
  `outline.headingAnchor` 的唯一共享算法（ADR 0049 D9），本卡只保证「链接能命中该算法」，
  不改算法本身、不引入元素 id 直通（否则要加 `rehype-raw` + 前端锚点改写，破坏单一算法）。
- **D2 base_url 兜底顺序固定**：根 part `Content-Location` → 顶层 `Snapshot-Content-Location` →
  首个非空 part 级 `Content-Location` → 空。前两级覆盖 Chrome / Word 两个主流生产者；第三级
  只为「快照头被剥掉」的裁剪产物兜底。
- **D3 命名锚点退化逻辑保留**：`<a name>` 命中索引即精确映射；未命中（引注 / 脚注等无标题锚点）
  仍退化到「所在位置之前最近的标题」，与 ADR 0049 D9 原口径一致——退化是兜底，不是主路径。
- **D4 Office 标题识别只做白名单，不做启发式**：只认 `MsoHeading1..9` 与
  `role=heading`+`aria-level`，不按字号 / 加粗猜标题（误判会把正文段落变成标题，破坏大纲与
  导出编号）。`MsoToc*` 显式排除是硬要求：目录行本身带 `MsoToc1` 类名，若被当标题会自指。
- **D5 预览链接改写复用同一判定函数**：`build_preview_html` 与转换链路共用「是否指向自身」
  的判定（抽成 `html.py` 内一个纯函数供两处调用），避免两套口径漂移（ADR 0049 已知坑 ③ 的教训）。
- **D6 P2 可选项不做**：预览注入页内目录（C1 原 P2）与正文注入「## 目录」均会改动用户可见
  内容，收益不确定，留待需求方另行提出。

## 分期

| 期 | 内容 | 预估 |
|---|---|---|
| P0 | C1 + C2 + C3 + C4 + C5（转换链路：自身链接判定、命名锚点、Office 标题、死链告警） | 约 0.5 天 |
| P1 | C6 + C7（归档预览链接改写与跳转反馈） | 约 0.5 天 |

## 现状影响面（已核实）

| # | 受影响能力 | 位置 | 备注 |
|---|---|---|---|
| 1 | MHTML 解析与 base_url | `importers/mhtml.py:159-188` | C1 |
| 2 | 自身链接判定 | `importers/html.py:481-511` | C2 / C6 |
| 3 | 锚点索引 | `importers/html.py:273-300` | C3 / C4 |
| 4 | 块级渲染与标题集合 | `importers/html.py:646-720` | C4 |
| 5 | 转换入口与告警汇总 | `importers/html.py:760-790`（`convert_html`） | C5 |
| 6 | 预览 HTML 生成 | `importers/mhtml.py:315-395` | C6 / C7 |
| 7 | 前端锚点解析（不改） | `frontend/src/components/Document/docAnchor.ts`、`outline.ts` | 单一算法不动，仅消费后端产物 |
| 8 | 预览端点与安全头（不改） | `routers/documents.py`（`/{doc_id}/asset/preview`） | C8 回归 |

## 未决问题

- [x] ① **范围**：P0 + P1 全量实施，P2 可选项（注入页内目录）不做。
- [x] ② **是否改前端锚点算法**：不改（D1）。
- [x] ③ **是否放开预览沙箱**：不放开（C8）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认后进入实现（S1 人工卡点，H5；2026-12-01 确认）

## 落地结果（2026-12-01）

| 约束 | 落点 | 验证 |
|---|---|---|
| C1 base_url 兜底 | `importers/mhtml.py`：`_snapshot_location()` 读顶层 `Snapshot-Content-Location`；`parse_mhtml_full` 按「根 part → 快照头 → 首个非空 part 级」取 `html_location` | 单测 3 例（只有快照头 / 三处皆空 / 快照头优先于 part 级） |
| C2 相对自身链接 | `importers/html.py`：`_self_basename(ctx)`（base_url 的 basename，回退 `ctx.path`）；`_same_document_fragment` 无 scheme 分支改比该 basename | 单测 3 例（`page.html#x` / `./page.html#x` / `/doc/page.html#x` 均改写，`other.html#x` 保留） |
| C3 命名锚点 | `importers/html.py`：`_anchor_index` 读 `id` 与 `<a name>`，`id` 优先 | 单测 2 例（`<a name>` 精确映射 / `id` 与 `name` 同名取 `id`） |
| C4 Office 标题 | `importers/html.py`：`_office_heading_level(node)` 白名单 `MsoHeading1..9` 与 `role=heading`+`aria-level`，`MsoToc*` 排除；`_blocks` 与 `_anchor_index` 共用 | 单测 4 例（`MsoHeading2` → `##` / `MsoToc1` 不产生标题 / `aria-level=3` → `###` / 标题参与锚点索引） |
| C5 死链告警 | `importers/html.py`：`convert_html` 末尾 `_dead_anchor_warnings(ctx)` 统计裸 fragment 未命中数，追加一条汇总 warning | 单测 2 例（未命中产生 1 条且正文不变 / 全命中无告警） |
| C6 预览链接改写 | `importers/mhtml.py`：`build_preview_html` 复用 `html._same_document_fragment`（新增 `html.location_self_fragment()` 公共入口），把自身链接改写为 `#fragment` | 单测 3 例（绝对 / 相对改写，跨文档保留） |
| C7 跳转反馈 | `importers/mhtml.py`：预览产物注入 `:target` 样式（`--cn-brand-color` 兜底） | 单测 1 例（产物含 `:target`）；路由响应头回归 |
| C8 安全口径 | 未改 `sandbox=""`、`CSP: sandbox`、未引入 raw HTML 直通 | 既有预览 / 安全单测回归 |
| C9 回归 | convert 既有产物零变化（C1–C5 只对「命中的链接 / 标题」生效） | `test_documents_file_import_convert.py` 143 → 151 例全绿 |
| C10 文档 | 本卡、`CHANGELOG.md`、ADR 0049 交接、`CONTEXT.md` 术语 | `make check-docs` |

### 已知项

1. **C4 只认白名单**：非 Office 的「伪标题」（`<div class="title">`、纯加粗段落）仍不会成为标题，
   大纲缺失属预期，不做启发式猜测（D4）。
2. **C5 告警是汇总口径**：只报数量与首个示例，不逐条列出，避免长文档刷屏；需要逐条定位时按
   `#fragment` 在正文搜索即可。
3. **C6 只改「指向自身」的链接**：预览 HTML 仍是原快照，跨文档链接在沙箱内仍不可用（属快照
   语义限制，不伪造内容）。

## 不做

- 前端引入 `rehype-raw` / 自定义锚点插件保留原始元素 id（破坏 `outline.headingAnchor` 单一算法，D1）。
- 预览 HTML 注入页内目录 / 正文注入「## 目录」（会改动用户可见内容，D6）。
- 抓取 MHTML 未打包的外链目录页（越权 + 与「快照只读」口径冲突）。
