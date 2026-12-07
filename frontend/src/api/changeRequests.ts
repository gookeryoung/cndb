/** 修改申请 API — /api/v1/workspaces/{wid}/tables/{tid}/change-requests */

import api from './client'
import type {
  AssignableUser, CRCreatePayload, CRMergePayload, CRRowMergePayload, CRRowMergeResponse,
  ChangeRequestDetail, ChangeRequestPage, ChangeRowGroupPage,
} from './types'

export const changeRequestsApi = {
  /** 列表：scope=open/all/mine/merged，列表项附 conflicts_count/row_ids/fields */
  list: (wid: number | string, tid: number | string, scope: 'open' | 'all' | 'mine' | 'merged' = 'open') =>
    api.get<ChangeRequestPage>(`/v1/workspaces/${wid}/tables/${tid}/change-requests`, { params: { scope } }).then(r => r.data),
  /** 分组列表：group_by=row，按目标行聚合为行组（附冲突/漂移标记），create-only 归 ungrouped */
  listGrouped: (wid: number | string, tid: number | string, scope: 'open' | 'all' | 'mine' | 'merged' = 'open') =>
    api.get<ChangeRowGroupPage>(
      `/v1/workspaces/${wid}/tables/${tid}/change-requests`, { params: { scope, group_by: 'row' } },
    ).then(r => r.data),
  /** 行组批量合并：一次审批同一行的多份 open 申请（仅 owner/editor） */
  mergeRow: (wid: number | string, tid: number | string, rowId: number | string, data: CRRowMergePayload) =>
    api.post<CRRowMergeResponse>(
      `/v1/workspaces/${wid}/tables/${tid}/change-requests/rows/${rowId}/merge`, data,
    ).then(r => r.data),
  /** 工作区级列表（数据表模块）：跨当前用户可读的表聚合，附 table_name */
  listWorkspace: (wid: number | string, scope: 'open' | 'all' | 'mine' | 'merged' = 'open') =>
    api.get<ChangeRequestPage>(`/v1/workspaces/${wid}/change-requests`, { params: { scope } }).then(r => r.data),
  /** 详情 = 本体 + items（字段级 diff）+ actions 流水 */
  get: (wid: number | string, tid: number | string, requestId: number | string) =>
    api.get<ChangeRequestDetail>(`/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}`).then(r => r.data),
  /** 创建（支持多 item），返回详情 */
  create: (wid: number | string, tid: number | string, data: CRCreatePayload) =>
    api.post<ChangeRequestDetail>(`/v1/workspaces/${wid}/tables/${tid}/change-requests`, data).then(r => r.data),
  /** 逐项决策合并（仅 owner/editor），返回 { applied, skipped, request } */
  merge: (wid: number | string, tid: number | string, requestId: number | string, data: CRMergePayload) =>
    api.post<{ applied: number; skipped: number; request: ChangeRequestDetail }>(
      `/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}/merge`, data,
    ).then(r => r.data),
  /** 关闭（owner/editor 或提交人），返回申请本体 */
  close: (wid: number | string, tid: number | string, requestId: number | string) =>
    api.post<ChangeRequestDetail>(`/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}/close`).then(r => r.data),
  /** 重开（仅 owner/editor，仅 closed 可重开） */
  reopen: (wid: number | string, tid: number | string, requestId: number | string) =>
    api.post<ChangeRequestDetail>(`/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}/reopen`).then(r => r.data),
  /** 基准刷新（仅提交人，stale 时重读当前行快照 base_values） */
  updateBase: (wid: number | string, tid: number | string, requestId: number | string) =>
    api.post<ChangeRequestDetail>(`/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}/update-base`).then(r => r.data),
  /** 可指派候选（ADR 0229 P1）：按「表 owner → 字段 owner → 工作区 owner」排序 */
  assignableUsers: (wid: number | string, tid: number | string) =>
    api.get<{ items: AssignableUser[] }>(
      `/v1/workspaces/${wid}/tables/${tid}/change-requests/assignable-users`,
    ).then(r => r.data.items),
  /** 指派 / 改派 / 撤销指派（`assignee_id=null` = 撤销）；仅 owner/editor 或表 owner */
  assign: (wid: number | string, tid: number | string, requestId: number | string, assigneeId: number | null) =>
    api.post<ChangeRequestDetail>(
      `/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}/assign`,
      { assignee_id: assigneeId },
    ).then(r => r.data),
  /** 评论（所有成员），返回动作流水实体 */
  addComment: (wid: number | string, tid: number | string, requestId: number | string, content: string) =>
    api.post<{ id: number; action: string; comment: string | null; acted_by_id: number | null; created_at?: string }>(
      `/v1/workspaces/${wid}/tables/${tid}/change-requests/${requestId}/comments`, { content },
    ).then(r => r.data),
}
