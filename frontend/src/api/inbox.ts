/** 待办收件箱 API — `/api/v1/inbox`、`/api/v1/workspaces/{wid}/inbox`（ADR 0229 P0）.
 *
 * 明细入口：`/home/summary` 只回计数（ADR 0160 I3），本 API 回「具体是哪几条」。
 * 两处数字同源（`inbox.collect_pending`），因此徽标数与本页条数必须一致。
 *
 * 载荷白名单（I4 / H17 / H53）：条目只含定位信息与归属理由，**不含字段名与行值**。
 */

import api from './client'

/** 条目类型（与后端 `KINDS` 一一对应，顺序即固定展示次序） */
export type InboxKind =
  | 'table_change_request'
  | 'document_change_request'
  | 'issue'
  | 'link_request'
  | 'doc_review_due'

export const INBOX_KINDS: InboxKind[] = [
  'table_change_request',
  'document_change_request',
  'issue',
  'link_request',
  'doc_review_due',
]

export const INBOX_KIND_LABELS: Record<InboxKind, string> = {
  table_change_request: '表修改申请',
  document_change_request: '文档修改申请',
  issue: '问题',
  link_request: '链接审批',
  doc_review_due: '待复审文档',
}

export type InboxPriority = 'low' | 'normal' | 'high'

/** 一条待办（字段与后端白名单严格一致） */
export interface InboxItem {
  kind: InboxKind
  workspace_id: number
  table_id: number | null
  target_id: number | null
  title: string
  status: string
  stale: boolean
  assignee_id: number | null
  priority: InboxPriority
  due_at: string | null
  age_hours: number
  reasons: string[]
}

export interface InboxCounts extends Record<InboxKind, number> {
  total: number
}

export interface InboxPayload {
  items: InboxItem[]
  counts: InboxCounts
  /** 至少一个工作区统计失败并已降级（HTTP 仍 200） */
  partial: boolean
}

export interface InboxQuery {
  /** 只取这些类型；不传 = 全部 */
  kind?: InboxKind[]
  /** 最多返回多少条（后端上限 200）；**不影响 counts** */
  limit?: number
}

function toParams(query: InboxQuery): string {
  const params = new URLSearchParams()
  for (const kind of query.kind ?? []) params.append('kind', kind)
  if (query.limit !== undefined) params.set('limit', String(query.limit))
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

export const inboxApi = {
  /** 跨工作区待办明细 */
  list: (query: InboxQuery = {}) =>
    api.get<InboxPayload>(`/v1/inbox${toParams(query)}`).then(r => r.data),
  /** 工作区级待办明细（同口径，范围收窄） */
  listForWorkspace: (workspaceId: number, query: InboxQuery = {}) =>
    api.get<InboxPayload>(`/v1/${workspaceId}/inbox${toParams(query)}`).then(r => r.data),
}
