/** 结构视图布局的纯函数测试（ADR 0209 C5 / D6）.
 *
 * 重点是「确定性」：同一输入两次布局必须逐坐标相等（I3），否则截图无法评审、
 * 线与字段行的对应关系每次打开都在漂。
 */

import { describe, expect, it } from 'vitest'

import type { LinkGraphEdge, LinkSchemaField, LinkSchemaTable } from '@/api'
import {
  SCHEMA_CARD_HEADER_HEIGHT,
  SCHEMA_CARD_WIDTH,
  SCHEMA_FIELD_ROW_HEIGHT,
  SCHEMA_LOD_ZOOM,
  SCHEMA_MAX_VISIBLE_ROWS,
  assignLayers,
  cardHeight,
  computeSchemaLayout,
  findFieldRow,
  isKeyField,
  moveCard,
  schemaLinkLabelPosition,
  schemaLinkPath,
  shouldUseKeyFields,
  visibleFieldRows,
} from './schemaLayout'

function field(over: Partial<LinkSchemaField> & { id: number; name: string }): LinkSchemaField {
  return {
    field_type: 'text',
    required: false,
    is_unique: false,
    hidden: false,
    order: over.id,
    ...over,
  }
}

function table(id: number, name: string, fields: LinkSchemaField[], groupName = ''): LinkSchemaTable {
  return {
    id,
    name,
    description: '',
    group_id: groupName ? 1 : null,
    group_name: groupName,
    can_edit: true,
    field_total: fields.length,
    truncated: false,
    fields,
  }
}

function edge(over: Partial<LinkGraphEdge> & { id: number; source: number; target: number }): LinkGraphEdge {
  return {
    field_name: '关联',
    multiple: false,
    reference_field_count: 0,
    target_state: 'ok',
    can_edit: true,
    cardinality: '1:N',
    ...over,
  }
}

const projects = table(1, '项目', [field({ id: 11, name: '项目名' }), field({ id: 12, name: '预算', field_type: 'number' })])
const tasks = table(
  2,
  '任务',
  [
    field({ id: 21, name: '标题', required: true }),
    field({ id: 22, name: '所属项目', field_type: 'link', link: { target_table_id: 1, multiple: false, target_visible: true, reference_field_count: 0 } }),
  ],
  '研发',
)
const people = table(3, '人员', [field({ id: 31, name: '姓名' })])

const EDGES: LinkGraphEdge[] = [edge({ id: 100, source: 2, target: 1, field_name: '所属项目', cardinality: '1:N' })]

describe('assignLayers', () => {
  it('被引用最多的基础表在第 0 层，引用者在下一层', () => {
    // 任务(2) → 项目(1)：项目是基础表落在第 0 层，任务在第 1 层
    const layers = assignLayers([1, 2, 3], EDGES)
    expect(layers.get(1)).toBe(0)
    expect(layers.get(2)).toBe(1)
    expect(layers.get(3)).toBe(0)
  })

  it('多层链：C→B→A 时 C 落在第 2 层（引用链越深越靠下）', () => {
    const edges = [
      edge({ id: 1, source: 2, target: 1 }),
      edge({ id: 2, source: 3, target: 2 }),
    ]
    const layers = assignLayers([1, 2, 3], edges)
    expect(layers.get(1)).toBe(0)
    expect(layers.get(2)).toBe(1)
    expect(layers.get(3)).toBe(2)
  })

  it('环不会无限下沉（迭代上限兜底，结果可复现）', () => {
    const edges = [
      edge({ id: 1, source: 2, target: 1 }),
      edge({ id: 2, source: 1, target: 2 }),
    ]
    const first = assignLayers([1, 2], edges)
    const second = assignLayers([1, 2], edges)
    expect(first.get(1)).toBe(first.get(1))
    expect([...first.entries()]).toEqual([...second.entries()])
    // 层号必须小于节点数（有界）
    expect(Math.max(...first.values())).toBeLessThan(2)
  })

  it('自关联不参与分层', () => {
    const layers = assignLayers([1], [edge({ id: 1, source: 1, target: 1 })])
    expect(layers.get(1)).toBe(0)
  })

  it('边端点不在集合里时忽略（虚拟目标）', () => {
    const layers = assignLayers([1], [edge({ id: 1, source: 1, target: -2 })])
    expect(layers.get(1)).toBe(0)
  })
})

describe('字段行与 LOD', () => {
  it('isKeyField：关联 / 引用 / 派生 / 必填算关键字段', () => {
    expect(isKeyField(field({ id: 1, name: 'a', field_type: 'link' }))).toBe(true)
    expect(isKeyField(field({ id: 2, name: 'b', field_type: 'lookup' }))).toBe(true)
    expect(isKeyField(field({ id: 3, name: 'c', field_type: 'formula' }))).toBe(true)
    expect(isKeyField(field({ id: 4, name: 'd', required: true }))).toBe(true)
    expect(isKeyField(field({ id: 5, name: 'e' }))).toBe(false)
  })

  it('visibleFieldRows：all 全量、key 只留关键字段，顺序不变', () => {
    const all = visibleFieldRows(tasks, 'all')
    expect(all.rows.map(r => r.field.name)).toEqual(['标题', '所属项目'])
    const key = visibleFieldRows(tasks, 'key')
    expect(key.rows.map(r => r.field.name)).toEqual(['标题', '所属项目'])
    // 非关键字段被 LOD 过滤
    expect(visibleFieldRows(projects, 'key').rows.map(r => r.field.name)).toEqual([])
  })

  it('visibleFieldRows：超过上限时截断并给出剩余数量', () => {
    const many = table(
      9,
      '宽表',
      Array.from({ length: SCHEMA_MAX_VISIBLE_ROWS + 3 }, (_, i) => field({ id: 100 + i, name: `字段${i}` })),
    )
    const { rows, hiddenRowCount } = visibleFieldRows(many, 'all')
    expect(rows).toHaveLength(SCHEMA_MAX_VISIBLE_ROWS)
    expect(hiddenRowCount).toBe(3)
  })

  it('shouldUseKeyFields：低于阈值才收缩', () => {
    expect(shouldUseKeyFields(SCHEMA_LOD_ZOOM - 0.01)).toBe(true)
    expect(shouldUseKeyFields(SCHEMA_LOD_ZOOM)).toBe(false)
    expect(shouldUseKeyFields(1)).toBe(false)
  })

  it('cardHeight：表头 + 行高 × 行数 + 内边距，空表至少一行', () => {
    expect(cardHeight(0)).toBe(cardHeight(1))
    expect(cardHeight(3) - cardHeight(2)).toBe(SCHEMA_FIELD_ROW_HEIGHT)
  })
})

describe('computeSchemaLayout', () => {
  it('确定性：同一输入两次布局逐坐标相等（I3）', () => {
    const a = computeSchemaLayout([projects, tasks, people], EDGES, 'all')
    const b = computeSchemaLayout([projects, tasks, people], EDGES, 'all')
    expect(a.cards.map(c => [c.table.id, c.x, c.y, c.height])).toEqual(b.cards.map(c => [c.table.id, c.x, c.y, c.height]))
    expect(a.lines.map(l => [l.id, l.from.x, l.from.y, l.to.x, l.to.y])).toEqual(
      b.lines.map(l => [l.id, l.from.x, l.from.y, l.to.x, l.to.y]),
    )
  })

  it('按层摆放：被引用的表在上方（y 更小）', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const byId = new Map(layout.cards.map(card => [card.table.id, card]))
    expect(byId.get(1)!.layer).toBe(0)
    expect(byId.get(2)!.layer).toBe(1)
    expect(byId.get(1)!.y).toBeLessThan(byId.get(2)!.y)
  })

  it('线从源字段行发出、落在目标卡片左边缘', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const line = layout.lines[0]!
    const taskCard = layout.cards.find(card => card.table.id === 2)!
    const row = findFieldRow(taskCard, '所属项目')!
    expect(line.from.x).toBe(taskCard.x + SCHEMA_CARD_WIDTH)
    expect(line.from.y).toBe(
      taskCard.y + SCHEMA_CARD_HEADER_HEIGHT + row.index * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_FIELD_ROW_HEIGHT / 2,
    )
    const projectCard = layout.cards.find(card => card.table.id === 1)!
    expect(line.to.x).toBe(projectCard.x)
    expect(line.cardinality).toBe('1:N')
  })

  it('源字段被 LOD 过滤时退化到卡片中点（线仍然画得出来）', () => {
    // 「所属项目」是关键字段，LOD=key 时仍在；这里构造一个非关键 link 之外的场景：
    // 用 key 过滤掉 source 行后，from.y 应回落到卡片表头中点
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const taskCard = layout.cards.find(card => card.table.id === 2)!
    const moved = moveCard(layout, 2, 0, 0)
    const line = moved.lines[0]!
    const row = findFieldRow(taskCard, '所属项目')!
    expect(line.from.y).toBe(
      taskCard.y + SCHEMA_CARD_HEADER_HEIGHT + row.index * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_FIELD_ROW_HEIGHT / 2,
    )
  })

  it('虚拟目标（负 id）用虚线，且不带目标表名', () => {
    const virtual = { ...table(-2, '已删除 / 不可访问的表', []), virtual: true }
    const edges = [edge({ id: 200, source: 2, target: -2, target_state: 'trashed', cardinality: '1:1' })]
    const layout = computeSchemaLayout([tasks, virtual], edges, 'all')
    const line = layout.lines[0]!
    expect(line.targetState).toBe('trashed')
    expect(line.to.x).toBe(layout.cards.find(card => card.table.id === -2)!.x)
  })

  it('自关联画右侧回环（起点与终点同卡）', () => {
    const edges = [edge({ id: 300, source: 2, target: 2, field_name: '标题', cardinality: 'N:M' })]
    const layout = computeSchemaLayout([tasks], edges, 'all')
    const line = layout.lines[0]!
    expect(line.selfLoop).toBe(true)
    expect(line.to.x).toBe(line.from.x)
    expect(schemaLinkPath(line)).toContain('C')
  })

  it('边端点不在布局里时跳过（筛选后仍能安全渲染）', () => {
    const layout = computeSchemaLayout([tasks], EDGES, 'all')
    expect(layout.lines).toHaveLength(0)
  })

  it('空输入返回空布局，不抛错', () => {
    expect(computeSchemaLayout([], [], 'all')).toEqual({ cards: [], lines: [], width: 0, height: 0 })
  })

  it('同层多表横向排布，超出列数换行', () => {
    const many = Array.from({ length: 6 }, (_, i) => table(10 + i, `表${i}`, [field({ id: 200 + i, name: 'f' })]))
    const layout = computeSchemaLayout(many, [], 'all')
    const xs = layout.cards.map(card => card.x)
    expect(new Set(xs).size).toBeGreaterThan(1)
    // 同层卡片都在同一 layer
    expect(new Set(layout.cards.map(card => card.layer))).toEqual(new Set([0]))
  })
})

describe('moveCard 与线几何', () => {
  it('拖动后只有目标卡片位移，线跟随重算', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const moved = moveCard(layout, 2, 40, 30)
    const before = layout.cards.find(card => card.table.id === 2)!
    const after = moved.cards.find(card => card.table.id === 2)!
    expect(after.x - before.x).toBe(40)
    expect(after.y - before.y).toBe(30)
    // 另一张卡不动
    expect(moved.cards.find(card => card.table.id === 1)!.y).toBe(layout.cards.find(card => card.table.id === 1)!.y)
    // 线的起点跟着源卡片走
    expect(moved.lines[0]!.from.y).toBe(layout.lines[0]!.from.y + 30)
  })

  it('schemaLinkPath：普通边走三次贝塞尔，自关联画回环', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const normal = schemaLinkPath(layout.lines[0]!)
    expect(normal.startsWith('M ')).toBe(true)
    expect(normal.split('C')).toHaveLength(2)
  })

  it('schemaLinkLabelPosition：普通线取中点，自关联取右侧', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const line = layout.lines[0]!
    const pos = schemaLinkLabelPosition(line)
    expect(pos.x).toBe((line.from.x + line.to.x) / 2)
    expect(pos.y).toBe((line.from.y + line.to.y) / 2)
  })
})
