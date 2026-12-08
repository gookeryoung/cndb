# 需求卡片：流程图（BPMN）标签字号可调（文档级 + 元素级）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0251（**S2**：改变存盘契约——BPMN XML 内新增 `cn:` 扩展属性；跨编辑器 / 只读查看 / 匿名分享三端渲染）
- 来源 / 提出人：用户（会话 2026-12-08）
- 日期：2026-12-08
- 关联 ADR：[ADR 0251](../adr/0251-bpmn-label-font-size.md)（S2，评审通过后实施）
- 上游：ADR 0212（正式流程图 BPMN 2.0 体裁）、ADR 0230（画布控制簇 / D17 三行预算 / I1 单一缩放源 / I2 历史真相）、需求 0230

## 需求原句（逐字）

> BPMN图，文字尺寸是否太小，能否提供UI调整文字尺寸（全局和局部都可以），请分析。

需求方对分析结论的四条澄清（逐字）：

> 1一起；2接受；3，14；4不要额外

对应口径：

| # | 澄清项 | 结论 |
|---|---|---|
| ① | 粒度 | **一起做**：文档级（全部标签）+ 元素级（单个元素）同一期落地 |
| ② | 持久化载体 | **接受 `cn:` 扩展属性**（不用标准 `bpmndi:BPMNLabelStyle`） |
| ③ | 默认字号 | **14**（新文档写入；存量无该属性时同样按 14 渲染） |
| ④ | 个人阅读偏好（localStorage，不改文档） | **不做**，字号只有一个来源：文档正文 |

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「全局和局部都可以」 | 编辑态提供两级字号：**文档级**（作用于全部标签）与**元素级**（作用于当前选中元素）；解析优先级 = 元素级 → 文档级 → 默认 14，唯一入口 `resolveLabelFontSize()` | `bpmn/bpmnLabelFont.ts`（新）、`bpmn/bpmnLabelRenderer.ts`（新） | 单测：三档优先级、越界夹取（8–32）、非法值忽略 |
| C2 | 「提供 UI 调整文字尺寸」 | 入口是画布控制簇**视图行**加一个 `Aa` 图标按钮 → Popover（不新增第 4 行，遵守 ADR 0230 D17）：字号 stepper 12–24 步进 1 + 「应用到选中」「清除选中」；选中数为 0 时后两项 `disabled` 且 tooltip 说明原因（I4 同口径） | `bpmn/CanvasControls.tsx`、`bpmn/BpmnEditor.tsx`、`bpmn/BpmnFontSizePopover.tsx`（新） | 单测：按钮在视图行、Popover 打开后可调；选中 0 时按钮禁用 + 有说明文案 |
| C3 | 「2接受」（载体） | 文档级字号持久化在 `bpmn:definitions@cn:labelFontSize`（命名空间 `https://cndb.example/bpmn`）；写入前必须确保 `definitions.$attrs['xmlns:cn']` 已声明（否则 moddle 导出会**静默丢弃**该属性，见 ADR 现状 #9） | `bpmn/bpmnLabelFont.ts` | 单测：写入后 `saveXML()` 结果含 `xmlns:cn` 与 `cn:labelFontSize`；读取 → 写入 → 再读取往返一致 |
| C4 | 「全局和局部都可以」 | 元素级字号持久化在元素自身 `cn:fontSize`；「清除选中」= 删除该属性（回落到文档级），不写哨兵值 | 同上 | 单测：设置 / 覆盖 / 清除三条路径的属性最终态 |
| C5 | （三端一致） | 编辑器（`Modeler`）、只读查看器（`NavigatedViewer`）、匿名分享页渲染同一份字号：**同一个** `resolveLabelFontSize()` + 同一个自定义渲染器；导出 SVG / PNG（`saveSVG()`）与屏幕口径一致（都由渲染器写属性） | `bpmn/BpmnEditor.tsx`、`bpmn/BpmnViewer.tsx`、`pages/public/PublicSharePage.tsx` | 单测：三处都用该渲染器；e2e：真实引擎下 `<text>` 的 `font-size` 与设置值一致 |
| C6 | （历史可回退） | 字号写入走自定义命令（`commandStack` 可撤销 / 重做），不重建引擎实例、不清空撤销历史；`commandStack.changed` 驱动既有「未保存」提示与保存按钮（I2 不破） | `bpmn/bpmnLabelFont.ts`、`bpmn/BpmnEditor.tsx` | 单测：改字号 → `canUndo` 为真 → 撤销后属性与视口文字回退 |
| C7 | （不改变几何） | 字号只改文字，不改 DI 的 `w/h`：不做「按字号自动扩框 / 缩框」；长标签换行变多属已知表现，写进帮助文案 | `bpmn/bpmnLabelRenderer.ts` | 单测：改字号后 `element.width/height` 不变 |
| C8 | 「3，14」 | 默认字号 = **14**，单一常量 `DEFAULT_LABEL_FONT_SIZE`。新建流程图在空白模板里写入 `cn:labelFontSize="14"`；存量文档**不批量改写正文**，缺属性时按 14 渲染，用户首次调字号时才写入 | `bpmn/bpmnDocument.ts`、`bpmn/bpmnLabelFont.ts` | 单测：空白模板含 `cn:labelFontSize="14"`；无该属性正文按 14 渲染 |
| C9 | （只读边界） | 只读态（含匿名分享）**不提供**修改入口，只按文档值渲染 + 保留既有缩放；只读态不得因为缺属性而回落到 12 | `bpmn/BpmnViewer.tsx`、`pages/public/PublicSharePage.tsx` | 单测：只读态无 `Aa` 控件、渲染字号仍为文档值（缺省 14） |
| C10 | （交互细节） | 多选时：选中元素字号一致 → 面板显示该值；不一致 → 显示「混合」且 stepper 不预填；「应用到选中」写入全部选中元素 | `bpmn/BpmnFontSizePopover.tsx` | 单测：1 选 / 多选一致 / 多选混合三种显示态 |
| C11 | （工程口径） | 零新增依赖（只用已在依赖内的 `bpmn-js` 导出，`BpmnRenderer` 子类不引入新包）；渲染器随既有 lazy chunk 加载（H31 不破，`bundle-budget` 条目不放宽）；CSS 只用 `--cn-*` token（H29 / H25）；**无后端接口、无迁移、无枚举变化**；服务端校验对 `cn:*` 保持「忽略不报错」 | `frontend/src/pages/documents/bpmn/`、`src/cndb/plugins/documents/services/bpmn/validate.py`（零改动校验） | `make check-fast` / `make go` / `make pre-push`；`git diff` 不含 `pyproject.toml` / `migrations/` |
| C12 | （边界，不做） | 不做：自动扩框 / 缩框、字体族与加粗斜体（`dc:Font` 其余属性）、`bpmndi:BPMNLabelStyle` 标准 DI 迁移、个人阅读偏好（localStorage）、泳道 / 分组等非标签文字的字号、后端参与字号解析 | — | 需求方确认（澄清 ②④） |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 标签字号唯一来源是引擎默认值 12 | `bpmn-js/lib/draw/TextRenderer.js:14` | 无 UI 可调 |
| 2 | 字号参与换行测量 | `diagram-js/lib/util/Text.js:136,385-395` | 纯 CSS 覆盖不会重算换行 |
| 3 | 两个宿主创建引擎时都没传渲染配置 | `bpmn/BpmnEditor.tsx:272`、`bpmn/BpmnViewer.tsx:116` | 需要同一份配置 |
| 4 | 匿名分享复用只读查看器 | `pages/public/PublicSharePage.tsx:149` | 三端一致性的第三端 |
| 5 | 控制簇行数预算 3 行 | `bpmn/CanvasControls.tsx`、ADR 0230 D17 | 字号入口不能新开行 |
| 6 | 导出 SVG / PNG 在浏览器侧出 | `bpmn/BpmnViewer.tsx:164`（`saveSVG`） | 屏幕与导出必须同源 |
| 7 | 服务端只做安全与结构校验 | `services/bpmn/validate.py` | 扩展属性不会被拒也不会被裁 |
| 8 | `cn:*` 扩展属性 round-trip | `moddle` / `moddle-xml`（已 spike 验证） | 载体可行性已确认 |
| 9 | 未声明 `xmlns:cn` 时导出静默丢属性 | 同上（spike 已验证） | 必须单点补声明 |
| 10 | 自动排布按默认字号口径算尺寸 | `bpmn/bpmnAutoLayout.ts` | 字号变大后仍按 12 算，属已知边界 |
| 11 | 前端单测无 canvas 测量能力（jsdom） | `BpmnEditor.test.tsx` 现有引擎桩 | 换行正确性只能 e2e |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。

## 未决问题

- [x] ① 粒度：文档级 + 元素级**一起做**（用户澄清 ①）。
- [x] ② 载体：接受 `cn:` 扩展属性（用户澄清 ②）；标准 `bpmndi:BPMNLabelStyle` 否决理由见 ADR D1。
- [x] ③ 默认字号：14（用户澄清 ③）；存量无属性按 14 渲染，不批量改写正文（C8）。
- [x] ④ 个人阅读偏好：不做（用户澄清 ④）；只读态按文档值渲染（C9）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-08）
- [ ] ADR 0251 人工评审通过（H5：S2 评审前不得进入实现）
