/**
 * 场景校验的前端同构实现（ADR 0203 C4 / D4）。
 *
 * **权威在服务端**（`services/scene/validate.py`）：这里只做「保存前即时提示」，
 * 让用户不必等一次往返才知道坏了。因此：
 *
 * - 判据与错误码必须与后端逐条一致（`sceneModel.parseScene` 已经是同口径实现，
 *   本文件只补「编辑态」需要的宽容度：允许把半成品 JSON 存进草稿）；
 * - 任何情况下都**不**替代服务端校验，也不放宽服务端的拒绝条件。
 */

import { parseScene, sceneErrorText, type SceneErrorCode, type ScenePayload } from './sceneModel'

export interface SceneValidationIssue {
  code: SceneErrorCode
  message: string
}

const READY = { ok: true } as const

export type SceneValidationResult = { ok: true; payload: ScenePayload } | { ok: false; issue: SceneValidationIssue }

/**
 * 编辑态校验：与保存路径同一套判据，但容忍「刚敲了一半」的 JSON。
 *
 * `allowIncomplete=true`（默认，编辑器实时提示用）时，JSON 解析失败只提示
 * 「还不是合法 JSON」，其余结构问题照常报；`false`（保存前检查）时与后端完全一致。
 */
export function validateSceneForSave(content: string, allowIncomplete = false): SceneValidationResult {
  const result = parseScene(content)
  if (result.ok) return { ok: true, payload: result.payload }
  if (allowIncomplete && result.code === 'json_invalid') {
    return { ok: false, issue: { code: result.code, message: '还不是合法的 JSON（编辑中）' } }
  }
  return { ok: false, issue: { code: result.code, message: sceneErrorText(result.code) } }
}

/** 保存前检查：只返回问题列表（空数组 = 可保存） */
export function sceneSaveIssues(content: string): SceneValidationIssue[] {
  const result = validateSceneForSave(content, false)
  return result.ok ? [] : [result.issue]
}

/**
 * 生成一份空白场景（新建白板 / 「从内置模板新建」的初始正文）。
 *
 * 与后端 `SCENE_VERSION` 对齐；`appState` 只放查看态需要的字段，避免把引擎
 * 内部状态写进版本链（那些字段随引擎版本变化，不该成为数据契约）。
 */
export function createEmptyScene(background = '#ffffff'): string {
  const payload = {
    type: 'excalidraw',
    version: 1,
    source: 'cndb',
    elements: [],
    appState: { viewBackgroundColor: background },
  }
  return JSON.stringify(payload, null, 2)
}

/** 只读预览的可用性判断（渲染器能画出点东西，或至少有非空场景） */
export function hasRenderableScene(content: string): boolean {
  const result = parseScene(content)
  if (!result.ok) return false
  return result.elements.some(element => element.type !== 'delete')
}

export { READY as SCENE_VALIDATION_OK }
