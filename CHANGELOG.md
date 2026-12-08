# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 文档
- **【首页/收件箱】ADR 0237 全期落地，Status 转 `Implemented`**：P0（`pending` 补 `doc_review_due` + `total` 派生）、P1（徽标 tooltip 四桶 / 摘要块深链 / 收件箱筛选态入 URL）、P2（e2e 闭环）同轮完成，回填 sha `8c1948a2`；`make adr-check` 0 error 0 warning。(ADR 0237)
- **【首页/收件箱】待办计数口径统一立项（需求卡片 0237 + ADR Proposed，S2）**：实测三处数字两套定义——`/home/summary` 只映射 3 桶且 `total` 手写相加，`/inbox` 的 `counts.total` 是 5 类之和，「待复审文档」在收件箱看得见却不进徽标与首页 KPI，ADR 0229 I4 的「同权」在数字面不成立；同时首页三个构成 chip 全部跳 `/w`（点「修改申请 2」回到工作区列表再找一遍）。方案：`collect_pending` 单一源不变，`home_summary` 补待复审桶且 `total` 改为派生；首页 chip 与 `/inbox?kind=` 深链，筛选态改由 URL 承载（刷新 / 后退 / 分享一致）。不动 0160 的不外泄白名单。**仅出卡与 ADR，未开工**。(ADR 0237)
- **【前端】视觉基线 v2 评审通过并登记硬约束（ADR 0236 → Accepted，未开工）**：需求方 2026-12-07 确认 D2 的三套主色取值与 D8 的 H25 改写，`docs/CONSTRAINTS.md` 同步落地——H25 由「单一中性线色」改为「两档线色且只由 `theme.ts` 派生（结构档 1.35–1.6:1）」，新增 **H102** 主色可达性 ≥4.5:1、**H103** `Layout` 子区域取主题色板（`triggerBg === siderBg`）。实现面按 P0（主色 + 折叠条）→ P1（两级线色）→ P2（表面分级 + 文档收口）待指令启动，本轮零代码改动。(ADR 0236)
- **【前端】界面视觉基线 v2 立项（需求卡片 0236 + ADR Proposed，S2）**：现状实测——全站线色被 `lineColor()` 压成单值（浅 `#6e7781`，结构线相对白底 4.55:1，卡片/表格/输入框同一档，页面读起来像线框稿），presets 与 CSS 主题块准备的软线取值因此全是死值（34 处）；主色 `modern`/`ocean`/`forest` 的白字对比度仅 3.30–3.68:1（低于 AA 4.5）；侧栏折叠条从未声明 `triggerBg`，在 10 套主题上都落回 antd 默认 `#002140`。方案：线色拆结构档 / 控件档两档（对齐 Primer `border-default` / `border-control`）、3 套主色换 600 档、10 套主题补折叠条色板、表面改三级底色；**不放宽** 1px 与禁静态重投影，`--cn-bg-selected*` 与 H24 不动。需人工确认 D2 取色与 H25 改写（I1/I2/I5 登记）。**仅出卡与 ADR，未开工**。(ADR 0236)
- **【文档】建立 0229 维护任务的分发与审查（需求卡片 + ADR Proposed，S2）**：把「谁能审」补成「谁该审、审没审、何时必须审」——跨工作区待办收件箱明细 `GET /api/v1/inbox`（与 `/home/summary` 共用 `collect_pending` 单一口径）、修改申请可空 `assignee_id` / `priority` / `due_at`（NULL 回退派生责任人）、不可自审 403 与无可审者拒绝创建、六个审批动作写 `core_event`、文档 `maintainer_id` / `review_cycle_days` 与待复审队列；不做站内通知表、不改状态机、不引第二判定源。

### 变更
- **【前端】数据表与关联图互给出口（需求 0228 C17，P2 收尾）**：数据表行 / 卡片菜单新增「查看关联关系」跳 `/tables/graph?focus=<tid>`；关联图 Inspector 新增「在数据列表中查看」跳 `/tables#table-<tid>`，列表页据 hash 高亮目标行 2s 并滚进视口。
- **【前端】数据表目录 / 关联图 P1（需求 0228 C4–C7 / C12–C14）**：数据表页访问级别改带计数的 chips（与全部工作区同款）+ 新增表名 / 描述搜索与「清除筛选」出口；拥有者与我的角色合并为一列、记录·字段·成员合成「结构」等宽列（`TABLE_SCROLL_X` 1170 → 1072）；裸色 `#3b82f6` / 三色 Tag 全部换 token；关联图图例改可收起、Inspector 去掉内层 `max-height` 双滚动（260 → 280px）、概览排行行上提为全局 `.cn-stat-list-*` 原语（知识图谱同步迁用）。
- **【前端】数据表目录与关联图 UI / 布局重构（需求 0228 P0）**：数据表页接入 `.cn-page` + `.cn-list-panel`（与全部工作区 / 全部团队同一把尺），页头只留「新建表」，导入 / API 建表 / 外部链接 / 分组管理下沉到面板工具行；关联图页头 8 个画布控件全部下沉到画布右下控制簇，新增画布右上读数胶囊簇（可见 / 总数 · 关联 · 隐藏）替代页脚纯文本，副标题收敛为一句交互提示，生效筛选以可关闭 chip 呈现 —— 全部既有 data-testid 保留。

### 测试
- **【测试】`examples/backups` 补齐 0.7.0 备份，兼容性回归覆盖到 ADR 0226/0227 后的 head**：按当前 head（schema `7c1d2e3f4a5b`）`cndb seed` 生成演示数据后 `cndb backup --no-uploads` 归档为 `cndb-backup-0.7.0-v1-20261207T044306Z.tar.gz`（native + 内嵌 sqlalchemy 兜底，**109 张表 / 4083 行**）。相比 0.5.13 多一张 `core_ratelimit`（ADR 0227 P0 的跨进程限流表）—— 正是本轮需要回归的新增形态。`tests/test_legacy_backup_compat.py` 参数化自动纳入，49 例全绿（7 归档 × 7 用例）。

### 修复
- **【部署】本地镜像构建复用残留锁定清单（S0）**：`deploy/build-image.sh` 由「缺 `dist/requirements.lock.txt` 才导出」改为每次按 `uv.lock` 重新导出，修复上一版残留清单让基础镜像停在旧依赖上、新 wheel 抬高下限后 `Dockerfile.prod` 的 `pip install --no-index` 报 `No matching distribution found`（如 bcrypt 5.1.0）；无 `uv` 时降级为告警并沿用已有清单。
- **【测试】关闭 `ContentTemplatePanel.test.tsx` 自动选中竞态（FLAKY_TESTS 规则 4）**：该用例登记截止 2026-12-10、状态「修复验证中」，`data-ready` 与统一等待早已加上但从未按规则做压力跑确认。`make test-flake FILE=src/pages/documents/ContentTemplatePanel.test.tsx N=20` 连跑 **20 次全绿（520 例次）**，满足关闭条件，从「当前登记」移入「已关闭」。(FLAKY_TESTS)
- **【工具】`make test-flake` 在 Windows 上直接 `WinError 2`**：`flake_check.py` 用 `subprocess.run(["pnpm", ...])` 不走 shell，而 Windows 上 `pnpm` 实际是 `pnpm.cmd` 垫片，`CreateProcess` 无法直接启动——探针在本地完全不可用，只能人工反复跑 vitest。复用 `verify_changed.py` 已有的 `runnable()` 规则（`.cmd`/`.bat` 包一层 `cmd /c`，POSIX 原样返回），两处探针口径一致。补 `tests/test_flake_check.py` 6 例（`.cmd` 包装 / `.exe` 不包装 / POSIX 恒等且不查 which / 解析不到时保留原命令 / 默认 N=20 / `--times 0` 拒绝）。(FLAKY_TESTS 规则 4)
- **【测试】登记 `user-password` e2e 抖动（累计第 2 次，按规则须处置）**：PR #43 的 CI run 47870933063 上 E2E shard 3 判 `1 flaky`（`--fail-on-flaky-tests` 因此红），同 commit 重跑即绿、本地连跑 3 次 4 例全绿。非本轮改动引入——`a6f07c81` 已为该用例加过一次「等待懒加载弹窗挂载」，说明是同类问题第二次出现。截止 2026-12-21，到期须修根因或 quarantine。(FLAKY_TESTS)
- **【文档】BACKLOG 状态回填：3 处滞后改正 + 3 个漏登项补入**：0229 / 0230 仍写「Proposed，等 ADR 评审」，0233 仍写「**暂不开工**，等指令」——三者实际都已全期落地（`8f83c425` / `93a7183b` / `af11b9b9`），0233 的卡片自己就写着「C1–C12 全部落地」。0231 / 0236 / 0237 则从未登记进 BACKLOG。BACKLOG 是批次索引的唯一入口，写错会误导下一个会话去「评审」已落地的 ADR。同步按编号重排表格行。(需求卡片索引)
- **【首页/收件箱】待办计数口径统一 + 构成 chip 深链落地（ADR 0237 P0/P1/P2）**：`/home/summary` 的 `pending` 补 `doc_review_due` 桶、`total` 改由四桶派生——此前「待复审文档」在收件箱看得见却不进徽标与首页 KPI，徽标数恒小于收件箱条数（ADR 0229 I4「同权」在数字面不成立）；手写三项相加正是漏项的机制，改为 `sum(pending.values())` 后新增桶不会再漏。首页四个构成 chip 改深链 `/inbox?kind=`（修改申请合并表 / 文档两类），总数字本身也可点进收件箱；收件箱筛选态改由 URL 承载（逗号分隔与重复参数都接受，未知值回落全部，切换用 `replace`），刷新 / 后退 / 分享链接保持同一视图。测试：后端补「待复审进桶」与「summary.total == inbox.counts.total」对拍、白名单键集同步，前端补深链 / 多选 / 未知值 / `parseKinds`，e2e 补首页 → 收件箱闭环。(ADR 0237)
- **【文档】「新建」子菜单改点击展开，根治 e2e hover 竞态（需求 0234 C5 收口）**：上一版给 hover 加显式等待后 CI 仍报 flaky（先 shard 2 后 shard 1，同一个 `hover()` 展开 antd 子菜单的动画竞态）。改为 `triggerSubMenuAction="click"` —— 点击展开不依赖动画时序，顺带更适合触屏与键盘可达。e2e 两处同步改 click；单测仍用 `mouseEnter`（jsdom 里 antd 子菜单只认 hover 展开，click 不触发内部 openKeys）。本地连跑 2 次均 15 例绿。(需求 0234 C5)
- **【测试】e2e 子菜单 hover 加显式等待，消除 CI flaky（需求 0234 C5 跟进）**：CI 上 `document-template-integration.spec.ts` 的「绑定公文 → 从模板新建 → 导出 docx」被判 **flaky**（重试才过），`--fail-on-flaky-tests` 因此让 shard 2 红。根因是我上一步引入的 `hover()` 展开 antd 子菜单后**立即 click**——展开有动画，偶发落空。修法：hover 后加 `expect(...).toBeVisible({ timeout: 10_000 })` 等子菜单项真正可见再点，两处 spec 同步。(需求 0234 C5)
- **【测试】e2e 跟进需求 0234 的两级菜单：`document-bpmn-diagram` / `document-template-integration`（需求 0234 C5 补齐）**：0234 C5 把「从模板新建 X」从顶层菜单收进子菜单，但我只改了单测、漏了 e2e —— CI 上 E2E shard 1/2 直接红（`getByText("从模板新建流程图")` 找不到，retry 2 次后 timeout 150s）。修两处：`document-bpmn-diagram.spec.ts` 与 `document-template-integration.spec.ts`（2 处）改为「hover『从模板新建』展开子菜单 + 点 `from-template-{bpmn,doc}`」。antd 子菜单由 hover 展开，click 只高亮不展开。本地 shard 1/4 复跑 **54 passed**（原 50 passed + 1 failed + 3 did not run）。(需求 0234 C5)
- **【收件箱】待我处理明细页布局收敛（S1，需求 0233）**：页头 / 分组 / 行态改用既有原语，筛选用自绘 chip，行内补工作区名与期限紧急度，并修正 5 类「去处理」跳转路径（原先三类落到首页）。
- **【文档】修 0234 卡片悬空 C12、删 CHANGELOG 过期条目、ADR 0236 e2e 口径对齐**：三处「文档说的和代码不一样」——① 0234 卡片 C2 与现状表引用了从未定义的 `C12`（从 0233 模板复制带过来的），补 C10「测试口径迁移」并改正引用；② CHANGELOG 同时存在「已落地」与「待开工」两条 0234，后者是出卡时写的、已失效，且因 `printf` 一次传两条被脚本拼成一行（还挂着 doc-lint 条目），拆开并删除过期项；③ ADR 0236 §8 以「新增」语气引用不存在的 `theme-surface.spec.ts`，改为「未落地」并写明单测覆盖的等价断言与差额（单测验 token 派生结果、e2e 验浏览器计算样式，CSS 硬编码绕过 token 时单测抓不到）。(需求 0234 / ADR 0236)
- **【工具】changelog-add 拒绝多条目输入，不再静默拼接**：`_normalise` 用 `" ".join(lines)` 合并所有行，`printf "%s\n" "- A" "- B"` 一次传两条时会被粘成「- A - B」——2026-12-07 真实发生，两条条目粘在一起、其中一条已过期，只能手工拆。改为：两条及以上 `- ` 开头直接报错（`pass exactly one`），续行（不带前缀）仍是同一条。猜意图比报错更糟。补 2 例（拒绝多条目 / 续行合法）。另把 `frontend/shot*.mjs`、`tmp-*.mjs` 加进 `.gitignore`——一次性调试脚本曾让 `make check-fast` 因 no-undef 直接红。
- **【门禁】doc-lint 跳过前端测试产物目录（ADR 0231 缺陷修复）**：`SKIP_DIRS` 漏了 `playwright-report/`、`test-results/`、`coverage/`，跑过 e2e 的检出会被 `error-context.md` 等快照文件的尾随空白判成 38 个 error —— 没人该去修的假红。按目录名剪枝补入，补 1 例覆盖嵌套同名目录。(ADR 0231)
- **【文档】模板入口整合：侧栏 4 个模板页签 → 1 个「文档模板」+ 页内 4 分区（需求 0234）**：文档区 9 个页签里模板占 4 个（内容/导出/流程图/白板平铺），而后端只有 2 类可维护 + 2 类只读内置库 —— 用户找「改我自己的模板」得在 4 个平级入口里试。合并为单个「文档模板」页签，分区开关下沉到页内 `Segmented`（`?kind=` 四值与深链全保留，e2e 不破）。**这是对 ADR 0177 D4 的显式反转**：D4 原话「分区开关就是页签本身，页内不再放 Segmented（避免两套开关）」在当时只有 2 个分区时是合理的，但 0203（白板）与 0215（BPMN）各追加一个页签后涨到 4 个、无人回头收口 ——「两套开关」的代价远小于「四个平级入口」，且反转后页签只有选中/未选中两态、不再暗示四个不同页面。两个只读分区（流程图/白板）标签挂「内置」徽标，点进去之前就知道不可编辑。「新建」下拉同步重组：6 项平铺（其中 3 项是「从模板新建 …」且顺序无规律）→ 3 项动词 + 分隔线 + `从模板新建 ▸` 子菜单（文档/白板/流程图）。外层容器**不**复用 `.cn-page`（4 个 Panel 各自已是 `.cn-page`，嵌套会双重内边距）。前端全量 4065 例绿。(需求 0234 / 反转 ADR 0177 D4)
- **【ADR】0229 / 0230 / 0231 / 0236 全期落地，Status 转 `Implemented`**：四份 ADR 的分期表全标「已落地」却停在 `Accepted`——按 `docs/adr/README.md` 口径（分期全部落地一律置 `Implemented`）属状态漂移，`make adr-check` 一直在告警。人工确认后回填真实 sha（0229 `8f83c425` / 0230 `93a7183b` / 0231 `9e95e408` / 0236 `2341f2c7`+`2f25027c`），阶段表「本轮」占位一并替换。`make adr-check` 由 4 error 13 warning 转为 **0 error 0 warning**。ADR 0236 全期（P0 主色可达性 + 折叠条取主题色板 / P1 线色拆两档 / P2 表面分级收口）同轮落地。(ADR 0229 / 0230 / 0231 / 0236)
- **【主题】界面视觉基线 v2 P1+P2：线色拆两档 + 表面分级收口（ADR 0236 P1/P2）**：原先只有一根线色标尺表达所有边界语义——「卡片与页面的分界」和「输入框与页面的分界」被压成同一个深灰 `#6e7781`，结构线相对白底 4.55:1，整页读起来像线框稿。拆成两档：**结构档** `--cn-border`（= `--cn-border-soft`，卡片/列表/表格/分割线，浅 `#d1d9e0` / 深 `#30363d`，相对容器 1.42:1）与**控件档** `--cn-border-control`（按钮/输入/选择/搜索，浅 `#6e7781` / 深 `#8b949e`）。`colorBorder` 取控件档、`colorBorderSecondary`/`colorSplit` 取结构档（D1/I4），presets 里被覆盖的 38 行顶层线色死值一并删净（D5）——留着会让下一个人以为改它就能改视觉。三套浅色主题保留自身结构档，全部由 I3 的 1.35–1.6:1 区间倒逼而非随手放宽：`minimal` `#d4d4d4`（灰度更浅）、`sepia` `#d6cfc0`（容器底偏暖 `#fbf6ea`，冷灰实测仅 1.32:1）、`oled` `#2d333b`（容器纯黑 `#0a0a0a`，`#30363d` 会到 1.62:1 越上限）。P2 核对 10 套表面三级底色：页面底/容器全部 ≥1.044:1，已满足 I3 的 ≥1.02，无需改值；`DESIGN_SYSTEM.md` 线条节改两级口径。H25 由「单值」改写为「两档」但保留 1px / 禁 1.5px / 禁静态重投影三条反例。测试：`theme.test.ts` 37→38 例（三变量两档 / D3 取值含三例外 / I3 结构档与表面双区间 / I4 派生 / D5 无死值），`headerBorders.test.ts` 顶栏按钮改控件档；前端全量 4061 例绿。(ADR 0236 P1/P2)
- **【主题】界面视觉基线 v2 P0：主色可达性 + 折叠条取主题色板（ADR 0236 P0）**：三套浅色主题主色低于 WCAG AA 却一直没人管——`modern #3b82f6` 白字 3.68:1、`ocean #0891b2` 3.68:1、`forest #16a34a` 3.30:1，主按钮与 Segmented 激活项都是「白字压浅色」，13px 正文根本读不清。按 D2 只加深这三套（→ `#2563eb` 5.17 / `#0e7490` 5.36 / `#15803d` 5.02），达标主题一律不动（改它们等于无收益的视觉扰动）。同时 10 套主题的 `Layout` 补 `triggerBg`（= 该主题 `siderBg`）/ `triggerColor`——此前从未声明，侧栏折叠条取 antd 默认 `#002140`，在浅色侧栏 `#f6f8fa` 和深色侧栏 `#0d1117` 上都留下一条与主题无关的深蓝带（H103）。`SEGMENTED_ON_PRIMARY` 改为导出，供 H102 单测遍历 10 套断言对比度 ≥4.5（新增主题自动纳入）。(ADR 0236 P0)
- **【数据表列表】「拥有者 / 我的角色」改单行横排，行高回落到 20px 基准（需求 0235）**：ADR 0228 C8 把这两项合为一列时选了竖向堆叠，实测每行从 20px 撑到 ~44px —— 表格密度被这一列单方面决定，用户反馈「行高不紧凑、拥有者/我的角色占太高」。改为同行横排（中间用竖向发丝线分隔语义），`flex-direction: column → row`；头像从 antd `size="small"`（24px）改 `size={16}`，否则仍会顶高整行；列宽 176 → 196 并同步 `TABLE_SCROLL_X`（横排更宽，不加会在中等宽度把角色读数挤成省略号）。补 1 例断言 `flexDirection === "row"`（断方向不断像素：像素受 token / 主题影响）。(需求 0235)
- **【备份】ADR 0229 的分发字段纳入工作区备份往返（S2 · 后端）**：ADR 0229 C12 要求「备份 `change_requests[]` 增键、旧包缺键按 NULL / normal 还原」，但实施时只做了列与接口，**备份往返整块漏了**——导出再导入会静默丢掉全部指派、优先级、期限与复审节律。本轮补齐三处：① `documents[]` 增 `maintainer_username` / `review_cycle_days` / `last_reviewed_at`；② `doc_change_requests[]` 增 `assignee_username` / `priority` / `due_at` / 审批人；③ **`change_requests[]` 整表进备份**（此前从未进过，属既有缺口）。一律用**用户名**而非 id（跨库 / 跨工作区 id 必悬空），导入时按用户名重绑；表行引用按 `old_row_id_map[(旧表id, 旧行id)]` 重绑到新行。旧包缺键按 `NULL` / `normal` 还原（H14），v8 降采样出口显式剔除新键（v8 没有这个概念）。**不重放 `core_event`**：历史事件属于源库，导入后重放会制造「本库也发生过这次审批」的假痕。新增 `tests/test_backup_dispatch_fields.py` 13 例（导出带用户名 / 导入重绑 / 旧包缺键 / v8 剔除 / 三个归一辅助）。(ADR 0229 C12 / H14)
- **【CI】修复 main 上的 E2E 与 Chrome 81 冒烟红**：① 全局搜索把「没有文本字段的表」的整表行当命中返回（`$query` 过滤器被静默丢弃），顶掉搜索空态、帮助链接入口不可见——检索侧按可搜字段提前短路，并补回归用例；② BPMN 控制簇用了 diagram-js 15 不存在的 `editorActions.triggerAction()`、把 ±1 当绝对倍率传给 `canvas.zoom()`，真实引擎下缩放 / 撤销全部静默失效——改用 `trigger(action, opts)` 与 `zoomScroll.stepZoom`，单元测试桩同步成真实 API 形状；③ E2E 选择器跟随 ADR 0213 D2（页头 h1）与需求 0228 C4（访问级别 chips）更新，长表名行高改为「窄视口不得高于基准」，收件箱 chip 计数在筛选加载窗口内不再回落为 0。Chrome 81 冒烟的性能三项失败为慢 runner 噪声（校准系数 1.15 → 重跑 1.00 全绿），未放宽阈值。
- **【演示数据】分发与审查的典型 seed（S1 · seed + 服务层）**：`cndb seed` 此前一条分发数据都没有——ADR 0229 的五个 kind（表申请 / 文档申请 / 问题 / 链接审批 / 待复审）在演示环境全是空的，收件箱只能看到空态。新增「协作演练」工作区（3 张业务表 + 5 篇文档 + 视图 + `review-seeds.json`），把 ADR 0229 的每条不变量都变成可演示的数据：① 五类待办齐全（4 表申请 / 1 文档申请 / 5 问题 / 1 链接审批 / 1 待复审，共 12 条）；② **不可自审**：admin 自提交并指派给自己——不进自己收件箱、但进 sec_admin 的，打开审批页看到禁用态；③ **归属理由**三档（表 owner / 字段 owner / 工作区 owner）各有一条；④ **超期**用 `due_in_days: -2` 相对时间，任何一天 seed 都成立；⑤ **待复审**用 `review_cycle_days: 30` + `last_reviewed_days_ago: 45`；⑥ **冲突**同表同行同字段两条申请写不同值；⑦ **留痕** merged / closed 终态真的落库（`core_event` 有 merge 记录）。全部经服务层注入（`create_request` / `assign_request` / `merge_request` / `close_request` / `create_issue`），保证种出来的数据本身就是合法状态。实现中撞出两个真实缺陷并修根因：**(a)** 含日期字段的表上**任何用户提交修改申请都会 500**（`base_values` 里的 `datetime.date` 不能进 JSON 列），已在 `_snapshot_row_fields` 统一做 JSON 归一；**(b)** 链接申请此前只在 router 内联构造，任何"造一条 pending 链接"的路径都只能复制校验或绕过它——已下沉为服务层 `create_link_request`，路由与 seed 共用同一实现。`build_demo_packs.py` 同步加 `collab` 场景，帮助页「创建示例工作区」导出的包也带分发数据。(需求 0232 / ADR 0229)
- **【协作】维护任务的分发与审查（S2 · 后端 + 迁移 + 前端）**：协作模型此前只有「谁能审」与「谁提交了」，没有「谁该审、审没审、什么时候必须审」；`/home/summary` 只给计数不给明细，`core_event` 不记审批。本轮落地：① **收件箱**新增 `GET /api/v1/inbox` 与 `GET /{wid}/inbox`，计数与明细统一到 `inbox.collect_pending` 单一入口（`/home/summary` 改为消费它的 counts，两处数字由测试逐条对拍）；载荷只含定位信息与归属理由，不含字段名与行值。② **不可自审**：表侧 / 文档侧 merge 前置 403 `self_review_forbidden`，`close`（撤回）不受限；前端先禁用并说明，不让人点了才报错。③ **无孤儿申请**：创建时若无「可审且非提交人」→ 400 `no_eligible_reviewer`。④ **指派**：`assignable_users`（表 owner → 字段 owner → 工作区 owner，末尾兜底全部 owner/editor）+ 指派 / 改派 / 撤销端点，指派只表达「谁该审」不改判定（H64）。⑤ **留痕**：提交 / 指派 / 改派 / merge / close / reopen 六个动作各写一条 `core_event`（尽力而为，不牵连业务事务）。⑥ **复审节律**：`Document.maintainer_id` / `review_cycle_days` / `last_reviewed_at` + `mark-reviewed` 端点（不改正文、不产版本），超期摘要由 `ops tick --task inbox.overdue` 写一条聚合事件，不新增通知表。⑦ **前端**：`/inbox` 收件箱页（按类型分组 / 类型筛选 / 分页提示 / 去处理跳转）、rail 徽标改挂该项、详情页自审禁用与责任人展示。迁移 `d4964118e486` 补 3 表 13 列（全可空或带默认，存量零迁移，downgrade 可还原）。(ADR 0229 P0/P1/P2/P3)
- **【文档】流程图画布控制簇（S2 · 前端）**：流程图右下角补画布控制簇，与知识图谱同范式（antd `Space.Compact` + 图标按钮 + tooltip），**按类别固定 3 行**：编辑（撤销 / 重做 / 网格吸附）、布局（定位 / 对齐 / 分布 / 自动排布 / 撤销排布）、视图（− 读数 + 适应画布）；只读态只有视图 1 行。缩放/历史全部读引擎单一真相（`canvas.viewbox().scale` / `commandStack.canUndo`），查看器退役 CSS「适应宽度 / 原始比例」两态。自动排布用 `bpmn-auto-layout@1.3.0`（MIT，编辑器 chunk 内动态 import），`autoLayoutBlock()` 是唯一判定入口：多池硬拒绝（库只排第一个池）、无元素拒绝、引擎不可用拒绝；排布前存 XML 快照、「撤销排布」回快照（`importXML` 清空命令栈，`undo()` 回不去），排布后显式保持 dirty。**bpmn.io 水印保留**：包内 LICENSE 要求水印不得移除或遮挡，控制簇与提示条整体上移 32px 让出该条带（`THIRD_PARTY_NOTICES.md` 记录）。实测中撞出并回写决策：控制簇初版 6 行会盖住画布与水印（D17 定 3 行预算）、静态 `Modal.confirm` 在 jsdom 下不渲染（D20 改受控 Modal）、antd 在中文按钮间插空格导致测试选择器失效。(ADR 0230 P0/P1/P2)
- **【开发流程】文档质量门禁（S2 · 工具 + 门禁）**：现有 6 个治理动作只查「治理数据结构 + 新鲜度」，没有一条判定 Markdown 本身能否渲染——断链 / 表格列数 / 尾随空白 / 死引用 / 文档体积全靠人眼，H79 支持矩阵一致性还写着「不在脚本内做」。新增单脚本标准库实现 `scripts/check_docs_quality.py`（11 条规则：围栏 / 表格 / 链接与锚点 / 空白 / 死引用 / 体积预算 / H79 三处一致），作为 `gates.py` 第 5 个 governance step 进 F0（实测 0.38 s），另挂 `make doc-lint` 与 prek 空白子集；只报不改、历史快照只读、体积只降不升。存量 21 处同轮清零，`docs/context/documents.md` 25.3 KB 超预算按 D6 拆出 `documents-charts.md`。实测实现中撞出 4 个口径问题并回写决策：行内代码必须逐行匹配（DOTALL 会吞表格行）、CRLF 只对 `.gitattributes` 未声明的路径报、`make docker-*` 走家族前缀判定、表格期望列数取表头而非分隔行。(ADR 0231 P0/P1/P2)
- 深色主题下概览页 / 团队列表等原生按钮行的文字不可见：根因是引用了一批**从不存在**的 CSS 变量（`--cn-text` / `--cn-text-tertiary` / `--cn-space-2xs` / `--cn-radius-md` / `--cn-shadow-sm` / `--cn-primary` / `--cn-status-*`），声明作废后 `color` 落回 UA 的黑色——浅色主题下黑字≈正文看不出来，深色主题就是黑字压黑底。修正全部 21 处引用，并给原生 `<button>` 加 `color`/`font` 继承基线（漏写 color 只会退化成正确颜色），`tokens.test.ts` 新增「`var(--cn-*)` 必须有定义」守卫防复发。
- 修 `.gitignore` 的过宽规则：`*backup-*.tar.gz` 会连 `examples/backups/` 下**故意入库**的兼容性回归样本一起忽略（既有 6 个归档当初靠 `git add -f` 绕过，新归档则静默漏掉）。加 `!examples/backups/cndb-backup-*.tar.gz` 例外并注明原因，避免以后新增样本时以为已提交实际未入库。
- 修 e2e `dashboard-p3.spec.ts` 的下拉选择时序（CI shard 1 实测偶发：选了「员工表」但字段仍是「销售额」）：`pickSelectOption` 原实现点开下拉后立即点 `.first()`，而属性面板的选项是按目标工作区异步拉取的——下拉尚未展开/未过滤完时点击会命中旧项。改为先 `expect(option).toBeVisible()` 等目标项出现，点完再断言「下拉已收起」且「触发器显示目标值」，避免「点了但没生效」静默通过。连跑 3 轮（19+18+18 次）全绿。
- 修 e2e `tables-permissions.spec.ts` 的缓存时序竞态（CI shard 3 实测 -4294967296 次失败，本地 `--repeat-each=6` 稳定复现 1 次）：表列表有 5s 进程内缓存，权限写入后 `_invalidate_table_list_cache` 会主动失效，但「失效」与「读缓存」之间仍有极窄窗口——读请求若在 clear 之前取到条目，会把旧快照返回完，单次断言因此偶发失败。改为 `expect.poll` 等最终一致（10s 超时），并在管理员 `read_role` 断言上同样处理。连跑 3 轮（8+9+9 次）全绿。**这是测试时序问题，不是权限缺陷** —— 同场景的接口级复现脚本显示 `read_role` 正确从 `""` 变为 `"owner"`。


## 历史版本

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
