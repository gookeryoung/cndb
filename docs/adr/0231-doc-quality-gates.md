# ADR 0231: 文档质量门禁（doc-lint）

Status: Implemented（全期落地，2026-12-07）
Date: 2026-12-07
Related: `scripts/gates.py`、`Makefile`、`.github/workflows/ci.yml`、`.pre-commit-config.yaml`、`.agents/README.md`、`docs/CONSTRAINTS.md`、`docs/requirements/0231-doc-quality-gates.md`
需求卡片: `docs/requirements/0231-doc-quality-gates.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字，ADR 不复制第二份）。

卡片约束沿用各自编号（C1..Cn），本表只补「设计怎么落地」：

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 单一入口、纯标准库、≤0.5s | `scripts/check_docs_quality.py`：一个 `main()` + 规则表驱动；只 import 标准库；全仓 398 个 md 单进程扫描（D1） |
| C2 | Markdown 语法类 | 规则 `md-fence` / `md-table` / `md-heading`，判定口径见 D3 |
| C3 | 链接类 | 规则 `md-link` / `md-anchor`，口径见 D4 |
| C4 | 空白卫生类 | 规则 `md-eol` / `md-ws` / `md-blank`；同口径另挂本地 prek 钩子（D8） |
| C5 | 体积预算类 | 规则 `doc-budget`，四档上限见 D6 |
| C6 | 死引用类 | 规则 `doc-ref`（`make <target>` / `scripts/*.py` / `docs/*`），口径见 D5 |
| C7 | 排除口径 | 扫描面与白名单机制见 D3 末段 + D5 末段；白名单条目必须带理由（I5） |
| C8 | 接入门禁 | `gates.py` 第 5 个 governance step `docs`；`make doc-lint` 定向；CI 复用 ADR Landing job（D9） |
| C9 | H79 自动化 | 规则 `doc-support-matrix`，换算口径见 D7 |
| C10 | 边界（不做） | 文风 / 拼写 / 外链 / 自动改写 / Node 依赖 / 新 workflow，见 D10 |

## Context

现状逐条核对（以代码为准，标注 `文件:行号`）。「与卡片的关系」列沿用卡片「现状影响面」编号。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | F0 的 governance 只有 4 步：gitkeep / adr / constraint / deps-policy | `scripts/gates.py:148` | 无任何 Markdown 正确性判定 | #1 确认 |
| 2 | `make check-docs` 只是 `gates.py --no-frontend --only-governance` 的别名 | `Makefile:269` | L0 文档改动只跑 4 个治理步 | #2 确认 |
| 3 | 已有 6 个治理动作（gitkeep / ADR landing / INDEX 新鲜度 / 术语分片新鲜度 / H 台账 / 依赖策略）全部是「治理数据的结构 + 新鲜度」 | `scripts/check_*.py` | 文档本体的断链 / 表格 / 空白无人守 | #3 确认 |
| 4 | H79 支持矩阵三处一致只靠人工 CR，依赖策略脚本里明写「不在本脚本内做」 | `docs/CONSTRAINTS.md:67`、`scripts/check_deps_policy.py:16` | 三处声明可静默漂移 | #9 新增（本 ADR 一并自动化） |
| 5 | CI `adr_re` 只认 `docs/adr/`、`docs/context/`、`docs/releases/`、`CONTEXT.md`、`CHANGELOG.md` + 3 个 ADR 脚本 | `.github/workflows/ci.yml:89` | 改 `docs/*.md`、`AGENTS.md`、`.agents/**`、`README.md` 不会触发任何 job | #10 新增 |
| 6 | prek 只有 gitkeep / ruff / ruff-format 三个本地钩子，无空白卫生 | `.pre-commit-config.yaml:9` | 尾随空白 / 缺末行换行只能靠门禁事后发现 | #4 确认 |
| 7 | 上下文成本表把「1–25 KB/域」作为分片预算，但无人校验 | `.agents/README.md:36` | `docs/context/documents.md` 已 25.3 KB 仍为绿 | #5 新增 |
| 8 | `CHANGELOG.md` 未发布节 469 KB，写入口 `make changelog-add` 只约束「单条 ≤1 KB」为口头约定 | `scripts/changelog_add.py` | 无判定 | #5 部分覆盖（体积 warn） |
| 9 | `docs/releases/**` 是已发布历史归档（688 KB / 469 KB），改它没有收益 | `docs/releases/` | 若纳入判定会逼人改历史 | #9 确认（D5 / I3 排除） |

**核心缺陷（需求要补的）**：仓库有 398 个 Markdown 文件、6 条治理门禁，**却没有一条判定文档本身能不能正确渲染、链接是否可达、文档里写的命令是否还存在**。文档是 AI 与人的共同输入面（AGENTS §1 的唯一来源体系），其正确性目前完全靠人眼。

设计目标（不变量）：

- **I1 单一实现**：文档质量判定只存在于 `scripts/check_docs_quality.py`；`gates.py` / prek / CI 只调用，不复制规则。规则增删只改一处。
- **I2 只报不改**：P1 不允许门禁自动改写文档内容（`--fix` 不提供）。要改就由人 / Agent 显式改，门禁只负责让漂移可见。
- **I3 历史快照只读**：`docs/releases/**` 不参与任何判定；`docs/adr/**`、`docs/requirements/**` 不参与链接 / 空白 / 死引用判定（已发布与历史决策不改写，H8 的追溯依赖它们原样保留）。
- **I4 预算只降不升**：体积上限只允许通过修改本 ADR 调整，不允许在脚本里静默放宽；超限的处理顺序固定为「拆文件 → 再谈上限」。
- **I5 白名单必须带理由**：任何免检路径 / 文件条目必须携带非空理由字符串，空理由即判定失败。

> I1–I5 已登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)：**H97–H101**（来源写 `ADR 0231 I#`，人工确认 2026-12-07）。本 ADR 作废删除前先迁移这 5 条。

## Decision

### 1. 检查项清单（唯一规则表）

单脚本内一张规则表驱动，`id` 前缀即分组；靠 `--only=<prefix>` 可跑子集（prek 只用 `md-eol` / `md-ws`）。

| id | 判定 | 严重度 | 扫描面 |
|---|---|---|---|
| `md-fence` | 代码围栏成对闭合（```/~~~ 独立计数，允许不同长度） | error | 全仓 md |
| `md-table` | 表格每一数据行的单元格数 == 分隔行单元格数 | error | 全仓 md − `docs/releases/**` |
| `md-heading` | 标题层级不跳级（`#`→`###`）；重复标题记 warn | error / warn | 全仓 md − `docs/releases/**` |
| `md-link` | 仓库内相对链接目标必须存在 | error | 全仓 md − `docs/releases/**` |
| `md-anchor` | `#锚点` 在目标文件标题中存在（GitHub slug） | error | 同上 |
| `md-eol` | 文件以单个 `\n` 结尾、无 CRLF | error | 全仓 md |
| `md-ws` | 无尾随空白、正文无 Tab 缩进 | error | 全仓 md |
| `md-blank` | 连续 ≥3 空行 | warn | 全仓 md − `docs/releases/**` |
| `doc-ref` | 治理文档行内代码里的 `make <target>` / `scripts/*.py` / `docs/*` 必须存在 | error | 仅治理文档（D5） |
| `doc-budget` | 四档体积上限（D6） | warn | 指定文件 / 目录 |
| `doc-support-matrix` | H79 三处一致（D7） | error | 3 个文件 |

不做的规则（D10）：围栏语言标注（存量 43 处，易噪声）、行宽、中英文标点、拼写、文风、外链。

### 2. 解析口径（误报控制是唯一难点）

1. **先剥离再判定**：围栏块（```` ``` ```` / `~~~`，按开始标记长度配对）→ 行内代码段（按起始反引号**长度**配对，CommonMark）→ HTML 注释。之后所有规则只看剥离后的文本。
   - 反例（实测）：正文里以四个反引号包裹的三反引号代码段（源自 ADR 0048 / 0052 / CONTEXT.md:116 的图表围栏源码引用），若不按长度配对，会把 43 处围栏误判成表格不齐，误报 16 → 127。这是本 ADR 唯一的硬实现约束。
2. **表格切分**：按「不在代码段内且未被 `\|` 转义」的 `|` 切分；分隔行必须匹配 `^\s*\|[\s:|-]+\|\s*$`。
3. **slug（锚点）**：GitHub 口径 —— 去行内标记（`` ` `` / `*` / `_` / `~`）→ 转小写 → 去标点 → 空格转 `-` → 同名标题追加 `-1` / `-2`。
4. **链接豁免**：`http(s):` / `mailto:` / `file:` / 含 `<` `>` 的模板链接（如 `assets/chart-<指纹>.svg`）/ 代码段内出现的一律跳过。
5. **扫描面**：`**/*.md`，跳过 `node_modules/`、`.venv/`、`.git/`、`htmlcov/`、`.gate/`、`docs/releases/**`。
6. **白名单**：脚本内一张 `(glob, reason)` 表，只允许对**单文件**豁免，理由必填（I5）。ADR / 需求卡整目录的豁免走规则扫描面（I3），不进白名单。

### 3. 接入点

| 层 | 改动 | 说明 |
|---|---|---|
| `scripts/gates.py` | `_governance_steps()` 追加 `Step(name="docs", …)` | 与其他治理步同一进程、同一份捕获输出；`--only-governance` 自动带上（`make check-docs` 无需改） |
| `Makefile` | 新增 `doc-lint` 目标 | 定向调用 / 单独排查；`.PHONY` 追加 |
| `.pre-commit-config.yaml` | 新增本地 hook（`types: [markdown]`，`pass_filenames: true`） | 只跑 `--only=md-eol,md-ws` 的空白子集（D8）；失败即拦提交，不自动改 |
| `.github/workflows/ci.yml` | `adr_re` 加 `docs/`、`AGENTS\.md$`、`\.agents/`、`README\.md$`、`scripts/check_docs_quality\.py$` | 复用 ADR Landing job，不新建 workflow（D9） |

输出格式沿用治理脚本惯例，green 时由 `gates.py` 压成一行：

```
[doc] md-table docs/adr/0220-brotli.md:18  cells=4 expected=5
[doc] md-ws docs/DEPLOY_TENCENT.md:184  trailing whitespace
[doc] doc-budget docs/context/documents.md  25.3 KB > 25 KB
[doc] 4 error(s), 1 warning(s) in 398 file(s) 0.21s
```

退出码：有 error → 1；只有 warn → 0（`--strict` 时 1，与 `check_adr_landing.py` 同口径）。

### 4. 边界与例外

1. 只处理 `*.md`；`docs/releases/**` 全规则豁免（I3）。
2. 链接只判仓库内相对路径与页内锚点；外链不判（联网抖动，且 CI 抖动会污染红色信号）。
3. `doc-ref` 只判「行内代码」中的引用（`make xxx` / `scripts/gates.py` / `docs/x.md` 形态），普通正文里的同形字符串不判——正文常出现「类似 `make dev` 的写法」这类叙述。
4. `make <target>` 目标集合从 `Makefile` 解析，必须包含别名行（`docker-dev dd:` 里的 `dd`），否则 `make dd` / `make ds` 全误报。
5. `doc-budget` 只 warn，但 `docs/context/documents.md` 这类**已超限**项计入 P2 必清（D6）。

### 5. 迁移

无数据库 / 无 schema / 无存量数据迁移。存量文档问题按 P2 一次性清零（见 §8），不引入「白名单糊过去」。

### 6. 前端

无（本 ADR 不触碰 `frontend/`）。

### 7. 测试清单

**判定层（单测）** `tests/test_check_docs_quality.py`，每条规则正反例 + 误报回归：

- `md-table`：转义 `\|`、行内代码含 `|`、四反引号代码段（ADR 0048 / 0052 / CONTEXT.md:116 的真实样本）不得报错。
- `md-fence`：``` 与 ~~~ 混用、未闭合、嵌套长度不同。
- `md-link` / `md-anchor`：相对路径存在 / 不存在、锚点命中、重复标题 `-1` 后缀、占位符 `<...>` 跳过、代码段内链接跳过。
- `md-eol` / `md-ws`：CRLF、缺末行换行、多末行、尾随空格、Tab 缩进。
- `doc-ref`：make 目标存在 / 别名目标存在 / 不存在；`scripts/*.py` 存在与否；ADR 目录内死引用不报（I3）。
- `doc-budget`：四档边界值。
- `doc-support-matrix`：三处一致通过；任一处单独改动即失败；`>=3.12,<3.15` ↔ `{3.12,3.13,3.14}` 换算。
- 白名单：空理由必须失败（I5）。

**接口层**：`make doc-lint` 与 `make check-docs` 在干净仓库下 exit 0；人为制造一处尾随空白后两者 exit 1 且报出 `path:line`。

**迁移 / 备份**：无。

**e2e（前端）**：无。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `scripts/check_docs_quality.py` 骨架 + 规则表 + `md-*` 全部规则 + 单测；`--only` 子集与 `--strict` | 低（只新增，不改既有门禁） |
| **P1** | `doc-ref` / `doc-budget` / `doc-support-matrix`；接入 `gates.py`、`Makefile`、CI `adr_re`、prek 钩子 | 中（进入 F0 ⇒ 存量问题立刻变红，必须与 P2 同轮或先清存量） |
| **P2** | 存量清零（16 处表格 / 2 条断链 / 2 处空白 / 1 处标题跳级残留）+ `docs/context/documents.md` 拆分 + 文档回填（`.agents/README.md` 成本表、`scripts/check_deps_policy.py:16` 的「不在本脚本内做」注释、AGENTS §3.2 / §5 命令表） | 中（拆分会动 `context_split.py` 的分域规则） |

**执行顺序修订**：P1 与 P2 必须同一轮内完成（否则 `make check-fast` 会在中间态变红）；实际执行按 **P0 骨架 → P2 存量清零 → P1 接入**，分期编号保持不变以便与落地状态表对应。本轮即按此顺序一次完成。

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案选型 | **一个 Python 标准库脚本**，作为 `gates.py` 的 governance step | 与既有 6 个治理脚本同构；零依赖、零 `uv run` 启动开销（实测全仓扫描 ≈0.2 s），F0 ≤2 s 预算不变 | ① markdownlint-cli2：引入 Node 依赖 + 398 文件存量噪声，规则口径不可按本仓历史快照分级；② 每规则一个脚本：gates step 碎片化，输出不再是一行；③ 直接 CI 里跑 shell 拼 `grep`：无法处理代码段 / 转义，误报不可控 | `scripts/check_docs_quality.py` |
| D2 | 严重度分档 | 语法 / 链接 / 空白 / 死引用 / 支持矩阵 = **error**；体积 / 标题跳级 / 连续空行 = **warn** | error 必须「改了就绿」；体积类需要人为决策（拆或改 ADR），不能卡住一次正常提交 | 全部 error：`doc-budget` 会让任何正常增长都红，最终被加进白名单（I5 反模式） | 规则表 |
| D3 | 解析口径 | 围栏 → 行内代码（**按反引号长度配对**）→ HTML 注释，剥离后再判定；表格只按未转义且不在代码段内的 `|` 切分 | 实测：不按长度配对时误报 16 → 127（ADR 0048 / 0052 / CONTEXT.md 的多反引号代码段） | 正则一把梭：本仓正文大量出现 Markdown 源码引用（本 ADR 自己就是），误报不可接受 | `_strip_markdown()` |
| D4 | 链接口径 | 只判仓库内相对链接 + 页内锚点；GitHub slug；跳过外链 / 占位符 / 代码段 | 内链判定确定性 100%；外链受网络影响会让 F0 出现假红 | 全部链接 + 外链探测（lychee 式）：需要网络、CI 不稳定 | `md-link` / `md-anchor` |
| D5 | 死引用扫描面 | 只扫治理文档（`AGENTS.md`、`.agents/**`、`docs/*.md`、`README.md`、`CONTEXT.md`）；`docs/adr/**`、`docs/releases/**`、`docs/requirements/**` 整目录跳过 | 历史快照里的死引用是事实记录（H8 / I3）；治理文档里的死引用是「照着做会失败」的真实伤害 | 全仓扫描：实测 6 条历史脚本引用（`adr_show.py` 等）全是 ADR 历史叙述，逼人改历史 | `doc-ref` |
| D6 | 体积预算档位 | `AGENTS.md` ≤ 8 KB；单份 ADR ≤ 80 KB；`docs/context/*.md` ≤ 25 KB；`CHANGELOG.md` 未发布节 ≤ 512 KB；**超限先拆，不放宽** | 四档全部来自既有事实（`.agents/README.md:36` 的 1–25 KB/域、实测最大 ADR 77 KB、AGENTS 7.6 KB）；`documents.md` 已 25.3 KB 是真实漂移 | 把分片上限调到 28 KB：`ADR 0220 D5` 确立「上限不是预期」，放宽等于承认漂移 | `doc-budget`、`scripts/context_split.py` |
| D7 | H79 换算口径 | `requires-python = ">=3.12,<3.15"` → 允许次版本集合 `{3.12, 3.13, 3.14}`（闭下界、开上界的**端点 -1**）；classifiers 里 `Python :: 3.x` 集合必须与之相等；README「Python 支持矩阵」与 `src/cndb/__init__.py` 注释里的 `3.12 ~ 3.14` 必须解析出同一集合；OS 一句只校验**文本等价**（三处规范化后逐字相同） | 现有三处已一致（`pyproject.toml:55`、`README.md:9`、`src/cndb/__init__.py:41`），可直接钉死 | 只校验「至少一处提到 3.12」：漏掉新增 / 删除次版本的典型漂移 | `doc-support-matrix` |
| D8 | prek 接入范围 | 新增本地钩子，只跑 `md-eol` / `md-ws`（空白卫生）**在暂存文件上** | 空白问题零误报、可机械判定，适合提交即拦；全量跑 398 文件会拖慢每次提交且与 F0 重复 | ① 提交时跑全量 `doc-lint`：拖慢提交、与 F0 重复；② 不接 prek：空白问题走一遍 CI 才发现 | `.pre-commit-config.yaml` |
| D9 | CI 接入方式 | `adr_re` 扩到 `docs/`、`AGENTS.md`、`.agents/`、`README.md`；复用现有 ADR Landing job | 该 job 已是「纯文档改动」的落点，扩正则即可；不新建 workflow（一次推送只出现一个 workflow 是既定口径） | 新建 `doc-lint.yml`：路径过滤要与 `ci.yml` 双份维护，必然漂移 | `.github/workflows/ci.yml` |
| D10 | 不做项 | 围栏语言标注、行宽、中英文标点、拼写 / 文风、外链可用性、`--fix` 自动改写 | 前三项存量噪声大（未标语言 43 处）且无判别力；文风类中文误报极高；`--fix` 违反 I2 | 逐项见上 | — |
| D11 | 存量处理 | 存量问题**同轮清零**，不建白名单 | 白名单一旦开张就再也不会关（I5 精神）；实测存量仅 21 处，一次性修得动 | 「先加白名单慢慢修」：21 处变永久豁免的成本比修它高 | 见 §8 P2 |
| D12 | 行内代码的匹配范围 | **按行**匹配 code span（禁止 DOTALL） | 实测：`DOTALL` 下同一行的多个 code span 会跨行错配，`docs/adr/0231-doc-quality-gates.md` 自身第一行表格被吞成 2 格；改为逐行后消失 | 全局 DOTALL：中文散文里的反引号成对出现在同一行，跨行匹配只会制造误报 | `strip_markdown()` |
| D13 | CRLF 判定口径 | 只对 `.gitattributes` **未声明** EOL 的路径报 CRLF | 实测：`core.autocrlf=true` 的 Windows 工作区里 9/378 个 md 是 CRLF 而索引是 LF（`.gitattributes` 已写 `* text=auto eol=lf`），报错是作者无论如何都修不掉的永久假红 | 一律报 CRLF：假红永远存在，最终只能加白名单（违反 I5）；一律不报：真把 CRLF 提交进索引时无人发现 | `_eol_declared()` |
| D14 | `make` 家族引用 | `make docker-*` 这类带 `*` 的写法按**前缀家族**判定：只要存在以该前缀开头的真实目标即通过 | 实测：`README.md:98` 写的 `make docker-*` 是家族引用（7 个 `docker-*` 目标），逐字比对必然误报 | 把它加进白名单：家族引用是合法且有用的写法 | `rule_doc_ref()` |
| D15 | 表格期望列数的来源 | 用**表头行**的列数作为期望值，分隔行不参与 | 实测：存量 3 处不齐的表（`docs/adr/0220-brotli.md:18`、`0221:18`、`docs/requirements/0141` 的折行行）坏在「行」而不是表头，用分隔行会算错期望值 | 用分隔行：既多一条无意义的「分隔行不齐」告警，又把真实问题漏掉一半 | `rule_md_table()` |
| D16 | 死引用只扫治理文档 | `doc-ref` 只对 `AGENTS.md` / `README.md` / `CONTEXT.md` / `.agents/**` / `docs/*.md` 生效，`docs/adr/**`、`docs/requirements/**`、`docs/releases/**` 跳过 | 实测全仓扫会命中 6 条 ADR 历史叙述里的已删脚本（`adr_show.py` 等），全部是事实记录 | 全仓判定：逼人改历史归档（违反 H8 / I3） | `_is_governance()` |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：文档正确性从「人眼」变成「门禁」；`make check-fast` 增加一个 ≈0.2 s 的 step；H79 从人工 CR 变成自动判定；陈旧文档（`documents.md` 超预算）第一次被发现；断链 / 表格错位在提交期就被拦。
- **负向**：规则误报的处理成本转移到「改脚本」而不是「加白名单」，需要维护一张规则表；F0 预算再吃掉 0.2 s；prek 提交路径多一步（仅 markdown 暂存文件时触发）。
- **风险与缓解**：Markdown 解析是自制实现，边界比 CommonMark 窄 → 用真实样本做单测（ADR 0048 / 0052 / CONTEXT.md 的多反引号写法、`examples/datasets/**` 的中文 md），并把「先剥离再判定」作为硬顺序（D3）；若后续出现系统性误报，退路是只保留 error 级 5 条规则、warn 全部下线。

## 行业对照

| 维度 | markdownlint-cli2 | lychee / mkdocs `--strict` | pre-commit-hooks | 本设计 |
|---|---|---|---|---|
| 语法判定 | MD001/009/040/047/051/056 全覆盖 | 仅链接 | 仅空白 | 取 MD001/009/047/051/056 子集（D2 / D10） |
| 链接 | 内链 + 锚点 | 内链 + 外链 | 无 | 内链 + 锚点，外链不做（D4） |
| 文档内引用可达 | 无 | 无 | 无 | `make` 目标 / 脚本 / 路径（D5） |
| 体积预算 | 无 | 无 | `check-added-large-files` | 四档按角色分档（D6） |
| 事实一致性 | 无 | 无 | 无 | H79 三处一致（D7） |
| 自动修复 | `--fix` | 无 | `end-of-file-fixer` | **不提供**（I2） |
| 依赖 | Node | 二进制 / Rust | Python | **标准库**（D1） |

来源：markdownlint 规则文档（<https://github.com/DavidAnson/markdownlint/blob/main/doc/Rules.md>）、lychee（<https://github.com/lycheeverse/lychee>）、pre-commit-hooks（<https://github.com/pre-commit/pre-commit-hooks>）、mkdocs `--strict`（<https://www.mkdocs.org/user-guide/configuration/>）。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 支持矩阵事实 | `pyproject.toml` / `README.md` / `src/cndb/__init__.py` | 三处同源，改动须同步（H79 由本 ADR 自动化） | ADR 0225 I1 |
| ADR 落地状态与索引 | `docs/adr/README.md`、`INDEX.md` | 仍由 `check_adr_landing.py` / `adr_index.py` 判定，本 ADR 不重复 | ADR 0119 |
| 术语分片 | `CONTEXT.md` → `docs/context/*.md` | 分域规则与新鲜度归 `context_split.py`；本 ADR 只加**体积上限**判定，拆分实现仍在该脚本 | 需求 0207 C6 |
| 门禁执行链 | `make check-fast` / `check-docs` | 新增 step 不改变执行链与预算（H4） | 需求 0207 / 0181 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `scripts/check_docs_quality.py` | `tests/test_check_docs_quality.py` | `9e95e408` |
| P1 | 已落地 | `scripts/gates.py`、`Makefile`、`.pre-commit-config.yaml`、`.github/workflows/ci.yml` | `tests/test_check_docs_quality.py` | `9e95e408` |
| P2 | 已落地 | `scripts/context_split.py`、`docs/context/*.md`、存量文档、`.agents/README.md` | `tests/test_check_docs_quality.py`、`tests/test_context_split.py` | `9e95e408` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。`make adr-check` 会校验本表与代码、测试、CHANGELOG 的对应关系。

## 交接（会话结束更新）

- 当前阶段：全期落地（P0 / P1 / P2 已落地）
- 已完成：P0 规则表 + 11 条规则 + 43 例单测；P1 接入 `gates.py`（`docs` step，实测 0.38 s）/ `make doc-lint` / prek 空白子集 / CI `adr-check` job；P2 存量清零（21 处）+ `docs/context/documents-charts.md` 拆域 + 文档回填（`.agents/README.md` 成本表 + 预算列、`check_deps_policy.py` 的 H79 注释、AGENTS L0 行）
- 下一步：人工确认 `Status` 是否改 `Implemented`；`docs/requirements/0231-*.md` 是 S2 卡片，随 ADR 保留
- 已知坑：① `md-table` 必须按反引号**长度**配对且**逐行**匹配（D3 / D12），否则误报 16 → 127；② `doc-ref` 的 make 目标集合必须含别名行（`docker-dev dd:`），家族引用 `make docker-*` 走前缀判定（D14）；③ CRLF 只在 `.gitattributes` 未声明时才算错（D13）——Windows 工作区 `core.autocrlf=true` 下 9 个 md 是 CRLF 而索引是 LF，改它毫无意义；④ `docs/releases/**` 一律豁免，不要为变绿改历史归档（I3）
- 剩余 warning：30 条 `md-heading` 重复标题提示全部在 ADR 历史正文（warn 不阻塞，D2 明确不修）；`md-table` / `md-link` / `md-ws` / `doc-ref` / `doc-support-matrix` 均为 0
- 最近一次全绿：`make check-fast`（docs 0.38 s，total 0.93 s）+ `pytest tests/test_check_docs_quality.py tests/test_context_split.py` 56 例 @ 本轮（2026-12-07）
