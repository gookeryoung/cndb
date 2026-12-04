/** 流程图（BPMN）模板 API — `/api/v1/workspaces/{wid}/document-bpmn-templates`（ADR 0215 P1）.
 *
 * 本期**只有只读内置库**：模板是代码常量（后端 `services/bpmn_builtins.py`），
 * 不入库、无写端点、不进备份。自定义流程图模板按 ADR 0215 D6 延后。
 *
 * 因此本文件没有 create / update / remove / duplicate——加它们的前提是先落表。
 */

import api from './client'

const base = (wid: number | string) => `/v1/workspaces/${wid}/document-bpmn-templates`

export interface BuiltinBpmnTemplate {
  /** `builtin:<key>`（与内容 / 导出 / 白板模板同形，但 key 集合互不相交） */
  ref: string
  key: string
  name: string
  description: string
  icon: string
  sort_order: number
  /** 一句话摘要（后端 `diagram_summary` 同口径：流程数 / 协作数） */
  summary: string
  /** BPMN 2.0 XML 正文（已带 BPMNDiagram，前端一次请求即可预览与新建） */
  bpmn_xml: string
}

export interface BuiltinBpmnCategory {
  key: string
  name: string
  description: string
  sort_order: number
  templates: BuiltinBpmnTemplate[]
}

export interface BuiltinBpmnLibrary {
  categories: BuiltinBpmnCategory[]
}

export const bpmnTemplateApi = {
  /** 内置流程图模板库（成员可读） */
  listBuiltin: (wid: number | string) =>
    api.get<BuiltinBpmnLibrary>(`${base(wid)}/builtin`).then(r => r.data),
}
