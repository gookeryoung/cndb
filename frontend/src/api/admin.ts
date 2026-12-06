/** 系统管理 API — /api/v1/admin/*（系统信息/备份/恢复） */

import api from './client'

export interface AdminSystemInfo {
  app_name: string
  app_version: string
  database_url: string
  upload_dir: string
  data_dir: string
  auth_enabled: boolean
  timezone: string
  /**
   * 运行时 worker 数（ADR 0218 P1）。默认 1；多 worker 时进程内缓存 / 限流 /
   * 后台任务会各自独立（管理台需要能一眼看到，而不是翻启动日志）。
   */
  workers?: number
  /** 单实例语义状态：ok（单 worker）/ degraded（多 worker 未授权）/ forced（已授权） */
  singleton_state?: 'ok' | 'degraded' | 'forced'
  /** 长任务处理形态：inline（请求内）| defer（外置） */
  long_task_mode?: 'inline' | 'defer'
}

export interface BackupManifest {
  version: string
  app_version: string
  created_at: string
  database: {
    path: string
    db_type: string
    backup_mode: string
    tables: string[]
    row_counts: Record<string, number>
    /** 备份时的 alembic schema 版本（旧版备份可能缺失） */
    schema_version?: string
    /** 内嵌兜底导出的恢复模式（native 备份内嵌 dump.json 时为 "sqlalchemy"） */
    fallback_mode?: string
  }
  uploads: {
    included: boolean
    file_count: number
    total_size: number
  }
  /** inspect 附加判定：备份 schema 版本在本地迁移链上（旧版备份无版本记录时为 true） */
  schema_known?: boolean
  /** inspect 附加判定：备份 schema 新于当前程序，native 恢复将失败 */
  backup_ahead?: boolean
  /** inspect 附加：表清单按系统表/用户表分类（用户表为 table_/trash_/link_ 前缀） */
  table_groups?: {
    system: string[]
    user: string[]
  }
}

/** 工作区空间分配条目（对齐后端 /admin/workspaces/storage，ADR 0024） */
export interface WorkspaceStorageItem {
  workspace_id: number
  name: string
  owner_username: string | null
  /** 用量快照（字节）：null = 该工作区尚未统计（前端显示「统计中」） */
  used_bytes: number | null
  quota_bytes: number
  /** 快照计算时刻（ISO UTC）：null = 尚未统计 */
  computed_at: string | null
  /** 快照年龄（秒）：null = 尚未统计 */
  age_seconds: number | null
  /** 是否超过两个同步周期未更新 */
  is_stale: boolean
  updated_at: string | null
}

export interface WorkspaceStorageOverview {
  /** 默认配额（字节），新建工作区未单独分配时使用 */
  default_quota_bytes: number
  items: WorkspaceStorageItem[]
  /** 最近一次统计距今（秒）：null = 全部尚未统计 */
  snapshot_age_seconds: number | null
  /** 后台定时同步周期（秒）：0 = 只手动 / 变更触发 */
  refresh_interval_seconds: number
  /** 后台是否正在执行一轮统计 */
  refreshing: boolean
  /** 尚未统计的工作区数量 */
  pending_workspace_count: number
}

/** 慢查询聚合（`/api/v1/admin/slow-queries`，2026-12-05 观测批次）.
 *
 * 进程内统计，**只在超过 `SLOW_QUERY_MS` 的语句上累加**，进程重启清零：
 * 单机部署没有日志聚合，「哪个语句形态最慢、慢了几次」以前只能翻日志。
 */
export interface SlowQueryRow {
  /** 归一化后的语句形态（字面量已抹成 `?`） */
  statement: string
  count: number
  total_ms: number
  avg_ms: number
  max_ms: number
  last_ms: number
  /**
   * 该语句形态命中写锁冲突（`database is locked`）的次数（ADR 0218 D6）。
   * 与 `count` 独立：锁冲突的语句不一定慢，慢语句也不一定被锁。
   */
  lock_errors: number
}

export interface SlowQuerySnapshot {
  total_slow_queries: number
  total_slow_ms: number
  tracked_statements: number
  /** 语句形态数超上限时的淘汰次数（淘汰后明细消失，但总量仍在） */
  evictions: number
  /** 累计写锁冲突次数（多 worker / 多进程部署的主要症状，ADR 0218 D6） */
  total_lock_errors: number
  top: SlowQueryRow[]
}

export const adminApi = {
  /** 慢查询聚合 Top-N（进程内统计，仅超级管理员；单机排障用，重启清零） */
  slowQueries: (limit = 10) =>
    api.get<SlowQuerySnapshot>('/v1/admin/slow-queries', { params: { limit } }).then(r => r.data),

  /** 获取系统级信息（版本/数据库路径/数据目录等） */
  info: () => api.get<AdminSystemInfo>('/v1/admin/info').then(r => r.data),

  /** 触发系统级备份，返回可下载的 tar.gz 文件流 */
  backup: (options?: { include_uploads?: boolean; mode?: string }) => {
    return api.post('/v1/admin/backup', {
      format: 'archive',
      include_uploads: options?.include_uploads ?? true,
      mode: options?.mode ?? 'auto',
    }, { responseType: 'blob' }).then(r => r.data as Blob)
  },

  /** dry-run 检查备份文件（上传 tar.gz），返回 manifest 元信息 */
  restoreInspect: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post<BackupManifest>('/v1/admin/restore/inspect', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then(r => r.data)
  },

  /** 执行系统级恢复（破坏性操作）。mode 覆盖恢复模式：备份 schema 新于当前程序时可传 "sqlalchemy" 降级恢复 */
  restore: (file: File, force = true, mode?: string) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('force', String(force))
    if (mode) fd.append('mode', mode)
    return api.post<{ status: string; message: string; loss_report: { summary: string; skipped_tables: string[]; dropped_columns: Record<string, string[]> } | null }>(
      '/v1/admin/restore',
      fd,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    ).then(r => r.data)
  },

  // ── 工作区空间分配（/api/v1/admin/workspaces/storage，仅系统管理员） ──
  /** 列出全部工作区的用量快照与配额（只读快照，不触发统计） */
  workspaceStorage: () =>
    api.get<WorkspaceStorageOverview>('/v1/admin/workspaces/storage').then(r => r.data),
  /** 投递用量重算（异步，立即返回 202）：缺省 = 全部工作区 */
  refreshWorkspaceStorage: (workspaceIds?: number[]) =>
    api.post<{ status: string; workspace_ids: number[]; all: boolean }>(
      '/v1/admin/workspaces/storage/refresh',
      workspaceIds && workspaceIds.length ? { workspace_ids: workspaceIds } : {},
    ).then(r => r.data),
  /** 调整某个工作区的存储配额（字节） */
  updateWorkspaceQuota: (workspaceId: number, quotaBytes: number) =>
    api.patch<{ workspace_id: number; used_bytes: number | null; quota_bytes: number }>(
      `/v1/admin/workspaces/${workspaceId}/storage-quota`,
      { quota_bytes: quotaBytes },
    ).then(r => r.data),

  // ── 统一事件流（/api/v1/admin/events，超管或审计管理员可读） ──
  /** 统一事件流分页查询 */
  listEvents: (params: CoreEventQuery = {}) =>
    api.get<CoreEventPage>('/v1/admin/events', { params }).then(r => r.data),
  /** 出现过的动作与计数（供筛选下拉） */
  listEventActions: () =>
    api.get<{ items: CoreEventActionStat[] }>('/v1/admin/events/actions').then(r => r.data.items),
}

// ── 统一事件流（/api/v1/admin/events，超管或审计管理员可读） ──

export interface CoreEventItem {
  id: number
  created_at: string
  action: string
  workspace_id: number | null
  actor_id: number | null
  actor_name: string | null
  target_type: string
  target_id: string | null
  summary: string
  detail: Record<string, unknown>
  request_id: string | null
}

export interface CoreEventPage {
  items: CoreEventItem[]
  total: number
  page: number
  page_size: number
}

export interface CoreEventActionStat {
  action: string
  count: number
}

export interface CoreEventQuery {
  action?: string
  actor_id?: number
  target_type?: string
  target_id?: string
  workspace_id?: number
  request_id?: string
  keyword?: string
  since?: string
  until?: string
  page?: number
  page_size?: number
}
