/** 微信账号绑定面板（ADR 0216 C3 / C4 / C5）单测.
 *
 * 三态是重点：未启用（部署没配）不出按钮、未绑定给绑定入口、已绑定给解绑入口；
 * 解绑的 ``last_credential`` 必须引导去设密码（不能说「解绑失败」了事）。
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { server } from '@/test/msw'
import WechatPanel from './WechatPanel'

const messageError = vi.fn()
const messageSuccess = vi.fn()
vi.mock('antd', async () => {
  const actual = await vi.importActual<typeof import('antd')>('antd')
  return {
    ...actual,
    App: {
      ...actual.App,
      useApp: () => ({ message: { error: messageError, success: messageSuccess } }),
    },
  }
})

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WechatPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mode(enabled: boolean, auto = false) {
  server.use(
    http.get('/api/v1/accounts/auth/wechat/mode', () =>
      HttpResponse.json({ enabled, auto_register: auto, redirect_uri: enabled ? 'https://x/cb' : '' }),
    ),
  )
}

describe('WechatPanel', () => {
  it('未启用时只给说明，不出任何按钮', async () => {
    mode(false)
    renderPanel()
    expect(await screen.findByTestId('wechat-disabled')).toHaveTextContent('未启用微信登录')
    expect(screen.queryByTestId('wechat-bind')).not.toBeInTheDocument()
    expect(screen.queryByTestId('wechat-unbind')).not.toBeInTheDocument()
  })

  it('未绑定时给「绑定微信」入口', async () => {
    mode(true)
    server.use(
      http.get('/api/v1/accounts/auth/wechat/binding', () =>
        HttpResponse.json({ bound: false, enabled: true }),
      ),
    )
    renderPanel()
    expect(await screen.findByTestId('wechat-bind')).toHaveTextContent('绑定微信')
    expect(screen.queryByTestId('wechat-unbind')).not.toBeInTheDocument()
  })

  it('绑定按钮使用绑定用途授权 URL，而不是登录用途', async () => {
    mode(true)
    const calls: string[] = []
    server.use(
      http.get('/api/v1/accounts/auth/wechat/binding', () => HttpResponse.json({ bound: false, enabled: true })),
      http.get('/api/v1/accounts/auth/wechat/authorize-url', () => {
        calls.push('login-url')
        return HttpResponse.json({ authorize_url: 'https://wechat/login', state: 's1' })
      }),
      http.post('/api/v1/accounts/auth/wechat/bind/authorize-url', () => {
        calls.push('bind-url')
        return HttpResponse.json({ authorize_url: 'https://wechat/bind', state: 's2' })
      }),
    )
    // 避免真的整页跳转
    const assign = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    })
    renderPanel()
    fireEvent.click(await screen.findByTestId('wechat-bind'))
    await waitFor(() => expect(calls).toEqual(['bind-url']))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://wechat/bind'))
  })

  it('已绑定时显示昵称 / 绑定时间 / 来源，并给解绑', async () => {
    mode(true)
    server.use(
      http.get('/api/v1/accounts/auth/wechat/binding', () =>
        HttpResponse.json({
          bound: true,
          enabled: true,
          nickname: '小微信',
          source: 'bind',
          bound_at: '2026-12-04T10:00:00+00:00',
          last_login_at: '2026-12-04T11:30:00+00:00',
        }),
      ),
    )
    renderPanel()
    const info = await screen.findByTestId('wechat-bound-info')
    expect(info).toHaveTextContent('小微信')
    expect(info).toHaveTextContent('已绑定')
    expect(info).toHaveTextContent('2026-12-04')
    expect(screen.getByTestId('wechat-unbind')).toBeInTheDocument()
  })

  it('微信自动建号的账号标注「微信建号」', async () => {
    mode(true)
    server.use(
      http.get('/api/v1/accounts/auth/wechat/binding', () =>
        HttpResponse.json({ bound: true, enabled: true, nickname: 'wx', source: 'auto_register' }),
      ),
    )
    renderPanel()
    expect(await screen.findByTestId('wechat-bound-info')).toHaveTextContent('微信建号')
  })

  it('解绑被 last_credential 拒绝时引导去设置密码', async () => {
    mode(true)
    server.use(
      http.get('/api/v1/accounts/auth/wechat/binding', () =>
        HttpResponse.json({ bound: true, enabled: true, nickname: 'wx', source: 'auto_register' }),
      ),
      http.delete('/api/v1/accounts/auth/wechat/binding', () =>
        HttpResponse.json({ code: 'last_credential', detail: '请先设置密码' }, { status: 400 }),
      ),
    )
    renderPanel()
    fireEvent.click(await screen.findByTestId('wechat-unbind'))
    // Popconfirm 的确认按钮：antd 给两个汉字的按钮自动插空格（渲染成「解 绑」），
    // 因此按名字匹配时要允许中间空白，否则永远匹配不到。
    const confirm = await screen.findByRole('button', { name: /^解\s*绑$/u })
    fireEvent.click(confirm)
    await waitFor(() => expect(messageError).toHaveBeenCalled())
  })
})
