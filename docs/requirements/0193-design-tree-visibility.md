# 需求卡片：装配结构树零组件显隐控制（勾选部分显示）

- 编号：0193（S1，方案并入本卡片，无 ADR）
- 状态：P0 + P1 已落地；P2 / P3 / P4 / P5（修复）已落地
- 日期：2026-02-17
- 关联 ADR：无（方案并入本卡片）
- 关联模块：设计（`frontend/src/pages/design/`）

## 需求原句

> 设计，装配结构树需要对照同类应用进行功能增强，如勾选部分零组件显示，未勾选的不显示。

## 现状影响面

| # | 现状 | 位置 | 后果 |
|---|---|---|---|
| 1 | 装配结构树（侧栏 + 编辑器大纲）纯只读导航：点击仅定位 / 高亮，无任何「显示 / 隐藏」概念 | `DesignStructureNav.tsx`（Tree 无 checkbox）、`DesignEditorPage.tsx` | 对照 SolidWorks / Onshape / Fusion 等同类 CAD 应用，装配树的标准能力是勾选控制零组件在视口中的显隐，目前缺失 |
| 2 | `ViewportApi` 只有 `highlight(indices)`（3s 渐隐强调），没有持久显隐能力 | `PreviewCanvas.tsx:42-50` | 无法承载「勾选 = 长期隐藏」语义 |
| 3 | 静态网格按 IR 顶层 `nodes` 合并构建，逐 mesh 无归属记录 | `PreviewCanvas.tsx`（`group.add(mesh)`） | 显隐必须按 `node_index` 粒度生效，需要 mesh ↔ node_index 对应关系 |
| 4 | 结构树在两个位置渲染：侧栏 `DesignStructureNav`（Tree）与编辑器内大纲（若共用 `designTree.tsx`） | `designTree.tsx` | 显隐状态若只在一处维护，两棵树会漂移 |

## 约束（C1..Cn）

| # | 需求片段 | 约束 | 落点 | 验证 |
|---|---|---|---|---|
| C1 | 「勾选部分零组件显示，未勾选的不显示」 | 结构树节点带勾选框（`Tree` `checkable`）：**默认全勾 = 全显示**；取消勾选即隐藏该节点及其全部子节点（隐藏 `node_index` 集合按大纲下钻收集）；部分勾选的父节点呈半选态；重新勾选恢复显示 | `DesignStructureNav.tsx`（侧栏树）、`designOutline.ts`（新增 `collectHiddenNodeIndices` 下钻收集） | 单测：取消勾选组件 → 其子零件 index 全部进入隐藏集合；半选态正确 |
| C2 | 「未勾选的不显示」 | 视口按隐藏集合持久显隐：`ViewportApi` 新增 `setVisible(indices, visible)`；`PreviewCanvas` 按 mesh ↔ `node_index` 分组置 `mesh.visible = false`（含 Worker CSG 精确结果与回退路径）；隐藏后包围盒 / fit / 统计按剩余可见网格计算 | `PreviewCanvas.tsx` | 单测 + 编辑器页测试：隐藏集合变化 → 对应 mesh visible 翻转；stats 节点数同步 |
| C3 | （派生）两棵树状态一致 | 显隐状态提升为**编辑器页单一状态**（`Set<string>` 大纲 key），经 props / context 下发侧栏树与视口；侧栏树勾选 → 状态 → 视口生效；反向（未来视口拾取隐藏）也只改这一处。刷新 / 切产品重置为全显 | `DesignEditorPage.tsx`、`DesignStructureNav.tsx`（props 传入 checkedKeys / onCheck） | 单测：侧栏勾选后编辑器视口 `data-hidden-nodes`（可观测通道，仿 0103 高亮通道）同步 |
| C4 | （派生）隐藏态可感知、可恢复 | 侧栏树头或视口工具条提供「全部显示」一键恢复（隐藏集合非空时出现）；状态条在隐藏非空时追加「隐藏 N」读数；勾选状态**会话级记忆**（切走再切回同一产品保留，刷新重置），复用 `usePersistedState` 口径 | `DesignStructureNav.tsx`、`DesignEditorPage.tsx` | 单测：勾选 → 切产品 → 切回，勾选保留；「全部显示」点击后集合清空、mesh 全亮 |
| C6 | （P2 修复）「取消再勾选过程中卡死」 | 一次勾选动作**只提交一次 store 变更**：每次写都触发订阅方重算隐藏下标 + 重建场景，逐 key 写在大装配下 = 数百次全量重建（主线程卡死）。store 提供 `setKeysHidden` / `applyVisibilityChange`，两者都只在集合真的变化时 emit 一次；无变化不 emit | `designVisibility.ts`、`DesignStructureNav.tsx`（`onOutlineCheck` 单点提交） | 单测：批量 100 key 只通知 1 次、幂等不通知、一次勾选只 emit 一次 |
| C7 | （P2 修复）「取消再勾选后无法正确渲染」 | 视口的隐藏必须是 `group.visible = false`，**不得把节点从场景里摘掉**；重建后 `nodeGroupsRef` 覆盖全部已求值节点（含隐藏的）。旧实现跳过隐藏节点不建 Group，重新勾选时无对象可翻 visible、也无通路加回 → 零件永久消失。合并态（`mergedMeshRef`）在隐藏集合变化时必须重建；恢复全显示时合并回单一网格 | `PreviewCanvas.tsx`（`planSceneGroups` 纯函数 + `rebuildSceneMesh` / `setVisibleFromApi`）、画布 `data-scene-groups` 观测通道 | 单测：`planSceneGroups` 全隐藏仍保留全部节点、全显示升序；e2e：取消勾选后 `data-scene-groups` 不变、重新勾选 `data-hidden-nodes` 清除 |
| C8 | （P3 修复）「取消勾选和勾选过程中，视图的显示不能正确切换」 | 隐藏集合是**最小 key 集**（任意两 key 无祖先-后代关系），只记用户显式取消勾选的那一层；级联隐藏由判定期展开。`applyVisibilityChange` 维持该不变式：取消勾选 → 加入该 key 并丢掉其余后代 key；勾选 → 移除该 key **并移除其全部祖先 key**（「子件可见 + 父级隐藏」自相矛盾，勾上子件必须以撤销祖先隐藏为前提）。设计根节点自身也可取消勾选（隐藏整份设计）。侧栏受控勾选态做**祖先级压制**：父级未勾时整棵子树一律显示未勾 | `designVisibility.ts`（`applyVisibilityChange` / `ancestorKeys` / `minimizeHiddenKeys`）、`designOutline.ts`（`collectHiddenNodeIndices` 支持根 key）、`DesignStructureNav.tsx`（checkedKeys / halfCheckedKeys 祖先压制）、`DesignEditorPage.tsx`（派生前归约） | 单测：取消父级只留一个 key、勾回子件撤销祖先、往返恢复、根节点可隐藏、无变化不 emit、分段判定不吃 `1` / `10`；侧栏：取消父级后单独勾回子件生效；e2e：父级未勾时子节点未勾 + 勾回子件隐藏读数归零 |
| C9 | （P4 修复）「取消勾选后再勾选结构，不能正确地更新结构」 | 勾选 / 取消勾选都要让**被操作 key 的整棵子树**与操作结果一致。`checkStrictly` 下 antd 对**半选**节点回送的永远是 `checked = true`（不会送 `false`），所以「勾选」分支必须同时清掉**后代 key**——只清自身 + 祖先时，子树里被单独取消勾选的 key 原封不动，父级仍半选、视口里那部分零件仍隐藏，点击 = 空操作。取消勾选 = 加入该 key 并丢掉后代（子树全隐藏）；勾选 = 移除该 key、全部祖先、全部后代（子树全显示） | `designVisibility.ts`（`applyVisibilityChange` 勾选分支补后代清理） | 单测：半选父节点勾选清掉后代 key、只清自己子树不影响兄弟、同时撤销祖先隐藏；侧栏：先隐藏子件 → 点父节点 → 集合清空且父级转全勾；e2e：半选父节点一次点击后隐藏读数归零 |
| C10 | （P5 修复）「勾选时选中项和后面所有项都执行特定操作，应当只针对勾选项」 | 一次勾选只影响**被点的那个节点及其子树**，不得波及兄弟。勾选分支不能直接删掉祖先 key——祖先 key 的语义是「整棵子树隐藏」，一删就等于把目标项的**所有兄弟**也一并点亮。改为**祖先逐级兄弟下沉**：沿目标路径逐层下潜，把每层「路径之外的兄弟」标成隐藏，于是只有目标这一支变可见。下沉需要「一个 key 的直接子 key 是谁」，由侧栏把当前树结构（`childKeysOf`）传进 `applyVisibilityChange`；缺省时退化为整体撤销祖先（旧行为，不抛错）。 | `designVisibility.ts`（`applyVisibilityChange` 勾选分支 + `ChildKeysLookup` / `pathChildKey`）、`DesignStructureNav.tsx`（由 treeData 派生 `childKeysOf` 并传入） | 单测：取消父级后勾回子件兄弟仍隐藏 / 多层祖先逐级下沉 / 无兄弟时不产生多余 key / 缺 childKeysOf 退化不抛错；侧栏：勾选不波及后面的兄弟项；e2e：取消分组 → 勾回 box → 兄弟 cyl 仍未勾 + 分组半选 → 再点分组全勾 |
| C11 | （P6 修复）「勾选或取消勾选中间某项，其后所有项均被勾选或取消勾选了」 | 勾选态派生必须**遍历全部兄弟**，不得短路。侧栏 `checkedKeys` 原本用 `children.some(child => walk(child, ancestorHidden))`，`some` 在第一个「有未勾项」的子树处立即返回，它之后的兄弟节点**根本不会被 walk**，这些 key 既不进 `checkedKeys` 也无其他状态把它们标成勾选 → 树上全部渲染成未勾（用户看到的就是「中间项一变，后面全跟着变」）。改为显式 `for` 循环遍历全部子节点并累计 `anyChildUnchecked`，使判定结果与兄弟顺序无关。 | `DesignStructureNav.tsx`（`checkedKeys` 派生的递归改为全遍历） | 侧栏：固定 4 兄弟树「只隐藏第 2 个零件 → 第 3/4 仍勾选」「勾回第 2 个 → 全部勾选且集合归零」（反向验证：改回 `some` 时该用例红） |
| C5 | （测试约束） | 同轮补：`designOutline` 纯函数用例（隐藏集合下钻 / 半选判定）、`PreviewCanvas.test.ts`（visible 翻转 / stats）、`DesignStructureNav.test.tsx`（checkbox 渲染 / onCheck 回调 / 全部显示）、`DesignEditorPage.test.tsx`（状态贯通：勾选 → `data-hidden-nodes`） | 测试文件 | `make check-frontend` / `make e2e-affected` |

## 分期

| 期 | 内容 |
|---|---|
| P0 | C1 + C2 + C3：勾选显隐主链路（树 checkbox → 状态 → 视口 mesh visible） |
| P1 | C4：全部显示入口 + 隐藏读数 + 会话级记忆 |
| P2 | 回归修复（C6 / C7）：取消勾选后再勾选卡死与零件消失 |
| P3 | 回归修复（C8）：勾选 / 取消勾选的切换语义（最小 key 集 + 祖先级压制） |
| P4 | 回归修复（C9）：半选父节点勾选无效（勾选分支补后代清理） |
| P5 | 回归修复（C10）：勾选波及兄弟（祖先逐级兄弟下沉） |
| P6 | 回归修复（C11）：读侧勾选态派生短路 `some` → 后面的兄弟全部渲染成未勾 |

## 未决问题（实现前澄清）

1. 隐藏粒度：按大纲节点（系统 / 组件 / 分组 / 零件均可勾选）实现——与 CAD 惯例一致，P0 即支持任意层级勾选。
2. `difference` 布尔分组隐藏一个子件时 CSG 语义（父 group 结果仍按剩余子件求值）与视觉预期可能有出入：P0 按「隐藏 = 该子 mesh 不参与显示」处理，视觉异常留待反馈再定语义（不做布尔重算）。

## 人工确认

- [x] 需求与 C1..C5 确认（会话 2026-02-17「开始」）

## P2 修复记录（2026-02-18）

用户反馈两条：「取消再勾选过程中卡死」「无法正确渲染」。根因是两个独立缺陷，都在
显隐链路的两端：

1. **卡死 = 提交风暴（C6）**：`onOutlineCheck` 对级联的每个后代 key 各调一次
   `toggleHiddenKey`，而 store 每次变更都通知订阅方；编辑器页随即重算隐藏下标、
   视口重建场景（`rebuildStaticMesh` 里含 `mergeGeometries`）。大装配一次取消勾选 =
   数百次全量网格重建，主线程被占满，界面卡住。改为 `setKeysHidden` 汇总后**一次提交**。
2. **渲染不回来 = 场景里没有隐藏节点（C7）**：`rebuildStaticMesh` 对隐藏节点
   `continue`，既不建 Group 也不进 `nodeGroupsRef`，`group` 里也没有它们。重新勾选时
   `applyGroupVisibility` 只能翻已有 Group 的 `visible`，被摘掉的节点无对象可恢复；
   合并态下更彻底（全节点合成一个 mesh，分组已清空）。改为「每个已求值节点都建 Group，
   隐藏只翻 `visible`」，并把「当前是合并态 / 恢复成全显示」都纳入需要重建的判据。

顺带修掉一处几何泄漏：IR 变更时按 `nodeGroup.traverse` dispose 几何，与
`nodeGeometriesRef`（高亮复用同一批几何）重复持有 → 现在所有权收敛到
`nodeGeometriesRef`，IR 切换时统一 dispose；静态合并网格的几何由
`mergedMeshRef` 单独持有并 dispose。

验证：`designVisibility.test.ts` 8 例、`DesignStructureNav.test.tsx` 24 例、
`PreviewCanvas.test.ts` 15 例、设计域 288 例、前端双门槛覆盖率达标；
`make check-fast` / `make test`（7973 passed）/ `check-browser-compat` / `bundle-budget` 全绿。

## P3 修复记录（2026-02-18）

用户反馈「取消勾选和勾选过程中，视图的显示不能正确切换」。P2 修掉了卡死与零件消失，
但**隐藏集合的提交模型仍不自洽**，遗留两个语义缺陷：

1. **级联写入制造死结（C8）**：P2 版取消父级时把整棵子树的 key 全写进集合。
   `collectHiddenNodeIndices` 命中 key 就整棵子树 `continue`，于是
   「取消 `chassis`（集合 = chassis/group/box/cyl）→ 单独勾回 `box`」
   只移除 box 自己的 key，`chassis` 还在集合里 → 判定时跳过整棵子树 →
   **勾选动作完全无效**。
2. **设计根节点取消勾选无效（C8）**：`walk` 从 `design-<id>` 的子层开始，
   根 key 从未被检查 → 点根节点取消勾选，隐藏集合写了但下标为空 = 什么都没隐藏。

修法：隐藏集合改为**最小 key 集**（只记用户显式取消勾选的那一层，级联在判定期展开），
并由 `applyVisibilityChange` 维护不变式——取消勾选丢掉被覆盖的后代 key；
勾选则连同**祖先 key 一起移除**（子件可见 + 父级隐藏是自相矛盾的组合）。
`collectHiddenNodeIndices` 补根 key 分支；侧栏 `checkedKeys` / `halfCheckedKeys` 改为
**祖先级压制**（父级未勾时后代理所当然显示未勾），否则会出现「rover 未勾、chassis 却显示
已勾」的错位，点下去语义正好相反。读侧再加 `minimizeHiddenKeys` 防御历史冗余 key。

验证：`designVisibility.test.ts` 17 例、`designOutline.test.ts` 26 例、
`DesignStructureNav.test.tsx` 25 例、设计域 300 例、前端双门槛覆盖率达标
（核心 97.67% / branches 100%，全局 83.82%）；`make check-fast` / `make test`
（7973 passed）全绿；e2e 补「父级未勾 → 子节点未勾 → 勾回子件隐藏归零」断言。

## P3 附：侧栏反向定位的 `scrollTo` 警告（2026-02-18）

控制台报 `Seems scrollTo with rc-virtual-list reach the max limitation`。
来源是 `@rc-component/virtual-list` 的 `useScrollTo`：它按 key 在**当前已渲染的行**里
找 index，找不到就逐帧重试，撞满 `MAX_TIMES = 10` 后打这条 warning —— 本质是
「用一次注定失败的调用去探测可滚性」，不是真 bug，但会污染控制台。

根因是调用点竞态：`setExpandedKeys` 之后一个 `setTimeout(0)` 立刻 `scrollTo`，
目标节点可能还没进入展开后的可见行集合。修法：新增纯函数
`visibleTreeKeys(nodes, designId, expandedKeys)` 按受控 `expandedKeys` 自行算出
可见行集合；反向定位 effect 改为「祖先链未展开 → 先展开并返回（重跑 effect）→
目标不在可见集合就不调 `scrollTo`」，并从源头消除这条噪声。副产物：该 effect
补上 `expandedKeys` / `outline` 依赖，切设计后不再拿上一份大纲的滚动目标。

## P4 修复记录（2026-02-18）

用户反馈「取消勾选后再勾选结构，不能正确地更新结构」。P3 把隐藏集合改成最小 key 集后，
**勾选分支**仍只覆盖了一半：`applyVisibilityChange(key, hidden=false)` 只移除该 key 与其
**祖先**，不碰它的**后代**。而 `checkStrictly` 下 antd 对半选节点回送的永远是
`checked = true`（`onNodeCheck` 里 `checkedKeys = arrAdd(oriCheckedKeys, key)`，没有
「半选 → 取消」这条路），于是现场变成：

1. 取消勾选 `box`（`design-<id>-0-0-0`）→ 集合 = `{box}`，`difference` 分组与 `chassis`
   呈半选，视口里 box 消失；
2. 点 `chassis`（半选）想「把这一层都勾上」→ antd 送 `checked = true` →
   只移除 `chassis` 与祖先（本来就不在集合里）→ **集合毫无变化**，box 依然隐藏，
   父级依然半选 —— 就是「取消勾选后再勾选结构，结构没更新」。

修法：勾选分支补一条「删除所有后代 key」，与取消勾选分支的后代清理对称——一次操作
让被点 key 的整棵子树收敛到目标态（取消 = 子树全隐藏且只记父级；勾选 = 子树全显示）。
`minimizeHiddenKeys` 的不变式不受影响（清得更干净，仍是合法最小集）。

验证（先反向再正向）：把后代清理临时去掉后，新加的 3 例全红
（`designVisibility.test.ts` 2 例 + `DesignStructureNav.test.tsx` 1 例），恢复即全绿。
`designVisibility.test.ts` 17 → 20 例、`DesignStructureNav.test.tsx` 25 → 26 例、
设计域 309 例；`make check-fast` / `make test` 全绿；e2e 补「半选父节点一次点击 → 隐藏读数
归零 + 父级转全勾」。

## P5 修复记录（2026-02-18）

用户反馈「产品结构树勾选行为不正确，勾选时选中项和后面所有项都执行特定操作，应当只针对勾选项」。

P3 / P4 把隐藏集合收敛成「最小 key 集」并补了勾选分支的后代清理，但**勾选仍会波及兄弟**：
勾选分支直接删掉祖先 key，而祖先 key 的语义是「整棵子树隐藏」——一删就等于把目标项的
**所有兄弟**也一并点亮。现场（`difference` 分组下有 `box` / `cyl` 两个零件）：

1. 取消勾选分组 → 集合 = `{group}`，box 与 cyl 都隐藏；
2. 勾回 `box` → 移除祖先 `group` → 集合空 → **cyl 跟着一起显示**，
   用户看到的就是「勾选某一项，它后面所有项都跟着变了」。

修法：勾选分支改为**祖先逐级兄弟下沉**——沿目标路径逐层下潜，把每层「路径之外的兄弟」
标成隐藏，只留目标这一支可见。下沉需要知道「一个 key 的直接子 key 是谁」，这是纯字符串
推不出来的，因此 `applyVisibilityChange` 新增可选参数 `childKeysOf`，由侧栏从当前
`treeData` 派生并传入；缺省时退化为整体撤销祖先（旧行为，不抛错，便于非树调用方）。

验证（先反向再正向）：把兄弟下沉临时去掉后，`designVisibility.test.ts` 2 例与 e2e 全红，
且 e2e 报错点精确落在「cyl 应当未勾」；恢复即全绿。
`designVisibility.test.ts` 20 → 24 例（新增「兄弟下沉」子组 4 例）、
`DesignStructureNav.test.tsx` 26 → 27 例、设计域 314 例；
e2e `design-tree-viewport-linkage.spec.ts` 真机 2 passed
（注意 `data-hidden-nodes` 统计顶层 `node_index`，布尔分组下的兄弟零件共享同一顶层下标
（ADR 0103 §4#1），因此兄弟粒度只能在树的勾选态上断言）。
`make check-fast` / `make test` 全绿。

## P6 附：侧栏 `scrollTo` 警告的机制加固（2026-02-18）

控制台仍可见 `Seems `scrollTo` with `rc-virtual-list` reach the max limitation`
（`installHook.js:1` 前缀 = React DevTools 注入，说明报出环境是 dev 模式）。

读 `@rc-component/virtual-list/es/hooks/useScrollTo.js` 确认触发条件只有一条：
`index < 0`（key 不在 `data` 里）时 `needCollectHeight` 恒为真，逐帧重试到
`MAX_TIMES = 10` 即报警。而 `Tree.scrollTo({ key })` 内部正是
`data.findIndex(item => getKey(item) === key)`，`data` 是 rc-tree 的 `flattenNodes`。

P3 的做法是「先用 `visibleTreeKeys` 预判目标可见才滚」，但它只保证「按我们的
`expandedKeys` 该行**应当**可见」，并不保证 rc-tree 内部 `flattenNodes` 此刻已经
含该行；一旦查不到就是 `-1`，仍然掉进重试路径。

本次加固（机制层面更可靠，但**未能在本机复现原警告**，因此不声称已修好）：
新增 `visibleTreeRows`（与 `visibleTreeKeys` 同口径的前序有序列表），滚动参数由
`{ key }` 改为 `{ index }` —— 传 `index` 时 `useScrollTo` 直接用，不再走
`findIndex`，从机制上不可能命中 `index < 0` 那条重试分支。`visibleTreeKeys` 改为
`new Set(visibleTreeRows(...))`，两者口径由同一实现保证。

复现尝试（均未触发警告，记录以免后人重复）：40 个扁平零件深链末行、60 个扁平零件
深链末行、嵌套 module（3 实例 × 30 零件）深链末行、同一设计两次深链切换；
`{ key }` 与 `{ index }` 两种写法在上述场景下都无警告。dev 模式探针因
`playwright.dev.config.ts` 的 vite dev 由用例自托管（`start-dev-server.ts`），
探针无法直接连上 5175，未完成该路径的验证。

单测：`designOutline.test.ts` 31 → 35 例（`visibleTreeRows`：与 `visibleTreeKeys`
同口径 / 前序而非广度优先 / 未展开时 `indexOf` 为 -1 / 展开后下标可直接用作滚动参数）。

## P6 修复记录（2026-02-18）

用户反馈「勾选或取消勾选中间某项，其后所有项均被勾选或取消勾选了」。P3–P5 修的都是
**写侧**（隐藏集合语义、单次提交、兄弟下沉），这次落在**读侧**：侧栏 `checkedKeys` 的
派生递归用

```ts
const anyChildUnchecked = children.some(child => walk(child, selfUnchecked))
```

`Array.prototype.some` 命中**第一个**「有未勾项」的子树就立即返回 `true`，**它之后的兄弟
根本不会被 walk**。这些兄弟的 key 因此从来没被 push 进 `checkedKeys`，而 antd Tree 是受控
模式（`checkedKeys={{ checked, halfChecked }}`），没被列出的 key 就渲染成未勾选——视觉上
正是「取消勾选中间某一项，它后面所有项跟着一起取消勾选」。勾回去时同理（一半子树的勾选态
本来就没被算过，跟着祖先 key 的变化一起翻）。

修法：把 `some` 换成显式全遍历，判定结果与兄弟顺序无关：

```ts
let anyChildUnchecked = false
for (const child of children) {
  if (walk(child, selfUnchecked)) anyChildUnchecked = true
}
```

复现与验证（先反向再正向）：4 个同级零件（box / cyl / sphere / cone），只隐藏第 2 个
（`design-20-0-1`），旧实现下 `design-20-0-2` / `-3` 的 `ant-tree-checkbox-checked` 全部
消失；修复后只有 `-1` 未勾，`-0/-2/-3` 仍勾选。新用例回到旧实现即红
（`1 failed | 27 passed`），恢复即全绿，`DesignStructureNav.test.tsx` 27 → 28 例。

门禁：`make check-fast`、`make test`、`make check-frontend` 全绿。
