# ADR 0243: 思维导图结构化编辑（右侧树面板改缩进文本，正文仍是唯一真相）

Status: Implemented（2026-12-08 人工确认「按建议」；P0-P2 全部落地）
Date: 2026-12-08
Related: `frontend/src/pages/documents/docMindmap.ts`、`frontend/src/components/Document/MermaidBlock.tsx`、`frontend/src/components/Document/mermaidFence.ts`、`frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/documents/outlinePrefs.ts`、`frontend/src/components/Document/markdownEdit.ts`、`frontend/src/index.css`
新增（本期拟创建）：`frontend/src/components/Document/mindmapTree.ts`、`frontend/src/components/Document/MindmapPanel.tsx`、`frontend/src/components/Document/MindmapPanel.css`
需求卡片: `docs/requirements/0243-mindmap-structural-editor.md`（需求原文与约束编号的唯一副本）
上游：需求 0241（思维导图类别 = Markdown + mindmap 围栏，**不新增体裁**）、ADR 0203（白板独立体裁的对照先例：沙箱引擎 + 三态导出，4 期工程）、需求 0242（Tab 缩进 = 两个空格，本 ADR 沿用同一层级口径）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C8。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「思维导图编辑功能」 | 右侧「思维导图」面板，`hasMindmapFence(content)` 为真才渲染（D1） |
| C2 | 同上 | 六种操作：改文本 / 增子节点 / 增同级 / 删除 / 拖拽改父级 / Tab 调层级（D2） |
| C3 | 同上 | 正文是唯一真相：面板操作经 `mindmapTree.ts` 生成新围栏内容 → 写回受控 `content`（D3） |
| C4 | 同上 | 只替换 mindmap 围栏内部，围栏外逐字节不变（D3 / I2） |
| C5 | 同上 | 解析失败返回 `null`，面板展示只读提示，不写正文（I3） |
| C6 | （不改既有能力） | 零后端改动、零新依赖、不新增 `content_type`（D4） |
| C7 | （不做） | 不做画布自由布局 / 第三方脑图引擎 / 多根节点（D5 记录否决理由） |
| C8 | （入口与发现性） | 与大纲并列，复用 `outlinePrefs` 的折叠 / 拖宽 / 持久化范式；移动端进抽屉（D6） |

## Context（现状核实）

| # | 现状 | 位置 | 对本设计的影响 |
|---|---|---|---|
| 1 | 思维导图正文 = Markdown + mindmap 围栏，`MermaidBlock` 渲染为只读 SVG | `components/Document/MermaidBlock.tsx`、`mermaidFence.ts` | 已有读侧；缺写侧（结构化操作） |
| 2 | `hasMindmapFence` 已能判定正文是否含 mindmap 围栏 | `pages/documents/docMindmap.ts` | 面板显隐直接复用它，不新增判定 |
| 3 | 右侧大纲栏已有折叠 / 拖宽 / localStorage 偏好 | `DocumentEditorPage.tsx`、`outlinePrefs.ts` | 交互范式照搬，不发明第二套侧栏 |
| 4 | Tab 缩进 = 两个空格（需求 0242 C4） | `markdownEdit.ts::INDENT_UNIT` | 层级口径必须一致，否则面板与手改缩进互不认 |
| 5 | `@dnd-kit` 已在用（4 处以上） | `frontend/package.json` | 拖拽改父级零新依赖 |
| 6 | Mermaid mindmap 语法：缩进即层级，节点形状 `root((x))` / `x(圆角)` / `[方]` | Mermaid 官方语法 | 解析要吃掉形状标记，写回时保留根节点形状 |
| 7 | 移动端大纲走抽屉 | `DocumentEditorPage.tsx`（`outlineDrawerOpen`） | 面板沿用抽屉，不新增移动端范式 |
| 8 | 编辑器已有多处 `insertSnippetAtCursor` 等正文写入口 | `DocumentEditorPage.tsx` | 面板写回走同一受控 state（`setContent`），不绕过 |

**核心缺陷（需求要补的）**：思维导图目前只有「读」没有「写」的结构化入口——要加一个子节点得手打两个空格，删一个分支要精确选行，改父级要重排缩进。Mermaid 的渲染是自动的，但**结构操作的编辑体验完全缺失**。

设计目标（不变量）：

- **I1 正文唯一真相**：不存在第二份节点状态。面板读的是 `content` 里围栏内的文本，写的是同一段文本；任何时刻 `content` 都是权威（避免双向同步的经典 bug：两边都改，谁覆盖谁）。
- **I2 围栏边界不可越**：面板只替换 mindmap 围栏内部的行；围栏前的标题、围栏后的正文、其它围栏（如 flowchart）逐字节不变。
- **I3 解析失败不破坏数据**：非法 / 无法解析的 mindmap 内容 → 面板降级为只读提示 + 原始文本，**绝不**用「解析结果」覆盖正文。
- **I4 层级口径单一**：面板的缩进单位恒为 `INDENT_UNIT`（两个空格），与手工 Tab 缩进、与新建骨架完全一致。
- **I5 存量不变**：新增能力只在「正文含 mindmap 围栏」时出现；其它文档零行为变化（含既有 4161 例前端用例）。

> I1–I4 是编辑器交互层不变量，不涉及权限 / 数据 / 对外契约，按 H27 判定不进 H 台账（与 ADR 0209 前端布局类不变量同口径）。

## Decision

### 1. 数据模型

无变更。**不新增 `content_type`、不新增正文格式、不加坐标字段**。

树节点的内存形态（仅存在于前端计算过程，不持久化）：

```ts
export interface MindNode {
  id: string        // 稳定 key（用于 React / dnd-kit），由行号 + 路径派生，非持久化
  text: string      // 节点文本（已剥离形状标记）
  shape: MindShape  // 'root-circle' | 'rounded' | 'square' | 'plain'（写回时还原）
  depth: number
  children: MindNode[]
}
```

### 2. 判定算法（唯一入口）

新增 `components/Document/mindmapTree.ts`，纯函数，零依赖：

```ts
/** 从正文中切出 mindmap 围栏（返回围栏内起始行 / 行数组 / 原文本切片），无围栏返回 null */
export function locateMindmapFence(content: string): MindmapFence | null

/** 围栏内文本 → 树；非法缩进 / 空内容返回 null（调用方降级只读，见 I3） */
export function parseMindmapTree(code: string): MindNode | null

/** 树 → 围栏内文本（缩进 = depth × INDENT_UNIT，形状标记按 shape 还原） */
export function serializeMindmapTree(root: MindNode): string

/** 顶层的「操作 → 新正文」入口：面板只调这一个函数，不自己拼文本 */
export function applyMindmapEdit(
  content: string,
  edit: MindmapEdit,
): { value: string; changed: boolean }

export type MindmapEdit =
  | { kind: 'set-text'; id: string; text: string }
  | { kind: 'add-child'; id: string }
  | { kind: 'add-sibling'; id: string }
  | { kind: 'remove'; id: string }
  | { kind: 'move'; id: string; targetId: string }   // 拖拽：成为 targetId 的子节点
  | { kind: 'indent'; id: string }
  | { kind: 'outdent'; id: string }
```

所有路径都必须满足 `applyMindmapEdit(content, noop)` 返回 `changed: false` 且 `value === content`（幂等，I1 / I2 的可测形态）。

### 3. API 变更清单

无。纯前端改动。

### 4. 边界与例外

1. **围栏内有多棵根节点**：mindmap 语法只允许一个根。解析遇到多根视作非法 → 降级只读（I3）。
2. **删除根节点**：不允许（面板禁用删除按钮），根节点的文本与形状可改。
3. **拖拽到自己的子孙**：拒绝（会形成环），拖拽预览显示禁止光标。
4. **节点文本含换行**：mindmap 单节点单行，输入框禁用换行（Enter 提交）。
5. **节点文本为空**：允许（Mermaid 渲染为空节点），但序列化时保留占位避免层级塌陷。
6. **文档只读 / 无编辑权限 / 查看模式**：面板只读展示，操作按钮禁用（复用编辑器既有 `editable` 判定）。
7. **同时打开大纲**：两块并列，互不影响（各占独立宽度偏好）。

### 5. 迁移

无。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 纯函数 | `components/Document/mindmapTree.ts`（新） | 围栏定位 / 解析 / 序列化 / 七种编辑操作 |
| 面板 | `components/Document/MindmapPanel.tsx`（新） | 树形展示 + 行内改名 + 增删 + dnd-kit 拖拽 + Tab 缩进 |
| 样式 | `components/Document/MindmapPanel.css`（新） | 与大纲栏同款外壳；层级缩进线 |
| 编辑器 | `pages/documents/DocumentEditorPage.tsx` | 侧栏增加面板（`hasMindmapFence` 门控）、移动端抽屉、宽度偏好（复用 `outlinePrefs` 范式新增 `mindmapPrefs`） |
| 帮助 | `pages/help/content/tutorials/documents.tsx` | 「插入思维导图」一节补编辑入口说明 |

### 7. 测试清单

**纯函数层**（`mindmapTree.test.ts`）：
围栏定位（有无 / 多个围栏只有第一个是 mindmap / 围栏后正文）；解析（骨架 / 形状标记 / 多级缩进 / 空节点 / 多根 → null / 非法缩进 → null）；
序列化（形状还原 / 层级还原）；七种操作各自的新文本；**幂等**（noop → `changed:false` 且文本完全相同）；**围栏外不变**（前后正文逐字节比对）。

**组件层**（`MindmapPanel.test.tsx`）：入口显隐；只读态按钮禁用；改名 → 回调收到新正文；新增 / 删除 / 拖拽 → 回调；解析失败显示降级提示且不回调。

**编辑器集成**：含围栏文档出现面板、无围栏不出现；面板改动后预览区 Mermaid SVG 更新；移动端抽屉可开。

**回归**：既有 `MarkdownToolbar` / `markdownEdit` / 文档页用例零改动全绿。

**e2e**：新建思维导图 → 面板加两个子节点 → 预览 SVG 节点数增加 → 保存后重新打开结构还在。

## 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `mindmapTree.ts` 纯函数 + 全量单测（解析 / 序列化 / 七操作 / 幂等 / 围栏边界） | 低（纯函数，可完全测死） |
| **P1** | `MindmapPanel` 只读展示 + 改名 / 增 / 删；接入编辑器侧栏 | 中（接入编辑器主界面，需回归既有布局） |
| **P2** | 拖拽改父级 + Tab 缩进 + 移动端抽屉 + 帮助文案 + e2e | 中（dnd-kit 与树结构的边界：禁止拖入子孙） |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/components/Document/mindmapTree.ts` | `frontend/src/components/Document/mindmapTree.test.ts` | `5b97c9c5` |
| P1 | 已落地 | `frontend/src/components/Document/MindmapPanel.tsx`、`frontend/src/components/Document/MindmapPanel.css`、`frontend/src/pages/documents/DocumentEditorPage.tsx` | `frontend/src/components/Document/MindmapPanel.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.mindmap.test.tsx` | `5b97c9c5` |
| P2 | 已落地 | `frontend/src/pages/documents/DocumentEditorPage.tsx`、`frontend/src/pages/help/content/tutorials/documents.tsx` | `frontend/tests/e2e/critical/document-mindmap-editor.spec.ts` | `5b97c9c5` |

## 决策记录（唯一决策台账）

| # | 决策 | 取舍理由 | 替代方案与否决原因 |
|---|---|---|---|
| **D1** | 入口是**右侧面板**，由 `hasMindmapFence` 门控 | C1 / C8；与大纲并列，不抢占正文区；判定复用既有函数，不新增「这是不是思维导图」的口径 | 替换预览区做成整区切换：会夺走「看渲染结果」的能力，且与并排查看冲突 |
| **D2** | 支持六种操作，**不含**自由摆放位置 | C2；这些正是「手打缩进」最痛的六个动作 | 加节点坐标 / 自由拖动：mindmap 语法无处存坐标，必须新增字段，破坏可读与可 diff（见 D5） |
| **D3** | **正文是唯一真相**，面板无独立状态 | C3 / I1；双向同步两份状态必然漂移，改一边覆盖另一边是经典 bug | 面板持有树状态、保存时再序列化：脏数据窗口更大，且「未保存」语义与既有草稿 / 提交链路冲突 |
| **D4** | 不新增体裁、不引第三方引擎、后端零改动 | C6；思维导图已能检索 / diff / 导出，加编辑不该牺牲这些 | 独立体裁 + 脑图库（对齐白板）：4 期工程，且牺牲 Markdown 可读性（D5 详述） |
| **D5** | **否决画布式自由布局** | C7；Mermaid mindmap 语法只表达「层级」不表达「位置」，要做画布就得自存坐标 → 正文不再是可读 Markdown，可 diff / 可被外部工具读取 / 可导出 md 全部失效 | 引第三方脑图引擎（如 mind-elixir）：需要新依赖 + 新数据格式 + 导出门禁 + 备份往返，且与「文档即 Markdown」的定位冲突；若将来确有强需求，另立 ADR 做**独立体裁**，而不是改造现有围栏 |
| **D6** | 侧栏偏好沿用 `outlinePrefs` 范式新建 `mindmapPrefs` | C8；不发明第二套侧栏交互；两者可同时展开 | 复用同一个 prefs 对象：宽度 / 折叠状态互相污染 |
| **D7** | 面板操作一律经 `applyMindmapEdit` 单一入口，面板不自己拼文本 | I1 / I2 的可测形态；集中处理「围栏外不变」「解析失败不写」 | 面板内直接字符串拼接：每加一个操作就要重新保证围栏边界，必然漏 |

## 交接

- 当前阶段：**全期落地**（P0 纯函数 36 例 / P1 面板 + 编辑器接入 / P2 拖拽 + 移动端抽屉 + e2e）
- 下一步：无（评审已通过，2026-12-08「按建议」）。延伸项按需另立 ADR：画布式自由布局（需独立体裁 + 坐标存储）、多根节点、跨文档节点链接
- 已知坑：
  ① **层级口径必须与 `INDENT_UNIT` 一致** —— 面板写两个空格、用户手打 Tab 也是两个空格，两边必须互认，否则同一文件在面板里显示成两层、在文本里是三层
  ② **解析失败绝不回写** —— 宁可只读，不可用「解析结果」覆盖用户正文（I3）；这是本方案唯一可能毁数据的地方
  ③ **围栏边界要按行切，不要用正则替换整段** —— 正文里可能另有 ```` ```mermaid flowchart ```` 围栏，误伤即丢内容（I2）
  ④ **根节点不可删** —— 删了 Mermaid 直接渲染失败；面板要禁用该操作而不是让用户点完报错
  ⑤ **拖拽要挡自己子孙** —— 不判断会形成环，序列化后层级塌陷
