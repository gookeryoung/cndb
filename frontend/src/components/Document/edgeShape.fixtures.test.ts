/**
 * 线形重塑的 golden fixtures（ADR 0259 I2 / P0 – P1）.
 *
 * `expected.json` 是**唯一裁判**：Python 侧 `mindmap/edge_shape.py` 读同一份文件
 * 逐点比对，容差 0。其中必须含**「`elbow` 重建 tidy-tree」**的用例——它断言
 * 重塑结果与布局 `LayoutResult.edges[].path` 逐点相等，这是 I2 / I3 的关键证据。
 *
 * 生成方式（两侧实现都确认正确后）：
 *   UPDATE_FIXTURES=1 pnpm vitest run src/components/Document/edgeShape.fixtures.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { clampLineWidth, pathData, resolveLineShape, shapeEdges } from './edgeShape'
import { layoutMindmap, type LayoutEdge, type LayoutNode } from './mindmapLayout'
import { mindmapPaint } from './mindmapTheme'
import type { MindmapDir, MindmapKind } from './mindmapLayout'
import type { MindmapLineShape, MindmapThemeId } from './mindmapTheme'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE_DIR = join(HERE, '__fixtures__', 'edgeShape')

interface FixtureCase {
  id: string
  kind: MindmapKind
  dir: MindmapDir | null
  /** `null` = native（fishbone 例外） */
  shape: MindmapLineShape | 'native'
  arrow: 'none' | 'end'
  cornerRadius: number
  nodes: LayoutNode[]
  edges: LayoutEdge[]
}

function node(
  id: string,
  x: number,
  y: number,
  w = 96,
  h = 38,
  depth = 0,
): LayoutNode {
  return { id, lines: [id], x, y, w, h, depth }
}

/** 一条水平主干（父在左、子在右），兄弟轴为 y —— tidy-tree `lr` 的典型形态 */
const HORIZONTAL: Omit<FixtureCase, 'id' | 'shape'> = {
  kind: 'logic',
  dir: 'lr',
  arrow: 'none',
  cornerRadius: 0,
  nodes: [
    node('0', 0, 100, 96, 38, 0),
    node('0.0', 200, 40, 96, 38, 1),
    node('0.1', 200, 200, 96, 38, 1),
    node('0.0.0', 400, 0, 96, 38, 2),
  ],
  edges: [
    { from: '0', to: '0.0', path: [[96, 119], [148, 119], [148, 59], [200, 59]] },
    { from: '0', to: '0.1', path: [[96, 119], [148, 119], [148, 219], [200, 219]] },
    { from: '0.0', to: '0.0.0', path: [[296, 59], [348, 59], [348, 19], [400, 19]] },
  ],
}

/** 竖直主干（`td`）：兄弟轴 x、层级轴 y —— orgchart 的典型形态 */
const VERTICAL: Omit<FixtureCase, 'id' | 'shape'> = {
  kind: 'orgchart',
  dir: 'td',
  arrow: 'none',
  cornerRadius: 0,
  nodes: [node('0', 200, 0, 96, 38, 0), node('0.0', 100, 120, 96, 38, 1), node('0.1', 300, 120, 96, 38, 1)],
  edges: [
    { from: '0', to: '0.0', path: [[248, 38], [248, 79], [148, 79], [148, 120]] },
    { from: '0', to: '0.1', path: [[248, 38], [248, 79], [348, 79], [348, 120]] },
  ],
}

/** 反向（`rl` / `bu`）：层级轴方向为 -1，用来钉住 sign 分支 */
const REVERSED: Omit<FixtureCase, 'id' | 'shape'> = {
  kind: 'logic',
  dir: 'rl',
  arrow: 'none',
  cornerRadius: 0,
  nodes: [node('0', 400, 100, 96, 38, 0), node('0.0', 200, 40, 96, 38, 1)],
  edges: [{ from: '0', to: '0.0', path: [[400, 119], [348, 119], [348, 59], [296, 59]] }],
}

/** 斜肋（fishbone）：native 必须原样保留（I5） */
const SLANTED: Omit<FixtureCase, 'id' | 'shape'> = {
  kind: 'fishbone',
  dir: null,
  arrow: 'end',
  cornerRadius: 0,
  nodes: [node('0', 0, 100, 96, 38, 0), node('0.0', 156, 0, 96, 38, 1)],
  edges: [{ from: '0', to: '0.0', path: [[48, 119], [144, 119], [204, 19]] }],
}

const CASES: FixtureCase[] = [
  { id: 'elbow-lr', shape: 'elbow', ...HORIZONTAL },
  { id: 'elbow-td', shape: 'elbow', ...VERTICAL },
  { id: 'elbow-rl', shape: 'elbow', ...REVERSED },
  { id: 'straight-lr', shape: 'straight', ...HORIZONTAL },
  { id: 'curve-lr', shape: 'curve', ...HORIZONTAL },
  { id: 'curve-td', shape: 'curve', ...VERTICAL },
  { id: 'rounded-lr-r6', shape: 'rounded', ...{ ...HORIZONTAL, cornerRadius: 6 } },
  { id: 'rounded-td-r10', shape: 'rounded', ...{ ...VERTICAL, cornerRadius: 10 } },
  { id: 'rounded-zero-radius-is-elbow', shape: 'rounded', ...HORIZONTAL },
  { id: 'arrow-end-lr', shape: 'elbow', ...{ ...HORIZONTAL, arrow: 'end' as const } },
  { id: 'native-fishbone', shape: 'native', ...SLANTED },
  { id: 'native-fishbone-arrow', shape: 'native', ...{ ...SLANTED, arrow: 'end' as const } },
]

function runCase(testCase: FixtureCase) {
  return shapeEdges(testCase.nodes, testCase.edges, testCase.shape, {
    kind: testCase.kind,
    dir: testCase.dir,
    lineWidth: 1.4,
    arrow: testCase.arrow,
    cornerRadius: testCase.cornerRadius,
  })
}

const updating = process.env.UPDATE_FIXTURES === '1'

describe('线形重塑 golden fixtures（I2 容差 0）', () => {
  if (updating) {
    it('重新生成 inputs.json / expected.json', () => {
      const inputs = CASES.map(testCase => ({
        id: testCase.id,
        kind: testCase.kind,
        dir: testCase.dir,
        shape: testCase.shape,
        arrow: testCase.arrow,
        cornerRadius: testCase.cornerRadius,
        lineWidth: 1.4,
        nodes: testCase.nodes,
        edges: testCase.edges,
      }))
      const expected: Record<string, unknown> = {}
      for (const testCase of CASES) expected[testCase.id] = runCase(testCase)
      writeFileSync(
        join(FIXTURE_DIR, 'inputs.json'),
        `${JSON.stringify({ cases: inputs }, null, 2)}\n`,
        'utf8',
      )
      writeFileSync(
        join(FIXTURE_DIR, 'expected.json'),
        `${JSON.stringify(expected, null, 2)}\n`,
        'utf8',
      )
      expect(Object.keys(expected)).toHaveLength(CASES.length)
    })
    return
  }

  const expected = JSON.parse(
    readFileSync(join(FIXTURE_DIR, 'expected.json'), 'utf8'),
  ) as Record<string, ReturnType<typeof runCase>>

  for (const testCase of CASES) {
    it(`${testCase.id}：重塑结果与期望一致`, () => {
      const want = expected[testCase.id]
      expect(want, `expected.json 缺少用例 ${testCase.id}`).toBeDefined()
      expect(runCase(testCase)).toEqual(want)
    })
  }

  it('用例与期望一一对应（不留孤儿）', () => {
    const ids = new Set(CASES.map(testCase => testCase.id))
    for (const key of Object.keys(expected)) expect(ids.has(key)).toBe(true)
  })
})

describe('elbow 必须精确重建 tidy-tree 折线（I2 / I3 的关键断言）', () => {
  // 用真实布局产物而不是手写节点：这条断言的意义就是「与布局同源」
  const tree = {
    id: '0',
    text: '根',
    shape: 'plain' as const,
    depth: 0,
    children: [
      {
        id: '0.0',
        text: 'A',
        shape: 'plain' as const,
        depth: 1,
        children: [{ id: '0.0.0', text: 'A1', shape: 'plain' as const, depth: 2, children: [] }],
      },
      { id: '0.1', text: 'B', shape: 'plain' as const, depth: 1, children: [] },
    ],
  }

  for (const [kind, dir] of [
    ['orgchart', null],
    ['tree', null],
    ['brace', null],
    ['logic', 'lr'],
    ['logic', 'td'],
    ['logic', 'rl'],
    ['logic', 'bu'],
  ] as Array<[MindmapKind, MindmapDir | null]>) {
    it(`${kind}/${dir ?? '默认'}：elbow 与布局折线逐点相等`, () => {
      const layout = layoutMindmap(tree, { kind, dir })
      const shaped = shapeEdges(layout.nodes, layout.edges, 'elbow', {
        kind,
        dir,
        lineWidth: 1.4,
        arrow: 'none',
        cornerRadius: 0,
      })
      expect(shaped).toHaveLength(layout.edges.length)
      shaped.forEach((edge, index) => {
        expect(edge.path).toEqual(layout.edges[index].path)
      })
    })
  }

  it('straight / curve 的端点与布局首末点一致（锚点口径）', () => {
    const layout = layoutMindmap(tree, { kind: 'logic', dir: 'lr' })
    for (const shape of ['straight', 'curve'] as const) {
      const shaped = shapeEdges(layout.nodes, layout.edges, shape, {
        kind: 'logic',
        dir: 'lr',
        lineWidth: 1.4,
        arrow: 'none',
        cornerRadius: 0,
      })
      shaped.forEach((edge, index) => {
        const original = layout.edges[index]
        expect(edge.path[0]).toEqual(original.path[0])
        expect(edge.path[edge.path.length - 1]).toEqual(original.path[original.path.length - 1])
      })
    }
  })
})

describe('resolveLineShape（I3 / I5 判定顺序）', () => {
  it('fishbone 永远 native（忽略主题线形）', () => {
    for (const id of ['auto', 'classic', 'ocean', 'mono'] as MindmapThemeId[]) {
      expect(resolveLineShape('fishbone', mindmapPaint(id))).toBe('native')
    }
  })

  it('主题显式线形优先于结构兜底', () => {
    expect(resolveLineShape('logic', mindmapPaint('mono'))).toBe('straight')
    expect(resolveLineShape('balanced', mindmapPaint('classic'))).toBe('elbow')
    expect(resolveLineShape('tree', mindmapPaint('ocean'))).toBe('rounded')
  })

  it('auto 按结构兜底（与升级前一致）', () => {
    const auto = mindmapPaint('auto')
    expect(resolveLineShape('balanced', auto)).toBe('curve')
    expect(resolveLineShape('mindmap', auto)).toBe('straight')
    expect(resolveLineShape('logic', auto)).toBe('elbow')
    expect(resolveLineShape('orgchart', auto)).toBe('elbow')
    expect(resolveLineShape('tree', auto)).toBe('elbow')
    expect(resolveLineShape('brace', auto)).toBe('elbow')
  })
})

describe('线宽夹取（C9 / D7）', () => {
  it('越界夹到 [1.0, 2.4]，非有限值回落 1.4', () => {
    expect(clampLineWidth(0.2)).toBe(1.0)
    expect(clampLineWidth(9)).toBe(2.4)
    expect(clampLineWidth(1.8)).toBe(1.8)
    expect(clampLineWidth(Number.NaN)).toBe(1.4)
    expect(clampLineWidth(null)).toBe(1.4)
    expect(clampLineWidth(undefined)).toBe(1.4)
  })
})

describe('退化与确定性', () => {
  it('路径退化（重复点）时不画箭头、不报错', () => {
    const nodes = [node('0', 0, 0), node('1', 0, 0)]
    const shaped = shapeEdges(nodes, [{ from: '0', to: '1', path: [[10, 10], [10, 10]] }], 'native', {
      kind: 'logic',
      dir: 'lr',
      lineWidth: 1.4,
      arrow: 'end',
      cornerRadius: 0,
    })
    expect(shaped[0].path).toEqual([[10, 10]])
    expect(shaped[0].arrowHead).toBeUndefined()
  })

  it('缺节点时 elbow 退回布局点（不猜几何）', () => {
    const shaped = shapeEdges([], [{ from: 'a', to: 'b', path: [[0, 0], [10, 10]] }], 'elbow', {
      kind: 'logic',
      dir: 'lr',
      lineWidth: 1.4,
      arrow: 'none',
      cornerRadius: 0,
    })
    expect(shaped[0].path).toEqual([[0, 0], [10, 10]])
  })

  it('同一输入幂等，且 pathData / polygonPoints 稳定', () => {
    const first = runCase(CASES[0])
    expect(runCase(CASES[0])).toEqual(first)
    expect(pathData(first[0].path)).toBe(pathData(runCase(CASES[0])[0].path))
  })
})
