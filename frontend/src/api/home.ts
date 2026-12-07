/** 主页聚合 API — `/api/v1/home/*`（ADR 0160 P2）.
 *
 * 只读：跨工作区待办计数。载荷只有聚合数（不含工作区 id / 名称 / 条目标题），
 * `partial=true` 表示至少一个工作区统计失败并已降级为 0（HTTP 仍 200）。
 */

import api from './client'

/** 待办计数（四桶之和 = total；ADR 0237 C1：覆盖收件箱全部五类，表 / 文档修改申请合为一桶） */
export interface HomePendingCounts {
  change_requests: number
  issues: number
  link_requests: number
  /** 待复审文档（ADR 0237 新增；漏掉这一桶时徽标与收件箱条数会对不上） */
  doc_review_due: number
  total: number
}

/** 主页聚合载荷（字段白名单见 ADR 0160 D2） */
export interface HomeSummary {
  workspace_count: number
  team_count: number
  pending: HomePendingCounts
  partial: boolean
}

export const homeApi = {
  /** 主页待办聚合（缓存 20s；失败不应阻断主页，调用方按可选信息处理） */
  summary: () => api.get<HomeSummary>('/v1/home/summary').then(r => r.data),
}
