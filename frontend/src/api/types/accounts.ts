/** 账号 / 认证 / 用户管理 / 操作日志. */

import type { ID, UserRole } from './common'

export interface UserResponse {
  id: ID
  username: string
  email: string | null
  nickname?: string
  role: UserRole
  is_active?: boolean
  is_superuser?: boolean
  created_at?: string
}

/** 管理员视角用户记录（对齐后端 UserAdminResponse，含 phone/创建时间） */
export interface UserAdminRecord {
  id: ID
  username: string
  email: string | null
  phone: string | null
  nickname: string
  role: UserRole
  is_active: boolean
  is_superuser: boolean
  created_at?: string | null
}

/** 用户分页列表响应（对齐后端 UserListPage） */
export interface UserListPage { total: number; items: UserAdminRecord[] }

/** 管理员编辑用户请求体 —— 仅提交字段生效（对齐后端 UserAdminUpdateRequest） */
export interface UserAdminUpdateRequest {
  username?: string
  email?: string
  phone?: string
  nickname?: string
  role?: UserRole
  is_active?: boolean
}

/** 管理员重置他人密码请求体 —— new_password 留空时由服务端生成 12 位随机密码 */
export interface UserPasswordResetRequest {
  new_password?: string | null
}

/** 管理员重置他人密码响应 —— generated_password 仅在自动生成时返回一次，手工输入恒为 null */
export interface UserPasswordResetResponse {
  ok: boolean
  generated_password: string | null
  revoked_sessions: number
}

/** 批量操作请求体（对齐后端 BatchUserActionRequest） */
export interface BatchUserActionRequest {
  action: 'activate' | 'deactivate' | 'set_role'
  user_ids: number[]
  role?: UserRole
}

/** 批量操作单项结果（对齐后端 BatchUserItemResult） */
export interface BatchUserItemResult {
  user_id: number
  username: string
  success: boolean
  error?: string | null
}

/** 批量操作汇总响应（对齐后端 BatchUserActionResponse） */
export interface BatchUserActionResponse {
  total: number
  succeeded: number
  failed: number
  results: BatchUserItemResult[]
}

/** 用户管理操作日志条目（对齐后端 UserAuditLogResponse） */
export interface UserAuditLogRecord {
  id: number
  action: 'update' | 'role_change' | 'activate' | 'deactivate' | 'batch' | 'import' | 'export' | string
  actor_id: number | null
  target_user_id: number | null
  detail: Record<string, unknown>
  created_at?: string | null
}

/** 操作日志分页响应（对齐后端 UserAuditLogPage） */
export interface UserAuditLogPage { total: number; items: UserAuditLogRecord[] }

/** 用户管理操作日志查询参数 */
export interface UserAuditLogQuery {
  action?: string
  actor_id?: number
  target_user_id?: number
  page?: number
  page_size?: number
}

/** 用户分页列表查询参数 */
export interface UserListQuery {
  keyword?: string
  role?: UserRole
  is_active?: boolean
  page?: number
  page_size?: number
}

/** 批量导入单项结果（对齐后端 UserImportRowResult） */
export interface UserImportRowResult {
  row_index: number
  status: 'ok' | 'skipped' | 'failed'
  message: string
  user_id: number | null
  username: string | null
  /** 自动生成的初始密码：仅创建成功时随本次响应返回一次 */
  generated_password: string | null
}

/** 批量导入汇总响应（对齐后端 UserImportResponse） */
export interface UserImportResponse {
  total: number
  created: number
  skipped: number
  failed: number
  /** true = 预演校验，未写库；此时 created 表示可导入数量 */
  dry_run: boolean
  results: UserImportRowResult[]
}

export interface LoginRequest { login: string; password: string }
/** 登录 / 刷新令牌响应 —— refresh_token 为不透明随机串（服务端只存哈希，可吊销）. */
export interface TokenResponse {
  access_token: string
  token_type: string
  refresh_token?: string | null
  expires_in?: number | null
}
/** 会话（刷新令牌）公开信息 —— 对应后端 SessionOut. */
export interface SessionInfo {
  id: number
  created_at: string
  expires_at: string
  revoked_reason?: string | null
}
/** 当前用户自助更新个人资料请求体 —— 仅提交的字段会被更新，邮箱传空串表示清空. */
export interface ProfileUpdateRequest { nickname?: string; email?: string }
/** 公开注册请求体 —— 已收窄为仅普通用户，不接受 role 参数. */
export interface RegisterRequest { username: string; email?: string | null; password: string; nickname?: string }
/** 管理员创建用户请求体 —— role 必填（三员 + user 任意）. */
export interface AdminRegisterRequest extends Omit<RegisterRequest, 'password'> { password: string; role: UserRole }
/** 当前用户偏好（对齐后端 PreferencesResponse，ADR 0021） */
export interface UserPreferences {
  /** 每张表的激活视图映射: table_id -> view_id */
  active_views: Record<string, number>
  /** 主页工作区的自定义顺序（同组内生效） */
  workspace_order: number[]
  /** 收藏视图 id，顺序即「我的视图」展示顺序 */
  favorite_view_ids: number[]
  /** 进入工作区时的默认落地页优先级（需求 0161）：`tables` / `documents` 的完整排列 */
  landing_order: string[]
}

/** dashboard 模板（对齐后端 DashboardTemplateItem，ADR 0023 P3）.
 *
 * 只存「结构 + 字段名/类型快照」，不含来源表；落地时按目标表同名同类型认领。
 */
export interface DashboardTemplate {
  id: string
  name: string
  updated_at: string
  config: Record<string, unknown>
  fields: Record<string, string>
}

/** 另存 / 覆盖同名模板请求体 */
export interface DashboardTemplateSavePayload {
  name: string
  config: Record<string, unknown>
  fields?: Record<string, string>
}

/** 「我的视图」面板行摘要（对齐后端 FavoriteViewSummary） */
export interface FavoriteViewSummary {
  view_id: number
  name: string
  view_type: string
  is_default: boolean
  visibility: 'table' | 'shared' | 'private' | string
  filter_count: number
  sort_count: number
  table_id: number
  table_name: string
  workspace_id: number
  workspace_name: string
  updated_at: string | null
}

/** 微信登录功能探测（ADR 0216）——不含任何密钥，只说明是否启用与是否自动建号. */
export interface WechatMode {
  enabled: boolean
  auto_register: boolean
  redirect_uri: string
}

/** 微信授权 URL（登录 / 绑定共用形态）：前端据此渲染二维码或跳转. */
export interface WechatAuthorizeUrl {
  authorize_url: string
  state: string
}

/** 当前用户的微信绑定状态（未绑定只有 bound/enabled）. */
export interface WechatBinding {
  bound: boolean
  enabled: boolean
  nickname?: string
  avatar_url?: string
  /** bind = 用户主动绑定；auto_register = 微信自动建号时写入 */
  source?: 'bind' | 'auto_register'
  bound_at?: string | null
  last_login_at?: string | null
}
