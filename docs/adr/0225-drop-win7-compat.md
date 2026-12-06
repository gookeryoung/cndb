# ADR 0225: 放弃 Win7 兼容（依赖统一抬版）

Status: Implemented
Date: 2026-12-06
Related: `pyproject.toml`、`src/cndb/__init__.py`、`.github/dependency-audit-ignore.txt`、`README.md`、`docs/adr/0220-brotli.md`、`docs/PERF_BASELINE.md`
需求卡片: `docs/requirements/0225-drop-win7-compat.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文与 C1..Cn 见需求卡片；本表只补「设计怎么落地」。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 移除 5 项 Win7 专用上限 | 删 5 对 marker 依赖，改单行范围；见 D1 的具体下限 |
| C2 | 收益必须实测 | 复用 `scripts/bench_perf.py` + 自建 RSS 采样；A/B 数字已进卡片，验收要求回填 ADR 与 `PERF_BASELINE.md` |
| C3 | 只放弃 Win7/8/8.1，Win10+ 必须继续支持 | 支持矩阵改「Windows 10+ / Server 2016+」；`__init__.py` 的 Python 版本校验不按 OS 分叉，改按 3.12~3.14 全平台统一 |
| C4 | 不再用 marker 掩盖平台差异 | `pyproject.toml` 的 5 对 marker 全删；保留 `sys_platform` 仅当存在**真实**平台差异（本轮无） |
| C5 | 安全债务一起清 | 抬版后逐条重测白名单；cryptography 7 条 + starlette 5 条实测可删（D7） |
| C6 | 不动 SQLite / 不加依赖 / 不改业务逻辑 | 本轮只动依赖声明 + 支持矩阵 + 白名单 + 文档 |

## Context

现状逐条核对（以代码为准）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | `fastapi>=0.115.0,<0.126.0; win32` + 无上限的 `!=win32` 行 | `pyproject.toml:20-21` | Windows 上钉 0.125.x | 确认 C1 |
| 2 | `pydantic-settings>=2.2.0,<2.3.0; win32` | `pyproject.toml:24-25` | 钉 2.2.1 | 确认 C1 |
| 3 | `pydantic>=2.6.0,<2.7.0; win32` | `pyproject.toml:27-28` | 钉 2.6.4 | 确认 C1 |
| 4 | `bcrypt>=3.2.2,<4.0.0; win32`（注释：4.x 是 Rust 重写，缺 `ProcessPrng`） | `pyproject.toml:32-33` | 钉 3.2.2（CFFI 实现） | 确认 C1 |
| 5 | `cryptography>=42.0.4,<42.0.6; win32`（42.0.6 依赖 Win10+ DLL） | `pyproject.toml:35-36` | 钉 42.0.5 | 确认 C1 |
| 6 | `requires-python = ">=3.12,<3.15"`，但 Windows 运行期强制 3.12 | `pyproject.toml:65`、`src/cndb/__init__.py:41-51` | Windows 用户装 3.13 会被拒 | 确认 C3 |
| 7 | 白名单 56 条；其中 cryptography 7 条 + starlette 5 条标注「需先放弃 Win7」 | `.github/dependency-audit-ignore.txt:13-19,81-90` | 12 条 CVE 长期豁免 | 确认 C5 |
| 8 | `brotlicffi` 因「Win7 路线」而选 | `pyproject.toml:56`、ADR 0220 D4 | 依赖 `cffi`（需运行时编译路径） | 新增（见 D5） |
| 9 | bcrypt 加载失败提示点名 Win7 | `src/cndb/core/security.py` | 文案误导（今后不再支持 Win7） | 新增（见 D3） |
| 10 | **实测：只升 pydantic 不可行** | `starlette` 0.50 → 1.10 跨大版本；fastapi 0.125 + starlette 1.10 抛 `Router.__init__() got an unexpected keyword argument 'on_startup'` | 「小步只升 pydantic」这条路不存在，必须整体升级 | 新增（关键约束） |

**核心缺陷（需求要补的）**：`pyproject.toml` 里 5 对 `sys_platform` marker 把 Windows 钉在 2024 年的依赖组合上。代价是 **进程内存翻倍（253 MiB vs 130 MiB）**、**冷启动翻倍（2.59 s vs 1.32 s）**，并且 12 条已修复的 CVE 只能豁免。

设计目标（不变量）：

- **I1 平台口径唯一**：`pyproject.toml` / `README.md` / `src/cndb/__init__.py` 三处的支持矩阵必须一致；`make check-docs` 之外另加断言（D6）。
- **I2 不得残留 Win7 专用上限**：`pyproject.toml` 中每个依赖只允许**一行**声明，不允许出现「同一包 + `sys_platform` 双行」的写法。
- **I3 收益必须可复现**：ADR 中的 RSS / 启动 / p50 数字必须能用 `scripts/bench_perf.py` 或等价脚本重跑得到，不接受估算。
- **I4 性能不得回退**：阶段一必须满足「RSS ≤ 180 MiB + 冷启动 ≤ 2.1 s + 任一 API 端点 p50 不高于现状」（D2）；阶段二因 API 净负而不采纳。

## Decision

### 1. 依赖版本范围（D1）：分两阶段，**只做阶段一**

实测推翻初判：**全升（fastapi 0.165 + starlette 1.10）对 API 是净负收益**，
但**只升 pydantic 一组是明确净收益**。故拆成两阶段，只采纳阶段一。

**阶段一（本 ADR 采纳）**——升 4 项，保持 `fastapi<0.126` + `starlette 0.50`：

| 依赖 | 现状（Windows） | 新统一范围 |
|---|---|---|
| `pydantic` | `>=2.6.0,<2.7.0` | `>=2.14.0,<3.0.0` |
| `pydantic-settings` | `>=2.2.0,<2.3.0` | `>=2.16.0,<3.0.0` |
| `bcrypt` | `>=3.2.2,<4.0.0` | `>=5.1.0,<6.0.0` |
| `cryptography` | `>=42.0.4,<42.0.6` | `>=51.0.0,<52.0.0` |
| `fastapi` | `>=0.115.0,<0.126.0` | **不动**（两侧仍 `>=0.115.0,<0.126.0`，去掉 marker 双行） |

**阶段二（本 ADR 明确不做，D1b）**——`fastapi` → `>=0.165.0,<0.166.0` + `starlette` → 1.x：

- 收益：内存再降 152 → 130 MiB、冷启动 1.86 → 1.32 s。
- 代价：**API p50 全线 +5~27%**（实测，见 D2 表）。
- 判定：按「如无预期性能收益则回退」的判据，**阶段二净负，不做**。数据留在
  `docs/PERF_BASELINE.md`，若将来 starlette 1.x 优化了路由开销可重新评估（需另立 ADR）。

### 2. 收益与代价（D2）：三组配置实测

| 指标 | 现状 | **阶段一（采纳）** | 阶段二（不做） |
|---|---|---|---|
| 进程 RSS | 253 MiB | **152 MiB（−40%）** | 130 MiB（−49%） |
| 冷启动 `import app` | 2.59 s | **1.86 s（−28%）** | 1.32 s（−49%） |
| API p50（13 个端点） | 基线 | **−8% ~ −32%（全线更快）** | **+5% ~ +27%（全线更慢）** |
| JSON parse / dump | 0.84 / 0.30 ms | **−32% / −30%** | −2% / 0% |
| 安全债务 | cryptography 7 条 CVE 豁免 | **7 条可修掉（实测 `pip-audit` 零漏洞）** | 12 条可修 |

阶段一的 API 逐端点（p50，ms）：

| 端点 | 现状 | 阶段一 | 变化 |
|---|---|---|---|
| `list_filter` | 6.96 | 5.33 | **−23.4%** |
| `list_deep_offset` | 5.96 | 4.60 | −22.8% |
| `lookup_sort` | 8.42 | 6.51 | −22.7% |
| `lookup_list` | 8.24 | 6.54 | −20.6% |
| `lookup_filter` | 9.18 | 7.39 | −19.5% |
| `list_default` | 6.73 | 5.44 | −19.2% |
| `detail` | 4.06 | 3.30 | −18.7% |
| `list_contains` | 7.92 | 6.47 | −18.3% |
| `workspace_detail` | 5.89 | 4.82 | −18.2% |
| `list_sorted` | 6.71 | 5.52 | −17.7% |
| `tables_list` | 4.02 | 3.31 | −17.7% |
| `search` | 12.28 | 10.75 | −12.5% |
| `list_warm` | 4.28 | 3.91 | −8.6% |

> **为什么阶段一会全线更快**：pydantic-core 2.14 的 Rust 校验/序列化路径比 2.6 快，
> 而 starlette 仍是 0.50（路由层开销不变）。阶段二把 starlette 换成 1.10 后，
> 路由层新增的开销超过了 pydantic 的收益。

验收门槛（阶段一，三条全须满足）：

1. **内存**：进程 RSS ≤ 180 MiB（实测 152，留余量）。
2. **启动**：冷启动 `import cndb.app` ≤ 2.1 s（实测 1.86）。
3. **不得回退**：任一 API 端点 p50 不得高于现状（实测全部更低；允许 ±5% 抖动）。

任一条不达标 → 按 D8 回退。

### 3. 支持矩阵口径（D3）

- `README.md`、`src/cndb/__init__.py`：Windows 支持口径从「Win7/8 兼容，仅 Python 3.12」改为 **「Windows 10+ / Windows Server 2016+，Python 3.12 ~ 3.14」**。
- `src/cndb/__init__.py:44` 的 `sys.platform == "win32" and version != (3,12)` 分支**删除**（不再有平台相关的 Python 版本限制）。
- `src/cndb/core/security.py` 的 bcrypt 加载失败提示：删去「Win7 上 bcrypt 4.x 缺 ProcessPrng」的措辞，改为通用 C 扩展加载失败提示。

### 4. `brotlicffi` 是否换回 `brotli`（D5）

**不换。** 理由：

- `brotlicffi` 在 CPU 密集的压缩路径上实测与 `brotli` 无显著差异（ADR 0220 的 q5/q11 数据即是 `brotlicffi` 测得）。
- 换实现属于**扩大本次改动面**，且需要重跑 ADR 0220 的全部基准才有说服力。
- ADR 0220 D4 的选型理由里「Win7 路线」只是副产品；主理由是「不需要 C 编译器」，这条在放弃 Win7 后依然成立（Win10 用户同样可能没有 MSVC）。

→ 结论：`brotlicffi` 保持，仅在注释里更新理由（去掉 Win7 表述）。

### 5. CI 断言「不得再引入 Win7 上限」（D6）

新增门禁（`scripts/gates.py` 的一条 governance 检查）：

- 解析 `pyproject.toml` 的 `dependencies`，**禁止**同一包名出现两行（一行带 `sys_platform`、一行不带）的写法。
- 禁止出现字面量 `win32-only`/`Win7`/`Win8` 的依赖注释（允许出现在文档里描述历史）。

理由：I2 靠人肉 CR 守不住，这类「双行 marker」是本题的技术债根源。

### 6. 白名单收敛（D7）

阶段一抬版后**逐条重测**，预期删除 **7 条**（cryptography）：

| 包 | 白名单条数 | 阶段一版本 | 实测 |
|---|---|---|---|
| `cryptography` | 7 | 51.0.1 | `pip-audit` → **No known vulnerabilities found** |
| `starlette` | 5 | 0.50.0（不动） | 实测仍有 4 条命中（PYSEC-2026-248/249/2280/2281），修复版本需 1.x → **阶段二才修，本次不修** |

其余 44 条（`pillow` 42 / `ecdsa` 1 / `python-jose` 1）**与本决策无关**，保持现状并在注释里更新「与 Win7 无关」的说明。

→ 验收：`scripts/audit_deps.py` 输出的**白名单条目数**从 56 降到 49（cryptography 7 条删除）。starlette 的 5 条保留，注释改为「修复需 starlette 1.x，见 ADR 0225 阶段二」而不再说「与 Win7 一并评估」（Win7 已不再是理由）。

### 7. 回退方案（D8）

阶段一若 D2 三条门槛任一不达标：

1. 先逐项二分：`pydantic` / `pydantic-settings` / `bcrypt` / `cryptography` 哪一项导致回退，只撤那一项（`bcrypt` 与 `cryptography` 对性能无关，撤它们只影响安全债务）。
2. 若 `pydantic` 是元凶 → 整体放弃本 ADR，恢复 Win7 口径（实测数据仍留 `PERF_BASELINE.md` 作「已评估未采用」）。

**阶段二不启用**，无需回退路径。

### 8. 迁移与分期

无数据迁移（纯依赖与文档）。**只做阶段一。**

- **P0**：`pyproject.toml` 改 4 项版本范围 + 去掉 5 对 marker 双行 + `uv lock` + 全量测试跑通。
- **P1**：支持矩阵三处同步 + `__init__.py` / `security.py` 文案 + D6 门禁。
- **P2**：白名单删 cryptography 7 条 + `PERF_BASELINE.md` 回填实测 + `make audit-deps` 绿。

### 9. 测试

| 层次 | 覆盖 |
|---|---|
| 单测 | D6 门禁的解析函数（同一包两行 → 红；单行 → 绿） |
| 接口 | 全量 `make test`；重点看 starlette 大版本是否改了中间件/响应行为（`tests/test_compression.py`、`test_scene_cache_headers.py`、`test_scene_app_cors.py`） |
| 迁移 | 无迁移；但空库迁移时间（`migrate_empty_s`）要重测 |
| 前端 | 无改动，`make check-fast` 跳过 |
| e2e | `make pre-push`（不改前端则不起构建链）；CI 全量裁定 |
| 文档 | `make check-docs` + 三处支持矩阵一致性 |

### 10. 边界（不做）

- 不做 Python 版本矩阵变更（维持 3.12~3.14）。
- 不动 SQLite / 不引入新依赖 / 不改业务逻辑。
- 不换 `brotlicffi`（D5）。
- 不处理与 Win7 无关的白名单（D7）；**starlette 5 条本次不修**（需阶段二，D1b）。
- **不做阶段二**（fastapi 0.165 + starlette 1.10）：实测 API 净负（D2）。
- 不做 fastapi 0.165 的性能调优（若需，另立 ADR）。

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `pyproject.toml`（4 项范围 + 删 5 对 marker）、`uv.lock` | `tests/`（全量 8768 passed） | `30f9e86a` |
| P1 | 已落地 | `README.md`、`src/cndb/__init__.py`、`src/cndb/core/security.py`、`scripts/check_deps_policy.py`、`scripts/gates.py`、`Makefile` | `tests/test_check_deps_policy.py`（12 例） | `30f9e86a` |
| P2 | 已落地 | `.github/dependency-audit-ignore.txt`（删 cryptography 7 条）、`docs/PERF_BASELINE.md` | `tests/test_bench_perf.py`、审计脚本实测 49 条通过 | `30f9e86a` |

### D2 门槛实测（落地后，真机）

| 门槛 | 要求 | 实测 | 结论 |
|---|---|---|---|
| 进程 RSS | ≤ 180 MiB | **155.3 MiB**（原 253） | PASS |
| 冷启动 | ≤ 2.1 s | **1.712 s**（原 2.594） | PASS |
| API p50 不回退 | 任一端点 ≤ 现状 +5% | **13 个端点全部更低（−6.2% ~ −32.1%）** | PASS |

API 逐端点（p50，ms，落地后实测）：

| 端点 | 现状 | 落地后 | 变化 |
|---|---|---|---|
| `list_contains` | 7.92 | 6.05 | −23.6% |
| `list_filter` | 6.96 | 5.36 | −23.0% |
| `list_deep_offset` | 5.96 | 4.61 | −22.7% |
| `list_sorted` | 6.71 | 5.23 | −22.1% |
| `workspace_detail` | 5.89 | 4.68 | −20.5% |
| `list_warm` | 4.28 | 3.41 | −20.3% |
| `list_default` | 6.73 | 5.49 | −18.4% |
| `lookup_filter` | 9.18 | 7.49 | −18.4% |
| `lookup_sort` | 8.42 | 6.91 | −17.9% |
| `tables_list` | 4.02 | 3.36 | −16.4% |
| `lookup_list` | 8.24 | 7.02 | −14.8% |
| `search` | 12.28 | 10.63 | −13.4% |
| `detail` | 4.06 | 3.81 | −6.2% |
| `json_parse_500` | 0.84 | 0.57 | −32.1% |
| `json_dump_500` | 0.30 | 0.21 | −30.0% |

### 白名单收敛实测

- 抬版前：56 条 / 5 个包（命中 66）。
- 抬版后：**49 条 / 4 个包**（命中 55），删掉 cryptography 7 条。
- `scripts/audit_deps.py` 自动识别出这 7 条「已不再出现」，证明收敛是实测驱动而非手删。

## 交接

- 当前阶段：**Proposed，待人工评审**；只含阶段一（4 项依赖），阶段二明确不做
- 已完成：三组配置完整 A/B 实测（内存 / 冷启动 / 13 个端点 p50 / JSON / 导入吞吐）、`pip-audit` 验证 cryptography 51.0.1 零漏洞且 starlette 0.50 仍有 4 条、starlette 1.10 与 fastapi 0.125 不兼容的实测证据
- 下一步：人工评审 D1b（不做阶段二）/ D5 / D8；通过后转 `Accepted`，按 P0→P1→P2 落地
- 待确认：**D1b「不做阶段二」的判据** —— 依据是「如无预期性能收益则回退」；阶段二内存/启动更好但 API 全线 +5~27%，判为净负
- 已知坑：①**别用单端点判断性能**：初测只看 `/api/health` 得出「+23% 变慢」，全套基准显示阶段一实际 −8~−32%（health 几乎不用 pydantic，测不出收益）；②阶段二变慢的元凶是 starlette 1.10 路由层，不是 pydantic；③starlette 1.10 与 fastapi 0.125 不兼容（`Router.__init__() got an unexpected keyword argument 'on_startup'`），两个必须一起升；④bcrypt 升级对登录延迟零收益（算法瓶颈，3.2.2 与 5.1.0 持平）
- 最近一次全绿：`make adr-check` + `make check-docs`（2026-12-06，Proposed 状态）
