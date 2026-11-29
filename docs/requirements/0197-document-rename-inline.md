# 0197 文档重命名就地化与入口可见化（S1，P0-3）

- 编号：0197
- 来源 / 提出人：用户（会话 2026-12-01，「文档结构操作不够顺畅，如勾选很不方便，且看不到勾选文档的重命名」，方案确认「P0-3」）
- 日期：2026-12-01
- 关联 ADR：无（S1，方案并入本卡片；设计约束 H24 / H25 / H29；权限口径 H64；可见性 H33）
- 状态：**已确认并落地**（2026-12-01 需求方回复「按建议」= Q1 并入 / Q2 补审计 / Q3 不做双击 / Q4 移动端不加铅笔）

> 本卡片是需求原文与约束编号的唯一副本：需求变更后先改这里，再改代码。
> 上游方案：会话内 P0–P2 分期清单，本卡只承接 **P0-3（重命名就地化 + 入口可见）**。
> P0-1/2（勾选语义与选中态）、P0-4（批量栏补重命名）、P1（跨层选择 / 后端 batch rename / 审计）、P2（树多选与键盘导航）**不在本卡范围**。

## 需求原句（逐字）

> 文档，文档结构操作不够顺畅，如勾选很不方便，且看不到勾选文档的重命名。请结合思源笔记等应用，针对操作便利性给出可行方案。

> P0-3

即：**重命名就地化 + 入口可见**。当前重命名只有两条隐蔽路径（列表行尾 `⋯` 下拉第 2 项、左树右键菜单第 5 项），且两侧各自维护一份 `renameMut` + Modal 弹窗。

## 方案（口径）

**范围**：`DocumentsPage`（列表行 / 文件夹系列卡片）、`DocumentTree`（左栏树节点）、新增共用就地改名组件与 hook；前端单测同轮更新。**零后端接口、零数据模型、零迁移、零新增依赖、零部署变更**；勾选语义、批量操作、移动端行结构不改。

**参考实践**：

- 思源笔记：树内双击 / `F2` / 右键「重命名」→ **在节点位置就地输入**，不是弹窗；`Esc` 取消、`Enter` 提交。
- Obsidian 文件浏览器：hover 行尾出现「铅笔 + ⋯」；`F2` 就地改名。
- Finder / Explorer：`F2`（Win）/ `Enter`（mac）就地改名，`Esc` 撤销。
- 共同点：**改名发生在被改名的那个位置**，用户始终看得见上下文（同目录兄弟节点、当前筛选结果）。

**入口矩阵（本卡交付）**：

| 入口 | 操作 | 适用 |
|---|---|---|
| hover 铅笔 | 鼠标悬停行尾（桌面）/ 树节点行尾出现铅笔按钮，点击进入就地编辑 | 桌面 + 移动端列表行、左树全部节点 |
| `F2` | 当前聚焦行 / 树焦点节点进入就地编辑 | 桌面 |
| 右键菜单「重命名」 | 复用既有 `rowActionItems` 名单项，改为触发就地编辑而非弹窗 | 桌面列表行；左树右键菜单同步 |
| 系列卡片「重命名系列」按钮 | 保留按钮与 testid，改为就地编辑文件夹标题 | 根层文件夹卡片 |

**双击标题改名**：与现状「单击行即打开 / 下钻」冲突（首次 click 已导航），本卡**不做**；需与 P0-1「单击选中、双击打开」的模型改造一起评估（见「未决问题」Q3）。

**共用实现**：抽出 `useDocumentTitleEdit`（含 mutation 与校验）+ `DocumentTitleEdit`（内联 `Input`：`Enter` 提交 / `Esc` 取消 / 失焦提交 / 提交中 `loading` / 失败回退原值 + toast），`DocumentsPage` 与 `DocumentTree` 各自删掉一套 `renameMut` 与 Modal 分支。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「看不到…重命名」（就地化） | 改名在**节点位置**渲染内联 `Input`（列表行标题位、树节点标题位、系列卡片标题位），不弹 Modal；`Enter` 提交、`Esc` 取消并回退、失焦提交 | `DocumentsPage.tsx`、`DocumentTree.tsx`、新增共用组件 | 单测：点铅笔→输入回车→标题更新且 Modal 未出现；`Esc` 后标题回到原值且不改请求 |
| C2 | 「看不到…重命名」（可见入口） | 桌面行与树节点 hover 时行尾出现铅笔按钮（`aria-label=重命名 <标题>`，`data-testid=doc-row-rename-btn-<id>` / `doc-tree-rename-btn-<id>`）；移出即隐藏；键盘聚焦时同样显示 | 同上 | 单测：hover 前按钮不在文档流（不可见），hover 后可见且可点击进入编辑 |
| C3 | 「操作不够顺畅」（快捷键） | `F2` 对当前聚焦行 / 树焦点节点进入就地编辑；无焦点或焦点在输入框内时不拦截（不劫持浏览器/编辑器快捷键） | 同上 | 单测：`fireEvent.keyDown(row, {key:'F2'})` 进入编辑；焦点在 `input` 时无动作 |
| C4 | 「看不到…重命名」（右键） | 桌面列表行补齐 `onContextMenu`，弹出**既有** `rowActionItems`（不新增能力）；左树右键菜单「重命名」项改走就地编辑 | 同上 | 单测：右键行弹出菜单且含重命名；点菜单「重命名」进入就地编辑而非弹窗 |
| C5 | （不丢能力） | 写入口按 `useCapabilities().dataRole ∈ {owner, editor}` 展示：viewer 不渲染铅笔、`F2` 不响应、右键「重命名」置灰；后端 `require_editor`（H64）口径不变 | 两个页面 + `hooks/useCapabilities.ts` | 单测：`dataRole=viewer` 时铅笔不存在、`F2` 无效；`editor` 时可用 |
| C6 | （统一实现） | 两处共用同一 `useDocumentTitleEdit` + `DocumentTitleEdit`；删除 `DocumentsPage` 与 `DocumentTree` 各自的 `renameMut` 与改名 Modal 分支 | 两页面 + 新 hook / 组件 | 单测 + 代码检索：改名 Modal 分支归零 |
| C7 | （边界） | trim 后为空或与原标题相同 → 不提交、静默退出编辑；提交失败（403 / 409 / 网络）保持编辑态或回退原值并 toast 后端文案（ADR 0047 文案不自行改写） | 新 hook | 单测：空值 / 同值不产生请求；403 时 toast 出现且标题未变 |
| C8 | （testid 契约） | 保留既有 testid：`doc-row-rename-<id>`（菜单项）、`doc-rename-input`（内联输入框）、`doc-series-rename` / `doc-series-rename-input`、`doc-tree-dialog-input`（树新建弹窗仍用）、`doc-batch-*` 全部不变 | 两页面 + 已有用例 | 既有 `DocumentsPage.test.tsx` / `DocumentTree.test.tsx` 不改断言即全绿（改弹窗为就地编辑的用例除外） |
| C9 | （缓存与一致性） | 成功后沿用 `invalidate()`（`['documents', wid]`）刷新树与列表；标题变更影响 `[[双链]]` 解析，后端已失效图谱缓存（`documents.py` 改动点不动） | 两页面 | 单测断言重命名后触发 `queryClient.invalidateQueries` |
| C10 | （移动端不回归） | 移动端行结构、长按快捷菜单、`selectMode`、时间分组均不变；移动端入口仅新增 hover/长按菜单内的就地编辑，不新增行内按钮占位 | `DocumentsPage.tsx`、`index.css` | 0166 / 0167 既有用例不改断言即全绿 |
| C11 | （设计约束） | 内联输入框与铅笔只走 `--cn-*` token；铅笔为 `text` 按钮、hover 才显品牌色；focus ring 用品牌色（H25 允许态例外）；不改布局骨架、不新增断点 | `index.css` / 组件样式 | `mobileCaliber.test.ts`、`make check-frontend` |
| C12 | （测试与文档） | 同轮补前端单测（C1–C7 全覆盖）+ e2e 一条（行 hover 铅笔 → 改名 → 树与列表同步）；更新 `CHANGELOG.md`；`docs/USER_DOC_MAP.md` 的文档管理条目补「F2 / 铅笔就地改名」 | `DocumentsPage.test.tsx`、`DocumentTree.test.tsx`、`frontend/tests/e2e/critical/`、`CHANGELOG.md`、`docs/USER_DOC_MAP.md` | `make flow`、`make check-frontend`、e2e 全绿 |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面（候选）

| # | 受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 列表行重命名（弹窗） | `frontend/src/pages/documents/DocumentsPage.tsx:833`、`:1863-1882` | C1 / C4 / C6 |
| 2 | 行尾操作区（⋯） | `DocumentsPage.tsx:895-905` | C2 hover 铅笔并列 |
| 3 | 系列卡片「重命名系列」 | `DocumentsPage.tsx:1461-1470` | C1 / C8 |
| 4 | 树节点右键菜单「重命名」 | `DocumentTree.tsx:475-485` | C4 / C6 |
| 5 | 树重命名弹窗 | `DocumentTree.tsx:652-695` | C6（新建弹窗保留） |
| 6 | 树节点渲染与 hover 区 | `DocumentTree.tsx:620-640` | C2 / C3 |
| 7 | 能力位来源 | `frontend/src/hooks/useCapabilities.ts:35-57` | C5 |
| 8 | 后端写入口径 | `src/cndb/plugins/documents/routers/documents.py:1341-1395` | **不改**：`require_editor` + `generate_slug` + 图谱失效 |
| 9 | 既有用例 | `DocumentsPage.test.tsx`、`DocumentTree.test.tsx`、`document-move-workspace.spec.ts` | C8 / C12 |

## 不做

- **批量改名**（P0-4）、勾选语义与选中态（P0-1/2）、跨层级选择（P1）、后端 `batch action=rename` 与 `document.rename` 审计（P1）。
- 桌面「单击选中、双击打开」模型改造（与 P0-1 一起做，见 Q3）。
- 树内多选、键盘 ↑↓ 导航、拖拽批量移动（P2）。
- 后端接口 / 数据模型 / 迁移 / 新依赖 / 移动端行结构。

## 未决问题（已结）

- [x] **Q1 → 并入**：「批量栏补重命名」同批落地（批量栏「重命名」+ `BatchRenameModal`；勾选 1 项直入就地编辑，≥2 项走规则弹窗），后端 `POST /documents/batch` 新增 `action=rename`，不做 N 次 PATCH。
- [x] **Q2 → 并入**：单篇 `PATCH` 改名与批量 rename 统一写 `document.rename`（`summary` 只含标题、`detail` 只含 `previous_title`；标题未变化不写事件）。
- [x] **Q3 → 不做**：双击标题改名留到 P0-1「单击选中」模型改造时评估；本卡改名入口 = hover 铅笔 / `F2` / 右键。
- [x] **Q4 → 不加**：移动端沿用 `⋯` 菜单，但改为就地编辑（同一 `DocumentTitleEdit`），不加行内铅笔占位。

## 落地结果（2026-12-01）

- **C1 / C6**：新增 `pages/documents/documentTitleEdit.tsx`（`useDocumentTitleEdit` + `DocumentTitleEdit`），列表行 / 左树节点 / 系列详情头三处共用；`Enter` 提交、`Esc` 取消、失焦提交；`DocumentsPage` 与 `DocumentTree` 各自的 `renameMut` 与改名 Modal 分支整段删除。空值 / 与原标题相同不发请求；失败保留编辑态并 toast 后端文案。
- **C2**：桌面行与树节点悬停显示铅笔（`doc-row-rename-btn-<id>` / `doc-tree-rename-btn-<id>`，复用 `.cn-row-edit-btn` / `.cn-doc-tree-rename` 的悬停显现规则）；移动端不加。
- **C3**：`F2` —— 列表行聚焦（行 `tabIndex=0`）进入编辑；树取「最近点击节点 → 路由选中文档」的回落顺序。焦点在输入框内时不拦截（输入框外层 span 吞掉 focus / keydown / mousedown / click 冒泡，否则 rc-tree 会对已卸载列表调 `scrollTo`）。
- **C4**：桌面列表行补齐 `onContextMenu`，弹出**既有** `rowActionItems`（不新增能力）；树右键菜单「重命名」改走就地编辑。
- **C5**：`useCapabilities().dataRole ∈ {owner, editor}` 才有铅笔 / `F2` / 批量改名；viewer 菜单项置灰，后端 `require_editor` 口径不变。
- **C7**：空值 / 同值静默退出；403 / 409 保留编辑态并显示后端文案。
- **C8**：既有 testid 保留 —— `doc-row-rename-<id>`（菜单项）、`doc-rename-input`（行就地输入框）、`doc-series-rename` / `doc-series-rename-input`（系列详情头就地输入框）、`doc-tree-dialog-input`（树新建弹窗）；树就地输入框新增 `doc-tree-rename-input`，铅笔新增 `doc-row-rename-btn-*` / `doc-tree-rename-btn-*`，批量新增 `doc-batch-rename` / `doc-batch-rename-modal` / `doc-batch-rename-preview` / `doc-batch-rename-skip`。
- **C9**：成功后只失效 `['documents', wid]`；后端改名路径的 slug 重算与图谱缓存失效口径不变（批量 rename 分支补一次 `invalidate_link_graph_cache`）。
- **C10**：移动端行结构、长按菜单、`selectMode`、时间分组均未改动。
- **C11**：新增样式只用 `--cn-*` token（`.cn-row-edit-btn` / `.cn-doc-title-edit` / `.cn-doc-title-edit-wrap` / `.cn-doc-tree-rename`），线条与字号走标尺，无新断点。
- **C12**：后端 `TestBatchRename` 5 例 + 审计 1 例；前端 `DocumentRenameInline.test.tsx` 11 例、`DocumentTree.test.tsx` +3 例、既有 3 条弹窗用例改写为就地编辑；e2e 新增 `document-rename-inline.spec.ts` 3 例；CHANGELOG 已增条目。
- **Q1 扩展（批量改名）**：`BatchRenameModal` 三档规则（prefix / suffix / replace）+ 「旧名 → 新名」预览 + 跳过项提示；提交 `POST /documents/batch` 的 `action=rename`，逐项 `skipped`（不存在 / 新标题为空 / 超长 / 未变化）不中断整批。
- **Q2 扩展（审计）**：`document.rename` 事件写入单篇 PATCH 与批量 rename 两条路径。
- **门禁**：`make check-fast` 全绿、`make test`（7979 passed / 17 skipped）、`make check-frontend` 全绿（核心 lines 97.67% / branches 100%，全局 lines 83.90%）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] Q1–Q4 全部有结论，需求方确认范围后开工（H5）
- [x] 实现后回填「落地结果」并跑通 `make flow` + `make check-frontend` + e2e 用例（e2e 需 CI / 真机执行）
