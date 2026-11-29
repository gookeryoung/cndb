/** 场景只读渲染（ADR 0203 P2a）：SVG 输出、转义安全、边界与占位. */

import { describe, expect, it } from 'vitest'
import { escapeXml, renderSceneSvg, sceneSummary, sceneSvgDataUrl } from './sceneSvg'
import { SCENE_VERSION } from './sceneModel'

const scene = (...elements: unknown[]) =>
  JSON.stringify({ type: 'excalidraw', version: SCENE_VERSION, elements })

describe('escapeXml', () => {
  it('转义全部 XML 元字符（文本注入防线）', () => {
    expect(escapeXml('<script>alert("x")&\'</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&amp;&apos;&lt;/script&gt;',
    )
  })
})

describe('renderSceneSvg', () => {
  it('渲染基本形状', () => {
    const svg = renderSceneSvg(scene({ id: 'r', type: 'rectangle', x: 10, y: 20, width: 100, height: 50 }))
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"')
    expect(svg).toContain('<rect x="10" y="20" width="100" height="50"')
  })

  it('渲染椭圆 / 菱形 / 箭头', () => {
    const svg = renderSceneSvg(
      scene(
        { id: 'e', type: 'ellipse', x: 0, y: 0, width: 40, height: 20 },
        { id: 'd', type: 'diamond', x: 0, y: 0, width: 40, height: 40 },
        { id: 'a', type: 'arrow', x: 0, y: 0, points: [[0, 0], [50, 50]] },
      ),
    )
    expect(svg).toContain('<ellipse')
    expect(svg).toContain('<polygon')
    expect(svg).toContain('marker-end="url(#cn-scene-arrow)"')
  })

  it('渲染文本卡片并转义内容', () => {
    const svg = renderSceneSvg(scene({ id: 't', type: 'text', x: 0, y: 0, text: '<img onerror=x>' }))
    expect(svg).toContain('<text')
    expect(svg).toContain('&lt;img onerror=x&gt;')
    expect(svg).not.toContain('<img onerror')
  })

  it('多行文本拆 tspan', () => {
    const svg = renderSceneSvg(scene({ id: 't', type: 'text', x: 0, y: 0, text: 'A\nB' }))
    expect(svg.match(/<tspan/g)?.length).toBe(2)
  })

  it('未知类型画占位框而不是静默消失', () => {
    const svg = renderSceneSvg(scene({ id: 'u', type: 'future-shape', x: 0, y: 0, width: 30, height: 30 }))
    expect(svg).toContain('stroke-dasharray="4 4"')
    expect(svg).toContain('future-shape')
  })

  it('墓碑（type=delete）不渲染', () => {
    const svg = renderSceneSvg(scene({ id: 'd', type: 'delete', x: 0, y: 0, width: 10, height: 10 }))
    expect(svg).not.toContain('<rect x="0" y="0" width="10"')
  })

  it('坏 JSON 返回带错误码的说明（fallback 默认开）', () => {
    const svg = renderSceneSvg('{bad')
    expect(svg).toContain('json_invalid')
    expect(svg).toContain('<svg')
  })

  it('fallback=false 时坏 JSON 返回空串', () => {
    expect(renderSceneSvg('{bad', { fallback: false })).toBe('')
  })

  it('空场景仍产出合法空 SVG', () => {
    const svg = renderSceneSvg(scene())
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg.trim().endsWith('</svg>')).toBe(true)
  })

  it('固定尺寸选项生效', () => {
    const svg = renderSceneSvg(scene({ id: 'r', type: 'rect', width: 10, height: 10 }), { width: 320, height: 240 })
    expect(svg).toContain('width="320" height="240"')
  })

  it('背景色只接受显式值并转义', () => {
    const svg = renderSceneSvg(scene(), { background: '#fff' })
    expect(svg).toContain('fill="#fff"')
  })

  it('输出只含白名单标签（不含 script / foreignObject）', () => {
    const svg = renderSceneSvg(scene({ id: 'r', type: 'rect', width: 1, height: 1 }))
    expect(svg).not.toMatch(/<script/i)
    expect(svg).not.toMatch(/<foreignObject/i)
  })
})

describe('sceneSvgDataUrl', () => {
  it('产出 data:image/svg+xml URL（img 上下文，不执行脚本）', () => {
    const url = sceneSvgDataUrl(scene({ id: 'r', type: 'rect', width: 1, height: 1 }))
    expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(url.split(',')[1])).toContain('<svg')
  })

  it('坏 JSON + fallback=false 返回空串', () => {
    expect(sceneSvgDataUrl('{bad', { fallback: false })).toBe('')
  })
})

describe('sceneSummary', () => {
  it('统计元素与文本卡片（跳过墓碑）', () => {
    const summary = sceneSummary(
      scene(
        { id: 'a', type: 'rect' },
        { id: 'b', type: 'text', text: 'x' },
        { id: 'c', type: 'delete' },
      ),
    )
    expect(summary).toEqual({ elements: 2, texts: 1 })
  })

  it('坏 JSON 返回零值', () => {
    expect(sceneSummary('{bad')).toEqual({ elements: 0, texts: 0 })
  })
})
