/**
 * buildColumns 单元测试 —— Grid 列构建.
 *
 * 覆盖：hidden 字段过滤 / order 排序 / 排序指示（sortOrder 受控）/
 * 过滤图标提示 / 单元格渲染 GridCell / 行内编辑操作列（编辑/保存/取消）。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { Table } from 'antd'
import { buildColumns, rowIndexWidth, type RowInlineOps } from './buildColumns'
import { renderProviders } from '@/test/render-providers'
import { makeField } from '@/test/fixtures'
import type { Field, RowResponse } from '@/api'

const FIELDS: Field[] = [
  makeField({ id: 2, name: '年龄', field_type: 'number', order: 1 }),
  makeField({ id: 1, name: '姓名', field_type: 'text', order: 0, required: true }),
  makeField({ id: 3, name: '隐藏列', field_type: 'text', order: 2, hidden: true }),
]

const ROWS: RowResponse[] = [
  { id: 1, 姓名: '张三', 年龄: 20 },
  { id: 2, 姓名: '李四', 年龄: 25 },
]

/** 在真实 antd Table 中渲染 buildColumns 产物，贴近生产行为 */
function renderGrid(fields: Field[], opts?: {
  sortings?: Array<{ field_name: string; direction: 'asc' | 'desc' }>
  filters?: Array<{ field_name: string; op: string; value?: unknown }>
  inlineOps?: RowInlineOps
  hiddenFieldIds?: ReadonlySet<string>
}) {
  const columns = buildColumns(
    fields, 10,
    opts?.sortings ?? [], opts?.filters ?? [],
    () => { }, () => { },
    undefined,
    opts?.inlineOps,
    { hiddenFieldIds: opts?.hiddenFieldIds },
  )
  return renderProviders(<Table rowKey="id" columns={columns} dataSource={ROWS} pagination={false} />)
}

describe('buildColumns 列构建', () => {
  it('hidden 字段被过滤，其余按 order 升序排列', () => {
    const columns = buildColumns(FIELDS, 10, [], [], () => { }, () => { })
    expect(columns.map(c => c.key)).toEqual(['1', '2'])
  })

  describe('视图级隐藏字段（hiddenFieldIds 黑名单叠加）', () => {
    it('视图隐藏字段不出列，其余字段正常渲染', () => {
      const columns = buildColumns(
        FIELDS, 10, [], [], () => { }, () => { },
        undefined, undefined,
        { hiddenFieldIds: new Set(['1']) },
      )
      // 字段级 hidden 的 id=3 照旧过滤；视图级隐藏 id=1（姓名）
      expect(columns.map(c => c.key)).toEqual(['2'])
    })

    it('字段级 hidden 与视图级 hidden 同时生效（两层互不替代）', () => {
      // 视图隐藏 id=2（年龄）+ 字段级 hidden id=3（隐藏列）→ 仅剩 id=1 姓名
      renderGrid(FIELDS, { hiddenFieldIds: new Set(['2']) })
      const headers = screen.getAllByRole('columnheader')
      expect(headers.filter(h => h.textContent?.includes('姓名'))).toHaveLength(1)
      expect(headers.filter(h => h.textContent?.includes('年龄'))).toHaveLength(0)
      expect(headers.filter(h => h.textContent?.includes('隐藏列'))).toHaveLength(0)
    })

    it('空 Set 与不传 options 行为一致（全部显示，回归保证）', () => {
      const withEmpty = buildColumns(
        FIELDS, 10, [], [], () => { }, () => { },
        undefined, undefined,
        { hiddenFieldIds: new Set() },
      )
      const withoutOptions = buildColumns(FIELDS, 10, [], [], () => { }, () => { })
      expect(withEmpty.map(c => c.key)).toEqual(withoutOptions.map(c => c.key))
    })

    it('视图隐藏字段仍可参与 field_order 位次，取消隐藏后按原位次恢复', () => {
      // field_order 声明 [2,1]（年龄在前），视图隐藏 id=2 → 仅剩姓名；
      // 取消隐藏后 applyFieldOrder 按 field_order 恢复「年龄在前」
      const hiddenCols = buildColumns(
        FIELDS, 10, [], [], () => { }, () => { },
        undefined, undefined,
        { hiddenFieldIds: new Set(['2']), fieldOrder: ['2', '1'] },
      )
      expect(hiddenCols.map(c => c.key)).toEqual(['1'])
      const restoredCols = buildColumns(
        FIELDS, 10, [], [], () => { }, () => { },
        undefined, undefined,
        { fieldOrder: ['2', '1'] },
      )
      expect(restoredCols.map(c => c.key)).toEqual(['2', '1'])
    })
  })

  it('渲染表头：字段名 + 必填星号，且按 order 输出列顺序', () => {
    renderGrid(FIELDS)
    const headers = screen.getAllByRole('columnheader')
    expect(headers[0]).toHaveTextContent('姓名')
    expect(headers[1]).toHaveTextContent('年龄')
    expect(screen.getByText('*')).toBeInTheDocument()
  })

  it('排序规则受控 sortOrder：asc → 升序箭头渲染', () => {
    renderGrid(FIELDS, { sortings: [{ field_name: '年龄', direction: 'asc' }] })
    const headers = screen.getAllByRole('columnheader')
    expect(headers[1]).toHaveTextContent('年龄')
    // buildColumns 为有排序规则的列渲染受控箭头图标（SortAscendingOutlined）
    expect(headers[1].querySelector('.anticon-sort-ascending')).not.toBeNull()
  })

  it('视图过滤规则使表头出现过滤图标', () => {
    renderGrid(FIELDS, { filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })
    // 字段名内层 span 的父级（inline-flex 外层 span）才承载过滤图标
    const header = screen.getByText('姓名').parentElement as HTMLElement
    expect(header.querySelector('.anticon-filter')).not.toBeNull()
  })

  it('单元格经 GridCell 渲染行数据', () => {
    renderGrid(FIELDS)
    expect(screen.getByText('张三')).toBeInTheDocument()
    expect(screen.getByText('20')).toBeInTheDocument()
  })

  it('提供 inlineOps 时追加操作列：普通行显示编辑按钮并回调 onEdit', () => {
    const onEdit = vi.fn()
    const inlineOps: RowInlineOps = {
      getInlineEdit: () => null,
      onEdit, onSave: vi.fn(), onCancel: vi.fn(),
    }
    renderGrid(FIELDS, { inlineOps })

    const editButtons = screen.getAllByTestId('row-edit-btn')
    expect(editButtons).toHaveLength(2)
    fireEvent.click(editButtons[0])
    expect(onEdit).toHaveBeenCalledWith(1)
  })

  it('编辑中的行显示保存/取消按钮并回调对应方法', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()
    const inlineOps: RowInlineOps = {
      getInlineEdit: (record) => record.id === 1
        ? {
          editing: true,
          values: { 姓名: '张三草稿' },
          onFieldChange: () => { }, onFieldCommit: () => { }, onFieldCancel: () => { },
        }
        : null,
      onEdit: vi.fn(), onSave, onCancel,
    }
    renderGrid(FIELDS, { inlineOps })

    // 受控行内编辑：草稿值渲染进 Input（值在 input.value 而非文本节点）
    expect(screen.getByDisplayValue('张三草稿')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('row-save-btn'))
    expect(onSave).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByTestId('row-cancel-btn'))
    expect(onCancel).toHaveBeenCalledWith(1)
    // 未编辑行仍是编辑按钮
    expect(screen.getAllByTestId('row-edit-btn')).toHaveLength(1)
  })

  describe('修改审批中行（isPendingRow 锁定）', () => {
    it('审批中行显示「修改审批中」标识且不提供编辑按钮，普通行不受影响', () => {
      const onEdit = vi.fn()
      const inlineOps: RowInlineOps = {
        getInlineEdit: () => null,
        onEdit, onSave: vi.fn(), onCancel: vi.fn(),
        isPendingRow: (record) => record.id === 1,
      }
      renderGrid(FIELDS, { inlineOps })

      // 行 1 锁定：修改审批中 Tag；行 2 正常：编辑按钮
      expect(screen.getAllByTestId('row-pending-tag')).toHaveLength(1)
      expect(screen.getAllByTestId('row-edit-btn')).toHaveLength(1)
      expect(screen.getByText('修改审批中')).toBeInTheDocument()
    })

    it('不提供 isPendingRow 时行为与原先一致（回归保证）', () => {
      const inlineOps: RowInlineOps = {
        getInlineEdit: () => null,
        onEdit: vi.fn(), onSave: vi.fn(), onCancel: vi.fn(),
      }
      renderGrid(FIELDS, { inlineOps })
      expect(screen.queryByTestId('row-pending-tag')).toBeNull()
      expect(screen.getAllByTestId('row-edit-btn')).toHaveLength(2)
    })
  })

  describe('表头状态标识（必填/唯一/关联/引用）', () => {
    it('必填字段表头显示红星号', () => {
      const requiredFields: Field[] = [makeField({ id: 1, name: '必填字段', field_type: 'text', required: true })]
      renderGrid(requiredFields)
      expect(screen.getByTestId('header-flag-required')).toBeInTheDocument()
    })

    it('唯一字段表头显示金橙 KeyOutlined 图标', () => {
      const uniqueFields: Field[] = [makeField({ id: 1, name: '唯一字段', field_type: 'text', is_unique: true })]
      renderGrid(uniqueFields)
      expect(screen.getByTestId('header-flag-唯一')).toBeInTheDocument()
      const icon = document.querySelector('.anticon-key')
      expect(icon).not.toBeNull()
    })

    it('关联字段表头显示品红 LinkOutlined 图标', () => {
      const linkFields: Field[] = [makeField({ id: 1, name: '客户', field_type: 'link' })]
      renderGrid(linkFields)
      expect(screen.getByTestId('header-flag-关联')).toBeInTheDocument()
      const icon = document.querySelector('.anticon-link')
      expect(icon).not.toBeNull()
    })

    it('引用字段表头显示紫 BulbOutlined 图标', () => {
      const lookupFields: Field[] = [makeField({ id: 1, name: '客户名称', field_type: 'lookup' })]
      renderGrid(lookupFields)
      expect(screen.getByTestId('header-flag-引用')).toBeInTheDocument()
      const icon = document.querySelector('.anticon-bulb')
      expect(icon).not.toBeNull()
    })

    it('普通字段（非必填/唯一/关联/引用）不渲染任何标识', () => {
      const plainFields: Field[] = [makeField({ id: 1, name: '普通字段', field_type: 'number' })]
      renderGrid(plainFields)
      expect(screen.queryByTestId('header-flag-required')).toBeNull()
      expect(screen.queryByTestId('header-flag-唯一')).toBeNull()
      expect(screen.queryByTestId('header-flag-关联')).toBeNull()
      expect(screen.queryByTestId('header-flag-引用')).toBeNull()
    })
  })

describe('buildColumns 窄屏固定首列', () => {
  it('pinFirstColumn 时首个数据列 fixed=left，其余列不受影响', () => {
    const cols = buildColumns(
      FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined,
      { pinFirstColumn: true },
    )
    expect(cols[0]?.fixed).toBe('left')
    expect(cols[1]?.fixed).toBeUndefined()
  })

  it('默认（桌面）不加 fixed，避免无谓的粘性列层叠', () => {
    const cols = buildColumns(FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined, {})
    expect(cols[0]?.fixed).toBeUndefined()
  })

  it('pinFirstColumn 与行内编辑操作列共存时，仅首个数据列固定', () => {
    const inlineOps = {
      getInlineEdit: () => null,
      onSave: async () => { },
      onCancel: () => { },
      onEdit: () => { },
      isPendingRow: () => false,
    } as unknown as RowInlineOps
    const cols = buildColumns(
      FIELDS, 10, [], [], () => { }, () => { }, undefined, inlineOps,
      { pinFirstColumn: true },
    )
    expect(cols[0]?.fixed).toBe('left')
    expect(cols[cols.length - 1]?.key).toBe('__row_ops__')
    expect(cols[cols.length - 1]?.fixed).toBeUndefined()
  })
})

describe('buildColumns 序号列', () => {
  it('showRowIndex 时首列为「序号」，按分页 offset 续号', () => {
    const cols = buildColumns(
      FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined,
      { showRowIndex: true, rowIndexBase: 0, rowIndexTotal: 2 },
    )
    const indexCol = cols[0] as any
    expect(indexCol.key).toBe('__row_index__')
    expect(indexCol.title).toBe('序号')
    expect(indexCol.align).toBe('center')

    // 第一页：1、2
    expect(indexCol.render(null, ROWS[0], 0).props.children).toBe(1)
    expect(indexCol.render(null, ROWS[1], 1).props.children).toBe(2)

    // 第二页（offset=2）：3、4
    const page2 = buildColumns(
      FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined,
      { showRowIndex: true, rowIndexBase: 2, rowIndexTotal: 4 },
    ) as any
    expect(page2[0].render(null, ROWS[0], 0).props.children).toBe(3)
    expect(page2[0].render(null, ROWS[1], 1).props.children).toBe(4)
  })

  it('新增行（草稿）序号显示为「—」，不参与编号', () => {
    const cols = buildColumns(
      FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined,
      { showRowIndex: true, rowIndexBase: 0, rowIndexTotal: 2, newRowKey: '__new__' },
    ) as any
    const draft = cols[0].render(null, { id: '__new__' }, 0)
    expect(draft.props.children).toBe('—')
    expect(draft.props.className).toContain('cn-row-index-new')
  })

  it('列宽随最大行号位数自适应：1 位 52px / 3 位 55px / 5 位 73px', () => {
    expect(rowIndexWidth(5)).toBe(52)
    expect(rowIndexWidth(150)).toBe(55)
    expect(rowIndexWidth(12345)).toBe(73)
    // 上限保护
    expect(rowIndexWidth(123456789012)).toBeLessThanOrEqual(88)
  })

  it('默认不展示序号列（保持既有表格形态）', () => {
    const cols = buildColumns(FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined, {})
    expect(cols.some(c => c.key === '__row_index__')).toBe(false)
  })

  describe('auto 模式：字段里已有行号列时让位（需求 0263 / C6）', () => {
    /** 文件自带「序号」字段的表 */
    const fieldWithRowIndex: Field[] = [
      makeField({ id: 1, name: '序号', field_type: 'number', order: 0 }),
      makeField({ id: 2, name: '姓名', field_type: 'text', order: 1 }),
    ]

    const build = (fields: Field[], showRowIndex: boolean | 'auto' | 'always' | 'never', extra = {}) =>
      buildColumns(fields, 10, [], [], () => { }, () => { }, undefined, undefined,
        { showRowIndex, rowIndexBase: 0, rowIndexTotal: 2, ...extra })

    it('auto + 已有「序号」字段 → 不渲染合成列', () => {
      const cols = build(fieldWithRowIndex, 'auto')
      expect(cols.map(c => c.key)).toEqual(['1', '2'])
    })

    it('auto + 「行号」/「No.」同样让位（名称归一）', () => {
      for (const name of ['行号', ' No. ', '序号：']) {
        const cols = build(
          [makeField({ id: 1, name, field_type: 'number', order: 0 }), makeField({ id: 2, name: '姓名', field_type: 'text', order: 1 })],
          'auto',
        )
        expect(cols.some(c => c.key === '__row_index__')).toBe(false)
      }
    })

    it('auto + 无行号列字段 → 照常渲染合成列', () => {
      const cols = build(FIELDS, 'auto')
      expect(cols[0]?.key).toBe('__row_index__')
    })

    it('always 覆盖 auto：即使已有序号字段也渲染合成列', () => {
      const cols = build(fieldWithRowIndex, 'always')
      expect(cols[0]?.key).toBe('__row_index__')
    })

    it('never 即使无行号字段也不渲染合成列', () => {
      const cols = build(FIELDS, 'never')
      expect(cols.some(c => c.key === '__row_index__')).toBe(false)
    })

    it('序号字段被视图隐藏时合成列回来（不再重复，也不丢行号）', () => {
      const cols = build(fieldWithRowIndex, 'auto', { hiddenFieldIds: new Set(['1']) })
      expect(cols[0]?.key).toBe('__row_index__')
    })

    it('字段级 hidden 的序号字段不触发让位', () => {
      const cols = build(
        [makeField({ id: 1, name: '序号', field_type: 'number', order: 0, hidden: true }), makeField({ id: 2, name: '姓名', field_type: 'text', order: 1 })],
        'auto',
      )
      expect(cols[0]?.key).toBe('__row_index__')
    })

    it('业务序号（项目序号）不触发让位 —— 只在整名命中白名单时才让位', () => {
      const cols = build(
        [makeField({ id: 1, name: '项目序号', field_type: 'text', order: 0 }), makeField({ id: 2, name: '姓名', field_type: 'text', order: 1 })],
        'auto',
      )
      expect(cols[0]?.key).toBe('__row_index__')
    })
  })

  it('窄屏固定首列时仅序号列固定（保留充足横滑窗口）', () => {
    const cols = buildColumns(
      FIELDS, 10, [], [], () => { }, () => { }, undefined, undefined,
      { showRowIndex: true, rowIndexBase: 0, rowIndexTotal: 2, pinFirstColumn: true },
    )
    expect(cols[0]?.fixed).toBe('left')       // 序号（行标识）
    expect(cols[1]?.fixed).toBeUndefined()    // 首个字段列不固定
  })
})
})
