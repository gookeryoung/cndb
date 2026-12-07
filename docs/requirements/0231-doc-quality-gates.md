# 需求卡片：文档质量门禁（doc-lint）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片（H26）。

- 编号：0231（S2，方案见 `docs/adr/0231-doc-quality-gates.md`）
- 来源 / 提出人：用户（「请结合其他同类应用，进一步丰富文档质量检查动作」）
- 日期：2026-12-07
- 关联 ADR：`docs/adr/0231-doc-quality-gates.md`（Proposed，待评审）

## 需求原句（逐字）

> 请结合其他同类应用，进一步丰富文档质量检查动作

## 现状：已有 6 个文档治理动作

| 动作 | 覆盖 | 命令 |
|---|---|---|
| `check_gitkeep` | 关键 `.gitkeep` 存在 | `make gitkeep-check` |
| `check_adr_landing` | ADR Status / 落地状态表 / 交接 / Related 路径 / CHANGELOG 引用 | `make adr-check` |
| `adr_index --check` | `docs/adr/INDEX.md` 新鲜度 | `make adr-check` |
| `context_split --check` | `docs/context/*.md` 新鲜度 | `make check-fast` |
| `check_constraints` | H 台账格式 / 编号唯一 / 来源 ADR / make 目标存在 | `make constraint-check` |
| `check_deps_policy` | 依赖声明无双行 / marker 分裂（H78） | `make deps-policy-check` |

**缺口**：以上全部是「治理数据的结构与新鲜度」，**没有一条检查文档本身的 Markdown 正确性**——断链、表格列数不齐、尾随空白、CRLF、文档里指向已删 make 目标 / 脚本的死引用、体积预算超限，全部靠人眼。H79（支持矩阵三处一致）明确写着「不在脚本内做」，只靠人工 CR。`make check-docs` 目前只是这 6 个动作的别名。

## 同类应用怎么做的（对标）

| 生态 | 现成动作 | 能否直接搬 | 本卡取舍 |
|---|---|---|---|
| markdownlint-cli2 | MD009 尾随空白、MD040 围栏语言、MD047 文件末尾换行、MD051 链接片段、MD056 表格列数、MD001 标题跳级、MD012 连续空行 | 规则对得上，但需 Node 依赖 + 398 个 md 存量噪声 | **搬规则不搬工具**：Python 标准库实现同一批判定，只取有判别力的子集 |
| lychee / linkinator / docusaurus `onBrokenLinks: 'throw'` / mkdocs `--strict` | 内链必须可达 | 外链要联网、CI 不稳定；内链可本地判定 | 只做**仓库内相对链接 + 页内锚点**，外链不做 |
| pre-commit-hooks（`end-of-file-fixer` / `trailing-whitespace` / `check-added-large-files`） | 空白卫生、超大文件 | 直接对应 | 搬，并接到本地 prek 钩子（不需要远端仓） |
| Sphinx `-W` / rustdoc `broken_intra_doc_links` | 文档里引用的符号必须存在 | 本项目「符号」= make 目标 / `scripts/*.py` / `docs/*.md` | 做**治理文档死引用**检查（ADR 历史快照除外） |
| doctoc / markdown-toc | 目录与正文同步 | 已由 `adr_index --check` / `context_split --check` 覆盖 | 不重复 |
| vale / textlint / harper（文风与拼写） | 语言质量 | 中文文风误报极高；项目正文中文为主 | **不做**（P2 也不排） |
| `check-added-large-files` 类体积闸门 | 单文件上限 | 与 `.agents/README.md` 的上下文成本表同源 | 做**文档体积预算**（按角色分档，见 C5） |

## 可实施约束（C1..Cn）

单脚本 `scripts/check_docs_quality.py`（纯标准库、无新依赖），作为 `scripts/gates.py` 的第 5 个 governance step（名称 `docs`，**进 `make check-fast` 与 `make check-docs`**），并暴露 `make doc-lint` 供定向调用。沿用 `check_adr_landing.py` 的既有约定：默认 error 阻塞、warn 只打印，`--strict` 把 warn 升级为失败。

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「丰富文档质量检查动作」 | 新增 `scripts/check_docs_quality.py`：单一入口、纯标准库、全仓 md 扫描在 **≤0.5s** 内完成；输出「`[doc] <规则> <path>:<line> …`」+ 一行 `doc-lint ok N files` 汇总 | `scripts/check_docs_quality.py` | 新脚本单测（`tests/test_check_docs_quality.py`，正反例各覆盖每条规则） |
| C2 | 「检查动作」 | **Markdown 语法类**（error）：代码围栏成对闭合；表格每行列数与分隔行一致（按 CommonMark 代码段长度处理 `` ` `` / ```` `` ```` 与 `\|` 转义）；标题层级不跳级（# → ### 记 warn） | 同上 | 单测；存量 16 处表格不齐 / 32 处跳级（全在 `docs/releases/**`）在 P1 期间清零或按 C7 排除 |
| C3 | 「检查动作」 | **链接类**（error）：仓库内相对链接目标必须存在；`#锚点` 按 GitHub slug 规则在目标标题中存在（含重复标题的 `-1` 后缀）；跳过 http(s) / mailto / 行内代码 / 围栏 / 含 `<占位符>` 的模板链接 | 同上 | 单测；存量实测断链 2 处（`docs/releases/0.5.0.md`）、锚点 0 处 |
| C4 | 「检查动作」 | **空白卫生类**（error）：文件末尾 single newline、无 CRLF、无尾随空白、正文无 Tab 缩进；连续 ≥3 空行记 warn（不自动改，与 prek 的 `end-of-file-fixer` / `trailing-whitespace` 同口径） | 同上、`.pre-commit-config.yaml` | 单测；存量实测：尾随空白 1 文件（`docs/DEPLOY_TENCENT.md` 9 行）、缺末行换行 1（`docs/adr/0209-table-graph-field-level.md`） |
| C5 | 「检查动作」 | **体积预算类**（warn）：`AGENTS.md` ≤ 8 KB；单份 ADR ≤ 80 KB；`docs/context/*.md` 单分片 ≤ 25 KB（对齐 `.agents/README.md` 的上下文成本表）；`CHANGELOG.md` 未发布节 ≤ 512 KB。超限只报「拆哪个文件」，不做自动拆分 | 同上 | 单测；存量实测：AGENTS 7.6 KB（临界）、最大 ADR 77 KB、`docs/context/documents.md` 25.3 KB（**已超**）、CHANGELOG 469 KB |
| C6 | 「检查动作」 | **死引用类**（error）：治理文档（`AGENTS.md`、`.agents/**`、`docs/*.md`、`README.md`、`CONTEXT.md`）行内代码中的 `make <target>`、`scripts/<x>.py`、`docs/<path>` 必须真实存在；`docs/adr/**`、`docs/releases/**`、`docs/requirements/**` 是历史快照，**整目录跳过** | 同上 | 单测 + 实测零误报（别名目标 `docker-dev dd:` 也要能识别） |
| C7 | 「检查动作」 | **排除口径**（不写进配置文件的隐式规则）：只扫 `*.md`，跳过 `node_modules/`、`.venv/`、`.git/`、`htmlcov/`、`docs/releases/**`（历史归档的断链不修）、并允许脚本内一张「路径 glob → 理由」白名单表，新增条目必须写理由 | 同上 | 单测：白名单条目必须带非空理由 |
| C8 | 「动作」接入门禁 | `gates.py` 的 `_governance_steps()` 追加 `docs` step（F0 预算 ≤2s 不变，实测该 step ≤0.5s）；`make doc-lint` 定向可用；`make check-docs` 自动包含；CI `changes` 的 `adr_re` 扩到 `docs/`、`AGENTS.md`、`.agents/`、`README.md`，让纯文档改动也能被文档门禁接住 | `scripts/gates.py`、`Makefile`、`.github/workflows/ci.yml`、`.agents/README.md` | `make preflight` / `make check-docs` 变绿；`make gate-report` 里出现 `docs` step 耗时 |
| C9 | 「结合同类应用」 | **H79 自动化**（error）：`pyproject.toml` 的 `requires-python` + Python classifiers、`README.md` 支持矩阵、`src/cndb/__init__.py` 的矩阵注释三处声明一致；`docs/CONSTRAINTS.md` 里 H79 的「必跑」列保持 `make check-docs` 成立 | `scripts/check_docs_quality.py` | 单测：任一处改动而其余未同步即红 |
| C10 | 边界（不做） | 不做：英文拼写 / 中文文风（vale、textlint）、外链可用性（联网抖动）、`--fix` 自动改写（P1 只报不改）、引入 markdownlint / Node 依赖、CI 新建 workflow（复用现有 ADR Landing job） | — | 需求方确认 |

## 分级与实施

- **P1（本卡范围）**：C1–C9 全部，一次落地；文档侧存量问题（C3 两条断链、C4 两处空白、C2 表格 16 处、C5 `documents.md` 超 25 KB）**同轮清零**，不留白名单糊过去。
- **P2（不在本卡）**：术语别名检查（`CONTEXT.md` 目前没有「不要写作」列，需先加结构化字段）、文档复审到期提醒（与 ADR 0229 的 `review_cycle_due` 是产品能力，不是门禁）。

**风险**：C2 的表格列数判定必须按 CommonMark 代码段长度配对，否则 `` ```` ```chart ```` `` 这类多反引号写法会把 43 处围栏误判成不齐（实测不复用长度配对时误报从 16 涨到 127）。C6 的 make 目标识别必须先抽 `Makefile` 的**别名行**（`docker-dev dd:`），否则 `make dd` 类引用全部误报。

## 现状影响面（实测，2026-12-07）

| # | 项 | 数值 |
|---|---|---|
| 1 | 扫描面 | 398 个 `*.md`（排除 node_modules / .venv / .git） |
| 2 | 仓库内相对链接断链 | 2（`docs/releases/0.5.0.md` → 已删需求卡 0157 / 0160） |
| 3 | 页内锚点断链 | 0 |
| 4 | 表格列数不齐 | 16（含 `docs/adr/0220-brotli.md:18`、`CONTEXT.md:116`、`docs/context/documents.md:46`） |
| 5 | 围栏未闭合 | 0 |
| 6 | 围栏未标语言 | 43（仅 warn，存量太大，本卡**不做**） |
| 7 | 尾随空白 / 缺末行换行 / CRLF | 1 文件 9 行 / 1 文件 / 0 |
| 8 | 标题跳级 | 32（全在 `docs/releases/**`，随 C7 排除后为 0） |
| 9 | 孤儿 `docs/*.md` | 0（本卡只做回归守护） |
| 10 | 体积 | AGENTS 7.6 KB、最大 ADR 77 KB、`docs/context/documents.md` 25.3 KB、CHANGELOG 469 KB |

## 未决问题

结论已写入 ADR 决策记录，本节只留索引（细节不复制，H26）：

- [x] 严重度分档 → 按上表（语法 / 链接 / 空白 / 死引用 / 矩阵 = error，体积 / 跳级 = warn）。见 ADR 0231 D2。
- [x] 空白卫生是否同时接 prek → **接**，只跑 `md-eol` / `md-ws` 子集、只对暂存文件。见 ADR 0231 D8。
- [x] `docs/context/documents.md` 超 25 KB → **拆域分片，不放宽预算**（对齐 ADR 0220 D5）。见 ADR 0231 D6。
- [x] `requires-python` ↔ classifier 换算 → 开上界端点 -1：`>=3.12,<3.15` → `{3.12, 3.13, 3.14}`，三处必须相等。见 ADR 0231 D7。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [ ] 需求方确认卡片 + ADR 评审（S2：需求确认 + ADR 评审，H5）
