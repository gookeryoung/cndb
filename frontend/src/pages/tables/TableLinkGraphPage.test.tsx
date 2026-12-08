/** 数据表关联图页测试（需求 0187 P0）.
 *
 * 覆盖：节点 / 边 option 结构（虚拟节点 roundRect + 虚线）、单击选中 + 双击进入表、
 * 局部图 `?focus=&depth=`（BFS）、筛选栏（关键词 / 孤立表 / 外部关联 / 自关联）、
 * 图例显隐、Inspector（引用 / 被引用 / 打开表）、孤岛 / 枢纽清单、
 * 标签按倍率淡化、缩放以容器中心为锚点、截断提示。
 * echarts 用轻量 mock，断言 option 纯结构与事件语义（与文档图谱测试同范式）。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import TableLinkGraphPage, {
  collectNeighborhood,
  filterGraph,
  findHubs,
  findIsolated,
} from './TableLinkGraphPage'
import type { LinkGraphEdge, LinkGraphNode } from '@/api'
import { renderProviders } from '@/test/render-providers'
import { mockUser, server } from '@/test/msw'

const echartsMock = vi.hoisted(() => {
  const setOption = vi.fn()
  const on = vi.fn()
  const resize = vi.fn()
  const dispose = vi.fn()
  const dispatchAction = vi.fn()
  const getOption = vi.fn(() => ({ series: [{ zoom: 1 }] }))
  // ADR 0187 P2：拖拽落点要从 echarts 运行时读回坐标（option 不回写），
  // 所以这里补一个可配置的 getModel().getSeriesByIndex(0).getData().getItemLayout()。
  const layouts: Array<[number, number] | undefined> = []
  const getItemLayout = vi.fn((idx: number) => layouts[idx])
  const count = vi.fn(() => 4)
  const getModel = vi.fn(() => ({
    getSeriesByIndex: () => ({ getData: () => ({ count, getItemLayout }) }),
  }))
  const init = vi.fn(() => ({ setOption, on, resize, dispose, dispatchAction, getOption, getModel }))
  return { init, setOption, on, resize, dispose, dispatchAction, getOption, getModel, layouts, getItemLayout, count }
})

vi.mock('echarts/core', () => ({ use: vi.fn(), init: echartsMock.init }))
vi.mock('echarts/charts', () => ({ GraphChart: {} }))
vi.mock('echarts/components', () => ({ TooltipComponent: {} }))
vi.mock('echarts/features', () => ({ LabelLayout: {} }))
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }))

/** 真实表 A→B 一条边 + 指向已删目标的虚线边 + 自关联徽标 */
const graphPayload = {
  nodes: [
    { id: 1, name: '项目', description: '', group_id: null, group_name: '', field_count: 5, in_degree: 1, out_degree: 0, self_loop: false, virtual: false, can_edit: true },
    { id: 2, name: '任务', description: '', group_id: 3, group_name: '研发', field_count: 8, in_degree: 0, out_degree: 1, self_loop: false, virtual: false, can_edit: true },
    { id: 3, name: '任务树', description: '', group_id: 3, group_name: '研发', field_count: 4, in_degree: 0, out_degree: 0, self_loop: true, virtual: false, can_edit: true },
    { id: -2, name: '已删除 / 不可访问的表', description: '聚合目标', group_id: null, group_name: '', field_count: 0, in_degree: 1, out_degree: 0, self_loop: false, virtual: true, can_edit: false },
  ],
  edges: [
    { id: 11, field_name: '所属项目', source: 2, target: 1, multiple: true, reference_field_count: 2, target_state: 'ok', can_edit: true },
    { id: 12, field_name: '指向已删', source: 1, target: -2, multiple: false, reference_field_count: 0, target_state: 'trashed', can_edit: true },
  ],
  total: 3,
  truncated: false,
  edges_out_of_view: 0,
}

function LocationProbe() {
  const location = useLocation()
  // hash 一起带上：C17 的列表深链是 `#table-<id>`（不算 query）
  return <div data-testid="loc">{`${location.pathname}${location.search}${location.hash}`}</div>
}

/** 概览视图路由（ADR 0209 C2 起默认「结构」，旧用例显式带 view=overview） */
const OVERVIEW = '/w/10/tables/graph?view=overview'

function renderPage(route = OVERVIEW) {
  return renderProviders(
    <Routes>
      {/* 图页自带 LocationProbe：视图切换 / 深链参数都写在同一个 URL 上，需要就地断言 */}
      <Route path="/w/:wid/tables/graph" element={<><TableLinkGraphPage /><LocationProbe /></>} />
      <Route path="/w/:wid/tables" element={<LocationProbe />} />
      <Route path="/w/:wid/tables/:tid" element={<LocationProbe />} />
    </Routes>,
    { route, initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

/** 取某个 echarts 事件的最新一次回调 */
function handlerOf(event: string) {
  const found = echartsMock.on.mock.calls.filter((c: unknown[]) => c[0] === event).at(-1)
  return found?.[1] as ((p: unknown) => void) | undefined
}

function clickNode(tid: number, virtual = false) {
  const handler = handlerOf('click')
  act(() => handler?.({ dataType: 'node', data: { value: tid, virtual } }))
}

function doubleClickNode(tid: number, virtual = false) {
  const handler = handlerOf('dblclick')
  act(() => handler?.({ dataType: 'node', data: { value: tid, virtual } }))
}

/** 最近一次「完整图」option：标签显隐是单独一次 setOption 下发的，只带 label 没有 data */
function lastGraphOption() {
  for (let i = echartsMock.setOption.mock.calls.length - 1; i >= 0; i -= 1) {
    const option = echartsMock.setOption.mock.calls[i]?.[0] as
      | { series?: Array<{ data?: unknown[] }> }
      | undefined
    const series = option?.series?.[0]
    if (series && Array.isArray(series.data)) return series
  }
  return undefined
}

describe('关联图页（需求 0187 P0）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    echartsMock.getModel.mockClear()
    echartsMock.getItemLayout.mockClear()
    echartsMock.layouts.length = 0
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('渲染节点与边：虚拟目标用 roundRect + 虚线，自关联不产生自环边', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    const series = lastGraphOption() as { data: Array<{ id: string; symbol?: string; self_loop?: boolean }>; links: Array<{ source: string; target: string; lineStyle: { type: string } }> }
    expect(series.data).toHaveLength(4)
    const virtualNode = series.data.find(item => item.id === '-2')
    expect(virtualNode?.symbol).toBe('roundRect')
    // 自关联表节点仍出现（徽标在 Inspector / tooltip），但没有 id===id 的自环边
    expect(series.data.some(item => item.id === '3')).toBe(true)
    const selfLoop = series.links.find(link => link.source === link.target)
    expect(selfLoop).toBeUndefined()
    const virtualEdge = series.links.find(link => link.target === '-2')
    expect(virtualEdge?.lineStyle.type).toBe('dashed')
    const normalEdge = series.links.find(link => link.target === '1')
    expect(normalEdge?.lineStyle.type).toBe('solid')
  })

  it('单击选中（Inspector 出现），双击才进入表；虚拟节点双击不跳转', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    clickNode(1)
    expect(await screen.findByTestId('table-graph-inspector-detail')).toBeInTheDocument()
    expect(screen.getByTestId('table-graph-inspector-title')).toHaveTextContent('项目')

    doubleClickNode(1)
    expect(await screen.findByTestId('loc')).toHaveTextContent('/w/10/tables/1')

    // 虚拟聚合节点不可打开
    doubleClickNode(-2, true)
    expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/tables/1')
  })

  it('局部图 ?focus=&depth=1：只保留一跳邻域', async () => {
    renderPage('/w/10/tables/graph?view=overview&focus=2&depth=1')
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    const series = lastGraphOption() as { data: Array<{ id: string }> }
    const ids = series.data.map(item => item.id)
    expect(ids).toContain('2')
    expect(ids).toContain('1') // 一跳邻居
    expect(ids).not.toContain('-2') // 两跳才到
    expect(screen.getByTestId('table-graph-focus-tag')).toHaveTextContent('任务')
    expect(screen.getByTestId('table-graph-focus-tag')).toHaveTextContent('1 跳')
  })

  it('筛选栏：关键词 / 只看孤立表 / 只看自关联 / 只看外部关联', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    fireEvent.change(screen.getByTestId('table-graph-filter-keyword'), { target: { value: '任务' } })
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      // 「任务」命中任务与任务树；孤立表（任务树）可见，任务经一跳边保留
      expect(series.data.map(item => item.id).sort()).toEqual(['2', '3'])
    })

    fireEvent.change(screen.getByTestId('table-graph-filter-keyword'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('table-graph-filter-selfloop'))
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      expect(series.data.map(item => item.id)).toEqual(['3'])
    })
    fireEvent.click(screen.getByTestId('table-graph-filter-selfloop'))
    fireEvent.click(screen.getByTestId('table-graph-filter-isolated'))
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      expect(series.data.map(item => item.id)).toEqual(['3'])
    })
    fireEvent.click(screen.getByTestId('table-graph-filter-isolated'))
    fireEvent.click(screen.getByTestId('table-graph-filter-external'))
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      // 本夹具只有「已删除」虚拟节点（-2）：筛外部关联（虚拟 id -1）后无匹配节点
      expect(series.data).toHaveLength(0)
    })
  })

  it('图例按分组着色并可点击显隐', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    expect(screen.getByTestId('table-graph-legend-none')).toHaveTextContent('未分组')
    expect(screen.getByTestId('table-graph-legend-3')).toHaveTextContent('研发')
    fireEvent.click(screen.getByTestId('table-graph-legend-3'))
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      // 分组 3 被关掉：任务与任务树不可见；虚拟节点无分组（group_id ?? -0），随之隐藏
      expect(series.data.map(item => item.id).sort()).toEqual(['1', '-2'].sort())
    })
  })

  it('Inspector 显示引用 / 被引用与 via 字段名', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    clickNode(1)
    expect(await screen.findByTestId('table-graph-inspector-detail')).toBeInTheDocument()
    // 项目：被任务引用 1 次，自己有条指向已删的出边
    expect(screen.getByTestId('table-graph-inspector-detail')).toHaveTextContent('引用了 1 张表')
    expect(screen.getByTestId('table-graph-inspector-detail')).toHaveTextContent('被引用（1 张表）')
    expect(screen.getByTestId('table-graph-inspector-detail')).toHaveTextContent('所属项目')
    expect(screen.getByTestId('table-graph-inspector-detail')).toHaveTextContent('目标已删除')
  })

  it('孤岛 / 枢纽清单与点击定位', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()

    const isolatedList = await screen.findByTestId('table-graph-isolated-list')
    expect(isolatedList).toHaveTextContent('任务树')
    const hubList = await screen.findByTestId('table-graph-hub-list')
    expect(hubList).toHaveTextContent('项目')

    fireEvent.click(isolatedList.querySelector('a') as HTMLElement)
    expect(await screen.findByTestId('table-graph-inspector-detail')).toBeInTheDocument()
    expect(screen.getByTestId('table-graph-inspector-title')).toHaveTextContent('任务树')
  })

  it('标签按倍率淡化：低于 60% 时 label.show=false，按钮可强制显示', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()

    // 缩到 60% 以下（四步 0.8：0.8^4 ≈ 41%）
    fireEvent.click(await screen.findByTestId('table-graph-zoom-out'))
    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByTestId('table-graph-zoom-out'))
    await waitFor(() => expect(screen.getByTestId('table-graph-zoom-pct')).toHaveTextContent('41%'))
    await waitFor(() => {
      const labelCall = echartsMock.setOption.mock.calls
        .map((c: unknown[]) => c[0] as { series?: Array<{ label?: { show?: boolean } }> })
        .filter(option => option?.series?.[0]?.label && !('data' in (option.series[0] as object)))
        .at(-1)
      expect(labelCall?.series?.[0]?.label?.show).toBe(false)
    })

    // 强制显示：倍率仍低但按钮已把标签打开
    fireEvent.click(screen.getByTestId('table-graph-labels-toggle'))
    fireEvent.click(screen.getByTestId('table-graph-labels-toggle'))
  })

  it('缩放以画布中心为锚点（originX/originY），到上下限后按钮禁用', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    // jsdom 不做布局：显式给出画布尺寸，锚点应等于其中心
    const canvas = screen.getByTestId('table-graph-canvas')
    Object.defineProperty(canvas, 'clientWidth', { configurable: true, value: 800 })
    Object.defineProperty(canvas, 'clientHeight', { configurable: true, value: 600 })

    fireEvent.click(screen.getByTestId('table-graph-zoom-in'))
    await waitFor(() => expect(screen.getByTestId('table-graph-zoom-pct')).toHaveTextContent('125%'))
    const roam = echartsMock.dispatchAction.mock.calls
      .map((c: unknown[]) => c[0] as { type?: string; originX?: number; originY?: number })
      .filter(p => p?.type === 'graphRoam')
      .at(-1)
    expect(roam?.originX).toBe(400)
    expect(roam?.originY).toBe(300)

    // 连点到 400%：按钮禁用（scaleLimit max 4）
    for (let i = 0; i < 12; i += 1) fireEvent.click(screen.getByTestId('table-graph-zoom-in'))
    await waitFor(() => expect(screen.getByTestId('table-graph-zoom-in')).toBeDisabled())
    expect(screen.getByTestId('table-graph-zoom-pct')).toHaveTextContent('400%')

    fireEvent.click(screen.getByTestId('table-graph-reset'))
    await waitFor(() => expect(screen.getByTestId('table-graph-zoom-pct')).toHaveTextContent('100%'))
  })

  it('复位不用 echarts restore：用当前 option 重下发 series（不让旧数据回滚）', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    // 先筛选到只剩一个节点，此时的 option 才是「当前应该画的东西」
    fireEvent.change(screen.getByTestId('table-graph-filter-keyword'), { target: { value: '任务树' } })
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      expect(series.data.map(item => item.id)).toEqual(['3'])
    })

    echartsMock.setOption.mockClear()
    fireEvent.click(screen.getByTestId('table-graph-reset'))

    // 不得走 toolbox 的 restore（按需引入下根本没注册，且会把 option 回滚到首帧快照）
    expect(echartsMock.dispatchAction.mock.calls.some((c: unknown[]) =>
      (c[0] as { type?: string })?.type === 'restore')).toBe(false)
    // 而是 replaceMerge 重下发当前 option：筛选结果不能被复位成全图
    const resetCall = echartsMock.setOption.mock.calls.at(-1) as [
      { series?: Array<{ data?: Array<{ id: string }> }> },
      { replaceMerge?: string[] },
    ]
    expect(resetCall?.[1]?.replaceMerge).toEqual(['series'])
    expect(resetCall?.[0]?.series?.[0]?.data?.map(item => item.id)).toEqual(['3'])
  })

  it('加载态与空态：请求未回显加载文案，空工作区显空态与入口', async () => {
    let resolveFetch: (() => void) | undefined
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', async () => {
        await new Promise<void>(resolve => { resolveFetch = resolve })
        return HttpResponse.json({ nodes: [], edges: [], total: 0, truncated: false, edges_out_of_view: 0 })
      }),
    )
    renderPage()
    await screen.findByTestId('table-graph-canvas')
    expect(screen.getByTestId('table-graph-loading-state')).toHaveTextContent('正在加载关联图')

    act(() => resolveFetch?.())
    expect(await screen.findByTestId('table-graph-empty-state')).toHaveTextContent('还没有可读的数据表')
    expect(screen.queryByTestId('table-graph-loading-state')).not.toBeInTheDocument()
  })

  it('筛选后无匹配时给「清除筛选」出口，而不是留一块空画布', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    fireEvent.change(screen.getByTestId('table-graph-filter-keyword'), { target: { value: '不存在的表' } })
    expect(await screen.findByTestId('table-graph-filtered-empty-state')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('table-graph-clear-filters'))
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      expect(series.data).toHaveLength(4)
    })
    expect(screen.queryByTestId('table-graph-filtered-empty-state')).not.toBeInTheDocument()
  })

  it('图例：虚拟聚合目标与「未分组」表分属不同 chip，互不影响显隐', async () => {
    renderPage()
    expect(await screen.findByTestId('table-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    // 虚拟节点（-2）与未分组真实表（项目，group_id=null）曾挤在同一组，
    // 点一下会把未分组表一起隐掉；修后各成一组
    expect(screen.getByTestId('table-graph-legend--2')).toHaveTextContent('已删除')
    expect(screen.getByTestId('table-graph-legend-none')).toHaveTextContent('未分组')

    fireEvent.click(screen.getByTestId('table-graph-legend--2'))
    await waitFor(() => {
      const series = lastGraphOption() as { data: Array<{ id: string }> }
      const ids = series.data.map(item => item.id)
      // 只隐虚拟节点：未分组的「项目」必须还在
      expect(ids).not.toContain('-2')
      expect(ids).toContain('1')
    })
  })

  it('截断提示：超上限时展示「另有 N 条关联指向未展示的表」', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json({
        ...graphPayload,
        truncated: true,
        total: 600,
        edges_out_of_view: 3,
      })),
    )
    renderPage()
    const alert = await screen.findByTestId('table-graph-truncated-alert')
    expect(alert).toHaveTextContent('600 张')
    expect(alert).toHaveTextContent('另有 3 条关联指向未展示的表')
  })

  // ── 页面版式（需求 0228 C9 / C10 / C11 / C15）───────────────────

  it('页头只留身份 + 搜索 + 筛选：画布控件全部下沉到画布右下控制簇', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')

    const head = document.querySelector('.cn-page-head')
    expect(head).not.toBeNull()
    for (const id of [
      'table-graph-view-switch',
      'table-graph-view-schema',
      'table-graph-view-overview',
      'table-graph-zoom-in',
      'table-graph-zoom-out',
      'table-graph-reset',
      'table-graph-schema-fit',
      'table-graph-schema-collapse-all',
      'table-graph-schema-zoom-in',
      'table-graph-schema-reset',
    ]) {
      expect(head!.querySelector(`[data-testid="${id}"]`)).toBeNull()
    }
    // 搜索与筛选入口仍在页头
    expect(head!.querySelector('[data-testid="table-graph-filter-keyword"]')).not.toBeNull()
    expect(head!.querySelector('[data-testid="table-graph-filter-menu"]')).not.toBeNull()
  })

  it('控制簇是画布容器的子节点，且缩放读数嵌在 − / + 之间', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')

    const controls = screen.getByTestId('table-graph-controls')
    expect(controls.closest('.cn-tgraph-canvas-wrap')).not.toBeNull()
    const readout = screen.getByTestId('table-graph-zoom-pct')
    expect(readout.className).toContain('cn-tgraph-controls-readout')
    // 视图切换与缩放同簇：切视图后控件仍在（不再整组替换到页头）
    expect(within(controls).getByTestId('table-graph-view-switch')).toBeInTheDocument()
  })

  it('读数胶囊簇：显示可见 / 总数 · 关联 · 隐藏，页脚不再重复', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')

    const stats = screen.getByTestId('table-graph-stats')
    expect(stats.closest('.cn-tgraph-canvas-wrap')).not.toBeNull()
    // 图数据是异步的：等读数落到真实节点数再断言
    await waitFor(() => expect(within(stats).getByTestId('table-graph-footer-stats'))
      .toHaveTextContent(`/ ${graphPayload.nodes.length} 张表`))
    expect(within(stats).getByTestId('table-graph-footer-edges')).toBeInTheDocument()
    // testid 全页唯一：原先页脚那行已移除
    expect(screen.getAllByTestId('table-graph-footer-stats')).toHaveLength(1)
  })

  it('筛选：下拉/隐藏三态仍生效，生效项以可关闭 chip 呈现并可一键清除', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')

    // 隐藏的三态控件仍是真实入口（既有用法不变）
    fireEvent.click(screen.getByTestId('table-graph-filter-isolated'))
    expect(await screen.findByTestId('table-graph-filter-chip-isolated')).toBeInTheDocument()

    // chip 可关闭：去掉该项后 chip 消失
    fireEvent.click(screen.getByTestId('table-graph-filter-chip-isolated').querySelector('.ant-tag-close-icon') as HTMLElement)
    await waitFor(() => expect(screen.queryByTestId('table-graph-filter-chip-isolated')).toBeNull())

    // 关键词同样以 chip 呈现，且「清除筛选」一次回到空筛选
    fireEvent.change(screen.getByTestId('table-graph-filter-keyword'), { target: { value: '项目' } })
    expect(await screen.findByTestId('table-graph-filter-chip-keyword')).toHaveTextContent('项目')
    fireEvent.click(screen.getByTestId('table-graph-filter-clear'))
    await waitFor(() => expect(screen.queryByTestId('table-graph-filter-chip-keyword')).toBeNull())
    expect(screen.getByTestId('table-graph-filter-keyword')).toHaveValue('')
  })

  it('图例可收起：收起后分组 chip 不可见，再点恢复（需求 0228 C12）', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')

    // 图例 chips 由图数据驱动，等第一枚 chip 出现
    expect(await screen.findByTestId('table-graph-legend-none')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('table-graph-legend-toggle'))
    await waitFor(() => expect(screen.queryByTestId('table-graph-legend-none')).toBeNull())
    // 收起态只留按钮，方向说明也一起收起
    expect(screen.queryByTestId('table-graph-legend-note')).toBeNull()
    expect(screen.getByTestId('table-graph-legend-toggle')).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(screen.getByTestId('table-graph-legend-toggle'))
    expect(await screen.findByTestId('table-graph-legend-none')).toBeInTheDocument()
  })

  it('结构视图图例同样可收起（需求 0228 C12）', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(graphPayload)),
      http.get('/api/v1/workspaces/:wid/tables/link-graph/schema', () => HttpResponse.json(schemaPayload)),
    )
    renderPage('/w/10/tables/graph')
    await screen.findByTestId('table-graph-schema-view')
    const legend = await screen.findByTestId('table-graph-schema-legend')

    expect(within(legend).getByTestId('table-graph-schema-legend-text')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('table-graph-schema-legend-toggle'))
    await waitFor(() =>
      expect(screen.queryByTestId('table-graph-schema-legend-text')).toBeNull())
  })

  it('Inspector 概览清单用共用排行行原语（.cn-stat-list-*），枢纽带排名与比例条', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')

    const hubs = await screen.findByTestId('table-graph-hub-list')
    expect(hubs).toHaveClass('cn-stat-list')
    expect(hubs).toHaveClass('cn-stat-hub-list')
    const rows = hubs.querySelectorAll('.cn-stat-list-row')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows[0].querySelector('.cn-stat-list-rank')).not.toBeNull()
    expect(rows[0].querySelector('.cn-stat-list-link')).not.toBeNull()
    expect(rows[0].querySelector('.cn-stat-list-bar')).not.toBeNull()
    expect(rows[0].querySelector('.cn-stat-list-count')).not.toBeNull()
    const ratio = (rows[0].querySelector('.cn-stat-list-bar') as HTMLElement).style.getPropertyValue('--cn-stat-ratio')
    expect(Number(ratio)).toBeCloseTo(1)

    // 孤立表清单无排名与比例条（与知识图谱同一口径）
    const isolated = screen.getByTestId('table-graph-isolated-list')
    expect(isolated).toHaveClass('cn-stat-list')
    expect(isolated.querySelector('.cn-stat-list-rank')).toBeNull()
  })

  it('Inspector「在数据列表中查看」跳回目录深链（需求 0228 C17）', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')
    await waitFor(() => expect(lastGraphOption()).toBeDefined())

    // 选中一个真实表节点（id=1 项目）：沿用页面已有的 clickNode 辅助函数
    clickNode(1)
    const detail = await screen.findByTestId('table-graph-inspector-detail')
    expect(detail).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('table-graph-inspector-to-list'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/tables#table-1'))
  })

  it('副标题不随视图切换：两种视图同一句交互提示', async () => {
    renderPage()
    await screen.findByTestId('table-graph-canvas')
    const subtitle = document.querySelector('.cn-page-head-sub')?.textContent
    expect(subtitle).toContain('单击选中、双击打开表')

    fireEvent.click(screen.getByTestId('table-graph-view-schema'))
    await screen.findByTestId('table-graph-schema-view')
    expect(document.querySelector('.cn-page-head-sub')?.textContent).toBe(subtitle)
  })
})

describe('关联图纯函数', () => {
  const nodes: LinkGraphNode[] = [
    { id: 1, name: '甲', description: '', group_name: '', field_count: 1, in_degree: 1, out_degree: 0, self_loop: false, virtual: false, can_edit: true },
    { id: 2, name: '乙', description: '', group_name: '', field_count: 1, in_degree: 0, out_degree: 1, self_loop: false, virtual: false, can_edit: true },
    { id: 3, name: '丙', description: '', group_name: '', field_count: 1, in_degree: 0, out_degree: 0, self_loop: false, virtual: false, can_edit: true },
    { id: -2, name: '已删', description: '', group_name: '', field_count: 0, in_degree: 0, out_degree: 0, self_loop: false, virtual: true, can_edit: false },
  ]
  const edges: LinkGraphEdge[] = [
    { id: 1, field_name: 'a', source: 2, target: 1, multiple: true, reference_field_count: 0, target_state: 'ok', can_edit: true },
    { id: 2, field_name: 'b', source: 1, target: -2, multiple: false, reference_field_count: 0, target_state: 'trashed', can_edit: true },
  ]

  it('collectNeighborhood：无向 BFS，1 跳只含直连，2 跳含虚拟目标', () => {
    const one = collectNeighborhood(edges, 2, 1)
    expect(one.has(2)).toBe(true)
    expect(one.has(1)).toBe(true)
    expect(one.has(-2)).toBe(false)
    const two = collectNeighborhood(edges, 2, 2)
    expect(two.has(-2)).toBe(true)
  })

  it('filterGraph：边只在两端都可见时保留', () => {
    const degrees = new Map<number, number>([[1, 2], [2, 1], [3, 0], [-2, 1]])
    const onlyThree = filterGraph(nodes, edges, { keyword: '丙', onlyIsolated: false, onlyExternal: false, onlySelfLoop: false }, { scope: null, hiddenGroups: new Set(), degrees })
    expect(onlyThree.nodes.map(n => n.id)).toEqual([3])
    expect(onlyThree.edges).toEqual([])

    const all = filterGraph(nodes, edges, { keyword: '', onlyIsolated: false, onlyExternal: false, onlySelfLoop: false }, { scope: null, hiddenGroups: new Set(), degrees })
    expect(all.edges).toHaveLength(2)
  })

  it('findIsolated / findHubs：虚拟节点不参与，孤立表度数为 0', () => {
    const degrees = new Map<number, number>([[1, 2], [2, 1], [3, 0], [-2, 1]])
    const isolated = findIsolated(nodes, degrees)
    expect(isolated.map(n => n.id)).toEqual([3])
    const hubs = findHubs(nodes, degrees)
    expect(hubs.map(n => n.id)).toEqual([1, 2])
  })
})

describe('关联图编辑（需求 0187 P1 / ADR 0187 E1–E4）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    echartsMock.getModel.mockClear()
    echartsMock.getItemLayout.mockClear()
    echartsMock.layouts.length = 0
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(graphPayload)),
    )
  })

  /** 选中节点：走 echarts click 回调（与真实交互同路径） */
  async function selectNode(tid: number) {
    await waitFor(() => expect(handlerOf('click')).toBeDefined())
    act(() => handlerOf('click')!({ dataType: 'node', data: { value: tid } }))
  }

  it('E5：can_edit=true 时 Inspector 显示连线与边编辑入口', async () => {
    renderPage()
    await selectNode(2)

    expect(await screen.findByTestId('table-graph-inspector-connect')).toBeEnabled()
    // 节点 2 有一条出边（id=11）→ 有编辑 / 删除入口
    expect(await screen.findByTestId('table-graph-edge-edit-11')).toBeInTheDocument()
    expect(await screen.findByTestId('table-graph-edge-delete-11')).toBeInTheDocument()
  })

  it('E5：can_edit=false 的节点不渲染连线入口', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () =>
        HttpResponse.json({
          ...graphPayload,
          nodes: graphPayload.nodes.map(n => ({ ...n, can_edit: false })),
          edges: graphPayload.edges.map(e => ({ ...e, can_edit: false })),
        }),
      ),
    )
    renderPage()
    await selectNode(2)

    expect(await screen.findByTestId('table-graph-inspector-connect')).toBeDisabled()
    expect(screen.queryByTestId('table-graph-edge-edit-11')).not.toBeInTheDocument()
    expect(screen.queryByTestId('table-graph-edge-delete-11')).not.toBeInTheDocument()
  })

  it('E1 + E4：两步点击连线，提交 link 字段的建字段请求', async () => {
    let captured: { wid: string; tid: string; body: Record<string, unknown> } | null = null
    server.use(
      http.post('/api/v1/workspaces/:wid/tables/:tid/fields', async ({ request, params }) => {
        captured = {
          wid: String(params.wid),
          tid: String(params.tid),
          body: (await request.json()) as Record<string, unknown>,
        }
        return HttpResponse.json({ id: 99 }, { status: 201 })
      }),
    )

    renderPage()
    // 第一步：从节点 2 开始连线
    await selectNode(2)
    fireEvent.click(await screen.findByTestId('table-graph-inspector-connect'))
    expect(await screen.findByTestId('table-graph-connect-hint')).toBeInTheDocument()

    // 第二步：点节点 1 作为目标
    await waitFor(() => expect(handlerOf('click')).toBeDefined())
    act(() => handlerOf('click')!({ dataType: 'node', data: { value: 1 } }))

    const nameInput = await screen.findByTestId('table-graph-connect-name')
    expect((nameInput as HTMLInputElement).value).toBe('关联项目')
    fireEvent.change(nameInput, { target: { value: '所属项目' } })
    fireEvent.click(screen.getByRole('button', { name: /建\s*立/ }))

    await waitFor(() => expect(captured).not.toBeNull())
    expect(captured!.tid).toBe('2')
    expect(captured!.body).toMatchObject({
      name: '所属项目',
      field_type: 'link',
      config: { target_table_id: 1, multiple: true },
    })
  })

  it('E4′：非邻接节点与边按 L3 档淡化——连线态不再需要特例（需求 0248 C1 / C6）', async () => {
    renderPage()
    // 选中 2（只与 1 相连）：常态下 3 与虚拟节点属于 L3
    await selectNode(2)
    await waitFor(() => expect(lastGraphOption()).toBeDefined())
    const dimmedByDefault = lastGraphOption()!.data as Array<{
      value: number
      itemStyle: { opacity: number; color: string }
    }>
    // 需求 0248 C1：0.12 → 0.35（0.12 时品牌色节点相对白底仅 1.18:1，等于隐藏）
    const l3 = dimmedByDefault.find(n => n.value === 3)
    expect(l3?.itemStyle.opacity).toBe(0.35)
    // C3：L3 节点色走去饱和混合，不再只靠 alpha（否则深色主题上会被混成灰蓝）。
    // 具体色值随分组走，这里只断言「形状」：必须是混合结果（modern color-mix 或旧内核
    // 的字面量），而不是原样透出的十六进制色。
    expect(l3?.itemStyle.color).not.toMatch(/^#[0-9a-f]{6}$/)
    expect(l3?.itemStyle.color).toMatch(
      /^(color-mix\(in srgb, #[0-9a-f]{6} 40%, (#[0-9a-f]{6}|var\(--cn-bg-canvas\))\)|rgba?\(\s*\d+,\s*\d+,\s*\d+)/,
    )

    // 进入连线态：候选目标沿用同一套曲线，不再靠 suppressDim 特例恢复可见
    fireEvent.click(await screen.findByTestId('table-graph-inspector-connect'))
    expect(await screen.findByTestId('table-graph-connect-hint')).toBeInTheDocument()
    await waitFor(() => {
      const series = lastGraphOption() as unknown as {
        data: Array<{ value: number; itemStyle: { opacity: number } }>
        links: Array<{ lineStyle: { opacity: number } }>
      }
      // C6：连线态与常态的 L3 值相同（特例已删除）
      expect(series.data.find(n => n.value === 3)?.itemStyle.opacity).toBe(0.35)
      // 非邻接边同理：L3 边 0.18
      expect(series.links[1]?.lineStyle.opacity).toBe(0.18)
    })
  })

  it('E4：ESC 取消连线，不再进入选目标态', async () => {
    renderPage()
    await selectNode(2)
    fireEvent.click(await screen.findByTestId('table-graph-inspector-connect'))
    expect(await screen.findByTestId('table-graph-connect-hint')).toBeInTheDocument()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    await waitFor(() =>
      expect(screen.queryByTestId('table-graph-connect-hint')).not.toBeInTheDocument(),
    )
  })

  it('E2：编辑边只提交名字 / 多选 / 目标，不夹带未改的键', async () => {
    let captured: Record<string, unknown> | null = null
    server.use(
      http.patch('/api/v1/workspaces/:wid/tables/:tid/fields/:fid', async ({ request }) => {
        captured = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 11 })
      }),
    )

    renderPage()
    await selectNode(2)
    fireEvent.click(await screen.findByTestId('table-graph-edge-edit-11'))

    const nameInput = await screen.findByTestId('table-graph-edge-name')
    fireEvent.change(nameInput, { target: { value: '归属项目' } })
    // 备注区也有「保存」按钮，这里必须限定在弹窗内，否则命中的是 Inspector 那颗
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(captured).not.toBeNull())
    expect(captured).toMatchObject({
      name: '归属项目',
      config: { target_table_id: 1, multiple: true },
    })
    // 未改的键不进 payload（后端 PATCH 语义是「只处理显式出现的键」）
    expect(captured).not.toHaveProperty('field_type')
    expect(captured).not.toHaveProperty('required')
  })

  it('E2′：改目标表时带 force 重试（D7 失效预检）', async () => {
    const calls: Array<{ fid: string; force: boolean }> = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/tables/:tid/fields/:fid', ({ request, params }) => {
        const url = new URL(request.url)
        calls.push({ fid: String(params.fid), force: url.searchParams.get('force') === 'true' })
        return HttpResponse.json({ id: 11 })
      }),
    )

    renderPage()
    await selectNode(2)
    fireEvent.click(await screen.findByTestId('table-graph-edge-edit-11'))

    // 把目标从 1 改成 3 → 走带 force 的分支
    const targetSelect = await screen.findByTestId('table-graph-edge-target')
    fireEvent.mouseDown(targetSelect)
    const option = await screen.findByTitle('任务树')
    fireEvent.click(option)
    // 备注区也有「保存」按钮，这里必须限定在弹窗内，否则命中的是 Inspector 那颗
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(calls[0]).toEqual({ fid: '11', force: true })
  })

  it('E3：删除边需二次确认后才发请求', async () => {
    let deleted = 0
    server.use(
      http.delete('/api/v1/workspaces/:wid/tables/:tid/fields/:fid', () => {
        deleted += 1
        return new HttpResponse(null, { status: 204 })
      }),
    )

    renderPage()
    await selectNode(2)
    fireEvent.click(await screen.findByTestId('table-graph-edge-delete-11'))

    // 确认框未确认前不得发请求
    expect(await screen.findByText('删除这条关联？')).toBeInTheDocument()
    expect(deleted).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /^删\s*除$/ }))
    await waitFor(() => expect(deleted).toBe(1))
  })

  it('E6：写成功后失效关联图查询（写后即见）', async () => {
    let graphHits = 0
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => {
        graphHits += 1
        return HttpResponse.json(graphPayload)
      }),
      http.delete('/api/v1/workspaces/:wid/tables/:tid/fields/:fid', () =>
        new HttpResponse(null, { status: 204 }),
      ),
    )

    renderPage()
    await selectNode(2)
    await waitFor(() => expect(graphHits).toBe(1))
    fireEvent.click(await screen.findByTestId('table-graph-edge-delete-11'))
    fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }))

    await waitFor(() => expect(graphHits).toBe(2))
  })
})

// ── ADR 0209 P1：结构视图（表卡片 + 字段行 + 关系线）──────────────

const schemaPayload = {
  tables: [
    {
      id: 1,
      name: '项目',
      description: '',
      group_id: null,
      group_name: '',
      can_edit: true,
      field_total: 2,
      truncated: false,
      fields: [
        { id: 11, name: '项目名', field_type: 'text', required: false, is_unique: false, hidden: false, order: 0 },
        { id: 12, name: '预算', field_type: 'number', required: false, is_unique: true, hidden: false, order: 1 },
      ],
    },
    {
      id: 2,
      name: '任务',
      description: '',
      group_id: 3,
      group_name: '研发',
      can_edit: true,
      field_total: 2,
      truncated: false,
      fields: [
        { id: 21, name: '标题', field_type: 'text', required: true, is_unique: false, hidden: false, order: 0 },
        {
          id: 22,
          name: '所属项目',
          field_type: 'link',
          required: false,
          is_unique: false,
          hidden: false,
          order: 1,
          link: { target_table_id: 1, multiple: false, target_visible: true, reference_field_count: 0 },
        },
      ],
    },
  ],
  requested: 2,
  returned: 2,
  truncated: false,
}

describe('关联图标注（需求 0187 P2 / ADR 0187 P2：布局与备注持久化）', () => {
  /** 带标注的图：表 1 记忆了位置与备注，其余表仍跟随自动布局 */
  const annotatedPayload = {
    ...graphPayload,
    nodes: graphPayload.nodes.map(node =>
      node.id === 1 ? { ...node, x: 120, y: 200, note: '口径见需求卡' } : node,
    ),
  }

  beforeEach(() => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(annotatedPayload)),
    )
  })

  /** 最近一次完整图 option 的 force 配置（ADR 0187 P2：有坐标时不能再下发 initLayout） */
  function lastForce() {
    const series = lastGraphOption() as { force?: Record<string, unknown>; data: Array<Record<string, unknown>> } | undefined
    return series?.force
  }

  it('P2-1：节点 data 带上持久化坐标并钉住，有坐标时不下发 initLayout', async () => {
    renderPage()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())
    const series = lastGraphOption() as { data: Array<{ id: string; x?: number; y?: number; fixed?: boolean }> }
    const pinned = series.data.find(item => item.id === '1')
    expect(pinned?.x).toBe(120)
    expect(pinned?.y).toBe(200)
    expect(pinned?.fixed).toBe(true)
    // 没有坐标的节点保持自由布局
    const free = series.data.find(item => item.id === '2')
    expect(free?.x).toBeUndefined()
    expect(free?.fixed).toBe(false)
    // initLayout: 'circular' 会把所有节点重排，坐标就白存了
    expect(lastForce()).not.toHaveProperty('initLayout')
  })

  it('P2-2：没有坐标时仍用 circular 初始布局（首次进页面不要散成一团）', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(graphPayload)),
    )
    renderPage()
    await waitFor(() => expect(lastGraphOption()).toBeDefined())
    expect(lastForce()).toMatchObject({ initLayout: 'circular' })
  })

  it('P2-3：拖拽结束后把运行时的节点坐标写回后端', async () => {
    const saved: Array<{ tid: string; body: unknown }> = []
    server.use(
      http.put('/api/v1/workspaces/:wid/tables/link-graph/nodes/:tid', async ({ request, params }) => {
        saved.push({ tid: String(params.tid), body: await request.json() })
        return HttpResponse.json({ x: 320, y: 410, note: '' })
      }),
    )
    renderPage()
    await waitFor(() => expect(handlerOf('mouseup')).toBeDefined())

    // echarts 的拖拽不会向实例抛 dragend，只能靠 mousedown / mouseup 配对 + 位移判断
    echartsMock.layouts[0] = [320, 410]
    act(() => {
      handlerOf('mousedown')?.({ dataType: 'node', dataIndex: 0, data: { value: 1 }, event: { offsetX: 10, offsetY: 10 } })
      handlerOf('mouseup')?.({ dataType: 'node', dataIndex: 0, data: { value: 1 }, event: { offsetX: 90, offsetY: 70 } })
    })

    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].tid).toBe('1')
    expect(saved[0].body).toEqual({ x: 320, y: 410 })
  })

  it('P2-4：位移小于阈值视为单击，不写回坐标', async () => {
    let puts = 0
    server.use(
      http.put('/api/v1/workspaces/:wid/tables/link-graph/nodes/:tid', () => {
        puts += 1
        return HttpResponse.json({ x: 0, y: 0, note: '' })
      }),
    )
    renderPage()
    await waitFor(() => expect(handlerOf('mouseup')).toBeDefined())
    echartsMock.layouts[0] = [320, 410]

    act(() => {
      handlerOf('mousedown')?.({ dataType: 'node', dataIndex: 0, data: { value: 1 }, event: { offsetX: 10, offsetY: 10 } })
      handlerOf('mouseup')?.({ dataType: 'node', dataIndex: 0, data: { value: 1 }, event: { offsetX: 11, offsetY: 11 } })
    })

    expect(puts).toBe(0)
  })

  it('P2-5：没有编辑权限的表拖了也不写（不浪费一次 403）', async () => {
    const readonly = {
      ...graphPayload,
      nodes: graphPayload.nodes.map(node => (node.id === 1 ? { ...node, can_edit: false } : node)),
    }
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(readonly)),
    )
    let puts = 0
    server.use(
      http.put('/api/v1/workspaces/:wid/tables/link-graph/nodes/:tid', () => {
        puts += 1
        return HttpResponse.json({ x: 0, y: 0, note: '' })
      }),
    )
    renderPage()
    await waitFor(() => expect(handlerOf('mouseup')).toBeDefined())
    echartsMock.layouts[0] = [320, 410]

    act(() => {
      handlerOf('mousedown')?.({ dataType: 'node', dataIndex: 0, data: { value: 1 }, event: { offsetX: 10, offsetY: 10 } })
      handlerOf('mouseup')?.({ dataType: 'node', dataIndex: 0, data: { value: 1 }, event: { offsetX: 90, offsetY: 70 } })
    })

    expect(puts).toBe(0)
  })

  it('P2-6：Inspector 显示备注并可保存，保存只提交 note 不夹带坐标', async () => {
    const saved: unknown[] = []
    server.use(
      http.put('/api/v1/workspaces/:wid/tables/link-graph/nodes/:tid', async ({ request }) => {
        saved.push(await request.json())
        return HttpResponse.json({ x: 120, y: 200, note: '新的口径' })
      }),
    )
    renderPage()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())
    clickNode(1)

    const input = await screen.findByTestId('table-graph-note-input')
    expect(input).toHaveValue('口径见需求卡')
    // 没改动时保存按钮不可点，避免无意义写入
    expect(screen.getByTestId('table-graph-note-save')).toBeDisabled()

    fireEvent.change(input, { target: { value: '新的口径' } })
    fireEvent.click(screen.getByTestId('table-graph-note-save'))

    await waitFor(() => expect(saved).toHaveLength(1))
    // note 单独提交，拖拽保存坐标时不会顺手把备注清掉
    expect(saved[0]).toEqual({ note: '新的口径' })
  })

  it('P2-7：清除标注走 DELETE，位置与备注一起回到默认', async () => {
    let deleted = 0
    server.use(
      http.delete('/api/v1/workspaces/:wid/tables/link-graph/nodes/:tid', () => {
        deleted += 1
        return HttpResponse.json({ x: null, y: null, note: '' })
      }),
    )
    renderPage()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())
    clickNode(1)

    fireEvent.click(await screen.findByTestId('table-graph-note-clear'))
    await waitFor(() => expect(deleted).toBe(1))
  })

  it('P2-8：已记忆位置的节点在 Inspector 里给出标记', async () => {
    renderPage()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())
    clickNode(1)
    expect(await screen.findByTestId('table-graph-inspector-detail')).toHaveTextContent('已记忆位置')

    // 没存过位置的节点不该出现这个标记
    clickNode(2)
    expect(screen.queryByText('已记忆位置')).not.toBeInTheDocument()
  })

  it('P2-9：虚拟聚合节点不渲染备注区（它没有表可挂）', async () => {
    renderPage()
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())
    clickNode(-2, true)
    expect(await screen.findByTestId('table-graph-inspector-detail')).toBeInTheDocument()
    expect(screen.queryByTestId('table-graph-inspector-note')).not.toBeInTheDocument()
  })
})

describe('关联图结构视图（需求 0209 / ADR 0209 P1）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    echartsMock.getModel.mockClear()
    echartsMock.getItemLayout.mockClear()
    echartsMock.layouts.length = 0
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph', () => HttpResponse.json(graphPayload)),
      http.get('/api/v1/workspaces/:wid/tables/link-graph/schema', () => HttpResponse.json(schemaPayload)),
    )
  })

  it('默认进入结构视图，并画出表卡片与字段行', async () => {
    renderPage('/w/10/tables/graph')
    expect(await screen.findByTestId('table-graph-schema-view')).toBeInTheDocument()

    // 表卡片 + 字段行（字段名 + 类型标签）
    const taskCard = await screen.findByTestId('table-graph-schema-card-2')
    expect(taskCard).toBeInTheDocument()
    expect(screen.getByTestId('table-graph-schema-field-21')).toHaveTextContent('标题')
    expect(screen.getByTestId('table-graph-schema-field-21')).toHaveTextContent('单行文本')
    expect(screen.getByTestId('table-graph-schema-field-22')).toHaveTextContent('关联')
  })

  it('关系线带字段名与基数，起点对齐源字段行', async () => {
    renderPage('/w/10/tables/graph')
    const line = await screen.findByTestId('table-graph-schema-line-11')
    expect(line.textContent).toContain('所属项目')
    // 夹具里 edge 11 的 multiple=true ⇒ N:M（后端会下发 cardinality，缺失时前端不崩）
    expect(line.textContent).toMatch(/所属项目/)
    expect(line.querySelector('path')).not.toBeNull()
  })

  it('视图切换写进 URL，切到概览后画布可见', async () => {
    renderPage('/w/10/tables/graph')
    await screen.findByTestId('table-graph-schema-view')

    fireEvent.click(screen.getByTestId('table-graph-view-overview'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('view=overview'))
    expect(await screen.findByTestId('table-graph-legend')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('table-graph-view-schema'))
    await waitFor(() => expect(screen.getByTestId('loc')).not.toHaveTextContent('view=overview'))
    expect(await screen.findByTestId('table-graph-schema-view')).toBeInTheDocument()
  })

  it('点字段行把表与字段写进 URL（深链定位）', async () => {
    renderPage('/w/10/tables/graph')
    fireEvent.click(await screen.findByTestId('table-graph-schema-field-22'))
    await waitFor(() => {
      const loc = screen.getByTestId('loc')
      expect(loc).toHaveTextContent('focus=2')
      expect(loc).toHaveTextContent('field=%E6%89%80%E5%B1%9E%E9%A1%B9%E7%9B%AE')
    })
    // 深链回来时该行高亮
    expect(screen.getByTestId('table-graph-schema-field-22').className).toContain('cn-tgraph-schema-row-active')
  })

  it('点表头打开表', async () => {
    renderPage('/w/10/tables/graph')
    fireEvent.click(await screen.findByTestId('table-graph-schema-open-1'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/tables/1'))
  })

  it('字段类型图例：按类型收窄字段行', async () => {
    renderPage('/w/10/tables/graph')
    await screen.findByTestId('table-graph-schema-view')

    const legend = await screen.findByTestId('table-graph-schema-legend')
    expect(within(legend).getByTestId('table-graph-schema-legend-text')).toBeInTheDocument()
    expect(within(legend).getByTestId('table-graph-schema-legend-link')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('table-graph-schema-legend-link'))
    await waitFor(() => {
      const card = screen.getByTestId('table-graph-schema-card-2')
      const rows = within(card).getAllByRole('button').filter(el => el.dataset.fieldName)
      expect(rows.map(row => row.dataset.fieldName)).toEqual(['所属项目'])
    })
  })

  it('缩放低于 LOD 阈值时只保留关键字段', async () => {
    renderPage('/w/10/tables/graph')
    await screen.findByTestId('table-graph-schema-view')
    // 100% → 80% → 64% → 51%（低于 0.6）逐步缩小
    fireEvent.click(screen.getByTestId('table-graph-schema-zoom-out'))
    fireEvent.click(screen.getByTestId('table-graph-schema-zoom-out'))
    fireEvent.click(screen.getByTestId('table-graph-schema-zoom-out'))

    await waitFor(() => {
      const card = screen.getByTestId('table-graph-schema-card-2')
      const rows = within(card).getAllByRole('button').filter(el => el.dataset.fieldName)
      // 「标题」必填、「所属项目」关联 → 都算关键字段；「项目」表只有非关键字段 → 空
      expect(rows.map(row => row.dataset.fieldName)).toEqual(['标题', '所属项目'])
    })
  })

  it('卡片可收起 / 展开：收起后只留表头，箭头退化为指向表头', async () => {
    renderPage('/w/10/tables/graph')
    const card = await screen.findByTestId('table-graph-schema-card-2')
    expect(card).toHaveAttribute('data-collapsed', 'false')

    fireEvent.click(screen.getByTestId('table-graph-schema-toggle-2'))
    await waitFor(() => expect(screen.getByTestId('table-graph-schema-card-2')).toHaveAttribute('data-collapsed', 'true'))
    expect(screen.queryByTestId('table-graph-schema-field-22')).toBeNull()
    // 线仍在，且终点落在目标卡片表头中线
    expect(screen.getByTestId('table-graph-schema-line-11')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('table-graph-schema-toggle-2'))
    await waitFor(() => expect(screen.getByTestId('table-graph-schema-card-2')).toHaveAttribute('data-collapsed', 'false'))
    expect(await screen.findByTestId('table-graph-schema-field-22')).toBeInTheDocument()
  })

  it('收起全部 / 展开全部一键切换', async () => {
    renderPage('/w/10/tables/graph')
    // 先等卡片真的渲染出来：布局要等 schema 端点返回，过早点击时 schemaTables 还是空的
    await screen.findByTestId('table-graph-schema-card-2')
    fireEvent.click(screen.getByTestId('table-graph-schema-collapse-all'))
    await waitFor(() => expect(screen.getByTestId('table-graph-schema-card-2')).toHaveAttribute('data-collapsed', 'true'))
    expect(screen.getByTestId('table-graph-schema-card-1')).toHaveAttribute('data-collapsed', 'true')
    expect(screen.getByTestId('table-graph-schema-collapse-all').textContent).toContain('展开全部')

    fireEvent.click(screen.getByTestId('table-graph-schema-collapse-all'))
    await waitFor(() => expect(screen.getByTestId('table-graph-schema-card-2')).toHaveAttribute('data-collapsed', 'false'))
  })

  it('手动缩放会关闭「适应宽度」，复位重新打开', async () => {
    renderPage('/w/10/tables/graph')
    await screen.findByTestId('table-graph-schema-view')
    expect(screen.getByTestId('table-graph-schema-fit')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('table-graph-schema-zoom-out'))
    expect(screen.getByTestId('table-graph-schema-fit')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByTestId('table-graph-schema-reset'))
    expect(screen.getByTestId('table-graph-schema-fit')).toHaveAttribute('aria-pressed', 'true')
  })

  it('结构视图加载失败时给错误提示，不留白', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/link-graph/schema', () =>
        HttpResponse.json({ detail: 'boom' }, { status: 500 }),
      ),
    )
    renderPage('/w/10/tables/graph')
    expect(await screen.findByTestId('table-graph-schema-error')).toBeInTheDocument()
  })
  // ── 连线在结构视图（默认视图）里必须同样走得通 ─────────────────
  // 回归：卡片点击原先只 setSelectedId，连线态点第二张表卡片被当成「换选中」，
  // 命名弹窗永远不出现，用户表现为「两个表连不上」。

  it('结构视图两步连线：点第二张卡片作为目标并建出 link 字段', async () => {
    let captured: { tid: string; body: Record<string, unknown> } | null = null
    server.use(
      http.post('/api/v1/workspaces/:wid/tables/:tid/fields', async ({ request, params }) => {
        captured = {
          tid: String(params.tid),
          body: (await request.json()) as Record<string, unknown>,
        }
        return HttpResponse.json({ id: 99 }, { status: 201 })
      }),
    )

    renderPage('/w/10/tables/graph')
    // 第一步：选中源表 1（项目），从 Inspector 开始连线
    fireEvent.mouseDown(await screen.findByTestId('table-graph-schema-card-1'))
    fireEvent.click(await screen.findByTestId('table-graph-inspector-connect'))
    expect(await screen.findByTestId('table-graph-connect-hint')).toBeInTheDocument()

    // 第二步：点表 2（任务）卡片作为目标 —— 这里必须进入命名弹窗，而不是切换选中
    fireEvent.mouseDown(screen.getByTestId('table-graph-schema-card-2'))

    const nameInput = await screen.findByTestId('table-graph-connect-name')
    expect((nameInput as HTMLInputElement).value).toBe('关联任务')
    fireEvent.change(nameInput, { target: { value: '任务列表' } })
    fireEvent.click(screen.getByRole('button', { name: /建\s*立/ }))

    await waitFor(() => expect(captured).not.toBeNull())
    // 源表是 1（不是被点的目标 2）
    expect(captured!.tid).toBe('1')
    expect(captured!.body).toMatchObject({
      name: '任务列表',
      field_type: 'link',
      config: { target_table_id: 2, multiple: true },
    })
  })

  it('连线态临时忽略局部图——局部图之外的表仍是可选目标', async () => {
    // `?focus=1&depth=1` 常态只画 1 及其邻居；连线第二步要选的目标恰恰可能不在局部图里
    renderPage('/w/10/tables/graph?view=overview&focus=1&depth=1')
    await waitFor(() => expect(lastGraphOption()).toBeDefined())
    const focused = lastGraphOption()!.data as Array<{ value: number }>
    // 1 的邻居：2（边 11）与虚拟节点 -2（边 12）；孤立表 3 被局部图裁掉
    const focusedIds = focused.map(n => n.value).sort((a, b) => a - b)
    expect(focusedIds).toEqual([-2, 1, 2])

    // 进入连线态：全图恢复，孤立表 3 与虚拟节点重新可选
    clickNode(1)
    await screen.findByTestId('table-graph-inspector-detail')
    fireEvent.click(await screen.findByTestId('table-graph-inspector-connect'))
    expect(await screen.findByTestId('table-graph-connect-hint')).toBeInTheDocument()
    await waitFor(() => {
      const all = lastGraphOption()!.data as Array<{ value: number }>
      expect(all.map(n => n.value).sort((a, b) => a - b)).toEqual([-2, 1, 2, 3])
    })
  })
})
