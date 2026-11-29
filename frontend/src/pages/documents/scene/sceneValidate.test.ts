/** 场景校验前端同构实现（ADR 0203 C4）：只做即时提示，权威在服务端. */

import { describe, expect, it } from 'vitest'
import {
  createEmptyScene,
  hasRenderableScene,
  sceneSaveIssues,
  validateSceneForSave,
} from './sceneValidate'
import { parseScene, SCENE_VERSION } from './sceneModel'

const scene = (...elements: unknown[]) =>
  JSON.stringify({ type: 'excalidraw', version: SCENE_VERSION, elements })

describe('validateSceneForSave', () => {
  it('合法场景通过并返回载荷', () => {
    const r = validateSceneForSave(scene({ id: 'a', type: 'rect' }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.payload.version).toBe(SCENE_VERSION)
  })

  it('编辑中（allowIncomplete）对坏 JSON 给「编辑中」提示', () => {
    const r = validateSceneForSave('{bad', true)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.issue.code).toBe('json_invalid')
      expect(r.issue.message).toContain('编辑中')
    }
  })

  it('保存前检查（默认）与后端同一套文案', () => {
    const r = validateSceneForSave('{bad')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.issue.message).not.toContain('编辑中')
  })

  it('结构问题在编辑态也照常报（只有 JSON 语法被宽容）', () => {
    const r = validateSceneForSave(JSON.stringify({ version: 99, elements: [] }), true)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.issue.code).toBe('version_unsupported')
  })

  it('前端判据与 parseScene 完全一致（除未知体裁兜底外无分歧）', () => {
    for (const payload of ['{bad', '[]', JSON.stringify({ version: 9, elements: [] }), scene()]) {
      const local = validateSceneForSave(payload)
      const model = parseScene(payload)
      expect(local.ok).toBe(model.ok)
      if (!local.ok && !model.ok) expect(local.issue.code).toBe(model.code)
    }
  })
})

describe('sceneSaveIssues', () => {
  it('可保存时为空数组', () => {
    expect(sceneSaveIssues(scene())).toEqual([])
  })

  it('不可保存时带一条问题', () => {
    const issues = sceneSaveIssues('{bad')
    expect(issues).toHaveLength(1)
    expect(issues[0].code).toBe('json_invalid')
  })
})

describe('createEmptyScene', () => {
  it('产出可直接通过校验的空白场景', () => {
    const content = createEmptyScene()
    const parsed = parseScene(content)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.payload.type).toBe('excalidraw')
      expect(parsed.payload.version).toBe(SCENE_VERSION)
      expect(parsed.elements).toEqual([])
    }
  })

  it('可指定背景色', () => {
    const parsed = parseScene(createEmptyScene('#123456'))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.payload.appState?.viewBackgroundColor).toBe('#123456')
  })
})

describe('hasRenderableScene', () => {
  it('空白场景不算可渲染', () => {
    expect(hasRenderableScene(createEmptyScene())).toBe(false)
  })

  it('有元素即可渲染', () => {
    expect(hasRenderableScene(scene({ id: 'a', type: 'rect' }))).toBe(true)
  })

  it('只有墓碑不算可渲染', () => {
    expect(hasRenderableScene(scene({ id: 'a', type: 'delete' }))).toBe(false)
  })

  it('坏 JSON 不可渲染', () => {
    expect(hasRenderableScene('{bad')).toBe(false)
  })
})
