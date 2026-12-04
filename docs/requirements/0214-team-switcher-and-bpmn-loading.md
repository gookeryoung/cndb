# 需求卡片：团队切换入口紧凑化 + 全站科普性文案收敛 + 流程图加载失败修复

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0214（S1 项不写 ADR，方案见「口径」节）
- 来源 / 提出人：用户
- 日期：2026-12-04
- 关联 ADR：无（S1）；流程图体裁本体见 ADR 0212，团队页结构见需求 0157 / ADR 0153

> 本卡片是**需求原文与约束编号的唯一副本**：ADR 只引用 C1..Cn，不复制原文；需求澄清后先改这里，再同步 ADR「口径」表。

## 需求原句（逐字）

> 团队切换按钮应该在团队名旁边，更紧凑。团队页多余的科普性描述，如数据管理在工作区等移除，其余页面也尽可能减少此类语言。流程图 bnpm 提示加载失败，请完善更多测试。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「团队切换按钮应该在团队名旁边，更紧凑」 | 取消团队页顶部独立的 `.cn-team-toolbar` 行；切换器改为团队标题右侧的**紧凑图标按钮**（`ApartmentOutlined` + 下箭头，无「切换团队」文字，`aria-label` 保留），点击仍弹出既有面板（团队列表 + 角色徽标 + 新建团队）。标题、角色 Tag、切换按钮同一行；移动端不换行到第二行（标题可截断） | `frontend/src/pages/team/TeamPage.tsx:275`、`:319`、`TeamSections.tsx:509`（`TeamHeader`） | 单测：切换器在 `team-header` 内、与标题同容器；点击仍能看到面板并跳转；e2e 团队页冒烟 |
| C2 | 「团队页多余的科普性描述，如数据管理在工作区等移除」 | 删除团队页**页面级说明句**（不删必要操作入口）：① `TeamPage` 的「团队只承载管理面与策略；数据权限仍在各工作区」；② 概览「管理面与数据面」卡片的标题 + HelpTip + 说明句（三个快捷按钮保留，卡片改为「快捷操作」或无标题工具条）；③ 工作区分区的「团队内工作区以平铺列表呈现（无树）；数据权限仍由…」；④ 无团队空态说明句精简为「还没有团队」+ 主按钮 | `frontend/src/pages/team/TeamPage.tsx:277`、`:169`；`TeamSections.tsx:121-131`、`:185`；`TeamListPage.tsx:232`、`:306` | 单测：上述文案不再出现在 DOM；保留的按钮仍可点击 |
| C3 | 「其余页面也尽可能减少此类语言」 | 收敛「页面级横幅式科普」，**保留字段级 HelpTip**（权限歧义处的必要说明不动）：① `TeamListPage` 头部「团队是工作区的组织层…」说明句；② `MainLayout` / `ScopeSwitcher` 无团队空态的「团队用于统一管理工作区的成员与策略」；③ `WorkspaceList` 挂团队的 `extra` 长说明；④ `WorkspaceSettingsContent` 「所属团队」旁的 HelpTip 保留（属字段级口径），仅当其与页面已有说明重复时才删 | `TeamListPage.tsx:232`、`MainLayout.tsx:1212`、`ScopeSwitcher.tsx:148`、`WorkspaceList.tsx:549`、`WorkspaceSettingsContent.tsx:428` | 单测断言删除项不存在；保留项仍存在（防误删权限口径） |
| C4 | 「流程图 bnpm 提示加载失败，请完善更多测试」 | **已复现根因**：新建流程图走 `createEmptyBpmn()`，模板**刻意不含 `bpmndi:BPMNDiagram`**，而 bpmn-js 的 viewer / modeler 都要求图形信息才能导入 → UI 新建的流程图一打开就报「流程图编辑器加载失败」/「流程图无法渲染」（e2e 既有用例只用带 DI 的 XML，所以一直绿）。修复：① 空模板内置最小 `bpmndi:BPMNDiagram` + `BPMNPlane`（指向 `Process_1`，空画布可编辑）；② 新增纯函数 `ensureBpmnDiagram(xml)`，导入前为**历史无图形文档**补空平面（viewer 与 editor 共用）；③ 失败提示分层：引擎资源加载失败（可「重新加载」）vs 正文无图形/不可解析（保留下载 XML 出口），文案不再统一叫「加载失败」 | `frontend/src/pages/documents/bpmn/bpmnDocument.ts:10`、`BpmnViewer.tsx:97`、`BpmnEditor.tsx:229` | 单测：空模板含 DI 且平面指向 `Process_1`；`ensureBpmnDiagram` 覆盖「无 DI 补全 / 已有 DI 幂等 / 自闭合 definitions / 非 BPMN 原样返回」；viewer / editor 收到修复后 XML；e2e：UI 新建流程图 → 编辑器无失败提示、能落一个 task 并保存、查看态渲染出画布；API 写入无 DI 历史文档 → 查看/编辑均不再报加载失败；引擎失败时降级只读且可重新加载 |

约束编号在 ADR 中原样引用；不重编号、不合并。

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 团队切换器独立一行 + 科普文案 | `frontend/src/pages/team/TeamPage.tsx:275-278` | `.cn-team-toolbar` 只有这两项，删文案后整行可去掉 |
| 2 | 切换器实现（面板 / 新建团队） | `frontend/src/pages/team/TeamPage.tsx:319-382` | 只改触发按钮形态，面板与跳转逻辑不动；`team-switcher-btn` / `team-switcher-panel` testid 保留 |
| 3 | 团队头部 | `frontend/src/pages/team/TeamSections.tsx:509-546` | 切换器挂到标题同一 `Space`；小屏标题截断 + `wrap` 行为需断言 |
| 4 | 概览科普卡片 | `frontend/src/pages/team/TeamSections.tsx:115-137` | 三个快捷按钮有独立价值，只删标题 / HelpTip / 说明句 |
| 5 | 同类页面级文案 | 见 C3 清单 | 仅横幅式说明；字段级 HelpTip 不动 |
| 6 | 流程图空模板 | `frontend/src/pages/documents/bpmn/bpmnDocument.ts:10-32` | 注释写明「刻意不内置 BPMNDI」，与引擎要求冲突 |
| 7 | 查看器 / 编辑器导入 | `BpmnViewer.tsx:97-118`、`BpmnEditor.tsx:229-241` | 失败时只区分「引擎没起来 / XML 不可渲染」两类，文案与出口相同 |
| 8 | 既有 e2e 覆盖缺口 | `frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts:41` | `bpmnXml()` 自带 DI，从未覆盖「新建空白流程图」路径 |
| 9 | 后端校验 | `src/cndb/plugins/documents/services/bpmn/validate.py` | 只要求根 + process/collaboration；补 DI 不改变校验口径（不新增后端改动） |

> 编号与 ADR「Context」表对齐：ADR 逐条给「确认 / 排除 / 新增」并补齐 `file:line`。本阶段只粗查，精查归 ADR。

## 未决问题

- [x] C2 是否连「管理面与数据面」整卡删除 → **不删按钮**，只删解释性标题与说明句（卡片承载三个操作入口）。
- [x] C3 的「其余页面」范围 → 以 C3 清单 4 处为界；字段级 HelpTip（`WorkspaceSettingsContent` 所属团队、`TeamSections` 末尾权限提示）保留。
- [x] C4 是否要后端一起改 → 不用：`validate.py` 不要求 DI，补 DI 属前端体裁口径；存量文档由 `ensureBpmnDiagram` 兜底，不做数据迁移。
- [x] C4 的「加载失败」是否还有第二种原因 → 本次已复现空白模板必现失败；引擎 chunk 加载失败另按「可重新加载」处理，不给死提示。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认（2026-12-04 用户「按意见继续」，进入实现）

> 「决策记录表无待定」是 ADR 的卡点，不在本卡片判定。

## 落地（S1 无 ADR，回填见下）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/pages/team/TeamPage.tsx`、`TeamSections.tsx`、`TeamListPage.tsx`、`frontend/src/pages/home/HomeLanding.tsx`、`frontend/src/layouts/MainLayout.tsx`、`frontend/src/components/ScopeSwitcher.tsx`、`frontend/src/pages/workspace/WorkspaceList.tsx`、`frontend/src/index.css` | `frontend/src/pages/team/TeamPage.test.tsx`、`TeamListPage.test.tsx`、`frontend/src/pages/home/HomeLanding.test.tsx`、`frontend/tests/e2e/critical/workspace-team-navigation.spec.ts` | `c1956579` |
| P1 | 已落地 | `frontend/src/pages/documents/bpmn/bpmnDocument.ts`、`BpmnViewer.tsx`、`BpmnEditor.tsx` | `frontend/src/pages/documents/bpmn/bpmnDocument.test.ts`、`BpmnViewer.test.tsx`、`BpmnEditor.test.tsx`、`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts` | `c1956579` |

## 口径（S1 方案，无 ADR）

- **C1**：`TeamSwitcher` 改为接受 `compact` 形态：触发按钮为图标按钮（`type="text"`、`size="small"`、`DownOutlined`），`data-testid="team-switcher-btn"` 不变；`TeamHeader` 增加 `switcher?: ReactNode` 插槽，放在 `<Title>` 之后、角色 Tag 之前；删除 `.cn-team-toolbar` 及其 CSS。
- **C2 / C3**：逐句删除，禁止「换成更短的科普句」；空态只保留「还没有团队」+ 主按钮（按钮文案已是行动指引）。
- **C4**：
  1. `createEmptyBpmn()` 追加：
     `<bpmndi:BPMNDiagram id="BPMNDiagram_1"><bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1" /></bpmndi:BPMNDiagram>`
  2. `ensureBpmnDiagram(xml)`：`includes('BPMNDiagram')` 直接原样返回；否则在 `</bpmn:definitions>` 前插入平面（`bpmnElement` 取第一个 `bpmn:process` / `bpmn:collaboration` 的 id）；无 `definitions` 根时原样返回，让引擎报真实解析错。
  3. viewer / editor 在 `importXML(ensureBpmnDiagram(content))`；失败态再分 `engine` / `content` 两类：`engine` 给「重新加载」按钮，`content` 给「下载 XML」。
  4. 测试：`bpmnDocument.test.ts`（模板结构 + `ensureBpmnDiagram` 4 例）、`BpmnViewer.test.tsx` / `BpmnEditor.test.tsx`（传入修复后正文、失败分层文案）、e2e（新建空白流程图全链路 + 无 DI 历史文档 + 失败降级）。
