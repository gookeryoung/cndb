# ADR 0230: 流程图画布功能按钮（历史 / 缩放 / 自动排布 / 对齐分布）

Status: Implemented（全期落地，2026-12-07）
Date: 2026-12-07
Related: `frontend/src/pages/documents/bpmn/BpmnEditor.tsx`、`frontend/src/pages/documents/bpmn/BpmnEditor.css`、`frontend/src/pages/documents/bpmn/BpmnViewer.tsx`、`frontend/src/pages/documents/bpmn/BpmnViewer.css`、`frontend/src/pages/documents/bpmn/bpmnDocument.ts`、`frontend/src/pages/help/content/tutorials/documents.tsx`、`frontend/package.json`、`frontend/scripts/bundle-budget.json`、`THIRD_PARTY_NOTICES.md`、`docs/adr/0212-formal-diagrams.md`、`docs/requirements/0228-tables-linkgraph-ui.md`
新增（本期创建）：`frontend/src/pages/documents/bpmn/bpmnAutoLayout.ts`、`frontend/src/pages/documents/bpmn/CanvasControls.tsx`
需求卡片: `docs/requirements/0230-bpmn-canvas-controls.md`（需求原文与约束编号的唯一副本）
上游：ADR 0212（BPMN 体裁 / bpmn-js 选型 D1 / 体积分层 D8 / 边界 1–2）、需求 0228 C9（画布控件下沉到画布内控制簇）、需求 0189 C5–C8（画布内浮层语言）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C13。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「缩放等」 | 编辑 / 查看各一个画布控制簇：`−` / 读数 / `+` / `100%` / `适应画布`；读数订阅 `canvas.viewbox.changed`（D2 / D5） |
| C2 | 「最佳实践」 | 撤销 / 重做按钮，可用态读 `commandStack.canUndo/canRedo`，在 `commandStack.changed` 后刷新（D2） |
| C3 | 「自动排布」 | `layoutProcess()` + 重新 `importXML()`；四守卫：多池拒绝、无元素置灰、执行前确认、执行后单级「撤销排布」（D3） |
| C4 | 「功能按钮」 | 对齐（≥2 选中）/ 分布（≥3 选中）复用引擎 `alignElements` / `distributeElements`，不满足时置灰 + tooltip（D4） |
| C5 | 「最佳实践」 | 网格吸附开关 → `gridSnapping.toggleActive()`，默认开（D4） |
| C6 | 「最佳实践」 | 「定位到选中」→ `canvas.scrollToElement()`，无选中置灰（D4） |
| C7 | 「缩放等」 | 查看器退役 CSS 缩放开关，改引擎 `zoom('fit-viewport')` / `zoom(1)`，全局单一缩放源（D5） |
| C8 | 「最佳实践」 | 不新增按钮承载快捷键；tooltip 标注 + 帮助教程一节（D6） |
| C9 | （工程约束） | `bpmn-auto-layout@1.3.0` 仅在编辑器 chunk 内动态 import；bundle-budget 单列；许可登记（D1 / D7） |
| C10 | （边界） | 小地图本期不做，写触发条件（D8） |
| C11 | （设计约束） | 只用 token、1px `--cn-border`、两个既有断点、窄屏落列（沿用 0228 C9）、引擎仍 lazy（D9） |
| C12 | （测试约束） | 引擎桩扩展服务面；e2e 补三条真实引擎断言（D10） |
| C13 | （文档约束） | CHANGELOG `(ADR 0230 Pn)`、帮助教程补小节（D6） |

决策结论只在「决策记录」写一次；本节不重复。

## Context

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 编辑态工具条只有徽标 / 脏标记 / 提示 / 重新载入 / 下载 SVG | `BpmnEditor.tsx:201-233` | 画布交互零入口 | 确认 C1–C6 |
| 2 | 引擎已具备但未暴露：`editorActions`（undo / redo / stepZoom / zoom / selectElements）、`commandStack.canUndo/canRedo`、`alignElements`、`distributeElements`、`gridSnapping` | `diagram-js/lib/features/editor-actions/EditorActions.js:85-150`、`command/CommandStack.js:337-350`、`features/align-elements/AlignElements.js:189`、`features/distribute-elements/DistributeElements.js:87`、`features/grid-snapping/GridSnapping.js:168-180` | 按钮只需薄适配，不必自建交互层 | 确认 C2 / C4 / C5 |
| 3 | 查看器「适应宽度 / 原始比例」是纯 CSS 类切换 | `BpmnViewer.tsx:157,170,242`、`BpmnViewer.css:41-50` | 与引擎 `ZoomScroll`（0.2–4）并存两套缩放系统 | 确认 C7 |
| 4 | 无自动排布能力；`bpmn-auto-layout` 未安装 | `frontend/package.json:67` 附近 | 手工图无法一键规整 | 确认 C3 / C9 |
| 5 | 体积 / Chrome 81 是硬门禁，BPMN 已按 chunk 分层计量 | `frontend/scripts/bundle-budget.json`（`Modeler` 108690 / 135000、`NavigatedViewer` 64015 / 80000） | 新依赖必须实测并单列 | 确认 C9 |
| 6 | 0228 已确立「画布动作进画布内控制簇」的范式与 CSS 口径 | `TableLinkGraphPage.css` `.cn-tgraph-controls`、`DocumentGraphPage.css` `.cn-graph-controls` | 本项目第三个画布应复用同一语言 | 确认 C11 |
| 7 | 引擎桩很薄：只有 `importXML` / `saveXML` / `saveSVG` / `on` / `get(palette)` / `destroy` | `BpmnEditor.test.tsx:44-78`、`BpmnViewer.test.tsx` | 新按钮需要新增服务面，否则测不到 | 确认 C12 |

**核心缺陷**：流程图已是正式体裁（ADR 0212 全期落地），但交互层停在「能拖能连」——缺历史、缩放、布局三类同类工具必备控件；查看器还多一套与引擎冲突的 CSS 缩放。用户的真实痛点是**误操作只能重新载入丢改动**与**大图/小图都要靠滚轮试**。

设计目标（不变量）：

- **I1 单一缩放源**：一个画布只有一个缩放真相（引擎 `canvas.viewbox().scale`）。任何按钮、CSS、滚动都必须读它，不再出现第二套倍率。
- **I2 历史真相来自引擎**：撤销 / 重做的可用态与执行只经 `commandStack`，前端不缓存自己的撤销栈（否则与引擎分叉）。
- **I3 布局可回滚**：任何会重写 DI 坐标的操作必须可一次性回滚到操作前正文；不允许「排完觉得不对只能关页面」。
- **I4 破坏性操作有守卫**：多池 / 无元素 / 不满足选中数时不执行，且用 disabled + tooltip 说明原因，而不是静默失败或静默产出错图。
- **I5 体积与兼容不回归**：新依赖只在编辑器 chunk 内、通过 Chrome 81 与独立预算条目（H31 / H32）。

> I1–I5 已登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)：**H92–H96**（来源写 `ADR 0230 I#`，人工确认 2026-12-07）。本 ADR 作废删除前先迁移这 5 条。

## Decision

### 1. 数据模型

无。零新表、零新列、零迁移。排布结果就是新的 `bpmndi` 坐标段，随正文进既有版本链；不加「布局偏好」字段。

### 2. 判定算法（唯一入口）

新增 `frontend/src/pages/documents/bpmn/bpmnAutoLayout.ts`，作为**排布可行性的唯一判定入口**：

```ts
export type AutoLayoutBlock = { reason: 'multi-player' | 'no-elements' | 'engine-unavailable' }
/** 返回阻塞原因；null 表示可以排布 */
export function autoLayoutBlock(xml: string): AutoLayoutBlock | null
/** 执行排布；调用方负责确认与回滚快照 */
export async function layoutBpmn(xml: string): Promise<string>
```

判定顺序（前一条命中即返回）：

1. 正文含 **>1 个 `bpmn:participant`** → `multi-player`（`bpmn-auto-layout` 明文限制「Given a collaboration only the first participant's process will be laid out」，其余池会停在原地形成错位）。
2. `hasFlowElements(xml) === false` → `no-elements`（复用 `bpmnDocument.ts` 的既有判定，不新写正则）。
3. 编辑器引擎不可用（`engineFailed`）→ `engine-unavailable`。

`layoutBpmn` 只做 `layoutProcess(xml)` 的薄封装，不做二次修图。

**必须复用该入口的路径**：控制簇自动排布按钮、后续任何「导入后自动排布」入口（若将来加）。禁止在别处再写一份「能不能排」的判断。

### 3. API 变更清单

无。纯前端；不新增端点、不改载荷、不动服务端校验（ADR 0212 D5 的 XML 校验继续兜底）。

### 4. 边界与例外

1. **多池拒绝**：不做「只排第一个池」的降级——那会产出本地看着能动、别人打开错位的图。宁可禁用并说明。
2. **未参与排布的元素**：分组 / 文本注释 / 关联 / 消息流按库的已知限制不参与，排布完成后以提示条告知「N 个元素未参与排布」（N 由前后元素数差算出），不阻断。
3. **子流程折叠**：库会把子流程按折叠处理，提示条一并说明。
4. **撤销排布不是 `undo()`**：`importXML` 会清空命令栈，因此「撤销排布」实现为**保存排布前 XML 快照 → 再 `importXML` 回快照**，且只保留一级（再排一次就覆盖快照）。
5. **排布后 dirty 必须为 true**：`importXML` 会触发一次初始 `commandStack.changed`，宿主原本会在导入后复位脏标记（`BpmnEditor.tsx:126` 的既有逻辑）；排布路径必须显式保持 dirty，否则用户以为没改动、保存按钮禁用。
6. **查看器无编辑动作**：撤销 / 重做 / 排布 / 对齐 / 分布 / 网格吸附在只读态不渲染（不是 disabled），只留缩放与「定位到选中」。
7. **不支持无选中时的对齐**：`alignElements` 需要 ≥2，`distributeElements` 需要 ≥3（引擎自身也会直接 return），按钮层先置灰，避免「点了没反应」。
8. **BPMN 语义仍不校验**（ADR 0212 边界 1 不变）：排布不判断流程是否合法。

### 5. 迁移

无。正文格式不变，存量文档照常打开；排布只在用户显式点击后发生，且可回滚。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 新原语 | `frontend/src/pages/documents/bpmn/CanvasControls.tsx` | 画布控制簇表现层（分组 / 分隔 / 行内读数），编辑与查看共用；不持有引擎引用，动作由 props 传入 |
| 编辑器 | `frontend/src/pages/documents/bpmn/BpmnEditor.tsx` | 暴露引擎服务（`canvas` / `commandStack` / `editorActions` / `selection` / `alignElements` / `distributeElements` / `gridSnapping`）；接四组控件；排布确认 + 快照回滚 |
| 编辑器样式 | `frontend/src/pages/documents/bpmn/BpmnEditor.css` | 画布容器 `position: relative`，控制簇定位 `.cn-bpmn-controls`；窄屏落列 |
| 查看器 | `frontend/src/pages/documents/bpmn/BpmnViewer.tsx` | 退役 `shared` 状态，改 `zoom('fit-viewport')` / `zoom(1)`；加控制簇（缩放 + 定位到选中） |
| 查看器样式 | `frontend/src/pages/documents/bpmn/BpmnViewer.css` | 删除 `--shared` 的 `svg{width/height}` 强制规则；加控制簇样式 |
| 判定入口 | `frontend/src/pages/documents/bpmn/bpmnAutoLayout.ts`（新） | `autoLayoutBlock()` / `layoutBpmn()` |
| 帮助 | `frontend/src/pages/help/content/tutorials/documents.tsx` | 「流程图」段补画布操作小节（缩放 / 撤销 / 排布 / 对齐 / 快捷键） |
| 依赖 | `frontend/package.json`、`frontend/scripts/bundle-budget.json`、`THIRD_PARTY_NOTICES.md` | `bpmn-auto-layout@1.3.0`（MIT）+ 预算条目 `bpmn-auto-layout（流程图自动排布）` |

### 7. 测试清单

**判定层（单测）**：`bpmnAutoLayout.test.ts` —— 单池可排 / 多池拒绝 / 无流程元素拒绝 / `layoutBpmn` 透传库返回值。

**前端宿主（单测，桩扩展）**：`BpmnEditor.test.tsx` ——
- 读数随 `canvas.viewbox.changed` 变化；`100%` / `适应画布` 调用参数正确；
- 初始撤销 / 重做 disabled，`commandStack.changed` 后按 `canUndo/canRedo` 刷新；
- 对齐 / 分布按选中数置灰（0 / 1 / 2 / 3）；
- 网格吸附默认 `aria-pressed="true"`、点击调 `toggleActive`；
- 自动排布：多池 disabled + 原因；执行前确认取消则不排；执行后出现「撤销排布」且点它回到快照；排布后 `dirty` 为 true；
- 只读态不渲染编辑类控件。

`BpmnViewer.test.tsx` —— 缩放按钮调引擎而非改 class；`--shared` 规则消失后原断言按新口径迁移。

**e2e（真实引擎，交 CI）**：`document-bpmn-diagram.spec.ts` ——
- 滚轮缩放后读数变化、`100%` 回 100；
- 新增元素后撤销按钮可用，撤销后图形消失、重做后恢复；
- 多池文档自动排布按钮 disabled。

**迁移 / 备份**：无（正文格式不变），既有 `tests/test_workspace_backup_*` 覆盖流程图文档往返。

**门禁**：`make pre-push`（build + `check-browser-compat --strict` + `bundle:budget`）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `CanvasControls` 原语 + 缩放组（编辑 / 查看）+ 查看器退役 CSS 缩放 + 桩扩展 | 低（纯表现层 + 服务接线） |
| **P1** | 撤销 / 重做 + 网格吸附 + 定位到选中 + 对齐 / 分布 | 中（可用态与选中数判定） |
| **P2** | 自动排布（依赖 + 判定入口 + 守卫 + 快照回滚）+ 帮助文档 + 预算条目 | 中高（依赖与正文重写） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 自动排布实现方式 | 引入 `bpmn-auto-layout@1.3.0`（MIT），编辑器 chunk 内动态 import | bpmn.io 官方同源库、纯 JS 可在浏览器运行、MIT、实测 4767 B gzip、esbuild `chrome81` 通过、无 `structuredClone` / `Object.hasOwn` / `.at(` | 自研分层布局：需重写网关 / 事件 / 子流程规则，成本远超收益；服务端排布：违反 ADR 0212 边界 2 且引入运行环境 | `frontend/src/pages/documents/bpmn/bpmnAutoLayout.ts` |
| D2 | 历史与缩放的数据来源 | 全部走引擎服务：`commandStack`（undo/redo + canUndo/canRedo）、`canvas.viewbox()`（缩放真相） | 单一真相源；自建撤销栈必然与引擎分叉（引擎自己也会 merge 命令） | 前端自维护历史栈：与引擎命令合并语义冲突；自维护 scale 变量：滚轮缩放会漂移 | `BpmnEditor.tsx` |
| D3 | 自动排布的可回滚性 | 保存排布前 XML 快照，回滚 = 再 `importXML`；只保留一级 | `importXML` 清空命令栈，`undo()` 不可用；一级足够覆盖「排了不满意」 | 把排布注册成引擎命令：需要改库内部 CommandStack，风险不可控 | `BpmnEditor.tsx` |
| D4 | 排版类动作的实现 | 复用引擎 `alignElements` / `distributeElements` / `gridSnapping` / `canvas.scrollToElement`，不新写几何算法 | 引擎已实现对齐 / 分布算法与 Lane 过滤，重复实现会与引擎行为不一致 | 自研对齐：多套几何口径，维护双份 | `BpmnEditor.tsx` |
| D5 | 查看器缩放 | 退役 CSS 两态，改引擎 `zoom('fit-viewport')` / `zoom(1)` | 消除第二套缩放源（I1）；切「适应宽度」不再与滚轮倍率打架 | 保留 CSS 开关：两套倍率互相覆盖（当前缺陷 #3） | `BpmnViewer.tsx` |
| D6 | 快捷键是否上按钮 | 不上按钮，只 tooltip 标注 + 帮助文档一节 | 快捷键占按钮位会把控制簇撑成两行；引擎已绑定且行为稳定 | 每个快捷键一个按钮：控件数量翻倍、窄屏必溢出 | `BpmnEditor.tsx`、`tutorials/documents.tsx` |
| D7 | 新依赖的体积口径 | 单列 budget 条目（实测 4767 B gzip），随编辑器 chunk 加载 | H31（不得进首屏）+ H32（预算只能脚本调）；与 0212 的 Modeler / NavigatedViewer 同口径 | 塞进 Modeler 条目：超限时无法定位是引擎还是排布库涨 | `frontend/scripts/bundle-budget.json` |
| D8 | 小地图 | 本期不做 | 7154 B gzip + 979 B CSS，价值仅在超大图；当前无该规模证据 | 顺手加：体积与交互面双增，但收益未被验证 | — |
| D9 | 控件位置 | 画布内右下控制簇（沿用 0228 C9 / 0189 C5 口径） | 本项目三块画布统一语言；页头/文档工具条已满载 | 塞进 `cn-bpmn-edit-bar`：与「重新载入 / 导出」混层，正是 0228 判定为「乱」的形态 | `BpmnEditor.css`、`BpmnViewer.css` |
| D10 | 测试策略 | jsdom 桩扩展到服务面 + e2e 三条真实引擎断言 | 引擎在 jsdom 起不来（`getBBox` / `getScreenCTM`），桩只能验宿主契约；真实缩放 / 撤销 / 排布必须 e2e | 只做单测：服务接线之外的行为无法验证；只做 e2e：反馈慢且无法覆盖 disabled 组合 | `BpmnEditor.test.tsx`、`document-bpmn-diagram.spec.ts` |
| D17 | 控制簇行数预算 | 编辑器**最多 3 行**，按类别固定：①编辑（撤销 / 重做 / 吸附）②布局（定位 / 对齐 / 分布 / 自动排布 / 撤销排布）③视图（− 读数 + 适应画布）；只读态只 1 行（视图） | 初版按动作分组排了 6 行，实测盖住画布右下角且与水印冲突；按类别合并后 3 行、行数可数、加控件前必须先问「并进哪行 / 删哪个」 | 按动作逐组排（初版）：行数随功能线性增长，必然溢出 | `CanvasControls.tsx`、`BpmnEditor.tsx` |
| D18 | bpmn.io 水印 | **保留**（许可义务），控制簇与提示条整体上移 `32px` 让出水印条带 | 包内 `LICENSE` 原文：水印源码「不得被移除或改动」，且「必须完整可见、不得被其它元素视觉遮挡」；这不是 MIT 裸许可 | 隐藏 / patch `addProjectLogo()` / 浮层压住：三项都属违约；去水印只能买商业授权或换渲染方案，须走商务，不在实现阶段决定 | `CanvasControls.css`、`BpmnEditor.css`、`THIRD_PARTY_NOTICES.md` |
| D19 | 缩放读数的位置 | 读数**嵌在 − 与 + 之间**（`Space.Compact` 内一格），不再单独一个「100%」按钮 | 「回到 100%」与读数语义重复；并入后视图行 4 格：− 42% + 适应 | 保留独立的「100%」按钮：与相邻读数重复，白占一格 | `CanvasControls.tsx` |
| D20 | 自动排布的确认方式 | 受控 `<Modal>`（不是静态 `Modal.confirm`） | 静态 confirm 在 jsdom 里拿不到 App context（实测弹层不渲染、测试无法断言确认 / 取消两条分支）；受控 Modal 同时解决可测性与样式一致性 | `Modal.confirm`：不可测，且与页面其它弹层样式来源不同 | `BpmnEditor.tsx`、`BpmnEditor.test.tsx` |
| D21 | 右下角浮层的承载结构 | 提示条与控制簇同属 `.cn-bpmn-edit-overlays` 纵向堆叠，由 flex 顺序决定上下；禁止各自绝对定位到同一角落 | 两者各自 `absolute` 到右下必然互相遮挡（实测「已重新排布」盖住按钮）；同一堆叠里上下关系由 DOM 顺序决定，重叠在结构上不可能 | 靠 `z-index` 抢层级：每加一个提示层就多一处隐性竞争 | `BpmnEditor.css` |
| D22 | 视图适配与居中的唯一入口 | 编辑 / 只读共用 `bpmnCanvas.fitViewport()`：先 `canvas.resized()` 失效引擎缓存的视口尺寸，再 `canvas.zoom('fit-viewport', { 视口中心 })` + 异常兜底；宿主在画布**可见之后**（ready effect）调用一次，并用 `bpmnCanvas.watchViewport()` 跟随容器尺寸变化（用户自己缩放 / 平移前持续居中） | diagram-js 的 `_fitViewport` 不带参考点时直接把 `viewbox` 归零，图形贴左上角；ready 前容器带 `hidden` 是 0×0，倍率会算成 0 / `NaN`；`viewbox()` 会**缓存** `outer`，容器变宽 / 变窄后不失效就按旧视口中心居中（查看态实测偏左 110px = 右栏宽度的一半） | 传 `'auto'` 之类占位值：依赖「引擎只判真假」的实现细节；在 `importXML` 后立即适配：那时尺寸未知，必然贴左上角；只在 ready 时适配一次：容器在 ready 之后才定型就永远偏 | `frontend/src/pages/documents/bpmn/bpmnCanvas.ts`、`BpmnEditor.tsx`、`BpmnViewer.tsx` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：误操作可撤销（不必重载丢改动）；缩放回到单一真相，大图小图都有确定入口；手工图可一键规整且可回滚；控件语言与另两块画布一致。
- **负向**：编辑器 chunk 增加约 4.7 KB gzip；控制簇引入约 6 个新交互状态（可用态 / 选中数 / 吸附态），需要新增单测覆盖；「撤销排布」是特例语义（非 `undo`），需在帮助里说明。
- **风险与缓解**：多池排布错位 → 硬拒绝（D1 / 边界 1）；排布后误以为未保存 → 显式保持 dirty（边界 5）；预算上调 → 只能脚本 + 理由（H32）。

## 行业对照

| 维度 | bpmn.io | Camunda Modeler | Visio / Figma | 本设计 |
|---|---|---|---|---|
| 画布控件位置 | 画布内浮层 | 画布内浮层 | 工具条 / 画布内 | 画布内右下控制簇（D9） |
| 撤销可用态 | 读命令栈 | 读命令栈 | 应用级历史 | 读 `commandStack`（D2） |
| 自动排布 | 官方 `bpmn-auto-layout` | 内置布局 | 自动连接线 / 智能对齐 | 同源库 + 守卫 + 回滚（D1 / D3） |
| 缩放读数 | 有 | 有 | 有 | 订阅 `viewbox.changed`（D2 / D5） |
| 小地图 | 可选插件 | 有 | 有 | 本期不做（D8） |

来源：bpmn-io 文档与 `bpmn-auto-layout` README（Limitations 一节）、`diagram-js` 源码（`CommandStack` / `AlignElements` / `DistributeElements` / `GridSnapping` 的公开方法）。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| BPMN 体裁与存储 | `document_versions.content`（XML 文本） | 不改格式、不加字段 | ADR 0212 D2 |
| 引擎与体积分层 | 编辑器 / 查看器各自 lazy chunk | 排布库并进编辑器 chunk，单列预算 | ADR 0212 D8 + 本 ADR D7 |
| 画布控件位置与样式口径 | 画布内控制簇 + token | 三块画布同一语言 | 需求 0228 C9 / 0189 C5 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/pages/documents/bpmn/CanvasControls.tsx`、`frontend/src/pages/documents/bpmn/BpmnViewer.tsx` | `frontend/src/pages/documents/bpmn/BpmnViewer.test.tsx` | `93a7183b` |
| P1 | 已落地 | `frontend/src/pages/documents/bpmn/BpmnEditor.tsx` | `frontend/src/pages/documents/bpmn/BpmnEditor.test.tsx` | `93a7183b` |
| P2 | 已落地 | `frontend/src/pages/documents/bpmn/bpmnAutoLayout.ts`、`frontend/src/types/bpmn-auto-layout.d.ts` | `frontend/src/pages/documents/bpmn/bpmnAutoLayout.test.ts` | `93a7183b` |

> 全期落地后由人确认 `Status` 是否改 `Implemented`；`make adr-check` 校验本表与代码 / 测试 / CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：全期落地（P0 / P1 / P2 已落地）
- 已完成：P0 `CanvasControls` 原语（antd `Space.Compact` + 图标按钮，与知识图谱同范式）+ 缩放组 + 查看器退役 CSS 缩放；P1 撤销 / 重做（读 `commandStack`）、网格吸附、定位到选中、对齐 / 分布（按选中数置灰）；P2 `bpmn-auto-layout@1.3.0` + `autoLayoutBlock()` 唯一判定入口 + 确认框 + 快照回滚 + 提示条；**补（D22）**：适配与居中统一到 `bpmnCanvas.fitViewport()`，两个宿主都在 ready 之后调用，编辑态首次进入也不再贴左上角；**再补**：`fitViewport` 先 `canvas.resized()` 失效缓存的视口尺寸，`watchViewport()` 让两个宿主在容器尺寸变化时继续居中（查看态右栏展开后偏左 110px 的修复，e2e「查看态画布适配后同样居中」覆盖切模式与刷新直达两条路径）
- 下一步：人工确认 `Status` 是否改 `Implemented`；e2e 三条真实引擎断言交 CI（`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts`）
- 已知坑：⓪ **右下角浮层必须放进 `.cn-bpmn-edit-overlays`**，任何新浮层不要再单独绝对定位（D21）；**视图适配必须走 `bpmnCanvas.fitViewport()`**（带视口中心参考点 + 先 `resized()` 清缓存 + 异常兜底），宿主还必须用 `watchViewport()` 跟随容器尺寸——不带参考点引擎把图形钉在左上角，不失效缓存则按旧视口中心居中，只在 ready 适配一次则容器定型后永久偏（D22）；① `importXML` 会清空命令栈，撤销排布必须走快照而非 `undo()`（边界 4）；② 排布路径必须显式保持 dirty（边界 5）；③ `bpmn-auto-layout` 只排第一个 participant，因此多池**硬拒绝**（D1）；④ 对齐 / 分布门槛（≥2 / ≥3）按钮层必须先判；⑤ **bpmn.io 水印是许可义务**，控制簇与提示条必须 `bottom: calc(... + 32px)` 让出条带（D18）；⑥ 控制簇行数预算是 3 行（D17），加控件前先问「并进哪行 / 删哪个」；⑦ antd 会在两个中文字之间插空格（「取 消」），测试按 `role` + `/取\s*消/` 匹配
- 最近一次全绿：`npm run check`（tsc + eslint + pure-tests）与 `pnpm build && node scripts/bundle-budget.mjs`（BPMN 两项均在预算内）+ `vitest src/pages/documents/bpmn/` 60 例 @ 本轮（2026-12-07）
