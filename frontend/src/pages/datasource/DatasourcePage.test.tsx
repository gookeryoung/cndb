/** DatasourcePage 集成测试 —— 列表渲染 / 空态 / 新建抽屉 / 立即运行 / 运行历史. */

import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import DatasourcePage from './DatasourcePage'
import { LLM_PROMPT_PRESETS } from './llmPromptPresets'
import { act } from 'react'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import type { SyncJob } from '@/api'

const WID = 1

const PROVIDERS = [
  {
    name: 'http_json',
    label: '通用 HTTP/JSON',
    params_schema: { fields: [], placeholders: ['entrant', 'start', 'end'] },
    default_cursor: 'date',
    supports_paging: true,
  },
  {
    name: 'llm_prompt',
    label: '大模型提示词',
    params_schema: {
      fields: [
        { name: 'url_template', type: 'text', required: true, label: 'API 地址' },
        { name: 'model', type: 'text', required: true, label: '模型' },
        { name: 'temperature', type: 'number', default: 0.2 },
        { name: 'max_tokens', type: 'number', default: 4096 },
        { name: 'json_mode', type: 'boolean', default: true },
      ],
      placeholders: ['entrant', 'start', 'end', 'today'],
    },
    default_cursor: 'none',
    supports_paging: false,
  },
]

function makeJob(overrides: Partial<SyncJob> = {}): SyncJob {
  return {
    id: 3,
    workspace_id: WID,
    name: '北京天气日报',
    provider: 'http_json',
    table_id: 20,
    request_spec: { url_template: 'https://api.example.com/w?city={city}', paging: { mode: 'none' } },
    parser: 'json',
    entrant_param: 'city',
    entrant_keys: ['北京'],
    match_keys: ['city', 'day'],
    field_mapping: {},
    cursor: { strategy: 'date', field: 'day', backfill_start: '2024-01-01' },
    schedule: { mode: 'daily', at: '07:00' },
    enabled: true,
    last_run_at: '2026-10-20T01:00:00Z',
    last_status: 'success',
    created_at: '2026-10-19T00:00:00Z',
    updated_at: '2026-10-20T01:00:00Z',
    ...overrides,
  }
}

const TABLES = [{ id: 20, name: '天气日表' }]

let sessionBodies: Array<Record<string, unknown>> = []
let templateBodies: Array<Record<string, unknown>> = []
let jobBodies: Array<Record<string, unknown>> = []

type RunStatus = 'success' | 'failed' | 'running'

function makeRun(jobId: number, status: RunStatus, overrides: Record<string, unknown> = {}) {
  const running = status === 'running'
  return {
    id: 10 + jobId,
    job_id: jobId,
    status,
    trigger: 'manual',
    started_at: '2026-10-20T02:00:00Z',
    finished_at: running ? null : '2026-10-20T02:00:01Z',
    duration_ms: running ? null : 1000,
    cursor_from: '2024-01-01',
    cursor_to: '2026-10-20',
    fetched: running ? 500 : 2,
    inserted: running ? 480 : 2,
    updated: 0,
    skipped: 0,
    progress_total: running ? 10 : 2,
    progress_done: running ? 4 : 2,
    progress_entrant: running ? 'sh600519' : 'beijing',
    elapsed_ms: running ? 100_000 : 1000,
    rows_per_second: running ? 5 : 2,
    error_message: status === 'failed' ? '源故障' : '',
    detail: {},
    ...overrides,
  }
}

function setupHandlers(
  jobs: SyncJob[],
  options: {
    runStatus?: RunStatus
    runStatusByJob?: Record<number, RunStatus>
    runOverridesByJob?: Record<number, Record<string, unknown>>
    createTemplateError?: string
    previewResult?: Record<string, unknown>
  } = {},
) {
  const calls: string[] = []
  sessionBodies = []
  templateBodies = []
  jobBodies = []
  server.use(
    http.get(`/api/v1/workspaces/${WID}/datasource/providers`, () => HttpResponse.json({ providers: PROVIDERS })),
    http.get(`/api/v1/workspaces/${WID}/datasource/sync-jobs`, () =>
      HttpResponse.json({ total: jobs.length, jobs }),
    ),
    http.post(`/api/v1/workspaces/${WID}/datasource/sync-jobs/:id/preview`, () => {
      calls.push('preview')
      return HttpResponse.json(
        options.previewResult ?? {
          status: 'success',
          total: 1,
          columns: ['date', 'city', 'weather'],
          plans: 1,
          succeeded: 1,
          cursor_from: '',
          cursor_to: '',
          rows: [{ date: '2026-10-22', city: '北京', weather: '晴' }],
          failures: [],
          normalize_failures: [],
          suggested_match_keys: ['date', 'city'],
        },
      )
    }),
    http.post(`/api/v1/workspaces/${WID}/datasource/sync-jobs`, async ({ request }) => {
      calls.push('create-job')
      const body = (await request.json()) as Record<string, unknown>
      jobBodies.push(body)
      return HttpResponse.json({ ...makeJob(), id: 31, ...body })
    }),
    http.put(`/api/v1/workspaces/${WID}/datasource/sync-jobs/:id`, async ({ request, params }) => {
      calls.push('update-job')
      const body = (await request.json()) as Record<string, unknown>
      jobBodies.push(body)
      return HttpResponse.json({ ...jobs[0], id: Number(params.id), ...body })
    }),
    http.get(`/api/v1/workspaces/${WID}/tables`, () => HttpResponse.json(TABLES)),
    http.get(`/api/v1/workspaces/${WID}/datasource/sessions`, () =>
      HttpResponse.json({
        total: 1,
        sessions: [
          {
            id: 5,
            workspace_id: WID,
            name: '行情源 A',
            headers: { 'User-Agent': 'cndb' },
            secret_keys: ['api_key'],
            created_at: '2026-10-20T00:00:00Z',
            updated_at: '2026-10-20T00:00:00Z',
          },
        ],
      }),
    ),
    http.put(`/api/v1/workspaces/${WID}/datasource/sessions/:id`, async ({ request }) => {
      calls.push('update-session')
      sessionBodies.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json({
        id: 5,
        workspace_id: WID,
        name: '行情源 A（改）',
        headers: {},
        secret_keys: ['api_key'],
        created_at: '2026-10-20T00:00:00Z',
        updated_at: '2026-10-20T00:00:00Z',
      })
    }),
    http.delete(`/api/v1/workspaces/${WID}/datasource/sessions/:id`, () => {
      calls.push('delete-session')
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(`/api/v1/workspaces/${WID}/datasource/domain-templates`, () =>
      HttpResponse.json({
        templates: [
          {
            id: 'weather_daily',
            provider: 'http_json',
            name: '天气日趋势',
            description: '气温 + 温差',
            reason: '气温类时序首选',
            formulas: [
              {
                key: 'ma5',
                label: '5日均线',
                expr: 'round(ma([close], 5), 2)',
                partition_by: 'symbol',
                order_by: 'trade_date',
              },
            ],
            chart: { type: 'line', x: 'trade_date', y: 'close', series: 'symbol', title: '趋势', aggregation: 'avg' },
            summary: null,
          },
        ],
      }),
    ),
    http.post(`/api/v1/workspaces/${WID}/analytics/templates`, async ({ request }) => {
      calls.push('create-template')
      const body = (await request.json()) as { name: string }
      templateBodies.push(body as Record<string, unknown>)
      if (options.createTemplateError) {
        return HttpResponse.json({ detail: options.createTemplateError }, { status: 400 })
      }
      return HttpResponse.json({
        id: 99,
        workspace_id: WID,
        table_id: 20,
        name: body.name,
        description: '',
        config: { formulas: [], chart: null, summary: null, fields: [], limit: 1000 },
        updated_at: '2026-10-20T00:00:00Z',
      })
    }),
    http.post(`/api/v1/workspaces/${WID}/datasource/sync-jobs/:id/run`, ({ params }) => {
      calls.push(`run:${params.id}`)
      const job = jobs.find(item => item.id === Number(params.id)) ?? jobs[0]
      const status = options.runStatusByJob?.[job.id] ?? options.runStatus ?? 'success'
      return HttpResponse.json({
        job,
        run: makeRun(job.id, status, options.runOverridesByJob?.[job.id]),
      })
    }),
    http.get(`/api/v1/workspaces/${WID}/datasource/sync-jobs/:id/runs`, ({ params }) => {
      const jobId = Number(params.id)
      const status = options.runStatusByJob?.[jobId] ?? options.runStatus ?? 'success'
      return HttpResponse.json({
        total: 1,
        runs: [makeRun(jobId, status, options.runOverridesByJob?.[jobId])],
      })
    }),
  )
  return calls
}

function renderPage() {
  return renderProviders(
    <Routes>
      <Route path="/w/:wid/datasource" element={<DatasourcePage />} />
    </Routes>,
    { route: `/w/${WID}/datasource` },
  )
}

describe('DatasourcePage', () => {
  it('渲染任务列表：名称 / 适配器 / 目标表 / 调度 / 上次状态', async () => {
    setupHandlers([makeJob()])
    renderPage()

    expect(await screen.findByText('北京天气日报')).toBeInTheDocument()
    expect(screen.getByText('通用 HTTP/JSON')).toBeInTheDocument()
    expect(screen.getByText('天气日表')).toBeInTheDocument()
    expect(screen.getByText('每天 07:00')).toBeInTheDocument()
    expect(screen.getByText('成功')).toBeInTheDocument()
  })

  it('停用任务显示「已停用」标签', async () => {
    setupHandlers([makeJob({ enabled: false, last_status: '' })])
    renderPage()
    expect(await screen.findByText('已停用')).toBeInTheDocument()
    expect(screen.getByText('未运行')).toBeInTheDocument()
  })

  it('空列表显示引导文案', async () => {
    setupHandlers([])
    renderPage()
    expect(await screen.findByText('还没有同步任务')).toBeInTheDocument()
  })

  it('点击「新建同步任务」打开抽屉', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /新建同步任务/ }))
    expect(await screen.findByText('新建同步任务', { selector: '.ant-drawer-title' })).toBeInTheDocument()
  })

  it('新建时任务名称默认填好，可直接保存', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /新建同步任务/ }))
    const nameInput = (await screen.findByTestId('datasource-name-input')) as HTMLInputElement
    expect(nameInput.value).toMatch(/^同步任务 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })

  it('保存成功后不把用户输入重置成默认任务名（providers 重新取数不再触发重置）', async () => {
    // 回归 2026-12-05 CI flaky：初始化 effect 的依赖里曾带 `providers`。保存后
    // `invalidate()` 刷新列表，若 providers 查询同时重新取数（返回**新数组引用**），
    // effect 就会重跑 → 表单被 `setFieldsValue({name: defaultJobName()})` 重置，
    // 用户填的名字被抹掉，表现为「点了保存、按钮一直 loading、列表里也没有新任务」。
    //
    // 复现要点：必须让 providers **真的重新取数**（jsdom 里默认引用不变，碰不到旧 bug），
    // 所以这里用 queryClient.invalidateQueries 精确触发该查询。
    //
    // 说明：这是**行为守卫**而非「必然能复现旧 bug」的测试 —— jsdom 对 antd Form 的
    // setFieldsValue 生效时机与真实浏览器不同，旧 bug 在 jsdom 里不一定触发。真实复现
    // 证据是 `datasource.spec.ts` 连续 3 次 `--fail-on-flaky-tests` 全绿（修复前每次首跑
    // 必红：抽屉卡在 loading、列表为空）。
    const calls: string[] = []
    server.use(
      http.get(`/api/v1/workspaces/${WID}/datasource/providers`, () =>
        // 每次返回**新对象**，引用必然不同，模拟真实重新取数
        HttpResponse.json({ providers: PROVIDERS.map(p => ({ ...p })) })),
      http.get(`/api/v1/workspaces/${WID}/datasource/sync-jobs`, () => HttpResponse.json({ total: 0, jobs: [] })),
      http.post(`/api/v1/workspaces/${WID}/datasource/sync-jobs`, async ({ request }) => {
        calls.push('create-job')
        const body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ ...makeJob(), name: String(body.name) }, { status: 201 })
      }),
    )
    const { queryClient } = renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /新建同步任务/ }))
    const nameInput = (await screen.findByTestId('datasource-name-input')) as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: '用户自定义任务名' } })
    fireEvent.change(await screen.findByTestId('datasource-url-template'), {
      target: { value: 'https://api.example.com/w?city={city}' },
    })
    fireEvent.click(screen.getByTestId('datasource-save-btn'))
    await waitFor(() => expect(calls).toContain('create-job'))

    // 模拟「保存后同页其它查询刷新」：让 providers 重新取数
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['datasource', 'providers', WID] })
    })

    // 关键断言：providers 重取之后，表单值仍是用户输入（旧 bug 会在这里变回默认名）
    const current = screen.getByTestId('datasource-name-input') as HTMLInputElement
    expect(current.value).toBe('用户自定义任务名')
  })

  it('providers 晚到 + 用户已填任务名时，仍要补上默认适配器（否则保存被校验静默拦下）', async () => {
    // 回归 2026-12-05 第二次 CI flaky：上一条修复把「providers 晚到时补默认适配器」
    // 的守卫写成了「用户填过 name 就跳过」。而 E2E 正是先填 name、再等 providers 到货，
    // 于是适配器永远为空 → 点保存被表单校验静默拦下（抽屉不关、按钮转圈、**没有 POST**、
    // 列表里没有新任务）。判据必须只看「适配器字段本身是否为空」。
    const calls = setupHandlers([makeJob()])
    let providersServed = false
    let release: (() => void) | undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    server.use(
      http.get(`/api/v1/workspaces/${WID}/datasource/providers`, async () => {
        await gate
        providersServed = true
        return HttpResponse.json({ providers: PROVIDERS })
      }),
      http.get(`/api/v1/workspaces/${WID}/datasource/sync-jobs`, () => HttpResponse.json({ total: 0, jobs: [] })),
      http.post(`/api/v1/workspaces/${WID}/datasource/sync-jobs`, async ({ request }) => {
        calls.push('create-job')
        const body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ ...makeJob(), name: String(body.name) }, { status: 201 })
      }),
    )
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /新建同步任务/ }))

    // providers 还没到 → 用户先填 name 与 URL（E2E 的真实顺序）
    const nameInput = (await screen.findByTestId('datasource-name-input')) as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: 'E2E 同步任务' } })
    fireEvent.change(await screen.findByTestId('datasource-url-template'), {
      target: { value: 'https://api.example.com/w?city={city}' },
    })

    // providers 到货（此时 name 已有值，旧写法会因此跳过补 provider）
    release?.()
    await waitFor(() => expect(providersServed).toBe(true))

    fireEvent.click(screen.getByTestId('datasource-save-btn'))
    // 关键断言：确实发出了创建请求（旧 bug 下被适配器必填校验拦下，永不出网）
    await waitFor(() => expect(calls).toContain('create-job'), { timeout: 3000 })
  })

  it('保存并预览后再次保存复用已创建任务，不重复建', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /新建同步任务/ }))
    fireEvent.change(await screen.findByTestId('datasource-url-template'), {
      target: { value: 'https://api.example.com/w?city={city}' },
    })

    fireEvent.click(screen.getByTestId('datasource-save-preview-btn'))
    await waitFor(() => expect(calls).toContain('preview'))
    expect(calls.filter(call => call === 'create-job')).toHaveLength(1)

    // 抽屉未关闭，再次保存应更新刚创建的任务，而不是再建一条
    fireEvent.click(screen.getByTestId('datasource-save-btn'))
    await waitFor(() => expect(calls).toContain('update-job'))
    expect(calls.filter(call => call === 'create-job')).toHaveLength(1)
  })

  it('编辑任务切换为对外推送后提交 push_spec', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    await screen.findByText(/编辑同步任务 · 北京天气日报/)

    fireEvent.click(screen.getByRole('radio', { name: /推送/ }))
    // 推送说明收进「方向」标签的 ? tooltip，不再用 Alert 占一行
    expect(await screen.findByText('源数据表')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // 推送字段与增量字段的口径白话化（ADR 0105 R1/R2）
    expect(screen.getByText('推送字段（留空 = 全部未隐藏字段）')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('updated_at / day；留空每次全量')).toBeInTheDocument()
    const dirTip = document.querySelector('.cn-datasource-dir .ant-form-item-tooltip') as HTMLElement
    expect(dirTip).toBeTruthy()
    fireEvent.mouseEnter(dirTip)
    expect(await screen.findByText(/对外推送：按批把源数据表的行发送到外部接口/)).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('https://example.com/api/ingest'), {
      target: { value: 'https://example.com/ingest' },
    })
    fireEvent.click(screen.getByTestId('datasource-save-btn'))
    await waitFor(() => expect(calls).toContain('update-job'))
    const body = jobBodies[jobBodies.length - 1]!
    expect(body.direction).toBe('push')
    expect(body.table_id).toBe(20)
    expect((body.push_spec as Record<string, unknown>).url_template).toBe('https://example.com/ingest')
    expect((body.push_spec as Record<string, unknown>).batch_size).toBe(100)
    expect(body.request_spec).toEqual({})
  })

  it('点击「编辑」打开抽屉并回填名称', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    expect(await screen.findByText(/编辑同步任务 · 北京天气日报/)).toBeInTheDocument()
  })

  it('立即运行调用接口并提示结果', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '立即运行 北京天气日报' }))
    await waitFor(() => expect(calls).toContain('run:3'))
    expect(await screen.findByText(/新增 2 \/ 更新 0/)).toBeInTheDocument()
  })

  it('运行失败时提示错误原因', async () => {
    setupHandlers([makeJob()], { runStatus: 'failed' })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '立即运行 北京天气日报' }))
    expect(await screen.findByText(/同步失败：源故障/)).toBeInTheDocument()
  })

  it('运行中展示请求进度与当前标的（ADR 0037 C2）', async () => {
    setupHandlers([makeJob({ last_status: 'running' })], { runStatus: 'running' })
    renderPage()

    const panel = await screen.findByTestId('datasource-sync-progress')
    expect(within(panel).getByText(/4\/10 请求/)).toBeInTheDocument()
    expect(within(panel).getByText(/当前标的 sh600519/)).toBeInTheDocument()
    expect(within(panel).getByText(/已写入 500 行/)).toBeInTheDocument()
    expect(within(panel).getByText(/5\.0 行\/秒/)).toBeInTheDocument()
    expect(within(panel).getByText(/已用时 1分40秒/)).toBeInTheDocument()
    expect(within(panel).getByText('40%')).toBeInTheDocument()
  })

  it('多个运行中任务在顶部各占一行且字段独立（ADR 0041 C1/C2）', async () => {
    setupHandlers(
      [
        makeJob({ id: 3, name: '北京天气日报', last_status: 'running', last_run_at: '2026-10-20T01:00:00Z' }),
        makeJob({ id: 4, name: '上海天气日报', last_status: 'running', last_run_at: '2026-10-20T02:00:00Z' }),
      ],
      {
        runStatus: 'running',
        runOverridesByJob: {
          3: { progress_total: 10, progress_done: 4, fetched: 500, rows_per_second: 5, elapsed_ms: 100_000 },
          4: {
            progress_total: 20,
            progress_done: 5,
            progress_entrant: 'sh000001',
            fetched: 800,
            rows_per_second: 8,
            elapsed_ms: 200_000,
          },
        },
      },
    )
    renderPage()

    const beijing = await screen.findByTestId('datasource-sync-progress-3')
    const shanghai = await screen.findByTestId('datasource-sync-progress-4')
    expect(within(beijing).getByText('「北京天气日报」运行中')).toBeInTheDocument()
    expect(within(beijing).getByText(/4\/10 请求/)).toBeInTheDocument()
    expect(within(beijing).getByText(/5\.0 行\/秒/)).toBeInTheDocument()
    expect(within(shanghai).getByText('「上海天气日报」运行中')).toBeInTheDocument()
    expect(within(shanghai).getByText(/5\/20 请求/)).toBeInTheDocument()
    expect(within(shanghai).getByText(/当前标的 sh000001/)).toBeInTheDocument()
    expect(within(shanghai).getByText(/8\.0 行\/秒/)).toBeInTheDocument()
    expect(within(shanghai).getByText(/已用时 3分20秒/)).toBeInTheDocument()
  })

  it('超过 5 个运行任务折叠并可展开（ADR 0041 C3）', async () => {
    const jobs = Array.from({ length: 6 }, (_, index) =>
      makeJob({
        id: 10 + index,
        name: `多任务 ${index + 1}`,
        last_status: 'running',
        last_run_at: `2026-10-20T0${index}:00:00Z`,
      }),
    )
    setupHandlers(jobs, { runStatus: 'running' })
    renderPage()

    const panel = await screen.findByTestId('datasource-sync-progress')
    await waitFor(() => expect(within(panel).getAllByTestId(/^datasource-sync-progress-\d+$/)).toHaveLength(5))
    const toggle = within(panel).getByTestId('datasource-sync-progress-toggle')
    expect(toggle).toHaveTextContent('还有 1 个任务运行中')

    fireEvent.click(toggle)
    await waitFor(() => expect(within(panel).getAllByTestId(/^datasource-sync-progress-\d+$/)).toHaveLength(6))
    expect(within(panel).getByTestId('datasource-sync-progress-toggle')).toHaveTextContent('收起')
  })

  it('无运行中任务时不渲染顶部运行区（ADR 0041 C1）', async () => {
    setupHandlers([makeJob({ last_status: 'success' })], { runStatus: 'success' })
    renderPage()

    await screen.findByText('北京天气日报')
    expect(screen.queryByTestId('datasource-sync-progress')).not.toBeInTheDocument()
  })

  it('并发收尾各自提示一次并移除已完成行（ADR 0041 C5）', async () => {
    setupHandlers(
      [
        makeJob({ id: 3, name: '北京天气日报', last_status: 'running', last_run_at: '2026-10-20T01:00:00Z' }),
        makeJob({ id: 4, name: '上海天气日报', last_status: 'running', last_run_at: '2026-10-20T02:00:00Z' }),
      ],
      { runStatusByJob: { 3: 'success', 4: 'success' } },
    )
    renderPage()

    expect(await screen.findByText(/「北京天气日报」成功：新增 2 \/ 更新 0/, {}, { timeout: 10_000 })).toBeInTheDocument()
    expect(await screen.findByText(/「上海天气日报」成功：新增 2 \/ 更新 0/, {}, { timeout: 10_000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('datasource-sync-progress')).not.toBeInTheDocument())
  })

  it('一个任务先结束只移除该行，其他任务继续展示（ADR 0041 C5）', async () => {
    setupHandlers(
      [
        makeJob({ id: 3, name: '北京天气日报', last_status: 'running', last_run_at: '2026-10-20T01:00:00Z' }),
        makeJob({ id: 4, name: '上海天气日报', last_status: 'running', last_run_at: '2026-10-20T02:00:00Z' }),
      ],
      { runStatusByJob: { 3: 'success', 4: 'running' } },
    )
    renderPage()

    expect(await screen.findByText(/「北京天气日报」成功：新增 2 \/ 更新 0/, {}, { timeout: 10_000 })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('datasource-sync-progress-3')).not.toBeInTheDocument())
    expect(screen.getByTestId('datasource-sync-progress-4')).toBeInTheDocument()
  })

  it('手动触发后立即出现运行行（ADR 0041 D5）', async () => {
    setupHandlers([makeJob({ last_status: 'success' })], { runStatus: 'running' })
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: '立即运行 北京天气日报' }))
    const row = await screen.findByTestId('datasource-sync-progress-3')
    expect(within(row).getByText(/4\/10 请求/)).toBeInTheDocument()
  })

  it('打开运行历史抽屉', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '运行历史 北京天气日报' }))
    expect(await screen.findByText(/运行历史 · 北京天气日报/)).toBeInTheDocument()
  })
})

describe('DatasourcePage · 凭证会话与领域模板', () => {
  it('编辑抽屉显示凭证会话与请求间隔', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    // antd 6：Drawer 内容容器类由 .ant-drawer-content 改为 .ant-drawer-section
    const drawer = screen.getByText(/编辑同步任务 · 北京天气日报/).closest('.ant-drawer-section') as HTMLElement
    expect(within(drawer).getByText('凭证会话')).toBeInTheDocument()
    expect(within(drawer).getByText('请求间隔（毫秒）')).toBeInTheDocument()
    // 初级用户指路：抽屉顶部帮助链接 + 会话空选项的白话解释（ADR 0105 R1/R5）
    expect(within(drawer).getByRole('link', { name: /数据同步帮助/ })).toHaveAttribute(
      'href',
      '/help/configuration/datasource#help-schedule',
    )
    expect(within(drawer).getByText('不使用会话（密钥直接写在请求模板里）')).toBeInTheDocument()
  })

  it('会话管理：列表展示已有会话，可进入新建表单', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    fireEvent.click(screen.getByTestId('datasource-session-create'))

    // 列表态：已有会话 + 密钥键名（值不回显）
    const table = await screen.findByTestId('datasource-sessions-table')
    expect(within(table).getByText('行情源 A')).toBeInTheDocument()
    expect(within(table).getByText('api_key')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('datasource-session-new'))
    expect(await screen.findByTestId('datasource-session-name')).toBeInTheDocument()
  })

  it('编辑会话：密钥留空时请求体不带 secrets（不误清空）', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    fireEvent.click(screen.getByTestId('datasource-session-create'))

    fireEvent.click(await screen.findByRole('button', { name: '编辑会话 行情源 A' }))
    // 名称回填、密钥留空
    expect(await screen.findByTestId('datasource-session-name')).toHaveValue('行情源 A')
    expect(screen.getByTestId('datasource-session-secrets')).toHaveValue('')

    fireEvent.change(screen.getByTestId('datasource-session-name'), { target: { value: '行情源 A（改）' } })
    fireEvent.click(screen.getByTestId('datasource-session-save'))

    await waitFor(() => expect(calls).toContain('update-session'))
    expect(sessionBodies[0].name).toBe('行情源 A（改）')
    expect('secrets' in sessionBodies[0]).toBe(false)
  })

  it('编辑会话：填写密钥时整体替换', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    fireEvent.click(screen.getByTestId('datasource-session-create'))
    fireEvent.click(await screen.findByRole('button', { name: '编辑会话 行情源 A' }))

    fireEvent.change(await screen.findByTestId('datasource-session-secrets'), {
      target: { value: '{"api_key":"new"}' },
    })
    fireEvent.click(screen.getByTestId('datasource-session-save'))

    await waitFor(() => expect(calls).toContain('update-session'))
    expect(sessionBodies[0].secrets).toEqual({ api_key: 'new' })
  })

  it('删除会话：确认后调用删除接口并提示会解绑任务', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    fireEvent.click(screen.getByTestId('datasource-session-create'))

    fireEvent.click(await screen.findByRole('button', { name: '删除会话 行情源 A' }))
    // 页面本身已有 Modal：按文案找到 confirm 那个 dialog，再点它的确认按钮
    const confirm = await waitFor(() => {
      const found = screen.getAllByRole('dialog').find(item => item.textContent?.includes('会自动解绑'))
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    const buttons = within(confirm).getAllByRole('button')
    fireEvent.click(buttons[buttons.length - 1])

    await waitFor(() => expect(calls).toContain('delete-session'))
    expect(await screen.findByText('会话已删除')).toBeInTheDocument()
  })

  it('套用领域分析模板调用 analytics 建模板接口', async () => {
    const calls = setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '套用分析模板 北京天气日报' }))
    fireEvent.click(await screen.findByText('天气日趋势'))
    await waitFor(() => expect(calls).toContain('create-template'))
    expect(await screen.findByText(/已创建分析模板/)).toBeInTheDocument()
  })

  it('套用模板时按任务字段映射翻译成目标字段名', async () => {
    const calls = setupHandlers([
      makeJob({ field_mapping: { close: { name: '收盘价' }, trade_date: '交易日', symbol: { name: '代码' } } }),
    ])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '套用分析模板 北京天气日报' }))
    fireEvent.click(await screen.findByText('天气日趋势'))
    await waitFor(() => expect(calls).toContain('create-template'))

    const config = templateBodies[0].config as {
      formulas: Array<Record<string, unknown>>
      chart: Record<string, unknown>
    }
    expect(config.formulas[0]).toMatchObject({
      expr: 'round(ma([收盘价], 5), 2)',
      partition_by: '代码',
      order_by: '交易日',
    })
    expect(config.chart).toMatchObject({ x: '交易日', y: '收盘价', series: '代码' })
  })

  it('套用失败时展示后端校验原因，不猜字段映射', async () => {
    setupHandlers([makeJob()], { createTemplateError: '公式 ma5 引用了不存在的字段: close' })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '套用分析模板 北京天气日报' }))
    fireEvent.click(await screen.findByText('天气日趋势'))
    expect(await screen.findByText(/套用失败：公式 ma5 引用了不存在的字段: close/)).toBeInTheDocument()
  })
})

function makeLlmJob(overrides: Partial<SyncJob> = {}): SyncJob {
  return makeJob({
    name: '模型日报',
    provider: 'llm_prompt',
    request_spec: {
      url_template: 'https://api.deepseek.com',
      prompt: { system: '你是数据抽取助手', user_template: '请生成 {today} 的天气摘要，地区：{entrant}' },
      llm: { model: 'deepseek-chat', temperature: 0.2, max_tokens: 4096, json_mode: true },
      time_window: { mode: 'none' },
    },
    entrant_param: null,
    entrant_keys: [],
    cursor: { strategy: 'none' },
    match_keys: ['day'],
    ...overrides,
  })
}

describe('DatasourcePage · 大模型提示词', () => {
  it('极简表单只保留提示词相关项，系统提示词收进高级设置', async () => {
    setupHandlers([makeLlmJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 模型日报' }))

    const userInput = await screen.findByTestId('datasource-llm-user')
    const drawer = userInput.closest('.ant-drawer-section') as HTMLElement
    expect(userInput).toHaveValue('请生成 {today} 的天气摘要，地区：{entrant}')
    expect(within(drawer).getByText('用户提示词')).toBeInTheDocument()
    expect(within(drawer).getByText('目标表（留空则按任务名自动建表）')).toBeInTheDocument()
    // 连接配置改由「个人设置 → 大模型」提供，表单内只做提示
    expect(within(drawer).getByTestId('datasource-llm-personal-hint')).toHaveTextContent(
      '使用「个人设置 → 大模型」中的连接配置；未配置请先到个人设置填写 API Key',
    )
    expect(within(drawer).queryByText('API 地址')).not.toBeInTheDocument()
    expect(within(drawer).queryByTestId('datasource-llm-model')).not.toBeInTheDocument()
    expect(within(drawer).queryByText('响应数组路径')).not.toBeInTheDocument()
    // 高级设置默认收起：系统提示词输入框未挂载
    expect(within(drawer).getByText(/高级设置/)).toBeInTheDocument()
    expect(within(drawer).queryByTestId('datasource-llm-system')).not.toBeInTheDocument()
  })

  it('高级设置展开后可覆盖系统提示词', async () => {
    setupHandlers([makeLlmJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 模型日报' }))
    fireEvent.click(await screen.findByText(/高级设置/))
    expect(await screen.findByTestId('datasource-llm-system')).toHaveValue('你是数据抽取助手')
  })

  it('推荐提示词默认收起，展开后显示详情并可一键填入', async () => {
    setupHandlers([makeLlmJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 模型日报' }))
    fireEvent.click(await screen.findByTestId('datasource-llm-presets-btn'))

    const first = await screen.findByTestId('datasource-llm-preset-daily_news')
    const modal = first.closest('.ant-modal-container') as HTMLElement
    expect(within(modal).getAllByTestId(/^datasource-llm-preset-/)).toHaveLength(LLM_PROMPT_PRESETS.length)
    for (const preset of LLM_PROMPT_PRESETS) {
      expect(within(modal).getByText(preset.name)).toBeInTheDocument()
    }
    // 默认收起：详情（适用场景 / 建议字段 / 建议幂等键）不渲染
    expect(within(modal).queryByText(LLM_PROMPT_PRESETS[0].description)).not.toBeInTheDocument()
    expect(within(modal).queryByText(/建议字段：/)).not.toBeInTheDocument()

    // 点击场景名展开详情
    fireEvent.click(first)
    expect(await within(modal).findByText(LLM_PROMPT_PRESETS[0].description)).toBeInTheDocument()
    expect(within(modal).getByText(`建议字段：${LLM_PROMPT_PRESETS[0].target_fields.join(', ')}`)).toBeInTheDocument()
    expect(within(modal).getByText(`建议幂等键：${LLM_PROMPT_PRESETS[0].match_keys.join(', ')}`)).toBeInTheDocument()

    fireEvent.click(within(modal).getByTestId('llm-preset-use-daily_news'))
    expect(await screen.findByTestId('datasource-llm-user')).toHaveValue(LLM_PROMPT_PRESETS[0].prompt)
    expect(await screen.findByTestId('datasource-llm-preset-hint')).toHaveTextContent(
      `建议幂等键：${LLM_PROMPT_PRESETS[0].match_keys.join('、')}`,
    )
  })

  it('保存时 request_spec 不带 url_template / model，只提交提示词', async () => {
    const calls = setupHandlers([makeLlmJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 模型日报' }))
    fireEvent.change(await screen.findByTestId('datasource-llm-user'), {
      target: { value: '请生成 {today} 的行业政策摘要，只输出 JSON 对象数组' },
    })
    fireEvent.click(screen.getByTestId('datasource-save-btn'))

    await waitFor(() => expect(calls).toContain('update-job'))
    const spec = jobBodies[0].request_spec as Record<string, unknown>
    expect(spec.prompt).toMatchObject({
      user_template: '请生成 {today} 的行业政策摘要，只输出 JSON 对象数组',
      system: '你是数据抽取助手',
    })
    expect(spec).not.toHaveProperty('url_template')
    expect(spec).not.toHaveProperty('llm')
    expect(spec).not.toHaveProperty('paging')
    expect(spec).not.toHaveProperty('data_path')
  })

  it('保存并预览展示后端自动识别的幂等键', async () => {
    const calls = setupHandlers([makeLlmJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 模型日报' }))
    fireEvent.click(await screen.findByTestId('datasource-save-preview-btn'))

    await waitFor(() => expect(calls).toContain('preview'))
    expect(await screen.findByText('自动识别幂等键：date, city')).toBeInTheDocument()
    // 预览时抽屉保持打开（便于对照建议幂等键）
    expect(screen.getByTestId('datasource-llm-user')).toBeInTheDocument()
  })

  it('cron 调度时高级设置提示确认自动识别的幂等键', async () => {
    setupHandlers([makeLlmJob({ schedule: { mode: 'cron', expr: '0 7 * * *' } })])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 模型日报' }))
    fireEvent.click(await screen.findByText(/高级设置/))
    expect(await screen.findByText(/cron 任务建议预览后确认自动识别的幂等键/)).toBeInTheDocument()
  })

  it('非 llm_prompt 任务回归：显示 URL 模板与响应数组路径，不渲染提示词字段', async () => {
    setupHandlers([makeJob()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    expect(await screen.findByText('响应数组路径')).toBeInTheDocument()
    expect(screen.getByTestId('datasource-url-template')).toBeInTheDocument()
    expect(screen.queryByTestId('datasource-llm-user')).not.toBeInTheDocument()
    expect(screen.queryByTestId('datasource-llm-model')).not.toBeInTheDocument()
  })

  it('编辑 http 任务不保留已删除声明（ADR 0104），保留 record_layout / entrant_source / rate_limit_ms', async () => {
    // ADR 0104：rows_array / row_defaults / row_filter / workers / backfill_date 已删除，
    // 编辑保存必须剔除这些旧键；其余未挂载声明（record_layout 等）仍原样保留
    setupHandlers([
      makeJob({
        request_spec: {
          url_template: 'https://api.example.com/w?city={city}',
          record_mode: 'rows_array',
          record_layout: { 日期: 0, 收盘: 2 },
          row_defaults: { 来源: '新浪快照' },
          row_filter: { field: '收盘', op: '>', value: 0 },
          workers: 6,
          paging: { mode: 'none' },
        } as unknown as SyncJob['request_spec'],
        cursor: { strategy: 'backfill_date', field: '日期' } as unknown as SyncJob['cursor'],
        entrant_source: { table: '股票清单', field: '代码', prefix_in: ['sh60'] },
        rate_limit_ms: 1200,
      }),
    ])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '编辑 北京天气日报' }))
    // 抽屉提示旧任务含已删除配置，保存时自动清理
    expect(await screen.findByTestId('datasource-legacy-config-warning')).toBeInTheDocument()
    // 展开高级设置让增量策略字段挂载：backfill_date 已删除，下拉回落到按日增量
    fireEvent.click(await screen.findByText('增量与调度'))
    fireEvent.click(await screen.findByTestId('datasource-save-btn'))
    await waitFor(() => expect(jobBodies).toHaveLength(1))
    const body = jobBodies[0] as Record<string, unknown>
    const spec = body.request_spec as Record<string, unknown>
    expect(spec).not.toHaveProperty('row_defaults')
    expect(spec).not.toHaveProperty('row_filter')
    expect(spec).not.toHaveProperty('workers')
    expect(spec).not.toHaveProperty('record_mode')
    expect(spec.record_layout).toEqual({ 日期: 0, 收盘: 2 })
    // 表单管理的键仍以表单值为准（URL 模板可改）
    expect(spec.url_template).toContain('api.example.com')
    expect(body.entrant_source).toEqual({ table: '股票清单', field: '代码', prefix_in: ['sh60'] })
    expect(body.rate_limit_ms).toBe(1200)
    // backfill_date 游标已删除，保存时回落到按日增量
    expect((body.cursor as Record<string, unknown>).strategy).toBe('date')
  })
})

describe('DatasourcePage 未配置大模型时隐藏 llm_prompt 提供方（需求 0069）', () => {
    /** 打开新建抽屉并展开提供方（适配器）下拉 */
    async function openProviderDropdown() {
        setupHandlers([])
        renderPage()
        fireEvent.click(await screen.findByRole('button', { name: /新建同步任务/ }))
        await screen.findByText('新建同步任务', { selector: '.ant-drawer-title' })
        const selects = screen.getAllByRole('combobox')
        fireEvent.mouseDown(selects[0]!)
    }

    it('未配置大模型：提供方选项不含「大模型提示词」，其余选项保留', async () => {
        server.use(
            http.get('/api/v1/llm/config', () => HttpResponse.json({
                configured: false, base_url: '', model: '', has_api_key: false,
                system_prompt: '', default_system_prompt: '',
            })),
        )
        await openProviderDropdown()
        // 先等选项真实渲染（避免查询未返回时的假通过），再断言 llm_prompt 不在列
        expect((await screen.findAllByText('通用 HTTP/JSON')).length).toBeGreaterThan(0)
        await waitFor(() => expect(screen.queryByText('大模型提示词')).toBeNull())
    })

    it('已配置大模型：提供方选项包含「大模型提示词」', async () => {
        await openProviderDropdown()
        expect(await screen.findByText('大模型提示词')).toBeInTheDocument()
    })
})
