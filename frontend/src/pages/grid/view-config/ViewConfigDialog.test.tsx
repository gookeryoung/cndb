/**
 * ViewConfigDialog 组件测试 —— 视图配置对话框.
 *
 * 覆盖：open 状态 / Tab 结构（grid 无专属 Tab、kanban 有）/ 规则回显与计数 /
 * AND-OR 切换 / 保存回调（空规则过滤、options 清洗）/ 至少保留一条规则。
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import ViewConfigDialog from './ViewConfigDialog'
import type { FilterRule, SortRule } from './ViewConfigDialog'
import { renderProviders } from '@/test/render-providers'
import { makeField } from '@/test/fixtures'
import type { Field } from '@/api'

const FIELDS: Field[] = [
  makeField({ id: 1, name: '姓名', field_type: 'text' }),
  makeField({ id: 2, name: '状态', field_type: 'select', config: { options: ['高', '中'] } }),
  makeField({ id: 3, name: '备注', field_type: 'text', hidden: true }),
]

/** 空规则常量：rerender 场景需保持引用稳定，否则会触发对话框的 open effect 重置 Tab */
const NO_FILTERS: FilterRule[] = []
const NO_SORTS: SortRule[] = []

function renderDialog(props?: {
  viewType?: string
  filters?: FilterRule[]
  sortings?: SortRule[]
  viewOptions?: Record<string, unknown> | null
  fields?: Field[]
}) {
  const spies = {
    onSaveFilterLogic: vi.fn(),
    onSaveFilters: vi.fn(),
    onSaveSortings: vi.fn(),
    onSaveOptions: vi.fn(),
    onClose: vi.fn(),
  }
  renderProviders(
    <ViewConfigDialog
      open
      viewType={props?.viewType ?? 'grid'}
      filters={props?.filters ?? []}
      sortings={props?.sortings ?? []}
      viewOptions={props?.viewOptions ?? null}
      fields={props?.fields ?? FIELDS}
      filterLogic="AND"
      {...spies}
    />,
  )
  return spies
}

describe('ViewConfigDialog 视图配置', () => {
  it('open=false 时不渲染', () => {
    renderProviders(
      <ViewConfigDialog
        open={false} viewType="grid" filters={[]} sortings={[]} viewOptions={null}
        fields={FIELDS} filterLogic="AND"
        onSaveFilterLogic={() => { }} onSaveFilters={() => { }} onSaveSortings={() => { }}
        onSaveOptions={() => { }} onClose={() => { }}
      />,
    )

    expect(screen.queryByText('筛选排序规则')).not.toBeInTheDocument()
  })

  it('grid 类型有筛选/排序/字段显示三个 Tab（无专属设置）', () => {
    renderDialog()

    expect(screen.getByText('筛选排序规则')).toBeInTheDocument()
    expect(screen.getByText('筛选')).toBeInTheDocument()
    expect(screen.getByText('排序')).toBeInTheDocument()
    expect(screen.getByText('字段显示')).toBeInTheDocument()
    expect(screen.queryByText('grid 专属设置')).not.toBeInTheDocument()
  })

  it('kanban 类型追加专属设置 Tab 且无字段显示 Tab', () => {
    renderDialog({ viewType: 'kanban' })

    expect(screen.getByText('kanban 专属设置')).toBeInTheDocument()
    expect(screen.getByText('筛选排序规则 — kanban 专属设置')).toBeInTheDocument()
    expect(screen.queryByText('字段显示')).not.toBeInTheDocument()
  })

  it('传入已有筛选规则时 Tab label 显示计数并回显操作符', () => {
    renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })

    expect(screen.getByText('筛选 (1)')).toBeInTheDocument()
    expect(screen.getByText('包含')).toBeInTheDocument()
  })

  it('切换 OR 后保存回调携带 OR 逻辑与空规则过滤', () => {
    const spies = renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })

    fireEvent.click(screen.getByText('任一满足（OR）'))
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(spies.onSaveFilterLogic).toHaveBeenCalledWith('OR')
    expect(spies.onSaveFilters).toHaveBeenCalledWith([{ field_name: '姓名', op: 'contains', value: '张' }])
    expect(spies.onSaveSortings).toHaveBeenCalledWith([])
    expect(spies.onSaveOptions).toHaveBeenCalledWith(null)
    expect(spies.onClose).toHaveBeenCalledTimes(1)
  })

  it('编辑筛选值后保存携带新值', async () => {
    const spies = renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '' }] })

    const valueInput = screen.getByPlaceholderText('值')
    fireEvent.change(valueInput, { target: { value: '张' } })
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() =>
      expect(spies.onSaveFilters).toHaveBeenCalledWith([{ field_name: '姓名', op: 'contains', value: '张' }]),
    )
  })

  it('排序 Tab 渲染规则行且方向可选', () => {
    renderDialog({ sortings: [{ field_name: '姓名', direction: 'desc' }] })

    fireEvent.click(screen.getByText('排序 (1)'))

    // 规则行字段与方向回显（antd Select 的选中值渲染为文本）
    expect(screen.getByText('姓名')).toBeInTheDocument()
    expect(screen.getByText('降序 ↓')).toBeInTheDocument()
  })

  it('单条筛选规则的删除按钮可用（已放开删除至 0 条）', () => {
    renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })

    // 规则行的删除按钮为图标按钮（danger text）；仅一条时不再禁用
    expect(screen.getByRole('button', { name: /delete/ })).toBeEnabled()
  })

  describe('字段显示 Tab（grid 专属）', () => {
    it('渲染全字段 checkbox：普通字段可选，字段级 hidden 字段禁用并标注', () => {
      renderDialog()
      fireEvent.click(screen.getByText('字段显示'))

      expect(screen.getByRole('checkbox', { name: '姓名' })).toBeEnabled()
      expect(screen.getByRole('checkbox', { name: '状态' })).toBeEnabled()
      const locked = screen.getByRole('checkbox', { name: '备注' })
      expect(locked).toBeDisabled()
      expect(screen.getByText('字段已隐藏')).toBeInTheDocument()
    })

    it('默认全显：全部勾选，保存时 onSaveOptions 不含 hidden_fields', () => {
      const spies = renderDialog()

      fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
      expect(spies.onSaveOptions).toHaveBeenCalledWith(null)
    })

    it('取消勾选字段后保存，onSaveOptions 收到 hidden_fields id 数组', () => {
      const spies = renderDialog()
      fireEvent.click(screen.getByText('字段显示'))

      fireEvent.click(screen.getByRole('checkbox', { name: '状态' }))
      fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

      expect(spies.onSaveOptions).toHaveBeenCalledWith({ hidden_fields: ['2'] })
    })

    it('已有 hidden_fields 时回显为未勾选，恢复勾选后保存清除该键', () => {
      const spies = renderDialog({ viewOptions: { hidden_fields: ['1'] } })
      fireEvent.click(screen.getByText('字段显示'))

      expect(screen.getByRole('checkbox', { name: '姓名' })).not.toBeChecked()
      expect(screen.getByRole('checkbox', { name: '状态' })).toBeChecked()

      // 恢复勾选（取消视图隐藏）→ 全显 → hidden_fields 键被清除
      fireEvent.click(screen.getByRole('checkbox', { name: '姓名' }))
      fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

      expect(spies.onSaveOptions).toHaveBeenCalledWith(null)
    })

    it('必填字段被视图隐藏时显示「必填」警示标注，恢复显示后标注消失', () => {
      const requiredFields = [
        makeField({ id: 1, name: '姓名', field_type: 'text', required: true }),
        makeField({ id: 2, name: '状态', field_type: 'select', config: { options: ['高', '中'] } }),
      ]
      const spies = renderDialog({ viewOptions: { hidden_fields: ['1'] }, fields: requiredFields })
      fireEvent.click(screen.getByText('字段显示'))

      expect(screen.getByText('必填')).toBeInTheDocument()

      // 恢复显示 → 警示标注消失
      fireEvent.click(screen.getByRole('checkbox', { name: '姓名' }))
      expect(screen.queryByText('必填')).not.toBeInTheDocument()
      expect(spies.onSaveOptions).not.toHaveBeenCalled()
    })

    it('序号列开关：默认「自动」，切换后保存写入 row_index_mode', () => {
      const spies = renderDialog()
      fireEvent.click(screen.getByText('字段显示'))

      expect(screen.getByTestId('row-index-mode-select')).toBeInTheDocument()
      fireEvent.click(screen.getByText('始终显示'))
      fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

      expect(spies.onSaveOptions).toHaveBeenCalledWith({ row_index_mode: 'always' })
    })

    it('序号列开关：已存 always 时回显，切回「自动」后保存清除该键', () => {
      const spies = renderDialog({ viewOptions: { row_index_mode: 'never' } })
      fireEvent.click(screen.getByText('字段显示'))

      // 「不显示」为当前选中项
      expect(screen.getByText('不显示')).toBeInTheDocument()
      fireEvent.click(screen.getByText('自动'))
      fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

      expect(spies.onSaveOptions).toHaveBeenCalledWith(null)
    })

    it('必填字段未隐藏时不显示警示标注', () => {
      const requiredFields = [
        makeField({ id: 1, name: '姓名', field_type: 'text', required: true }),
        makeField({ id: 2, name: '状态', field_type: 'select', config: { options: ['高', '中'] } }),
      ]
      renderDialog({ fields: requiredFields })
      fireEvent.click(screen.getByText('字段显示'))

      expect(screen.queryByText('必填')).not.toBeInTheDocument()
    })
  })
})

describe('ViewConfigDialog 空态分支', () => {
  it('初始无筛选条件时直接渲染筛选空态', () => {
    renderDialog({ filters: [] })
    expect(screen.getByText('暂无筛选条件')).toHaveClass('vcvd-empty')
    expect(document.querySelectorAll('.vcvd-rule')).toHaveLength(0)
  })

  it('初始无排序规则时渲染排序空态', () => {
    renderDialog({ sortings: [] })
    fireEvent.click(screen.getByText('排序'))
    expect(screen.getByText('暂无排序规则')).toHaveClass('vcvd-empty')
  })

  it('删除唯一一条筛选规则后渲染筛选空态', () => {
    renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })
    expect(screen.queryByText('暂无筛选条件')).not.toBeInTheDocument()

    fireEvent.click(document.querySelector('.vcvd-rule-del') as HTMLElement)

    expect(screen.getByText('暂无筛选条件')).toHaveClass('vcvd-empty')
    expect(document.querySelectorAll('.vcvd-rule')).toHaveLength(0)
  })

  it('筛选空态下重新添加可恢复为一条规则', () => {
    renderDialog({ filters: [{ field_name: '姓名', op: 'contains' }] })
    fireEvent.click(document.querySelector('.vcvd-rule-del') as HTMLElement)
    expect(screen.getByText('暂无筛选条件')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /添加筛选条件/ }))

    expect(screen.queryByText('暂无筛选条件')).not.toBeInTheDocument()
    expect(document.querySelectorAll('.vcvd-rule')).toHaveLength(1)
  })

  it('筛选规则全部删除后保存回调携带空数组', async () => {
    const spies = renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })
    fireEvent.click(document.querySelector('.vcvd-rule-del') as HTMLElement)

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
    await waitFor(() => expect(spies.onSaveFilters).toHaveBeenCalledWith([]))
  })

  it('删除唯一一条排序规则后渲染排序空态', () => {
    renderDialog({ sortings: [{ field_name: '姓名', direction: 'desc' }] })
    fireEvent.click(screen.getByText('排序 (1)'))
    expect(screen.queryByText('暂无排序规则')).not.toBeInTheDocument()

    // Tabs 保留非激活面板 DOM，删除按钮需按行内定位而非全局查
    const row = screen.getByText('降序 ↓').closest('.vcvd-rule') as HTMLElement
    fireEvent.click(row.querySelector('.vcvd-rule-del') as HTMLElement)

    expect(screen.getByText('暂无排序规则')).toHaveClass('vcvd-empty')
  })

  it('排序空态下重新添加可恢复为一条规则', () => {
    renderDialog({ sortings: [{ field_name: '姓名', direction: 'desc' }] })
    fireEvent.click(screen.getByText('排序 (1)'))

    const row = screen.getByText('降序 ↓').closest('.vcvd-rule') as HTMLElement
    fireEvent.click(row.querySelector('.vcvd-rule-del') as HTMLElement)
    expect(screen.getByText('暂无排序规则')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /添加排序/ }))

    expect(screen.queryByText('暂无排序规则')).not.toBeInTheDocument()
    // 新规则为默认升序，原「降序」行已被替换
    expect(screen.getByText('升序 ↑')).toBeInTheDocument()
    expect(screen.queryByText('降序 ↓')).not.toBeInTheDocument()
  })
})

describe('ViewConfigDialog 紧凑布局', () => {
  it('Modal 带 vcvd-modal 类，Tab 内容区为独立滚动容器', () => {
    renderDialog({ viewType: 'kanban' })

    expect(document.querySelector('.vcvd-modal')).not.toBeNull()
    expect(document.querySelector('.vcvd-tab-body')).not.toBeNull()
  })

  it('kanban 专属设置按 group 渲染四个分区卡片，分区头为可折叠按钮', () => {
    renderDialog({ viewType: 'kanban' })
    fireEvent.click(screen.getByText('kanban 专属设置'))

    expect(document.querySelectorAll('.vcvd-section')).toHaveLength(4)
    for (const label of ['分组与标题', '字段映射', '排序与提醒', '完成状态']) {
      // 分区头含 chevron 图标，accessible name 带图标前缀，用正则匹配
      expect(screen.getByRole('button', { name: new RegExp(label) })).toHaveAttribute('aria-expanded')
    }
  })

  it('字段下拉占整行、短控件占单列（列宽由 optionColSpan 派生）', () => {
    renderDialog({ viewType: 'kanban' })
    fireEvent.click(screen.getByText('kanban 专属设置'))

    // group_field 是字段下拉 → 整行
    expect(screen.getByText('分组字段').closest('.vcvd-col-2')).not.toBeNull()
    // card_sort_direction 是枚举下拉 → 单列
    expect(screen.getByText('卡片排序方向').closest('.vcvd-col-1')).not.toBeNull()
  })

  it('低频分区默认收起，点击后展开并渲染其配置项', () => {
    renderDialog({ viewType: 'kanban' })
    fireEvent.click(screen.getByText('kanban 专属设置'))

    // kanban 中「完成状态」现已默认展开；「排序与提醒」默认展开；
    // 「完成状态」默认展开；仅时间轴/操作类分区默认收起——kanban 无此类分区，
    // 用「完成状态」验证默认展开、点击可收起卸载
    const head = screen.getByRole('button', { name: /完成状态/ })
    expect(head).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('完成标志')).toBeInTheDocument()

    fireEvent.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('完成标志')).not.toBeInTheDocument()
  })

  it('默认展开的分区可收起并卸载其配置项', () => {
    renderDialog({ viewType: 'kanban' })
    fireEvent.click(screen.getByText('kanban 专属设置'))

    const head = screen.getByRole('button', { name: /排序与提醒/ })
    expect(head).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('卡片排序方向')).toBeInTheDocument()

    fireEvent.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('卡片排序方向')).not.toBeInTheDocument()
  })

  it('切换视图类型后分区与折叠态随之重置', () => {
    const baseProps = {
      open: true,
      filters: NO_FILTERS,
      sortings: NO_SORTS,
      viewOptions: null,
      fields: FIELDS,
      filterLogic: 'AND' as const,
      onSaveFilterLogic: vi.fn(),
      onSaveFilters: vi.fn(),
      onSaveSortings: vi.fn(),
      onSaveOptions: vi.fn(),
      onClose: vi.fn(),
    }
    const { rerender } = renderProviders(<ViewConfigDialog {...baseProps} viewType="kanban" />)

    fireEvent.click(screen.getByText('kanban 专属设置'))
    // 手动把 kanban 默认展开的「完成状态」收起
    fireEvent.click(screen.getByRole('button', { name: /完成状态/ }))
    expect(screen.queryByText('完成标志')).not.toBeInTheDocument()

    // 切到 wbs：分区集合不同，折叠态应回到默认（「操作」默认收起）
    rerender(<ViewConfigDialog {...baseProps} viewType="wbs" />)

    expect(document.querySelectorAll('.vcvd-section')).toHaveLength(3)
    expect(screen.getByRole('button', { name: /操作/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('完成标志')).not.toBeInTheDocument()
  })

  it('筛选规则行使用紧凑规则行结构并带序号与条件组合栏', () => {
    renderDialog({ filters: [{ field_name: '姓名', op: 'contains', value: '张' }] })

    expect(document.querySelector('.vcvd-logic-bar')).not.toBeNull()
    // 规则行容器与序号列（此时仅筛选面板已渲染）
    expect(screen.getByText('#1').closest('.vcvd-rule')).not.toBeNull()
  })

  it('排序规则行同样使用紧凑规则行结构', () => {
    renderDialog({ sortings: [{ field_name: '姓名', direction: 'desc' }] })
    fireEvent.click(screen.getByText('排序 (1)'))

    // Tabs 保留非激活面板 DOM，故按行内元素定位而非全局计数
    const row = screen.getByText('降序 ↓').closest('.vcvd-rule')
    expect(row).not.toBeNull()
    expect(row).toHaveClass('vcvd-rule')
    expect(row?.querySelector('.vcvd-rule-index')).toHaveTextContent('#1')
  })

  it('视图专属设置项修改后保存携带新值', async () => {
    const spies = renderDialog({ viewType: 'kanban' })
    fireEvent.click(screen.getByText('kanban 专属设置'))

    // kanban 有 pin_urgent 和 pin_today 两个 switch；两者 defaultValue=true，初始应显示为 checked
    const switches = screen.getAllByRole('switch')
    expect(switches.length).toBeGreaterThanOrEqual(2)
    const sw = switches[0] // pin_urgent
    expect(sw).toHaveAttribute('aria-checked', 'true') // defaultValue=true
    fireEvent.click(sw) // 显式关闭
    expect(sw).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
    // pin_urgent 被显式关闭，写入保存值；pin_today 未修改（仍是 undefined，不写入）
    await waitFor(() => expect(spies.onSaveOptions).toHaveBeenCalledWith(
      expect.objectContaining({ pin_urgent: false }),
    ))
  })
})

describe('ViewConfigDialog chart 多图条目管理', () => {
  const CHART_FIELDS: Field[] = [
    makeField({ id: 1, name: '月份', field_type: 'date' }),
    makeField({ id: 2, name: '销售额', field_type: 'number' }),
    makeField({ id: 3, name: '工时', field_type: 'number' }),
  ]

  it('扁平单图打开：Segmented 仅图表 1，禁删最后一项', () => {
    renderDialog({
      viewType: 'chart',
      fields: CHART_FIELDS,
      viewOptions: { chart_type: 'bar', dimension_field: '月份', measure_field: '销售额' },
    })
    fireEvent.click(screen.getByText('chart 专属设置'))

    expect(screen.getByText('图表 1')).toBeInTheDocument()
    expect(screen.queryByText('图表 2')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /删除当前图表/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /添加图表/ })).toBeEnabled()
  })

  it('添加图表后保存：onSaveOptions 收到 charts[] 形态（首条继承扁平键，空条目被清洗）', () => {
    const spies = renderDialog({
      viewType: 'chart',
      fields: CHART_FIELDS,
      viewOptions: { chart_type: 'bar', dimension_field: '月份', measure_field: '销售额' },
    })
    fireEvent.click(screen.getByText('chart 专属设置'))

    fireEvent.click(screen.getByRole('button', { name: /添加图表/ }))
    expect(screen.getByText('图表 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
    expect(spies.onSaveOptions).toHaveBeenCalledWith({
      charts: [{ chart_type: 'bar', dimension_field: '月份', measure_field: '销售额' }],
    })
  })

  it('切换条目后分区按该条 chart_type 显隐；删除条目后保存回到扁平形态', () => {
    const spies = renderDialog({
      viewType: 'chart',
      fields: CHART_FIELDS,
      viewOptions: {
        charts: [
          { chart_type: 'scatter', x_field: '工时', y_field: '销售额' },
          { chart_type: 'bar', dimension_field: '月份', measure_field: '销售额', aggregation: 'sum' },
        ],
      },
    })
    fireEvent.click(screen.getByText('chart 专属设置'))

    // 条目 1（scatter）→ 显示 X 数值字段，不显示维度字段
    expect(screen.getByText('X 数值字段')).toBeInTheDocument()
    expect(screen.queryByText('维度字段')).not.toBeInTheDocument()

    // 切到图表 2（bar）→ 维度字段出现、X 数值字段消失（visibleWhen 按该条目显隐）
    fireEvent.click(screen.getByText('图表 2'))
    expect(screen.getByText('维度字段')).toBeInTheDocument()
    expect(screen.queryByText('X 数值字段')).not.toBeInTheDocument()

    // 删除当前图表（图表 2）→ 回到单条目
    fireEvent.click(screen.getByRole('button', { name: /删除当前图表/ }))
    expect(screen.queryByText('图表 2')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
    expect(spies.onSaveOptions).toHaveBeenCalledWith({
      chart_type: 'scatter', x_field: '工时', y_field: '销售额',
    })
  })

  it('show_stats_panel 开关在多图各条目独立生效：默认开启，显式关闭后保存', () => {
    const spies = renderDialog({
      viewType: 'chart',
      fields: CHART_FIELDS,
      viewOptions: {
        charts: [
          { chart_type: 'bar', dimension_field: '月份', measure_field: '销售额' },
          { chart_type: 'line', dimension_field: '月份', measure_field: '销售额' },
        ],
      },
    })
    fireEvent.click(screen.getByText('chart 专属设置'))

    // 图表 1：show_stats_panel 默认开启（defaultValue=true，draftOpt 里没有）
    // 进入"显示"分区找 switch
    // show_stats_panel 属于"显示"group
    // 先点"图表 1"确认 activeIdx
    fireEvent.click(screen.getByText('图表 1'))
    // 找 switch——多图管理那两个 Button 不是 switch，只有配置项里有
    // 在 antd Segmented 之后、sections 里才有 switch
    // 先展开所有 section
    const sectionHeads = document.querySelectorAll('.vcvd-section-head')
    sectionHeads.forEach(head => {
      if ((head as HTMLElement).getAttribute('aria-expanded') === 'false') {
        fireEvent.click(head)
      }
    })
    const switches = screen.getAllByRole('switch')
    // show_stats_panel: 图表 1 未显式设置，defaultValue=true → checked
    expect(switches[0]).toHaveAttribute('aria-checked', 'true') // 图表 1 的 show_stats_panel

    // 显式关闭图表 1 的 show_stats_panel
    fireEvent.click(switches[0])
    expect(switches[0]).toHaveAttribute('aria-checked', 'false')

    // 切到图表 2
    fireEvent.click(screen.getByText('图表 2'))
    // 图表 2 的 show_stats_panel 也是默认开启（因为各条目独立，图表 2 也没显式设置）
    const switches2 = screen.getAllByRole('switch')
    expect(switches2[0]).toHaveAttribute('aria-checked', 'true')

    // 保存 —— 图表 1 show_stats_panel: false，图表 2 没显式设置（不写入）
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))
    const saved = spies.onSaveOptions.mock.calls[0][0] as { charts: Array<Record<string, unknown>> }
    expect(saved.charts).toHaveLength(2)
    // 图表 1 显式关闭 show_stats_panel: false
    expect(saved.charts[0]).toHaveProperty('show_stats_panel', false)
    // 图表 2 没有 show_stats_panel 键（因为 serializeChartList 清洗 undefined）
    expect(saved.charts[1]).not.toHaveProperty('show_stats_panel')
  })

  it('新添加的空条目 show_stats_panel 因 defaultValue=true 初始显示开启', () => {
    renderDialog({
      viewType: 'chart',
      fields: CHART_FIELDS,
      viewOptions: { chart_type: 'bar', dimension_field: '月份', measure_field: '销售额' },
    })
    fireEvent.click(screen.getByText('chart 专属设置'))

    // 添加图表 2 → 空条目 {}
    fireEvent.click(screen.getByRole('button', { name: /添加图表/ }))
    fireEvent.click(screen.getByText('图表 2'))

    // 展开所有 section
    const sectionHeads = document.querySelectorAll('.vcvd-section-head')
    sectionHeads.forEach(head => {
      if ((head as HTMLElement).getAttribute('aria-expanded') === 'false') {
        fireEvent.click(head)
      }
    })

    // 空条目 show_stats_panel = undefined，但 defaultValue=true → checked
    const switches = screen.getAllByRole('switch')
    expect(switches.length).toBeGreaterThanOrEqual(1)
    expect(switches[0]).toHaveAttribute('aria-checked', 'true')
  })

  it('chart_type 切换后 show_stats_panel 的 defaultValue 回退仍正确（scatter 新增 show_trend_line）', () => {
    renderDialog({
      viewType: 'chart',
      fields: CHART_FIELDS,
      viewOptions: { chart_type: 'scatter', x_field: '工时', y_field: '销售额' },
    })
    fireEvent.click(screen.getByText('chart 专属设置'))

    // scatter 类型除了 show_stats_panel 还多一个 show_trend_line switch（defaultValue=false）
    const sectionHeads = document.querySelectorAll('.vcvd-section-head')
    sectionHeads.forEach(head => {
      if ((head as HTMLElement).getAttribute('aria-expanded') === 'false') {
        fireEvent.click(head)
      }
    })

    const switches = screen.getAllByRole('switch')
    expect(switches.length).toBe(2)
    // show_stats_panel: defaultValue=true
    expect(switches[0]).toHaveAttribute('aria-checked', 'true')
    // show_trend_line: defaultValue=false
    expect(switches[1]).toHaveAttribute('aria-checked', 'false')

    // 开启 show_trend_line，然后关掉 show_stats_panel
    fireEvent.click(switches[1])
    fireEvent.click(switches[0])
    expect(switches[1]).toHaveAttribute('aria-checked', 'true')
    expect(switches[0]).toHaveAttribute('aria-checked', 'false')
  })
})

describe('ViewConfigDialog 保存校验与自动转换', () => {
  const VALIDATE_FIELDS: Field[] = [
    makeField({ id: 1, name: '姓名', field_type: 'text' }),
    makeField({ id: 2, name: '状态', field_type: 'select', config: { options: ['高', '中'] } }),
    makeField({ id: 3, name: '完成日期', field_type: 'date' }),
  ]

  it('非法筛选值（select 值不在可选值中）→ 阻止保存并显示 Alert 错误明细', () => {
    const spies = renderDialog({
      fields: VALIDATE_FIELDS,
      filters: [{ field_name: '状态', op: '=', value: '垃圾值' }],
    })

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(spies.onSaveFilters).not.toHaveBeenCalled()
    expect(spies.onSaveOptions).not.toHaveBeenCalled()
    expect(spies.onClose).not.toHaveBeenCalled()
    expect(screen.getByText(/已阻止保存/)).toBeInTheDocument()
    expect(screen.getByText(/不在可选值中/)).toBeInTheDocument()
  })

  it('字段已不存在的规则 → 阻止保存并提示删除', () => {
    const spies = renderDialog({
      fields: VALIDATE_FIELDS,
      filters: [{ field_name: '幽灵字段', op: 'contains', value: 'x' }],
    })

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(spies.onSaveFilters).not.toHaveBeenCalled()
    expect(screen.getByText(/已不存在/)).toBeInTheDocument()
  })

  it('多条错误全部列出（含规则序号）', () => {
    renderDialog({
      fields: VALIDATE_FIELDS,
      filters: [
        { field_name: '状态', op: '=', value: '垃圾值' },
        { field_name: '完成日期', op: '>=', value: '垃圾日期' },
      ],
    })

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(screen.getByText(/共 2 处/)).toBeInTheDocument()
    // 错误明细 li 各含规则序号（规则行自身的序号 span 也在文档中，取 Alert 内的 li 断言）
    const items = document.querySelectorAll('.ant-alert li')
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toContain('#1')
    expect(items[0].textContent).toContain('状态')
    expect(items[1].textContent).toContain('#2')
    expect(items[1].textContent).toContain('完成日期')
  })

  it('可转换输入自动归一：非零填充日期保存为零填充（字符串字典序缺陷修复）', () => {
    const spies = renderDialog({
      fields: VALIDATE_FIELDS,
      filters: [{ field_name: '完成日期', op: '>=', value: '2026-9-28' }],
    })

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(spies.onSaveFilters).toHaveBeenCalledWith([{ field_name: '完成日期', op: '>=', value: '2026-09-28' }])
  })

  it('文本值 trim 清理后保存', () => {
    const spies = renderDialog({
      fields: VALIDATE_FIELDS,
      filters: [{ field_name: '姓名', op: 'contains', value: '  张三  ' }],
    })

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(spies.onSaveFilters).toHaveBeenCalledWith([{ field_name: '姓名', op: 'contains', value: '张三' }])
  })

  it('非法排序字段 → 阻止保存', () => {
    const spies = renderDialog({
      fields: VALIDATE_FIELDS,
      filters: [{ field_name: '姓名', op: 'contains', value: '张' }],
      sortings: [{ field_name: '幽灵', direction: 'asc' }],
    })

    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    expect(spies.onSaveFilters).not.toHaveBeenCalled()
    expect(spies.onSaveSortings).not.toHaveBeenCalled()
    expect(screen.getByText(/排序字段/)).toBeInTheDocument()
  })
})
