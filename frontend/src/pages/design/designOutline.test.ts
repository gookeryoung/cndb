/** 设计结构树映射单测（ADR 0083 D3 / D4 / D7）：标签 / 图标语义 / 源行 / 计数 / 空大纲. */

import { describe, expect, it } from 'vitest'
import type { DesignOutlineNode } from '@/api'
import {
  collectHiddenNodeIndices, collectNodeIndices, countParts, designEditorPath, groupLabel,
  outlineKeyPath, outlineToTree, primitiveLabel, resolveOutlinePath, visibleTreeKeys,
  visibleTreeRows,
} from './designOutline'

const OUTLINE: DesignOutlineNode[] = [
  {
    kind: 'assembly',
    name: 'plate',
    line: 10,
    col: 1,
    children: [
      {
        kind: 'group',
        op: 'difference',
        line: 11,
        col: 3,
        children: [
          { kind: 'part', primitive: 'box', line: 12, col: 5 },
          { kind: 'part', primitive: 'cyl', line: 14, col: 7 },
        ],
      },
    ],
  },
]

describe('outlineToTree', () => {
  it('按装配层级映射节点并携带 1 基源位置', () => {
    const [assembly] = outlineToTree(OUTLINE, 20)
    expect(assembly).toMatchObject({
      key: 'design-20-0',
      title: 'plate',
      detail: '组件 · 第 10 行 · 2 个零件',
      isLeaf: false,
      meta: { type: 'assembly', designId: 20, line: 10, col: 1, partCount: 2 },
    })
    const [group] = assembly!.children!
    expect(group).toMatchObject({
      key: 'design-20-0-0',
      title: '差集',
      detail: '结构分组 · 第 11 行 · 2 个零件',
      meta: { type: 'group', line: 11, col: 3, partCount: 2 },
    })
    expect(group!.children).toEqual([
      expect.objectContaining({
        key: 'design-20-0-0-0',
        title: '立方体',
        detail: '零件 · 第 12 行',
        isLeaf: true,
        meta: expect.objectContaining({ type: 'part', line: 12, col: 5, partCount: 1 }),
      }),
      expect.objectContaining({ key: 'design-20-0-0-1', title: '圆柱', detail: '零件 · 第 14 行' }),
    ])
  })

  it('同层多实例不撞 key（按索引区分）', () => {
    const nodes: DesignOutlineNode[] = [
      { kind: 'part', primitive: 'box', line: 1, col: 1 },
      { kind: 'part', primitive: 'sphere', line: 2, col: 1 },
    ]
    expect(outlineToTree(nodes, 7).map((entry) => entry.key)).toEqual(['design-7-0', 'design-7-1'])
  })

  it('空大纲映射为空数组', () => {
    expect(outlineToTree([], 7)).toEqual([])
  })

  it('无子节点的组件 / 分组按叶子处理', () => {
    const [assembly] = outlineToTree([{ kind: 'assembly', name: 'm', line: 3, col: 1, children: [] }], 9)
    expect(assembly!.isLeaf).toBe(true)
    expect(assembly!.meta.partCount).toBe(0)
  })

  it('系统级节点（ADR 0084）：标签「系统」+ 声明行 + 递归零件计数', () => {
    const nodes: DesignOutlineNode[] = [{
      kind: 'system',
      name: 'rover',
      line: 27,
      col: 1,
      children: [
        { kind: 'assembly', name: 'chassis', line: 28, col: 3, children: [
          { kind: 'part', primitive: 'box', line: 22, col: 5 },
        ] },
        { kind: 'part', primitive: 'sphere', line: 34, col: 3 },
      ],
    }]
    const [system] = outlineToTree(nodes, 20)
    expect(system).toMatchObject({
      key: 'design-20-0',
      title: 'rover',
      detail: '系统 · 第 27 行 · 2 个零件',
      isLeaf: false,
      meta: { type: 'system', designId: 20, line: 27, col: 1, partCount: 2 },
    })
    expect(system!.children!.map(entry => entry.meta.type)).toEqual(['assembly', 'part'])
    expect(countParts(nodes[0]!)).toBe(2)
  })
})

describe('辅助映射', () => {
  it('布尔分组与图元中文名；未知值原样返回', () => {
    expect(groupLabel('union')).toBe('并集')
    expect(groupLabel('intersection')).toBe('交集')
    expect(groupLabel('custom')).toBe('custom')
    expect(primitiveLabel('torus')).toBe('圆环')
    expect(primitiveLabel('unknown')).toBe('unknown')
  })

  it('countParts 递归统计零件', () => {
    expect(countParts(OUTLINE[0]!)).toBe(2)
    expect(countParts({ kind: 'part', primitive: 'box', line: 1, col: 1 })).toBe(1)
  })

  it('编辑器路径：带源行时追加 ?line=，非法行不追加', () => {
    expect(designEditorPath(10, 20)).toBe('/w/10/design/20')
    expect(designEditorPath('10', 20, 12)).toBe('/w/10/design/20?line=12')
    expect(designEditorPath(10, 20, 0)).toBe('/w/10/design/20')
  })
})

/** 反向定位 / 高亮用大纲（ADR 0103 C1② / C7 / D9）：带 node_index 的 v5 快照 */
const INDEXED: DesignOutlineNode[] = [{
  kind: 'system',
  name: 'rover',
  line: 10,
  col: 1,
  node_index: 0,
  children: [
    {
      kind: 'assembly',
      name: 'chassis',
      line: 12,
      col: 3,
      node_index: 0,
      children: [{
        kind: 'group',
        op: 'difference',
        line: 13,
        col: 5,
        node_index: 0,
        children: [
          { kind: 'part', primitive: 'box', line: 14, col: 7, node_index: 0 },
          { kind: 'part', primitive: 'cyl', line: 15, col: 7, node_index: 0 },
        ],
      }],
    },
    { kind: 'part', primitive: 'sphere', line: 20, col: 3, node_index: 1 },
  ],
}]

describe('resolveOutlinePath（D9 归属规则）', () => {
  it('同父下取最后一个 line ≤ revealLine 的节点并逐层下探', () => {
    const path = resolveOutlinePath(INDEXED, 14, 20)
    expect(path.map(node => node.kind)).toEqual(['system', 'assembly', 'group', 'part'])
    expect(path[path.length - 1]).toMatchObject({ line: 14, primitive: 'box' })
  })

  it('命中父节点行时保持在该父层（子节点行更晚）', () => {
    const path = resolveOutlinePath(INDEXED, 12, 20)
    expect(path.map(node => (node.kind === 'part'
      ? node.primitive
      : node.kind === 'group'
        ? node.op
        : node.name))).toEqual(['rover', 'chassis'])
  })

  it('行号落在两个顶层实例之间时取前一个', () => {
    const path = resolveOutlinePath(INDEXED, 18, 20)
    expect(path.map(node => node.kind)).toEqual(['system', 'assembly', 'group', 'part'])
  })

  it('早于首行不选中（返回空路径）', () => {
    expect(resolveOutlinePath(INDEXED, 1, 20)).toEqual([])
  })

  it('module 行号倒挂：实例调用行晚于零件声明行时仍能命中零件（C1② 实际口径）', () => {
    // plate 在 10 行被调用，其组 / 零件声明在第 3–6 行；revealLine=4（侧栏点击「零件 · 第 4 行」）
    const nodes: DesignOutlineNode[] = [{
      kind: 'assembly',
      name: 'plate',
      line: 10,
      col: 1,
      node_index: 0,
      children: [{
        kind: 'group',
        op: 'difference',
        line: 3,
        col: 3,
        node_index: 0,
        children: [
          { kind: 'part', primitive: 'box', line: 4, col: 5, node_index: 0 },
          { kind: 'part', primitive: 'cyl', line: 6, col: 7, node_index: 0 },
        ],
      }],
    }]
    const path = resolveOutlinePath(nodes, 4, 20)
    expect(path.map(node => node.kind)).toEqual(['assembly', 'group', 'part'])
    expect(path[path.length - 1]).toMatchObject({ line: 4 })
  })

  it('忽略其他文件的节点（use 子树的 line 属于被引用文件）', () => {
    const nodes: DesignOutlineNode[] = [{
      kind: 'assembly',
      name: 'chassis',
      line: 3,
      col: 1,
      file_id: 30,
      node_index: 0,
      children: [{ kind: 'part', primitive: 'box', line: 1, col: 1, node_index: 0 }],
    }]
    expect(resolveOutlinePath(nodes, 5, 20)).toEqual([])
  })
})

describe('collectNodeIndices / outlineKeyPath', () => {
  it('选中节点收集自身子树下标（去重，布尔块共享同一块下标）', () => {
    const [system] = INDEXED
    expect(collectNodeIndices(system!)).toEqual([0, 1])
    // 布尔分组：组与其下两个零件共享块下标 0 → 去重后只有一个
    const assembly = (system as { children: DesignOutlineNode[] }).children[0]!
    const group = (assembly as { children: DesignOutlineNode[] }).children[0]!
    expect(collectNodeIndices(group)).toEqual([0])
  })

  it('v4 旧快照无 node_index：收集结果为空（静默降级）', () => {
    expect(collectNodeIndices(OUTLINE[0]!)).toEqual([])
  })

  it('key 路径与 outlineToTree 口径一致（末项为选中节点）', () => {
    const path = resolveOutlinePath(INDEXED, 14, 20)
    expect(outlineKeyPath(INDEXED, path, 20)).toEqual([
      'design-20-0',
      'design-20-0-0',
      'design-20-0-0-0',
      'design-20-0-0-0-0',
    ])
  })

  it('空路径返回空 key 列表', () => {
    expect(outlineKeyPath(INDEXED, [], 20)).toEqual([])
  })
})

describe('collectHiddenNodeIndices（需求 0193 C1：勾选显隐下钻）', () => {
  it('取消勾选组件：子树全部 node_index 进入隐藏集合', () => {
    // 取消勾选 chassis（design-20-0-0）：其子树含 box / cyl（共享下标 0）
    const result = collectHiddenNodeIndices(INDEXED, 20, new Set(['design-20-0-0']))
    expect(result.keys).toEqual(['design-20-0-0'])
    expect(result.indices).toEqual([0])
  })

  it('取消勾选系统根：全部下标隐藏', () => {
    const result = collectHiddenNodeIndices(INDEXED, 20, new Set(['design-20-0']))
    expect(result.indices).toEqual([0, 1])
  })

  it('多 key 合并去重并升序', () => {
    // sphere（design-20-0-1）与 chassis（design-20-0-0，下标 0）→ 去重后 [0, 1]
    const result = collectHiddenNodeIndices(
      INDEXED, 20, new Set(['design-20-0-0', 'design-20-0-1']),
    )
    expect(result.indices).toEqual([0, 1])
    expect(result.keys).toHaveLength(2)
  })

  it('取消勾选父节点后不再下探子树（子 key 不重复命中）', () => {
    // 取消系统根 + 其下 chassis：只收一次 keys（根已覆盖）
    const result = collectHiddenNodeIndices(
      INDEXED, 20, new Set(['design-20-0', 'design-20-0-0']),
    )
    expect(result.keys).toEqual(['design-20-0'])
    expect(result.indices).toEqual([0, 1])
  })

  it('空集合 / 未知 key：隐藏为空', () => {
    expect(collectHiddenNodeIndices(INDEXED, 20, new Set())).toEqual({ indices: [], keys: [] })
    expect(collectHiddenNodeIndices(INDEXED, 20, new Set(['nope']))).toEqual({ indices: [], keys: [] })
  })

  it('v4 旧快照无 node_index：收集为空（与高亮同一静默降级口径）', () => {
    const result = collectHiddenNodeIndices(OUTLINE, 20, new Set(['design-20-0']))
    expect(result.keys).toEqual(['design-20-0'])
    expect(result.indices).toEqual([])
  })

  it('取消勾选设计根节点：整份设计全部下标隐藏（需求 0193 修复）', () => {
    // walk 只遍历子层，根 key 必须单独判；旧实现下这一步返回空 = 点了没反应
    const result = collectHiddenNodeIndices(INDEXED, 20, new Set(['design-20']))
    expect(result.keys).toEqual(['design-20'])
    expect(result.indices).toEqual([0, 1])
  })

  it('最小 key 集：父级在集合中时子级 key 不重复命中', () => {
    const result = collectHiddenNodeIndices(INDEXED, 20, new Set(['design-20-0', 'design-20-0-0']))
    expect(result.keys).toEqual(['design-20-0'])
    expect(result.indices).toEqual([0, 1])
  })
})

describe('visibleTreeKeys（侧栏滚动静默修复：只滚已渲染的行）', () => {
  it('根未展开：只有根一行', () => {
    expect([...visibleTreeKeys(INDEXED, 20, new Set())]).toEqual(['design-20'])
  })

  // INDEXED 形态：根下一层 = rover(design-20-0)；
  // rover 下 = chassis(design-20-0-0) / sphere(design-20-0-1)；
  // chassis 下 = 分组(design-20-0-0-0)；分组下 = box / cyl。
  it('根展开：其直接子节点可见（rover），孙层仍不可见', () => {
    const visible = visibleTreeKeys(INDEXED, 20, new Set(['design-20']))
    expect([...visible].sort()).toEqual(['design-20', 'design-20-0'])
    expect(visible.has('design-20-0-0')).toBe(false)
  })

  it('逐层展开：每层按前序展开该层已展开节点的子行', () => {
    const visible = visibleTreeKeys(INDEXED, 20, new Set([
      'design-20', 'design-20-0', 'design-20-0-0',
    ]))
    // chassis 已展开 → 其下分组可见；分组的 box / cyl 仍未展开
    expect([...visible].sort()).toEqual([
      'design-20', 'design-20-0', 'design-20-0-0', 'design-20-0-0-0', 'design-20-0-1',
    ].sort())
  })

  it('未展开的子树不进入可见集合（scrollTo 前据此预判，避免撞虚拟列表重试上限）', () => {
    const visible = visibleTreeKeys(INDEXED, 20, new Set(['design-20']))
    expect(visible.has('design-20-0-0-0')).toBe(false)
  })

  it('展开到分组层：分组下的零件可见；零件本身再放进展开集合也不产生子行', () => {
    const visible = visibleTreeKeys(INDEXED, 20, new Set([
      'design-20', 'design-20-0', 'design-20-0-0', 'design-20-0-0-0',
      // 零件被误放进展开集合：无 children，不得凭空产生子行
      'design-20-0-0-0-0',
    ]))
    expect(visible.has('design-20-0-0-0-0')).toBe(true)
    expect(visible.has('design-20-0-0-0-0-0')).toBe(false)
  })
})

describe('visibleTreeRows（滚动传 index 而非 key：绕开 findIndex 重试路径）', () => {
  // 为什么需要有序列表：scrollTo({ key }) 内部走 data.findIndex，查不到就是 -1，
  // 虚拟列表会逐帧重试 10 次后报 `reach the max limitation`；传 index 直接绕开。
  it('前序顺序与 visibleTreeKeys 同口径', () => {
    const expanded = new Set(['design-20', 'design-20-0', 'design-20-0-0'])
    const rows = visibleTreeRows(INDEXED, 20, expanded)
    expect(new Set(rows)).toEqual(visibleTreeKeys(INDEXED, 20, expanded))
    expect(rows.length).toBe(visibleTreeKeys(INDEXED, 20, expanded).size)
  })

  it('根在前、子行紧随其父（前序而非广度优先）', () => {
    const rows = visibleTreeRows(INDEXED, 20, new Set([
      'design-20', 'design-20-0', 'design-20-0-0',
    ]))
    expect(rows[0]).toBe('design-20')
    expect(rows[1]).toBe('design-20-0')
    // chassis 的子树紧跟 chassis，sphere 在其后
    const chassisAt = rows.indexOf('design-20-0-0')
    const sphereAt = rows.indexOf('design-20-0-1')
    expect(chassisAt).toBeGreaterThan(rows.indexOf('design-20-0'))
    expect(sphereAt).toBeGreaterThan(chassisAt)
  })

  it('未展开时目标不在列表 → indexOf 返回 -1，调用方据此不滚', () => {
    const rows = visibleTreeRows(INDEXED, 20, new Set(['design-20']))
    expect(rows.indexOf('design-20-0-0-0')).toBe(-1)
  })

  it('展开后目标下标可用（滚动参数直接取它）', () => {
    const rows = visibleTreeRows(INDEXED, 20, new Set([
      'design-20', 'design-20-0', 'design-20-0-0', 'design-20-0-0-0',
    ]))
    const index = rows.indexOf('design-20-0-0-0-1')
    expect(index).toBeGreaterThanOrEqual(0)
    expect(rows[index]).toBe('design-20-0-0-0-1')
  })
})
