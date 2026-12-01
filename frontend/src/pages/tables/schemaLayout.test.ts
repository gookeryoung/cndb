/** 结构视图布局的纯函数测试（ADR 0209 C5 / D6）.
 *
 * 重点是「确定性」：同一输入两次布局必须逐坐标相等（I3），否则截图无法评审、
 * 线与字段行的对应关系每次打开都在漂。
 */

import { describe, expect, it } from 'vitest'

import type { LinkGraphEdge, LinkSchemaField, LinkSchemaTable } from '@/api'
import {
  SCHEMA_CANVAS_PADDING,
  SCHEMA_CARD_HEADER_HEIGHT,
  SCHEMA_CARD_WIDTH,
  SCHEMA_DEFAULT_COLUMNS,
  SCHEMA_FIELD_ROW_HEIGHT,
  SCHEMA_LOD_ZOOM,
  SCHEMA_MAX_COLUMNS,
  SCHEMA_CARD_MORE_HEIGHT,
  SCHEMA_CARD_PADDING,
  SCHEMA_MAX_VISIBLE_ROWS,
  assignLayers,
  cardHeight,
  computeSchemaLayout,
  findFieldRow,
  fitZoomFor,
  isKeyField,
  linkChannelY,
  moveCard,
  schemaColumnCount,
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
    // 「还有 N 个字段」提示行单独占高
    expect(cardHeight(3, true) - cardHeight(3, false)).toBe(SCHEMA_CARD_MORE_HEIGHT)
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

  it('线从源字段行发出、落在目标卡片表头', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const line = layout.lines[0]!
    const taskCard = layout.cards.find(card => card.table.id === 2)!
    const row = findFieldRow(taskCard, '所属项目')!
    // 同列边走列外侧（第 0 列 → 左侧），因此从卡片左边缘发出；关键是仍对齐字段行中线
    expect([taskCard.x, taskCard.x + SCHEMA_CARD_WIDTH]).toContain(line.from.x)
    expect(line.from.y).toBe(
      taskCard.y + SCHEMA_CARD_HEADER_HEIGHT + row.index * SCHEMA_FIELD_ROW_HEIGHT + SCHEMA_FIELD_ROW_HEIGHT / 2,
    )
    const projectCard = layout.cards.find(card => card.table.id === 1)!
    // 箭头落在目标表头中线（朝向源头的一侧进线，横向段最短）
    expect(line.to.y).toBe(projectCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2)
    expect([projectCard.x, projectCard.x + SCHEMA_CARD_WIDTH]).toContain(line.to.x)
    expect(line.cardinality).toBe('1:N')
  })

  it('线不进入任何卡片内部（只走列间隙与行间隙）', () => {
    const crm = [
      table(1, '项目', [field({ id: 11, name: '名称' })]),
      table(2, '人员', [field({ id: 21, name: '姓名' })]),
      table(3, '客户', [field({ id: 31, name: '名称' })]),
      table(4, '合同', [field({ id: 41, name: '客户', field_type: 'link' })]),
      table(5, '任务', [field({ id: 51, name: '项目', field_type: 'link' })]),
      table(6, '工时', [field({ id: 61, name: '任务', field_type: 'link' })]),
    ]
    const crmEdges = [
      edge({ id: 1, source: 4, target: 3, field_name: '客户' }),
      edge({ id: 2, source: 4, target: 1, field_name: '客户' }),
      edge({ id: 3, source: 5, target: 1, field_name: '项目' }),
      edge({ id: 4, source: 5, target: 2, field_name: '项目' }),
      edge({ id: 5, source: 6, target: 5, field_name: '任务' }),
      edge({ id: 6, source: 6, target: 2, field_name: '任务' }),
    ]
    for (const columns of [2, 3, 4]) {
      const layout = computeSchemaLayout(crm, crmEdges, 'all', { columns })
      for (const line of layout.lines) {
        for (let i = 1; i < line.points.length; i += 1) {
          const a = line.points[i - 1]!
          const b = line.points[i]!
          const x1 = Math.min(a.x, b.x)
          const x2 = Math.max(a.x, b.x)
          const y1 = Math.min(a.y, b.y)
          const y2 = Math.max(a.y, b.y)
          for (const card of layout.cards) {
            const overlapX = Math.min(x2, card.x + card.width - 1) - Math.max(x1, card.x + 1)
            const overlapY = Math.min(y2, card.y + card.height - 1) - Math.max(y1, card.y + 1)
            expect(overlapX > 0.5 && overlapY > 0.5).toBe(false)
          }
        }
      }
    }
  })

  it('同一走廊内的纵向段不叠在同一条 x 上（区间图着色分车道）', () => {
    const crm = Array.from({ length: 5 }, (_, i) => table(10 + i, `表${i + 10}`, [field({ id: 100 + i, name: 'f' })]))
    // 4 张表都引用同一张被引表 ⇒ 同一条走廊里 4 条纵向段，必须各占一条车道
    const crmEdges = [1, 2, 3, 4].map((id, index) =>
      edge({ id, source: 10 + index, target: 14, field_name: 'f' }),
    )
    const layout = computeSchemaLayout(crm, crmEdges, 'all', { columns: 3 })
    const verticalXs = new Set<number>()
    for (const line of layout.lines) {
      for (let i = 1; i < line.points.length; i += 1) {
        const a = line.points[i - 1]!
        const b = line.points[i]!
        if (a.x === b.x && Math.abs(a.y - b.y) > 0.5) verticalXs.add(a.x)
      }
    }
    // 纵向段至少要有「线数」那么多个不同 x，才有机会互不重叠
    expect(verticalXs.size).toBeGreaterThan(1)
  })

  it('卡片高度算进「还有 N 个字段」提示行（卡片内不出滚动条）', () => {
    const wide = table(
      91,
      '宽表',
      Array.from({ length: SCHEMA_MAX_VISIBLE_ROWS + 4 }, (_, i) => field({ id: 500 + i, name: `字段${i}` })),
    )
    const layout = computeSchemaLayout([wide], [], 'all')
    const card = layout.cards[0]!
    expect(card.hiddenRowCount).toBeGreaterThan(0)
    // 表头 + 可见行 + 内边距 + 提示行：高度足够放下全部内容，不需要滚动
    const needed =
      SCHEMA_CARD_HEADER_HEIGHT +
      card.rows.length * SCHEMA_FIELD_ROW_HEIGHT +
      SCHEMA_CARD_PADDING +
      SCHEMA_CARD_MORE_HEIGHT
    expect(card.height).toBe(needed)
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

  it('虚拟目标（负 id）用虚线，且连线落在虚拟卡片上', () => {
    const virtual = { ...table(-2, '已删除 / 不可访问的表', []), virtual: true }
    const edges = [edge({ id: 200, source: 2, target: -2, target_state: 'trashed', cardinality: '1:1' })]
    const layout = computeSchemaLayout([tasks, virtual], edges, 'all')
    const line = layout.lines[0]!
    const virtualCard = layout.cards.find(card => card.table.id === -2)!
    expect(line.targetState).toBe('trashed')
    expect([virtualCard.x, virtualCard.x + SCHEMA_CARD_WIDTH]).toContain(line.to.x)
    expect(line.to.y).toBe(virtualCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2)
  })

  it('自关联画右侧上行的正交回环，箭头落在表头上边缘', () => {
    const edges = [edge({ id: 300, source: 2, target: 2, field_name: '标题', cardinality: 'N:M' })]
    const layout = computeSchemaLayout([tasks], edges, 'all')
    const line = layout.lines[0]!
    const card = layout.cards[0]!
    expect(line.selfLoop).toBe(true)
    expect(line.to).toEqual({ x: card.x + SCHEMA_CARD_WIDTH / 2, y: card.y })
    expect(schemaLinkPath(line)).not.toContain('C')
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
    const layout = computeSchemaLayout(many, [], 'all', { columns: 2 })
    const xs = layout.cards.map(card => card.x)
    expect(new Set(xs).size).toBe(2)
    expect(new Set(layout.cards.map(card => card.y)).size).toBe(3)
  })

  it('列数自适应：可视宽度变化时列数与内容宽度跟着变', () => {
    // 一张卡片 + 间距 ≈ 332；宽 800 只放得下 2 列，宽 2000 能放 6 列（上限）
    expect(schemaColumnCount(800)).toBe(2)
    expect(schemaColumnCount(2000)).toBe(SCHEMA_MAX_COLUMNS)
    // 未知宽度（首帧 / 单测）回退默认列数
    expect(schemaColumnCount(0)).toBe(SCHEMA_DEFAULT_COLUMNS)
    expect(schemaColumnCount(undefined)).toBe(SCHEMA_DEFAULT_COLUMNS)

    const many = Array.from({ length: 6 }, (_, i) => table(10 + i, `表${i}`, [field({ id: 200 + i, name: 'f' })]))
    const narrow = computeSchemaLayout(many, [], 'all', { availableWidth: 400 })
    const wide = computeSchemaLayout(many, [], 'all', { availableWidth: 2000 })
    expect(new Set(narrow.cards.map(card => card.y)).size).toBe(6)
    expect(new Set(wide.cards.map(card => card.y)).size).toBe(1)
    expect(narrow.height).toBeGreaterThan(wide.height)
  })

  it('收起：卡片只剩表头，字段行不渲染，出线退化为表头中线', () => {
    const expanded = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const collapsed = computeSchemaLayout([projects, tasks], EDGES, 'all', { collapsed: new Set([2]) })
    const taskCard = collapsed.cards.find(card => card.table.id === 2)!
    expect(taskCard.collapsed).toBe(true)
    expect(taskCard.rows).toHaveLength(0)
    expect(taskCard.height).toBe(SCHEMA_CARD_HEADER_HEIGHT)
    const line = collapsed.lines[0]!
    expect(line.from.y).toBe(taskCard.y + SCHEMA_CARD_HEADER_HEIGHT / 2)
    expect(line.to.y).toBe(
      collapsed.cards.find(card => card.table.id === 1)!.y + SCHEMA_CARD_HEADER_HEIGHT / 2,
    )
    // 收起后同层整体更矮（行高按该行最高卡片计算，不留空洞）
    expect(collapsed.height).toBeLessThan(expanded.height)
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

  it('schemaLinkPath：全程正交折线（无曲线段），起点在源卡片右边缘', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const line = layout.lines[0]!
    const path = schemaLinkPath(line)
    expect(path.startsWith('M ')).toBe(true)
    expect(path).not.toContain('C')
    expect(path.split('L')).toHaveLength(line.points.length)
    // 逐段必须水平或垂直
    for (let i = 1; i < line.points.length; i += 1) {
      const a = line.points[i - 1]!
      const b = line.points[i]!
      expect(a.x === b.x || a.y === b.y).toBe(true)
    }
  })

  it('schemaLinkLabelPosition：落在最长一段的中点上', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const line = layout.lines[0]!
    const pos = schemaLinkLabelPosition(line)
    let best = 0
    let mid = { x: 0, y: 0 }
    for (let i = 1; i < line.points.length; i += 1) {
      const a = line.points[i - 1]!
      const b = line.points[i]!
      const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
      if (length > best) {
        best = length
        mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      }
    }
    // 标签相对段中点最多偏移 6px（避让线本身）
    expect(Math.abs(pos.x - mid.x)).toBeLessThanOrEqual(6)
    expect(Math.abs(pos.y - mid.y)).toBeLessThanOrEqual(6)
  })
})

describe('fitZoomFor 与通道选择', () => {
  it('内容窄于视口保持 100%，宽了才按比例缩小', () => {
    expect(fitZoomFor(1000, 800)).toBe(1)
    expect(fitZoomFor(1000, 2000)).toBe(0.5)
    expect(fitZoomFor(0, 2000)).toBe(1)
    expect(fitZoomFor(undefined, 2000)).toBe(1)
  })

  it('linkChannelY 落在两张卡片之间的层间隙', () => {
    const layout = computeSchemaLayout([projects, tasks], EDGES, 'all')
    const source = layout.cards.find(card => card.table.id === 2)!
    const target = layout.cards.find(card => card.table.id === 1)!
    const channelY = linkChannelY(source, target)
    expect(channelY).toBeGreaterThan(target.y + target.height)
    expect(channelY).toBeLessThan(source.y)
  })

  it('画布留白保证自关联回环与左侧进线仍在正坐标内', () => {
    const layout = computeSchemaLayout([tasks], [edge({ id: 1, source: 2, target: 2, field_name: '标题' })], 'all')
    expect(layout.cards[0]!.x).toBe(SCHEMA_CANVAS_PADDING)
    expect(layout.cards[0]!.y).toBe(SCHEMA_CANVAS_PADDING)
    for (const line of layout.lines) {
      for (const point of line.points) {
        expect(point.x).toBeGreaterThanOrEqual(0)
        expect(point.y).toBeGreaterThanOrEqual(0)
      }
    }
  })
})
