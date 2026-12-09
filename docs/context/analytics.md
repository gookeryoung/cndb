# 术语分片：analytics

> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。
> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。

共 20 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。

| Term | Meaning | Notes |
|---|---|---|
| 链接数据源（Link Datasource） | 分析模板的一种数据源类型（`source.type="link"`）：把工作区链接作为分析取数入口，产出与只读网格**同权**（源工作区 `READ` + 行级规则 + 字段隐藏），模板只存定义、执行按打开者身份 | 见 ADR 0158；MVP 单数据源、内存聚合、不支持 join / union；链接失效时执行明确报错（404/403），不静默返回空数据；缓存键含 `user_id` + `link_id` + 链接口径签名 |
| 复合数据源（Union / Join） | 分析模板的数据源扩展：`union` = 2–5 个链接按**显式列映射**纵向拼接（`union all` 不去重）；`join` = 左（表 / 链接）× 右（链接）按关联键匹配，仅 `left` / `inner` | 见 ADR 0159；每个输入逐块 `resolve_link` + 行级 + 字段隐藏，任一失效 → **整体 fail-closed**（不做部分结果）；列名规则：join 冲突列 `left.` / `right.`、union 用声明名；仅 `left` / `inner`（右表未匹配行不出现，防行存在性外泄）；禁嵌套、输入 ≤5、扫描额度共享 |
| 数据同步（Datasource Sync） | 工作区级周期性外部数据接入：Provider（请求构造 + 响应解析 + 字段归一）× SyncJob（目标表 / 标的集合 / 幂等键 / 调度，持久化）× Cursor（增量位置）× Normalizer（清洗 + 按 `match_keys` upsert）四者可自由组合 | 插件 `datasource`，端点在 `/api/v1/workspaces/{wid}/datasource`，前端入口为工作区页签「数据同步」（`/w/:wid/datasource`）；内置通用 Provider（ADR 0006 D2）：`http_json`（声明式 HTTP + JSON，含分页 / 时间分片 / 列式记录 / 自定义解析）；领域专用不进适配器层，改装成领域模板；调度走 DB 租约（`lease_owner/lease_until`）保证单飞，生产用 `cndb sync tick` + `deploy/sync.sh` 的 cron；天气 / 资讯 / 业务数据都是同一框架的配置实例 |
| 对外推送（Datasource Push） | 数据同步的 `direction=push` 任务：把工作区数据表按 `push_spec` 分批 POST/PUT/PATCH 到外部接口；支持字段白名单、请求头 / 请求体模板、可选 watermark 增量字段 | 见 ADR 0099；复用同步任务 / 调度 / 租约 / 运行记录 / 凭证会话与 `core.http` SSRF；有失败批次不推进游标，接收方需对重试批次幂等；link / lookup 等无物理列字段不进入载荷 |
| 数据分析（Analytics） | 工作区级分析模块：分析模板（公式 + 图表 + 分组汇总配置，存后端）→ 受限公式引擎逐行派生指标 → 分组汇总（维度 × 聚合，可排序 Top N）与 ChartCard 可视化 | 页面 `/w/:wid/analytics`，支持 `?template=<id>` 深链；统计/数据/汇总可导出 CSV，图表可导出 PNG |
| 凭证会话（DatasourceSession） | 工作区级的请求头 + 密钥集合：任务以 `session_id` 引用，运行期 headers 铺底、密钥作模板变量（`{api_key}`） | **密钥值加密入库**（Fernet / `enc:v1:` 前缀，键名明文，历史明文兼容），只写不回显、不随工作区导出；删除会话会解绑任务；入口在数据同步页「凭证会话」弹窗（列表 / 新建 / 编辑 / 删除） |
| 标的动态来源（entrant_source） | 同步任务声明的 entrant 集合来源：`{"table","field","prefix_in"?}` 运行时查同工作区数据表目标字段 distinct 值（可按前缀过滤），与静态 `entrant_keys` 并集 | 见 ADR 0034；新标的随来源表自动纳入；来源表 / 字段缺失时 run 落 failed 不静默空跑 |
| 串行请求间隔（rate_limit_ms） | 数据同步串行执行时任意相邻两个请求出发时刻的最小间隔 | 见 ADR 0104 D6；`0` 表示不限速；用于防第三方接口限流 |
| 选项值集合缓存（Allowed Values Cache） | `select` / `multiselect` 校验时按 `(config 标识, options 长度)` 复用已构建的允许值 frozenset，避免逐行重建大集合 | 见 ADR 0035 D1；有界（256 条，超出整表清空）+ 身份校验防 id 复用误命中；options 被原地追加（批内预填充 / 全表同步）后长度变化即重建 |
| 轻量落表模式（Light Upsert） | 数据同步等大吞吐链路的落表变体：保留校验、幂等匹配、未知列规划与一次报告构建，跳过列画像 / 参考列推荐 / 清洗建议 / 全表选项同步 | 见 ADR 0035 D2；入口 `Importer.analyze(light=True)` 与 `Importer.execute(sync_options=False)`，由 `upsert_rows(light=True)` 透传；人工导入默认全量，行为不变 |
| 分析范围（Scan Scope） | 分析请求的 `filters`（`{field_name, op, value}` × `filter_logic`）：扫描前先收窄，统计 / 汇总 / 窗口都基于过滤后的行 | 时序表用「时间 >= 起点」绕开单次扫描行数上限（上限 `ANALYTICS_MAX_SCAN_ROWS` 仅兜底）；未知过滤字段直接 400；前端入口在分析页「分析范围」 |
| 时序窗口函数（Window Formula） | 公式里按「分区 + 排序」计算的一类函数：`prev/lag/lead/diff/pct_change/cumsum/rank/ma/rolling_sum/rolling_std` | 公式带 `partition_by` / `order_by` / `order_desc`；第一参数必须是字段引用，聚合仍按整列；`rolling_*` 不满窗返回空；`rank` 也接受时间 / 文本列（全列可数值化按数值，否则按字符串） |
| 字段智能推荐（Analytics Recommendation） | 选表后按字段类型与抽样画像给出角色（metric/dimension/time/identifier/ignored）、基数、非空率、推荐公式/图表/分组汇总与典型示例 | 端点 `GET /{wid}/analytics/recommendations?table_id=`；只读成员即可用，取数复用行级权限与字段隐藏；结果确定性、一次抽样 1000 行 |
| 分析列表（Analytics Manager） | 已保存分析的集中管理入口：列表展示、打开、复制（服务端默认「原名 副本」并重名递增）、删除、新建 | Drawer 入口在页面顶栏；复制端点 `POST /{wid}/analytics/templates/{id}/duplicate`，与保存/另存为共用未保存修改确认 |
| 工作区统计（Workspace Stats） | `GET /{wid}` 返回的统计块：`table_count` / `view_count` / `total_rows` / `member_count`（30s `workspace-stats` 缓存，事件失效）+ **文档数**（需求 0093，实时 COUNT，不进缓存） | 口径：文档数不含文件夹与回收站内容；一级导航「统计」页与工作区列表展开详情均按已启用模块展示（列表接口 `GET /workspaces` 也带该计数，展开详情提供模块入口；未启用文档模块不显示）；统计页布局参考工作区设置，侧栏分项「概览 / 贡献统计」（`?section=` 驱动）；贡献统计走 `GET /{wid}/stats/contributions`（需求 0126，成员可读、全部时间）：按编辑者聚合数据行新建 / 更新 + 文档新建 / 保存，当前 `owner` / `editor` 0 贡献也展示，当前 `viewer` 或已移出但留下直接写活动的人按历史活动推断为「曾为编辑者」；数据行审计自本版本起记录 `actor_id`，历史无操作人行不计入 |
| 数据同步种子（datasource.json） | `examples/datasets/<工作区>/datasource.json`：与 views.json/analytics.json 并列的种子配置，随 `cndb seed` 幂等注入 `datasource_sync_job`（`table` 名称解析为表 ID） | 示例工作区不再内置 `datasource.json`；可照 `examples/datasource/weather-open-meteo.json` 自行声明任务，seed 只注入任务配置（`enabled=true`）不触发联网抓取 |
| 卡片画廊视图（view_type=gallery） | 只读阅读态视图：卡片栅格展示标题 / 多行摘要 / 彩色标签（≤6，超出 +N）/ 日期徽章 / 底部元信息（≤4），整卡点击或 Enter/Space 打开行详情；不接内联编辑、行选中与拖拽 | 见 ADR 0022；配置 7 项存视图 `view_options`（`title_field` / `summary_field` / `tag_fields` / `meta_fields` / `date_field` / `card_size` / `summary_lines`），schema 唯一真相源为 `viewOptionSchema.ts` 的 `GALLERY_OPTIONS`，排序沿用视图 `sortings`；非 grid 视图上限 2000 行，每批渲染 48 张 +「加载更多」 |
| 运行请求进度（Sync Run Progress） | `datasource_sync_run` 的三列运行期计数：`progress_total`（本轮计划请求数）/ `progress_done`（已完成请求数）/ `progress_entrant`（最近完成的标的）；每批落库后回写并提交 | 见 ADR 0037 D4；`GET /sync-jobs/{id}/runs` 返回，前端运行期每 2s 轮询，结束即停；`progress_done <= progress_total`，批间隔最多滞后一批（≤5000 行） |
| 同步后台运行（Background Sync Run） | `POST /sync-jobs/{id}/run` 建 `running` 运行记录后立即返回，实际执行在守护线程中完成 | 见 ADR 0037 D1；后台线程用绑定同一 engine 的新 session 工厂，沿用 DB 租约单飞与批间续期，`finally` 释放；`job.last_status=running` 让刷新页面后可恢复轮询 |
| 运行中同步任务列表（Running Sync Tasks） | 数据同步页顶部的并发运行视图：每个运行中任务一行，展示任务名 / 请求进度 / 当前标的 / 已写入 / 行每秒 / 已用时 / 进度条；常显最多 5 行，超出可展开 | 见 ADR 0041；数据来自任务列表 `last_status=running` + 每任务最新 run（2s 轮询，终态即停），不再维护单一「正在盯」任务；完成即移除并每个 run 提示一次；同一任务仍由 DB 租约单飞（409），不同任务可并行 |
