/** 公开分享 API（免登录）：仅文档游客只读访问使用. */

import api from './client'

/** 分享元信息：标题 + 是否需要密码 */
export interface PublicShareMeta {
  title: string
  has_password: boolean
}

/** 公开文档载荷（后端白名单：标题 / 更新时间 / 正文 / 体裁） */
export interface PublicShareDocument {
  title: string
  updated_at: string
  content?: string
  /** 体裁（ADR 0203 P4 / ADR 0254 D14）：scene = 白板、bpmn = 流程图、
   *  slides = 演示文稿，各自用只读渲染器而不是 Markdown */
  kind?: 'text' | 'scene' | 'bpmn' | 'slides' | 'asset' | 'folder' | 'unknown'
}

const base = (token: string) => `/v1/documents/share/${encodeURIComponent(token)}`

export const publicShareApi = {
  meta: (token: string) => api.get<PublicShareMeta>(`${base(token)}/meta`).then(r => r.data),
  content: (token: string) => api.get<PublicShareDocument>(base(token)).then(r => r.data),
  contentWithPassword: (token: string, password: string) =>
    api.post<PublicShareDocument>(base(token), { password }).then(r => r.data),
  /** 正文站内图片地址（免登录）；拼接 file_key 后可直接用于 <img src> */
  fileUrl: (token: string) => `/api${base(token)}/files`,
  /** 正文内嵌图表免登录渲染（ADR 0052 D10）：token 即能力，无图表 ID 白名单 */
  chartPreview: (token: string, templateKey: string, config: Record<string, unknown>) =>
    api
      .post<string>(
        `${base(token)}/charts/render-preview`,
        { template_key: templateKey, config },
        { responseType: 'text', transformResponse: [(data: string) => data] },
      )
      .then(r => r.data),
}

export default publicShareApi
