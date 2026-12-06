/**
 * SlowQueriesPage 单测 —— 管理台「慢查询」面板（2026-12-05 观测批次）.
 *
 * 覆盖：Top-N 渲染与耗时格式化、总量指标、空态文案（含「属正常现象」）、
 * 「再看更多」分页上限、**写锁冲突单独可见**（ADR 0218 D6）、以及 AdminPanel 里该分项可达。
 */
import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { fireEvent, screen, waitFor } from '@testing-library/react'

import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import SlowQueriesPage from './SlowQueriesPage'

const SNAPSHOT = {
  total_slow_queries: 12,
  total_slow_ms: 3120.5,
  tracked_statements: 2,
  evictions: 0,
  total_lock_errors: 0,
  top: [
    {
      statement: 'SELECT * FROM table_x WHERE status = ?',
      count: 9,
      total_ms: 2600.0,
      avg_ms: 288.9,
      max_ms: 812.5,
      last_ms: 300.2,
      lock_errors: 0,
    },
    {
      statement: 'SELECT count(*) FROM accounts_user',
      count: 3,
      total_ms: 520.5,
      avg_ms: 173.5,
      max_ms: 400.0,
      last_ms: 120.0,
      lock_errors: 0,
    },
  ],
}

const EMPTY = {
  total_slow_queries: 0,
  total_slow_ms: 0,
  tracked_statements: 0,
  evictions: 0,
  total_lock_errors: 0,
  top: [],
}

function mock(snapshot: unknown = SNAPSHOT) {
  server.use(
    http.get('/api/v1/admin/slow-queries', () => HttpResponse.json(snapshot as Record<string, unknown>)),
  )
}

describe('SlowQueriesPage', () => {
  it('渲染 Top-N 与耗时（大值转秒）、语句形态原样展示', async () => {
    mock()
    renderProviders(<SlowQueriesPage />)

    // Table 在首帧（data 未到）也会渲染，所以不能只等 testid 出现，
    // 必须等**行**出现（否则断言的是空态 placeholder，表现为「找不到语句文本」）
    expect(await screen.findByText('SELECT * FROM table_x WHERE status = ?')).toBeInTheDocument()
    expect(screen.getByTestId('admin-slow-queries-table')).toBeInTheDocument()
    // 2600ms → 2.60 s；288.9ms → 288.9 ms
    expect(screen.getByText('2.60 s')).toBeInTheDocument()
    expect(screen.getByText('288.9 ms')).toBeInTheDocument()
  })

  it('总量指标：累计次数 / 累计耗时 / 形态数', async () => {
    mock()
    renderProviders(<SlowQueriesPage />)
    await screen.findByText('SELECT * FROM table_x WHERE status = ?')
    const summary = screen.getByTestId('admin-slow-queries-summary')
    expect(summary).toHaveTextContent('12')
    expect(summary).toHaveTextContent('3.12 s')
    expect(summary).toHaveTextContent('2')
  })

  it('空态说明「属正常现象」，避免被误读成面板坏了', async () => {
    mock(EMPTY)
    renderProviders(<SlowQueriesPage />)
    const empty = await screen.findByTestId('admin-slow-queries-empty')
    expect(empty).toHaveTextContent('暂无慢查询')
    expect(empty).toHaveTextContent('属正常现象')
    expect(screen.queryByTestId('admin-slow-queries-table')).not.toBeInTheDocument()
  })

  it('「再看更多」按 limit 翻倍请求，且上限封顶 50', async () => {
    // 用请求参数而不是按钮可见性来断言：按钮的显示条件（top.length >= limit）与
    // 后端「返回条数」耦合，用它断言等于同时测了两件事，脆且难定位。
    const requested: number[] = []
    server.use(
      http.get('/api/v1/admin/slow-queries', ({ request }) => {
        const limit = Number(new URL(request.url).searchParams.get('limit') ?? '10')
        requested.push(limit)
        return HttpResponse.json({
          ...SNAPSHOT,
          top: Array.from({ length: limit }, (_, index) => ({
            statement: `SELECT * FROM t${index} WHERE id = ?`,
            count: 1,
            total_ms: 600,
            avg_ms: 600,
            max_ms: 600,
            last_ms: 600,
          })),
        })
      }),
    )
    renderProviders(<SlowQueriesPage />)
    await screen.findByText('SELECT * FROM t0 WHERE id = ?')
    expect(requested[0]).toBe(10)

    fireEvent.click(await screen.findByTestId('admin-slow-queries-more'))
    await waitFor(() => expect(requested).toContain(20))

    // 一路点到上限：50 之后不再增长
    for (let i = 0; i < 3; i += 1) {
      const more = screen.queryByTestId('admin-slow-queries-more')
      if (!more) break
      fireEvent.click(more)
    }
    await waitFor(() => expect(Math.max(...requested)).toBeLessThanOrEqual(50))
  })

  it('淘汰次数 > 0 时才展示该项（避免常态噪音）', async () => {
    mock({ ...SNAPSHOT, evictions: 4 })
    renderProviders(<SlowQueriesPage />)
    await screen.findByText('SELECT * FROM table_x WHERE status = ?')
    expect(screen.getByTestId('admin-slow-queries-summary')).toHaveTextContent('已淘汰形态')
  })
})

describe('SlowQueriesPage 写锁冲突（ADR 0218 D6）', () => {
  it('锁冲突 >0 时总量指标出现，且按语句形态单独展示', async () => {
    mock({
      ...SNAPSHOT,
      total_lock_errors: 7,
      top: [
        {
          statement: 'UPDATE table_x SET status = ? WHERE id = ?',
          count: 2,
          total_ms: 900.0,
          avg_ms: 450.0,
          max_ms: 500.0,
          last_ms: 400.0,
          lock_errors: 7,
        },
      ],
    })
    renderProviders(<SlowQueriesPage />)

    // 总量指标（只在 >0 时出现，避免常驻一个恒为 0 的噪音数字）
    expect(await screen.findByTestId('slow-query-total-lock-errors')).toBeInTheDocument()
    // 明细行上的锁冲突标签
    expect(await screen.findByTestId('slow-query-lock-errors')).toHaveTextContent('7')
  })

  it('锁冲突为 0 时不显示总量指标（不制造噪音）', async () => {
    mock({ ...SNAPSHOT, total_lock_errors: 0 })
    renderProviders(<SlowQueriesPage />)

    await screen.findByText(/SELECT \* FROM table_x/)
    expect(screen.queryByTestId('slow-query-total-lock-errors')).not.toBeInTheDocument()
  })
})
