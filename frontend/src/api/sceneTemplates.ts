/** 场景（白板）模板 API — `/api/v1/workspaces/{wid}/document-scene-templates`（ADR 0203 P3）.
 *
 * 本期**只有只读内置库**：模板是代码常量（后端 `services/scene_builtins.py`），
 * 不入库、无写端点、不进备份。自定义白板模板的表与 CRUD 按 ADR 0203 D8 延后。
 *
 * 因此本文件没有 create / update / remove / duplicate——加它们的前提是先落表。
 */

import api from './client'

const base = (wid: number | string) => `/v1/workspaces/${wid}/document-scene-templates`

export interface BuiltinSceneTemplate {
  /** `builtin:<key>`（与内容 / 导出模板同形，但 key 集合互不相交） */
  ref: string
  key: string
  name: string
  description: string
  icon: string
  sort_order: number
  /** 场景 JSON 正文（内嵌，前端一次请求即可渲染选择器与缩略图） */
  scene_json: string
}

export interface BuiltinSceneCategory {
  key: string
  name: string
  description: string
  sort_order: number
  templates: BuiltinSceneTemplate[]
}

export interface BuiltinSceneLibrary {
  categories: BuiltinSceneCategory[]
}

export const sceneTemplateApi = {
  /** 内置白板模板库（成员可读） */
  listBuiltin: (wid: number | string) =>
    api.get<BuiltinSceneLibrary>(`${base(wid)}/builtin`).then(r => r.data),
}
