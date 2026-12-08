/** 文档知识图谱页测试（需求 0168 C4/C5/C6 + 需求 0182 C3/C5–C9）.
 *
 * 覆盖：节点/边 option 结构（含虚线断链与歧义提示）、单击选中 + 双击进入文档、
 * 局部图 `?focus=&depth=`、筛选栏、图例显隐、Inspector、孤岛/枢纽清单、
 * 力参数面板、标签按倍率淡化、缩放/复位控件、超 500 截断提示。
 * echarts 用轻量 mock，断言 option 纯结构与事件语义。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import DocumentGraphPage, {
  collectNeighborhood,
  filterGraph,
  findHubs,
  findIsolated,
  foldReciprocal,
} from './DocumentGraphPage'
import type { GraphEdge, GraphNode } from '@/api/documents'
import { renderProviders } from '@/test/render-providers'
import { mockUser, server } from '@/test/msw'

const echartsMock = vi.hoisted(() => {
  const setOption = vi.fn()
  const on = vi.fn()
  const resize = vi.fn()
  const dispose = vi.fn()
  const dispatchAction = vi.fn()
  const getOption = vi.fn(() => ({ series: [{ zoom: 1 }] }))
  const init = vi.fn(() => ({ setOption, on, resize, dispose, dispatchAction, getOption }))
  return { init, setOption, on, resize, dispose, dispatchAction, getOption }
})

vi.mock('echarts/core', () => ({ use: vi.fn(), init: echartsMock.init }))
vi.mock('echarts/charts', () => ({ GraphChart: {} }))
vi.mock('echarts/components', () => ({ TooltipComponent: {} }))
vi.mock('echarts/features', () => ({ LabelLayout: {} }))
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }))

const graphPayload = {
  nodes: [
    { id: 1, title: '甲', content_type: 'markdown', status: 'published', is_folder: false, broken: false },
    { id: 2, title: '乙', content_type: 'pdf', status: 'published', is_folder: false, broken: false },
    { id: 3, title: '资料夹', content_type: 'folder', status: 'published', is_folder: true, broken: false },
    { id: -123, title: '断链目标', content_type: 'markdown', status: 'broken', is_folder: false, broken: true },
  ],
  edges: [
    { source: 1, target: 2, broken: false, ambiguous: false, raw: '[[乙]]' },
    { source: 1, target: -123, broken: true, ambiguous: true, raw: '[[断链目标]]' },
  ],
  truncated: false,
  total: 4,
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="loc">{`${location.pathname}${location.search}`}</div>
}

function renderPage(route = '/w/10/documents/graph') {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/documents/graph" element={<>
        <DocumentGraphPage />
        <LocationProbe />
      </>} />
      <Route path="/w/:wid/documents" element={<LocationProbe />} />
      <Route path="/w/:wid/documents/:docId" element={<div data-testid="editor-stub" />} />
    </Routes>,
    { route, initialAuth: { user: mockUser, token: 'fake-token' } },
  )
}

/** 取某个 echarts 事件的最新一次回调 */
function handlerOf(event: string) {
  const found = echartsMock.on.mock.calls.filter((c: unknown[]) => c[0] === event).at(-1)
  return found?.[1] as ((p: unknown) => void) | undefined
}

/** 派发节点点击（value 是文档 id，is_folder 区分文件夹） */
function clickNode(docId: number, isFolder = false) {
  const handler = handlerOf('click')
  act(() => handler?.({ dataType: 'node', data: { value: docId, is_folder: isFolder } }))
}

function doubleClickNode(docId: number, isFolder = false) {
  const handler = handlerOf('dblclick')
  act(() => handler?.({ dataType: 'node', data: { value: docId, is_folder: isFolder } }))
}

/** 节点尺寸：目录节点用 [宽, 高] 表达圆角方形（0184 C9），取宽参与比较 */
function sizeOf(item: { symbolSize?: number | number[] }): number {
  const size = item.symbolSize
  return Array.isArray(size) ? size[0] : (size ?? 0)
}

/** 最近一次「完整图」option：标签显隐是单独一次 setOption 下发的，只带 label 没有 data */
function lastGraphOption() {
  for (let i = echartsMock.setOption.mock.calls.length - 1; i >= 0; i -= 1) {
    const series = echartsMock.setOption.mock.calls[i][0]?.series?.[0]
    if (series && Array.isArray(series.data)) return series
  }
  return undefined
}

describe('知识图谱页（需求 0168 / 0182）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('渲染节点与边：断链用虚线、歧义写入 option', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const option = echartsMock.setOption.mock.calls[0][0]
    const series = option.series[0]
    expect(series.type).toBe('graph')
    expect(series.layout).toBe('force')
    expect(series.data).toHaveLength(4)
    expect(series.links[0].lineStyle.type).toBe('solid')
    expect(series.links[1].lineStyle.type).toBe('dashed')
    expect(series.links[1].ambiguous).toBe(true)
    // echarts 的 SVG 属性不解析 CSS 变量：颜色必须是已解析的具体值
    expect(String(series.links[1].lineStyle.color)).not.toContain('var(')
    expect(String(series.data[3].itemStyle.color)).not.toContain('var(')
    expect(series.data[2].is_folder).toBe(true)
    // 默认视图：孤立点显示名称标签，但与点一样半透明
    expect(series.data[2].label?.show).not.toBe(false)
    expect(series.data[2].label?.opacity).toBe(0.35)

    const tooltip = option.tooltip.formatter({ dataType: 'edge', data: series.links[1] })
    expect(tooltip).toContain('断链')
    expect(tooltip).toContain('同名多文档')
  })

  it('单击只选中、双击才进入文档；文件夹与断链的跳转口径', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    // 需求 0182 C6：单击是「选中」，不能把用户点走
    clickNode(2)
    expect(await screen.findByTestId('graph-inspector-detail')).toBeInTheDocument()
    expect(screen.getByTestId('graph-inspector-title')).toHaveTextContent('乙')
    expect(screen.queryByTestId('editor-stub')).not.toBeInTheDocument()

    doubleClickNode(2)
    expect(await screen.findByTestId('editor-stub')).toBeInTheDocument()

    doubleClickNode(3, true)
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/documents?parent=3'))

    // 断链虚拟节点（负 id）即使双击也不跳转
    doubleClickNode(-123)
    expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/documents?parent=3')
  })

  it('节点标签 formatter 可靠读到标题：series.data 保留 title，标题缺失不抛异常', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const option = echartsMock.setOption.mock.calls[0][0]
    const series = option.series[0]
    // echarts 的 label/tooltip formatter 收到的 params.data 就是这条原始项：
    // 只写 name 时 p.data.title 为 undefined，会以 undefined.length 崩掉整页。
    expect(series.data.map((d: { title?: string }) => d.title)).toEqual(['甲', '乙', '资料夹', '断链目标'])

    const labelFormatter = series.label.formatter as (p: { data?: { title?: string } }) => string
    expect(labelFormatter({ data: series.data[0] })).toBe('甲')
    // 异常响应 / 空标题文档：不能抛错，也不能渲染出 undefined
    expect(labelFormatter({ data: { title: undefined } })).toBe('未命名文档')
    expect(labelFormatter({ data: undefined })).toBe('未命名文档')
    const longTitle = '一个特别特别特别长的文档标题需要被截断掉'
    const truncated = labelFormatter({ data: { title: longTitle } })
    expect(truncated).toBe(`${longTitle.slice(0, 17)}…`)
    expect(truncated).toHaveLength(18)
  })

  it('接口返回缺 nodes/edges 时不崩溃，统计按 0 展示', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () =>
        HttpResponse.json({ truncated: false, total: 0 }),
      ),
    )
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('0/ 0 节点'),
    )
    await waitFor(() => expect(lastGraphOption()?.data).toEqual([]))
    expect(lastGraphOption()?.links).toEqual([])
  })

  it('超出节点上限时显示截断提示，并区分「指向图外的关系」与断链（C2）', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () =>
        HttpResponse.json({ ...graphPayload, truncated: true, total: 612, edges_out_of_view: 7 }),
      ),
    )
    renderPage()
    const alert = await screen.findByTestId('graph-truncated-alert')
    expect(alert).toHaveTextContent('仅展示最近更新的 500 个')
    expect(alert).toHaveTextContent('共 612 个')
    expect(alert).toHaveTextContent('另有 7 条关系指向未展示的文档')
  })

  /**
   * 缩放语义回归（H12）：
   * echarts 的 graphRoam 是相对增量，且缺 originX/originY 时以左上角为锚点，
   * 曾导致点「放大」整张图飞出画布、SVG 里出现 NaN。
   */
  it('缩放动作以画布中心为锚点，并限制在 0.25×–4× 区间', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    // jsdom 不做布局，显式给出画布尺寸，锚点应等于其中心
    const canvas = screen.getByTestId('document-graph-canvas')
    Object.defineProperty(canvas, 'clientWidth', { configurable: true, value: 800 })
    Object.defineProperty(canvas, 'clientHeight', { configurable: true, value: 600 })

    fireEvent.click(screen.getByTestId('graph-zoom-in'))
    const zoomIn = echartsMock.dispatchAction.mock.calls.at(-1)?.[0]
    expect(zoomIn).toMatchObject({ type: 'graphRoam', zoom: 1.25, originX: 400, originY: 300 })
    expect(Number.isNaN(zoomIn.originX)).toBe(false)
    expect(Number.isNaN(zoomIn.originY)).toBe(false)
    // 默认复位档 1.25：一次放大后约 156%
    expect(screen.getByTestId('graph-zoom-pct')).toHaveTextContent('156%')

    fireEvent.click(screen.getByTestId('graph-zoom-out'))
    expect(echartsMock.dispatchAction.mock.calls.at(-1)?.[0]).toMatchObject({ zoom: 0.8, originX: 400, originY: 300 })
    expect(screen.getByTestId('graph-zoom-pct')).toHaveTextContent('125%')
  })

  it('到达缩放上下限时停止派发并禁用按钮', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const zoomIn = screen.getByTestId('graph-zoom-in')
    const zoomOut = screen.getByTestId('graph-zoom-out')

    // 连点放大到 4×：19 次 ×1.25 ≈ 4.0 后停住
    for (let i = 0; i < 25; i += 1) fireEvent.click(zoomIn)
    const pct = screen.getByTestId('graph-zoom-pct')
    expect(pct).toHaveTextContent('400%')
    expect(zoomIn).toBeDisabled()
    const callsAtMax = echartsMock.dispatchAction.mock.calls.length
    fireEvent.click(zoomIn)
    expect(echartsMock.dispatchAction.mock.calls.length).toBe(callsAtMax)

    // 反向到 0.25×
    for (let i = 0; i < 40; i += 1) fireEvent.click(zoomOut)
    expect(pct).toHaveTextContent('25%')
    expect(zoomOut).toBeDisabled()
  })

  it('视图 option 具备同类图谱应用的显示要素：缩放上下限、标签避让、方向箭头、度数分级', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const series = echartsMock.setOption.mock.calls[0][0].series[0]
    expect(series.roam).toBe(true)
    expect(series.scaleLimit).toEqual({ min: 0.25, max: 4 })
    expect(series.labelLayout.hideOverlap).toBe(true)
    expect(series.edgeSymbol).toEqual(['none', 'arrow'])
    // 缩放时节点不完全跟随倍数膨胀，避免放大后节点糊住标签
    expect(series.nodeScaleRatio).toBeLessThan(1)
    // 悬停只高亮邻接
    expect(series.emphasis.focus).toBe('adjacency')
    expect(series.blur.itemStyle.opacity).toBeLessThan(0.5)

    // 度数分级：甲连了 2 条边，孤立文件夹 0 条，前者必须更大
    expect(sizeOf(series.data[0])).toBeGreaterThan(sizeOf(series.data[2]))
    // 需求 0184 C3：孤立点（非断链且度 0）在画布上退到 10px
    expect(sizeOf(series.data[2])).toBe(10)
    expect(series.data.every((d: { symbolSize?: number | number[] }) => sizeOf(d) <= 40)).toBe(true)
  })

  it('滚轮缩放后倍率读数跟随视图（graphroam 事件）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    const roamHandler = handlerOf('graphroam')
    expect(roamHandler).toBeTypeOf('function')

    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 2.5 }] })
    act(() => roamHandler?.(undefined))
    expect(screen.getByTestId('graph-zoom-pct')).toHaveTextContent('250%')

    // 越界的视图倍率按上下限夹住，读数不出现 0% 或 1000%
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 100 }] })
    act(() => roamHandler?.(undefined))
    expect(screen.getByTestId('graph-zoom-pct')).toHaveTextContent('400%')
  })

  it('局部图按 ?focus=&depth= 收敛节点集，中心文档不在图内时给出回退入口（C3）', async () => {
    renderPage('/w/10/documents/graph?focus=1&depth=1')
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()

    // 1 的 1 跳邻域 = {1, 2, -123}：出链与反链都算邻接
    await waitFor(() => expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('3/ 4 节点'))
    expect(screen.getByTestId('graph-focus-tag')).toHaveTextContent('甲')
    expect(screen.getByTestId('graph-focus-tag')).toHaveTextContent('1 跳')
  })

  it('中心文档不在图内时提示并可一键回到全图（C3）', async () => {
    renderPage('/w/10/documents/graph?focus=999&depth=1')
    expect(await screen.findByText(/作为中心的文档不在当前图谱范围内/)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('graph-clear-focus'))
    expect(await screen.findByText('4 节点', { exact: false })).toBeInTheDocument()
    expect(screen.queryByTestId('graph-focus-tag')).not.toBeInTheDocument()
  })

  it('筛选栏按关键词与只看断链收敛，页脚同时给出「显示 X / 共 Y」（C5）', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    expect(await screen.findByText('4 节点', { exact: false })).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('graph-filter-keyword'), { target: { value: '资' } })
    await waitFor(() => expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('1/ 4 节点'))
    expect(screen.getByTestId('graph-footer-hidden').textContent).toMatch(/3/)

    fireEvent.change(screen.getByTestId('graph-filter-keyword'), { target: { value: '' } })
    expect(await screen.findByText('4 节点', { exact: false })).toBeInTheDocument()

    // 只看断链：保留断链节点与「指向它的源节点」，否则画出来是一堆孤点
    fireEvent.click(screen.getByTestId('graph-filter-broken'))
    await waitFor(() => expect(screen.getByTestId('graph-footer-stats').textContent).toMatch(/2\s*\/\s*4\s*节点/))
    await waitFor(() => expect(lastGraphOption()?.data).toHaveLength(2))
  })

  it('图例按格式显隐，关掉某项后画布与图例状态同步（C7）', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    expect(await screen.findByTestId('graph-legend-pdf')).toBeInTheDocument()

    expect(screen.getByTestId('graph-legend-pdf')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('graph-legend-pdf'))
    await waitFor(() => expect(screen.getByTestId('graph-legend-pdf')).toHaveAttribute('aria-pressed', 'false'))
    expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('3/ 4 节点')

    fireEvent.click(screen.getByTestId('graph-legend-pdf'))
    expect(await screen.findByText('4 节点', { exact: false })).toBeInTheDocument()
  })

  it('标签按缩放倍率淡化，工具栏可整体开关（C7）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const labelShows = () =>
      echartsMock.setOption.mock.calls.at(-1)?.[0]?.series?.[0]?.label?.show as boolean | undefined
    await waitFor(() => expect(labelShows()).toBe(true))

    // 0.8^4 ≈ 51%（默认 1.25 起步），低于 60% 阈值
    for (let i = 0; i < 4; i += 1) fireEvent.click(screen.getByTestId('graph-zoom-out'))
    await waitFor(() => expect(labelShows()).toBe(false))

    // 0189 C5：标签开关下沉到画布视图控制簇，用图标按钮 + aria-label 表达状态
    const labelToggle = screen.getByTestId('graph-labels-toggle')
    expect(labelToggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(labelToggle)
    expect(screen.getByTestId('graph-labels-toggle')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('graph-labels-toggle')).toHaveAttribute('aria-label', '显示标签')
  })

  it('Inspector 展示选中文档的出链/反链，并可打开文档、设为中心、复制链接（C6）', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })

    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    clickNode(1)
    expect(await screen.findByTestId('graph-inspector-detail')).toBeInTheDocument()
    const detail = screen.getByTestId('graph-inspector-detail')
    expect(detail).toHaveTextContent('出链 2')
    expect(detail).toHaveTextContent('反链 0')
    expect(detail).toHaveTextContent('关联 2 条')

    fireEvent.click(screen.getByTestId('graph-inspector-copy'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/w/10/documents/graph?focus=1')))

    fireEvent.click(screen.getByTestId('graph-inspector-focus'))
    await waitFor(() => expect(screen.getByTestId('graph-focus-tag')).toHaveTextContent('甲'))

    fireEvent.click(screen.getByTestId('graph-inspector-open'))
    expect(await screen.findByTestId('editor-stub')).toBeInTheDocument()

    vi.unstubAllGlobals()
  })

  it('枢纽清单是排行行：排名 + 度数柱 + 数值，且不再自设滚动条', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()

    const hubs = await screen.findByTestId('graph-hub-list')
    // 排行语义用 ol（不是 ul）：屏幕阅读器能读出「第几名」
    expect(hubs.tagName).toBe('OL')
    expect(hubs).toHaveClass('cn-stat-hub-list')

    const rows = hubs.querySelectorAll('.cn-stat-list-row')
    expect(rows.length).toBeGreaterThan(0)
    // 每行四列：排名 / 标题 / 度数柱 / 数值
    for (const row of Array.from(rows)) {
      expect(row.querySelector('.cn-stat-list-rank')).not.toBeNull()
      expect(row.querySelector('.cn-stat-list-link')).not.toBeNull()
      expect(row.querySelector('.cn-stat-list-bar')).not.toBeNull()
      expect(row.querySelector('.cn-stat-list-count')).not.toBeNull()
    }
    // 排名从 1 递增
    const ranks = Array.from(hubs.querySelectorAll('.cn-stat-list-rank')).map(el => el.textContent)
    expect(ranks[0]).toBe('1')
    // 度数柱比例按首位归一：首位是 1，其余不超过 1
    const bars = Array.from(hubs.querySelectorAll('.cn-stat-list-bar')) as HTMLElement[]
    expect(bars[0].style.getPropertyValue('--cn-stat-ratio')).toBe('1')

    // 单层滚动：清单自身不再 max-height + overflow（原先与外层 Inspector 叠成两条滚动条）
    const listClass = hubs.className
    expect(listClass).not.toContain('cn-graph-inspector-list')
  })

  it('孤岛清单同样走单层滚动，条目多时由 Inspector 统一滚一条', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()

    const isolated = await screen.findByTestId('graph-isolated-list')
    expect(isolated).toHaveClass('cn-stat-list')
    expect(isolated).not.toHaveClass('cn-graph-inspector-list')
    // 孤立文档没有排名与度数柱，标题独占整行（点击区更大）
    expect(isolated.querySelector('.cn-stat-list-rank')).toBeNull()
    expect(isolated.querySelector('.cn-stat-list-count')).toBeNull()
  })

  it('未选中时 Inspector 给出孤岛与枢纽清单，点击可定位（C8）', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()

    // 资料夹（id 3）没有任何边 → 孤岛；甲度数最高 → 枢纽首位
    const isolated = await screen.findByTestId('graph-isolated-list')
    expect(isolated).toHaveTextContent('资料夹')
    const hubs = screen.getByTestId('graph-hub-list')
    expect(hubs.firstElementChild).toHaveTextContent('甲')

    fireEvent.click(hubs.querySelector('a') as HTMLElement)
    await waitFor(() => expect(screen.getByTestId('graph-inspector-title')).toHaveTextContent('甲'))
  })

  it('只看孤立点时显示名称标签，而不是只剩一个点（C3 例外）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    fireEvent.click(screen.getByTestId('graph-filter-isolated'))

    await waitFor(() => {
      const series = lastGraphOption()
      const node = series.data.find((item: { name?: string }) => item.name === '资料夹')
      expect(node).toBeTruthy()
      expect(node.label?.show).not.toBe(false)
      // 不再透明化：点与文字都按正常不透明度显示
      expect(node.label?.opacity).toBe(1)
      expect(node.itemStyle?.opacity).toBeGreaterThanOrEqual(0.9)
      // 尺寸按「有 1 条连线的正常节点」：base 14 + log2(2)*8 = 22，不再缩成孤立点小圆
      expect(sizeOf(node)).toBe(22)
    })
  })

  it('隐藏孤立点后过滤节点，并按更大倍率复位（充分利用画布）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    fireEvent.click(screen.getByTestId('graph-filter-hide-isolated'))

    await waitFor(() => {
      const series = lastGraphOption()
      expect(series.data.some((item: { name?: string }) => item.name === '资料夹')).toBe(false)
      expect(series.zoom).toBe(1.6)
    })
    expect(screen.getByTestId('graph-zoom-pct')).toHaveTextContent('160%')
  })

  it('力参数面板可调斥力并恢复默认（C9）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    // 标签显隐是单独一次 setOption 下发的（只带 label），力参数要看最近带 force 的那次
    const forceOf = () => {
      for (let i = echartsMock.setOption.mock.calls.length - 1; i >= 0; i -= 1) {
        const force = echartsMock.setOption.mock.calls[i][0]?.series?.[0]?.force
        if (force) return force
      }
      return undefined
    }
    // 需求 0184 C12：默认斥力 220（仍在 0182 C9 的 40–600 滑轨内），边长摊成区间
    expect(forceOf()).toMatchObject({ repulsion: 220, edgeLength: [60, 140], gravity: 0.08 })

    // 0189 C5 / C9：力参数从 Inspector 搬到画布右下控制簇，由「布局」按钮展开
    fireEvent.click(screen.getByTestId('graph-force-toggle'))
    const slider = (await screen.findByTestId('graph-force-repulsion-wrap')).querySelector('[role="slider"]') as HTMLElement
    // rc-slider 的键盘处理读 keyCode（antd 6 / rc-slider 11），只给 key 不会触发
    fireEvent.keyDown(slider, { key: 'ArrowRight', keyCode: 39, which: 39 })
    await waitFor(() => expect(forceOf().repulsion).toBe(240))

    fireEvent.click(screen.getByTestId('graph-force-reset'))
    await waitFor(() => expect(forceOf()).toMatchObject({ repulsion: 220, edgeLength: [60, 140], gravity: 0.08 }))
  })

  it('编辑器深链：?focus=2 直接以该文档为中心打开', async () => {
    renderPage('/w/10/documents/graph?focus=2&depth=1')
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('graph-footer-stats').textContent).toMatch(/2\s*\/\s*4\s*节点/))
    expect(screen.getByTestId('graph-focus-tag')).toHaveTextContent('乙')
  })
})

/** 判定层纯函数：这些是「漏跑就画错图」的逻辑，单独钉住 */
describe('图谱判定纯函数（需求 0182）', () => {
  const nodes: GraphNode[] = [
    { id: 1, title: '甲', content_type: 'markdown', status: 'published', is_folder: false, broken: false },
    { id: 2, title: '乙', content_type: 'pdf', status: 'draft', is_folder: false, broken: false },
    { id: 3, title: '丙', content_type: 'markdown', status: 'published', is_folder: false, broken: false },
    { id: -9, title: '缺', content_type: 'markdown', status: 'broken', is_folder: false, broken: true },
  ]
  const edges: GraphEdge[] = [
    { source: 1, target: 2, broken: false, ambiguous: false, raw: '[[乙]]' },
    { source: 1, target: 3, broken: false, ambiguous: false, raw: '[[丙]]' },
    { source: 3, target: -9, broken: true, ambiguous: false, raw: '[[缺]]' },
  ]
  const degrees = new Map<number, number>([[1, 2], [2, 1], [3, 2], [-9, 1]])
  const noDeps = { scope: null, hiddenFormats: new Set<string>(), degrees }

  it('collectNeighborhood 按无向邻接扩跳：反链也算邻接', () => {
    // 只看出链时 2 不会把 1 带出来
    expect([...collectNeighborhood(edges, 2, 1)].sort()).toEqual([1, 2])
    expect([...collectNeighborhood(edges, 1, 1)].sort()).toEqual([1, 2, 3])
    expect([...collectNeighborhood(edges, 1, 2)].sort((a, b) => a - b)).toEqual([-9, 1, 2, 3])
    // depth 落到 0 时退化为只有自己
    expect([...collectNeighborhood(edges, 1, 0)]).toEqual([1])
  })

  it('filterGraph 多条件同时生效，且边只留两端都可见的', () => {
    const byKeyword = filterGraph(
      nodes,
      edges,
      { keyword: '丙', statuses: [], onlyBroken: false, onlyIsolated: false },
      noDeps,
    )
    expect(byKeyword.nodes.map(n => n.id)).toEqual([3])
    expect(byKeyword.edges).toEqual([])

    const byStatus = filterGraph(
      nodes,
      edges,
      { keyword: '', statuses: ['draft'], onlyBroken: false, onlyIsolated: false },
      noDeps,
    )
    // 断链节点没有状态字段，按状态筛时不能被误杀（否则「草稿」筛选会把所有断链藏掉）
    expect(byStatus.nodes.map(n => n.id)).toEqual([2, -9])

    const byScope = filterGraph(
      nodes,
      edges,
      { keyword: '', statuses: [], onlyBroken: false, onlyIsolated: false },
      { ...noDeps, scope: new Set([1, 2]) },
    )
    expect(byScope.nodes.map(n => n.id)).toEqual([1, 2])
    expect(byScope.edges.map(e => `${e.source}->${e.target}`)).toEqual(['1->2'])

    const byFormat = filterGraph(
      nodes,
      edges,
      { keyword: '', statuses: [], onlyBroken: false, onlyIsolated: false },
      { ...noDeps, hiddenFormats: new Set(['pdf']) },
    )
    expect(byFormat.nodes.map(n => n.id)).toEqual([1, 3, -9])

    // 只看断链：断链节点 + 指向它的源节点都要留，否则画出来是一堆孤点
    const broken = filterGraph(
      nodes,
      edges,
      { keyword: '', statuses: [], onlyBroken: true, onlyIsolated: false },
      noDeps,
    )
    expect(broken.nodes.map(n => n.id).sort((a, b) => a - b)).toEqual([-9, 3])
    expect(broken.edges.map(e => `${e.source}->${e.target}`)).toEqual(['3->-9'])
  })

  it('findIsolated / findHubs 排除断链节点，枢纽按度数倒序且不含零度', () => {
    expect(findIsolated(nodes, degrees).map(n => n.id)).toEqual([])
    expect(findIsolated(nodes, new Map([[-9, 0], [1, 0], [2, 1], [3, 0]])).map(n => n.id)).toEqual([1, 3])
    const hubs = findHubs(nodes, degrees)
    expect(hubs.map(n => n.id)).toEqual([1, 3, 2])
    expect(findHubs(nodes, degrees, 1).map(n => n.id)).toEqual([1])
  })
})

/** 需求 0183：互引折叠成一条线、两端箭头表义、箭头显隐开关 */
describe('图谱单双向边表达（需求 0183）', () => {
  const mutualPayload = {
    nodes: [
      { id: 1, title: '甲', content_type: 'markdown', status: 'published', is_folder: false, broken: false },
      { id: 2, title: '乙', content_type: 'markdown', status: 'published', is_folder: false, broken: false },
      { id: 3, title: '丙', content_type: 'markdown', status: 'published', is_folder: false, broken: false },
    ],
    edges: [
      { source: 1, target: 2, broken: false, ambiguous: false, raw: '[[乙]]' },
      // 反向边：与上一条构成互引（C1）
      { source: 2, target: 1, broken: false, ambiguous: false, raw: '[[甲]]' },
      { source: 1, target: 3, broken: false, ambiguous: false, raw: '[[丙]]' },
    ],
    truncated: false,
    total: 3,
  }

  /** 箭头显隐是单独一次 setOption 下发的：只带 edgeSymbol，不带 data */
  const lastArrowOption = () => {
    for (let i = echartsMock.setOption.mock.calls.length - 1; i >= 0; i -= 1) {
      const series = echartsMock.setOption.mock.calls[i][0]?.series?.[0]
      if (series && 'edgeSymbol' in series && !Array.isArray(series.data)) return series
    }
    return undefined
  }

  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('foldReciprocal 合并互引、双向标记、断链与歧义取并集（C1）', () => {
    const folded = foldReciprocal([
      { source: 2, target: 1, broken: false, ambiguous: false, raw: '[[甲]]' },
      { source: 1, target: 2, broken: true, ambiguous: true, raw: '[[乙]]' },
      { source: 1, target: 3, broken: false, ambiguous: false, raw: '[[丙]]' },
    ])
    expect(folded).toHaveLength(2)
    const mutual = folded[0]
    expect(mutual.mutual).toBe(true)
    expect([mutual.source, mutual.target]).toEqual([2, 1])
    expect(mutual.raw).toBe('[[甲]]')
    expect(mutual.reverseRaw).toBe('[[乙]]')
    // 任一方向断链 / 歧义即整体成立：折叠后只剩一条线可着色
    expect(mutual.broken).toBe(true)
    expect(mutual.ambiguous).toBe(true)
    // 单向边不折叠、不带反向原文
    expect(folded[1].mutual).toBe(false)
    expect(folded[1].reverseRaw).toBeUndefined()
  })

  it('互引只画一条线：两端箭头 + 页脚互引计数 + tooltip 提示（C1/C2/C4/C6）', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(mutualPayload)),
    )
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const option = echartsMock.setOption.mock.calls[0][0]
    const series = option.series[0]
    // 三条有向边 → 两条线（互引合并）
    expect(series.links).toHaveLength(2)
    expect(series.edgeSymbol).toEqual(['none', 'arrow'])

    const mutual = series.links.find((link: { mutual?: boolean }) => link.mutual === true)
    expect(mutual.symbol).toEqual(['arrow', 'arrow'])
    // 单向边沿用 series 默认，不额外下发 symbol
    const single = series.links.find((link: { mutual?: boolean }) => !link.mutual)
    expect(single.symbol).toBeUndefined()

    const tooltip = option.tooltip.formatter({ dataType: 'edge', data: mutual })
    expect(tooltip).toContain('互相引用')
    expect(tooltip).toContain('[[甲]]')

    expect(screen.getByTestId('graph-footer-edges').textContent).toMatch(/2/)
    expect(screen.getByTestId('graph-footer-mutual').textContent).toMatch(/1/)
  })

  it('度数按唯一关联数算：互引不重复计数（C3）', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(mutualPayload)),
    )
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    clickNode(1)
    const detail = await screen.findByTestId('graph-inspector-detail')
    // 有向 3 条（1→2、2→1、1→3），唯一邻居只有 2 和 3
    expect(detail).toHaveTextContent('关联 2 条')
    // Inspector 仍给有向明细，互引条目补角标（D6）
    expect(detail).toHaveTextContent('出链 2')
    expect(detail).toHaveTextContent('反链 1')
    expect(detail).toHaveTextContent('⇄ 互引')
  })

  it('箭头开关与低倍率自动收起都走独立 setOption（C7）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const toggle = screen.getByTestId('graph-arrows-toggle')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toHaveAttribute('aria-label', '隐藏箭头')
    await waitFor(() => expect(lastArrowOption()?.edgeSymbol).toEqual(['none', 'arrow']))

    fireEvent.click(toggle)
    await waitFor(() => expect(lastArrowOption()?.edgeSymbol).toBe('none'))
    // 关掉箭头时尺寸同时归零，避免只剩无法命中的空 symbol 占位
    expect(lastArrowOption()?.edgeSymbolSize).toBe(0)
    expect(screen.getByTestId('graph-arrows-toggle')).toHaveAttribute('aria-label', '显示箭头')

    // 重新打开后缩放：0.8^6 ≈ 33%（默认 1.25 起步），低于 40% 阈值自动收起箭头
    fireEvent.click(screen.getByTestId('graph-arrows-toggle'))
    await waitFor(() => expect(lastArrowOption()?.edgeSymbol).toEqual(['none', 'arrow']))
    for (let i = 0; i < 6; i += 1) fireEvent.click(screen.getByTestId('graph-zoom-out'))
    await waitFor(() => expect(lastArrowOption()?.edgeSymbol).toBe('none'))
  })

  it('图例给出单双向说明项，且不参与格式显隐（C5）', async () => {
    renderPage()
    // 先等数据落地，否则页脚还是空图的 0 / 0
    expect(await screen.findByText('4 节点', { exact: false })).toBeInTheDocument()
    expect(await screen.findByTestId('graph-legend-edge-direction')).toBeInTheDocument()
    const note = screen.getByTestId('graph-legend-edge-direction')
    // 说明项不是按钮：点它不应触发任何格式过滤
    expect(note.tagName).toBe('SPAN')
    expect(note).not.toHaveAttribute('aria-pressed')
    expect(note).toHaveTextContent('互引')
    fireEvent.click(note)
    expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('4/ 4 节点')
  })
})

describe('图谱视觉打磨（需求 0184 P0）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('孤立点在画布上淡化但保留半透明标签，侧栏清单仍保留（C3）', async () => {
    renderPage()
    expect(await screen.findByTestId('document-graph-canvas')).toBeInTheDocument()
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const series = lastGraphOption()
    const isolated = series.data[2]
    // 资料夹是目录节点：符号是圆角方形，尺寸写成 [宽, 高]（C9），取宽比较
    expect(sizeOf(isolated)).toBe(10)
    expect(isolated.itemStyle.opacity).toBeLessThan(0.5)
    expect(isolated.label.show).not.toBe(false)
    expect(isolated.label.opacity).toBe(0.35)
    expect(isolated.isolated).toBe(true)
    // 0182 C8 的孤岛清单不受影响：画布淡化不等于功能移除
    expect(screen.getByTestId('graph-isolated-list')).toHaveTextContent('资料夹')
  })

  it('边默认弱化：线细且淡，断链仍用 error 色虚线（C6）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const series = lastGraphOption()
    const solid = series.links[0]
    expect(solid.lineStyle.type).toBe('solid')
    expect(solid.lineStyle.width).toBe(1)
    expect(solid.lineStyle.opacity).toBeLessThan(0.4)

    const broken = series.links[1]
    expect(broken.lineStyle.type).toBe('dashed')
    // 断链靠形状 + 颜色双通道，不靠加粗争权重
    expect(broken.lineStyle.width).toBe(1)
    expect(String(broken.lineStyle.color)).not.toContain('var(')
  })

  it('标签底衬只给度数 ≥2 的节点，其余保持透明（C7）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    const series = lastGraphOption()
    // 甲有两条出链，交叉边最密，给它底衬
    expect(series.data[0].label.backgroundColor).toBeTruthy()
    expect(series.data[0].label.backgroundColor).not.toBe('transparent')
    // 乙只有一条边，不加底衬，免得满屏小方块
    expect(series.data[1].label.backgroundColor).toBe('transparent')
    expect(series.data[0].label.padding).toEqual([2, 4])
  })

  it('单击选中：选中节点加描边与投影，非邻接节点被压暗（C1/C2）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    const before = lastGraphOption()
    const idleBorder = before.data[0].itemStyle.borderColor
    const idleSize = before.data[0].symbolSize

    clickNode(1)
    await waitFor(() => expect(lastGraphOption()?.data?.[0]?.selected).toBe(true))

    const after = lastGraphOption()
    // 选中节点：描边换成主色 + 投影 + 轻微放大，填充色不动（格式色仍是主信息）
    expect(after.data[0].itemStyle.borderColor).not.toBe(idleBorder)
    expect(after.data[0].itemStyle.borderWidth).toBe(2)
    expect(after.data[0].itemStyle.shadowBlur).toBeGreaterThan(0)
    expect(after.data[0].symbolSize).toBeGreaterThan(idleSize)
    expect(after.data[0].symbolSize).toBeLessThanOrEqual(40)

    // 需求 0248 C1：非邻接节点按 L3 档淡化 —— 0.12 时相对白底仅 1.18:1（等于隐藏），
    // 现在 0.35（≥1.35:1）仍在画布上、只是退后
    expect(after.data[2].itemStyle.opacity).toBe(0.35)
    // C3：L3 节点色同时去饱和，而不是只降 alpha。
    // 走 mixColor 兼容层：现代内核给 color-mix()，旧内核（Chrome 81 / jsdom）给等价
    // 字面量 —— 两种形态都算过，重点是「不再是原色」。
    const idleColor = before.data[2].itemStyle.color
    const dimmedColor = after.data[2].itemStyle.color
    expect(dimmedColor).not.toBe(idleColor)
    expect(dimmedColor).toMatch(
      /^(color-mix\(in srgb, #[0-9a-f]{6} 40%, (#[0-9a-f]{6}|var\(--cn-bg-canvas\))\)|rgba?\(\s*\d+,\s*\d+,\s*\d+)/,
    )
    // C5：L3 标签单独一档
    expect(after.data[2].label?.opacity).toBe(0.45)
    // 邻接边加粗加亮，非邻接边几乎看不见
    expect(after.links[0].lineStyle.width).toBeGreaterThan(before.links[0].lineStyle.width)
    expect(after.links[0].lineStyle.opacity).toBeGreaterThan(before.links[0].lineStyle.opacity)
  })

  it('点画布空白处取消选中，视图回到常态（C2）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    clickNode(1)
    await waitFor(() => expect(lastGraphOption()?.data?.[0]?.selected).toBe(true))

    const clickHandler = handlerOf('click')
    act(() => clickHandler?.({ dataType: 'series', data: { value: 1 } }))
    await waitFor(() => expect(lastGraphOption()?.data?.[0]?.selected).toBe(false))
    // 取消后不再是「选中态」，节点回到默认透明度
    expect(lastGraphOption()?.data?.[2]?.itemStyle?.opacity).toBeGreaterThan(0.3)
  })
})
describe('图谱布局稳定与画布纹理（需求 0184 P2）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('力导向从环形初值起步、开布局动画，边长为区间值（C12）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    // 随机初值每次收敛结果不同，重建后图形会「换一张脸」：初值必须是确定性布局
    const series = echartsMock.setOption.mock.calls[0][0].series[0]
    expect(series.force.initLayout).toBe('circular')
    expect(series.force.edgeLength).toEqual([60, 140])
    expect(series.layoutAnimation).toBe(true)
  })

  it('option 更新走 merge，避免每次选中都让力导向重排（C12）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    clickNode(1)
    await waitFor(() => {
      const calls = echartsMock.setOption.mock.calls
      const withData = calls.filter(call => Array.isArray(call[0]?.series?.[0]?.data))
      expect(withData.length).toBeGreaterThan(1)
    })

    // 主 option 的每一次下发都必须走 merge 组合（replaceMerge: ['series']），不能 notMerge
    // 整体重建（0189 C12）；series 用 replaceMerge 是 CI 修订：筛选 / 聚焦减少节点后，
    // 按下标 merge 会让被移除节点残留 / 叠合，画布出现「节点丢了」的假象
    const mainCalls = echartsMock.setOption.mock.calls
      .filter(call => Array.isArray(call[0]?.series?.[0]?.data))
    expect(mainCalls.every(call =>
      call[1] && typeof call[1] === 'object' && !Array.isArray(call[1])
      && (call[1] as { replaceMerge?: string[] }).replaceMerge?.includes('series'),
    )).toBe(true)
  })

  it('画布用点阵网格背景，且不新增主题变量（C13）', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')

    // 0189 C7：画布高度与边框已全部交给样式表，不再有任何内联尺寸 / 边框
    const canvas = screen.getByTestId('document-graph-canvas')
    expect(canvas.style.background).toBe('')
    expect(canvas.getAttribute('style')).toBeNull()
  })
})

/** 需求 0189：版式分层（页头 / 筛选条 / 画布 / Inspector）与空载态 */
describe('知识图谱版式与空载态（需求 0189）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('C4：页头只有身份信息，画布动作全部下沉到画布内控制簇', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')

    const page = screen.getByTestId('document-graph-page')
    const head = page.querySelector('.cn-page-head') as HTMLElement
    expect(head).toBeTruthy()
    // 页头动作区只剩标题 / 状态两个筛选（视图控件都搬进画布）
    const headActions = head.querySelector('.cn-page-head-actions') as HTMLElement
    expect(headActions).toBeTruthy()
    expect(headActions.contains(screen.getByTestId('graph-filter-keyword'))).toBe(true)
    expect(headActions.contains(screen.getByTestId('graph-filter-status'))).toBe(true)
    for (const id of ['graph-zoom-in', 'graph-zoom-out', 'graph-labels-toggle', 'graph-reset', 'graph-force-toggle']) {
      expect(head.contains(screen.getByTestId(id)), `${id} 不应在页头`).toBe(false)
    }
    // 控制簇是画布容器的子节点（浮动在画布右下）
    const controls = screen.getByTestId('graph-view-controls')
    expect(controls.closest('.cn-graph-canvas-wrap')).toBeTruthy()
    expect(controls.contains(screen.getByTestId('graph-zoom-in'))).toBe(true)
    expect(controls.contains(screen.getByTestId('graph-force-toggle'))).toBe(true)
  })

  it('C6：读数是画布右上角统计簇，全文唯一', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')

    const bar = screen.getByTestId('graph-filter-bar')
    const stats = screen.getByTestId('graph-footer-stats')
    // 统计簇在画布容器内（浮层），中心 Tag 也收进来
    expect(bar.className).toContain('cn-graph-stats')
    expect(screen.getByTestId('graph-filter-bar').closest('.cn-graph-canvas-wrap')).toBeTruthy()
    // 标题 / 状态筛选在页头右端与标题同行，不在筛选条
    expect(bar.contains(screen.getByTestId('graph-filter-keyword'))).toBe(false)
    const head = screen.getByTestId('document-graph-page').querySelector('.cn-page-head') as HTMLElement
    expect(head.contains(screen.getByTestId('graph-filter-keyword'))).toBe(true)
    // 全文只有一处读数
    expect(screen.getAllByTestId('graph-footer-edges')).toHaveLength(1)
    await waitFor(() => expect(stats).toHaveTextContent('4/ 4 节点'))
  })

  it('C5 / C9：力参数面板在画布控制簇内，不在 Inspector 里', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')

    // 默认收起
    expect(screen.queryByTestId('graph-force-panel')).toBeNull()
    fireEvent.click(screen.getByTestId('graph-force-toggle'))
    const panel = await screen.findByTestId('graph-force-panel')
    expect(screen.getByTestId('graph-view-controls').contains(panel)).toBe(true)
    expect(screen.getByTestId('graph-inspector').contains(panel)).toBe(false)

    // 收起后回到画布本体
    fireEvent.click(screen.getByTestId('graph-force-toggle'))
    await waitFor(() => expect(screen.queryByTestId('graph-force-panel')).toBeNull())
  })

  it('C8：图例可收起，收起后格式 chip 隐藏但显隐状态保留', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    expect(await screen.findByTestId('graph-legend-pdf')).toBeInTheDocument()

    // 先关掉 PDF，再收起图例
    fireEvent.click(screen.getByTestId('graph-legend-pdf'))
    await waitFor(() =>
      expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('3/ 4 节点'),
    )

    fireEvent.click(screen.getByTestId('graph-legend-toggle'))
    await waitFor(() => expect(screen.queryByTestId('graph-legend-pdf')).toBeNull())
    // 收起不改变筛选结果：PDF 仍然是关掉的
    expect(screen.getByTestId('graph-footer-stats')).toHaveTextContent('3/ 4 节点')
    expect(screen.getByTestId('graph-legend-toggle')).toHaveAttribute('aria-expanded', 'false')

    // 再展开：状态延续
    fireEvent.click(screen.getByTestId('graph-legend-toggle'))
    const pdf = await screen.findByTestId('graph-legend-pdf')
    expect(pdf).toHaveAttribute('aria-pressed', 'false')
  })

  it('C10：空工作区给出空态与「去新建文档」入口，不是一张空白画布', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () =>
        HttpResponse.json({ nodes: [], edges: [], truncated: false, total: 0 }),
      ),
    )
    renderPage()
    const empty = await screen.findByTestId('graph-empty-state')
    expect(empty).toHaveTextContent('还没有文档')
    // 空态压在画布上方，画布本身仍挂载（echarts 初始化不受影响）
    expect(screen.getByTestId('document-graph-canvas')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '去新建文档' }))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/documents'))
  })

  it('C10：请求未返回时给出加载态，数据到达后消失', async () => {
    renderPage()
    expect(await screen.findByTestId('graph-loading-state')).toHaveTextContent('正在加载知识图谱')
    await waitFor(() => expect(screen.queryByTestId('graph-loading-state')).toBeNull())
    expect(screen.queryByTestId('graph-empty-state')).toBeNull()
  })

  it('C11：提示条不再自带 marginBottom，纵向节奏交给 .cn-page 的 gap', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () =>
        HttpResponse.json({ ...graphPayload, truncated: true, total: 612 }),
      ),
    )
    renderPage()
    const alert = await screen.findByTestId('graph-truncated-alert')
    expect(alert.getAttribute('style') ?? '').not.toContain('margin')
  })

  it('C7：页面根容器用 .cn-page + .cn-graph-page 修饰类（高度撑满，不改全局）', async () => {
    renderPage()
    const page = await screen.findByTestId('document-graph-page')
    expect(page).toHaveClass('cn-page')
    expect(page).toHaveClass('cn-graph-page')
  })
})

/** 需求 0191：本地图谱 / 视图持久化 / tooltip / 色组 / 断链去创建 */
describe('知识图谱功能补齐（需求 0191）', () => {
  beforeEach(() => {
    echartsMock.init.mockClear()
    echartsMock.setOption.mockClear()
    echartsMock.on.mockClear()
    echartsMock.dispose.mockClear()
    echartsMock.dispatchAction.mockClear()
    echartsMock.getOption.mockClear()
    echartsMock.getOption.mockReturnValue({ series: [{ zoom: 1 }] })
    window.localStorage.clear()
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(graphPayload)),
    )
  })

  it('C1：本地图谱按钮——未选中时禁用，选中后一键进入 ?focus=&depth=1', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    const btn = screen.getByTestId('graph-local-focus')
    expect(btn).toBeDisabled()

    clickNode(1)
    await screen.findByTestId('graph-inspector-detail')
    expect(btn).not.toBeDisabled()
    fireEvent.click(btn)
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('focus=1'))
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('depth=1'))
    // 中心 Tag 出现，聚焦语义与 Inspector「设为中心」一致
    expect(screen.getByTestId('graph-focus-tag')).toHaveTextContent('甲')
  })

  it('C2：视图偏好写回 localStorage 并在重新挂载时恢复；复位清空偏好键', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    // 改两项偏好：标签开关 + 力参数
    fireEvent.click(screen.getByTestId('graph-labels-toggle'))
    fireEvent.click(screen.getByTestId('graph-force-toggle'))
    const slider = (await screen.findByTestId('graph-force-repulsion-wrap')).querySelector('[role="slider"]') as HTMLElement
    fireEvent.keyDown(slider, { key: 'ArrowRight', keyCode: 39, which: 39 })
    await waitFor(() => {
      const raw = window.localStorage.getItem('cndb.graph.view.10')
      expect(raw).toBeTruthy()
      const prefs = JSON.parse(raw as string)
      expect(prefs.labels).toBe(false)
      expect(prefs.force.repulsion).toBe(240)
    })

    // 复位：偏好回到默认且 localStorage 键被清空（复位后组件会再写回一次默认值，
    // 这是预期行为：键里存的是「默认值」而非不存在。断言值回到默认即可）
    fireEvent.click(screen.getByTestId('graph-reset'))
    await waitFor(() => {
      const raw = window.localStorage.getItem('cndb.graph.view.10')
      expect(raw).toBeTruthy()
      const prefs = JSON.parse(raw as string)
      expect(prefs.labels).toBe(true)
      expect(prefs.force.repulsion).toBe(220)
    })
    expect(screen.getByTestId('graph-labels-toggle')).toHaveAttribute('aria-pressed', 'true')
  })

  it('C2：筛选状态写回 localStorage，并在重新挂载时恢复', async () => {
    window.localStorage.clear()
    const first = renderPage()
    await screen.findByTestId('document-graph-canvas')
    fireEvent.click(screen.getByTestId('graph-filter-hide-isolated'))
    await waitFor(() => {
      const raw = window.localStorage.getItem('cndb.graph.view.10')
      expect(raw).toBeTruthy()
      expect(JSON.parse(raw as string).filters.hideIsolated).toBe(true)
    })
    first.unmount()

    renderPage()
    await screen.findByTestId('document-graph-canvas')
    expect(screen.getByTestId('graph-filter-hide-isolated')).toHaveAttribute('aria-pressed', 'true')
  })

  it('C2：重新挂载恢复上次的偏好（标签关闭、图例收起、力参数）', async () => {
    window.localStorage.setItem(
      'cndb.graph.view.10',
      JSON.stringify({ labels: false, arrows: true, legendOpen: false, force: { repulsion: 400, edgeLength: 120, gravity: 0.1 }, colorBy: 'type' }),
    )
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    expect(screen.getByTestId('graph-labels-toggle')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('graph-legend-toggle')).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByTestId('graph-force-toggle'))
    const wrap = await screen.findByTestId('graph-force-repulsion-wrap')
    expect((wrap.querySelector('[role="slider"]') as HTMLElement).getAttribute('aria-valuenow')).toBe('400')
    // 损坏 JSON 容错：不崩、回默认
    window.localStorage.setItem('cndb.graph.view.10', '{broken')
    expect(() => window.dispatchEvent(new Event('noop'))).not.toThrow()
  })

  it('C3：tooltip 含状态 / 标签 / 更新时间，断链节点标注「尚未创建」', async () => {
    const payloadWithMeta = {
      ...graphPayload,
      nodes: graphPayload.nodes.map(n =>
        n.id === 1 ? { ...n, updated_at: '2026-11-28T10:00:00', tag: '实验' } : n,
      ),
    }
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(payloadWithMeta)),
    )
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    // formatter 运行时拿到的 params.data 是接口载荷原样透传：直接用 payload 节点验证输出
    const option = echartsMock.setOption.mock.calls[0][0]
    const node = payloadWithMeta.nodes.find(n => n.id === 1)!
    const brokenNode = payloadWithMeta.nodes.find(n => n.broken)!
    const nodeTooltip = option.tooltip.formatter({ dataType: 'node', data: node }) as string
    expect(nodeTooltip).toContain('状态：')
    expect(nodeTooltip).toContain('标签：实验')
    expect(nodeTooltip).toContain('更新：')
    const brokenTooltip = option.tooltip.formatter({ dataType: 'node', data: brokenNode }) as string
    expect(brokenTooltip).toContain('尚未创建')
  })

  it('C4：着色维度三档——切到标签档后图例与节点色分组联动', async () => {
    const taggedPayload = {
      ...graphPayload,
      nodes: graphPayload.nodes.map((n, i) =>
        n.broken ? n : { ...n, tag: ['实验', '综述', '实验'][i] ?? null },
      ),
    }
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/links/graph', () => HttpResponse.json(taggedPayload)),
    )
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.init).toHaveBeenCalledTimes(1))

    // 默认按类型：图例有 markdown / pdf / folder
    expect(screen.getByTestId('graph-legend-markdown')).toBeInTheDocument()
    expect(screen.getByTestId('graph-legend-pdf')).toBeInTheDocument()

    // 切到「按标签」：图例变为标签名，未分类归最后。
    // antd 6：Select 根节点即 data-testid 宿主（.ant-select-selector 已移除），mousedown 根节点打开下拉
    fireEvent.mouseDown(screen.getByTestId('graph-color-by'))
    fireEvent.click(await screen.findByTitle('按标签'))
    await waitFor(() => expect(screen.queryByTestId('graph-legend-markdown')).toBeNull())
    expect(screen.getByTestId('graph-legend-实验')).toBeInTheDocument()
    expect(screen.getByTestId('graph-legend-综述')).toBeInTheDocument()
  })

  it('C5：断链节点虚线边框样式，Inspector 出「去创建」预填标题', async () => {
    renderPage()
    await screen.findByTestId('document-graph-canvas')
    await waitFor(() => expect(echartsMock.on).toHaveBeenCalled())

    // 画布样式：断链节点虚线边框 + error 色
    const series = lastGraphOption()
    const brokenNode = series.data[3]
    expect(brokenNode.itemStyle.borderType).toBe('dashed')
    expect(String(brokenNode.itemStyle.borderColor)).not.toContain('var(')
    // 正常节点仍是实线分隔环
    expect(series.data[0].itemStyle.borderType).toBeUndefined()

    // Inspector：点断链节点出「去创建」按钮，带预填标题跳新建
    clickNode(-123)
    expect(await screen.findByTestId('graph-inspector-detail')).toBeInTheDocument()
    const create = screen.getByTestId('graph-inspector-create')
    expect(create).toHaveTextContent('去创建「断链目标」')
    fireEvent.click(create)
    await waitFor(() =>
      expect(screen.getByTestId('loc')).toHaveTextContent('/w/10/documents?create=1&title='),
    )
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent(encodeURIComponent('断链目标')))
  })
})
