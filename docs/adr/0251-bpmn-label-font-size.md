# ADR 0251: 流程图（BPMN）标签字号可调（文档级 + 元素级，`cn:` 扩展属性承载）

Status: Accepted（2026-12-08 人工评审通过：口径 ①②③④ 确认、H112 / H113 登记；按 P0 → P1 → P2 实施）
Date: 2026-12-08
Related: `frontend/src/pages/documents/bpmn/BpmnEditor.tsx`、`frontend/src/pages/documents/bpmn/BpmnViewer.tsx`、`frontend/src/pages/documents/bpmn/bpmnDocument.ts`、`frontend/src/pages/documents/bpmn/CanvasControls.tsx`、`frontend/src/pages/public/PublicSharePage.tsx`、`src/cndb/plugins/documents/services/bpmn/validate.py`
上游：ADR 0212（BPMN 2.0 体裁 / 导出在浏览器侧出图）、ADR 0230（画布控制簇 D17 三行预算 / I1 单一缩放源 / I2 历史真相来自引擎 / I4 破坏性操作有守卫）、需求 0230
需求卡片: `docs/requirements/0251-bpmn-label-font-size.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」段落；ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用，不在仓库保留 `Superseded` / `Deprecated` 文档；编号不复用。
>
> 与 ADR 0230 的关系：本 ADR **不改** 0230 的 I1（缩放唯一源仍是 `canvas.viewbox().scale`）、I2（撤销 / 重做只经 `commandStack`）、D17（控制簇固定 3 行）与 D18（水印让位）。字号入口只是视图行里**多一格**，不新增行。
>
> 与 ADR 0212 的关系：体裁、校验、导出链路（`saveSVG()` 在浏览器侧出图）全部不变；本 ADR 只在 XML 里增加**带命名空间的扩展属性**，不触碰 `bpmn:` / `bpmndi:` 既有语义。

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」，不重新拆句：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「全局和局部都可以」 | 单一解析入口 `resolveLabelFontSize(element, docFontSize)`：元素 `cn:fontSize` → 文档 `cn:labelFontSize` → `DEFAULT_LABEL_FONT_SIZE = 14`；`clamp(8, 32)`；非数字 / 越界值忽略并降级到下一档（不抛错） |
| C2 | 「提供 UI 调整文字尺寸」 | 视图行加 `Aa` 按钮 → `BpmnFontSizePopover`（stepper 12–24 + 「应用到选中」+「清除选中」）；选中数 0 时后两项禁用且 tooltip 说明（I4） |
| C3 | 「2接受」 | 文档级写入 `bpmn:definitions@cn:labelFontSize`；**写入前** `ensureCnNamespace()` 补 `$attrs['xmlns:cn']`（否则 `moddle-xml` 导出会静默丢弃，见现状 #9） |
| C4 | 「全局和局部都可以」 | 元素级写入元素 `$attrs['cn:fontSize']`；清除 = `delete $attrs['cn:fontSize']`，不写 0 / -1 之类哨兵 |
| C5 | （三端一致） | 三个宿主共用 `installLabelFontModule(modeler)`（替换 `textRenderer` 服务 + 注册 `bpmnRenderer` 子类）；导出 `saveSVG()` 走同一渲染器，天然一致 |
| C6 | （历史可回退） | 字号写入走自定义命令 `cn.setLabelFontSize`（`commandStack.registerHandler`），`execute` 写 `$attrs` + 刷新相关元素，`revert` 反向；**不重建引擎**，撤销栈沿用（I2 / I3） |
| C7 | （不改变几何） | 只在文字上生效：`element.width/height` 与 DI `Bounds` 一律不动；不做自动扩框（卡片 C12） |
| C8 | 「3，14」 | `DEFAULT_LABEL_FONT_SIZE = 14` 单一常量；`createEmptyBpmn()` 空白模板写入 `cn:labelFontSize="14"`；存量无属性按 14 渲染，**不批量改写正文** |
| C9 | （只读边界） | `NavigatedViewer` 与匿名分享页只装渲染模块、不装命令与 UI；缺属性时同样回落 14 |
| C10 | （交互细节） | 多选一致 → 显示该值；不一致 → 显示「混合」且 stepper 空值；「应用到选中」对全部选中元素执行同一条命令 |
| C11 | （工程口径） | 零新增依赖：`bpmn-js/lib/draw/TextRenderer` 与 `bpmn-js/lib/draw/BpmnRenderer` 均为既有包内模块；两个新文件只进既有 lazy chunk（H31）；CSS 只加 `--cn-*` token（H25 / H29）；后端零改动 |
| C12 | （边界，不做） | 不做自动扩框 / 字体族 / 粗斜体 / 标准 `bpmndi:BPMNLabelStyle` / 个人阅读偏好 / 泳道与分组文字 |

## Context

现状逐条核对（以代码为准）。沿用卡片「现状影响面」的编号，逐条给结论：

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 引擎默认标签字号是常量 12（图形坐标系），**没有任何外部配置入口被使用** | `bpmn-js/lib/draw/TextRenderer.js:8`（`DEFAULT_FONT_SIZE = 12`）、`TextRenderer.js:162`（`$inject = ['config.textRenderer']`） | 12 × 缩放倍率才是屏幕字号；20+ 节点图 `fit-viewport` 后常 40%–60% → 屏幕 5–7px，中文基本不可读 | 确认（C1 / C8） |
| 2 | 换行是**按字号测量后切行**，不是 CSS 排版 | `diagram-js/lib/util/Text.js:136`（拼 font 串给 `measureText`）、`Text.js:385-420`（按测量结果生成 `tspan`），`Text.js:425`（`svgAttr(textElement, style)` 把字号写成**呈现属性**） | 纯 CSS 覆盖字号会赢过呈现属性，但**换行不重算** → 多行标签溢出 / 居中漂移；且 `saveSVG()` 序列化的是 DOM 属性 → 屏幕与导出不一致 | 确认（否决 CSS 方案，见 D1） |
| 3 | 两个宿主创建引擎时都没传渲染配置 | `frontend/src/pages/documents/bpmn/BpmnEditor.tsx:272`、`BpmnViewer.tsx:116` | 需要同一份「渲染模块 + 解析口径」注入，否则三端不一致 | 确认（C5） |
| 4 | 匿名分享复用只读查看器 | `frontend/src/pages/public/PublicSharePage.tsx:149`、`:16`（lazy import） | 三端一致性的第三端；分享页无编辑能力，只能按文档值渲染 | 确认（C5 / C9） |
| 5 | 控制簇固定 3 行，行数即高度预算 | `frontend/src/pages/documents/bpmn/CanvasControls.tsx:1-30`、ADR 0230 D17 | 字号入口必须落进「视图」行，不得新开行 | 确认（C2） |
| 6 | SVG / PNG 在浏览器侧出图 | `BpmnViewer.tsx:164`（`saveSVG()`）、ADR 0212 边界 2 | 导出与屏幕同源；只要渲染器一致就不会出现「导出无字号」 | 确认（C5） |
| 7 | 服务端只做安全与结构校验，不归一化正文 | `src/cndb/plugins/documents/services/bpmn/validate.py:114`（`validate_diagram`） | `cn:*` 不会被拒、不会被裁；**后端零改动**即可承载 | 确认（C11） |
| 8 | 未知属性经 `$attrs` 往返（本 ADR 已 spike 验证：模拟 import → 改值 → export，`cn:labelFontSize` / `cn:fontSize` 原样写出） | `moddle`（`$attrs` 读写）、`moddle-xml`（`ElementSerializer.parseNsAttributes`） | 载体可行；且值变化不依赖任何 bpmn-js 语义 | 确认（C3 / C4） |
| 9 | **`xmlns:cn` 未声明时导出会静默丢弃带前缀属性**（spike：`moddle.toXML` 只打一条 `no namespace uri given for prefix <cn>` 错误日志，属性消失；补上 `$attrs['xmlns:cn']` 后正常写出） | 同上（`ElementSerializer.nsAttributeName`） | 必须有 `ensureCnNamespace()` 单点，否则用户改完字号、保存成功、内容却没了（静默丢数据） | 新增（C3 的硬前提） |
| 10 | 自动排布按默认字号口径算尺寸 | `frontend/src/pages/documents/bpmn/bpmnAutoLayout.ts`（`layoutBpmn`） | 字号变大后节点框仍按 12 的度量排 → 已知边界，不做联动 | 确认（C7 / C12） |
| 11 | 前端单测无 canvas 测量能力（jsdom 无 `measureText` / `getBBox`），引擎在单测里是桩 | `BpmnEditor.test.tsx`、`BpmnViewer.test.tsx` 现有桩 | 换行正确性只能 e2e 断言；单测只验解析、载波、命令、接线与禁用态 | 确认（测试清单） |
| 12 | **`renderLabel` 是 `BpmnRenderer` 内部闭包，不是原型方法**，无法子类覆写；扩展点是注入替换 `textRenderer` 服务（`BpmnRenderer.$inject` 含 `textRenderer`，`BpmnRenderer.prototype.drawShape` 按 `_renderer(type)` 分派） | `bpmn-js/lib/draw/BpmnRenderer.js:1046`（`function renderLabel`）、`:2345`（`drawShape`）、`:2317`（`$inject`） | 施工方式定为「`textRenderer` 包装 + `bpmnRenderer` 子类提供当前元素上下文」，**不是**「覆写 renderLabel」 | 新增（D3） |

**核心缺陷（需求要补的）**：字号在 bpmn-js 里是**渲染期常量**，不是文档数据 —— 文档正文里没有任何地方能表达「这张图想用多大字」，所以既不能按图调，也不能被分享 / 导出 / 外部工具继承。

设计目标（不变量）：

- **I1 字号单一解析入口**：任何渲染路径（编辑 / 只读 / 分享 / 导出）取字号只能经 `resolveLabelFontSize()`，不得各自读 `$attrs` 或写死数值。
- **I2 历史真相不破**：字号变更只能经 `commandStack`（可撤销），不得直接改 `$attrs` 后绕过命令栈；也不得靠重建引擎实现（会清空撤销历史）。
- **I3 存盘可往返**：写入 `cn:*` 必须同时保证 `xmlns:cn` 已声明；读到非法值必须降级而不抛错；「设置 → 保存 → 重开」后字号一致。
- **I4 不静默失败**：不可用态（未选中 / 引擎未就绪）用 `disabled` + tooltip 说明原因；写不进去（引擎异常）必须报错而不是假装成功。
- **I5 体积与兼容不回归**：零新增依赖；两个新模块只进既有 lazy chunk（H31 / `bundle-budget` 基线按既有流程回填，不放宽）；`cn:*` 对不认识它的旧版本前端 / 外部工具只产生一条 `unknown attribute` 告警且原样保留。

> 跨需求长期生效的不变量须在 `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)（来源写 `ADR 0251 I#`，H27）。**已登记**：H112（字号单一解析入口，I1 + I2）、H113（扩展属性写入必带命名空间声明，I3）——2026-12-08 人工确认。

## Decision

### 1. 数据模型

无 DDL、无后端模型变化。字号存在 BPMN 正文里，是**文档数据**的一部分：

| 位置 | 属性 | 取值 | 缺省 |
|---|---|---|---|
| `bpmn:definitions` | `cn:labelFontSize` | 8–32 的整数（实际 UI 只出 12–24） | 14 |
| 任意流程元素（`bpmn:Task` / `bpmn:StartEvent` / `bpmn:SequenceFlow` / `bpmn:TextAnnotation` …） | `cn:fontSize` | 同上 | 继承文档级 |
| `bpmn:definitions` | `xmlns:cn` | `https://cndb.example/bpmn` | 只在需要时声明 |

命名空间常量的唯一来源：`CN_BPMN_NS`（`bpmnLabelFont.ts`）。

### 2. 判定算法（唯一入口）

```ts
export const DEFAULT_LABEL_FONT_SIZE = 14
export const LABEL_FONT_MIN = 8
export const LABEL_FONT_MAX = 32

/** @returns 最终字号；非法值降级到下一档，不抛错（I3） */
export function resolveLabelFontSize(
  element: { businessObject?: { $attrs?: Record<string, string> } } | undefined,
  documentFontSize: number,
): number
```

判定顺序：`element.$attrs['cn:fontSize']` → `documentFontSize` → `DEFAULT_LABEL_FONT_SIZE`，每档都过 `parseFontSize()`（整数、`LABEL_FONT_MIN..MAX`，否则丢弃）。必须复用该入口的调用点：渲染器包装（`createText` / `getDimensions` / `getDefaultStyle` / `getExternalStyle`）、Popover 回显、导出前的 `saveSVG()`（间接，经渲染器）。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| 全部 | 无。字号是正文内容，随既有 `PUT …/draft`、`…/submit`、`…/content` 与版本链一起流动 |

### 4. 边界与例外

1. **换行与溢出**：字号变大 → 同一 `box` 内换行更多，长标签可能溢出节点框或注释框（C7）。不自动扩框；帮助文案与 Popover 的说明里点明「字号只改文字，不改节点尺寸」。
2. **外部工具**：Camunda Modeler / bpmn.io 不认识 `cn:*`，导入时一条 `unknown attribute` 告警，**原样保存**；若外部工具重写并丢弃，字号回落 14（可见的降级，不损坏文件）。
3. **旧前端**：旧版本打开新文档同样只告警并保留属性；旧版本不提供字号 UI，也不会写坏（`$attrs` 原样输出）。
4. **只读态**：无写入口（C9）；只读态不因缺属性回落 12。
5. **文本注释（`bpmn:TextAnnotation`）** 的外部标签框由导入期 `getExternalStyle()` 测量，改字号后框不跟着长 → 允许文字溢出框外显示（不裁剪），并在帮助文档写明。
6. **非法值**：`cn:labelFontSize="abc"` / `"999"` 一律降级，不阻断打开流程图（I3）。

### 5. 迁移

无数据迁移。存量文档不重写（C8）；首次通过 UI 改字号时写入。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 纯函数 | `frontend/src/pages/documents/bpmn/bpmnLabelFont.ts`（新） | `CN_BPMN_NS` / `DEFAULT_LABEL_FONT_SIZE` / `parseFontSize` / `resolveLabelFontSize` / `readDocumentFontSize` / `ensureCnNamespace` / `setDocumentFontSize` / `setElementFontSize` / `installLabelFontModule(modeler, getDocumentFontSize)` / `registerFontSizeCommand(commandStack)` |
| 渲染 | `frontend/src/pages/documents/bpmn/bpmnLabelRenderer.ts`（新） | 包装 `bpmn-js/lib/draw/TextRenderer`（`createText` / `getDimensions` 合并字号，`getDefaultStyle` / `getExternalStyle` 反映文档级）+ 替换 `bpmnRenderer` 并在其上覆写 `drawShape` / `drawConnection`（进出设置「当前元素」上下文） |
| 宿主（编辑） | `bpmn/BpmnEditor.tsx` | 创建 `Modeler` 时 `additionalModules` 注入上述模块；注册 `cn.setLabelFontSize` 命令；`importXML` 后同步「文档级字号」到渲染器；`editorReady` 后暴露当前元素上下文给 Popover |
| 宿主（只读） | `bpmn/BpmnViewer.tsx` | 同上但**不注册命令 / 不装 UI**；`importXML` 后同步文档级字号 |
| UI | `bpmn/BpmnFontSizePopover.tsx`（新）、`bpmn/CanvasControls.tsx` | 视图行新增 1 格 `Aa` 按钮（`data-testid="bpmn-font-size"`）；Popover 内容：stepper（12–24）+「应用到选中」+「清除选中」+ 「混合」态；禁用态带说明 |
| 文案 | `pages/help/content/tutorials/documents.tsx` | 流程图一节补「字号（文档级 / 选中元素）」与「只改文字不改节点尺寸」 |

### 7. 测试清单

**判定层（单测，`bpmnLabelFont.test.ts`）**：默认 14 / 元素优先 / 文档级生效 / 非法值与越界夹取 / `ensureCnNamespace` 幂等 / 设置与清除后的属性终态 / 「无 `xmlns:cn` 时写入」被守卫拦住（反向用例：断言缺声明场景下属性不会静默丢失）。

**渲染接线（单测，桩引擎）**：两个宿主都注入了 `bpmnRenderer` + `textRenderer` 模块；只读态不注册命令、不渲染 `Aa`；Popover 的 1 选 / 多选一致 / 多选混合三种显示态与两条禁用态。

**命令层（单测）**：`execute` 后可撤销、`revert` 后属性回到原值；`commandStack.changed` 触发 dirty（保存按钮可用）。

**e2e（真实引擎，`document-bpmn-diagram.spec.ts`）**：打开流程图 → 文档级调到 18 → 画布 `<text>` 的 `font-size` 为 18 → 选中一个节点设 22 → 该节点 22、其它 18 → 撤销一次回到 18 → 保存后重开仍为 18/22 → 导出 SVG 含对应 `font-size`。**换行 / 溢出正确性只在这里验**（现状 #11）。

**回归**：既有 `BpmnEditor.test.tsx` / `BpmnViewer.test.tsx` / `DocumentEditorPage.bpmnView.test.tsx` 全绿；断言口径不放宽（H10）。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `bpmnLabelFont.ts` 纯函数（解析 / 载波 / 命名空间守卫）+ 单测；空白模板写入默认 14 | 低 |
| **P1** | 渲染模块（`textRenderer` 包装 + `bpmnRenderer` 子类）+ 两宿主接线 + 三端一致 e2e | 中（扩展点不在 `renderLabel`，需要按现状 #12 的路径实现并验证换行） |
| **P2** | 命令层（可撤销）+ `Aa` Popover + 选中态口径 + 帮助文案 | 中（I4 禁用态与「混合」态组合多） |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 总体路线 | **在正文里存字号（扩展属性）+ 自定义渲染模块**，编辑态可改、三端一致、导出同源 | 现状 #1 / #2 / #6：字号是渲染常量且换行由测量决定，只有「数据化 + 渲染器读数据」能同时满足可调、可保存、可导出 | ①**仅 CSS 覆盖**：不重算换行、导出与屏幕不一致（现状 #2）；②**只做缩放**：治不了「别人导出/打开也小」，用户要的是字号；③**重建引擎 + 传 `textRenderer.defaultStyle`**：实现最短但清空撤销栈且不持久化 | 全部 |
| D2 | 持久化载体 | **`cn:` 扩展属性**（用户已确认）：`definitions@cn:labelFontSize` + 元素 `cn:fontSize` | 现状 #8 已 spike：`$attrs` 往返稳定、值变化不依赖引擎语义；后端不归一化（#7） | **标准 `bpmndi:BPMNLabelStyle` + `dc:Font@size`**：`bpmn-moddle` 认识类型但 `bpmn-js/lib` **零处**引用（不渲染、不维护），元素级要为每个标签建一个 style 节点、且 DI 重写时引用可能被丢弃——语义最正但今天没人读，收益等于零还多一份体积 | `bpmnLabelFont.ts` |
| D3 | 渲染扩展点 | **替换 `textRenderer` 服务（包装引擎实现）+ 替换 `bpmnRenderer` 并在其上覆写 `drawShape` / `drawConnection` 提供「当前元素」上下文** | 现状 #12：`renderLabel` 是模块内闭包，不可覆写；`BpmnRenderer` 通过注入的 `textRenderer` 出文字，包装它才能改字号**并重新测量换行**；上下文只在同步绘制期间存在（`try/finally` 不泄漏） | ①**渲染后改 DOM 的 `font-size`**：不重算换行（现状 #2）；②**整份 fork `BpmnRenderer` 源码**：升级成本高（改为「构造引擎原实现后覆写两个方法」，不 fork 代码） | `bpmnLabelRenderer.ts` |
| D4 | 文档级变更如何生效 | **不重建引擎**：写 `$attrs` → 对相关元素 fire `element.changed` 触发重渲染 | 重建 `importXML` 会清空 `commandStack`（I2 不破）；`ChangeSupport` 在 `element.changed` 时重跑 `drawShape`，重渲染即重新测量 | 重建实例（丢撤销历史）；直接改 `textRenderer.getDefaultStyle()` 且不重渲染（已生成节点不重排） | `bpmnLabelFont.ts`、`bpmnLabelRenderer.ts` |
| D5 | 可撤销口径 | **文档级与元素级都走同一条自定义命令 `cn.setLabelFontSize`**（`scope: 'document' \| 'elements'`） | I2：撤销栈是唯一历史真相；「改字号不能撤销」会让 0230 的撤销按钮语义分叉 | 直接改属性不记命令（不能撤销、与 dirty 语义不一致） | `bpmnLabelFont.ts`、`BpmnEditor.tsx` |
| D6 | 默认值 | **14**（用户已确认 ③），单一常量；存量不批量改写，缺属性按 14 渲染 | 12 是英文短名的默认；中文 12px 本已偏小，再乘 fit 倍率不可读；批量改写存量正文会让「打开旧文档」产生无意义版本 diff | ①保持 12（用户报的就是小）；②批量迁移存量（版本链噪音） | `bpmnLabelFont.ts`、`bpmnDocument.ts` |
| D7 | 个人阅读偏好 | **不做**（用户已确认 ④） | 字号是文档属性，同一份文档在不同人屏幕上应一致；个人偏好会与文档值形成第二口径（I1 破） | localStorage 偏好：导出 / 分享不一致，且用户明确不要 | 无 |
| D8 | 只读态的写入口 | **不提供**，只按文档值渲染 | 只读查看器没有建模能力（`NavigatedViewer` 无 `commandStack` 写入面）；分享页匿名用户改不了别人的文档 | 只读态允许「本地字号」：会与 D7 冲突、并让「看到的就是存的」失效 | `BpmnViewer.tsx` |
| D9 | UI 位置 | **视图行加 1 格 `Aa` 按钮 + Popover** | ADR 0230 D17 三行预算；Popover 把 stepper 与两条批量动作收进浮层，行数不增 | 新开第 4 行 / 顶栏加控件（会挤掉页头或破 D17） | `CanvasControls.tsx`、`BpmnFontSizePopover.tsx` |
| D10 | 几何是否联动 | **不联动**（不改 `w/h`，不自动扩框） | bpmn-js 的盒子尺寸是 DI 数据，自动扩框等于重写布局，与「字号只是文字属性」冲突；0230 D3 的自动排布已覆盖「想重排」的诉求 | 按字号自动扩框：会静默改用户布局，且与自动排布职责重叠 | 无 |
| D11 | 非法 / 越界值 | **降级到下一档，不抛错、不阻断打开** | I3 / I4：外部工具可能写任意值，打开失败比字号不准严重得多 | 抛错 / 强制 14 并改写（静默改用户数据） | `bpmnLabelFont.ts` |
| D12 | 体积与基线 | 新模块只进既有 lazy chunk，`bundle-budget` 基线按既有流程**回填实测值**（不放宽阈值） | 0212 / 0230 的 H31 口径；两个模块复用包内已有的 `TextRenderer` / `BpmnRenderer`，新增字节数在个位数 KiB | 放宽预算 / 静态引入（破 H31） | `frontend/scripts/`（基线文件） |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：字号从「渲染器常量」变成「文档数据」——用户可调（全局 / 单元素）、分享与导出继承、外部工具至少不报错；同时补上了一条可复用的扩展属性通道（`cn:*` + `ensureCnNamespace`），后续做字体族 / 粗体等属性时不用再重新论证载体。
- **负向**：新增两个模块（包装 `textRenderer` + `bpmnRenderer` 子类），是本 ADR 唯一的技术复杂度来源；字号变大后节点框不跟随，长标签会换行更多甚至溢出；`cn:*` 是私有扩展，外部工具会忽略（有一条告警）。
- **风险与缓解**：
  - *扩展点随 bpmn-js 升级漂移*：`BpmnRenderer` 的内部闭包与 `$inject` 都是「use at your own risk」区。缓解：只依赖 `drawShape` / `drawConnection` 两个公开原型方法与 `textRenderer` 的四个公开方法，并加一条「模块面守卫」单测（缺任一方法即抛清晰错误，不静默降级）。
  - *静默丢属性*：`xmlns:cn` 忘声明会让保存"成功"但内容消失（现状 #9）。缓解：`ensureCnNamespace()` 单点 + 反向用例 + e2e 保存后重开断言。
  - *换行观感*：大字号下长标题换行位置与手工调整不一致。缓解：帮助文案说明；自动排布可重排。

## 行业对照

| 维度 | bpmn.io / Camunda Modeler | draw.io（diagrams.net） | Visio / Bizagi | 本设计 |
|---|---|---|---|---|
| 字号入口 | 无（只能缩放画布） | 有：全局默认样式 + 选中元素样式 | 有：元素级字体 | 有：文档级 + 元素级（D9） |
| 持久化 | — | 私有属性写进 `mxGraphModel` 的 style 串 | 私有格式 | 标准 BPMN XML + `cn:` 扩展属性（D2） |
| 导出 | — | 导出 SVG/PNG 含字号 | 原生格式 | 浏览器侧 `saveSVG()`，与屏幕同源（C5） |

说明：BPMN 生态的头部工具（bpmn.io / Camunda）**不提供**字号设置，因此本能力在「标准格式 + 私有扩展属性」这条路上没有可抄的先例，D1 / D2 的取舍按「可保存 + 三端一致 + 不破坏标准文件」自定。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| BPMN 体裁、校验、导出时机 | `content_type=bpmn`、`validate_diagram`、`saveSVG()` | 不变 | ADR 0212 |
| 缩放唯一源 | `canvas.viewbox().scale` | 不变；字号与缩放正交 | ADR 0230 I1 |
| 撤销 / 重做历史 | `commandStack` | 不变；字号变更**进入**命令栈 | ADR 0230 I2 |
| 控制簇行数预算 | `CanvasControls.tsx` 三行 | 不变；字号并入视图行 | ADR 0230 D17 |
| 水印让位 | `.cn-bpmn-edit-overlays` | 不变（Popover 向上展开，不压水印） | ADR 0230 D18 / D21 |
| 视图适配 | `bpmnCanvas.fitViewport()` | 不变；字号变化不触发自动适配 | ADR 0230 D22 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/pages/documents/bpmn/bpmnLabelFont.ts`、`frontend/src/pages/documents/bpmn/bpmnDocument.ts` | `frontend/src/pages/documents/bpmn/bpmnLabelFont.test.ts`、`frontend/src/pages/documents/bpmn/bpmnDocument.test.ts` | 未发布 |
| P1 | 已落地 | `frontend/src/pages/documents/bpmn/bpmnLabelRenderer.ts`、`frontend/src/pages/documents/bpmn/BpmnEditor.tsx`、`frontend/src/pages/documents/bpmn/BpmnViewer.tsx` | `frontend/src/pages/documents/bpmn/bpmnLabelRenderer.test.ts`、`frontend/src/pages/documents/bpmn/BpmnEditor.test.tsx`、`frontend/src/pages/documents/bpmn/BpmnViewer.test.tsx`、`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts` | 未发布 |
| P2 | 已落地 | `frontend/src/pages/documents/bpmn/BpmnFontSizePopover.tsx`、`frontend/src/pages/documents/bpmn/CanvasControls.tsx`、`frontend/src/pages/help/content/tutorials/documents.tsx` | `frontend/src/pages/documents/bpmn/BpmnFontSizePopover.test.tsx`、`frontend/src/pages/documents/bpmn/BpmnEditor.test.tsx` | 未发布 |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：P0–P2 全部落地，待人工确认是否转 `Implemented`
- 已完成：P0 纯函数层（`bpmnLabelFont.ts` 解析 / 载波 / 命名空间守卫 / 命令）+ 空白模板自带 `xmlns:cn` 与默认 14；P1 渲染层（`bpmnLabelRenderer.ts`：`textRenderer` 包装 + `bpmnRenderer` 子类）与两宿主接线（编辑态注册命令、只读态只装渲染模块）；P2 `Aa` 浮层面板 + `CanvasControls` 浮层插槽 + 帮助文案
- 下一步：无（三期落地）。后续若做字体族 / 粗体，复用同一条 `cn:*` 通道与 `ensureCnNamespace()`
- 已知坑：① `renderLabel` 不可覆写（现状 #12）；② `xmlns:cn` 忘声明 = 静默丢数据（现状 #9）；③ 换行只能 e2e 验（现状 #11）；④ 两宿主同一份模块，别各写一份解析；⑤ `bpmnRenderer` 工厂的 `$inject` 必须继承引擎实现（`args[5]` 才是 `textRenderer`）
- 最近一次全绿：`make check-fast` + `make go`（定向 555 passed；e2e 交 CI）@ 2026-12-11
