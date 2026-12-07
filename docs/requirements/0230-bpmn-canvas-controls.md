# 需求卡片：流程图（BPMN）画布功能按钮（自动排布 / 缩放 / 撤销等）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0230
- 分级：**S2**（新增运行时依赖 + 重写文档正文的坐标段，存在实质方案分叉；须 ADR 评审）
- 来源 / 提出人：用户（会话 2026-12-07）
- 日期：2026-12-07
- 关联 ADR：`docs/adr/0230-bpmn-canvas-controls.md`（Proposed，等评审）
- 关联前序：`docs/adr/0212-formal-diagrams.md`（BPMN 体裁、引擎选型 D1 / 体积 D8、只读查看器与编辑器分层）、`docs/requirements/0228-tables-linkgraph-ui.md` C9（画布控件下沉到画布内控制簇的既有口径）、`docs/adr/0189`（图谱三层版式）
- 状态：**Proposed（等 ADR 评审）**

## 需求原句（逐字）

> 针对流程图设计功能按钮，如自动排布、缩放等，请结合最佳实践给出方案。

**口径澄清**：对象是**流程图（BPMN 2.0）编辑态与只读态的交互按钮**，不含 Mermaid 代码块（那是纯文本渲染，无画布）。「自动排布」「缩放」是举例，不是穷举；按钮集合按同类工具（bpmn.io / Camunda Modeler / Visio / Figma）的最佳实践补齐。

## 现状核实（非推测）

| # | 现象 | 位置 | 影响 |
|---|---|---|---|
| 1 | 编辑态工具条只有「流程图徽标 / 脏标记 / 提示 / 重新载入 / 下载 SVG」，**没有任何画布交互按钮** | `frontend/src/pages/documents/bpmn/BpmnEditor.tsx:201-233` | 用户只能靠鼠标滚轮与键盘快捷键，发现性差 |
| 2 | **没有撤销 / 重做入口**（引擎 `commandStack` 已具备 `canUndo/canRedo`，键盘 `Ctrl+Z` 可用，但无按钮、无可用态反馈） | 同上；`diagram-js/.../CommandStack.js:337,344` | 建模工具最基础的纠错手段不可见，误操作只能靠重新载入丢改动 |
| 3 | **没有缩放按钮与读数** | 同上 | 只能滚轮；无法「一键回 100%」「一键适应画布」 |
| 4 | 查看器用纯 CSS 开关「适应宽度 / 原始比例」（切 `cn-bpmn-view-canvas--shared` 类），与引擎自带滚轮缩放（`ZoomScroll`，range 0.2–4）**并存两套缩放系统** | `BpmnViewer.tsx:157,170,242`、`BpmnViewer.css:41-50` | 两套缩放互相覆盖，同一画布两个倍率来源 —— 与 0228 在关联图上判定为「乱」的形态相同 |
| 5 | 查看器无缩放读数、无 100% / 适应画布 | 同上 | 大图只能靠 CSS 撑满或横滚 |
| 6 | 引擎的 `alignElements`（≥2 选中）/ `distributeElements`（≥3 选中）只在右键菜单里，无工具条入口 | `bpmn-js/lib/features/editor-actions/BpmnEditorActions.js:107-141` | 常用排版动作藏得深 |
| 7 | 无自动排布能力；`bpmn-auto-layout` 未安装 | `frontend/package.json` | 手工拖出的图无法一键规整 |
| 8 | 无小地图 | — | 大图定位只能靠缩放 |

**核心缺陷**：流程图已经是正式体裁（ADR 0212），但交互层停在「能拖能连」，缺少同类工具必备的**历史 / 缩放 / 布局**三类画布控件；查看器还多了一套与引擎冲突的 CSS 缩放。

## 最佳实践对照（选型依据）

| 实践 | 参照 | 本方案取值 |
|---|---|---|
| 画布控件浮在画布内、按语义分组，不塞页头 / 文档工具条 | 0189 C5、0228 C9（本项目已确立的口径） | 画布右下控制簇，四组：历史 / 缩放 / 布局 / 视图 |
| 撤销 / 重做是建模工具第一公民，disabled 态必须真实 | bpmn.io、Camunda Modeler、Visio、Figma | 组 1，读 `commandStack.canUndo/canRedo` 实时置灰 |
| 缩放读数必须跟随滚轮（不能只跟按钮） | Figma、Camunda | 订阅 `canvas.viewbox.changed`，不自己维护 scale 变量 |
| 缩放步进复用引擎自带步长，不自造映射表 | bpmn.io | `editorActions.trigger('stepZoom', { value: ±1 })` |
| 「100%」与「适应画布」是两条独立语义 | 全部工具 | `canvas.zoom(1)` / `canvas.zoom('fit-viewport')` |
| 自动排布要可撤销、要有前置守卫 | Camunda（命令栈可撤销） | 单级「撤销排布」+ 多池 / 不支持元素硬守卫 |
| 对齐 / 分布按选中数置灰并说明原因 | Figma、Visio | ≥2 / ≥3，tooltip 写明「先选 2 个以上元素」 |
| 小地图只对超大图有价值，默认不装 | bpmn.io 官方也默认不装 | **本期不做**，给触发条件 |
| 键盘快捷键不占按钮位，但要可发现 | 全部工具 | 不新增按钮，补 tooltip 与帮助文档 |

## 可实施约束（C1..Cn）

| # | 需求片段 | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「缩放等」 | 编辑态与查看态各有一套**画布控制簇**（浮在画布内右下角，语义顺序一致）：`−` / 读数 / `+` / `100%` / `适应画布`。读数订阅 `canvas.viewbox.changed`，取 `round(scale * 100)`，滚轮缩放同样刷新 | `frontend/src/pages/documents/bpmn/BpmnEditor.tsx`、`BpmnViewer.tsx`、两个 `.css` | 单测：桩触发 `canvas.viewbox.changed` → 读数变化；`100%` 调 `canvas.zoom(1)`；`适应画布` 调 `canvas.zoom('fit-viewport')` |
| C2 | 「最佳实践」 | 编辑态新增**撤销 / 重做**：调 `commandStack.undo()/redo()`，disabled 跟随 `canUndo/canRedo`，并在 `commandStack.changed` 后同步可用态（不能只靠 dirty 标记） | `BpmnEditor.tsx` | 单测：初始两者 disabled；`emitChange` 后撤销可用；点撤销后重做可用 |
| C3 | 「自动排布」 | 编辑态新增**自动排布**：`layoutProcess(xml)` → `importXML(layouted)`。四条守卫：① **参与者 >1（多池协作）直接拒绝**（该库只排第一个 participant，其余池会失位）；② 无流程元素时按钮置灰；③ 执行前弹确认（说明会按语义重排、手工布局丢失）；④ 执行后给一次性「撤销排布」（回滚到排布前 XML，因为 re-import 会清空引擎命令栈，无法走 `undo()`） | `BpmnEditor.tsx`、新增 `bpmnAutoLayout.ts` | 单测：多池 → 按钮 disabled 且 tooltip 说明；执行后出现「撤销排布」；点它回到排布前 XML；确认框取消则不调 `layoutProcess` |
| C4 | 「功能按钮」 | 编辑态新增**对齐 / 分布**：复用引擎 `alignElements.trigger(els, type)` / `distributeElements.trigger(els, type)`；对齐需 ≥2 选中、分布需 ≥3 选中，不满足时置灰并给 tooltip 原因；只对非 `bpmn:Lane` 元素生效（沿用引擎自身过滤） | `BpmnEditor.tsx` | 单测：0/1/2 选中时对齐按钮 disabled、3 选中时分布可用；点对齐调 `alignElements.trigger` 且 type 正确 |
| C5 | 「最佳实践」 | 编辑态新增**网格吸附**开关，调 `gridSnapping.toggleActive()`，`aria-pressed` 反映 `isActive()`，默认开（引擎默认） | `BpmnEditor.tsx` | 单测：默认 `aria-pressed="true"`；点击调用 `toggleActive` 并翻转 |
| C6 | 「最佳实践」 | 新增**定位到选中**：`canvas.scrollToElement(el)`；无选中时置灰。查看器在有选中时提供同名入口 | 两个 tsx | 单测：无选中 disabled；选中后调用 `scrollToElement` |
| C7 | 「缩放等」 | 查看器**退役 CSS 缩放开关**（`cn-bpmn-view-canvas--shared` 两态）：改为引擎 `zoom('fit-viewport')`（默认）/ `zoom(1)`；`bpmn-fit` testid 语义保留为「适应/100% 切换」，`svg{width/height}` 强制规则删除 | `BpmnViewer.tsx`、`BpmnViewer.css` | 单测：改断言引擎调用而非 class；`BpmnViewer.css` 不再有 `--shared` 规则 |
| C8 | 「最佳实践」 | 不新增按钮承载快捷键，但 tooltip 标注：撤销 `Ctrl+Z`、重做 `Ctrl+Y`、缩放 `Ctrl+±`、复位 `Ctrl+0`、查找 `Ctrl+F`、工具 `H/L/S/C`；帮助教程补一节「流程图画布操作」 | `BpmnEditor.tsx`、`BpmnViewer.tsx`、`frontend/src/pages/help/content/tutorials/documents.tsx` | 人工复核文案；`make check-docs` |
| C9 | （工程约束）依赖与体积 | 新增依赖 `bpmn-auto-layout@1.3.0`（MIT），**只在编辑器 chunk 内** `await import()`；`bundle-budget` 新增独立条目（实测 14486 B raw / **4767 B gzip**，esbuild `--target=chrome81` 通过、无 `structuredClone` / `Object.hasOwn` / `.at(` 命中）；`THIRD_PARTY_NOTICES.md` 登记；预算只能经 `--set-budget --only` + `--reason` 调整（H32） | `frontend/package.json`、`frontend/scripts/bundle-budget.json`、`THIRD_PARTY_NOTICES.md` | `make pre-push`（build + compat --strict + bundle:budget）绿 |
| C10 | （边界） | **小地图本期不做**（`diagram-js-minimap` 实测 7154 B gzip / 979 B CSS，价值随图规模增长）。触发条件：单图 >80 个元素，或用户明确提出 → 另立卡片 | — | 本卡「非目标」记录，实施期不加依赖 |
| C11 | （设计约束） | 控制簇样式只用 `--cn-*` token；静态边界 1px 且只走 `--cn-border`（H25）；间距 / 字号 / 圆角不写裸值（H29）；断点只 `767.98px` / `575.98px`，窄屏控制簇落列到画布下方（沿用 0228 C9）；引擎样式仍随既有 chunk（H31 不破） | 两个 `.css` | `tokens.test.ts`、`check-browser-compat --strict` |
| C12 | （测试约束） | 同轮补：`BpmnEditor.test.tsx` / `BpmnViewer.test.tsx` 的引擎桩扩展 `canvas` / `commandStack` / `editorActions` / `gridSnapping` 服务（当前桩只有 `importXML` / `saveXML` / `saveSVG` / `on` / `get` / `destroy`）；`document-bpmn-diagram.spec.ts` 增加「缩放读数随滚轮」「撤销可用态」「多池时自动排布禁用」三条真实引擎断言；不放宽任何既有断言 | 测试文件 | `make go`、e2e 交 CI |
| C13 | （文档约束） | CHANGELOG 条目（落地时 `make changelog-add`，引用 `(ADR 0230 Pn)`）；帮助教程「流程图」补画布操作小节；`CONTEXT.md` 若无新术语则不动 | 文档 | `make check-docs` |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 非目标（本期不做）

- **小地图**（C10，见触发条件）。
- **布局方向（LR / TB）切换**：`bpmn-auto-layout` 不支持方向参数，自研布局引擎不在本期范围。
- **服务端排布 / 服务端渲染**：沿用 ADR 0212 边界 2（SVG 前端出图，服务端不做渲染服务），排布同样在浏览器侧完成。
- **BPMN 语义校验 / 执行引擎**（ADR 0212 边界 1 不变）。
- **布局持久化到文档字段**：排布结果就是新的 DI 坐标，随正文落版本链，不加新字段。
- Mermaid 代码块：无画布，不涉及。

## 卡点

- [x] 每条需求句都有 C 编号约束（C1..C13，无遗漏、无「待定」）
- [x] 非目标与触发条件写明
- [x] 体积 / 兼容实测数据（`bpmn-auto-layout` 4767 B gzip、无 Chrome 81 禁则）
- [ ] ADR 0230 评审通过（S2 卡点，H5）
