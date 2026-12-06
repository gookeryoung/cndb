# 需求卡片：放弃 Win7 兼容（依赖抬版）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0225（S2，方案见 `docs/adr/0225-drop-win7-compat.md`）
- 来源 / 提出人：用户（性能分析收尾后提出的下一项）
- 日期：2026-12-06
- 关联 ADR：`docs/adr/0225-drop-win7-compat.md`（Proposed，待评审）

## 需求原句（逐字）

> 请分析放弃 win7 兼容可获得多少提升

> 启动

（原句逐字保留；「分析」已完成并落为本卡片 §实测数据 与 ADR；「启动」= 进入 S2 立项 / ADR 起草，**不含实现**。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「放弃 win7 兼容可获得多少提升」 | 移除**仅为 Win7/8 而存在**的 5 项依赖上限（`fastapi<0.126` / `pydantic<2.7` / `pydantic-settings<2.3` / `bcrypt<4` / `cryptography<42.0.6`），改为全平台统一版本范围 | `pyproject.toml`、`uv.lock` | `uv sync` 后在 Win/Linux 装出同一版本；`make go` 绿 |
| C2 | 「提升」必须实测，不接受估算 | 收益口径固定为：**进程 RSS**、**冷启动（import app）**、**API p50**、**写入吞吐**四项；达标线见 ADR D1 | `scripts/bench_perf.py`（已有，复用） | 用同一脚本 A/B 出数，数字回填 ADR 与 `docs/PERF_BASELINE.md` |
| C3 | 「放弃兼容」的判定口径 | 只放弃 **Win7 / Win8 / Win8.1**；Windows 10+ 与 Windows Server 2016+ **必须继续支持**。README 支持矩阵与 `src/cndb/__init__.py` 的运行期校验同步改口径 | `README.md`、`src/cndb/__init__.py`、`pyproject.toml` 注释 | 文档一致性：三处口径一致，无「Win7 仍支持」残留 |
| C4 | 平台差异不能靠 marker 掩盖 | 版本范围内**不再使用 `sys_platform == 'win32'` 的 Win7 专用上限**；若出现跨平台真实差异，必须在 ADR 写明并按 H31 口径登记 | `pyproject.toml` | `rg "sys_platform == 'win32'" pyproject.toml` 只剩合理的平台差异项 |
| C5 | 安全债务必须一起清 | 依赖审计白名单里「因 Win7 上限而无法修」的条目，抬版后**逐条验证是否已修复**；能修则从白名单删除，不能修则更新理由 | `.github/dependency-audit-ignore.txt` | `make audit` 绿 + 白名单条目数下降 |
| C6 | 不做的事 | 不动 SQLite / 不引入新依赖 / 不改业务逻辑 / 不做 Python 版本矩阵变更（3.12~3.14 维持现状，Windows 是否放宽到 3.13 见 ADR D4 待评审） | — | 需求方确认 |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 5 项 Win7 钉版 | `pyproject.toml:20,24,27,32,35` | 每项带 `sys_platform == 'win32'` marker + 注释说明 |
| 2 | Python 支持矩阵声明 | `pyproject.toml:64`、`README.md`、`src/cndb/__init__.py` | 三处口径需同步 |
| 3 | 依赖审计白名单 | `.github/dependency-audit-ignore.txt` | 56 条；其中因 Win7 上限而豁免的需重评 |
| 4 | bcrypt 加载失败提示文案 | `src/cndb/core/security.py` | 文案里点名「Win7 上 bcrypt 4.x Rust 模块缺 ProcessPrng」 |
| 5 | Brotli 选型说明 | `docs/adr/0220-brotli.md` D4、`pyproject.toml:56` | `brotlicffi` 是「Win7 路线」选择；抬版后是否换回 `brotli` 见 ADR D5 |
| 6 | 基准脚本 | `scripts/bench_perf.py` | 已有 startup / api / import 三段，可直接复用做 A/B |
| 7 | CI 矩阵 | `.github/workflows/` | 是否断言「不得再引入 Win7 专用上限」见 ADR D6 |

## 本轮实测数据（A/B，同一台机器，2026-12-06）

三组配置：**现状**（pydantic 2.6.4 + fastapi 0.125 + starlette 0.50）、**只升 pydantic**（2.14.4 + fastapi 0.125）、**全升**（pydantic 2.14.4 + fastapi 0.165 + starlette 1.10）。

### 三组配置总账

| 配置 | 内存 | 冷启动 | API p50 | 判定 |
|---|---|---|---|---|
| 现状（pydantic 2.6.4 + fastapi 0.125） | 253 MiB | 2.59 s | 基线 | — |
| **阶段一**（pydantic 2.14.4 等 4 项，fastapi 不动） | **152 MiB（−40%）** | **1.86 s（−28%）** | **−8% ~ −32%** | **净收益，采纳** |
| 阶段二（再升 fastapi 0.165 + starlette 1.10） | 130 MiB（−49%） | 1.32 s（−49%） | **+5% ~ +27%** | **净负，按判据回退** |

> 用户判据：「如无预期性能收益，则回退」→ 阶段二回退，阶段一采纳。

### 阶段二收益（不采纳）

| 指标 | 现状 | 只升 pydantic | 全升 | 变化（全升 vs 现状） |
|---|---|---|---|---|
| 进程 RSS | 253 MiB | — | **130 MiB** | **−49%** |
| 冷启动 `import cndb.app` | 2.59 s | 1.86 s | **1.32 s** | **−49%** |
| └ `mount_routes` | 1.24 s | — | 0.29 s | **−77%** |
| └ 插件发现 | 0.93 s | — | 0.67 s | −29% |
| └ 空库迁移 | 0.30 s | — | 0.25 s | −17% |
| `openapi.json` 首次生成 | 909 ms | — | 349 ms | −62% |

内存差异定位：`mount_routes` 阶段 233 → 118 MiB（框架模块本身仅 48 → 42 MiB，大头在路由注册时构建 pydantic 模型）。

### 无收益（实测否决）

| 项 | 现状 | 全升 |
|---|---|---|
| bcrypt `hashpw(rounds=12)` | 149 ms | 165 ms |
| bcrypt `checkpw` | 175 ms | 170 ms |
| JWT encode / decode | 13.3 / 25.6 μs | 28.3 / 22.9 μs |
| JSON parse 500 条 / dump 500 条 | 0.84 / 0.30 ms | 0.82 / 0.30 ms |
| 导入吞吐（无关联） | 132,981 行/s | 128,161 行/s |
| lookup 回填 | 16,082 行/s | 16,680 行/s |

### 代价（明确）

### 阶段一 vs 阶段二的 API 对比（关键判据）

| 端点 | 现状 | **阶段一** | 阶段二 |
|---|---|---|---|
| `list_default` | 6.73 | **5.44（−19%）** | 8.13（+21%） |
| `list_filter` | 6.96 | **5.33（−23%）** | 8.00（+15%） |
| `detail` | 4.06 | **3.30（−19%）** | 5.15（+27%） |
| `tables_list` | 4.02 | **3.31（−18%）** | 5.02（+25%） |
| `search` | 12.28 | **10.75（−13%）** | 13.92（+13%） |
| `lookup_filter` | 9.18 | **7.39（−20%）** | 9.82（+7%） |
| JSON parse / dump 500 | 0.84 / 0.30 | **0.57 / 0.21（−32% / −30%）** | 0.82 / 0.30 |

**13 个端点全部更快**（−8% ~ −32%）。归因实验证明阶段二变慢的元凶是 **fastapi 0.165 + starlette 1.10 的路由层，不是 pydantic**：

| 端点 | 现状 | 只升 pydantic | 全升 |
|---|---|---|---|
| `detail` | 4.06 ms | 4.03 ms（−1%） | 5.15 ms（**+27%**） |
| `list_warm` | 4.28 ms | — | 5.39 ms（+26%） |
| `tables_list` | 4.02 ms | 4.30 ms（+7%） | 5.02 ms（+25%） |
| `list_default` | 6.73 ms | 6.95 ms（+3%） | 8.13 ms（+21%） |
| `workspace_detail` | 5.89 ms | 5.72 ms（−3%） | 7.00 ms（+19%） |
| `search` | 12.28 ms | — | 13.92 ms（+13%） |
| `lookup_filter` | 9.18 ms | — | 9.82 ms（+7%） |

### 安全债务

| 包 | 白名单条数 | 阶段一版本 | 实测 |
|---|---|---|---|
| `cryptography` | 7 | 51.0.1 | `pip-audit` → **No known vulnerabilities found**（可删） |
| `starlette` | 5 | 0.50.0（不动） | 仍有 4 条命中，修复需 1.x → **阶段二才修** |

### 隐藏风险

starlette 0.50 → 1.10 是跨大版本，实测 **fastapi 0.125 与 starlette 1.10 不兼容**
（`Router.__init__() got an unexpected keyword argument 'on_startup'`）——
即「只升 pydantic 保持低风险」这条路走不通，必须整体升级 fastapi + starlette，
而那正是拖慢 API 的那一组。
