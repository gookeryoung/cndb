# ADR 0212: 正式流程图 / 泳道图（BPMN 2.0）与文档轻量图（Mermaid）

Status: Implemented（2026-12-03 立项并评审通过，P0–P3 全部落地，按 README 口径回填）
Date: 2026-12-12
Related: `src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/models.py`、`src/cndb/plugins/documents/services/scene/`、`src/cndb/plugins/documents/routers/documents.py`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/components/Document/docFormat.ts`、`frontend/package.json`、`frontend/scripts/bundle-budget.mjs`、`frontend/scripts/check-browser-compat.mjs`、`THIRD_PARTY_NOTICES.md`、`docs/BUNDLE_BUDGET.md`、`docs/adr/0203-excalidraw-whiteboard.md`
需求卡片: `docs/requirements/0212-formal-diagrams.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C7。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「更正式」 | 新增正式图体裁 **BPMN 2.0 XML**，池 / 泳道 / 事件 / 网关 / 连线为模型对象；XML 可被 bpmn.io / Camunda 等外部工具打开（D1 / D2） |
| C2 | 「离线可部署」 | bpmn-js、Mermaid 均为 npm 依赖并随构建产物落盘；无 CDN / SaaS / Java 服务；Windows 离线包与容器同链路（D2 / D9） |
| C3 | 「流程图、泳道图等」 | 正式流程 / 审批 / 泳道用 BPMN 编辑器；文档内轻量流程图 / 时序图 / ER 用 Mermaid 代码块（D3） |
| C4 | 「用 Excalidraw 不正式」 | 不替换 Excalidraw；正式图作为**新 `kind`** 与 `scene` 并列，权限 / 版本 / 草稿 / 回收站 / 备份沿用文档模型；文本管线显式排除（D4） |
| C5 | Chrome 81 与体积预算 | 编辑器 / 只读查看器 / Mermaid 渲染器各自动态 import 为独立 chunk；`check-browser-compat --strict` 与 `bundle:budget` 纳入 P0 spike 验收（D8） |
| C6 | 存储与安全 | 正文按文本 XML 存 `document_versions.content`；服务端校验 XML / 体积 / 禁 DOCTYPE 与外部实体；导出 SVG 走白名单消毒（D5 / D6） |
| C7 | 选型可落地 | 主方案 bpmn-js（MIT）+ Mermaid（MIT）；GoJS / JointJS+ / PlantUML / draw.io 不选（D1 矩阵与理由） |

## Context

现状逐条核对（以代码为准）。沿用卡片「现状影响面」编号。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 体裁常量与唯一判定入口：`KIND_TEXT/SCENE/ASSET/FOLDER`，白名单 `WRITABLE_CONTENT_TYPES = (markdown, scene)` | `src/cndb/plugins/documents/kinds.py:35-63`、`:41` | 新增正式图必须扩展 `kind_of()` 与白名单，否则会落到文本管线 | 确认 C1 / C4 |
| 2 | 白板 `scene` 已有「文本正文 + 服务端校验 + 多态导出 + 只读渲染」范式 | `src/cndb/plugins/documents/services/scene/`、`documents/routers/documents.py` | 正式图可复用同一骨架，减少新写路径 | 确认 C1 / C6 |
| 3 | 编辑器按体裁分派，未知体裁 fail-safe 只读 | `frontend/src/components/Document/docFormat.ts:47`、`frontend/src/pages/documents/DocumentEditorPage.tsx` | 必须「后端先、前端后」发布，避免正式图被文本编辑器写坏 | 确认 C4 |
| 4 | 体积 / 浏览器兼容 / 离线包是硬门禁 | `frontend/scripts/bundle-budget.mjs`、`frontend/scripts/check-browser-compat.mjs`、`docs/BUNDLE_BUDGET.md`、`deploy/` | 中大型图编辑器必须 lazy，且要验证 Chrome 81 | 确认 C2 / C5 |
| 5 | 第三方许可需要登记 | `THIRD_PARTY_NOTICES.md` | 新增 MIT 依赖需补条目 | 确认 C7 |
| 6 | 自由白板已承载「草图 + 只读分享 + 图片」 | ADR 0203、`frontend/scene-app/` | 不做替换，只新增体裁；两套编辑器并存 | 确认 C4 |

**核心缺陷（需求要补的）**：当前只有「自由画布」没有「有语义、可互操作、可被外部工具打开的正式图」；流程 / 泳道用图形拼出来，无法校验、无法被 BPM 工具消费，也无法与审批 / 质量流程形成可交换的契约。

设计目标（不变量）：

- **I1 文档模型零分叉**：正式图是文档的又一种 `kind`，沿用版本链、草稿、修改申请、回收站、跨区移动、备份与权限（白板 I3 的同款口径）；不新增权限位、不新增旁路。
- **I2 格式即契约**：存储的是标准 BPMN 2.0 XML；渲染器 / 编辑器可替换，数据不绑前端库。
- **I3 文本管线显式排除**：FTS / 双链 / 知识图谱 / md·docx·pdf 导出对正式图显式拒绝或降级，不靠「恰好没命中」。
- **I4 离线与门禁不破**：无 CDN、无外部服务；所有资源随构建产物发布；新依赖通过 Chrome 81 与体积预算。
- **I5 安全默认**：用户可控 XML / SVG 只读渲染；服务端拒绝 DOCTYPE / 外部实体；导出 SVG 只走白名单标签与属性。

## Decision

### 1. 选型矩阵（D1）

| 方案 | 正式性 | 离线 | 许可 | 交互编辑 | 体积 / 首屏 | Chrome 81 | 结论 |
|---|---|---|---|---|---|---|---|
| **bpmn-js（bpmn.io）** | ★★★★★ BPMN 2.0 | ✅ npm | MIT | ✅ | 中，需 lazy chunk | 待 spike | **主方案** |
| **Mermaid** | ★★★☆ 文本 DSL | ✅ npm | MIT | ❌（文本 + 预览） | 小–中，按图懒加载 | 待 spike | **补充方案** |
| draw.io | ★★★★ | ✅ 自托管 | Apache-2.0 | ✅ | 10 MB+ / iframe | 一般 | 不选（与 H31/首屏冲突） |
| PlantUML | ★★★★ UML | ✅ 需 JRE sidecar | GPL | ❌ | 服务端重 | 无关 | 不选（JRE / 运维 / 许可） |
| GoJS | ★★★★ | ✅ | 商业 | ✅ | 大 | 待验证 | 不选（采购与分发） |
| JointJS | ★★★☆ | ✅ | MPL-2.0（+商业） | ✅ | 中 | 待验证 | 不选（BPMN 语义仍需自建） |
| Excalidraw（现状） | ★☆ | ✅ | MIT | ✅ | 小 | ✅ | 保留为自由白板，不承载正式图 |

### 2. 体裁与数据模型（D2 / D4）

- 新增 `CONTENT_TYPE_BPMN = "bpmn"`，`KIND_BPMN = "bpmn"`；`WRITABLE_CONTENT_TYPES` 加 `bpmn`。
- 正文 = BPMN 2.0 XML 文本，存 `document_versions.content`；不新增表 / 列 / 迁移。
- 标题、权限、草稿、修改申请、回收站、备份与 Markdown / scene 完全同权。
- `docFormat.ts` 增加 `bpmn` 分支：编辑走 BPMN 编辑器，未知体裁继续 fail-safe 只读。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `POST /{wid}/documents` | `content_type` 白名单增加 `bpmn`；`bpmn` 时正文必须通过 BPMN 校验 |
| `PUT /{wid}/documents/{id}/content` | `bpmn` 走同一校验；未变化仍 409；viewer 仍 202 转修改申请 |
| `GET /{wid}/documents/{id}/export?format=…` | `bpmn`：新增 `xml` / `svg` / `png`；`md` / `docx` / `pdf` 返回 400 `diagram_not_exportable` |
| `GET /{wid}/documents/{id}/content` | 响应 `kind` 增加 `bpmn` |

### 4. 服务端校验与安全（D5 / D6）

- 体积上限与白板同口径 2 MiB（常量集中在 `services/bpmn/limits.py`）。
- XML 校验：必须可解析、根为 `bpmn:definitions`、含至少一个 `bpmn:process` / `bpmn:collaboration`；**拒绝** `<!DOCTYPE` / `<!ENTITY`（防 XXE / 实体膨胀）。
- 导出 SVG：复用既有 SVG 白名单消毒（禁 `script` / `foreignObject` / `on*` / 外链），只允许内联样式与形状标签。
- 错误码沿用 `diagram_*`（`diagram_invalid` / `diagram_too_large` / `diagram_not_exportable`）。

### 5. 前端（D3 / D8）

| 层 | 文件 | 改动 |
|---|---|---|
| 编辑 | 计划 `frontend/src/pages/documents/bpmn/BpmnEditor.tsx` | 动态 import `bpmn-js/lib/Modeler`，保存回 XML；独立 chunk |
| 查看 | 计划 `frontend/src/pages/documents/bpmn/BpmnViewer.tsx` | `NavigatedViewer` 只读；失败降级为纯文本 / 下载 XML |
| 文档内轻量图 | 计划 `frontend/src/components/Document/MermaidBlock.tsx` | Markdown 代码块 ` ```mermaid ` 懒渲染 SVG；`securityLevel: 'strict'` |
| 体裁分派 | `frontend/src/components/Document/docFormat.ts`、`DocumentEditorPage.tsx` | 增加 `bpmn`；未知体裁保持只读兜底 |
| 新建入口 | `frontend/src/pages/documents/DocumentsPage.tsx` | 「新建」下拉增加「新建流程图（BPMN）」 |
| 许可 | `THIRD_PARTY_NOTICES.md` | 登记 bpmn-js / diagram-js / Mermaid（MIT） |

### 6. 边界与例外

1. 不做 BPMN 执行引擎（Camunda 等）；只做建模、存储、查看、导出。
2. 不做服务端渲染服务；SVG 导出在浏览器侧生成，服务端仅做白名单消毒与返回。
3. 不替换 Excalidraw；两者在「新建」入口并列，用户按场景选。
4. Mermaid 只支持白名单图类型（flowchart / sequence / class / state / er / gantt / journey）；其余类型给可读占位，不动态执行任意 JS。
5. 正式图不进入 FTS / 双链 / 图谱；搜索只按标题。

### 7. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 技术 spike：bpmn-js / Mermaid 的 Chrome 81、gzip 体积、离线资源（图标 / 字体）、Vite 构建 | 中；不通过则降版本或推迟编辑器 |
| **P1** | `bpmn` 体裁 + 服务端校验 + 只读查看 + XML/SVG/PNG 导出 + 新建入口 | 中 |
| **P2** | BPMN 编辑模式（Modeler、保存草稿 / 提交、修改申请摘要） | 中高（编辑器状态机） |
| **P3** | Mermaid 代码块（文档内轻量图） | 低 |

> P0 不通过时的回退：保留 P1 的只读 + 外部工具编辑（下载 XML → 本地上传），不阻塞业务。

### 8. 测试清单

**判定层**：`kind_of('bpmn')`、白名单、文本管线排除；XML 校验（合法 / 非法 / DOCTYPE / 超限）；导出格式矩阵。
**接口层**：创建 / 更新 / 草稿 / 提交 / 分享 / 回收站 / 备份往返；`md` 导出 400。
**前端**：体裁分派、只读渲染、编辑保存、Mermaid 渲染、失败降级。
**门禁**：`make check-build`（Chrome 81 + bundle budget）、`make test`、相关 e2e。

## 9. P0 技术 spike 结论（2026-12-03 实测）

环境：node v25.2.1 / pnpm 12.18.0 / vite 7 / bpmn-js 18.33.1 / mermaid 11.17.2；构建参数 `target: 'chrome81'`、`cssTarget: 'chrome81'`。

**体积**（app 模式，含 CSS 与字体资源）：

| 产物 | raw | gzip -9 |
|---|---|---|
| bpmn NavigatedViewer（只读查看器） | 199.70 KB | 58.16 KB |
| bpmn Modeler（编辑器） | 582.72 KB | 169.94 KB |
| bpmn CSS（diagram-js + bpmn-js + bpmn.css） | 32.85 KB | 6.33 KB |
| bpmn-font woff2 | 13.20 KB | — |
| mermaid 全部 chunk（57 个） | 3365 KB | 953 KB |

查看器 58 KB gzip、编辑器 170 KB gzip，与现有 DocumentEditorPage（预算 150 KB）/ CodeMirror（预算 132 KB）同量级，作为独立 lazy chunk 可接受。**Mermaid 不能按「按图类型懒加载」估算**：`mermaid.core` / `flowDiagram` / `sequenceDiagram` 任一入口的静态闭包都是全部 57 个 chunk / 952.5 KB gzip，必须按 953 KB 单列预算。

**Chrome 81**：

- JS 语法：esbuild `--target=chrome81` 对三个产物全部通过；无 `??=` / `||=` / `&&=` / `.at(`。
- JS API 需补 3 个 polyfill：`structuredClone`（`diagram-js/lib/core/Canvas.js:1284` 的 `Canvas.prototype.viewbox()` 无 typeof 守卫直接调用，查看器一加载即触发）、`Object.hasOwn`（`domify@3.0.0/index.js:61`）、`replaceAll`（仅 mermaid）。core-js 3.51.0 实测 gzip：structuredClone 19.9 KB + hasOwn 6.5 KB + replaceAll 11.1 KB ≈ 38 KB，须与 bpmn / mermaid chunk 同批懒加载。
- CSS：按 `frontend/scripts/browser-compat-rules.mjs` 的 5 条规则逐条实测 bpmn 产物 CSS —— 只命中 `:focus-visible` **4 处**（源 CSS 2 处，`.djs-popup-tab` / `.djs-popup-breadcrumbs-item`，构建后因规则复制变 4 处），`:where()` / 逻辑属性 / 逻辑尺寸 / `inset` 均 0 处。
- 另有 3 处 `color-mix(in srgb, …)`（`--lasso-fill-color` / `--search-preselected-background-color` / `--snap-line-stroke-color`，均不在 `@supports` 内），但 **color-mix 不在 `FORBIDDEN_IN_CSS` 里**，主站门禁只把它算作「源码 color-mix 需 `--cn-mix-*` 兜底」的 warn（`--strict` 时升级），扫的是 `src/**` 而非 `node_modules` 里的第三方 CSS；Chrome 81 上这三条声明被丢弃，只是选中框/预选底色/吸附线少一层淡色，不影响可用性。因此**不需要为 bpmn 扩 color-mix 降级**（原判断过重，已按实测更正）。
- 关键结论：现有 `frontend/scene-app/postcss.chrome81.mjs` **无需修改即可让 bpmn 官方 CSS 通过门禁** —— 实测把该插件套到 bpmn 产物 CSS 上，5 条规则全部 0 命中（`:focus-visible` 4 → 0）。P1 只需把它接进主站 postcss 链（或对 bpmn 的 CSS 单独过一遍），不必新增降级规则。
- 离线：bpmn-font 随构建落盘（选 `bpmn.css` 外链字体时只有 woff2 实际生效；`bpmn-embedded.css` 会把 CSS 撑到 136 KB gzip，不采用），bpmn-js / mermaid 无运行时外部请求 → I4 成立。

**判定：有条件通过。** P1 开工前须先补齐三项前置：① 把 `frontend/scene-app/postcss.chrome81.mjs` 接进主站 postcss 链（插件本身无需改动，实测已能让 bpmn CSS 0 命中）；② 三个 polyfill（`structuredClone` / `Object.hasOwn` / `replaceAll`，合计 ≈38 KB gzip）进入 bpmn / mermaid 懒加载 chunk；③ mermaid 按 953 KB 单列 bundle 预算。

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `docs/adr/0212-formal-diagrams.md`（第 9 节 spike 实测结论） | `docs/adr/0212-formal-diagrams.md`（同节记录的体积 / 兼容 / 离线数据） | 00978f97 |
| P1 | 已落地 | `src/cndb/plugins/documents/services/bpmn/`、`src/cndb/plugins/documents/kinds.py`、`src/cndb/plugins/documents/routers/documents.py`、`frontend/src/pages/documents/bpmn/`、`frontend/scripts/postcss-chrome81.mjs` | `tests/test_documents_bpmn.py`、`tests/test_documents_bpmn_api.py`、`frontend/src/pages/documents/bpmn/BpmnViewer.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.bpmnView.test.tsx` | 0f6805e3 |
| P2 | 已落地 | `src/cndb/plugins/documents/services/bpmn/diff.py`、`src/cndb/plugins/documents/services/change_requests.py`、`frontend/src/pages/documents/bpmn/BpmnEditor.tsx`、`frontend/src/pages/documents/DocumentEditorPage.tsx` | `tests/test_documents_bpmn.py`、`tests/test_documents_bpmn_api.py`、`frontend/src/pages/documents/bpmn/BpmnEditor.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.bpmnView.test.tsx`、`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts` | a1119e16 |
| P3 | 已落地 | `frontend/src/components/Document/MermaidBlock.tsx`、`frontend/src/components/Document/mermaidFence.ts`、`frontend/src/components/Document/MarkdownPreview.tsx`、`frontend/src/components/Document/svgSanitize.ts` | `frontend/src/components/Document/MermaidBlock.test.tsx`、`frontend/src/components/Document/mermaidFence.test.ts`、`frontend/src/components/Document/MarkdownPreview.mermaid.test.tsx`、`frontend/tests/e2e/critical/document-mermaid-diagram.spec.ts` | a05dbe00 |

## 交接（会话结束更新）

- 当前阶段：Implemented（2026-12-03 人工评审通过并分四期落地；P0 / P1 / P2 / P3 全部完成，按 README 口径「全期落地即 Implemented」回填）
- 下一步：无（四期全部落地）。可选打磨：Mermaid 导出 SVG / PNG、流程图模板库、`document-bpmn-diagram.spec.ts` 补泳道用例
- P1 收口记录（后端 0f6805e3 + 前端 ed02612e）：第 9 节列出的三项前置已全部兑现 —— ① 降级插件提到 `frontend/scripts/postcss-chrome81.mjs` 并由主站 `frontend/vite.config.ts` 与 scene-app 共用，`make check-build` 的 `[compat] Chromium 81 静态兼容检查通过（0 warning）` 实测确认 bpmn 官方 CSS 的 4 处 `:focus-visible` 已被降级；② `frontend/src/pages/documents/bpmn/bpmnPolyfills.ts` 在 effect 里先于引擎加载，垫片 chunk 实测 8.19 KiB gzip；③ 查看器 56.42 KiB + 样式 6.33 KiB 已按两个 bundle-budget 条目单列（Mermaid 预算随 P3 追加）
- P2 收口记录（a1119e16）：编辑模式按白板同构落地 —— `BpmnEditor` 暴露 `getDiagram` / `markSynced` 两个宿主契约方法，引擎与垫片仍在 effect 里懒加载；修改申请走 D10 的元素级摘要，`diff_payload` 的 bpmn 分支与 scene 分支并列。三处实测修正：① 「查看 / 编辑」切换对 bpmn 仍是只读（P1 遗留守卫），已放开；② `BpmnEditor` 的 `mount` 曾把宿主回调放进依赖，父组件每次重渲染就重建引擎、抹掉刚拖出的图形与脏标记，改用 ref 中转后依赖降为 `[content, reportDirty]`；③ bundle-budget 的样式条目原指 `BpmnViewer-*\.css`（宿主自己的 0.3 KiB），改指 vendored 的 `bpmn-*.css`（6.3 KiB）才量到真对象
- P3 收口记录（12c2dd25）：Mermaid 走「白名单 + 懒加载 + 单块降级」三条硬边界 —— ① 白名单只有显式列出的七类图，白名单外**不加载引擎**（省下 145 KiB gzip），只给可读占位；② 引擎在 effect 里 `await import('mermaid')`，首屏零增量，`securityLevel: 'strict'` 固定不可配；③ 渲染失败只降级当前块（给原因 + 源码），同篇其余正文不受影响。两处实测修正：`svgSanitize` 从 `ChartEmbed` 抽出共用实现（`ChartEmbed` 保留再导出），否则图表块与图块两套清洗逻辑迟早分叉；纯逻辑模块必须叫 `mermaidFence.ts` —— Windows 文件名大小写不敏感，`mermaidBlock.ts` 会被解析成组件 `MermaidBlock.tsx` 自身，表现是「Element type is invalid」。
- 已知坑：⑥ 查看器被 Vite 单独分块成 `NavigatedViewer-*.js`，而宿主编排 `BpmnViewer-*.js` 只有约 2 KiB —— bundle-budget 必须按 `assetPattern: NavigatedViewer-.*\.js` 计量，指到 `BpmnViewer.tsx` 会量错对象；① bpmn-js / Mermaid 的浏览器兼容与体积必须先量，不能用「本地能跑」代替 `check-browser-compat` / `bundle:budget`；② 发布顺序必须后端先、前端后，否则旧前端会把 `bpmn` 当未知体裁只读（这是 fail-safe，不是 bug）；③ BPMN XML 绝不能解析外部实体；④ 导出 SVG 必须是白名单消毒后的产物；⑤ Mermaid 禁止 `securityLevel: 'loose'`。

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 正式图主方案 | bpmn-js（BPMN 2.0） | 标准语义、池 / 泳道原生、MIT、可离线、XML 可互操作 | draw.io：10 MB+ / iframe；PlantUML：JRE；GoJS：商业；JointJS：语义自建 | `frontend/src/pages/documents/bpmn/BpmnViewer.tsx` |
| D2 | 存储格式 | BPMN 2.0 XML 文本，存版本正文 | 可 diff、可导出、可被外部工具打开；复用文档模型零迁移 | 自定义 JSON：锁死前端库；数据库图模型：迁移与备份成本高 | `src/cndb/plugins/documents/services/bpmn/` |
| D3 | 文档内轻量图 | Mermaid 代码块（白名单图类型） | 文本可评审、体积小、与 Markdown 天然融合 | 再嵌一个画布编辑器：成本高、与 BPMN 重叠 | `frontend/src/components/Document/MermaidBlock.tsx` |
| D4 | 是否替换 Excalidraw | 不替换，新增 `kind` 并列 | 自由白板与正式图受众不同；替换会破坏存量 scene 数据 | 把 Excalidraw 改造为 BPMN：无标准语义、改造成本不可控 | `src/cndb/plugins/documents/kinds.py` |
| D5 | 校验位置 | 服务端权威 + 前端即时提示 | 与 scene D4 同口径；坏数据不进版本链 | 只做前端校验：可绕过 | `src/cndb/plugins/documents/services/bpmn/validate.py` |
| D6 | XML 安全 | 禁 DOCTYPE / ENTITY，限 2 MiB | 防 XXE / 实体膨胀 | 允许 DTD：无业务必要、风险高 | `src/cndb/plugins/documents/services/bpmn/limits.py` |
| D7 | 导出格式 | xml / svg / png；md / docx / pdf 400 | 正式图不是线性文本；SVG 白名单消毒后返回 | 转 PNG 再嵌 Word：丢失语义且实现重 | `src/cndb/plugins/documents/routers/documents.py` |
| D8 | 体积与兼容 | 编辑器 / 查看器 / Mermaid 各自 lazy chunk；P0 实测：查看器 58 KB gzip、编辑器 170 KB gzip、Mermaid 953 KB gzip（单图类型不降体积，须单列预算） | H31 首屏体积 + Chrome 81 基线；数据见第 9 节 | 静态引入：首屏回退，CI 必红；按图类型懒加载估算 Mermaid：实测静态闭包即全量 952.5 KB | `frontend/src/pages/documents/bpmn/` |
| D9 | 部署形态 | 纯前端依赖，无新服务 | 离线包 / 容器 / Windows 一致；不引 JRE / 外部渲染 | Sidecar 渲染服务：运维与安全面变大 | `frontend/package.json` |
| D10 | 修改申请的差异展示 | 按 BPMN 元素 id 做元素级摘要（新增 / 删除 / 重命名 / 移动） | bpmn-js 保存会重排元素顺序并重写 XML 缩进，unified diff 全是噪声、无法评审；与白板 D10 同口径 | 直接给 XML unified diff：可读性为零，评审无从下手 | `src/cndb/plugins/documents/services/bpmn/diff.py` |
