/** 场景模型（ADR 0203 P2a）：与后端 limits / validate 同口径的纯逻辑测试. */

import { describe, expect, it } from 'vitest'
import {
  MAX_SCENE_BYTES,
  MAX_SCENE_ELEMENTS,
  MAX_TEXT_ELEMENT_CHARS,
  SCENE_VERSION,
  SUPPORTED_SCENE_VERSIONS,
  iterSceneElements,
  parseScene,
  sceneErrorText,
  sceneIndexText,
  sceneUtf8Size,
} from './sceneModel'

const scene = (...elements: unknown[]) =>
  JSON.stringify({ type: 'excalidraw', version: SCENE_VERSION, elements })

describe('sceneModel 常量', () => {
  it('与后端 limits.py 逐条对齐', () => {
    expect(SCENE_VERSION).toBe(1)
    expect(SUPPORTED_SCENE_VERSIONS).toEqual([1])
    expect(MAX_SCENE_BYTES).toBe(2 * 1024 * 1024)
    expect(MAX_SCENE_ELEMENTS).toBe(2000)
    expect(MAX_TEXT_ELEMENT_CHARS).toBe(20_000)
  })

  it('错误码文案齐备', () => {
    for (const code of [
      'json_invalid',
      'version_unsupported',
      'elements_invalid',
      'too_many_elements',
      'text_too_long',
      'too_large',
    ] as const) {
      expect(sceneErrorText(code)).toBeTruthy()
    }
  })
})

describe('parseScene', () => {
  it('接受最小场景', () => {
    const r = parseScene(scene({ id: 'a', type: 'text', text: 'hi' }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.elements).toHaveLength(1)
  })

  it('缺 elements 视为空场景', () => {
    const r = parseScene(JSON.stringify({ version: 1 }))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.elements).toEqual([])
  })

  it.each(['{', '[]', 'null', '"str"', '123'])('非对象载荷 json_invalid：%s', payload => {
    expect(parseScene(payload)).toEqual({ ok: false, code: 'json_invalid' })
  })

  it.each([2, 0, null, '1'])('版本不支持：%s', version => {
    expect(parseScene(JSON.stringify({ version, elements: [] }))).toEqual({
      ok: false,
      code: 'version_unsupported',
    })
  })

  it.each([{}, '', 0])('elements 非数组 elements_invalid：%s', elements => {
    expect(parseScene(JSON.stringify({ version: 1, elements }))).toEqual({
      ok: false,
      code: 'elements_invalid',
    })
  })

  it('元素数超限', () => {
    const elements = Array.from({ length: MAX_SCENE_ELEMENTS + 1 }, (_, i) => ({ id: String(i), type: 'rect' }))
    expect(parseScene(scene(...elements))).toEqual({ ok: false, code: 'too_many_elements' })
  })

  it('嵌套 children 计入上限（不能靠嵌套绕过）', () => {
    const inner = Array.from({ length: MAX_SCENE_ELEMENTS }, (_, i) => ({ id: `c${i}`, type: 'rect' }))
    const r = parseScene(scene({ id: 'g', type: 'group', children: inner }))
    expect(r).toEqual({ ok: false, code: 'too_many_elements' })
  })

  it('文本卡片超长', () => {
    const r = parseScene(scene({ id: 't', type: 'text', text: 'x'.repeat(MAX_TEXT_ELEMENT_CHARS + 1) }))
    expect(r).toEqual({ ok: false, code: 'text_too_long' })
  })

  it('体积超限优先于 JSON 解析（先量后解析）', () => {
    const r = parseScene('{' + 'x'.repeat(MAX_SCENE_BYTES))
    expect(r).toEqual({ ok: false, code: 'too_large' })
  })
})

describe('iterSceneElements / sceneIndexText', () => {
  it('递归展开分组子元素', () => {
    const elements = [{ id: 'g', type: 'group', children: [{ id: 'c', type: 'rect' }] }]
    expect([...iterSceneElements(elements)].map(e => e.id)).toEqual(['g', 'c'])
  })

  it('只抽文本卡片（与后端 scene_index_text 同口径）', () => {
    const payload = scene(
      { id: 'a', type: 'rectangle', text: '不该被索引' },
      { id: 'b', type: 'text', text: '会议纪要' },
      { id: 'c', type: 'text', text: '   ' },
    )
    expect(sceneIndexText(payload)).toBe('会议纪要')
  })

  it('结构键不进索引', () => {
    const indexed = sceneIndexText(scene({ id: 'a', type: 'rectangle' }))
    expect(indexed).toBe('')
  })

  it('坏 JSON 返回空串（不抛错）', () => {
    expect(sceneIndexText('{bad')).toBe('')
  })
})

describe('sceneUtf8Size', () => {
  it('按 UTF-8 计字节（与后端一致）', () => {
    expect(sceneUtf8Size('abc')).toBe(3)
    expect(sceneUtf8Size('中')).toBe(3)
    expect(sceneUtf8Size('🙂')).toBe(4)
  })
})
