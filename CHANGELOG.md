# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 修复
- **【文档】新建弹窗精简 + 模板预览（S1 · 需求 0252）**：移除「初始 Markdown 内容」输入框与「白板 / 流程图是独立体裁」说明，左栏改图标 + 名称 + 一行短提示；模板图标名（`AuditOutlined` 等）改为解析成图标组件，不再显示成文字；选中模板就地预览（Markdown 渲染 / 白板只读 SVG / 流程图只读查看器，预览模块整体懒加载，H31）。载荷映射与后端零改动。
- **【文档 / 流程图】查看态图形偏左 / 贴左上角（S0 · 修复）**：`canvas.viewbox()` 会缓存 `outer`，查看态容器在 ready 之后才定型（右栏展开后收窄 220px），适配仍按旧视口中心算，实测偏左 110px。`bpmnCanvas.fitViewport()` 现在先 `canvas.resized()` 失效缓存，两个宿主再用新增的 `watchViewport()` 跟随容器尺寸（用户自己缩放 / 平移后即停止跟随）；补 e2e「查看态画布适配后同样居中」覆盖切模式与刷新直达两条路径（ADR 0230 D22）。
- **【文档】专注模式下点「提交」看不到确认弹窗（用户报，S0）**：根因是全屏目标选错——`enterFocusMode` 全屏的是文档页容器，而 antd 的 Modal / Drawer / Dropdown / message 全部 portal 到 `body`，落在全屏子树之外，浏览器只绘制全屏元素及其后代，于是弹窗、抽屉、提示在专注态统统不可见（不止提交）。改为对文档根元素 `<html>` 请求全屏，把整棵 `body` 子树（含弹层容器）一起带进全屏，非安全上下文 / 浏览器拒绝时仍退化为普通专注布局；同时给极简条的「提交」补 `data-testid="doc-focus-submit"`。测试：`DocumentEditorPage.modeAi.test.tsx` 新增 1 例（全屏请求落在 `document.documentElement`、专注态提交弹窗不在页面容器内但在全屏子树内）。(需求 0096 C4)
- **【文档】流程图编辑 / 自适应后图形贴在左上角（用户报）**：根因两层。① 视觉适配与「可见性」的时序错位：两个宿主的画布在引擎 ready 前带 `hidden`，`fit-viewport` 在容器 0×0 时执行，引擎算出的倍率是 0 / `NaN`，图形只能停在左上角；② `canvas.zoom('fit-viewport')` **不带参考点**时 diagram-js 的 `_fitViewport` 走「整图可见」分支直接把 `viewbox` 归零，也就是把图形钉在画布原点。修法：新增 `bpmnCanvas.ts`（编辑 / 只读共用，避免把另一个引擎拖进同一 chunk），`fitViewport()` 传 `{ 视口中心 }` 走引擎的居中分支 + 非有限倍率回落 100% + 异常不外抛；两个宿主把适配从「importXML 之后立即调」改为「ready 之后的 effect」，此时容器已可见、尺寸可读；编辑态**首次进入**也补上了这一步（原先只有点「适应画布」才适配）。相对步进仍走 `editorActions.stepZoom`，缩放真相仍是 `canvas`（I1）。测试：新增 `bpmnCanvas.test.ts` 8 例（居中参考点 / 0×0 不传参考点 / 非有限倍率回落 / 抛错不冒泡 / 步进），两个宿主的桩补 `outer` 与 `centers` 并新增「按视口中心居中」「容器不可测量不传参考点」各 2 例，既有 zoomed 序列断言同步改。(ADR 0230 D22)
- **【设置】清理设计模块下线后的失效描述（ADR 0211 收尾）**：个人设置「编辑器外观」节说明仍写「结构 DSL 与流水线编辑器」、实时预览也还是已移除的结构 DSL 片段（`param` / `module` / `box`），现改为流水线检查 DSL（`name` / `jobs` / `steps` / `uses: table/null-rate`）并说明「流水线检查编辑器独立配色」；顺带删掉帮助示例下载端点里早已不可达的 `.cnmd` 分支与「设计文件」措辞（白名单只放行 `.csv`）、`theme/{editorThemes,editorAppearance}.ts` 头注释的「DSL / 流水线编辑器」与 `cli/seed/__init__.py` 的「（已移除）designs 种子」条目。
- **【文档】DOCX 原件预览改为「保真 PDF + 简化 HTML 兜底」（需求 0249 / ADR 0249 P0–P2）**：Word 原件的在线预览原来只有一条「`python-docx` 手写 HTML 映射」，实测下来不仅排版全丢（对齐 / 缩进 / 行距 / 字号 / 字体 / 文字色 / 高亮 / 删除线 / 上下标 / 图片实尺寸 / 空段间距 / 列表层级 / 表格列宽底纹 / 页眉页脚 / 分页），连内容都会静默消失：超链接文字整段丢（12 字 → 6 字）、文本框丢 86%、修订与公式脚注丢 58%、嵌套表格整块不见、合并单元格被重复输出 4 次。根因是路线而非实现细节 —— `python-docx` 是 OOXML 对象模型库、不是排版引擎，手写映射补不完。现拆成三层：**`docx_model`** 唯一解析 OOXML（上述 5 类内容丢失与合并格 `colspan`/`rowspan` 全部修掉，排版字段统一归一化为 pt / 枚举）；**`docx_pdf`** 用**已在依赖内**的 reportlab 在进程内生成保真 PDF（真实分页 / 页眉页脚 / 对齐缩进行距 / 表格 `SPAN` 合并与底纹列宽 / 图片按 `wp:extent` 实尺寸 / 列表层级编号）；**`docx_html`** 承载简化预览与降级，同样吃模型、同样修缺，内联样式走白名单（防样式注入）。前端分派改为「PDF 就绪 → PDF iframe / 其余状态 → 简化 HTML + 「正在生成高清预览…」角标」，四类失败态一律静默回落、不弹错误、不出下载卡。**关键约束：零新增依赖、零新增容器、两个 Dockerfile 均未改**（H107）——docx 的 PDF **不经过 pdf-worker**，走独立判定入口 `ensure_docx_pdf`，因此**未部署转换容器的环境反而获得了原本没有的保真预览**（H111）。字体只做 `DOCX_FONT_ALIASES` 名称映射、不新装字族，未命中回落默认字族，故「不保证与 Word 逐行一致」。明确不做：`.doc`（Word 97 二进制，版式还原不可靠）、导入侧 `convert_docx` 的 Markdown 转换（丢排版是 ADR 0010 I1 的设计）、HTML 后端的页眉页脚与分页。测试：新增 `test_documents_docx_preview_model.py` 16 例（内容覆盖 / 合并格 / 排版字段 / `numPr` 列表 / 样式白名单 / 分层守卫）与 `test_documents_docx_pdf_preview_api.py` 6 例（**未配置 worker 时 word 仍返 200 PDF** / ETag 304 / `.doc` 拒 / 损坏回落 / 不依赖转换器的结构守卫），前端补 3 例（PDF 就绪 / 失败回落 / 转换中角标）。`uv run pytest tests/` 9051 passed / 18 skipped，`make check-fast` 全绿。
- **【图谱】选中态从「隐藏非相关」改为「三层分档淡化」（需求 0248）**：两个图谱（表关联图 / 文档知识图谱）选中节点后，非邻接元素原来被压到节点 `opacity 0.12`、边 `0.06` —— 实测品牌色节点相对白底只有 **1.18:1**、深底 1.11:1，低于人眼可辨阈值（≈1.3:1），观感就是「其余的非相关元素被隐藏了」，而用户要的是「仍然看得见，只是退后」。改成三层视觉权重，数值全部由对比度门槛反推：**L1 选中** 1.0（主色描边 2px + 投影 + 1.15 倍）、**L2 直接邻居** 节点 `0.85` / 边 `0.55`（width 1.6）、**L3 其余** 节点 `0.35`（白底 1.70:1 / 深底 1.45:1）/ 边 `0.18`。三个配套修正：① L3 节点同时**去饱和**（`color-mix(<节点色> 40%, var(--cn-bg-canvas))`），只降 alpha 会让颜色随主题底漂移，深色主题上品牌蓝被混成灰蓝；② L3 标签单独一档 `0.45`（文字承载信息，不与图形同档）；③ `blur` 对齐 L3（原 0.15），不再出现「手写 0.35 + blur 0.15」两套阈值。**顺带删除表图谱的 `suppressDim` 参数与连线态特例**：2026-12-02 那轮加它就是为了绕过「压暗后看不到候选目标」，L3 = 0.35 后特例失去存在理由，少一条分支与一条回归用例的维护成本。口径就地修订 ADR 0187 E4′ 与需求 0184 C2。测试：新增 `graphDimHierarchy.test.ts` 5 例（三层严格递减 / L3 对比度 ≥1.35:1 / 两页数值一致 / 旧常量与特例已删 / blur 引用常量），两套图谱既有用例同步改断言（`0.12 → 0.35`），`src/pages/{tables,documents}` 948 例绿。(需求 0248)
- **【主题】表面分层与控件边界可见性（需求 0246 / ADR 0246）：折叠条不再「同色无边」，层次有了量化下限**：用户报「现代主题下文档侧边栏收起按钮看不到边界」，根因不是漏了一根线，而是**表面之间从来没有下限**——折叠条在 `src` 下 0 条规则，只剩 antd 给的 `background: triggerBg`，而 10 套主题的 `triggerBg` 都等于 `siderBg`（H103），于是每套主题下它都与侧栏融为一体；同理侧栏对页面底 minimal / oled 是 **1.00:1**、modern 仅 1.03，边界只能靠一根 1px 线独扛，线一淡就整体消失。修法分四层：① 折叠条补 `border-top: 1px solid var(--cn-border)`（与侧栏右边框同档，形成 L 形收口），高度从 antd 派生值收进标尺 `--cn-control-trigger`(32px)，hover 换交互中性色 + 品牌色前景；② 新增三级量化口径并由 `themeCssVars()` 一处派生——`--cn-surface-sider`（brand 7% + 页面底，实测 1.08–1.11）、`--cn-fill-hover`（文本主色 6% + 容器底，1.11–1.16）、`--cn-fill-active`（brand 24% + 容器底，1.37–1.61）；③ 品牌色收为单源：`index.css` 主题块不再手写 `--cn-brand-color`，现代 / 海洋 / 森林三套此前 CSS 值（`#3b82f6`/`#0891b2`/`#16a34a`）与 antd `colorPrimary` 分叉且不满足 H102，一并修正；④ `var(--cn-*)` 存在性校验收紧为「带 fallback 也不豁免」，一次清掉 20+ 处靠回落值存活的历史变量（`--cn-bg-layout` / `--cn-shadow` / `--cn-text-tertiary` / `--cn-bg-text-hover` / `--cn-primary` / `--cn-border-secondary` / `--cn-bg-hover` / `--cn-success` / `--cn-warning-color` 等），并把 20 处 hover/focus 填充从 `--cn-bg-subtle`（1.00–1.06:1）换成 `--cn-fill-hover`。另外修掉折叠条与侧栏拖拽把手重叠（把手 `bottom` 让出折叠条高度，否则最右 6px 点「展开」会触发 resize），并把 ocean / sakura 的次要文字从 4.48 / 4.28 提到 5.55 / 5.39。新增硬约束 H104 / H105 / H106（须人工确认口径）；测试：`siderTriggerBoundary.test.ts` 4 例 + `theme.test.ts` 6 例（H104 / H105 / H106 / 次要文字 / TS 镜像漂移 / 手写派生色禁止）+ `tokens.test.ts` 收紧。(ADR 0246 P0-P3)
- **【文档】发布后自动切回查看模式（需求 0244）**：此前「提交修改」成功会回查看，「发布」（草稿 → 已发布，让工作区成员可见）却不切，仍停在编辑态。现在发布成功后自动回到查看模式，并**复用既有的「切走即存草稿」路径**（走 `handleModeChange(\"view\")` 而不是直接 `setViewMode`）：编辑中的未保存改动会先落成个人草稿，保存失败（如体积超限）则留在编辑态并给出原因——与手动点「查看」逐条一致，不新增第二种语义。因 `publishMut` 声明早于 `handleModeChange`，用渲染期回填的 ref 转发，避免 TDZ 与依赖链膨胀。测试：`DocumentEditorPage.modeAi.test.tsx` 新增 1 例（已做反向验证：移除修复即失败）、新 e2e `document-publish-view-mode.spec.ts` 断言发布后查看按钮高亮且服务端状态为 published。(需求 0244)

### 新功能
- **【文档】流程图调色板的中文说明 tooltip（S0）**：引擎词表把可拖拽元素（开始 / 中间 / 结束事件、网关、任务、数据对象、子流程、池、分组）与画布工具换成中文说明，宿主再把标签渲染成贴着条目的提示气泡；未命中条目回退英文。
- **【文档】新建文档收敛为单一入口 + 类别模板同屏（S1）**：`新建` 直接开弹窗，左栏选类别（默认白板）、右栏为该类模板（首格空白、可搜索），删除「从模板新建」子菜单与独立模板弹层；列表页与左树共用同一弹窗（需求 0250）。
- **【文档】Markdown 高亮标记 `==高亮==` 三端一致（需求 0247 / ADR 0247 P0-P2）**：正文此前只能靠 `**` 强调，没有「高亮」这一可保存语义；而 Markdown 纯文本的任何新语义都必须在预览、编辑器、导出三处同时成立，否则会产出「界面有、文件没有」的文档。本期引入 `==文本==`（Obsidian / Typora 事实标准，ADR D1），解析收敛到单一模块 `markSyntax.ts`（`parseMarksInLine` / `parseMarks`），三端只做「按区间切文本 + 套样式」：查看态自写 rehype 插件产出 `<mark class="cn-md-mark">`；实时编辑器复用既有 `StateField` 装饰机制，光标离开着色 + 隐藏定界符、进入还原源码；导出侧给 `InlineSpan` 加 `INLINE_MARK`，docx 用 Word 原生高亮（灰度打印仍可区分）、pdf 用 `backColor`，`_plain_inline` 同步剥离定界符。边界口径与 ADR D8 一致：围栏 / 行内代码内视为字面量，未闭合的 `==x` 保持原文不吞字符，`===` 不算定界符。与查看态查找高亮的共存按 D6：插件顺序「标记先、查找后」，DOM 为 `mark.cn-md-mark > mark.cn-md-hit`，查找底色天然绘在上层，无需透明规则。配色只加变量 `--cn-md-mark-bg`（浅 `#fff3b8` / 深 `rgba(250,204,21,.28)`，D3），不按主题写选择器分支（H30）。零新增依赖、零迁移、零 FTS 变更。测试：`markSyntax.test.ts` 17 例、预览 5 例、编辑器 5 例、导出 4 例（`parse_inline` / 边界 / 纯文本还原 / docx run / pdf span）、e2e `document-mark-syntax.spec.ts` 1 条。(ADR 0247 P0)
- **【文档】查看态预览排版迁 CSS + 计数口径与插件对齐（需求 0245 P2）**：上一轮把查看模式查找落地后，预览的排版仍写在组件行内 style（标题字号 / 引用块 / 表格 / 行内代码 / 行高），深色主题与专注模式只能靠 `[style*="..."]` 补丁维持（DESIGN_SYSTEM §4 已禁止新增）。现在整段迁移到 `index.css` 的 `.doc-md-preview`，组件只保留语义（标题锚点 id、代码块 / Mermaid 分派、图片对齐取值）；原生表格与行内代码改用显式类名 `cn-md-table` / `cn-md-inline-code`，避免裸 `table` / `code` 选择器把内嵌的 TableEmbed（antd Table）与 CodeBlock 一起改掉。同时修一处上一轮遗留的口径偏差：查看态「共 N 处」原先按原文计数，代码块里的同形文本会被算进去却永远不会被包裹 —— 现在走 `findViewMatches`（先剥离围栏与行内代码再匹配），计数与可见命中必然一致。测试：`MarkdownPreview.test.tsx` 表格用例改为「显式类名 + 无行内 style」断言、`findHighlight.test.ts` +4 例（围栏剥离 / 行内代码 / 大小写 / 未闭合围栏）；前端 330 文件 4254 例绿。(需求 0245 C8)
- **【文档】查看模式的查找与命中高亮（需求 0245）**：查看态此前完全没有查找——`FindReplaceBar` 只在编辑分支渲染，窄屏「更多 → 查找」又不看模式，点了静默无响应；桌面 `Ctrl+F` 也无处理器，落到浏览器原生查找条。现在查找条两态共用：查看态 `showReplace={false}`（无编辑器实例，替换缺字符偏移回写，与 ADR 0042 同口径）、`Ctrl/⌘+F` 由页面在查看态接管。命中高亮走自写零依赖 rehype 插件（`findHighlight.ts`，不引 highlight.js / shiki，H96）：复用 `findMatches` 切分 hast 文本节点包 `<mark class="cn-md-hit">`，跳过 `pre` / `code` 不与词法着色叠底色；当前项按 DOM 顺序标 `data-current` 并滚动（预览分片渲染，插件编号对不上正文偏移）。配色只出类名（H30）。测试：纯函数 14 例 + 预览 6 + 查找条 1 + 页面 4，前端 4240 例绿。不做：查看态替换、`==高亮==`（留 S2）、行内样式迁 CSS。(需求 0245)
- **【文档】思维导图结构化编辑（需求 0243 / ADR 0243）：右侧树面板改缩进文本，正文仍是唯一真相**：思维导图此前只有「读」没有「写」——加一个子节点要手打两个空格、删一个分支要精确选行、改父级要重排缩进。现在正文含 mindmap 围栏时右侧出现「思维导图」面板（顶栏开关可收起，与大纲并列；窄屏走抽屉），双击改名 / 按钮增删节点 / 拖拽改父级 / Tab 调层级，**面板改的就是正文里的缩进文本**：不存在第二份节点状态，因此图与文字永远一致，仍可检索、可 diff、可导出 md·docx·pdf。实现分三层：`mindmapTree.ts` 纯函数（围栏定位 / 树解析 / 序列化 / 七种编辑操作，36 例钉死四条不变量——幂等、围栏外逐字节不变、解析失败不回写、缩进口径与 `INDENT_UNIT` 一致）、`MindmapPanel.tsx` 树形面板（12 例）、编辑器接入（5 例 + 2 条 e2e）。关键防护：多根 / 缩进不规整等非法结构直接降级只读并说明原因，**绝不**用解析结果覆盖用户正文；围栏按行切而不是正则替换整段，正文里另有 flowchart 围栏时不会误伤；拖到自己子孙上被拒绝（挡环）。零后端改动、零新依赖（拖拽复用既有 @dnd-kit）。(需求 0243)
- **【文档】编辑器工具栏补齐（需求 0242）：删除线 / 任务列表 / 分隔线 / Tab 缩进**：对照 Markdown 编辑器通行能力盘点出四个高频缺口，全部沿用 `markdownEdit.ts` 的纯函数范式（零新依赖、后端零改动）。① 删除线 `~~…~~`（GFM），工具栏按钮 + `Ctrl+Shift+X`，复用 `wrapSelection` 的幂等切换（再点取消）；② 任务列表 `- [ ]`，**已有 `- ` 列表项升级**为待办（不重复加 `-`），整块已全是任务项则取消回普通列表；③ 分隔线 `---` 作为独占段落插入（行中插入先断行、后补空行，避免与上段粘成 setext 标题）；④ Tab / Shift+Tab 按两个空格调层级（与列表骨架和思维导图骨架口径一致）—— **仅多行选中或光标在行首时**接管，其余保留浏览器默认焦点导航（无障碍）。实时模式（CodeMirror）本就有 `indentWithTab`，不重复实现；预览侧 `remark-gfm` 原生渲染 `~~` 与任务框，渲染层零改动。测试：`markdownEdit.test.ts` 从 30 例扩到 44 例（新增删除线 / 任务列表 5 例 / 分隔线 3 例 / 缩进 5 例，含连续缩进选区不漂移、空行不产空格、思维导图骨架整体缩进往返）、`MarkdownToolbar.test.tsx` 按钮清单与三条新按钮契约、帮助教程「编辑模式」补一节。明确不做：表格行列编辑、公式 KaTeX、块级编辑与斜杠命令（均需独立方案）。(需求 0242)
- **【文档】思维导图类别（需求 0241 延伸）：Mermaid mindmap 进白名单 + 弹窗第 4 张卡片，不新增文档体裁**：先核实了三档方案的代价 —— 独立体裁（对齐白板）要新引擎 + 导出门禁 + 备份往返 + e2e，按白板先例是 4 期工程；自研树编辑器约 1 周且仍需 S2。最终按「方案 A」落地：`mermaidFence.ts` 白名单从 7 类扩到 8 类（`mindmap` → 思维导图），复用既有 `MermaidBlock` 懒渲染 —— mindmap 引擎定义块实测 42.5 KiB 原始 / 10.3 KiB gzip，随 Mermaid 主包同 chunk，**零新增依赖、零后端改动、体积预算未超限**。新建弹窗第 4 张卡片「思维导图」建出的是 `content_type=markdown` 的普通文档，正文为 Markdown + ```` ```mermaid mindmap ```` 骨架（标题进根节点、括号引号已剔除），因此可检索、可 diff、可导出 md/docx/pdf，与其它文档同样走版本历史与修改申请；已知代价是无拖拽编辑（改缩进即改结构），已在卡片 C13 明确记录。测试：`mermaidFence.test.ts` 8 类断言、`docMindmap.test.ts` 6 例（骨架可被白名单识别 / 标题转义 / 空标题回落 / 围栏检测）、`DocCreateTypePicker.test.tsx` +1 例（预填骨架 + 落库 markdown）、e2e `document-create-type.spec.ts` +1 例（建完渲染出 SVG 且 badge 标「思维导图」）。(需求 0241 C11-C13)
- **【文档】新建文档在弹窗内选体裁（需求 0241）：Markdown 默认 / 白板 / 流程图，菜单从 6 项收敛为 1 个建文档动作**：此前体裁由「点哪个菜单项」决定（顶层并列「新建文档 / 新建白板 / 新建流程图」），弹窗里看不到也没法改。现在弹窗内用三张卡片选体裁（`DocCreateTypePicker`，与工作区模块勾选同范式，含「能 / 不能做什么」说明），每次打开复位为 Markdown；选白板 / 流程图时隐藏「初始 Markdown 内容」框、改显示体裁说明。文档树（左栏右键 / 工具栏）的新建弹窗同步支持，文件夹入口保持独立不显示选择器。后端零改动（`content_type` 白名单仍是 markdown / scene / bpmn，ADR 0203 I2）。测试：新增 `DocCreateTypePicker.test.tsx` 10 例（默认值 / 键盘 / 三种体裁载荷 / 切换后正文框显隐 / 取消复位 / 菜单收敛）、`DocumentTree.test.tsx` +2 例、新 e2e `document-create-type.spec.ts` 2 例；帮助教程「白板」一节文案跟随。(需求 0241)


## 历史版本

- [0.7.2](docs/releases/0.7.2.md)
- [0.7.0](docs/releases/0.7.0.md)
- [0.6.3](docs/releases/0.6.3.md)
- [0.6.2](docs/releases/0.6.2.md)
- [0.6.1](docs/releases/0.6.1.md)
- [0.6.0](docs/releases/0.6.0.md)
- [0.5.13](docs/releases/0.5.13.md)
- [0.5.12](docs/releases/0.5.12.md)
- [0.5.11](docs/releases/0.5.11.md)
- [0.5.0](docs/releases/0.5.0.md)
- [0.2.7](docs/releases/0.2.7.md)
- [0.2.6](docs/releases/0.2.6.md)
- [0.2.5](docs/releases/0.2.5.md)
- [0.2.4](docs/releases/0.2.4.md)
- [0.2.3](docs/releases/0.2.3.md)
- [0.2.2](docs/releases/0.2.2.md)
- [0.2.1](docs/releases/0.2.1.md)
- [0.2.0](docs/releases/0.2.0.md)
- [0.1.14](docs/releases/0.1.14.md)
- [0.1.13](docs/releases/0.1.13.md)
- [0.1.12](docs/releases/0.1.12.md)
- [0.1.11](docs/releases/0.1.11.md)
- [0.1.10](docs/releases/0.1.10.md)
- [0.1.9](docs/releases/0.1.9.md)
- [0.1.8](docs/releases/0.1.8.md)
- [0.1.7](docs/releases/0.1.7.md)
- [0.1.6](docs/releases/0.1.6.md)
- [0.1.5](docs/releases/0.1.5.md)
- [0.1.4](docs/releases/0.1.4.md)
- [0.1.3](docs/releases/0.1.3.md)
- [0.1.2](docs/releases/0.1.2.md)
- [0.1.1](docs/releases/0.1.1.md)
- [0.1.0](docs/releases/0.1.0.md)
