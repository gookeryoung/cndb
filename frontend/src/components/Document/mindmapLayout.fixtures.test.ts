/**
 * 布局 golden fixtures 对拍（ADR 0256 I4）：TS 实现 vs 期望坐标，容差 0.
 *
 * `expected.json` 是**唯一裁判**：Python 侧 `tests/test_documents_mindmap_layout.py`
 * 读同一份文件、逐节点比对。任何一侧改动导致坐标变化都必须同时更新 `expected.json`，
 * 否则两侧测试之一必然红 —— 这正是「禁止只改一侧」的可执行形态。
 *
 * 生成方式（仅在**两侧实现都确认正确**后执行）：
 *   `UPDATE_FIXTURES=1 pnpm vitest run src/components/Document/mindmapLayout.fixtures.test.ts`
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { layoutMindmap, resolveMindmapKind, type LayoutResult, type MindmapKind } from './mindmapLayout'
import type { MindNode } from './mindmapTree'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE_DIR = join(HERE, '__fixtures__', 'mindmapLayout')

interface FixtureNode {
  text: string
  children: FixtureNode[]
}

interface FixtureCase {
  id: string
  kind: MindmapKind
  dir: string | null
  root: FixtureNode
}

/** fixture 树 → `MindNode`（id 按路径生成，与 `parseMindmapTree` 同规则） */
function toMindNode(node: FixtureNode, id: string, depth: number): MindNode {
  return {
    id,
    text: node.text,
    shape: 'plain',
    depth,
    children: node.children.map((child, index) => toMindNode(child, `${id}.${index}`, depth + 1)),
  }
}

function runCase(testCase: FixtureCase): LayoutResult {
  return layoutMindmap(toMindNode(testCase.root, '0', 0), {
    kind: testCase.kind,
    dir: (testCase.dir as never) ?? null,
  })
}

const inputs = JSON.parse(readFileSync(join(FIXTURE_DIR, 'inputs.json'), 'utf8')) as {
  cases: FixtureCase[]
}

const expectedPath = join(FIXTURE_DIR, 'expected.json')
const expectedFile = readFileSync(expectedPath, 'utf8')
const expected = JSON.parse(expectedFile) as {
  _comment: string
  cases: Record<string, LayoutResult>
}

const updating = process.env.UPDATE_FIXTURES === '1'

describe('思维导图布局 golden fixtures（I4 容差 0）', () => {
  if (updating) {
    it('重新生成 expected.json', () => {
      const cases: Record<string, LayoutResult> = {}
      for (const testCase of inputs.cases) cases[testCase.id] = runCase(testCase)
      writeFileSync(
        expectedPath,
        `${JSON.stringify({ _comment: expected._comment, cases }, null, 2)}\n`,
        'utf8',
      )
      expect(Object.keys(cases)).toHaveLength(inputs.cases.length)
    })
    return
  }

  for (const testCase of inputs.cases) {
    it(`${testCase.id}：逐节点坐标与期望值一致`, () => {
      const actual = runCase(testCase)
      const want = expected.cases[testCase.id]
      expect(want, `expected.json 缺少用例 ${testCase.id}`).toBeDefined()
      expect(actual.width).toBe(want.width)
      expect(actual.height).toBe(want.height)
      expect(actual.degraded).toEqual(want.degraded)
      expect(actual.nodes).toEqual(want.nodes)
      expect(actual.edges).toEqual(want.edges)
    })
  }

  it('每个 fixture 用例都在 expected.json 里有对应项（不留孤儿）', () => {
    const ids = new Set(inputs.cases.map(c => c.id))
    for (const key of Object.keys(expected.cases)) expect(ids.has(key)).toBe(true)
  })
})

describe('指令行解析（I2 唯一入口）', () => {
  it('缺指令行 = mindmap', () => {
    expect(resolveMindmapKind('mindmap\n  root((x))')).toEqual({ kind: 'mindmap', dir: null })
    expect(resolveMindmapKind('')).toEqual({ kind: 'mindmap', dir: null })
    expect(resolveMindmapKind(null)).toEqual({ kind: 'mindmap', dir: null })
  })

  it('合法指令行被识别；logic 带方向', () => {
    expect(resolveMindmapKind('mindmap\n%% cndb:type=orgchart\n  root')).toEqual({
      kind: 'orgchart',
      dir: null,
    })
    expect(resolveMindmapKind('mindmap\n%% cndb:type=logic dir=td\n  root')).toEqual({
      kind: 'logic',
      dir: 'td',
    })
  })

  it('非法 / 未知取值静默回落，不报错（I2）', () => {
    expect(resolveMindmapKind('mindmap\n%% cndb:type=matrix\n  root').kind).toBe('mindmap')
    expect(resolveMindmapKind('mindmap\n%% cndb:type=logic dir=xx\n  root')).toEqual({
      kind: 'logic',
      dir: 'lr',
    })
    expect(resolveMindmapKind('mindmap\n%% cndb:type=orgchart dir=lr\n  root')).toEqual({
      kind: 'orgchart',
      dir: null,
    })
  })

  it('重复指令行取第一条合法行', () => {
    const code = 'mindmap\n%% cndb:type=matrix\n%% cndb:type=tree\n%% cndb:type=balanced\n  root'
    expect(resolveMindmapKind(code).kind).toBe('tree')
  })
})
