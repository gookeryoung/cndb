# 需求卡片：文档编辑并排查看（编辑 + 渲染预览）

- 编号：0089
- 来源 / 提出人：用户（会话 2026-11-03）
- 日期：2026-11-03
- 关联 ADR：无（S1，方案并入本卡片）

> 本卡片是**需求原文与约束编号的唯一副本**：需求澄清后先改这里，再改代码。

## 需求原句（逐字）

> 文档编辑增加并排查看的模式，功能设计在反链左侧

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「增加并排查看的模式」 | 文档编辑态新增「并排查看」：左编辑（沿用实时预览 / 源码开关）、右渲染预览（与查看模式同一 `MarkdownPreview`），编辑内容实时同步到右栏；长文档用 `useDeferredValue` 延迟渲染，不阻塞输入；再点一次退出并回到单栏 | `frontend/src/pages/documents/DocumentEditorPage.tsx` | 前端单测：开关前后 DOM（`doc-split-view` / `doc-split-preview`）、输入后预览同步 |
| C2 | 「功能设计在反链左侧」 | 入口固定在桌面顶栏「导航与关联」组、「反链」按钮**左侧**（`Space.Compact` 内第一个按钮），图标）+ 悬停提示；激活态高亮（`aria-pressed` + primary） | 同上 | 前端单测：DOM 顺序在反链之前、`aria-pressed` 随状态变化 |
| C3 | （模式交互） | 查看模式下点「并排查看」自动进入编辑并开启双栏；查看 / 编辑切换保持既有草稿行为；归档文档不提供入口；窄屏（移动端）不提供（沿用编辑 / 预览页签）；原件族文档（PDF / Office / 图片）不提供 | 同上 | 前端单测：查看态点击自动进编辑、归档 / 窄屏不渲染入口 |
| C4 | （偏好与文档） | 开关状态按用户持久化（`localStorage`，全局单键 `cndb_doc_split_view`，默认关）；存储不可用 / 脏值回退关闭；帮助教程「编辑模式」补说明；CHANGELOG / CONTEXT 术语更新 | `frontend/src/pages/documents/splitPrefs.ts`、帮助教程、`CONTEXT.md`、`CHANGELOG.md` | `splitPrefs.test.ts`（默认 / 读写 / 脏值 / 存储异常）+ `make check-docs` |
| C5 | 「右侧增加同步滚动功能，二者作为一组」（2026-11-04 追加） | 两栏作为**一组**同步纵向滚动：同步滚动启用时（见 C6），滚动任意一侧，另一侧按同一滚动进度跟随；两栏渲染高度不同，按 `scrollTop / (scrollHeight - clientHeight)` 比例映射而非逐像素拷贝；目标栏内容未超出视口时不强行拉回；横向滚动（无纵向行程的块）不牵动另一栏；程序化滚动回抛的 scroll 事件不产生来回拽动（已就位即 no-op）；只在并排激活时监听，退出 / 卸载立即解绑 | `frontend/src/pages/documents/splitScrollSync.ts`（新增）、`DocumentEditorPage.tsx` | `splitScrollSync.test.tsx`（进度换算 / 应用 / 容器解析 / 双向监听 / 未激活与卸载）+ `DocumentEditorPage.tablesOutline.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.splitLinks.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.exportCr.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.toolbarTools.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.modeAi.test.tsx` 同步滚动用例 |
| C6 | 「同步滚动作为可选按钮，在并排查看右侧，二者一起。默认启用」（2026-11-04 追加） | 同步滚动是**可选开关**：按钮紧邻「并排查看」右侧（同一按钮组，DOM 顺序确定），随并排激活一起出现；默认启用，可单独关闭，关闭后两栏各自独立滚动；偏好按用户持久化（`localStorage` 单键 `cndb_doc_split_sync`，未写过 / 脏值 = 启用，显式 `'0'` = 关闭，存储不可用回退启用）；退出并排后保持用户选择 | `frontend/src/pages/documents/splitPrefs.ts`、`DocumentEditorPage.tsx` | `splitPrefs.test.ts`（默认启用 / 读写 / 脏值 / 存储异常）+ `DocumentEditorPage.tablesOutline.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.splitLinks.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.exportCr.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.toolbarTools.test.tsx`、`frontend/src/pages/documents/DocumentEditorPage.modeAi.test.tsx`（按钮位置与默认态 / 关闭后不同步 / 偏好写回）+ `make check-docs` |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面（候选）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 编辑态只有单栏编辑器（实时预览 / 源码切换） | `frontend/src/pages/documents/DocumentEditorPage.tsx`（编辑分支 + `MarkdownLiveEditor`） | C1 新增双栏容器 |
| 2 | 顶栏「导航与关联」组（反链 / 链接） | 同上（桌面顶栏 `Space.Compact`） | C2 在反链左侧插入按钮 |
| 3 | 查看 / 编辑切换与草稿保存 | 同上（`handleModeChange`） | C3 复用，不新增保存路径 |
| 4 | 本地偏好范式（大纲栏） | `frontend/src/pages/documents/outlinePrefs.ts` | C4 复用同一套「读失败回退默认」写法 |
| 5 | 窄屏编辑 / 预览页签 | `frontend/src/pages/documents/DocumentEditorPage.tsx` | C3 窄屏不启用并排 |
| 6 | 两栏滚动容器（编辑：CodeMirror `.cm-scroller` / 源码 textarea；预览：右栏 div） | 同上（`doc-split-view` 左右栏） | C5 在栏根节点 capture 监听 scroll，按进度同步 |
| 7 | 顶栏「导航与关联」按钮组（并排查看 / 反链 / 链接） | 同上（桌面顶栏 `Space.Compact`） | C6 在并排查看右侧插入同步滚动开关 |

## 未决问题（已确认）

- [x] ① 并排含义：**结论**左编辑 + 右渲染预览（不是两篇文档对照）。
- [x] ② 入口位置：**结论**桌面顶栏「反链」左侧；窄屏与归档文档不提供。
- [x] ③ 是否影响保存：**结论**不影响，正文仍是同一份内存态（保存 / 草稿 / 提交路径不变）。
- [x] ④ 方案分级：**结论**S1（单页面视图模式 + 本地偏好，无数据 / 权限口径变化）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论（2026-11-03 用户口述）
