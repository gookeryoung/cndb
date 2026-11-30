# 术语分片：tables-data

> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。
> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。

共 16 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。

| Term | Meaning | Notes |
|---|---|---|
| 问题（Issue） | 数据表级反馈条目：任何工作区成员可提交（标题 + 描述 + 类别 data_error/suggestion/question/other），用于反馈数据错误、改进建议或提问；owner/editor（或创建者本人）可关闭/重开 | 评论与状态事件（created/closed/reopened）独立流水，详情页展示「谁在何时关闭/重开」 |
| 复制行（Row Copy） | 网格行操作「复制」：服务端按源行原值批量复制（`POST /{wid}/tables/{tid}/records/copy`），**不触发自动编号 / 默认值 / 日期 auto_fill**，源行空值保持为空 | 需求 0092；复制=新增行（要求表级 `EDIT_RECORDS`，viewer 403）；源行读范围与 `GET /{id}` 同源（越权 / 软删 404）；隐藏字段服务端复制但不回显；单次 ≤200 行 |
| 修改申请（ChangeRequest） | 数据表级变更载体：所有成员可发起（查看者编辑自动生成，owner/editor 可手动创建），含 op（create/update/delete）+ 行增量 values + 提交时基准快照 base_values；仅 owner/editor 可 merge（落库）/close/reopen | 区别于旧「变更单」：同行允许多个 open 申请并存，冲突按字段级基准漂移检测标记，处理时逐项 apply/skip 决策；列表页提供「同行合并视图」（group_by=row 按行聚合、时间倒序）与行组批量审批，冲突字段须在冲突处理页逐字段裁决（无冲突自动合并，冲突不静默覆盖） |
| 三入口 | 网格编辑的三个入口：单元格双击速编、行双击 Drawer 全行编辑、操作列整行编辑按钮 | viewer 在三入口保存均转修改申请，提示「已提交修改申请 #N，处理后生效」 |
| 编辑中标识 | 操作列中的行级修改申请状态位 | 派生自 change_requests 开放查询（status=open），按 row_id 聚合；merge 落库后同行其余 open 申请标记 stale，提交人可 update-base 刷新基准；聚合走 listGrouped（group_by=row）一次拉取行组，消除逐条 get 详情的 N+1 |
| 派生字段（formula） | 数据表字段类型之一：配置 `formula`（用 `[字段名]` 引用本表字段）+ `decimals`，不落物理列，读取时由 analytics 受限公式引擎实时计算；网格 / 行详情只读 | 见 ADR 0100；支持标量 / 聚合 / 窗口函数白名单；普通字段与派生字段禁止互转；公式异常回退 None；lookup 先解析、formula 后计算 |
| 数据表动态引用 | 文档正文中独占段落的占位符 `{{table:表名\|view=视图名\|limit=N}}`，前端渲染为实时数据表 | seed 阶段把符号表名/视图名解析为该工作区真实数字 ID（前端 `tableRef.ts` 只接受数字 ID） |
| 表分组（TableGroup） | 工作区级「数据表分组」：表可归属一个分组（`DataTable.group_id` 可空 = 未分组），侧栏与表列表按组展示，**默认不分组**（列表页分组显示为可选开关） | 见需求 / ADR 0137；分组由 owner/editor 管理，删除分组只把组内表回落未分组；分组随工作区备份往返；表默认建在未分组 |
| 数据表关联图（Table Link Graph） | 工作区数据表之间经 `link` 字段形成的引用关系可视化，**双视图**：「结构」（默认）= 每表一张卡片 + 全部可见字段行（类型图标 + 中文类型标签 + 必填/唯一/隐藏/关联/引用/派生徽标）+ 从**关联字段行**发出、标基数 `1:1`/`1:N`/`N:M` 的关系线；「概览」= 0187 的力导向拓扑图。视图由 `?view=schema|overview` 决定（缺省 schema），`?focus=<tid>&field=<name>` 定位并高亮字段 | 需求 0187 / 0209；端点 `GET /{wid}/tables/link-graph`（节点带 `field_type_counts`、边带 `cardinality`）与 `GET /{wid}/tables/link-graph/schema`（字段明细，≤50 表 / ≤200 字段每表，带 `truncated`）；字段明细一律经 `get_hidden_field_names` 裁剪（按角色隐藏的字段**不出现**，H17 / H64），不输出物理列名；跨工作区 / 已删 / 无权目标仍是虚拟卡片（负 id）且不带表名；结构布局是**确定性**纯函数 `schemaLayout.computeSchemaLayout`（引用深度分层 + 组内网格，无第三方布局依赖），卡片拖动只在本会话生效、不持久化；字段类型图标单一来源 `utils/fieldTypeIcons.tsx`（与 `fieldTypeMeta.ts` 的键集由测试钉死） |
| 列式记录（record_mode=columns） | 响应是「列名 → 数组」而非对象数组时，按 `record_layout` 的 `{目标列: 源键}` 逐索引拼行 | 用于 Open-Meteo 等 `daily.time[]` / `daily.temp[]` 形态；长度不齐补空值 |
| AI 调用记录（LlmRun） | 每次模型调用一行的留痕表 `llm_run`：用户 / 工作区 / 动作 / 模型 / token 用量 / 耗时 / 状态 / 错误摘要 / `request_id`，**不存提示词与输出全文** | 见 ADR 0020 C7 / D9；`GET /api/v1/llm/runs` 只返回本人记录；与 `core_event("llm.invoke")` 同写；不进工作区备份（保留策略见 ADR 0020 P3） |
| 行所有权边界（Row Ownership Boundary） | 同步链路里「每行由谁新建 dict」的约定：只有 `pipeline.to_records` 与 Provider 归一（`normalize.apply_field_mapping`）两处新建行对象，其余环节一律就地改写同一对象，`runner.on_batch` 不再整批复制 | 见 ADR 0043 D2；保证行间互不共享（跨批不污染），同时把单行拷贝从 5 次降到 2 次；`fill_entrant` / `apply_row_defaults` / `apply_row_filter` 的 `inplace=True` 只允许在已拥有行对象处启用 |
| WAL 收尾检查点（WAL Checkpoint on Run End） | 每轮数据同步结束（success / partial / failed 三态）后，SQLite + WAL 连接执行一次 `PRAGMA wal_checkpoint(TRUNCATE)`，让 WAL 文件回落 | 见 ADR 0043 D4；实现 `core/database.checkpoint_wal()`，忙或异常只记日志、返回 False，不改运行记录状态；非 SQLite / 非 WAL 直接跳过 |
| 视图排序索引（Sort Index） | 动态物理表上按某视图 `sortings` 的「字段 + 方向」建的复合索引（尾补 `id ASC`），命名 `ix_{表}_sort_{n}`，每表上限 3 个 | 见 ADR 0046 D4；入口 `ensure_sort_index`，视图保存与记录列表首查惰性建，幂等可 DROP 还原；与数据源幂等 `match` 索引互不复用 |
| 选项截断（Options Truncation） | select / multiselect 字段在表详情与字段列表序列化时 options > 500 截断为前 500，并带 `options_truncated: true` 与 `options_total` | 见 ADR 0046 D6；`GET /fields?full=1` 返回全量（字段编辑 / 筛选配置专用）；截断字段 Tag 颜色 fallback 由「选项位置」改「值稳定哈希」 |
| 记录计数分离缓存（Records Count Cache） | 行列表的 `total` 计数与行数据分开缓存：按（表, 用户, 过滤签名）5s `list_cache`，offset 不参与签名（翻页不重算计数），写事件失效 | 见 ADR 0046 D3；`count_rows` 独立入口，`list_rows` 可传入 total 跳过内部计数；GET /records 读缓存与其同事件失效 |
