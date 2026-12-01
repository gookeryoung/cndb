/** AnalyticsPage 集成测试 —— 模板深链 / 运行结果 / 保存与重命名 / 未保存守卫 / 公式快捷编辑. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import AnalyticsPage from './AnalyticsPage'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import { useAnalyticsBlocksStore } from '@/store/analyticsBlocks'
import type { AnalyticsTemplate } from '@/api/analytics'

const WID = 1
const TID = 20

const FIELDS = [
  { id: 1, name: '产品', field_type: 'text' },
  { id: 2, name: '产量', field_type: 'number' },
  { id: 3, name: '合格数', field_type: 'number' },
]

const TABLE_DETAIL = {
  id: TID,
  workspace_id: WID,
  name: '产品批次',
  description: '',
  db_table_name: 'table_x',
  order: 0,
  trashed: false,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  fields: FIELDS,
  views: [],
  record_count: 2,
  field_count: FIELDS.length,
}

const MAIN_FORMULA = { key: 'pass_rate', label: '合格率(%)', expr: 'round([合格数] / [产量] * 100, 2)' }

function makeTemplate(overrides: Partial<AnalyticsTemplate> & Pick<AnalyticsTemplate, 'id' | 'name'>): AnalyticsTemplate {
  return {
    workspace_id: WID,
    table_id: TID,
    description: '',
    config: {
      formulas: [MAIN_FORMULA],
      chart: { type: 'bar', x: '产品', y: 'pass_rate', aggregation: 'avg', title: '合格率分布' },
      summary: {
        group_by: '产品',
        metrics: [{ field: 'pass_rate', agg: 'avg', label: '平均合格率' }],
        sort_by: 'avg(pass_rate)',
        sort_order: 'desc',
        top_n: 5,
      },
      fields: [],
      limit: 1000,
    },
    updated_at: '2026-10-17T10:00:00Z',
    ...overrides,
  }
}

const TPL_MAIN = makeTemplate({ id: 7, name: '批次合格率分布', description: '按产品看合格率' })
const TPL_OTHER = makeTemplate({
  id: 8,
  name: '其他模板',
  description: '',
  config: {
    formulas: [{ key: 'total', label: '产量合计', expr: 'sum([产量])' }],
    chart: { type: 'bar', x: '产品', y: 'total', aggregation: 'sum', title: '其他' },
    summary: null,
    fields: [],
    limit: 1000,
  },
})
const TPL_BROKEN = makeTemplate({ id: 9, name: '已失效模板', table_id: null, config: { formulas: [MAIN_FORMULA], chart: null, summary: null, fields: [], limit: 1000 } })
const TPL_CHART_ONLY = makeTemplate({
  id: 10,
  name: '仅可视化',
  description: '',
  config: { formulas: [], chart: { type: 'bar', x: '产品', y: '产量', aggregation: 'sum', title: '产量分布' }, summary: null, fields: [], limit: 1000 },
})
const TPL_EMPTY = makeTemplate({ id: 11, name: '空配置', description: '', config: { formulas: [], chart: null, summary: null, fields: [], limit: 1000 } })

const COMPUTE_RESPONSE = {
  rows: [
    { id: 1, 产品: 'A', 产量: 100, 合格数: 96, pass_rate: 96 },
    { id: 2, 产品: 'B', 产量: 200, 合格数: 178, pass_rate: 89 },
  ],
  total: 2,
  truncated: false,
  table_fields: ['产品', '产量', '合格数'],
  columns: [
    {
      key: 'pass_rate', label: '合格率(%)', kind: 'formula', count: 2, missing: 0,
      mean: 92.5, stdev: 4.9, variance: 24.5, min: 89, max: 96, range: 7, q1: 89, median: 92.5, q3: 96, sum: 185,
    },
    {
      key: '产量', label: '产量', kind: 'field', count: 2, missing: 0,
      mean: 150, stdev: 70.7, variance: 5000, min: 100, max: 200, range: 100, q1: 100, median: 150, q3: 200, sum: 300,
    },
  ],
  summary: {
    group_by: '产品',
    group_label: '产品',
    columns: [{ key: 'avg(pass_rate)', label: '平均合格率', agg: 'avg', source: 'pass_rate' }],
    rows: [{ group: 'A', 'avg(pass_rate)': 96 }, { group: 'B', 'avg(pass_rate)': 89 }],
    group_count: 2,
    truncated: false,
  },
}

/** 智能推荐 fixture（公式含一条与模板重复的 pass_rate，用于验证去重） */
const RECOMMENDATIONS = {
  table_id: TID,
  row_count: 2,
  sampled_rows: 2,
  truncated: false,
  fields: [
    { name: '产品', field_type: 'text', role: 'dimension', reason: '低基数文本列，适合分组', cardinality: 2, completeness: 1 },
    { name: '产量', field_type: 'number', role: 'metric', reason: '数值列，适合求和/平均' },
    { name: '合格数', field_type: 'number', role: 'metric', reason: '数值列' },
  ],
  formulas: [
    { key: 'pass_rate', label: '合格率', expr: 'round([合格数] / [产量] * 100, 2)', reason: '两数值列比值' },
    { key: 'yield_total', label: '产量合计', expr: 'sum([产量])', reason: '整列求和' },
  ],
  chart: {
    chart: { type: 'line', x: '产品', y: 'yield_total', aggregation: 'avg', title: '推荐趋势图' },
    reason: '维度 + 指标组合适合折线图',
  },
  summary: {
    summary: {
      group_by: '产品',
      metrics: [{ field: 'yield_total', agg: 'sum', label: '总产量' }],
      sort_by: null,
      sort_order: 'desc',
      top_n: 3,
    },
    reason: '按产品分组看产量',
  },
  examples: [
    {
      id: 'trend',
      name: '产量趋势',
      description: '按产品看产量趋势',
      formulas: [{ key: 'yield_total', label: '产量合计', expr: 'sum([产量])' }],
      chart: { type: 'line', x: '产品', y: 'yield_total', aggregation: 'sum', title: '示例趋势' },
      summary: null,
      reason: '典型产能分析场景',
    },
  ],
}

let computeBodies: Array<Record<string, unknown>> = []
let createBodies: Array<Record<string, unknown>> = []
let updateBodies: Array<Record<string, unknown>> = []
let duplicateBodies: Array<Record<string, unknown>> = []
let deleteIds: number[] = []
/** AI 生成分析 / 结论解读的请求体（ADR 0020 P3） */
let aiSuggestBodies: Array<Record<string, unknown>> = []
let aiExplainBodies: Array<Record<string, unknown>> = []
/** 后端内存态模板列表：复制 / 删除后刷新能读到新状态 */
let templateList: AnalyticsTemplate[] = []

/** AI 生成的模板配置（表达式与已有模板不同，便于断言真的回填了编辑态） */
const AI_FORMULA_EXPR = 'round([合格数] / [产量] * 100, 1)'

const AI_TEMPLATE_SUGGESTION = {
  action: 'analytics.suggest_template',
  run_id: 8895,
  model: 'deepseek-chat',
  usage: { prompt_tokens: 120, completion_tokens: 90, total_tokens: 210 },
  result: {
    name: 'AI 各产品合格率对比',
    description: '按产品看平均合格率',
    config: {
      formulas: [{ key: 'pass_rate_ai', label: '合格率AI', expr: AI_FORMULA_EXPR }],
      chart: { type: 'line', x: '产品', y: 'pass_rate_ai', aggregation: 'avg', title: 'AI 合格率趋势' },
      summary: {
        group_by: '产品',
        metrics: [{ field: 'pass_rate_ai', agg: 'avg', label: 'AI 平均合格率' }],
        sort_by: null,
        sort_order: 'desc',
        top_n: 3,
      },
      fields: [],
      limit: 1000,
    },
    warnings: ['表中无 month 字段，已按日期截断月份，请确认'],
  },
}

const AI_EXPLAIN_RESPONSE = {
  action: 'analytics.explain',
  run_id: 8896,
  model: 'deepseek-chat',
  usage: { prompt_tokens: 80, completion_tokens: 60, total_tokens: 140 },
  result: {
    insight: '产品 A 的合格率最高（96%），产品 B 为 89%。',
    caveats: ['样本仅覆盖 2 个产品'],
  },
}

function setupHandlers() {
  computeBodies = []
  createBodies = []
  updateBodies = []
  duplicateBodies = []
  deleteIds = []
  aiSuggestBodies = []
  aiExplainBodies = []
  templateList = [TPL_MAIN, TPL_OTHER, TPL_BROKEN, TPL_CHART_ONLY, TPL_EMPTY]
  server.use(
    http.get('/api/v1/workspaces/1/tables', () =>
      HttpResponse.json([{ id: TID, name: '产品批次' }, { id: 21, name: '其他表' }])),
    http.get('/api/v1/workspaces/1/tables/20', () => HttpResponse.json(TABLE_DETAIL)),
    http.get('/api/v1/workspaces/1/analytics/templates', () =>
      HttpResponse.json(templateList)),
    http.get('/api/v1/workspaces/1/analytics/datasources', () =>
      HttpResponse.json({
        tables: [{ type: 'table', id: TID, name: '产品批次', readable: true }],
        links: [],
      })),
    http.get('/api/v1/workspaces/1/analytics/recommendations', ({ request }) => {
      const tableId = Number(new URL(request.url).searchParams.get('table_id'))
      return HttpResponse.json({ ...RECOMMENDATIONS, table_id: tableId })
    }),
    http.post('/api/v1/workspaces/1/analytics/validate', async ({ request }) => {
      const body = (await request.json()) as { formulas: Array<{ key: string; expr: string }> }
      return HttpResponse.json({
        ok: true,
        results: body.formulas.map(f => ({ key: f.key, expr: f.expr, ok: true, fields: [] })),
        table_fields: FIELDS.map(f => f.name),
      })
    }),
    http.post('/api/v1/workspaces/1/analytics/compute', async ({ request }) => {
      computeBodies.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json(COMPUTE_RESPONSE)
    }),
    // AI 生成分析模板 / 结论解读（ADR 0020 P3；不触真实模型）
    http.post('/api/v1/workspaces/1/analytics/ai/suggest-template', async ({ request }) => {
      aiSuggestBodies.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json(AI_TEMPLATE_SUGGESTION)
    }),
    http.post('/api/v1/workspaces/1/analytics/ai/explain', async ({ request }) => {
      aiExplainBodies.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json(AI_EXPLAIN_RESPONSE)
    }),
    http.post('/api/v1/workspaces/1/analytics/templates', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      createBodies.push(body)
      return HttpResponse.json({ ...TPL_MAIN, id: 99, name: body.name, description: body.description, config: body.config }, { status: 201 })
    }),
    http.put('/api/v1/workspaces/1/analytics/templates/:id', async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>
      updateBodies.push(body)
      return HttpResponse.json({ ...TPL_MAIN, id: Number(params.id), name: body.name ?? TPL_MAIN.name, description: body.description ?? '' })
    }),
    http.post('/api/v1/workspaces/1/analytics/templates/:id/duplicate', async ({ request, params }) => {
      const body = (await request.json().catch(() => ({}))) as { name?: string }
      duplicateBodies.push(body)
      const source = templateList.find(t => t.id === Number(params.id)) ?? TPL_MAIN
      const copy: AnalyticsTemplate = { ...source, id: 100, name: body.name?.trim() || `${source.name} 副本` }
      templateList = [copy, ...templateList]
      return HttpResponse.json(copy, { status: 201 })
    }),
    http.delete('/api/v1/workspaces/1/analytics/templates/:id', ({ params }) => {
      const id = Number(params.id)
      deleteIds.push(id)
      templateList = templateList.filter(t => t.id !== id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
}

function renderPage(route = '/w/1/analytics') {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/analytics" element={<AnalyticsPage />} />
    </Routes>,
    { route },
  )
}

/** 等待深链模板载入（公式回填是异步的） */
async function waitTemplateLoaded(name = TPL_MAIN.name) {
  await waitFor(() => expect(screen.getByTestId('analytics-template-meta')).toHaveTextContent(name))
}

beforeEach(() => {
  setupHandlers()
  // 存量用例覆盖三段带状布局，全部启用区块（产品默认仅启用可视化，另见下方「区块启用开关」describe）
  useAnalyticsBlocksStore.setState({ byUser: { anon: { chart: true, summary: true, formula: true } } })
  Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), writable: true, configurable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), writable: true, configurable: true })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AnalyticsPage', () => {
  it('深链 ?template=7：自动载入模板并回填公式 / 图表 / 分组汇总', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue(MAIN_FORMULA.expr)
    expect(screen.getByTestId('analytics-chart-title')).toHaveValue('合格率分布')
    expect(screen.getByTestId('analytics-summary-group')).toHaveTextContent('产品')
    // 模板已保存 → 不应显示未保存标记
    expect(screen.queryByTestId('analytics-dirty')).not.toBeInTheDocument()
  })

  it('运行分析：图表 + 分组汇总 + 描述统计（方差/极差/非空率）+ 派生数据预览', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    const runBtn = screen.getByTestId('analytics-run-btn')
    await waitFor(() => expect(runBtn).toBeEnabled())
    fireEvent.click(runBtn)

    // 计算链路要等模板回填 + compute + 分块渲染；CI 分片并发下 5s 仍可能超时，放宽到 10s（不跳过断言）
    const summary = await screen.findByTestId('analytics-summary-table', {}, { timeout: 10000 })
    expect(summary).toHaveTextContent('平均合格率')
    expect(summary).toHaveTextContent('96')

    const stats = screen.getByTestId('analytics-stats-table')
    expect(stats).toHaveTextContent('合格率(%)')
    expect(stats).toHaveTextContent('方差')
    expect(stats).toHaveTextContent('极差')
    expect(stats).toHaveTextContent('非空率')

    const rows = screen.getByTestId('analytics-rows-table')
    expect(rows).toHaveTextContent('产品')
    expect(rows).toHaveTextContent('合格率(%)（公式）')

    // 请求体带分组汇总配置（模板回填后的 summary）
    expect(computeBodies).toHaveLength(1)
    expect(computeBodies[0].summary).toMatchObject({ group_by: '产品' })

    // 三类导出入口可用
    expect(screen.getByTestId('analytics-export-stats')).toBeInTheDocument()
    expect(screen.getByTestId('analytics-export-rows')).toBeInTheDocument()
    expect(screen.getByTestId('analytics-export-summary')).toBeInTheDocument()
  })

  it('三段带状布局：各结果盒落在对应配置的同一段内', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await screen.findByTestId('analytics-summary-table', {}, { timeout: 5000 })

    // 计算模板段 → 描述统计 + 派生数据；可视化段 → 图表；分组汇总段 → 汇总表
    const formulaBand = screen.getByTestId('analytics-band-formula')
    expect(within(formulaBand).getByTestId('analytics-stats-table')).toBeInTheDocument()
    expect(within(formulaBand).getByTestId('analytics-rows-table')).toBeInTheDocument()

    const chartBand = screen.getByTestId('analytics-band-chart')
    expect(within(chartBand).getByTestId('analytics-export-chart')).toBeInTheDocument()
    expect(within(chartBand).queryByTestId('analytics-summary-table')).not.toBeInTheDocument()

    const summaryBand = screen.getByTestId('analytics-band-summary')
    expect(within(summaryBand).getByTestId('analytics-summary-table')).toBeInTheDocument()
    expect(within(summaryBand).queryByTestId('analytics-stats-table')).not.toBeInTheDocument()
  })

  it('未运行时：三段各显示结果占位提示', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    expect(screen.getAllByTestId('analytics-result-placeholder')).toHaveLength(3)
    expect(screen.getByTestId('analytics-band-formula')).toHaveTextContent('描述统计与派生数据')
    expect(screen.getByTestId('analytics-band-chart')).toHaveTextContent('这里显示图表')
    expect(screen.getByTestId('analytics-band-summary')).toHaveTextContent('分组汇总表')
  })

  it('Ctrl/Cmd+Enter 在公式输入中直接运行分析', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())

    fireEvent.keyDown(screen.getByTestId('analytics-formula-expr-0'), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(1))
  })

  it('仅启用可视化：无公式但图表已配置 → 可运行', async () => {
    renderPage('/w/1/analytics?template=10')
    await waitTemplateLoaded(TPL_CHART_ONLY.name)
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())
    expect(screen.queryByText('请填写公式，或配置图表 / 分组汇总后再运行')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await waitFor(() => expect(computeBodies).toHaveLength(1))
    expect(computeBodies[0].formulas).toEqual([])
  })

  it('公式 / 图表 / 汇总三者皆空：运行禁用并提示', async () => {
    renderPage('/w/1/analytics?template=11')
    await waitTemplateLoaded(TPL_EMPTY.name)

    expect(screen.getByTestId('analytics-run-btn')).toBeDisabled()
    expect(screen.getByText('请填写公式，或配置图表 / 分组汇总后再运行')).toBeInTheDocument()
  })

  it('全局 Win/⌘/Ctrl+Enter 触发运行分析（含公式输入外）', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())

    // Win 键在浏览器中上报为 metaKey：在非公式输入处按键也能运行
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(1))

    // 不满足运行条件（无公式）时不触发：清空后按键不产生新请求
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(1))
  })

  it('公式输入内 Ctrl/Cmd+Enter 只触发一次（阻断冒泡，不叠加全局监听）', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())

    fireEvent.keyDown(screen.getByTestId('analytics-formula-expr-0'), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(1))
    // 无第二次请求（若未阻断冒泡会被全局监听再触发一次）
    fireEvent.keyDown(screen.getByTestId('analytics-formula-expr-0'), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(1))
  })

  it('下拉（Select）展开时 Ctrl+Enter 留给下拉确认，不触发运行分析', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())

    // 展开范围字段下拉后，焦点在下拉/Select 内按键不触发运行
    fireEvent.mouseDown(screen.getByTestId('analytics-scope-field'))
    const openSelect = screen.getByTestId('analytics-scope-field').closest('.ant-select-open')
    expect(openSelect).not.toBeNull()
    fireEvent.keyDown(openSelect!, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(0))

    // 关闭下拉后同键位恢复触发运行
    fireEvent.keyDown(openSelect!, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(computeBodies).toHaveLength(1))
  })

  it('分析范围：设置起止值后请求体带扫描过滤', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())

    // 未设范围时 filters 为空数组（等价不过滤）
    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await waitFor(() => expect(computeBodies).toHaveLength(1))
    expect(computeBodies[0].filters).toEqual([])

    // 选范围字段 + 起止值 → 两个比较条件
    fireEvent.mouseDown(screen.getByTestId('analytics-scope-field'))
    fireEvent.click(await screen.findByText('产品', { selector: '.ant-select-item-option-content' }))
    fireEvent.change(screen.getByTestId('analytics-scope-from'), { target: { value: 'A' } })
    fireEvent.change(screen.getByTestId('analytics-scope-to'), { target: { value: 'C' } })

    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await waitFor(() => expect(computeBodies).toHaveLength(2))
    expect(computeBodies[1].filters).toEqual([
      { field_name: '产品', op: '>=', value: 'A' },
      { field_name: '产品', op: '<=', value: 'C' },
    ])
  })

  it('换表后清空分析范围（范围字段属于旧表）', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.mouseDown(screen.getByTestId('analytics-scope-field'))
    fireEvent.click(await screen.findByText('产品', { selector: '.ant-select-item-option-content' }))
    fireEvent.change(screen.getByTestId('analytics-scope-from'), { target: { value: 'A' } })
    expect(screen.getByTestId('analytics-scope-from')).toHaveValue('A')

    fireEvent.mouseDown(screen.getByTestId('analytics-table-select'))
    fireEvent.click(await screen.findByText('其他表', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => expect(screen.getByTestId('analytics-scope-from')).toHaveValue(''))
    // 字段也被清掉：输入框在未选范围字段时禁用
    expect(screen.getByTestId('analytics-scope-from')).toBeDisabled()
  })

  it('另存为副本：弹窗预填「模板名 副本」，提交后创建新模板', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.click(screen.getByTestId('analytics-saveas-btn'))
    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByTestId('analytics-template-name')
    expect(nameInput).toHaveValue('批次合格率分布 副本')

    fireEvent.change(nameInput, { target: { value: '分析副本' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存$/ }))

    await waitFor(() => expect(createBodies).toHaveLength(1))
    expect(createBodies[0].name).toBe('分析副本')
    expect(createBodies[0].config).toMatchObject({ summary: { group_by: '产品' } })
    await waitFor(() => expect(screen.getByTestId('analytics-template-meta')).toHaveTextContent('分析副本'))
    expect(await screen.findByText('已另存为模板「分析副本」')).toBeInTheDocument()
  })

  it('重命名当前模板：只提交名称/说明，保留公式配置', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.click(screen.getByTestId('analytics-rename-btn'))
    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByTestId('analytics-template-name')
    expect(nameInput).toHaveValue(TPL_MAIN.name)

    fireEvent.change(nameInput, { target: { value: '重命名后的模板' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '重命名' }))

    await waitFor(() => expect(updateBodies).toHaveLength(1))
    expect(updateBodies[0]).toEqual({ name: '重命名后的模板', description: '按产品看合格率' })
    await waitFor(() => expect(screen.getByTestId('analytics-template-meta')).toHaveTextContent('重命名后的模板'))
  })

  it('有未保存修改时切换模板先确认；确认后载入新模板', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.change(screen.getByTestId('analytics-formula-expr-0'), { target: { value: '[产量] * 2' } })
    expect(await screen.findByTestId('analytics-dirty')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByTestId('analytics-template-select'))
    fireEvent.click(await screen.findByText('其他模板', { selector: '.ant-select-item-option-content' }))

    const confirm = await screen.findByRole('dialog')
    expect(confirm.querySelector('.ant-modal-confirm-title')).toHaveTextContent('放弃未保存的修改？')
    fireEvent.click(within(confirm).getByRole('button', { name: '放弃并切换' }))

    expect(await screen.findByDisplayValue('sum([产量])')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('analytics-template-meta')).toHaveTextContent('其他模板'))
  })

  it('模板的数据源表已删除：提示重新选择分析表', async () => {
    renderPage('/w/1/analytics?template=9')
    await waitTemplateLoaded(TPL_BROKEN.name)
    expect(screen.getByTestId('analytics-table-missing')).toHaveTextContent('数据源表已被删除')
  })

  it('字段快捷插入 + 本地公式校验（空键名即时提示）', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    // 点击字段 chip 插入到公式光标处（默认末尾）
    fireEvent.click(await screen.findByText('产量', { selector: '[data-testid="analytics-field-chips"] .ant-tag' }))
    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue(`${MAIN_FORMULA.expr}[产量]`)

    // 清空键名 → 本地即时校验（不等后端）
    fireEvent.change(screen.getByLabelText('公式键名 1'), { target: { value: '' } })
    expect(screen.getByTestId('analytics-formula-error')).toHaveTextContent('键名不能为空')
    expect(screen.getByTestId('analytics-run-btn')).toBeDisabled()
  })

  it('导出描述统计 CSV：触发浏览器下载并提示成功', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await screen.findByTestId('analytics-stats-table', {}, { timeout: 5000 })

    fireEvent.click(screen.getByTestId('analytics-export-stats'))
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('描述统计已导出 CSV')).toBeInTheDocument()
  })

  it('智能推荐：应用图表 / 汇总 / 追加公式（跳过重复 key）/ 典型示例', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    // 选表后请求推荐
    await screen.findByTestId('analytics-recommend-dimension-产品')

    // 应用推荐图表 → 图表配置回填并标记未保存
    fireEvent.click(screen.getByTestId('analytics-recommend-chart'))
    expect(screen.getByTestId('analytics-chart-title')).toHaveValue('推荐趋势图')
    expect(await screen.findByText('已应用推荐图表')).toBeInTheDocument()
    expect(await screen.findByTestId('analytics-dirty')).toBeInTheDocument()

    // 应用推荐汇总 → 指标与 Top N 回填
    fireEvent.click(screen.getByTestId('analytics-recommend-summary'))
    await waitFor(() => expect(screen.getByTestId('analytics-summary-metric-label-0')).toHaveValue('总产量'))
    expect(screen.getByTestId('analytics-summary-topn')).toHaveValue('3')
    expect(await screen.findByText('已应用推荐分组汇总')).toBeInTheDocument()

    // 追加推荐公式：pass_rate 与现有公式重复 → 只追加 yield_total
    fireEvent.click(screen.getByTestId('analytics-recommend-formulas'))
    await waitFor(() => expect(screen.getByTestId('analytics-formula-expr-1')).toHaveValue('sum([产量])'))
    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue(MAIN_FORMULA.expr)
    expect(await screen.findByText('已追加 1 条推荐公式')).toBeInTheDocument()

    // 应用典型示例 → 公式 / 图表 / 汇总整体替换
    fireEvent.click(screen.getByTestId('analytics-recommend-examples'))
    const example = await screen.findByTestId('analytics-recommend-example-trend')
    expect(example).toHaveTextContent('产量趋势')
    fireEvent.click(example)

    await waitFor(() => expect(screen.getByTestId('analytics-chart-title')).toHaveValue('示例趋势'))
    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue('sum([产量])')
    expect(screen.queryByTestId('analytics-formula-expr-1')).not.toBeInTheDocument()
    expect(await screen.findByText('已应用典型示例「产量趋势」')).toBeInTheDocument()
  })

  it('分析列表：新建分析清空当前配置并移除 ?template 深链', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await screen.findByTestId('analytics-recommend')

    fireEvent.click(screen.getByTestId('analytics-manager-btn'))
    await screen.findByTestId('analytics-manager')
    fireEvent.click(screen.getByTestId('analytics-manager-new'))

    await waitFor(() => expect(screen.queryByTestId('analytics-template-meta')).not.toBeInTheDocument())
    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue('')
    expect(screen.getByTestId('analytics-chart-title')).toHaveValue('')
    // 数据源清空后推荐区块收起（不再展示维度 chips）/ 未保存标记消失
    expect(screen.getByTestId('analytics-recommend')).toHaveTextContent('选择数据表后展开')
    expect(screen.queryByTestId('analytics-recommend-group-dimension')).not.toBeInTheDocument()
    expect(screen.queryByTestId('analytics-dirty')).not.toBeInTheDocument()
  })

  it('顶部并列：未选表时推荐收起为空态，载入模板后展开显示表名与维度', async () => {
    // 未选表：推荐收起（表名称、维度为空）
    const first = renderPage('/w/1/analytics')
    const collapsed = await screen.findByTestId('analytics-recommend')
    expect(collapsed).toHaveTextContent('选择数据表后展开')
    expect(collapsed).not.toHaveTextContent('产品')
    expect(screen.queryByTestId('analytics-recommend-group-dimension')).not.toBeInTheDocument()
    first.unmount()

    // 深链载入模板（配置数据源）后展开：显示表名与维度 chips
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await screen.findByTestId('analytics-recommend-group-dimension')
    expect(screen.getByTestId('analytics-recommend')).toHaveTextContent('产品批次')
  })

  it('分析列表：复制模板后刷新列表并打开副本', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.click(screen.getByTestId('analytics-manager-btn'))
    await screen.findByTestId('analytics-manager')
    fireEvent.click(screen.getByTestId('analytics-manager-duplicate-7'))

    await waitFor(() => expect(duplicateBodies).toHaveLength(1))
    await waitFor(() => expect(screen.getByTestId('analytics-template-meta')).toHaveTextContent('批次合格率分布 副本'))
    expect(await screen.findByText('已复制为「批次合格率分布 副本」')).toBeInTheDocument()

    // 刷新后的模板列表包含副本
    fireEvent.click(screen.getByTestId('analytics-manager-btn'))
    expect(await screen.findByTestId('analytics-manager-item-100')).toHaveTextContent('批次合格率分布 副本')
  })

  it('分析列表：删除需确认，确认后移除模板', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.click(screen.getByTestId('analytics-manager-btn'))
    await screen.findByTestId('analytics-manager-item-8')
    fireEvent.click(screen.getByTestId('analytics-manager-delete-8'))

    const titles = await screen.findAllByText('删除分析「其他模板」？')
    const confirm = titles[0].closest('.ant-modal') as HTMLElement
    fireEvent.click(within(confirm).getByRole('button', { name: /删\s*除/ }))

    await waitFor(() => expect(deleteIds).toEqual([8]))
    expect(await screen.findByText('模板已删除')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('analytics-manager-item-8')).not.toBeInTheDocument())
  })
  // ── AI 生成分析模板 / 结论解读（ADR 0020 P3） ──

  it('AI 生成分析：成功回填公式 / 图表 / 汇总与模板名，展示 warnings 且不自动保存', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.change(screen.getByTestId('analytics-ai-question'), {
      target: { value: '按产品看平均合格率，并标出最低的三个产品' },
    })
    fireEvent.click(screen.getByTestId('analytics-ai-generate'))

    // 已填入编辑态（成功提示 + 名称）
    expect(await screen.findByTestId('analytics-ai-applied')).toHaveTextContent('AI 各产品合格率对比')
    await waitFor(() => expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue(AI_FORMULA_EXPR))
    expect(screen.getByTestId('analytics-chart-title')).toHaveValue('AI 合格率趋势')
    // 分组汇总指标标签被回填（与已有模板不同的标签）
    await waitFor(() =>
      expect(screen.getByTestId('analytics-summary-metric-label-0')).toHaveValue('AI 平均合格率'))
    // warnings 用 Alert 展示
    expect(screen.getByTestId('analytics-ai-warnings')).toHaveTextContent('表中无 month 字段')
    // 只填编辑态：不自动创建 / 更新模板，且请求体带当前表 id
    expect(createBodies).toHaveLength(0)
    expect(updateBodies).toHaveLength(0)
    expect(aiSuggestBodies).toEqual([{ table_id: TID, question: '按产品看平均合格率，并标出最低的三个产品' }])
    // 生成后进入「未保存」态
    expect(await screen.findByTestId('analytics-dirty')).toBeInTheDocument()
  })

  it('AI 生成分析：有未保存修改时先确认，确认后才覆盖编辑态', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    fireEvent.change(screen.getByTestId('analytics-formula-expr-0'), { target: { value: '[产量] * 2' } })
    expect(await screen.findByTestId('analytics-dirty')).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('analytics-ai-question'), { target: { value: '按产品看合格率' } })
    fireEvent.click(screen.getByTestId('analytics-ai-generate'))

    const confirm = await screen.findByRole('dialog')
    expect(confirm.querySelector('.ant-modal-confirm-title')).toHaveTextContent('覆盖当前编辑中的分析配置？')
    // 确认前不覆盖
    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue('[产量] * 2')

    fireEvent.click(within(confirm).getByRole('button', { name: '覆盖并填入' }))
    await waitFor(() =>
      expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue(AI_FORMULA_EXPR))
    expect(createBodies).toHaveLength(0)
    expect(updateBodies).toHaveLength(0)
  })

  it('AI 生成分析 422：展示后端 detail，且不改动当前配置', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    server.use(
      http.post('/api/v1/workspaces/1/analytics/ai/suggest-template', () =>
        HttpResponse.json({ detail: 'AI 生成的配置未通过校验：公式引用字段不存在' }, { status: 422 })),
    )

    fireEvent.change(screen.getByTestId('analytics-ai-question'), { target: { value: '按不存在的字段分析' } })
    fireEvent.click(screen.getByTestId('analytics-ai-generate'))

    expect(await screen.findByTestId('analytics-ai-error'))
      .toHaveTextContent('AI 生成的配置未通过校验：公式引用字段不存在')
    // 失败不改编辑态
    expect(screen.getByTestId('analytics-formula-expr-0')).toHaveValue(MAIN_FORMULA.expr)
    expect(screen.queryByTestId('analytics-dirty')).not.toBeInTheDocument()
  })

  it('未选择分析表时 AI 生成入口禁用', async () => {
    renderPage('/w/1/analytics')
    // AI 面板随「大模型已配置」查询异步出现（需求 0069），须用 findBy 等待
    expect(await screen.findByTestId('analytics-ai-question')).toBeDisabled()
    expect(screen.getByTestId('analytics-ai-generate')).toBeDisabled()
  })

  it('AI 解读：把汇总结果行（≤50）传给 explain，抽屉展示结论与口径提醒，且不写模板', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await screen.findByTestId('analytics-summary-table', {}, { timeout: 5000 })

    fireEvent.click(screen.getByTestId('analytics-ai-explain'))

    const drawer = await screen.findByTestId('analytics-ai-explain-drawer')
    await waitFor(() => expect(drawer).toHaveTextContent('产品 A 的合格率最高（96%）'))
    expect(screen.getByTestId('analytics-ai-caveats')).toHaveTextContent('样本仅覆盖 2 个产品')

    // 请求体：当前分组汇总行 + 图表类型 + 模板 id
    expect(aiExplainBodies).toHaveLength(1)
    expect(aiExplainBodies[0]).toMatchObject({
      summary_rows: [
        { group: 'A', 'avg(pass_rate)': 96 },
        { group: 'B', 'avg(pass_rate)': 89 },
      ],
      chart_type: 'bar',
      template_id: 7,
    })
    expect((aiExplainBodies[0].summary_rows as unknown[]).length).toBeLessThanOrEqual(50)
    // 只读：不写模板、不改数据
    expect(createBodies).toHaveLength(0)
    expect(updateBodies).toHaveLength(0)
    expect(computeBodies).toHaveLength(1)
  })

  it('AI 解读失败：抽屉展示后端 detail，可重新解读', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    await screen.findByTestId('analytics-summary-table', {}, { timeout: 5000 })

    server.use(
      http.post('/api/v1/workspaces/1/analytics/ai/explain', () =>
        HttpResponse.json({ detail: '上游模型服务不可用（502）' }, { status: 502 })),
    )

    fireEvent.click(screen.getByTestId('analytics-ai-explain'))
    expect(await screen.findByTestId('analytics-ai-explain-error'))
      .toHaveTextContent('上游模型服务不可用（502）')
    expect(screen.getByTestId('analytics-ai-explain-regenerate')).toBeInTheDocument()
  })
})

describe('AnalyticsPage 未配置大模型时隐藏 AI 入口（需求 0069）', () => {
  beforeEach(() => {
    setupHandlers()
    server.use(
      http.get('/api/v1/llm/config', () => HttpResponse.json({
        configured: false, base_url: '', model: '', has_api_key: false,
        system_prompt: '', default_system_prompt: '',
      })),
    )
  })

  it('AI 生成面板与「AI 解读」按钮都不渲染', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    await waitFor(() => expect(screen.getByTestId('analytics-run-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('analytics-run-btn'))
    // 等到图表结果真的渲染出来，确认「没有 AI 按钮」不是「结果还没到」
    await screen.findByTestId('analytics-summary-table', {}, { timeout: 5000 })

    expect(screen.queryByTestId('analytics-ai-panel')).toBeNull()
    expect(screen.queryByTestId('analytics-ai-explain')).toBeNull()
    // 非 AI 的结果区仍在：隐藏的是入口，不是整块结果
    expect(screen.getByTestId('chart-container')).toBeInTheDocument()
  })
})

describe('AnalyticsPage 区块启用开关', () => {
  beforeEach(() => {
    setupHandlers()
    // 回到产品默认：仅启用可视化；清掉 localStorage 残留，验证默认态与持久化
    useAnalyticsBlocksStore.setState({ byUser: {} })
    localStorage.removeItem('cndb_analytics_blocks')
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), writable: true, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), writable: true, configurable: true })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('默认仅启用可视化：分组汇总与计算模板区块不渲染，开关态正确', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    expect(screen.getByTestId('analytics-band-chart')).toBeInTheDocument()
    expect(screen.queryByTestId('analytics-band-summary')).not.toBeInTheDocument()
    expect(screen.queryByTestId('analytics-band-formula')).not.toBeInTheDocument()

    // 按钮化开关：aria-pressed 表达激活态
    expect(screen.getByTestId('analytics-block-toggle-chart')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('analytics-block-toggle-summary')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('analytics-block-toggle-formula')).toHaveAttribute('aria-pressed', 'false')
  })

  it('打开分组汇总开关后区块出现，并持久化到 localStorage', async () => {
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()

    // 初始无汇总区块；打开开关后出现
    expect(screen.queryByTestId('analytics-band-summary')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('analytics-block-toggle-summary'))
    expect(screen.getByTestId('analytics-band-summary')).toBeInTheDocument()

    // 持久化：按用户（未登录为 anon）写入 localStorage（persist 外层包 { state, version }）
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('cndb_analytics_blocks') ?? '{}')
      expect(stored.state?.byUser?.anon?.summary).toBe(true)
    })
  })

  it('开关状态按用户记忆：刷新（重新渲染）后保持', async () => {
    const first = renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    fireEvent.click(screen.getByTestId('analytics-block-toggle-formula'))
    expect(screen.getByTestId('analytics-band-formula')).toBeInTheDocument()
    first.unmount()

    // 重新渲染（模拟刷新）：计算模板区块仍启用
    renderPage('/w/1/analytics?template=7')
    await waitTemplateLoaded()
    expect(screen.getByTestId('analytics-band-formula')).toBeInTheDocument()
  })
})


describe('AnalyticsPage 链接数据源（ADR 0158 P2）', () => {
  const LINK_FIELDS = {
    link_id: 800,
    table_id: 100,
    table_name: '销售明细',
    target_type: 'table',
    fields: [
      { id: 1, name: '产品', field_type: 'text', order: 0 },
      { id: 2, name: '销售额', field_type: 'number', order: 1 },
    ],
  }

  function setupLinkHandlers(options: { readable?: boolean } = {}) {
    setupHandlers()
    server.use(
      http.get('/api/v1/workspaces/1/analytics/datasources', () =>
        HttpResponse.json({
          tables: [{ type: 'table', id: TID, name: '产品批次', readable: true }],
          links: [{
            type: 'link', id: 800, link_id: 800, name: '销售明细',
            source_workspace_name: '源工作区', expires_at: '2026-12-25T00:00:00Z',
            readable: options.readable ?? true,
          }],
        })),
      http.get('/api/v1/workspaces/1/links/800/fields', () => HttpResponse.json(LINK_FIELDS)),
      // 链接源的推荐（前端按 link_id 请求）
      http.get('/api/v1/workspaces/1/analytics/recommendations', () =>
        HttpResponse.json({ ...RECOMMENDATIONS, table_id: 100 })),
    )
  }

  async function pickLink() {
    fireEvent.mouseDown(screen.getByTestId('analytics-table-select'))
    const option = await screen.findByText(/销售明细/, { selector: '.ant-select-item-option-content' })
    fireEvent.click(option)
  }

  it('数据源下拉分组展示链接，选中后展示只读 / 到期提示', async () => {
    setupLinkHandlers()
    renderPage('/w/1/analytics')

    fireEvent.mouseDown(screen.getByTestId('analytics-table-select'))
    expect(await screen.findByText('外部链接（只读）')).toBeInTheDocument()
    await pickLink()

    expect(await screen.findByTestId('analytics-link-source-hint')).toHaveTextContent('只读引用')
    expect(screen.getByTestId('analytics-link-source-hint')).toHaveTextContent('源工作区')
  })

  it('链接不可读时选项禁用', async () => {
    setupLinkHandlers({ readable: false })
    renderPage('/w/1/analytics')

    fireEvent.mouseDown(screen.getByTestId('analytics-table-select'))
    const option = await screen.findByText(/销售明细/, { selector: '.ant-select-item-option-content' })
    const item = option.closest('.ant-select-item')
    expect(item).toHaveClass('ant-select-item-option-disabled')
  })

  it('运行分析：链接源发 source.type=link，且不带 table_id', async () => {
    setupLinkHandlers()
    renderPage('/w/1/analytics')
    await pickLink()

    // 至少配一条公式即可运行
    fireEvent.change(screen.getByTestId('analytics-formula-expr-0'), { target: { value: 'sum([销售额])' } })
    const runBtn = screen.getByTestId('analytics-run-btn')
    await waitFor(() => expect(runBtn).toBeEnabled())
    fireEvent.click(runBtn)

    await waitFor(() => expect(computeBodies).toHaveLength(1))
    expect(computeBodies[0].source).toEqual({ type: 'link', link_id: 800 })
    expect(computeBodies[0].table_id).toBeUndefined()
  })

  it('另存为：模板 config 带 source，table_id 传 null', async () => {
    setupLinkHandlers()
    renderPage('/w/1/analytics')
    await pickLink()
    fireEvent.change(screen.getByTestId('analytics-formula-expr-0'), { target: { value: 'sum([销售额])' } })

    fireEvent.click(screen.getByTestId('analytics-saveas-btn'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByTestId('analytics-template-name'), { target: { value: '跨部门汇总' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存$/ }))

    await waitFor(() => expect(createBodies).toHaveLength(1))
    expect(createBodies[0].table_id).toBeNull()
    expect((createBodies[0].config as Record<string, unknown>).source).toEqual({ type: 'link', link_id: 800 })
  })
})

describe('AnalyticsPage 复合数据源（ADR 0159 P2）', () => {
  const LINK_A = {
    type: 'link', id: 800, link_id: 800, name: '华东销售',
    source_workspace_name: '华东区', expires_at: '2026-12-25T00:00:00Z', readable: true,
  }
  const LINK_B = {
    type: 'link', id: 801, link_id: 801, name: '华南销售',
    source_workspace_name: '华南区', expires_at: '2026-12-25T00:00:00Z', readable: true,
  }

  const UNION_SOURCE = {
    type: 'union' as const,
    inputs: [
      { link_id: 800, alias: '华东销售' },
      { link_id: 801, alias: '华南销售' },
    ],
    columns: [
      { name: '区域', type: 'text', map: { '800': '区域', '801': '区域' } },
      { name: '销售额', type: 'number', map: { '800': '销售额', '801': '销售额' } },
    ],
  }

  function linkFields(id: number) {
    return {
      link_id: id,
      table_id: 100 + id,
      table_name: '销售明细',
      target_type: 'table',
      fields: [
        { id: 1, name: '区域', field_type: 'text', order: 0 },
        { id: 2, name: '销售额', field_type: 'number', order: 1 },
        // 800 与左表「产品」同名，用于验证 join 冲突列的 left. / right. 消歧
        ...(id === 800 ? [{ id: 3, name: '产品', field_type: 'text', order: 2 }] : []),
      ],
    }
  }

  function setupCompositeHandlers(options: {
    links?: Array<Record<string, unknown>>
    templates?: AnalyticsTemplate[]
  } = {}) {
    setupHandlers()
    if (options.templates) {
      templateList = options.templates
      server.use(http.get('/api/v1/workspaces/1/analytics/templates', () => HttpResponse.json(templateList)))
    }
    server.use(
      http.get('/api/v1/workspaces/1/analytics/datasources', () => HttpResponse.json({
        tables: [{ type: 'table', id: TID, name: '产品批次', readable: true }],
        links: options.links ?? [LINK_A, LINK_B],
      })),
      http.get('/api/v1/workspaces/1/links/800/fields', () => HttpResponse.json(linkFields(800))),
      http.get('/api/v1/workspaces/1/links/801/fields', () => HttpResponse.json(linkFields(801))),
      http.get('/api/v1/workspaces/1/analytics/recommendations', () =>
        HttpResponse.json({ ...RECOMMENDATIONS, table_id: 100 })),
    )
  }

  /** 打开数据源下拉并点选指定文案（下拉是 portal，需按选项内容定位） */
  async function pickDatasourceOption(label: RegExp) {
    fireEvent.mouseDown(screen.getByTestId('analytics-table-select'))
    const option = await screen.findByText(label, { selector: '.ant-select-item-option-content' })
    fireEvent.click(option)
  }

  /** 打开某个 Select 并点选最后一个匹配选项（最近打开的浮层在最后） */
  async function pickSelectOption(testId: string, label: RegExp) {
    fireEvent.mouseDown(screen.getByTestId(testId))
    const options = await screen.findAllByText(label, { selector: '.ant-select-item-option-content' })
    fireEvent.click(options[options.length - 1])
  }

  it('多链接汇总：选 2 个链接 → 同名字段生成映射 → 运行载荷 / 保存配置为 union', async () => {
    setupCompositeHandlers()
    renderPage('/w/1/analytics')

    await pickDatasourceOption(/多链接汇总/)
    const modal = await screen.findByRole('dialog')

    fireEvent.mouseDown(within(modal).getByTestId('analytics-union-inputs'))
    const optionA = await screen.findByText(/华东销售/, { selector: '.ant-select-item-option-content' })
    fireEvent.click(optionA)
    const optionB = await screen.findByText(/华南销售/, { selector: '.ant-select-item-option-content' })
    fireEvent.click(optionB)

    // 字段加载完成后自动生成同名列，仍允许手动重算
    await waitFor(() => expect(screen.getByTestId('analytics-union-column-name-0')).toHaveValue('区域'))
    fireEvent.click(screen.getByTestId('analytics-union-autofill'))
    fireEvent.click(within(modal).getByRole('button', { name: /应用数据源/ }))

    expect(await screen.findByTestId('analytics-composite-source-hint')).toHaveTextContent('多链接汇总')
    expect(screen.getByTestId('analytics-composite-input-link-800')).toHaveTextContent('可读')
    expect(screen.getByTestId('analytics-composite-input-link-801')).toHaveTextContent('可读')

    fireEvent.change(screen.getByTestId('analytics-formula-expr-0'), { target: { value: 'sum([销售额])' } })
    const runBtn = screen.getByTestId('analytics-run-btn')
    await waitFor(() => expect(runBtn).toBeEnabled())
    fireEvent.click(runBtn)

    await waitFor(() => expect(computeBodies).toHaveLength(1))
    expect(computeBodies[0].table_id).toBeUndefined()
    expect(computeBodies[0].source).toMatchObject({
      type: 'union',
      inputs: [{ link_id: 800 }, { link_id: 801 }],
      columns: [
        { name: '区域', type: 'text', map: { '800': '区域', '801': '区域' } },
        { name: '销售额', type: 'number', map: { '800': '销售额', '801': '销售额' } },
      ],
    })
    expect(computeBodies[0].filters).toEqual([])

    fireEvent.click(screen.getByTestId('analytics-saveas-btn'))
    // 复合源弹窗关闭动画期间仍留在 DOM（role=dialog 会重复），按输入框反查保存弹窗
    const saveName = await screen.findByTestId('analytics-template-name')
    const saveDialog = saveName.closest('[role="dialog"]') as HTMLElement
    fireEvent.change(saveName, { target: { value: '跨区汇总' } })
    fireEvent.click(within(saveDialog).getByRole('button', { name: /保\s*存$/ }))

    await waitFor(() => expect(createBodies).toHaveLength(1))
    expect(createBodies[0].table_id).toBeNull()
    expect((createBodies[0].config as Record<string, unknown>).source).toMatchObject({ type: 'union' })
  })

  it('跨工作区关联：左侧本表 + 右侧链接 → 关联键 → 运行载荷为 join', async () => {
    setupCompositeHandlers()
    renderPage('/w/1/analytics')

    await pickDatasourceOption(/跨工作区关联/)
    const modal = await screen.findByRole('dialog')

    await pickSelectOption('analytics-join-left', /产品批次/)
    await pickSelectOption('analytics-join-right', /华东销售/)

    const addKey = within(modal).getByTestId('analytics-join-add-key')
    await waitFor(() => expect(addKey).toBeEnabled())
    fireEvent.click(addKey)

    await pickSelectOption('analytics-join-key-left-0', /^产品/)
    await pickSelectOption('analytics-join-key-right-0', /^区域/)
    // 右侧关联键不重复输出；同名冲突列加 left. 前缀
    expect(screen.getByTestId('analytics-join-output-preview')).toHaveTextContent('left.产品')

    fireEvent.click(within(modal).getByRole('button', { name: /应用数据源/ }))
    fireEvent.change(screen.getByTestId('analytics-formula-expr-0'), { target: { value: 'sum([销售额])' } })
    const runBtn = screen.getByTestId('analytics-run-btn')
    await waitFor(() => expect(runBtn).toBeEnabled())
    fireEvent.click(runBtn)

    await waitFor(() => expect(computeBodies).toHaveLength(1))
    expect(computeBodies[0].source).toEqual({
      type: 'join',
      join_type: 'left',
      left: { table_id: TID },
      right: { link_id: 800 },
      on: [{ left_field: '产品', right_field: '区域' }],
    })
  })

  it('模板输入失效：逐项标注且运行按钮禁用（fail-closed）', async () => {
    const tpl: AnalyticsTemplate = makeTemplate({
      id: 12,
      name: '跨区汇总模板',
      table_id: null,
      config: {
        source: UNION_SOURCE,
        formulas: [{ key: 'total', label: '合计', expr: 'sum([销售额])' }],
        chart: null,
        summary: null,
        fields: [],
        limit: 1000,
      },
    })
    // 801 已被撤回：datasources 里不再出现
    setupCompositeHandlers({ links: [LINK_A], templates: [tpl] })
    renderPage('/w/1/analytics?template=12')
    await waitTemplateLoaded('跨区汇总模板')

    expect(await screen.findByTestId('analytics-composite-invalid')).toHaveTextContent('整体无法运行')
    expect(screen.getByTestId('analytics-composite-input-link-801')).toHaveTextContent('已失效')
    expect(screen.getByTestId('analytics-run-btn')).toBeDisabled()
  })
})
