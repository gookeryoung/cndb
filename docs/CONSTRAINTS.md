# 硬约束台账（CONSTRAINTS）

> 全仓硬约束的**唯一编号源**（设计见 [ADR 0119](adr/0119-hard-constraint-registry.md)）：[AGENTS.md](../AGENTS.md)、`.agents/skills/`、ADR、[AI_DRIVEN_DEV_FLOW.md](AI_DRIVEN_DEV_FLOW.md) 引用约束一律写 H#，台账外只允许「一句话摘要 + H#」，不复制完整口径。
> 变更规则：H 条目新增 / 修改 / 删除属口径变更，**须人工确认**，LLM 不得自行放宽；删除后编号不复用，在文末「已删除」清单记一行。
> `make constraint-check` 校验本台账：四列列头、编号唯一、来源 ADR 存在（防孤儿）、机器命令存在。

## 使用方式（LLM 必读）

- **开工前对表**：设计若触碰任一 H#，先核对口径再动手；涉及 H5 时先走方案分级（S0/S1/S2）。
- **提交前自查**：改动涉及「机器」校验的 H 条目，跑对应命令至绿；「人工」卡点条目在收工清单标注并等待确认。
- **冲突处理**：两条约束冲突时从严执行；硬约束与 ADR 口径冲突时，先改 ADR 与本台账再写码。

## 流程与门禁

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H1 | 禁止 `--no-verify`、禁止跳过 pre-commit（prek）钩子 | 人工:提交钩子 | 全局 |
| H2 | commit message 用 conventional commits（L0 `docs:`；L1 `chore:`/`ci:`/`build:`；L2 `feat:`/`fix:`/`refactor:`/`test:`） | 人工:提交信息 | 全局 |
| H3 | 门禁分级 fail-safe：混合改动按最高级执行；拿不准按 L2 | 人工:提交前自查 | 全局 |
| H4 | L2 代码改动执行链 `make check-fast` → `make go`（定向测试）→ 文档更新 → `make push`；全量 `make test` / `make check` 由 CI 裁定，本地仅在阶段收尾 / 离线复现时执行；任一步失败修完重跑 | `make check-fast` | 全局 |
| H5 | 先方案后代码：新功能 / 行为变更按 S0/S1/S2 定级；S1 卡片确认、S2 卡片 + ADR 评审须人工拍板，AI 不得自行进入实现 | 人工:需求确认/方案评审 | 全局 |
| H6 | 不擅自修改 git config；未获明确授权不 force push、不直推 main/master、不打 tag（tag 属上线卡点） | 人工:上线 tag | 全局 |
| H7 | ADR `Proposed → Accepted` 前决策记录表无「待定」，卡片约束 C1..Cn 逐条有落点 | `make adr-check` | 全局 |
| H8 | ADR 被替代 / 需求作废即**直接删除**文件、索引行与全仓引用（代码注释 / 测试 / CSS / 文档），不留 Superseded / Deprecated，编号不复用；删除前先迁移仍在生效的 H 条目 / 不变量 | `make adr-check` | 全局 |
| H26 | 需求原文与约束编号 C1..Cn 的唯一副本在需求卡片 `docs/requirements/NNNN-*.md`，ADR 只引用不复制；需求澄清 / 变更先改卡片再同步 ADR。已落地且无 ADR / 无代码 / 无其它卡片引用的 S0/S1 卡片在收尾后删除（追溯走 git log），不留长期档案 | 人工:需求确认 | 全局 |
| H27 | 跨需求长期生效的 ADR 不变量（I#）须在 `Proposed → Accepted` 前登记入台账，来源写 `ADR NNNN I#`；ADR 删除前先迁移 | 人工:方案评审 | 全局 |
| H87 | 审批不可自审：修改申请审批（merge / 通过）时提交人不得操作自己的申请，命中 403 `self_review_forbidden` 且不落库；提交人自关（close）不受此限 | `make test` | ADR 0229 I1 |
| H88 | 无孤儿申请：任一 `open` 修改申请在创建时刻必须存在至少一个「可审批且非提交人」用户，否则 400 `no_eligible_reviewer` 拒绝创建 | `make test` | ADR 0229 I2 |
| H89 | 审批留痕统一：提交 / 指派 / 改派 / merge / close / reopen 六个动作在 `core_event` 各留一条（`actor` + `target` + `summary`），事件写入失败不得影响业务结果 | `make test` | ADR 0229 I3 |
| H90 | 收件箱同权不外泄：收件箱条目集合恒等于该用户在既有判定下本来就能处理的对象；不可读工作区 / 表 / 文档不出现（不返回 0 计数占位）；载荷不含字段名与行值 | `make test` | ADR 0229 I4 |
| H91 | 复审不阻断：`review_cycle_days` 只影响收件箱「待复审」条目，不参与任何读写 / 发布 / 可见性判定 | `make test` | ADR 0229 I5 |

## 覆盖率与测试

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H9 | 测试与实现**同轮**编写，不留「以后再补」 | 人工:评审 | 全局 |
| H10 | 后端覆盖率 ≥95%（`fail_under` + omit 白名单固定），前端双门槛见 `frontend/scripts/check-coverage.mjs`；不得注水（不写无断言用例、不改白名单放宽） | `make cov` | 全局 |
| H11 | e2e 是硬门禁，不得通过跳过用例规避失败（抖动由 CI retries 兜底） | `make e2e` | 全局 |
| H12 | 分层覆盖：判定层单测 / 接口层 / 迁移 / 备份往返（含旧备份兼容）/ 前端单测 / e2e | `make test` | 全局 |
| H28 | 拆分模块时 mock / monkeypatch 目标必须指向 canonical 模块；测试依赖的具名导出须在原文件用 `export { ... } from` 或 `__all__` 保留 | `make test` | 全局 |
| H69 | 模块分层单向无环：拆分后的子包内底层模块（如 `content/storage.py`）不得 import 同包其它模块，上一层的模块只能向下依赖，包内依赖图必须无环 | `make test` | ADR 0180 I2 |
| H70 | 单一可变状态：模块级可变状态（如 `_DOCS_DIR`、`_graph_cache`）全仓只有一份物理定义，其余子模块经延迟属性读取使用，不得在 import 期快照，也不得多处实例化 | `make test` | ADR 0180 I3 |

## 数据与迁移

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H13 | 迁移幂等 + downgrade 可还原 + 存量零迁移 | `make test` | 全局 |
| H14 | 新表须纳入 `backup_io`，旧备份按缺省还原 | `make test` | 全局 |
| H73 | 移除模块的存量数据可读：`workspaces.modules` 含已移除模块（当前为 `design`）时必须能被读路径丢弃并回退到非空合法集合（仅 `design` → `documents`），工作区可打开、设置可保存；写路径仍严格拒绝未知模块 | `make test` | 2026-12-02 人工确认（设计模块移除的存量兼容口径） |
| H74 | 旧备份必可导入：备份中出现已移除模块的数据键（当前为 `designs` / `library_refs`）时导入不得失败，须跳过并在导入结果中给出可见提示；新备份不写这些键且版本号不变（旧程序按缺键容忍） | `make test` | 2026-12-02 人工确认（设计模块移除的备份兼容口径） |
| H75 | 移除表的迁移可回退：drop 迁移的 `downgrade` 必须重建原表结构（空表、数据不承诺恢复），upgrade / downgrade 均可重复执行 | `make test` | 2026-12-02 人工确认（模块移除的迁移可回退口径） |
| H47 | 行删除永不物理丢失：单行 / 批量 / 治理合并的删除一律软删（原地 `_trashed` + `_trashed_at` 标记），物理删除只经回收站 purge 或保留期任务，且必须显式传行 id | `make test` | ADR 0139 I1 |
| H48 | 带基准的直编冲突不得静默覆盖：请求带 `If-Match` 时行版本不一致必须 409（`code=record_stale`）且不落库；所有改变行可见数据的写路径都要让行版本 `_rev` 单调递增 | `make test` | ADR 0140 I1 |

## 设计与前端

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H24 | 列表 / 菜单 / 下拉 / 表格选中项必须使用 `--cn-bg-selected`（一级流程可 `--cn-bg-selected-strong`）；相对 `--cn-bg-container` 的 WCAG 对比度普通 ≥1.35:1、强选中 ≥1.5:1，且强选中不得低于普通；禁止回退到 `--cn-bg-subtle` 或手写低比例 `color-mix` | `make frontend-coverage` | 全局 |
| H25 | 界面线条统一 1px，线色只允许**两档**且只由 `theme.ts` 一处派生：结构档 `--cn-border`（= `--cn-border-soft`，卡片 / 列表 / 表格 / 方盒 / 分割线）与控件档 `--cn-border-control`（按钮 / 输入 / 选择 / 日期 / 数字 / 搜索），取值浅色 `#d1d9e0` / `#6e7781`、深色 `#30363d` / `#8b949e`（`minimal` 结构档 `#d4d4d4`），presets 与 `index.css` 主题块不得再手写线色；结构档相对 `--cn-bg-container` 对比度须落在 1.35:1–1.6:1；hover / active / focus 才可用品牌色；禁止 1.5px 静态粗描边与静态重投影（状态指示条 / focus ring / 浮层轻投影等非静态边界可例外） | `make frontend-coverage` | ADR 0236 I1 |
| H29 | 样式只从设计标尺与主题 token 取值：CSS 间距 / 字号 / 圆角不写裸数值（例外 `0` / `auto` / `1px` / `50%`），新增档位先加进 `tokens.ts` 与 `:root`；字号用 `var(--cn-text-*)`、字重用 `var(--cn-weight-*)`、颜色只用 `var(--cn-*)`；字体只经 npm `@fontsource` 导入 latin 子集，不引 CDN、不保留 `public/fonts` | `make frontend-coverage` | 全局 |
| H102 | 主题主色作为背景时必须可读：主色底与该主题规定前景色（`SEGMENTED_ON_PRIMARY` / 按钮文字）的 WCAG 对比度 ≥ 4.5:1（13px 正文口径）；新增主题自动纳入单测；不达标只能把主色加深一档，不得靠改前景色规避 | `make frontend-coverage` | ADR 0236 I2 |
| H103 | `Layout` 子区域底色 / 前景取主题色板：折叠条 `triggerBg` 必须等于该主题 `siderBg`、`triggerColor` 取该主题文本色，禁止落回 antd 默认色板（默认 `#002140` 与 10 套主题全不匹配） | `make frontend-coverage` | ADR 0236 I5 |
| H104 | 表面分层下限：常驻外壳（侧栏 / 顶栏）相对 `--cn-bg-page` 的 WCAG 对比度 ≥1.06:1，静态分区底（`--cn-bg-subtle` 作底）相对 `--cn-bg-container` ≥1.03:1；禁止两套主题出现 1.00:1 的「表面融合」（侧栏与页面同色，边界只能靠一根 1px 线独扛）；新增主题自动纳入单测 | `make frontend-coverage` | ADR 0246 I1 |
| H105 | 交互填充下限：按击 / 悬停填充（`--cn-fill-hover`）相对 `--cn-bg-container` ≥1.08:1；导航激活填充（`--cn-fill-active`）相对 `--cn-bg-container` ≥1.35:1（与 H24 普通选中同门槛）；禁止用 `--cn-bg-subtle` 当 hover / 激活填充，禁止未定义变量靠硬编码 fallback 蒙过 | `make frontend-coverage` | ADR 0246 I2 |
| H106 | 主题派生色单源且必须存在：品牌色 / 表面色 / 填充色一律由 `theme.ts::themeCssVars()` 派生下发，`index.css` 主题块不得再手写派生色；样式表与行内 style 里的 `var(--cn-*)` 必须有定义处（**带回落值也不豁免**），回落到硬编码色等同隐藏第二种口径 | `make frontend-coverage` | ADR 0246 I4 / I5 |
| H107 | 文档原件预览零镜像增量：新增预览能力不得新增运行依赖、不得新增容器、不得在应用或 pdf-worker 镜像里新装系统包（含 LibreOffice 与字体包）；够用的能力必须取自既有依赖（`python-docx` / `reportlab` / `Pillow`）。docx 的保真渲染由进程内 reportlab 完成，不并入 pdf-worker | `make test` + 提交 diff 审查 | ADR 0249 I1 |
| H108 | 原件预览分层单一解析：OOXML 只在 `preview/docx_model.py` 解析一次；`docx_html` / `docx_pdf` 是纯渲染后端，不得自行解析 XML、不得导入 `docx` 库；新增块类型只改模型层 | `make test` | ADR 0249 I2 |
| H109 | 原件预览不静默丢内容：模型对任何含文本的 OOXML 元素必须产出可见文本或结构化占位；「原件 `w:t` 文本量 ≤ 模型文本量」是硬指标，不得以「简化预览」为由丢内容 | `make test` | ADR 0249 I3 |
| H110 | 预览内联样式值白名单：注入 HTML 的样式值只能是枚举（对齐 / 编号格式）或「数值 + 固定单位」，不得把 OOXML 原始字符串拼进样式属性（`html.escape` 不转义 `;` / `:`） | `make test` | ADR 0249 I4 |
| H111 | docx 预览不依赖转换容器：`PPTX_PDF_CONVERTER_URL` 为空时 docx 的 PDF 预览仍必须可用，不得复用被 `is_configured()` 门控的 PPTX 判定入口；未部署 worker 的环境能力不得低于升级前 | `make test` | ADR 0249 I5 |
| H112 | 流程图标签字号单一解析入口：字号只能经 `bpmnLabelFont.ts::resolveLabelFontSize()` 得出（元素 `cn:fontSize` → 文档 `cn:labelFontSize` → 默认 14），渲染 / UI 回显 / 导出不得各自读 `$attrs` 或写死数值；字号变更只能经 `commandStack` 的 `cn.setLabelFontSize` 命令（可撤销），不得直接改属性绕过撤销栈，也不得靠重建引擎实现 | `make frontend-coverage` | ADR 0251 I1 / I2 |
| H113 | BPMN 扩展属性写入必带命名空间声明：写任何 `cn:*` 属性前必须先补 `bpmn:definitions@xmlns:cn`（`bpmnLabelFont.ts::ensureCnNamespace()` 单点），否则 moddle 序列化会静默丢弃该属性；存量文档缺属性时渲染回落默认 14，不得批量改写正文 | `make frontend-coverage` | ADR 0251 I3 |
| H30 | 页面根容器用 `.cn-page`、空态 / 加载态用 `.cn-state`；断点只允许 `767.98px` / `575.98px`；不新增 `[style*="..."]` 兜底；代码高亮颜色只走 `--cn-code-*`，新增语言只加词法配置 | `make frontend-coverage` | 全局 |
| H31 | 首屏 / 受控 chunk 禁止静态引入重型依赖（echarts / jspdf / html2canvas-pro 等）与按需弹层（Dialog / Modal / Drawer / Manager / Editor），必须 lazy 到按需 chunk | `make frontend-static` | 全局 |
| H32 | `bundle-budget` 基线 / 上限只能经脚本调整：必须带 `--reason`，`--set-budget` 必须 `--only`，禁止手改 JSON；单次基线上调 >10% 须在 PR 说明 | `frontend/scripts/bundle-budget.mjs` | 全局 |
| H71 | 内置内容模板正文禁动态引用：`documents/services/content_builtins.py` 的正文只能是纯 Markdown，禁止 `{{table:…}}` / `[[双链]]` / `/w/` / `documents?` 等工作区 · 文档 · 用户相关引用，新增内置模板同样受约束（否则任意工作区新建即产生悬空引用） | `make test` | ADR 0185 I4 |
| H72 | 标题编号单一权威：一次导出的标题序号只能由一个层产生——正文（含内容模板骨架）出现显式序号时导出模板编号必须让位，不得叠加、不得报错、不得改动用户正文；是否让位只由正文标题块判定（全篇 all-or-nothing，与模板配置 / 文档状态 / 权限无关）；判定只发生在 docx / pdf 渲染期，`format=md` 与压缩包导出不写序号；判定失败按「不叠加」静默降级（记 debug 日志，不中断导出） | `make test` | ADR 0186 I1 |
| H76 | 体裁判定单一入口：`content_type` → kind 的映射只在 `documents/kinds.py::kind_of()` 一处定义；写 / 读 / 索引 / 导出 / 导入任何路径只许读 kind，禁止再写裸 `content_type == "…"` 分支（每加一个新体裁都要把所有比较式改一遍，漏一处就是跨体裁互相覆盖，例如导入同名 Markdown 把流程图正文换成文本） | `make test` | ADR 0203 I1 |
| H77 | 未知体裁 fail-safe：后端遇到不认识的 `content_type` 一律拒绝写入（400），不得静默当成 markdown；前端遇到不认识的 `content_type` 一律按只读渲染，禁止回落 Markdown 编辑器（发布时后端先、前端后，旧前端把新体裁当未知只读是 fail-safe 而非 bug） | `make test` | ADR 0203 I2 |
| H78 | 依赖平台口径唯一：`pyproject.toml` 中每个依赖只允许**一行**声明，禁止「同包双行 + `sys_platform` marker」的写法；平台差异只能来自真实差异（如 Windows 专有包），不得再为某个旧 OS 版本保留上限 | `make check-fast` | 2026-12-06 人工确认（放弃旧平台兼容后的依赖口径） |
| H79 | 支持矩阵三处一致：`pyproject.toml` / `README.md` / `src/cndb/__init__.py` 声明的 OS 与 Python 支持范围必须一致，任何一处改动都须同步其余两处 | `make check-docs` | 2026-12-06 人工确认（放弃旧平台兼容后的支持矩阵口径） |
| H80 | 写路径一请求一连接：持有 `Session` 的写路径，任何时刻借出的连接数 ≤ 1；禁止「session 在手上又 `engine.begin()` / `engine.connect()`」的写法（池 15 位 ÷ 每请求 2 位 = 并发 7 即饱和，第 8 个卡 15 s 后 500） | `make test` | ADR 0226 I1 |
| H81 | 写事务单一：一次写操作的「主行 + link + lookup 冗余列」必须在同一事务内提交或回滚，不得拆成两个独立事务（否则失败时留下孤立行，且长期不可见） | `make test` | ADR 0226 I2 |
| H82 | 连接池配置不得用于掩盖连接泄漏：不得通过加大 `pool_size` / `max_overflow` / `pool_timeout` 解决「每请求多占连接」问题（实测 5+10 / 15+15 / 32+32 / 64+64 均无改善） | `make test` | ADR 0226 I3 |
| H83 | 限流跨进程精确：多 worker 下限流计数必须共享同一窗口，总数超阈值即拒；不得因分片而放宽（进程内计数在 N worker 下等于阈值 ×N，防爆破失效）。且限流判定不得放进全局中间件（单次约 2.6 ms，会给每请求加固定成本） | `make test` | ADR 0227 I1 |
| H84 | 写闸跨进程互斥：同一 `table_id` 任一时刻只允许一个导入持闸，必须带可过期租约（进程被强杀后能被接管，否则该表永久不可导入）；释放须按 owner 删除，避免误删他人租约 | `make test` | ADR 0227 I2 |
| H85 | 后台任务跨进程去重：同一轮定时刷新在 N 个 worker 中只执行一次；拿不到租约的 worker 跳过本轮而非退出 | `make test` | ADR 0227 I3 |
| H86 | 降级必须如实标注：多 worker 下允许「各持一份」的组件（缓存、慢查询聚合）不得伪装成已共享；`/api/health/ready` 的 `degraded_components` 在该场景下不得为空 | `make test` | ADR 0227 I4 |
| H92 | 单一缩放源：一个画布只有一个缩放真相（引擎 `canvas.viewbox().scale`），任何按钮 / CSS / 滚动都只读它，禁止出现第二套倍率 | `make frontend-coverage` | ADR 0230 I1 |
| H93 | 历史真相来自引擎：撤销 / 重做的可用态与执行只经引擎 `commandStack`，前端不得缓存自己的撤销栈 | `make frontend-coverage` | ADR 0230 I2 |
| H94 | 布局可回滚：任何重写 DI 坐标的操作必须能一次性回滚到操作前正文，不允许「排完觉得不对只能关页面」 | `make frontend-coverage` | ADR 0230 I3 |
| H95 | 破坏性操作有守卫：多池 / 无元素 / 不满足选中数时不得执行，须 disabled + tooltip 说明原因，禁止静默失败或静默产出错图 | `make frontend-coverage` | ADR 0230 I4 |
| H96 | 体积与兼容不回归：新增前端依赖只允许在编辑器 chunk 内动态加载，须通过 Chrome 81 兼容门禁并单列 bundle budget 条目 | `frontend/scripts/bundle-budget.mjs` | ADR 0230 I5 |
| H97 | 文档质量判定单一实现：文档质量规则只存在于 `scripts/check_docs_quality.py`，`gates.py` / prek / CI 只调用不复制；规则增删只改一处 | `make check-docs` | ADR 0231 I1 |
| H98 | 文档门禁只报不改：门禁不得自动改写文档内容（不提供 `--fix`），漂移只报给人 / Agent 显式处理 | `make check-docs` | ADR 0231 I2 |
| H99 | 历史快照只读：`docs/releases/**` 不参与任何文档质量判定；`docs/adr/**`、`docs/requirements/**` 不参与链接 / 空白 / 死引用判定，不得为变绿改写历史归档 | `make check-docs` | ADR 0231 I3 |
| H100 | 文档体积预算只降不升：上限只允许通过修改 ADR 0231 调整，不得在脚本内静默放宽；超限处理顺序固定为「拆文件 → 再谈上限」 | `make check-docs` | ADR 0231 I4 |
| H101 | 文档免检白名单必须带理由：任何免检路径 / 文件条目必须携带非空理由字符串，空理由即判定失败 | `make check-docs` | ADR 0231 I5 |
| H114 | 思维导图类别只改画法：切换结构类型（`%% cndb:type=`）前后节点树必须完全相等（文本 / 形状 / 顺序 / 层级），类别不得增删改节点 | `make test-frontend DIR=frontend/src/components/Document` | ADR 0256 I1 |
| H115 | 思维导图类别解析单一入口：类别与方向只经 `mindmapLayout.ts::resolveMindmapKind()` 判定（后端镜像 `services/mindmap/spec.py::resolve_mindmap_style`）；未知 / 畸形取值静默回落 `mindmap`，不得报错、不得改正文、不得降级为代码块 | `make go` | ADR 0256 I2 |
| H116 | 思维导图指令行不丢：`%% cndb:type=…` 必须被任何面板写路径（改文本 / 增删 / 拖拽 / 升降级 / 切类别）逐字节保留；解析失败一律不回写正文 | `make test-frontend DIR=frontend/src/components/Document` | ADR 0256 I3 |
| H117 | 思维导图布局规格唯一：常量表与 `roundHalfUp` 取整单源（ADR 0256 §2），TS 预览与 Python 导出两份实现必须读同一批 golden fixtures 对拍、容差 0；差异按缺陷处理，禁止只改一侧或放宽容差 | `make go` + `make test-frontend DIR=frontend/src/components/Document` | ADR 0256 I4 |
| H118 | 思维导图服务端出图零增量：docx / pdf 内嵌位图只经既有依赖（Pillow 光栅 + `pdf_fonts` 字体链 + python-docx / reportlab 插图），不得新增依赖 / 容器 / 字族，不得复用 pdf-worker，不得新增单图导出端点 | `make test` + 提交 diff 审查 | ADR 0256 I5 |
| H119 | 演示文稿几何单一来源：slides 的页面几何只由 `frontend/src/pages/documents/slides/slidesLayout.ts` 求解，服务端只校验 + 机械翻译，不得做排版决策；同一份 `SlideLayoutTree` 经 pptx 与 pdf 两条出口，元素数量 / 位置 / 字号必须一致 | `make test` + `make test-frontend DIR=frontend/src/pages/documents/slides` | ADR 0254 I2 |
| H120 | 演示文稿 PPTX 必须原生可编辑：标题 / 正文 / 图片 / 表格必须是 PPTX 原生形状，禁止整页位图化（禁止把预览快照当作 PPTX 页面内容） | `make test` | ADR 0254 I3 |
| H121 | 演示文稿导出瞬间冻结数据：`tableRef` / `chartRef` 按**导出者**权限取数并冻结为静态快照，产物内不得残留活引用；无权 / 已删 / 失效一律 fail-closed 落占位并记 `degraded`，禁止回退创建者权限（H59 / H64 口径） | `make test` | ADR 0254 I4 |
| H122 | 演示文稿零容器零新增依赖：不新增运行依赖、不新增容器、不新装字族（H107 延伸）；PPTX 由自研受控 OOXML emitter 生成，PDF 走进程内 reportlab，PNG 走浏览器侧快照，禁止引入第三方幻灯片引擎或复用 pdf-worker | `make test` + 提交 diff 审查 | ADR 0254 I5 |
| H123 | 思维导图样式不碰几何：切换样式（`%% cndb:theme=`）前后 `LayoutResult`（width / height / nodes / edges / degraded）必须逐字节相等；样式只允许决定涂装（节点填充 / 文字色 / 描边 / 连线色 / 圆角），不得参与任何布局计算，布局 golden fixtures 必须零改动 | `make test-frontend DIR=frontend/src/components/Document` | ADR 0258 I1 |
| H124 | 思维导图样式色板双侧镜像单源：调色板 hex 只允许出现在 `frontend/src/components/Document/mindmapTheme.ts` 与 `src/cndb/plugins/documents/services/mindmap/theme.py` 两处，两文件的样式 id 集合与逐档色值必须完全相等（镜像测试对拍，差异即缺陷）；组件 / CSS 只消费 `paint` 结果或既有 `--cn-*` 变量，不得新增界面 token | `make go` | ADR 0258 I4 |
| H125 | 思维导图线形不碰布局：切换连线线形（主题的 `lineShape` / `lineWidth` / `arrow` / `cornerRadius`）前后 `LayoutResult`（width / height / nodes / edges / degraded）必须逐字节相等；线形只在渲染期重塑（`edgeShape.ts` / `edge_shape.py`），不得写进 `layoutMindmap()` / `layout_mindmap()`，布局 golden fixtures 必须零改动 | `make test-frontend DIR=frontend/src/components/Document` + `make go` | ADR 0259 I1 |
| H126 | 思维导图线形重塑双侧镜像单源：四种线形的构造只存在于 `frontend/src/components/Document/edgeShape.ts` 与 `src/cndb/plugins/documents/services/mindmap/edge_shape.py` 两处，同一批 fixtures 对拍容差 0（差异即缺陷，禁止只改一侧）；`elbow` 必须复用 `axesFor(dir)` 与布局同一套盒边界公式**精确重建** tidy-tree 折线（不得用端点差值反推主轴），`fishbone` 的线形恒为 `native` | `make go` | ADR 0259 I2 / I5 |

## 权限与安全

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H15 | 行级权限天花板：行级授权永不放行「表外的人」（有效行读 ⇒ 表 `READ`） | `make test` | ADR 0004 I1 |
| H16 | 存量不变：未配置任何行规则的存量表行为与升级前逐条一致 | `make test` | ADR 0004 I3 |
| H17 | 无泄露：读范围外的行不可见（列表不含）；越界单行读写按 404 处理，不做存在性提示 | `make test` | ADR 0004 I6 |
| H18 | 权限规则变更后清记录缓存，防收紧后泄漏 | `make test` | ADR 0004 |
| H19 | 原件族文档只读：`content_type` 属原件族（pdf / image / xlsx / pptx 等）不参与 Markdown 写路径，保存 / 提交 / 回滚一律 409 | `make test` | ADR 0025 I2 |
| H33 | 文档可见性收口：草稿 / 归档仅创建者与工作区 `OWNER` / 超管可见，不可见即 404；列表 / 目录树 / 检索 / 详情 / 版本 / 差异 / 导出等全部读路径统一按同一可见性过滤 | `make test` | 全局 |
| H34 | 仅已发布文档可创建分享；草稿 / 归档或取消发布后分享链接一律失效（404） | `make test` | 全局 |
| H35 | 文档写路径 409 口径：内容未修改不可提交（`no_changes`）、直编基准过期（`stale_version`）、带未提交草稿发布（`uncommitted_draft`）均返回 409 | `make test` | 全局 |
| H45 | PPTX 衍生 PDF 失败必降级：转换不可用 / 失败 / 超限 / 队列满不得阻断预览，前端始终保留客户端逐页预览与下载，错误不弹页面 | `make test` | ADR 0129 I3 |
| H46 | 不可信 PPTX 只在独立转换容器解析：容器无外网、非 root、只读根、最小权限；API 进程不执行 `soffice` | 人工:上线安全清单 | ADR 0129 I5 |
| H49 | 团队层天花板与两平面分离：团队角色（`team_owner` / `team_admin`）永不放行工作区外数据，且默认无数据面读（读行 / 读文档 / 导出 / 下载附件仍 404）；管理面（成员 / 设置 / 备份）与数据面（资源读写）由不同来源决定、互不派生 | `make test` | ADR 0153 I1/I2 |
| H50 | 权限可归因与存量不变：任一有效工作区权限都能归因到一条来源记录（显式成员角色 / 团队策略默认 / 工作区可见性）并用其生成 403 文案；未挂团队、策略缺省的存量工作区判定结果与升级前逐条一致 | `make test` | ADR 0153 I3/I4 |
| H51 | 工作区判定单一入口：列表 / 详情 / 成员 / 统计 / 备份 / 搜索 / 导入导出的工作区级门控一律经 `resolve_capabilities`，不得在路由内直查 `WorkspaceMember` 做判定 | `make test` | ADR 0153 I6 |
| H52 | 层级与删除安全：一个工作区至多归属一个团队且团队不嵌套（判定链深度恒为 2）；删除团队只解绑工作区（`team_id` 置空）不删任何业务数据 | `make test` | ADR 0153 I5/I7 |
| H53 | 链接不新增绕过行级规则的通路：跨工作区链接取数的有效权限恒等于用户在**源工作区**的有效角色（A 期由链接创建的 viewer 成员、B′ 期由源 owner 签署的 `team_grant`），取数必须复用行级读范围与隐藏字段裁剪（`row_read_scope_where` / `get_hidden_field_names`），禁止另写一套裁剪 | `make test` | ADR 0154 L1 |
| H54 | 链接只读：只暴露 `GET /{wid}/links/{id}/fields`、`/rows`、`/export`，禁止为链接挂任何写路径（写方法必须 404/405） | `make test` | ADR 0154 L2 |
| H55 | 链接到期即失效：`expires_at` 过期后所有链接读路径返回 404，与成员行是否已被 `cndb ops tick --task workspaces.links` 回收无关 | `make test` | ADR 0154 L3 |
| H56 | 链接授权可回收不误伤：撤回 / 过期只删除 `created_member_ids` 中**仍为 viewer** 的成员行，原有成员与被提升者一律保留 | `make test` | ADR 0154 L9 |
| H57 | 团队数据授权只产数据面：`workspace_team_access.role ∈ {viewer, editor}`，只产 `data_role`，不得产出任何管理面能力位、不得放宽行级 / 字段规则、不得放宽 `visibility=private`；扩到管理面须另立评审（ADR 0163 D2 修订：editor 放行，2026-11-26 人工确认） | `make test` | ADR 0154 D11、ADR 0163 D2 |
| H58 | 分析页读链接数据与只读网格**同权**：必须经 `resolve_link` + 行级读范围 + 字段隐藏，不得在 analytics 内另写取数或放宽（失效 404 / 无读权 403，不返回空数据） | `make test` | ADR 0158 L1 |
| H59 | 分析模板只共享定义：执行按**打开者**身份解析数据源，无权一律 fail-closed，禁止回退创建者权限或降级为空结果 | `make test` | ADR 0158 L2 |
| H60 | 分析结果缓存（若引入）：键必须含 `user_id` + 数据源 / `link_id` + 链接口径签名；链接撤回 / 过期事件必须失效相关分析缓存 | `make test` | ADR 0158 L5 |
| H61 | 复合数据源（union / join）逐输入同权：每个输入都经 `resolve_link` / 表 `READ` + 行级 + 字段隐藏；任一输入失效或不可读 → **整体 fail-closed**（404/403），禁止返回部分结果或静默补空 | `make test` | ADR 0159 L1/L2 |
| H62 | 跨工作区关联只允许 `left` / `inner` 且由左表驱动：右表未匹配行与不可见行不得影响结果行数或数值（行存在性不外泄） | `make test` | ADR 0159 L3 |
| H63 | 复合数据源的列名与列序固化进模板配置（`config.source.columns`），保存 / 执行 / 导出三处一致；join 冲突列按 `left.` / `right.` 消歧 | `make test` | ADR 0159 L4 |
| H64 | 工作区数据面单一判定：表 / 文档 / 文件 / 议题 / 修改申请 / 分析 / 数据源 / 搜索等资源级读写门槛一律以 `resolve_capabilities` 的 `data_role` 为最终结论，禁止以原始 `WorkspaceMember.role` 直接放行 | `make test` | ADR 0161 I1 |
| H65 | 管理面天花板：`MANAGE_MEMBERS` / `EDIT_SETTINGS` 不得授予、转让或移除工作区 owner，不得放宽数据暴露（`visibility` / `allow_edit`）或变更团队归属；这些动作仅工作区 owner（`TRANSFER_OWNERSHIP` / `WIDEN_ACCESS` / `DELETE_WORKSPACE`）可执行 | `make test` | ADR 0161 I2 |
| H66 | 私有工作区数据面恒为空：`visibility=private` 时非 owner 的 `data_role` 固定为 `None`，显式成员角色、`team_grant`、`public`、策略默认均不得放宽；资源层同样按此返回 404/403 | `make test` | ADR 0161 I3 |
| H67 | 管理动作不得自授权：任何管理面操作不得使操作者本人获得其此前不具备的数据面权限（含把自己加入所辖工作区、放宽可见性后按团队成员身份取数） | `make test` | ADR 0161 I4 |
| H68 | 文档级排版模板绑定解析失败必须静默回落（工作区默认 → 内置 `research`）：导出不得报错、不得区分「不存在 / 跨工作区 / 已删除」，写入口提交非法 ref 一律 400；绑定只影响 docx / pdf 视觉，不参与任何权限、可见性与列表过滤判定 | `make test` | ADR 0177 I3 |

## 发布与部署

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H21 | bundle budget 不超基线 +5% | `frontend/scripts/bundle-budget.mjs` | ADR 0116 |
| H22 | 单机部署串行（`concurrency: deploy-tencent-prod`），失败自动回滚 | `.github/workflows/deploy-tencent.yml` | 全局 |
| H23 | 门禁卡住先看 `make env-guard` 体检结论（如 `LD_LIBRARY_PATH` 注入旧 libsqlite3），不用 pytest 参数 / 超时绕过 | `make env-guard` | 全局 |
| H36 | 生产部署安全：`AUTH_ENABLED` 不可关闭；`JWT_SECRET` 必须随机非占位符；`.env` 权限 600 且不入库；`DEBUG=false`；`CORS_ORIGINS` 不得为 `*`；反代模式应用端口仅绑回环且安全组不放行 | 人工:上线安全清单 | 全局 |
| H37 | 云资源最小权限与备份：腾讯云子账号仅授 `tat:RunCommand` / `tat:DescribeInvocationTasks`；TCR / COS 私有读写；每日备份须实际验证可恢复 | 人工:上线安全清单 | 全局 |

## 质量检查

| # | 约束 | 校验 | 来源 |
|---|---|---|---|
| H38 | 流水线检查只读、不改业务数据；发现物只记录定位信息（字段 / 行 ID / 引用原文），不携带单元格值与文档正文；保存期完成结构校验；同一定义同一时刻最多一个活跃运行 | `make test` | ADR 0076 |

## 已删除

| # | 原因 | 日期 |
|---|---|---|
| H39 | 随工作区模板 / 数据流程 / 生命周期 / 项目上下文一并移除（人工确认） | 2026-11-09 |
| H40 | 同上 | 2026-11-09 |
| H41 | 同上 | 2026-11-09 |
| H42 | 同上 | 2026-11-09 |
| H43 | 同上 | 2026-11-09 |
| H44 | 同上 | 2026-11-09 |
| H20 | 随设计模块移除（人工确认）：装配版本可复现口径不再适用 | 2026-12-02 |

> 当前无缺口；删除条目时在此记一行（编号 / 原因 / 日期），编号不复用。
