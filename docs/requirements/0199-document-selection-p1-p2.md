# 0199 文档跨层级选择、改名撤销与结构树多选 / 键盘导航（S1，P1 + P2）

- 编号：0199
- 来源 / 提出人：用户（会话 2026-12-01，0198 落地后回复「P1+P2」）
- 日期：2026-12-01
- 关联 ADR：无（S1，方案并入本卡片；设计约束 H24 / H25 / H29 / H30；权限口径 H64；可见性 H33）
- 状态：**已确认并落地**
- 上游：`0197`（P0-3 重命名就地化）、`0198`（P0-1/2 多选语义与选中态）。

## 需求原句（逐字）

> 文档，文档结构操作不够顺畅，如勾选很不方便，且看不到勾选文档的重命名。请结合思源笔记等应用，针对操作便利性给出可行方案。

> P0-3

> 继续

> P1+P2

即承接方案里的 P1 / P2：

- **P1**：跨层级选择（进文件夹不清空）、已选里「不在当前视图」的项要可见、改名可撤销；
- **P2**：左栏树内多选 + 多选拖拽批量移动、文档列表键盘导航（↑↓ / Space / Enter / Shift+↑↓ / Delete）。

## 方案（口径）

**范围**：`DocumentsPage`（选择集跨层级、批量栏计数、列表键盘导航）+ `DocumentTree`（勾选多选、区间勾选、树内批量条、多选拖拽）+ `documentTitleEdit.tsx`（撤销 toast）+ `index.css`；前端单测同轮更新。**零后端接口改动**（`POST /documents/batch` 已支持任意 ids 与 `action=rename`）、零迁移、零新依赖。

**参考实践**：Finder / 资源管理器（跨层级选择、键盘导航、`Delete` 删除）；Obsidian 文件浏览器（树内多选后整批拖拽）；思源笔记（多选批量条）；Notion（勾选后跨层级保留选择集）。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「勾选很不方便」（P1 跨层级） | 进入 / 返回文件夹（`setParentId`）**不再清空**选择集；删除单篇时只移除被删项，批量操作成功后清空（沿用既有口径） | `DocumentsPage.tsx` | 单测：勾选子级文档 → 返回上级 → 批量栏仍显示已选 N 项 |
| C2 | （选择集可解释） | 批量栏补两项计数：`（含 M 个文件夹）` 与 `其中 X 项不在当前视图`（其它层级 / 被筛选隐藏），后者带 tooltip 说明批量操作仍会包含它们 | `DocumentsPage.tsx` | 单测：跨层级选择后出现「不在当前视图」提示；同层级选择时不出现 |
| C3 | （可回退） | 改名成功后 5s 内 `message` 内出现「撤销」，点击按原标题反向 PATCH 并刷新；仅覆盖单篇就地改名（批量改名不做撤销，属确定性规则操作） | `documentTitleEdit.tsx` | 单测：改名后出现 `doc-rename-undo`，点击后再次 PATCH 原标题 |
| C4 | 「结合思源笔记」（P2 树多选） | 左树每个节点带勾选框（`checkStrictly`，不级联）；勾选不改变点击导航语义；`Shift+勾选` 按**可见顺序**（含展开态）区间勾选 | `DocumentTree.tsx` | 单测：勾选两个节点后批量条出现；`Shift` 勾选展开后的区间一次勾中多个；点击节点仍导航 |
| C5 | （树内批量） | 勾选 ≥1 项时树底显示批量条：`已选 N` / 移动…（TreeSelect，排除所选及其子孙）/ 删除（确认后 `batch action=delete`）/ 取消 | `DocumentTree.tsx` | 单测：批量移动提交 `action=move` 与目标 `parent_id`；批量删除提交 `action=delete` |
| C6 | （多选拖拽） | 拖动**已被勾选的节点**时整批移动到目标位置（仅改父级；未勾选时沿用单节点拖拽语义），环与非文件夹目标按 `planDropMove` 同一口径跳过 | `DocumentTree.tsx` | 单测：勾选两节点后拖入文件夹 → 两次 PATCH 携带同一 `parent_id` |
| C7 | （P2 键盘） | 列表行键盘：`↑`/`↓` 移动焦点行、`Space` 切换选中、`Enter` 打开 / 下钻、`Shift+↑/↓` 扩选、`Delete` 删除（有选中删选中，否则删聚焦行，均二次确认）；输入态不拦截 | `DocumentsPage.tsx` | 单测：`↓` 后焦点落到下一行；`Space` 选中；`Enter` 触发导航；`Delete` 弹确认 |
| C8 | （不丢能力） | 既有 testid 全保留（`doc-select-*` / `doc-batch-*` / `doc-row-*` / `doc-tree-*`）；移动端 `selectMode`、长按菜单、时间分组、URL 深链不变 | 两页面 | 既有用例不改断言即全绿 |
| C9 | （设计约束） | 树上已勾选行用 `--cn-bg-selected` 底（挂在 `ant-tree-treenode-checkbox-checked` 钩子上）；新增样式只用 `--cn-*` token，不加 `:has`（Chrome 81 基线） | `index.css` | `mobileCaliber.test.ts`、`make check-frontend` |
| C10 | （测试与文档） | 同轮补前端单测（C1–C7 全覆盖）；更新 `CHANGELOG.md`；卡背回填落地结果 | 新测试文件、`CHANGELOG.md`、本卡 | `make check-frontend` 全绿 |

约束编号在实现中原样引用；不重编号、不合并。

## 不做

- 后端接口 / 数据模型 / 迁移 / 新依赖；
- 批量改名的撤销（规则式操作，预览已确认）；
- 树内框选、树内 ↑↓ 键盘导航（P2 只做列表键盘，树仍用勾选框 + 点击导航）；
- 移动端行结构与工具栏改造。

## 落地结果（2026-12-01）

- **C1**：`setParentId` 不再清空选择集（跨层级保留）；单篇删除后只移除该 id；批量操作成功仍整体清空。
- **C2**：批量栏新增 `（含 M 个文件夹）` 与 `其中 X 项不在当前视图`（`doc-batch-offlevel`，tooltip 说明批量操作仍包含），计数用 `visibleOrder` 差集。
- **C3**：`useDocumentTitleEdit` 成功后弹 6s 撤销 toast（`doc-rename-undo`），点击按原标题反向 PATCH 并刷新；撤销失败单独 toast。
- **C4**:左树改为 `checkable={{ checkStrictly: true }}`（不级联、不影响点击导航），`checkedKeys` 由本组件状态驱动；`Shift+勾选` 按「展开后可见顺序」区间勾选（新增 `flattenVisibleIds`）。
- **C5**：树底批量条 `doc-tree-batch-bar`：已选 N / 移动…（`doc-tree-batch-move`，TreeSelect 排除所选及子孙）/ 删除（`doc-tree-batch-delete` → `batch action=delete`）/ 取消。
- **C6**：拖动已勾选节点且勾选数 > 1 时整批移入目标文件夹（仅父级变更，`planDropMove` 逐项校验，跳过项不阻断）；未勾选时沿用原单节点语义。
- **C7**：列表行键盘 `↑`/`↓`/`Space`/`Enter`/`Shift+↑↓`/`Delete`（`doc-row-*` 顺序即视觉顺序，`Delete` 走二次确认）。
- **C8/C9/C10**：既有 testid 与移动端口径保留；树上勾选行底色挂 `ant-tree-treenode-checkbox-checked`（未使用 `:has`）；新增 `DocumentsSelection` / `DocumentTree` / `DocumentRenameInline` 用例与 CHANGELOG 条目。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 需求方已确认范围（2026-12-01「P1+P2」）
- [x] 实现后回填「落地结果」并跑通 `make check-fast` + `make test` + `make check-frontend`
