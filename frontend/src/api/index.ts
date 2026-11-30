/** API 客户端统一出口 — 按资源域拆分实现，此处聚合 re-export，调用方 import 不变.
 *
 * 后端挂载规则：
 * - /api/v1/accounts/auth/*       → 认证（register/login/me）
 * - /api/v1/workspaces/*          → 工作区 + 成员 + pin（route_prefix=""）
 * - /api/v1/workspaces/{wid}/tables/*       → 表 CRUD
 * - /api/v1/workspaces/{wid}/tables/{tid}/fields/*    → 字段
 * - /api/v1/workspaces/{wid}/tables/{tid}/records/*   → 行
 * - /api/v1/workspaces/{wid}/tables/{tid}/views/*     → 视图
 * - /api/v1/workspaces/{wid}/tables/{tid}/permissions → 表级权限
 * - /api/v1/workspaces/{wid}/tables/{tid}/audit       → 审计
 * - /api/v1/workspaces/{wid}/tables/{tid}/export|import|import/async  → 导入导出
 * - /api/v1/workspaces/{wid}/import-csv/*             → CSV 自动建表
 */

export { authApi } from './auth'
export { workspaceApi } from './workspaces'
export { teamApi } from './teams'
export { linksApi } from './links'
export { homeApi } from './home'
export type { HomePendingCounts, HomeSummary } from './home'
export { preferencesApi } from './preferences'
export { chartApi } from './charts'
export type {
  ChartCategoryInfo,
  ChartCreatePayload,
  ChartInstance,
  ChartLabelField,
  ChartRowColumn,
  ChartTemplateInfo,
  ChartTemplatesPayload,
} from './charts'
export { tableApi, tableGroupApi, fieldApi, dictionaryApi, auditApi, permissionApi, tableMembersApi, rowPermissionApi } from './tables'
export { parseDictionaryFilename } from './tables'
export type { DdlImpact } from './tables'
export type {
  LinkGraph,
  LinkGraphCardinality,
  LinkGraphEdge,
  LinkGraphNode,
  LinkGraphSchema,
  LinkGraphTargetState,
  LinkSchemaField,
  LinkSchemaTable,
} from './types'
export { recordApi } from './records'
export type {
  AggregateMetricPayload,
  AggregatePayload,
  AggregateResult,
  BulkReplacePayload,
  BulkReplaceResult,
  RowRevision,
} from './records'
export { viewApi } from './views'
export { importApi, exportApi, fileApi } from './importExport'
export { issuesApi } from './issues'
export { changeRequestsApi } from './changeRequests'
export { adminApi } from './admin'
export type {
  AdminSystemInfo,
  BackupManifest,
  CoreEventActionStat,
  CoreEventItem,
  CoreEventPage,
  CoreEventQuery,
  WorkspaceStorageItem,
  WorkspaceStorageOverview,
} from './admin'
export { systemApi } from './system'
export type { SystemAbout } from './system'
export { helpApi } from './help'
export type { HelpExample, HelpExampleList, HelpExampleTable } from './help'
export { datasourceApi } from './datasource'
export type {
  DatasourceProviderInfo,
  DatasourceSession,
  DatasourceSessionPayload,
  DomainTemplate,
  ProviderField,
  SyncCursorConfig,
  SyncCursorStrategy,
  SyncFieldMapping,
  SyncJob,
  SyncJobPayload,
  SyncLlmConfig,
  SyncPreviewResult,
  SyncPromptConfig,
  SyncRequestSpec,
  SyncRun,
  SyncRunStatus,
  SyncScheduleConfig,
  SyncScheduleMode,
} from './datasource'
export { llmApi } from './llm'
export { contentTemplateApi } from './contentTemplates'
export type {
  BuiltinContentCategory,
  BuiltinContentLibrary,
  BuiltinContentTemplate,
  ContentTemplateCreatePayload,
  ContentTemplateItem,
  ContentTemplateList,
  ContentTemplateUpdatePayload,
} from './contentTemplates'
export { exportTemplateApi, BUILTIN_TEMPLATE_LABELS } from './exportTemplates'
export type {
  ExportTemplateConfig,
  ExportTemplateCreatePayload,
  ExportTemplateDeleteResult,
  ExportTemplateItem,
  ExportTemplateList,
  ExportTemplatePreviewFormat,
  ExportTemplateUpdatePayload,
  TemplateAlign,
  TemplateBody,
  TemplateCaptionStyle,
  TemplateCaptions,
  TemplateCode,
  TemplateHeaderFooter,
  TemplateHeading,
  TemplateHeadingNumbering,
  TemplateLineRule,
  TemplateList,
  TemplateListMarker,
  TemplateNumberingMode,
  TemplatePage,
  TemplatePageNumber,
  TemplatePaper,
  TemplateTable,
  TemplateTableStyle,
} from './exportTemplates'
export { useLlmConfigured } from './useLlmConfigured'
export type {
  LlmAction,
  LlmConfig,
  LlmConfigPayload,
  LlmConnectionTestPayload,
  LlmConnectionTestResult,
  LlmRun,
  LlmRunPage,
  LlmRunQuery,
} from './llm'
export { governanceApi } from './governance'
export type { DetectReport, MergeReport, CleanReport, GovernanceReport } from './governance'
export { pipelinesApi } from './pipelines'
export type {
  PipelineCheckDomain,
  PipelineCheckInput,
  PipelineCheckSpec,
  PipelineConclusion,
  PipelineFinding,
  PipelineFindingCounts,
  PipelineFindingPage,
  PipelineFindingQuery,
  PipelineJobStat,
  PipelineRun,
  PipelineRunClearQuery,
  PipelineRunClearResult,
  PipelineRunPage,
  PipelineRunQuery,
  PipelineRunStats,
  PipelineRunStatus,
  PipelineRunSummary,
  PipelineSeverity,
  PipelineStepStat,
  PipelineTrigger,
  PipelineValidateResult,
  PipelineVersionChangeType,
  PipelineVersionDetail,
  PipelineVersionDiff,
  PipelineVersionItem,
  PipelineWorkflow,
  PipelineWorkflowPayload,
} from './pipelines'
export { designLibraryApi, designsApi } from './design'
export type {
  DesignBooleanNode,
  DesignDependencyItem,
  DesignDependenciesResponse,
  DesignDetail,
  DesignDiagnostic,
  DesignDraftPayload,
  DesignIR,
  DesignIRConstraint,
  DesignIRNode,
  DesignIRParam,
  DesignIRResponse,
  DesignLibraryDependencyItem,
  DesignListItem,
  DesignOutline,
  DesignOutlineNode,
  DesignOutlineResult,
  DesignPreviewResult,
  DesignPrimitiveNode,
  DesignTransform,
  DesignTransformKind,
  DesignVersionDetail,
  DesignVersionItem,
  LibraryModuleDetail,
  LibraryModuleItem,
  LibraryParam,
  LibraryVersionDetail,
  LibraryVersionItem,
} from './design'
export { searchApi } from './search'
export type {
  WorkspaceSearchParams,
  WorkspaceSearchResult,
  GlobalSearchParams,
  GlobalSearchResult,
  GlobalDocumentHit,
  GlobalTableHit,
  GlobalRowHit,
  WorkspaceRef,
  SearchScope,
  SearchDocumentHit,
  SearchTableHit,
  SearchRowHit,
  SearchViewScope,
} from './search'

// 领域类型统一从 types/ 聚合转发（types/index.ts 按资源域拆分并 re-export）；
// 原先是逐个具名列出的 90 个类型清单，新增类型时容易漏改。
export type * from './types'
export type {
  DocumentMovePayload,
  DocumentMoveResult,
  DocumentMoveTarget,
  ReferenceIssue,
  ReferenceRepairPayload,
  ReferenceRepairPreview,
  ReferenceRepairPreviewResult,
  ReferenceRepairResult,
  ReferenceRepairStrategy,
} from './documents'

// 类型守卫为运行时函数，须以值形式 re-export（export type * 会在编译期擦除）
export { isChangeRequestResponse } from './types'
