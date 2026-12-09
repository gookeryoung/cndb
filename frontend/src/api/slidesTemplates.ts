/** 演示文稿模板 API — `/api/v1/workspaces/{wid}/document-slides-templates`（ADR 0254 C5）.
 *
 * 本期**只有只读内置库**：模板是代码常量（后端 `services/slides_builtins.py`），
 * 不入库、无写端点、不进备份。自定义演示文稿模板按 ADR 0254 C12 延后到 P2。
 */

import api from './client'

const base = (wid: number | string) => `/v1/workspaces/${wid}/document-slides-templates`

export interface BuiltinSlidesTemplate {
  /** `builtin:<key>`（与内容 / 导出 / 白板 / 流程图模板同形，key 集合互不相交） */
  ref: string
  key: string
  name: string
  description: string
  icon: string
  sort_order: number
  /** deck JSON 正文（已过服务端 schema 校验，前端可直接预览与新建） */
  deck_json: string
}

export interface BuiltinSlidesCategory {
  key: string
  name: string
  description: string
  sort_order: number
  templates: BuiltinSlidesTemplate[]
}

export interface BuiltinSlidesLibrary {
  categories: BuiltinSlidesCategory[]
  total: number
}

export const slidesTemplateApi = {
  /** 内置库（只读；成员可读） */
  listBuiltin: (wid: number | string) =>
    api.get<BuiltinSlidesLibrary>(`${base(wid)}/builtin`).then(r => r.data),
}
