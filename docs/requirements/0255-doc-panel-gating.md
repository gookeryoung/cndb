# 需求卡片：文档面板门控收敛（大纲按体裁隐藏 + 面板可用性单一入口）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0255（**S1**：新增一个前端纯函数门控模块 + 三处入口改判 + 测试矩阵；无数据 / 接口 / 权限 / 迁移变化，无架构分叉 → 方案并入本卡片，**不新建 ADR**）
- 来源 / 提出人：用户（会话 2026-12-09）
- 日期：2026-12-09
- 关联 ADR：无（S1；判定口径沿用 ADR 0203 I1「体裁单一入口」与需求 0243 C8「面板只在该体裁 / 该内容可解析时出现」的既有范式）
- 上游：需求 0243 / ADR 0203（`kind_of` 单一入口）、`components/Document/docFormat.ts::docKindOf`（前端镜像）
- 状态：**已落地（2026-12-11）**（`docPanels.ts` 单一入口 + 页面三处入口与两处面板改判 + 矩阵测试）

## 需求原句（逐字）

> 文档，侧边栏大纲，在很多文档场景下不应显示，如BPMN流程，白板，思维导图等，请给出建议，是隐藏还是整合。

需求方对建议的处置（逐字）：

> 按建议

需求方对卡片的确认（逐字）：

> 确认，先不实施。

即：**C1..C7 口径照准，本期只停在卡片**，不进入实现；交 implementer 的时机另行指令。

## 归因结论（作为约束的事实前提）

### A. 大纲入口的现状门控只有「非原件族」

`DocumentEditorPage.tsx` 三处入口（桌面工具栏 `:2176`、移动端按钮 `:1888`、右侧常驻面板 `:2447`）的判定都是 `!isAssetDoc`，
**体裁信息只被用来排除 PDF / 图片 / Excel / PPT / Word / Visio**。于是白板（`content_type=scene`）、流程图（`bpmn`）、
未知体裁（前端 `kind=unknown` 的只读兜底）都会渲染一个没有数据源的大纲入口。

### B. 大纲的数据源是 Markdown ATX 标题，对非文本正文是非语义输入

`components/Document/outline.ts::parseOutline` 逐行匹配 `#` 起首行（跳过代码围栏）。喂给它场景 JSON 或 BPMN XML 时只有两种结果：

| 结果 | 举例 |
|---|---|
| 恒空 → 「暂无标题（用 # 起首行添加）」 | 任何 BPMN / 场景文档：UI 在教用户给 XML 写 Markdown 标题 |
| 假标题 | `<bpmn:documentation>` 文本、场景 JSON 里的换行字符串中出现 `# 起首行` 时被当成文档标题，点击定位到不存在的锚点 |

`parseOutline` 挂在 `content` 的 `useMemo` 上（`:1410`），**无体裁门控** —— 每次编辑都把整份 XML / JSON 切行扫一遍。

### C. 大纲偏好是全局单键，空面板会跨体裁串扰

`outlinePrefs.ts:11` 的 `cndb_doc_outline` 是全局单键（`open` + `width`），不分体裁、不分文档。用户在白板上看到空大纲顺手关掉 → 之后打开
Markdown 文档，大纲默认也是收起的。**隐藏**（而非空态常驻）在这里不是审美选择，是避免把无效状态写进共享偏好。

### D. 同页面其它面板已按 kind 门控，只有大纲漏了

| 面板 | 现有门控 | 位置 |
|---|---|---|
| 并排查看 `split` | `!isAssetDoc && !isSceneDoc && !isBpmnDoc` | `:1500` |
| 思维导图 `mindmap` | `!isAssetDoc && mindmapEditable`（能解析围栏才出） | `:2190` |
| 大纲 `outline` | **仅 `!isAssetDoc`** | `:1888` / `:2176` / `:2447` |

三处各写一套 JSX 条件，是「新增体裁漏改一处」的温床（与 H76 同型缺陷：同一判定散落多处）。

### E. 思维导图不是独立体裁

思维导图 = Markdown + `mindmap` 围栏（ADR 0243 C6 / 需求 0241），`kind` 仍是 `text`。所以它**继续吃大纲**：一篇带「背景 / 方案 / 风险」
标题的思维导图文档，大纲是有效导航。只有「整篇仅一个围栏、无任何标题」时落入内容门控（空态），而那种文档已有「思维导图」面板可用 —— 不冲突。
**不得**为思维导图单加体裁判定，否则把 Markdown 体裁劈成两半。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「如BPMN流程，白板 … 不应显示」 | **体裁门控（硬）**：仅当 `docKindOf(content_type) === 'text'` 时提供大纲入口与面板；`scene` / `bpmn` / `asset` / `unknown` 一律不渲染按钮、不渲染右侧 `OutlinePanel`、不渲染移动端抽屉入口。判定只经 `docFormat.ts::docKindOf`，**禁止**在页面里新增 `content_type === "…"` 比较（ADR 0203 I1 前端镜像口径） | `frontend/src/pages/documents/DocumentEditorPage.tsx` | 页面测试：scene / bpmn 文档无 `doc-outline-toggle`、无 `OutlinePanel`；markdown 用例零回归 |
| C2 | 「思维导图」 | **不新增体裁判定**：思维导图（`kind=text`）继续使用大纲；仅当 `outline.length === 0` 时走内容门控（C3）。断言 `docKindOf('markdown') === 'text'` 不变 | `docFormat.ts`（不改） | 测试：含 mindmap 围栏 + 有标题的正文仍出大纲；纯围栏正文出空态 |
| C3 | （内容门控·软） | text 体裁但 `outline.length === 0` → **入口保留**，面板走既有空态文案（`OutlineList.tsx:95`），不得隐藏入口、不得自动收起面板：用户在敲第一个 `#` 之前按钮就闪出比空态更打扰 | `OutlineList.tsx` / `OutlinePanel.tsx`（均不改） | 测试：空正文 markdown 仍有 `doc-outline-toggle`，点击后出现空态文案 |
| C4 | （偏好口径） | 体裁不支持时不**读**也不**写** `cndb_doc_outline` 偏好（不是把 `open=false` 落进去）；偏好仍是全局单键，不引入 per-kind / per-doc 记忆（多键让「关一次大纲」变成关不掉的碎片状态） | `outlinePrefs.ts`（不改） | 测试：在 scene 文档上不存在写偏好路径；切换回 markdown 后沿用原有偏好 |
| C5 | （工程口径·单一入口） | 新增纯函数模块 `frontend/src/pages/documents/docPanels.ts`：`availableDocPanels(kind, content, { isDesktop }) → { outline, mindmap, split }`，零 React 依赖、零 IO；页面 JSX 里**不再出现**散写的 `!isAssetDoc && !isSceneDoc && !isBpmnDoc` 之类条件（三处入口 + 两处面板统一读该结果）。`parseOutline` 的 `useMemo` 也用它门控（非 text 体裁不算大纲） | 新增 `docPanels.ts`；`DocumentEditorPage.tsx:1410`、`:1500`、`:1513`、`:1888`、`:2176`、`:2447`、`:2190` | 纯函数矩阵测试；`rg "!isAssetDoc && !isSceneDoc"` 在页面内零命中 |
| C6 | （明确不做·本期） | 不做：右栏「导航栏」泛化（BPMN 节点列表 / 白板图层 / 页缩略图）——另立卡，等 Slides（需求 0254）落地时与新体裁一起设计；不改 `OutlinePanel` / `OutlineList` / `OutlineDrawer` 样式与交互；不改后端 `kinds.py` 与任何接口；不加 per-kind 偏好键；不动反链 / 思维导图 / 并排三个面板的行为（仅改由同一门控函数表达） | — | `git diff` 只含前端 2 文件 + 测试；`make go` |
| C7 | （通用判据·作为后续依据） | 记录原则：**只有当某体裁有稳定、可列举、可跳转的结构时才给导航入口**；自由画布（白板）不提供导航，原件族不提供，BPMN 的节点导航属「整合」路线（C6） | 本卡片 | 需求方确认（见「未决问题」） |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待实施核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 桌面工具栏大纲开关 | `frontend/src/pages/documents/DocumentEditorPage.tsx:2176` | 门控 `!isAssetDoc` → `panels.outline` |
| 2 | 移动端大纲按钮 | 同上 `:1888` | 同一判定 |
| 3 | 右侧常驻大纲面板 | 同上 `:2447` | 同一判定 |
| 4 | 大纲解析计算 | 同上 `:1410` | `useMemo` 内加 `panels.outline` 门控，省掉对 XML / JSON 的无效扫行 |
| 5 | 并排查看 / 思维导图门控 | 同上 `:1500`、`:1513`、`:2190` | 改为读同一纯函数结果，行为不变（回归保护） |
| 6 | 体裁判定 | `frontend/src/components/Document/docFormat.ts:56`（`docKindOf`）、`:109-124`（`isAssetContentType` 等） | 不改，作为 C5 的唯一输入 |
| 7 | 大纲空态文案 | `frontend/src/pages/documents/OutlineList.tsx:95` | 不改，C3 依赖它 |
| 8 | 大纲偏好 | `frontend/src/pages/documents/outlinePrefs.ts:11` | 不改，C4 依赖其全局单键语义 |
| 9 | 移动端抽屉 | `frontend/src/pages/documents/OutlineDrawer.tsx` | 不改；入口由 C1 门控 |
| 10 | 既有大纲测试 | `DocumentEditorPage.tablesOutline.test.tsx`、`OutlineList.test.tsx`、`toolbarTools.test.tsx` | 预期零回归；新增门控矩阵与体裁断言 |

## 测试清单（C1–C5 的落地形态）

1. `docPanels.test.ts`（纯函数矩阵）：`kind ∈ {text, scene, bpmn, asset, unknown}` × `content ∈ {空, 有标题, mindmap 围栏, 场景 JSON, BPMN XML}` × `isDesktop ∈ {true, false}` → 断言 `{outline, mindmap, split}` 全矩阵。
2. 页面级（`DocumentEditorPage`）：scene / bpmn 文档断言无 `doc-outline-toggle`、无 `OutlinePanel`；移动端无「大纲」按钮；markdown 文档断言入口与开关行为不变。
3. 偏好不串扰：scene 文档下不存在写 `cndb_doc_outline` 的路径；切回 markdown 沿用原偏好。
4. 解析成本：scene / bpmn 文档不调用 `parseOutline`（spy 断言零调用）。
5. 门禁：`make go`；动 `frontend/` 预推送前 `make pre-push`（H96 / H31 无关改动，无新依赖、无新 chunk）。

## 未决问题

- [x] 隐藏还是整合 → **先隐藏**（按体裁硬门控），整合另卡（C6 / C7）。
- [x] 思维导图要不要单独隐藏 → 不。它是 `kind=text`，大纲仍有效；只有空提要为内容门控（C2 / C3）。
- [x] text 体裁但无标题是否隐藏入口 → 不隐藏，走空态（C3）。
- [x] 是否改成 per-kind 偏好记忆 → 不做，隐藏后不再有串扰（C4）。
- [x] 是否顺带修 `unknown` 体裁 → 是，收进 `docKindOf` 判定后自动不显示（C1）。
- [x] 是否新建 ADR → 否，S1 方案并入卡片（AGENTS 3.1）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-09 确认，口径照准；开工时机另行指令）
