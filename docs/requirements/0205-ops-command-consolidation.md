# 0205 运维命令统一入口（`cndb ops`）（S1）

- 编号：0205
- 来源 / 提出人：用户（会话 2026-12-02：「运维相关的命令整合到一个里，避免命令膨胀，增加 all 选项用于一键处理全部，请结合最佳实践给出建议。」→「1,S1;2够用;3按建议;4硬切。」）
- 日期：2026-12-02
- 关联 ADR：无（S1：跨 CLI 入口 / 部署脚本 / 文档引用，无数据模型与对外 HTTP 契约变化）
- 状态：**已确认并落地**

## 需求原句（逐字）

> 运维相关的命令整合到一个里，避免命令膨胀，增加all选项用于一键处理全部，请结合最佳实践给出建议。

> 1,S1;2够用;3按建议;4硬切。

## 现状（以代码为准，改造前）

| # | 现状 | 位置 |
|---|---|---|
| 1 | 顶层 19 个命令，其中 10 个是运维域、承载 14 项能力 | `cli/main.py` |
| 2 | 11 份 `_get_session()` 各写一遍插件模型导入与缺表兜底，口径已漂移 | 改造前 `cli/{docs,files,views,tables,llm,link,pipeline,lookup,design,sync}.py`、`cli/users/db.py` |
| 3 | 参数口径三套：`--apply`（views / tables）、`--dry-run`（llm）、`--fix`（doctor）；`--workspace` 在 views 支持名称、在 tables 只认 id | 同上 |
| 4 | 唯一默认即写库的是 `cndb llm prune`，其余默认 dry-run —— 「一键全部」因此无法提出统一默认 | `cli/llm.py::cmd_prune` |
| 5 | 三个 cron 入口分散：`deploy/sync.sh`、`deploy/pipeline.sh`（脚本几乎一致） | `deploy/` |

## 方案（口径）

**分组按「危险级别」而非「域」**：`check`（只读）/ `repair`（幂等重建）/ `clean`（不可逆回收）/
`tick`（常驻调度）/ `all`（一键全部）。任务名用「域.对象」（`documents.storage`、`tables.trash`），
**任务清单只在 `ops/registry.py` 定义一次**，`list` / `--task` / `all` / help 全部派生 —— 加一项
运维能力不再需要动入口、文档与 cron。

**`all` 的语义**：`check → repair → clean`，**显式排除 tick**（tick 有 DB 租约 / 分钟槽水位语义，
混进批量会重复触发调度）；`clean` 保持 dry-run，`--apply` 才真删，交互环境先要求确认
（非交互需 `--yes`）。默认零破坏是它敢放进 crontab 的前提。

**`opt_in` 任务**：会联网 / 需要凭据 / 会改写用户内容的任务（`datasource.run`、`design.parts`、
`llm.connection`、`llm.calls`）**只有显式 `--task` 指定才运行**，裸命令与 `all` 默认跳过 —— 否则
一键运维既不敢进 cron，也会在没配 Key 的机器上恒红。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「整合到一个里」 | 新增顶层命令 `cndb ops`，承载全部运维能力；删除 `docs` / `files` / `views` / `tables` / `lookup` / `llm` / `link` / `pipeline` / `design-refactor` / `sync` 十个顶层命令（硬切，不留别名） | `cli/main.py`、`cli/ops/` | `cndb --help` 只剩 `ops` 一个运维命令；旧名调用报 argparse 用法错 |
| C2 | 「避免命令膨胀」 | 任务清单唯一来源 `cli/ops/registry.py`（`TaskDef` + 装饰器注册）；`ops list` / `--task` 选择 / `all` 编排 / help 全部由注册表派生，新增能力只加一个 `@register` 函数 | `cli/ops/registry.py`、`cli/ops/__init__.py` | 单测：新增一个任务后 `list` / `--task` / `all` 三处自动可见，无需改入口代码 |
| C3 | 「命令膨胀」（样板收敛） | 11 份 `_get_session()` 收敛为 `cli/ops/session.py::get_session`（一次导入全部插件模型 + 核心表缺失才 `create_all`）；`--workspace` / `--table` 解析收敛为 `cli/ops/scope.py`（id 或唯一名称） | `cli/ops/session.py`、`cli/ops/scope.py` | 单测：空库自动建表；同名工作区 / 表报错；纯数字按 id |
| C4 | 「增加 all 选项」 | `cndb ops all` = `check → repair → clean`，**不含 tick**；逐任务执行，单个失败不中断其余，最终以非 0 退出 | `cli/ops/runner.py` | 单测：`build_plan("all")` 不含 tick 阶段；一个任务抛错后其余任务仍执行且退出码 1 |
| C5 | 「一键处理全部」（默认零破坏） | `clean` 与 `destructive` 任务默认 dry-run，`--apply` 才写；显式 `--dry-run` 优先于 `--apply`；`all --apply` 在 TTY 下要求确认（`--yes` 跳过） | `cli/ops/runner.py` | 单测：默认 `apply=False`；`--dry-run` 覆盖 `--apply`；TTY 拒绝确认 → 不执行且退出码 1 |
| C6 | （外部副作用不混进一键） | `opt_in=True` 的任务只在显式 `--task` 时运行，裸阶段命令与 `all` 默认跳过；`ops list` 与 `--json` 显式标注 | `cli/ops/registry.py` | 单测：默认候选集不含 `datasource.run` / `design.parts` / `llm.connection`；显式点名可选到 |
| C7 | （范围语义） | 需要范围的检出不因缺参数判失败：`SkipTask` 记为 `skipped`，不计失败、不影响退出码（如 `workspaces.orphan-views` 无 `--workspace`、未初始化的 FTS 表） | `cli/ops/registry.py`、`cli/ops/runner.py` | 单测：`SkipTask` → `status=skipped`；退出码 0；人读输出「跳过」 |
| C8 | （机器可读） | 统一 `--json` 信封 `{schema:"cndb.ops/v1", stage, applied, dry_run, tasks[], summary{total,ok,skipped,failed,duration_ms}}`；人读输出到 stdout、进度到 stderr | `cli/ops/report.py` | 单测：信封字段与计数；`applied` / `dry_run` 语义在 repair 与 clean 并存时仍准确 |
| C9 | （退出码可编排） | `0` 全部 ok 或 skipped / `1` 有 failed 或（`--fail-on issues`）体检发现问题 / `2` 用法错（含「一个任务都没跑」） | `cli/ops/runner.py` | 单测：四种情形逐一断言 |
| C10 | 「硬切」（部署同步） | `deploy/sync.sh` 与 `deploy/pipeline.sh` 合并为 `deploy/ops.sh <stage>`；`Makefile` 新增 `ops` / `ops-check` / `ops-maintain` / `ops-apply` | `deploy/ops.sh`、`Makefile` | `make help` 出现四个新 target；`bash -n deploy/ops.sh` 通过 |
| C11 | 「硬切」（文档同步） | H55 正文、6 份 ADR、需求卡、`README.md`、`CONTEXT.md`、`docs/PIPELINE_DSL.md` 的命令 / 脚本 / 源码路径引用全部改写为新名 | `docs/`、`README.md` | `grep -r "cndb \(docs\|views\|tables\|files\|link\|lookup\|pipeline\|sync\|llm\) "` 无业务命中；`make check-docs` 全绿 |
| C12 | （测试与文档同轮） | 旧 7 个 CLI 测试文件删除，新增 `tests/test_cli_ops.py`（注册表 / 选择 / 写开关 / 编排 / 跳过 / 退出码 / 报告 / 分发 / 端到端）+ `tests/test_cov_cli_extra.py` 的会话与范围段改写；更新 `CHANGELOG.md`、`README.md`、`BACKLOG.md` | `tests/`、文档 | `make flow` 全绿 |

约束编号在实现中原样引用；不重编号、不合并。

## 不做

- 不把 `backup` / `restore` / `users` / `service` / `seed` 并入 `ops`：备份恢复、账号、服务安装不是「巡检」，
  塞进 `all` 只会让一键运维更不可控；
- 不给旧命令留弃用别名（用户明确选择硬切）；
- 不把 `tick` 纳入 `all`；
- 不改任何 `plugins/**/services/` 的判定逻辑 —— `ops/tasks/*` 只做参数整形与调用，业务不变量零改动；
- 不引入 typer / click，仍用 argparse（与仓内既有口径一致）。

## 落地结果（2026-12-02）

- **C1/C2**：新增 `cndb ops`（`list` / `check` / `repair` / `clean` / `tick` / `all`），删除 10 个旧顶层
  命令与 10 个 `cli/*.py` 文件；注册表 `cli/ops/registry.py` 为任务清单唯一来源，共登记 22 条任务
  （check 9 / repair 6 / clean 5 / tick 3，含 4 条 `opt_in`）。
- **C3**：`cli/ops/session.py::get_session` 吸收全部插件模型导入与建表兜底；`cli/ops/scope.py` 统一
  `--workspace` / `--table` 的 id-or-name 解析。
- **C4/C5/C6/C7/C8/C9**：`runner.py` 提供阶段编排、写开关判定、单任务失败隔离、`SkipTask` 跳过语义、
  四项退出码；`report.py` 提供 `cndb.ops/v1` 信封与人读表格（`*` 标破坏性、`+` 标 opt-in）。
- **C10**：`deploy/ops.sh` 取代 `deploy/sync.sh` + `deploy/pipeline.sh`；`Makefile` 增 4 个 target。
- **C11**：H55、ADR 0003 / 0006 / 0020 / 0034 / 0043 / 0076 / 0086 / 0131 / 0139 / 0140 / 0154 / 0201、
  需求卡 0006 / 0020 / 0076 / 0139 / 0141 / 0142 / 0143 / 0154 / 0170 / 0201、`README.md`、`CONTEXT.md`、
  `docs/PIPELINE_DSL.md` 的引用全部改写。
- **C12**：`tests/test_cli_ops.py`（46 例）新增；`test_cov_cli_extra` / `test_pipeline_scheduler` /
  `test_link_sweep` / `test_files_content_hash` / `test_view_share_p3` 改指新入口。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 需求方已确认（2026-12-02：S1 / 五个动词够用 / `all` 默认 check+repair+clean-dry-run / 硬切）
- [x] 实现后回填「落地结果」并跑通 `make flow`
