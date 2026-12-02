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

  it('剔除 XML 1.0 非法控制字符（否则整份 SVG 解析失败→裂图）', () => {
    expect(escapeXml('a\u0001b\u000bc\td')).toBe('abc\td')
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

describe('内嵌图片与异常尺寸', () => {
  const withFiles = (files: Record<string, unknown>) =>
    JSON.stringify({
      type: 'excalidraw', version: SCENE_VERSION,
      elements: [{ id: 'img', type: 'image', x: 0, y: 0, width: 120, height: 80, fileId: 'f1' }],
      files,
    })

  it('files 里的 base64 位图渲染为 <image>', () => {
    const svg = renderSceneSvg(withFiles({
      f1: { id: 'f1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA', created: 1 },
    }))
    expect(svg).toContain('<image href="data:image/png;base64,AAAA"')
  })

  it('非位图 dataURL（如 SVG）不渲染，退化为占位框', () => {
    const svg = renderSceneSvg(withFiles({
      f1: { id: 'f1', mimeType: 'image/svg+xml', dataURL: 'data:image/svg+xml;base64,AAAA' },
    }))
    expect(svg).not.toContain('<image')
    expect(svg).toContain('stroke-dasharray="4 4"')
  })

  it('超大坐标把画布缩到 8192 以内（避免浏览器拒绝解码）', () => {
    const svg = renderSceneSvg(scene({ id: 'far', type: 'rectangle', x: 5_000_000, y: 0, width: 10, height: 10 }))
    const width = Number(svg.match(/width="(\d+)"/)?.[1])
    expect(width).toBeLessThanOrEqual(8192)
    expect(svg).toContain('scale(')
  })
})

describe('SVG well-formedness（箭头/线不能有重复 fill）', () => {
  it.each([
    ['arrow', { id: 'a', type: 'arrow', x: 0, y: 0, points: [[0, 0], [100, 50]] }],
    ['line', { id: 'l', type: 'line', x: 0, y: 0, points: [[0, 0], [50, 0]] }],
    ['freedraw', { id: 'f', type: 'freedraw', x: 0, y: 0, points: [[0, 0], [1, 2]] }],
  ])('%s 的 path 只带一个 fill 属性', (_name, element) => {
    const svg = renderSceneSvg(scene(element))
    for (const tag of svg.match(/<path[^>]*>/g) ?? []) {
      // 重复 fill 会让整份 SVG 变成非法 XML（浏览器裂图的根因）
      expect(tag.match(/\bfill=/g)?.length ?? 0).toBe(1)
    }
  })
})

describe('深色底反色', () => {
  const darkScene = JSON.stringify({
    type: 'excalidraw', version: SCENE_VERSION,
    elements: [
      { id: 'r', type: 'rectangle', x: 0, y: 0, width: 80, height: 40, strokeColor: '#1e1e1e', backgroundColor: '#ffffff' },
      { id: 't', type: 'text', x: 0, y: 50, text: '文字', strokeColor: '#1e1e1e' },
      { id: 'n', type: 'rectangle', x: 0, y: 90, width: 20, height: 20, strokeColor: '#1e1e1e', backgroundColor: 'transparent' },
    ],
  })

  it('显式深色底：黑线 / 黑字变浅，白底填充变深', () => {
    const svg = renderSceneSvg(darkScene, { background: '#1e1e1e', invertColors: true })
    expect(svg).not.toMatch(/stroke="#1e1e1e"/)
    // 背景矩形仍是深色；元素填充已反色（浅色底 → 深色），不应再有第二个 #1e1e1e 填充
    expect(svg.match(/fill="#1e1e1e"/g)?.length).toBe(1)
    expect(svg).toMatch(/stroke="#[c-f][0-9a-f]{5}"/)
  })

  it('深色背景自动反色；浅色背景保持原色', () => {
    const dark = renderSceneSvg(darkScene, { background: '#1e1e1e' })
    const light = renderSceneSvg(darkScene, { background: '#ffffff' })
    expect(dark).not.toMatch(/stroke="#1e1e1e"/)
    expect(light).toMatch(/stroke="#1e1e1e"/)
  })

  it('透明保持透明，不被反色成实色', () => {
    const svg = renderSceneSvg(darkScene, { background: '#1e1e1e', invertColors: true })
    expect(svg).toContain('fill="transparent"')
  })
})
