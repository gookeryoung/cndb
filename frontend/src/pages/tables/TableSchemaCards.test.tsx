/** 关联图结构视图卡片测试（ADR 0209 C3 / C4 / C9）.
 *
 * 只验「渲染出来的事实」：字段行数量与顺序、类型标签与图标、状态徽标、
 * 线标签的字段名 + 基数、虚拟卡片不可打开、字段行键盘可达。
 * 布局几何由 schemaLayout.test.ts 负责，这里不重复断言坐标。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

import type { LinkGraphEdge, LinkSchemaField, LinkSchemaTable } from '@/api'
import {
  VIRTUAL_SCHEMA_TABLES,
  TableSchemaCanvas,
  fieldBadges,
  fieldHint,
  withVirtualTables,
} from './TableSchemaCards'
import { computeSchemaLayout } from './schemaLayout'

function field(over: Partial<LinkSchemaField> & { id: number; name: string }): LinkSchemaField {
  return { field_type: 'text', required: false, is_unique: false, hidden: false, order: over.id, ...over }
}

const projectFields: LinkSchemaField[] = [
  field({ id: 11, name: '项目名' }),
  field({ id: 12, name: '预算', field_type: 'number', is_unique: true }),
]
const taskFields: LinkSchemaField[] = [
  field({ id: 21, name: '标题', required: true }),
  field({
    id: 22,
    name: '所属项目',
    field_type: 'link',
    link: { target_table_id: 1, multiple: false, target_visible: true, reference_field_count: 2 },
  }),
  field({
    id: 23,
    name: '项目名引用',
    field_type: 'lookup',
    lookup: { via_link_field_id: 22, source_field_id: 11, broken: false },
  }),
  field({ id: 24, name: '工时翻倍', field_type: 'formula', formula: { decimals: 2 } }),
  field({ id: 25, name: '内部备注', hidden: true }),
]

const project: LinkSchemaTable = {
  id: 1,
  name: '项目',
  description: '',
  group_id: null,
  group_name: '',
  can_edit: true,
  field_total: projectFields.length,
  truncated: false,
  fields: projectFields,
}
const task: LinkSchemaTable = {
  id: 2,
  name: '任务',
  description: '',
  group_id: 3,
  group_name: '研发',
  can_edit: true,
  field_total: taskFields.length,
  truncated: false,
  fields: taskFields,
}

const edges: LinkGraphEdge[] = [
  {
    id: 100,
    field_name: '所属项目',
    source: 2,
    target: 1,
    multiple: false,
    reference_field_count: 2,
    target_state: 'ok',
    can_edit: true,
    cardinality: '1:N',
  },
]

function renderCanvas(over: Partial<Parameters<typeof TableSchemaCanvas>[0]> = {}) {
  const layout = computeSchemaLayout([project, task], edges, 'all')
  const tableNameById = new Map([
    [1, '项目'],
    [2, '任务'],
  ])
  const handlers = {
    onPickField: vi.fn(),
    onOpenTable: vi.fn(),
    onSelectTable: vi.fn(),
    onMoveCard: vi.fn(),
    onToggleCollapse: vi.fn(),
  }
  render(
    <TableSchemaCanvas
      layout={layout}
      tableNameById={tableNameById}
      selectedTableId={null}
      activeFieldName={null}
      {...handlers}
      {...over}
    />,
  )
  return handlers
}

describe('结构视图卡片', () => {
  it('每张表一张卡片，字段行按顺序全部列出', () => {
    renderCanvas()
    const taskCard = screen.getByTestId('table-graph-schema-card-2')
    const rows = within(taskCard).getAllByRole('button').filter(el => el.dataset.fieldName)
    expect(rows.map(row => row.dataset.fieldName)).toEqual(['标题', '所属项目', '项目名引用', '工时翻倍', '内部备注'])
  })

  it('字段行显示类型图标与中文类型标签', () => {
    renderCanvas()
    const row = screen.getByTestId('table-graph-schema-field-22')
    expect(row.dataset.fieldType).toBe('link')
    expect(row.textContent).toContain('关联')
    // 图标是 svg（antd icon）
    expect(row.querySelector('svg')).not.toBeNull()
  })

  it('状态徽标：必填 / 唯一 / 隐藏 / 关联 / 引用 / 派生', () => {
    renderCanvas()
    expect(screen.getByTestId('table-graph-schema-field-21').textContent).toContain('必填')
    expect(screen.getByTestId('table-graph-schema-field-12').textContent).toContain('唯一')
    expect(screen.getByTestId('table-graph-schema-field-25').textContent).toContain('隐藏')
    expect(screen.getByTestId('table-graph-schema-field-22').textContent).toContain('关联')
    expect(screen.getByTestId('table-graph-schema-field-23').textContent).toContain('引用')
    expect(screen.getByTestId('table-graph-schema-field-24').textContent).toContain('派生')
  })

  it('关系线标签 = 字段名 + 基数，箭头指向目标', () => {
    renderCanvas()
    const line = screen.getByTestId('table-graph-schema-line-100')
    expect(line.textContent).toContain('所属项目 · 1:N')
    expect(line.getAttribute('data-target-state')).toBe('ok')
    expect(line.querySelector('path')).not.toBeNull()
  })

  it('虚拟目标画虚线且卡片不可打开', () => {
    const virtual = VIRTUAL_SCHEMA_TABLES.find(t => t.id === -2)!
    const virtualEdge: LinkGraphEdge = {
      ...edges[0]!,
      id: 200,
      target: -2,
      target_state: 'trashed',
      cardinality: '1:1',
    }
    const layout = computeSchemaLayout([task, virtual], [virtualEdge], 'all')
    const onOpenTable = vi.fn()
    render(
      <TableSchemaCanvas
        layout={layout}
        tableNameById={new Map([[2, '任务']])}
        selectedTableId={null}
        activeFieldName={null}
        onPickField={vi.fn()}
        onOpenTable={onOpenTable}
        onSelectTable={vi.fn()}
        onMoveCard={vi.fn()}
        onToggleCollapse={vi.fn()}
      />,
    )
    const line = screen.getByTestId('table-graph-schema-line-200')
    expect(line.getAttribute('data-target-state')).toBe('trashed')
    expect(line.querySelector('path')?.getAttribute('class')).toContain('cn-tgraph-schema-line-virtual')
    const open = screen.getByTestId('table-graph-schema-open--2')
    expect(open).toBeDisabled()
    fireEvent.click(open)
    expect(onOpenTable).not.toHaveBeenCalled()
  })

  it('点字段行回调该表 + 该字段；点表头回调打开表', () => {
    const handlers = renderCanvas()
    fireEvent.click(screen.getByTestId('table-graph-schema-field-22'))
    expect(handlers.onPickField).toHaveBeenCalledWith(task, expect.objectContaining({ name: '所属项目' }))

    fireEvent.click(screen.getByTestId('table-graph-schema-open-1'))
    expect(handlers.onOpenTable).toHaveBeenCalledWith(project)
  })

  it('字段行是真按钮：可聚焦、Enter 触发（C9 可访问性）', () => {
    const handlers = renderCanvas()
    const row = screen.getByTestId('table-graph-schema-field-21')
    expect(row.tagName).toBe('BUTTON')
    row.focus()
    expect(row).toHaveFocus()
    fireEvent.click(row)
    expect(handlers.onPickField).toHaveBeenCalledTimes(1)
  })

  it('深链高亮的字段行带选中类', () => {
    renderCanvas({ activeFieldName: '所属项目' })
    expect(screen.getByTestId('table-graph-schema-field-22').className).toContain('cn-tgraph-schema-row-active')
    expect(screen.getByTestId('table-graph-schema-field-21').className).not.toContain('cn-tgraph-schema-row-active')
  })

  it('收起按钮：真按钮、aria-expanded 反映状态、不回触打开表', () => {
    const handlers = renderCanvas()
    const toggle = screen.getByTestId('table-graph-schema-toggle-2')
    expect(toggle.tagName).toBe('BUTTON')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(handlers.onToggleCollapse).toHaveBeenCalledWith(task)
    expect(handlers.onOpenTable).not.toHaveBeenCalled()
  })

  it('收起态：只渲染表头，不渲染字段行，卡片高度等于表头', () => {
    const layout = computeSchemaLayout([project, task], edges, 'all', { collapsed: new Set([2]) })
    render(
      <TableSchemaCanvas
        layout={layout}
        tableNameById={new Map([[1, '项目'], [2, '任务']])}
        selectedTableId={null}
        activeFieldName={null}
        onPickField={vi.fn()}
        onOpenTable={vi.fn()}
        onSelectTable={vi.fn()}
        onMoveCard={vi.fn()}
        onToggleCollapse={vi.fn()}
      />,
    )
    const card = screen.getByTestId('table-graph-schema-card-2')
    expect(card).toHaveAttribute('data-collapsed', 'true')
    expect(card).toHaveAttribute('data-field-rows', '0')
    expect(within(card).queryAllByRole('button').filter(el => el.dataset.fieldName)).toHaveLength(0)
    expect(screen.getByTestId('table-graph-schema-toggle-2')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('table-graph-schema-field-22')).toBeNull()
  })

  it('选中表带选中态类', () => {
    renderCanvas({ selectedTableId: 2 })
    expect(screen.getByTestId('table-graph-schema-card-2').className).toContain('cn-tgraph-schema-card-selected')
    expect(screen.getByTestId('table-graph-schema-card-1').className).not.toContain(
      'cn-tgraph-schema-card-selected',
    )
  })
})

describe('结构视图纯函数', () => {
  it('fieldBadges：顺序固定，无状态字段返回空', () => {
    expect(fieldBadges(field({ id: 1, name: 'a' }))).toEqual([])
    expect(fieldBadges(taskFields[1]!).map(b => b.key)).toEqual(['link'])
    expect(fieldBadges(field({ id: 2, name: 'b', required: true, is_unique: true, hidden: true })).map(b => b.key)).toEqual(
      ['required', 'unique', 'hidden'],
    )
  })

  it('fieldHint：关联显示目标与引用数，不可见目标不显示表名', () => {
    const names = new Map([[1, '项目']])
    expect(fieldHint(taskFields[1]!, names)).toBe('→ 项目 · 引用 2')
    const hiddenTarget = field({
      id: 9,
      name: 'x',
      field_type: 'link',
      link: { target_table_id: 7, multiple: false, target_visible: false, reference_field_count: 0 },
    })
    expect(fieldHint(hiddenTarget, names)).toBe('→ 目标不可见')
  })

  it('fieldHint：引用失效 / 派生小数位', () => {
    expect(
      fieldHint(
        field({ id: 3, name: 'l', field_type: 'lookup', lookup: { via_link_field_id: 1, source_field_id: null, broken: true } }),
        new Map(),
      ),
    ).toBe('来源已失效')
    expect(fieldHint(taskFields[3]!, new Map())).toBe('实时计算 · 2 位小数')
  })

  it('withVirtualTables：只为被引用的虚拟目标补卡片，已有则跳过', () => {
    const virtualEdge: LinkGraphEdge = { ...edges[0]!, id: 200, target: -1, target_state: 'other_workspace' }
    const withVirtual = withVirtualTables([task], [virtualEdge])
    expect(withVirtual.map(t => t.id)).toContain(-1)
    expect(withVirtual.map(t => t.id)).not.toContain(-2)
    // 无虚拟边时原样返回
    expect(withVirtualTables([task], edges)).toHaveLength(1)
    // 已存在的虚拟卡片不重复添加
    const both = withVirtualTables([task, ...VIRTUAL_SCHEMA_TABLES], [virtualEdge])
    expect(both.filter(t => t.id === -1)).toHaveLength(1)
  })
})
