# 术语分片：pipeline

> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。
> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。

共 6 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。

| Term | Meaning | Notes |
|---|---|---|
| 流水线示例种子（pipelines/*.yaml） | `examples/datasets/<工作区>/pipelines/*.yaml`：与 documents/ 同范式（一份 YAML 一条定义），随 `cndb seed` 经 `compile_workflow` 全量编译校验后幂等注入 `pipeline_workflow`；`with.table` 引用在 seed 期解析到当前工作区真实表，坏样例 / 表缺失告警跳过 | 见 ADR 0076 与需求卡片 0078；示例覆盖 table 检查族四类动作、document 检查族三类动作与手动 / 事件 / 定时触发（当前仅某企业销售管理 2 条）；只注入定义不触发运行 |
| 质量流水线（Quality Pipeline） | 工作区级声明式检查编排：workflow 定义（YAML DSL）→ job DAG（`needs`/`if`）→ step（`uses:` 检查动作 + `with:` 参数）→ 后台执行（单飞）→ run 快照 + 结构化 finding；触发分手动（P0）/ 事件（P1）/ cron（P2） | 见 ADR 0076；插件 `src/cndb/plugins/pipeline/`，表 `pipeline_workflow` / `pipeline_run` / `pipeline_finding`；结论映射：error → run failed、仅 warn/info → partial、全无 → success（`continue-on-error` 可豁免）；检查只读（不改业务数据）且按工作区视角运行 |
| 流水线 DSL（Pipeline DSL） | GitHub Actions 形态的 YAML 子集：`name` / `on`（manual / events / schedule）/ `vars` / `jobs.<id>.{needs,if,steps}` / step `uses`+`with`+`severity`+`continue-on-error`；表达式 `${{ }}` 白名单子集（`vars.*` / `on.*` / `jobs.<id>.conclusion` + 有限运算符与函数，无 eval） | YAML 原文存 `pipeline_workflow.content`，保存期编译为校验过的 IR 快照（`compiled` 列），运行读 IR——运行期不出现语法错误，历史 run 语义稳定 |
| 检查动作（Check Action） | DSL 中 `uses:` 引用的检查单元，命名 `域/动作`（如 `table/null-rate`、`document/broken-refs`），由注册表统一登记（输入 schema + 默认严重度 + 目标类型），新检测格式以注册新动作接入、引擎零改动 | 见 ADR 0076 D4；目录端点 `GET /api/v1/workspaces/{wid}/pipelines/checks`（支持 `domain` 按域过滤，ADR 0080 D4）；扩展点对标图表模板注册表与 LLM 动作目录（ADR 0020） |
| 检查发现（Finding） | 一次流水线运行产生的结构化结果行（`pipeline_finding`）：严重度 error/warn/info + 目标（表 / 文档 / 字段）+ 定位（字段名 / 行 ID / 块序号，**不含字段值**）+ 中文消息 + 数值明细；每检查每运行上限 1000 条，超出聚合截断 | 侧信道口径对齐 ADR 0004：只携带计数 / ID / 阈值，不携带单元格内容；可按严重度 / 目标 / 动作过滤，P2 支持一键转 Issue |
| 流水线规则版本历史（pipeline_workflow_version） | 流水线定义的不可变版本快照：每次内容变更保存落一版，只存 DSL 原文；`change_type` 区分 `manual` 主动保存与 `rollback` 版本恢复，共用 `version_number` 单序列 | 见 ADR 0114；从历史恢复 = 以旧原文重新编译后落一条 `rollback` 新版本（保留 `enabled`）；两版差异走 `cndb.core.textdiff.unified_diff` 读时计算；版本全量保留并随工作区备份的 `pipelines[].versions[]` 往返，运行 / 发现物仍不进备份 |
