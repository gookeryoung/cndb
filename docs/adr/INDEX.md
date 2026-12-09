# ADR INDEX（机器生成，勿手改）

> 由 `make adr-index` 生成、`make adr-check` 校验；面向上下文预算有限的 Agent：
> **先读本文件（约 20 KB）挑 ADR，再读命中的 1–2 份**（目录全量约 2.4 MB，不要整目录遍历）。
> 人读的、按功能域分组并带落地阶段 / 代码 / 测试列的索引见 [README.md](README.md)。
> 找某个模块归谁管：`make adr-find Q=<关键词>`（同时匹配标题、文件名、代码落点），不必先读本文件。

| [0002](0002-frontend-check-sharding.md) | Frontend Check 拆分并行（分片 + 覆盖率合并） | Implemented |  | frontend/vite.config.ts, frontend/scripts/check-coverage.mjs |
| [0003](0003-view-visibility-permission-model.md) | 视图可见性三档模型与开放范围上限 | Implemented |  | plugins/tables/routers/views.py, plugins/tables/services/core/view_access.py |
| [0004](0004-row-level-permission-rules.md) | 行级权限规则（特定筛选规则数据行的查看 / 编辑控制） | Implemented | 无卡片（需求直接立项，原文见「口径」） | plugins/tables/models.py, plugins/tables/services/core/access.py |
| [0005](0005-change-request-row-merge-view.md) | 修改申请同行合并视图与冲突裁决 | Implemented | 无卡片（需求直接立项，原文见「口径」） | src/cndb/plugins/change_requests/services.py, src/cndb/plugins/change_requests/routers/change_requests.py |
| [0006](0006-periodic-datasource-sync.md) | 周期性外部数据同步框架（Provider × SyncJob × Cursor × Normalizer） | Implemented | 0006-periodic-datasource-sync.md | src/cndb/plugins/base.py, src/cndb/plugins/tables/services/importing/api_fetch.py |
| [0008](0008-offline-docker-image-export.md) | 离线部署镜像导出 | Implemented | 0008-offline-docker-image-export.md | docs/DEPLOY_TENCENT.md, README.md |
| [0010](0010-document-file-import.md) | 文档通用文件导入（md / docx / html / 纯文本族，单文件与压缩包模式） | Implemented | 0010-document-file-import.md | plugins/documents/routers/vault.py, plugins/documents/services/obsidian.py |
| [0012](0012-workspace-global-search.md) | 工作区顶栏统一搜索（文档 + 数据表，默认按激活视图收敛） | Implemented |  | src/cndb/plugins/workspaces/routers/search.py, src/cndb/plugins/workspaces/services/search.py |
| [0014](0014-llm-prompt-datasource-sync.md) | 数据同步接入大模型（llm_prompt Provider + 提示词 + cron + 连通测试） | Implemented | 0014-llm-prompt-datasource-sync.md | src/cndb/plugins/datasource/providers/base.py, src/cndb/plugins/datasource/providers/http_json.py |
| [0016](0016-auth-background-animation.md) | 认证页静态晶格背景（JS 一次生成，固定深色舞台，青紫渐变） | Implemented | 0016-auth-background-animation.md | frontend/src/components/auth-background/lattice.ts, frontend/src/components/auth-background/engine.ts |
| [0017](0017-guest-document-share.md) | 文档游客级只读分享（匿名分享链接） | Implemented | 0017-guest-document-share.md | src/cndb/plugins/documents/routers/public.py, src/cndb/plugins/documents/routers/share.py |
| [0018](0018-import-header-row-detection.md) | 导入表头行自动识别（顶部合并行兼容 + 概率提示 + 人工改选） | Implemented | 0018-import-header-row-detection.md | plugins/tables/services/transfer/header_detect.py, plugins/tables/services/transfer/spreadsheet.py |
| [0019](0019-llm-prompt-config-simplify.md) | 大模型提示词配置简化（个人级连接 + 内置系统提示词 + 空表自动落表 + 提示词可靠性） | Implemented | 0019-llm-prompt-config-simplify.md | src/cndb/plugins/llm/models.py, src/cndb/plugins/llm/plugin.py |
| [0020](0020-llm-platform-capability.md) | 大模型能力平台化（LLM Gateway + 能力目录 + 应用地图） | Implemented | 0020-llm-platform-capability.md | src/cndb/plugins/llm/models.py, src/cndb/plugins/llm/services/connection.py |
| [0021](0021-home-favorite-views-panel.md) | 主页「我的视图」收藏面板与工作区 / 收藏视图自定义排序 | Implemented | 0021-home-favorite-views-panel.md | frontend/src/pages/workspace/WorkspaceList.tsx, frontend/src/pages/grid/gridViewBar.tsx |
| [0022](0022-gallery-view-content-tables.md) | 卡片画廊视图（gallery）与 LLM 抓取资讯示例 | Implemented | 0022-gallery-view-content-tables.md | docs/requirements/0022-gallery-view-content-tables.md, docs/adr/0003-view-visibility-permission-model.md |
| [0023](0023-configurable-view-dashboard.md) | 可配置复杂视图模板（dashboard 画布） | Implemented | 无卡片（需求直接立项，原句逐字见 | frontend/src/pages/grid/views/ChartView.tsx, frontend/src/pages/grid/views/chartBoard.ts |
| [0024](0024-storage-snapshot-refresh.md) | 管理台空间分配改读后台快照（定期同步 + 秒开） | Implemented | 0024-storage-snapshot-refresh.md | docs/requirements/0024-storage-snapshot-refresh.md, src/cndb/plugins/workspaces/services/storage.py |
| [0025](0025-document-asset-formats.md) | 文档多格式上传（PDF / Office / 图片原样存档）与按格式区分图标 | Implemented | 0025-document-asset-formats.md | plugins/documents/models.py, plugins/documents/routers/file_import.py |
| [0026](0026-chrome81-compat.md) | Chrome 81 兼容基线（生产构建与视觉一致） | Implemented | 0026-chrome81-compat.md | frontend/vite.config.ts, frontend/package.json |
| [0027](0027-tech-system-tree.md) | 科研项目管理新增技术体系表与「技术脉络」树形视图 | Implemented | 0027-research-tech-system-tree.md | docs/requirements/0027-research-tech-system-tree.md, src/cndb/cli/seed/datasets.py |
| [0028](0028-auto-increment-preview.md) | 新增行自动编号：预览数值与手动修改（按库内已有数据往后排） | Implemented | 0028-auto-increment-preview.md | src/cndb/plugins/tables/field_types/text.py, src/cndb/plugins/tables/services/core/records.py |
| [0029](0029-help-docs-refactor.md) | 帮助功能重构为独立「帮助文档」路由（两级导航 + 典型示例下载） | Implemented | 0029-help-docs-refactor.md | frontend/src/pages/help/HelpDocsPage.tsx, frontend/src/pages/help/helpNav.tsx |
| [0030](0030-help-figures.md) | 帮助文档图示例（服务端生成 SVG + 后台定期重建） | Implemented | 0030-help-figures.md | src/cndb/plugins/help/routers/figures.py, src/cndb/plugins/help/schemas.py |
| [0031](0031-font-and-css-typography.md) | 全站字体与 CSS 排版口径（默认标准字号 / 正文常规字重 / Outfit + JetBrains Mono） | Implemented | 0031-typography-defaults.md | frontend/src/theme/fonts.ts, frontend/src/theme/ThemeProvider.tsx |
| [0034](0034-market-daily-snapshot-sync.md) | 全市场快照式增量同步（流式落表 + 动态标的 + 批间续租） | Implemented | 0034-market-daily-incremental-sync.md | src/cndb/plugins/datasource/services/pipeline.py, src/cndb/plugins/datasource/services/runner.py |
| [0035](0035-datasource-sync-throughput.md) | 数据同步吞吐优化（选项校验缓存 + 轻量落表） | Implemented | 0035-datasource-sync-throughput.md | src/cndb/plugins/datasource/services/pipeline.py, src/cndb/plugins/datasource/services/runner.py |
| [0036](0036-help-docs-hierarchy.md) | 帮助文档四级层级（部分 / 主题 / 小节 / 条目）与内容补全 | Implemented | 0036-help-docs-hierarchy.md | frontend/src/pages/help/helpNav.tsx, frontend/src/pages/help/HelpDocsPage.tsx |
| [0037](0037-datasource-sync-progress-speed.md) | 数据同步拉取提速与运行进度 | Implemented | 0037-datasource-sync-progress-speed.md | src/cndb/plugins/tables/services/core/records.py, src/cndb/plugins/tables/services/importing/importer.py |
| [0038](0038-field-ddl-atomicity.md) | 字段物理 DDL 的原子回退（新增必填字段 / 建表 / 类型切换） | Implemented | 0038-field-ddl-atomicity.md | src/cndb/plugins/tables/routers/fields.py, src/cndb/plugins/tables/routers/tables.py |
| [0039](0039-datasource-daily-sync-reliability.md) | 数据同步落库吞吐提升（批大小 / 索引缓存 / 提交合并） | Implemented | 0039-datasource-daily-sync-reliability.md | src/cndb/plugins/datasource/services/pipeline.py, src/cndb/plugins/datasource/services/write.py |
| [0041](0041-datasource-running-tasks-list.md) | 数据同步顶部运行中任务多行列表 | Implemented | 0041-datasource-running-tasks-list.md | frontend/src/pages/datasource/DatasourcePage.tsx, frontend/src/pages/datasource/syncProgress.ts |
| [0042](0042-edit-toolbar-insert-entries.md) | 文档插入图片 / 插入表格引用入口收进编辑模式工具栏 | Implemented | 0042-edit-toolbar-insert-entries.md | frontend/src/components/Document/MarkdownToolbar.tsx, frontend/src/pages/documents/DocumentEditorPage.tsx |
| [0043](0043-datasource-write-path-overhead.md) | 数据同步落库剩余开销削减（行拷贝收敛 / 幂等匹配分片 / WAL 收尾 / 失败明细有界） | Implemented | 0043-datasource-write-path-overhead.md | src/cndb/plugins/datasource/services/pipeline.py, src/cndb/plugins/datasource/services/runner.py |
| [0044](0044-documents-mobile-toolbar-compact.md) | 文档列表页移动端布局紧凑化 | Implemented | 0044-documents-mobile-toolbar-compact.md | frontend/src/pages/documents/DocumentsPage.tsx, frontend/src/pages/documents/DocumentsPage.test.tsx |
| [0045](0045-document-table-ref-view-and-export.md) | 文档数据表引用支持视图过滤与导出真实渲染 | Implemented | 0045-document-table-ref-view-and-export.md | frontend/src/pages/documents/InsertTableModal.tsx, frontend/src/pages/documents/DocumentEditorPage.tsx |
| [0046](0046-web-performance-bottlenecks.md) | 网页性能瓶颈识别与读路径优化（大表页面切换卡滞） | Implemented | 0046-web-performance-bottlenecks.md | src/cndb/plugins/tables/routers/records.py, src/cndb/plugins/tables/services/core/records.py |
| [0047](0047-permission-denied-message.md) | 权限不足错误提示增强（角色 + 拥有者联系指引） | Implemented | 0047-permission-denied-message.md | src/cndb/core/errors.py, src/cndb/plugins/tables/services/core/access.py |
| [0048](0048-document-chart-templates.md) | 文档可视化图形（类别 → 图形模板 → 用户图表实例） | Implemented | 0048-document-chart-templates.md | frontend/src/components/Document/chartBlock.ts, frontend/src/components/Document/ChartEmbed.tsx |
| [0049](0049-mhtml-import.md) | MHTML 导入（内嵌素材入库，图片不丢失） | Implemented | 0049-mhtml-import.md | src/cndb/plugins/documents/routers/file_import.py, frontend/src/api/documents.ts |
| [0050](0050-user-password-management.md) | 用户自助修改密码与管理员重置他人密码 | Implemented | 0050-user-password-management.md | src/cndb/plugins/accounts/routers/auth.py, src/cndb/plugins/accounts/routers/users.py |
| [0051](0051-document-chart-preview-and-width.md) | 文档图表实时预览占比与图表 / 表格引用宽度 | Implemented | 0051-document-chart-preview-and-width.md | frontend/src/pages/documents/ChartDesignerModal.tsx, frontend/src/components/Document/chartBlock.ts |
| [0052](0052-document-chart-inline-embed.md) | 文档图表由「外部实例引用」改为「正文内嵌 Markdown」 | Implemented | 0052-document-chart-inline-embed.md | frontend/src/components/Document/chartBlock.ts, frontend/src/components/Document/ChartEmbed.tsx |
| [0054](0054-dev-port-cleanup.md) | `make dev` 启动前检查并释放开发端口 | Implemented | 0054-dev-port-cleanup.md | scripts/free_ports.py, src/cndb/cli/main.py |
| [0055](0055-header-brand-version.md) | 顶栏品牌字右侧显示应用版本小字 | Implemented | 0055-header-brand-version.md | frontend/src/layouts/MainLayout.tsx, frontend/src/layouts/MainLayout.test.tsx |
| [0056](0056-chart-derived-cell-linkage.md) | 图表设计器派生单元格联动（双轴次值默认留空） | Implemented | 0056-chart-derived-cell-linkage.md | src/cndb/plugins/documents/services/charts/registry.py, src/cndb/plugins/documents/services/charts/render.py |
| [0057](0057-document-draft-diff-view.md) | 文档草稿 — 修改内容查看（diff）、保存与丢弃 | Implemented | 0057-document-draft-diff-view.md | src/cndb/plugins/documents/services/drafts.py, src/cndb/plugins/documents/routers/documents.py |
| [0074](0074-react19-antd6-upgrade.md) | 前端迁移 React 19 + antd 6 | Implemented | 0074-react19-antd6-upgrade.md | frontend/package.json, frontend/src/main.tsx |
| [0075](0075-workspace-full-backup.md) | 工作区全量备份与恢复（归档格式 + 覆盖恢复） | Implemented | 0075-workspace-full-backup.md | src/cndb/plugins/workspaces/routers/workspaces.py, src/cndb/plugins/workspaces/services/backup_io.py |
| [0076](0076-pipeline-check-dsl.md) | 流水线检查系统与专用 DSL（数据表 / 文档质量检查 + 可扩展检查动作注册表） | Implemented | 0076-pipeline-check-dsl.md | src/cndb/plugins/tables/services/governance/detect.py, src/cndb/plugins/documents/services/charts/inline.py |
| [0080](0080-workspace-module-selection.md) | 工作区类型改为可勾选功能模块与顶部导航适配 | Implemented | 0080-workspace-module-selection.md | src/cndb/plugins/workspaces/models.py, src/cndb/plugins/workspaces/schemas/models.py |
| [0087](0087-docx-xlsx-online-preview.md) | Word（docx）/ Excel（xlsx）原件在线预览 | Implemented | 0087-docx-xlsx-online-preview.md | src/cndb/plugins/documents/models.py, src/cndb/plugins/documents/services/importers/formats.py |
| [0099](0099-datasource-push.md) | 数据同步支持对外推送 | Implemented | 0099-datasource-push.md | src/cndb/core/http.py |
| [0100](0100-formula-derived-fields.md) | 数据表派生字段（公式 / 函数生成） | Implemented | 0100-formula-derived-fields.md | src/cndb/plugins/tables/field_types/formula.py, src/cndb/plugins/tables/services/core/formulas.py |
| [0104](0104-datasource-trim-stock-daily-capabilities.md) | 数据同步裁剪股市日线专用能力（删除 rows_array / row_defaults / row_filter / scale / url_hosts / backfill_date / workers） | Implemented | 0104-datasource-trim-stock-daily-capabilities.md | src/cndb/plugins/datasource/providers/base.py, src/cndb/plugins/datasource/providers/http_json.py |
| [0105](0105-beginner-hints-and-help-hierarchy.md) | 面向初级用户的界面提示易读性与帮助文档层级下沉 | Implemented | 0105-beginner-hints-and-help-hierarchy.md | frontend/src/pages/help/helpNav.tsx, frontend/src/pages/help/HelpDocsPage.tsx |
| [0114](0114-pipeline-rule-version-history.md) | 流水线规则版本历史（手动保存 / 恢复版本 / 两版 DIFF） | Implemented | 0114-pipeline-rule-version-history.md | src/cndb/plugins/pipeline/models.py, src/cndb/plugins/pipeline/routers/workflows.py |
| [0116](0116-frontend-performance-program.md) | 前端性能提升专项（首屏 / 文档按需加载 / 路由预取 / 性能门禁） | Implemented | 0116-frontend-performance-program.md | frontend/src/main.tsx, frontend/src/components/ProtectedRoute.tsx |
| [0117](0117-legacy-browser-performance.md) | 低版本浏览器性能专项（Chromium 81 交互时延与兜底成本） | Implemented | 0117-legacy-browser-performance.md | frontend/src/theme/themeMix.ts, frontend/src/index.css |
| [0119](0119-hard-constraint-registry.md) | 硬约束台账与 AGENTS 硬约束管理 | Implemented | 0119-hard-constraint-registry.md | AGENTS.md, docs/AI_DRIVEN_DEV_FLOW.md |
| [0123](0123-mobile-responsive-adaptation.md) | 全站移动端显示适配专项（响应式优先） | Implemented | 0123-mobile-responsive-adaptation.md | frontend/src/index.css, frontend/src/hooks/useResponsive.ts |
| [0129](0129-pptx-async-pdf-preview.md) | PPTX 后台异步转 PDF 预览（衍生件缓存 + 独立转换容器 + 失败降级） | Implemented | 0129-pptx-async-pdf-preview.md | src/cndb/plugins/documents/services/importers/importer.py, src/cndb/plugins/documents/routers/documents.py |
| [0130](0130-plugin-boundary-convergence.md) | 插件边界收敛与布局治理（本轮只做收敛项，包化 / 内核化留待触发） | Implemented |  | src/cndb/core/plugin_registry.py, src/cndb/core/http.py |
| [0131](0131-lookup-redundant-columns.md) | lookup 显示值写入冗余列（`_lk_*`）后过滤 / 排序 / COUNT 下推 | Implemented | 无卡片（需求直接立项） | src/cndb/plugins/tables/services/core/records.py, src/cndb/plugins/tables/services/core/lookups.py |
| [0136](0136-matrix-score-entry.md) | 评分矩阵（矩阵视图内按「对象 × 月份」录入） | Implemented | 0136-matrix-score-entry.md | src/cndb/plugins/tables/routers/records.py, src/cndb/plugins/tables/routers/views.py |
| [0137](0137-table-groups.md) | 数据表分组（侧栏与列表均可用，默认不分组） | Implemented | 0137-table-groups.md | src/cndb/plugins/tables/models.py, src/cndb/plugins/tables/schemas/models.py |
| [0139](0139-row-recycle-bin.md) | 行回收站（删除统一软删 + 列表 / 恢复 / 彻底删除 / 保留期） | Implemented | 0139-row-recycle-bin.md | src/cndb/plugins/tables/services/core/records.py, src/cndb/plugins/tables/routers/records.py |
| [0140](0140-record-concurrency-control.md) | 直编并发冲突检测（行版本 `_rev` + 可选 `If-Match`） | Implemented | 0140-record-concurrency-control.md | src/cndb/plugins/tables/services/core/records.py, src/cndb/plugins/tables/services/core/ddl.py |
| [0144](0144-row-history-and-revert.md) | 行级历史与撤销（只存 diff + 撤销生成新版本） | Implemented | 0144-row-history-and-revert.md | src/cndb/plugins/tables/models.py, src/cndb/alembic/versions/ea1b2c3d4e5f_add_row_revision_and_idempotency.py |
| [0150](0150-ddl-impact-estimate.md) | 大表 DDL 影响预估（抽样估算 + 可选强制确认） | Implemented | 0150-ddl-dry-run.md | src/cndb/plugins/tables/services/core/ddl_impact.py, src/cndb/plugins/tables/routers/fields.py |
| [0152](0152-document-export-templates.md) | 文档导出模板（可配置字体 / 标题 / 段落，一套模板同时供电 Word 与 PDF） | Implemented | 0152-document-export-templates.md | src/cndb/plugins/documents/models.py, src/cndb/plugins/documents/services/export/theme.py |
| [0153](0153-multi-workspace-team-model.md) | 多工作区统一管理（团队层 + 工作区权限边界） | Implemented | 0153-multi-workspace-team-model.md | src/cndb/plugins/workspaces/models.py, src/cndb/plugins/workspaces/permissions.py |
| [0154](0154-workspace-link.md) | 工作区链接（跨工作区只读引用，两级授权） | Implemented | 0154-workspace-link.md | src/cndb/plugins/workspaces/permissions.py, src/cndb/plugins/workspaces/models.py |
| [0155](0155-cross-workspace-document-move.md) | 文档跨工作区移动（子树 + 多选真移动、文件搬迁、分享保留、申请随行、配额先判） | Implemented | 0155-cross-workspace-document-move.md | src/cndb/plugins/documents/models.py, src/cndb/plugins/documents/routers/documents.py |
| [0156](0156-cross-workspace-reference-repair.md) | 跨工作区移动后的引用修复（诊断 + 三策略 + 版本化改写） | Implemented | 0156-cross-workspace-reference-repair.md | src/cndb/plugins/documents/services/parse.py, src/cndb/plugins/documents/services/export/table_refs.py |
| [0158](0158-link-as-analytics-datasource.md) | 工作区链接作为分析数据源（跨工作区只读分析） | Implemented | 0158-link-as-analytics-datasource.md | src/cndb/plugins/analytics/services/templates.py, src/cndb/plugins/analytics/services/compute.py |
| [0159](0159-multi-link-union-and-join.md) | 多链接汇总与跨工作区关联（分析数据源 P3） | Implemented | 0159-multi-link-union-and-join.md | src/cndb/plugins/analytics/schemas.py, src/cndb/plugins/analytics/services/templates.py |
| [0160](0160-home-summary-aggregation.md) | 主页待办聚合端点（`GET /api/v1/home/summary`） | Implemented | 0160-home-navigation-layout.md | src/cndb/plugins/workspaces/routers/workspaces.py, src/cndb/plugins/change_requests/models.py |
| [0161](0161-workspace-permission-boundary-hardening.md) | 工作区 / 团队权限边界收紧（私有可见性统一判定 + 管理面不得提权到 owner） | Implemented | 无卡片（由权限审计直接立项；口径 | src/cndb/plugins/workspaces/permissions.py, src/cndb/plugins/workspaces/routers/member_routes.py |
| [0163](0163-workspace-multi-team-data-sharing.md) | 工作区多团队数据共享（团队授权扩展为 viewer / editor） | Implemented | 0163-workspace-multi-team-data-sharing.md | src/cndb/plugins/workspaces/permissions.py, src/cndb/plugins/workspaces/services/links.py |
| [0164](0164-document-viewer-rotation.md) | 文档阅读器旋转 / 水平镜像（自动判定 + 手动纠偏） | Implemented | 0164-document-viewer-rotation.md | frontend/src/pages/documents/DocumentAssetView.tsx, frontend/src/api/documents.ts |
| [0177](0177-document-template-integration.md) | 文档模板整合（导出模板 / 内容模板双表并存，契约与入口收敛 + 文档级排版模板绑定） | Implemented | 0177-document-template-integration.md | src/cndb/plugins/documents/models.py, src/cndb/plugins/documents/services/export/templates.py |
| [0180](0180-content-module-split.md) | content 模块拆分（单文件 1529 行 → 10 个内聚模块，公开面零变更） | Implemented | 0180-content-module-split.md | docs/requirements/0180-content-module-split.md, docs/adr/0130-plugin-boundary-convergence.md |
| [0185](0185-content-template-builtin-library.md) | 内容模板内置库（分类 → 模板两级，代码常量只读，首批「科研项目管理」） | Implemented | 0185-content-template-builtin-library.md | src/cndb/plugins/documents/services/content_builtins.py, src/cndb/plugins/documents/services/content_templates.py |
| [0186](0186-document-numbering-single-authority.md) | 文档编号单一权威（导出模板 `mode` + 显式序号让位 + 内置内容模板去号） | Implemented | 0186-document-numbering-single-authority.md | src/cndb/plugins/documents/services/export/templates.py, src/cndb/plugins/documents/services/export/numbering.py |
| [0187](0187-table-link-graph.md) | 数据表关联图（link 关系聚合可视化；P0 只读 + P1 图上编辑） | Implemented | 0187-table-link-graph.md | src/cndb/plugins/tables/services/core/link_graph.py, src/cndb/plugins/tables/routers/tables.py |
| [0188](0188-table-field-dictionary.md) | 数据表字段字典（字段业务元数据 + 一源三态导出 + 标准符合度） | Implemented | 0188-table-field-dictionary.md | src/cndb/plugins/tables/models.py, src/cndb/plugins/tables/routers/dictionary.py |
| [0201](0201-attachment-content-hash.md) | 附件内容指纹（SHA-256）持久化与展示 | Implemented | 0201-attachment-content-hash.md | src/cndb/plugins/files/models.py, src/cndb/plugins/files/services.py |
| [0203](0203-excalidraw-whiteboard.md) | 白板（场景）作为文档新体裁（kind 矩阵 + 内置场景模板 + 三态导出 + 沙箱子应用） | Implemented | 0203-excalidraw-whiteboard.md | src/cndb/plugins/documents/models.py, src/cndb/plugins/documents/services/content/write.py |
| [0209](0209-table-graph-field-level.md) | 数据表关联图增强（字段级结构视图 + 基数与字段行连线 + 页签前置） | Implemented | 0209-table-graph-field-level.md | src/cndb/plugins/tables/services/core/link_graph.py, src/cndb/plugins/tables/routers/tables.py |
| [0211](0211-design-module-removal.md) | 全面移除设计模块（结构 DSL / 3D 预览）与存量兼容 | Implemented | 0211-design-module-removal.md | src/cndb/plugins/workspaces/modules.py, src/cndb/plugins/workspaces/models.py |
| [0212](0212-formal-diagrams.md) | 正式流程图 / 泳道图（BPMN 2.0）与文档轻量图（Mermaid） | Implemented | 0212-formal-diagrams.md | src/cndb/plugins/documents/kinds.py, src/cndb/plugins/documents/models.py |
| [0213](0213-template-ui-primitives.md) | 文档模板页公共 UI 原语抽取（页头 / 双栏 / 分组 / 可选行） | Implemented | 无卡片（需求直接立项；后续补卡片时按模板迁回）。需求原句与 | frontend/src/pages/documents/ContentTemplatePanel.tsx, frontend/src/pages/documents/ExportTemplatePanel.tsx |
| [0215](0215-bpmn-template-library.md) | 流程图模板改为正式 BPMN 内置库（Excalidraw 只服务白板） | Implemented | 0215-bpmn-template-library.md | src/cndb/plugins/documents/services/scene_builtins.py, src/cndb/plugins/documents/services/scene_templates.py |
| [0216](0216-wechat-login-and-binding.md) | 微信登录（PC 扫码）与已有账号绑定微信 | Implemented | 0216-wechat-login-and-binding.md | src/cndb/plugins/accounts/routers/auth.py, src/cndb/plugins/accounts/services/sessions.py |
| [0218](0218-concurrency-model.md) | 并发模型（先让多 worker 变安全，再谈开不开） | Implemented | 0218-concurrency-model.md | src/cndb/cli/main.py, src/cndb/app.py |
| [0219](0219-auto-index.md) | 动态表自动索引（把已有的两套手工索引收敛成统一策略 + 可观测） | Implemented | 0219-auto-index.md | src/cndb/plugins/tables/services/core/ddl.py, src/cndb/plugins/datasource/services/write.py |
| [0220](0220-brotli.md) | Brotli 压缩（离线预压缩静态资源 + 运行时小响应按需压缩） | Implemented | 0220-brotli.md | src/cndb/app.py, src/cndb/core/config.py |
| [0221](0221-filter-index.md) | 过滤字段自动索引（把「越用越慢」的过滤查询变成索引命中） | Implemented | 0221-filter-index.md | src/cndb/plugins/tables/services/core/index_policy.py, src/cndb/plugins/tables/services/core/ddl.py |
| [0222](0222-inter-variable-font.md) | Inter 改用 variable 字体（一次会话少下 47 KiB）+ 首屏字体预算口径修正 | Implemented |  | frontend/src/main.tsx, frontend/src/index.css |
| [0223](0223-theme-override-cleanup.md) | 收口深色主题的「属性选择器兜底层」（组件改用 CSS 变量，删 105 条覆盖选择器） | Implemented |  | frontend/src/index.css, frontend/src/components/AuthedFile.tsx |
| [0224](0224-scene-load-cache.md) | 白板编辑器加载提速（`/scene/` 分层缓存 + 入口资源长缓存化） | Implemented |  | src/cndb/app.py, frontend/scene-app/vite.config.ts |
| [0225](0225-drop-win7-compat.md) | 放弃 Win7 兼容（依赖统一抬版） | Implemented | 0225-drop-win7-compat.md | pyproject.toml, src/cndb/__init__.py |
| [0226](0226-write-path-connection.md) | 写路径连接占用与事务语义修正 | Implemented | 0226-write-path-connection.md | src/cndb/plugins/tables/services/core/records.py, src/cndb/plugins/tables/services/core/links.py |
| [0227](0227-multi-worker.md) | 多 worker 并发（单例组件跨进程化） | Implemented | 0227-multi-worker.md | src/cndb/core/runtime_mode.py, src/cndb/core/ratelimit.py |
| [0229](0229-review-dispatch-and-inbox.md) | 维护任务的分发与审查（待办收件箱 + 显式指派 + 审查留痕） | Implemented | 0229-review-dispatch-and-inbox.md | src/cndb/plugins/workspaces/services/home_summary.py, src/cndb/plugins/workspaces/routers/home.py |
| [0230](0230-bpmn-canvas-controls.md) | 流程图画布功能按钮（历史 / 缩放 / 自动排布 / 对齐分布） | Implemented | 0230-bpmn-canvas-controls.md | frontend/src/pages/documents/bpmn/BpmnEditor.tsx, frontend/src/pages/documents/bpmn/BpmnEditor.css |
| [0231](0231-doc-quality-gates.md) | 文档质量门禁（doc-lint） | Implemented | 0231-doc-quality-gates.md | scripts/gates.py, .github/workflows/ci.yml |
| [0236](0236-ui-visual-baseline.md) | 界面视觉基线 v2（两级描边 + 主色可达性 + 表面层次） | Implemented | 0236-ui-visual-baseline.md | frontend/src/theme/theme.ts, frontend/src/theme/presets/light.ts |
| [0237](0237-pending-count-parity.md) | 待办计数的单一口径与收件箱深层链接 | Implemented | 0237-pending-count-parity.md | src/cndb/plugins/workspaces/services/home_summary.py, src/cndb/plugins/workspaces/services/inbox.py |
| [0238](0238-visio-document-viewer.md) | Visio 图文档（VSDX）查看与多页放映 | Implemented | 0238-visio-document-viewer.md | src/cndb/plugins/documents/models.py, src/cndb/plugins/documents/kinds.py |
| [0239](0239-team-workspace-import.md) | 团队「迁入工作区」（既有工作区改归属，不复制数据） | Implemented | 0239-team-workspace-import.md | src/cndb/plugins/workspaces/routers/workspaces.py, src/cndb/plugins/workspaces/routers/teams.py |
| [0240](0240-pptx-pdf-cache-hit-fast-path.md) | PPTX 预览 / 放映的 PDF 缓存命中快路径 | Implemented | 0240-pptx-pdf-cache-hit-fast-path.md | src/cndb/plugins/documents/services/preview/pptx_pdf.py, src/cndb/plugins/documents/routers/documents.py |
| [0243](0243-mindmap-structural-editor.md) | 思维导图结构化编辑（右侧树面板改缩进文本，正文仍是唯一真相） | Implemented | 0243-mindmap-structural-editor.md | frontend/src/pages/documents/docMindmap.ts, frontend/src/components/Document/MermaidBlock.tsx |
| [0246](0246-theme-surface-layering.md) | 主题表面分层与控件边界可见性（表面 / 交互 / 激活三级量化） | Implemented | 0246-theme-surface-layering.md | frontend/src/index.css, frontend/src/theme/theme.ts |
| [0247](0247-mark-highlight-syntax.md) | Markdown 高亮标记（`==高亮==`）三端一致 | Implemented | 0247-mark-highlight-syntax.md | frontend/src/components/Document/MarkdownPreview.tsx, frontend/src/components/Document/MarkdownLiveEditor.tsx |
| [0249](0249-docx-pdf-preview-fidelity.md) | DOCX 原件预览保真度（本地报告级 PDF + 分层解析，零镜像增量） | Implemented | 0249-docx-preview-fidelity.md | src/cndb/plugins/documents/services/preview/office.py, src/cndb/plugins/documents/services/preview/pptx_pdf.py |
| [0251](0251-bpmn-label-font-size.md) | 流程图（BPMN）标签字号可调（文档级 + 元素级，`cn:` 扩展属性承载） | Implemented | 0251-bpmn-label-font-size.md | frontend/src/pages/documents/bpmn/BpmnEditor.tsx, frontend/src/pages/documents/bpmn/BpmnViewer.tsx |
| [0254](0254-slides-deck.md) | 演示文稿（Slides）体裁：结构化 deck + 前端唯一布局求解 + 受控 OOXML 出口 | Implemented | 0254-slides-document.md | src/cndb/plugins/documents/kinds.py, src/cndb/plugins/documents/models.py |
| [0256](0256-mindmap-layouts.md) | 思维导图多类别渲染（结构类型 7 类 · 数据唯一画法可换 · 导出出图） | Implemented | 0256-mindmap-layouts.md | frontend/src/components/Document/mindmapTree.ts, frontend/src/components/Document/MindmapPanel.tsx |
| [0258](0258-mindmap-themes.md) | 思维导图渲染样式（8 套主题 · 与结构类型正交 · 预览与导出同色板） | Implemented | 0258-mindmap-themes.md | frontend/src/components/Document/mindmapLayout.ts, frontend/src/components/Document/mindmapTree.ts |
| [0259](0259-mindmap-line-shapes.md) | 思维导图连线线形（主题自带线形 · 渲染期重塑 · 布局零改动） | Implemented | 0259-mindmap-line-shapes.md | frontend/src/components/Document/mindmapTheme.ts, frontend/src/components/Document/mindmapLayout.ts |
