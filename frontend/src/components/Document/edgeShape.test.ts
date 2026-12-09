/**
 * 线形引擎单测（ADR 0259 P0 / P1）.
 *
 * fixtures 已覆盖「与 Python 对拍」；这里补的是**不依赖 fixture** 的判定与边界：
 * 判定顺序、线宽夹取、圆角夹取、箭头方向、退化边、确定性。
 */
import { describe, expect, it } from 'vitest'

import {
  ARROW_HALF_WIDTH,
  ARROW_LENGTH,
  LINE_WIDTH_MAX,
  LINE_WIDTH_MIN,
  clampLineWidth,
  effectiveDir,
  pathData,
  polygonPoints,
  resolveLineShape,
  roundHalfUp,
  shapeEdges,
} from './edgeShape'
import { layoutMindmap, type LayoutEdge, type LayoutNode } from './mindmapLayout'
import { mindmapPaint } from './mindmapTheme'

function node(id: string, x: number, y: number, w = 96, h = 38, depth = 0): LayoutNode {
  return { id, lines: [id], x, y, w, h, depth }
}

describe('resolveLineShape 判定顺序', () => {
  it('fishbone 永远 native（I5 例外）', () => {
    for (const theme of ['auto', 'classic', 'ocean', 'mono'] as const) {
      expect(resolveLineShape('fishbone', mindmapPaint(theme))).toBe('native')
    }
  })

  it('主题显式线形优先于结构兜底', () => {
    expect(resolveLineShape('logic', mindmapPaint('mono'))).toBe('straight')
    expect(resolveLineShape('balanced', mindmapPaint('classic'))).toBe('elbow')
    expect(resolveLineShape('tree', mindmapPaint('ocean'))).toBe('rounded')
  })

  it('auto 按结构兜底：balanced→curve / mindmap→straight / 其余→elbow', () => {
    const auto = mindmapPaint('auto')
    expect(resolveLineShape('balanced', auto)).toBe('curve')
    expect(resolveLineShape('mindmap', auto)).toBe('straight')
    for (const kind of ['logic', 'orgchart', 'tree', 'brace'] as const) {
      expect(resolveLineShape(kind, auto)).toBe('elbow')
    }
  })
})

describe('effectiveDir：结构 → 有效方向', () => {
  it('orgchart / tree / brace 一律 td（布局里写死的）', () => {
    for (const kind of ['orgchart', 'tree', 'brace'] as const) {
      expect(effectiveDir(kind, null)).toBe('td')
    }
  })

  it('logic 取 dir ?? lr；其余按 null（等价 lr 轴）', () => {
    expect(effectiveDir('logic', 'rl')).toBe('rl')
    expect(effectiveDir('logic', null)).toBe('lr')
    expect(effectiveDir('balanced', null)).toBeNull()
  })
})

describe('clampLineWidth', () => {
  it('越界夹取，非有限值与缺省回落 1.4', () => {
    expect(clampLineWidth(0.1)).toBe(LINE_WIDTH_MIN)
    expect(clampLineWidth(99)).toBe(LINE_WIDTH_MAX)
    expect(clampLineWidth(1.8)).toBe(1.8)
    expect(clampLineWidth(Number.NaN)).toBe(1.4)
    expect(clampLineWidth(null)).toBe(1.4)
    expect(clampLineWidth(undefined)).toBe(1.4)
  })
})

describe('roundHalfUp', () => {
  it('与 Math.round 对正数一致（不是银行家舍入）', () => {
    expect(roundHalfUp(0.5)).toBe(1)
    expect(roundHalfUp(2.5)).toBe(3)
    expect(roundHalfUp(1.49)).toBe(1)
    expect(roundHalfUp(286.66)).toBe(287)
  })
})

describe('四种线形构造', () => {
  const nodes = [node('0', 0, 100), node('1', 200, 220)]
  const edges: LayoutEdge[] = [
    { from: '0', to: '1', path: [[96, 119], [148, 119], [148, 239], [200, 239]] },
  ]
  const ctx = { kind: 'logic' as const, dir: 'lr' as const, lineWidth: 1.4, arrow: 'none' as const, cornerRadius: 6 }

  it('straight 只有两点', () => {
    expect(shapeEdges(nodes, edges, 'straight', ctx)[0].path).toEqual([[96, 119], [200, 239]])
  })

  it('curve 是 9 点（8 段折线化）', () => {
    expect(shapeEdges(nodes, edges, 'curve', ctx)[0].path).toHaveLength(9)
  })

  it('elbow 是轴对齐折线（相邻点至少一轴相同）', () => {
    const path = shapeEdges(nodes, edges, 'elbow', ctx)[0].path
    for (let index = 1; index < path.length; index += 1) {
      const [x1, y1] = path[index - 1]
      const [x2, y2] = path[index]
      expect(x1 === x2 || y1 === y2).toBe(true)
    }
  })

  it('rounded 点数多于 elbow（每角 4 段圆弧），两端点不动', () => {
    const elbow = shapeEdges(nodes, edges, 'elbow', ctx)[0].path
    const rounded = shapeEdges(nodes, edges, 'rounded', ctx)[0].path
    expect(rounded.length).toBeGreaterThan(elbow.length)
    expect(rounded[0]).toEqual(elbow[0])
    expect(rounded[rounded.length - 1]).toEqual(elbow[elbow.length - 1])
  })

  it('cornerRadius = 0 时 rounded 退化为 elbow', () => {
    const zero = shapeEdges(nodes, edges, 'rounded', { ...ctx, cornerRadius: 0 })[0].path
    expect(zero).toEqual(shapeEdges(nodes, edges, 'elbow', ctx)[0].path)
  })
})

describe('箭头', () => {
  const nodes = [node('0', 0, 100), node('1', 200, 220)]
  const edges: LayoutEdge[] = [{ from: '0', to: '1', path: [[96, 119], [200, 119]] }]

  it('arrow=end 时给出 3 点三角形，顶点在末端', () => {
    const shaped = shapeEdges(nodes, edges, 'straight', {
      kind: 'logic',
      dir: 'lr',
      lineWidth: 1.4,
      arrow: 'end',
      cornerRadius: 0,
    })[0]
    expect(shaped.arrowHead).toHaveLength(3)
    expect(shaped.arrowHead?.[0]).toEqual([200, 119])
  })

  it('三角形尺寸符合常量（长 8 / 半宽 3.5）', () => {
    const head = shapeEdges(nodes, edges, 'straight', {
      kind: 'logic',
      dir: 'lr',
      lineWidth: 1.4,
      arrow: 'end',
      cornerRadius: 0,
    })[0].arrowHead!
    const [tip, left, right] = head
    const baseMid: [number, number] = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2]
    expect(Math.hypot(tip[0] - baseMid[0], tip[1] - baseMid[1])).toBeCloseTo(ARROW_LENGTH, 0)
    expect(Math.hypot(left[0] - right[0], left[1] - right[1]) / 2).toBeCloseTo(ARROW_HALF_WIDTH, 0)
  })

  it('arrow=none 时不产生箭头', () => {
    expect(
      shapeEdges(nodes, edges, 'straight', {
        kind: 'logic',
        dir: 'lr',
        lineWidth: 1.4,
        arrow: 'none',
        cornerRadius: 0,
      })[0].arrowHead,
    ).toBeUndefined()
  })
})

describe('退化与确定性', () => {
  it('重复点路径：去重后不画箭头，不报错', () => {
    const shaped = shapeEdges(
      [node('0', 0, 0), node('1', 0, 0)],
      [{ from: '0', to: '1', path: [[5, 5], [5, 5]] }],
      'native',
      { kind: 'logic', dir: 'lr', lineWidth: 1.4, arrow: 'end', cornerRadius: 0 },
    )
    expect(shaped[0].path).toEqual([[5, 5]])
    expect(shaped[0].arrowHead).toBeUndefined()
  })

  it('pathData / polygonPoints 输出稳定', () => {
    expect(pathData([[0, 0], [10, 20]])).toBe('M0 0 L10 20')
    expect(pathData([])).toBe('')
    expect(polygonPoints([[0, 0], [1, 2]])).toBe('0,0 1,2')
  })

  it('elbow 与布局折线逐点相等（I2 / I3）', () => {
    const tree = {
      id: '0',
      text: '根',
      shape: 'plain' as const,
      depth: 0,
      children: [{ id: '0.0', text: 'A', shape: 'plain' as const, depth: 1, children: [] }],
    }
    for (const [kind, dir] of [
      ['orgchart', null],
      ['logic', 'lr'],
      ['logic', 'td'],
      ['logic', 'bu'],
    ] as const) {
      const layout = layoutMindmap(tree, { kind, dir })
      const shaped = shapeEdges(layout.nodes, layout.edges, 'elbow', {
        kind,
        dir,
        lineWidth: 1.4,
        arrow: 'none',
        cornerRadius: 0,
      })
      shaped.forEach((edge, index) => expect(edge.path).toEqual(layout.edges[index].path))
    }
  })
})
