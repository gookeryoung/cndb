/** 微信 OAuth 回调页单测（需求 0217 C1–C4）. */

import { beforeEach, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { Routes, Route, useLocation } from 'react-router-dom'
import { screen, waitFor } from '@testing-library/react'
import WechatCallbackPage from './WechatCallbackPage'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import { setWechatScene } from '@/utils/wechatScene'
import { useUiStore } from '@/store/ui'
import { getToken, getRefreshToken } from '@/api/client'

function Probe({ testid }: { testid: string }) {
  const loc = useLocation()
  return <span data-testid={testid}>{loc.pathname + loc.search}</span>
}

function renderCallback(route = '/wechat/callback?code=CODE123&state=STATE456') {
  return renderProviders(
    <Routes>
      <Route path="/wechat/callback" element={<WechatCallbackPage />} />
      <Route path="/home" element={<Probe testid="home-probe" />} />
      <Route path="/login" element={<Probe testid="login-probe" />} />
    </Routes>,
    { route },
  )
}

const TOKEN_RESPONSE = {
  access_token: 'wx-access-token',
  refresh_token: 'wx-refresh-token',
  token_type: 'bearer',
  expires_in: 86400,
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useUiStore.setState({ settingsOpen: false, settingsTab: 'profile' })
})

describe('WechatCallbackPage 登录回调（需求 0217 C1 / C2）', () => {
  it('登录场景：用 code/state 换令牌、落地 localStorage 并跳首页', async () => {
    let captured: { code?: string; state?: string } = {}
    server.use(
      http.get('/api/v1/accounts/auth/wechat/callback', ({ request }) => {
        const url = new URL(request.url)
        captured = { code: url.searchParams.get('code') ?? undefined, state: url.searchParams.get('state') ?? undefined }
        return HttpResponse.json(TOKEN_RESPONSE)
      }),
    )
    renderCallback()

    expect(await screen.findByTestId('home-probe')).toBeInTheDocument()
    expect(captured).toEqual({ code: 'CODE123', state: 'STATE456' })
    expect(getToken()).toBe('wx-access-token')
    expect(getRefreshToken()).toBe('wx-refresh-token')
  })

  it('未绑定 409：跳登录页并带 not_bound 引导参数', async () => {
    server.use(
      http.get('/api/v1/accounts/auth/wechat/callback', () =>
        HttpResponse.json({ code: 'wechat_not_bound', detail: '未绑定' }, { status: 409 })),
    )
    renderCallback()

    await waitFor(() => expect(screen.getByTestId('login-probe')).toHaveTextContent('/login?wechat=not_bound'))
  })

  it('缺少回调参数：显示明确错误，不调后端', async () => {
    renderCallback('/wechat/callback')
    const error = await screen.findByTestId('wechat-callback-error')
    expect(error).toHaveTextContent('缺少回调参数')
    expect(screen.getByRole('button', { name: '返回登录' })).toBeInTheDocument()
  })

  it('其它错误：显示失败文案与返回入口', async () => {
    server.use(
      http.get('/api/v1/accounts/auth/wechat/callback', () =>
        HttpResponse.json({ detail: '换码失败' }, { status: 502 })),
    )
    renderCallback()
    expect(await screen.findByTestId('wechat-callback-error')).toHaveTextContent('微信登录失败')
  })
})

describe('WechatCallbackPage 绑定回调（需求 0217 C3）', () => {
  it('scene=bind：调绑定端点、回首页并打开账号安全页签', async () => {
    let bindCalled = false
    let loginCalled = false
    server.use(
      http.get('/api/v1/accounts/auth/wechat/bind/callback', () => {
        bindCalled = true
        return HttpResponse.json({ bound: true, enabled: true })
      }),
      http.get('/api/v1/accounts/auth/wechat/callback', () => {
        loginCalled = true
        return HttpResponse.json(TOKEN_RESPONSE)
      }),
    )
    setWechatScene('bind')
    renderCallback()

    expect(await screen.findByTestId('home-probe')).toBeInTheDocument()
    expect(bindCalled).toBe(true)
    expect(loginCalled).toBe(false)
    expect(useUiStore.getState().settingsOpen).toBe(true)
    expect(useUiStore.getState().settingsTab).toBe('security')
    // scene 取后即清，不污染下一次扫码
    expect(sessionStorage.getItem('cndb_wechat_scene')).toBeNull()
  })

  it('scene=bind 且登录态失效（401）：提示重新登录', async () => {
    server.use(
      http.get('/api/v1/accounts/auth/wechat/bind/callback', () =>
        HttpResponse.json({ detail: '请先登录' }, { status: 401 })),
    )
    setWechatScene('bind')
    renderCallback()
    expect(await screen.findByTestId('wechat-callback-error')).toHaveTextContent('重新登录后再绑定')
  })
})
