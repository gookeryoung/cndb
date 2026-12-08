# 需求卡片：新建文档在弹窗内选择文档类别（默认 Markdown）+ 思维导图类别

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0241（S1：跨前后端 + 两处新建弹窗 + 既有菜单结构；无数据 / 迁移 / 权限口径变化）
- 来源 / 提出人：用户（2026-12-08）
- 日期：2026-12-08
- 关联 ADR：无（S1，方案并入本卡片）
- 上游：ADR 0203（体裁唯一入口 `kind_of` / 写入口白名单 `WRITABLE_CONTENT_TYPES`）、ADR 0212（BPMN 体裁）、需求 0234（新建下拉从 6 项收敛为「动词 + 子菜单」）

## 需求原句（逐字）

> 新增文档，不同文档类别涉及到新增后的对话框里选择，新增时默认选择 md。

（评审确认：**按建议**，即方案 A —— 菜单收敛 + 树弹窗同步 + 非 Markdown 隐藏正文框。）

**后续追加（2026-12-08 同日，同一轮）：**

> 针对思维导图类别文档有无可行方案

（评审确认：**按建议**，即方案 A —— Mermaid `mindmap` 白名单 + 弹窗第 4 张卡片，**不新增文档体裁**。）

## 可实施约束（C1..Cn）

| # | 需求片段（引用） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「新增后的对话框里选择」 | 「新建」弹窗内提供**文档类别**选择器（Radio 卡片 / 分段），可选项固定三项：**Markdown**（默认）/ **白板** / **流程图（BPMN）**。类别决定提交的 `content_type` 与初始正文 | `pages/documents/DocumentsPage.tsx`、`pages/documents/DocumentTree.tsx` | 前端单测：三种类别各自提交的 `content_type` 与初始正文 |
| C2 | 「新增时默认选择 md」 | 弹窗每次打开时类别一律复位为 `markdown`（不复用上次选择）；`POST /{wid}/documents` 的 `content_type` 缺省本就是 `markdown`，前后端默认值一致 | 同上 | 前端单测：打开弹窗即选中 Markdown；后端既有默认值用例保持绿 |
| C3 | （方案 A：菜单收敛） | 「新建」下拉顶层**只留一个建文档动作**：`新建`（打开弹窗，默认 Markdown）；`新建文件夹` 保持独立按钮；`新建白板` / `新建流程图（BPMN）` 从顶层移除（其能力并入弹窗类别选择）。菜单从 6 项收敛为「新建 › 从模板新建 ›…· 导入 · 导出 · 回收站」结构 | `DocumentsPage.tsx`（桌面下拉 + 移动端 `mobileToolbarMenu`） | 前端单测：顶层不再出现「新建白板 / 新建流程图」；`新建` 打开弹窗 |
| C4 | （树弹窗一致） | 文档树（左栏右键 / 工具栏）的「新建」弹窗同步提供同一类别选择器（三项，默认 Markdown）；文件夹入口保持独立、不显示类别选择 | `DocumentTree.tsx` | 前端单测：树弹窗选白板 → 提交 `content_type=scene` |
| C5 | （不适用字段） | 类别为白板 / 流程图时**隐藏**「初始 Markdown 内容」文本框，改显示该体裁的说明（沿用现有 Alert 文案：不进双链 / 图谱、不导出 md/docx/pdf 等）；类别为 Markdown 时行为与今日逐条一致 | `DocumentsPage.tsx` | 前端单测：切到白板后正文框消失、说明出现 |
| C6 | （契约不变） | 后端零改动：`content_type` 白名单仍是 `markdown` / `scene` / `bpmn`（`kinds.assert_writable_content_type`）；非法值仍 400；文件夹仍忽略该字段。**不新增**端点、不改 schema、不改 `kind_of` | `src/cndb/plugins/documents/` | 后端既有 `test_documents_kind_matrix.py` / 创建用例全绿（零 diff） |
| C7 | （审计与既有入口） | 「从模板新建」三个子项（文档 / 白板 / 流程图）保持不变：仍按其各自体裁建文档，不经过本弹窗的类别选择 | `DocumentsPage.tsx` | 前端既有 `DocumentsPageContentTemplate.test.tsx` 等全绿 |
| C8 | （无障碍与测试定位） | 类别选择器有稳定 `data-testid`（`doc-create-type`）与 `aria-label`；键盘可达（Radio 组 Tab / 方向键） | 两处弹窗 | 前端单测 + 既有 e2e 断言可定位 |
| C9 | （既有 e2e 跟随） | `document-scene-whiteboard.spec.ts` / `document-bpmn-diagram.spec.ts` 中通过**菜单**新建白板 / 流程图的路径改为「新建 → 弹窗选类别」；直接调 API 的用例零改动 | `frontend/tests/e2e/critical/` | `make e2e-affected`（CI 全量） |
| C10 | （帮助文案） | 帮助教程「文档」一节补一句：新建文档时可在弹窗内选 Markdown / 白板 / 流程图 / 思维导图，默认 Markdown | `pages/help/content/tutorials/documents.tsx` | 前端帮助用例全绿 + `bundle:budget` 不超限 |
| C11 | 「思维导图类别」 | 弹窗类别选择器增第 4 项「思维导图」；建出的文档 **`content_type=markdown`**（不新增体裁），正文为 Markdown + ```` ```mermaid mindmap ```` 骨架，标题进根节点 | `docCreateTypes.ts`、`docMindmap.ts`、`DocumentsPage.tsx`、`DocumentTree.tsx` | 前端单测：落库 markdown 且正文含 mindmap 围栏 |
| C12 | 「有无可行方案」的结论落地 | `mermaidFence.ts` 白名单增 `mindmap`（第 8 类），复用既有 `MermaidBlock` 懒渲染；**零新增依赖、零后端改动**（mindmap 定义块 42.5 KiB 原始 / 10.3 KiB gzip，随 Mermaid 主包同 chunk） | `components/Document/mermaidFence.ts` | `mermaidFence.test.ts` 8 类断言 + `MermaidBlock` 用例 |
| C13 | （已知代价，明确接受） | 思维导图**无拖拽编辑**：改缩进即改结构；不做独立体裁、不引第三方脑图引擎。真需要拖拽时另立 ADR 评估自研树编辑器 | — | 需求方确认 |

## 现状影响面（已核实）

| # | 现状 | 位置 | 影响 | 对应约束 |
|---|---|---|---|---|
| 1 | 弹窗标题与正文框由入口传的 `createType` 决定，弹窗内无类别选择 | `DocumentsPage.tsx:2199`（Modal）、`:220`（`createType` state） | 正是本需求要补的那一层 | C1 / C2 |
| 2 | 「新建」下拉 6 项平铺：新建文档 / 新建白板 / 新建流程图 / 文件夹 / 从模板新建 ›3 子项 | `DocumentsPage.tsx:1526-1580` | 需要收敛掉「新建白板 / 新建流程图」两项 | C3 |
| 3 | 移动端「更多」菜单同样平铺了新建白板 / 流程图 | `DocumentsPage.tsx:1034-1035` | 同步收敛 | C3 |
| 4 | 空态「创建第一篇文档」与工具栏「+」直接 `openCreate('doc')` | `DocumentsPage.tsx:1455`、`:1885` | 保持 `doc` 入口，但弹窗默认类别即 Markdown，行为不变 | C2 |
| 5 | 文档树新建弹窗只有标题输入，`createMut` 不带 `content_type` | `DocumentTree.tsx:266-282`、`:879-910` | 需要加类别选择并传 `content_type` | C4 |
| 6 | 后端写入口已支持三种体裁，白名单就绪 | `documents/routers/documents.py:300-303`、`kinds.py:WRITABLE_CONTENT_TYPES` | 后端零改动 | C6 |
| 7 | `createEmptyScene` / `createEmptyBpmn` 已有初始正文工厂 | `DocumentsPage.tsx:342-344` | 弹窗内切换类别后按同一工厂生成初始正文 | C1 |
| 8 | 两条 e2e 经菜单点「新建白板 / 新建流程图」 | `document-scene-whiteboard.spec.ts`、`document-bpmn-diagram.spec.ts:392-400` | 需跟随 C3 改路径 | C9 |

## 未决问题

- [x] **类别选择器放哪？** 弹窗标题下方、标题输入框上方（先定类别再看字段），用 Radio 卡片（与 `ModuleCheckCards` 同范式，避免再发明一种控件）。
- [x] **「新建白板 / 新建流程图」彻底删掉还是保留为快捷方式？** 删（C3）。同一动作两个入口是需求 0234 刚收敛掉的问题，保留即成双份表达。
- [x] **文件夹要不要进类别选择？** 不进。文件夹不是文档体裁（无正文、无版本），混进类别选择会让「体裁」这个概念被污染；保持独立按钮（`新建文件夹`）与树内独立入口。
- [x] **树弹窗是否也允许建白板 / 流程图？** 允许（C4），否则「新建框在两处行为不同」，用户右键建白板时无处可去。
- [x] **升 S2 吗？** 不升。无数据 / 迁移 / 权限 / 对外契约变化，后端零改动（C6），属 S1。
- [x] **要不要新增 H 条目？** 不新增：体裁白名单口径不变（ADR 0203 I2 原文有效）。
- [x] **思维导图为什么不新增体裁？** 它的产物本来就是层级列表，Markdown 缩进 + `mindmap` 围栏同时满足可渲染、可 diff、可检索、可导出 md/docx/pdf；独立体裁要配新引擎 + 新导出门禁 + 备份往返 + e2e（按白板先例 4 期），收益不抵成本。代价（无拖拽）已记入 C13。
- [x] **Mermaid 的 mindmap 会不会撑大体积？** 实测 `mermaid.core/mindmap-definition-*.mjs` 为 42.5 KiB 原始 / 10.3 KiB gzip，且 Mermaid 本来就是文档 chunk 内的懒加载依赖，不新增依赖、不进首屏；`bundle:budget` 实测未超限。

## 方案（S1 并入，无 ADR）

**单一来源**：类别 → 提交载荷的映射只在 `DocumentsPage` 与 `DocumentTree` 各实现一处，且共用同一个 `DOC_CREATE_TYPES` 常量与同一张「类别 → 初始正文工厂」表，避免第三份漂移。

```ts
// pages/documents/docCreateTypes.ts（新增，两处弹窗共用）
export const DOC_CREATE_TYPES = [
  { value: 'markdown', label: 'Markdown 文档', desc: '正文可写，进双链与知识图谱，可导出 md / docx / pdf' },
  { value: 'scene',    label: '白板',          desc: '场景 JSON 正文，不进双链与图谱，不导出文档格式' },
  { value: 'bpmn',     label: '流程图（BPMN）', desc: 'BPMN 2.0 XML 正文，可在浏览器建模，可导出 .bpmn' },
] as const
```

**弹窗内切换类别的行为**（C5）：`markdown` 显示正文框；`scene` / `bpmn` 隐藏正文框 + 显示说明 Alert。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] 需求方确认（2026-12-08「按建议」，即方案 A + 树弹窗同步 + 非 Markdown 隐藏正文框）
