/**
 * LoginPage 组件测试 —— 登录三态.
 *
 * 覆盖：必填校验 / 登录成功跳转 returnTo / 登录失败 message.error。
 */

import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { Routes, Route, useLocation } from 'react-router-dom'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import LoginPage from './LoginPage'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'

/** 工作区列表探针 —— 断言登录成功后跳转 */
function WorkspaceProbe() {
  const loc = useLocation()
  return <span data-testid="ws-probe">{loc.pathname}</span>
}

function renderLogin() {
  return renderProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/home" element={<WorkspaceProbe />} />
      <Route path="/w" element={<WorkspaceProbe />} />
    </Routes>,
    { route: '/login' },
  )
}

async function fillAndSubmit(login: string, password: string) {
  fireEvent.change(screen.getByPlaceholderText('用户名或邮箱'), { target: { value: login } })
  fireEvent.change(screen.getByPlaceholderText('密码'), { target: { value: password } })
  // antd 两字按钮会自动插入空格（"登 录"），用正则兼容
  fireEvent.click(screen.getByRole('button', { name: /^登\s*录$/ }))
}

describe('LoginPage 微信登录入口（ADR 0216 C4）', () => {
  it('未配置微信时不渲染扫码按钮（不给点了报错的按钮）', async () => {
    server.use(
      http.get('/api/v1/accounts/auth/wechat/mode', () =>
        HttpResponse.json({ enabled: false, auto_register: false, redirect_uri: '' }),
      ),
    )
    renderLogin()
    // 等模式探测落地（表单已渲染即可）
    expect(await screen.findByPlaceholderText('用户名或邮箱')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('wechat-login-btn')).not.toBeInTheDocument())
  })

  it('配置齐全时显示「微信扫码登录」', async () => {
    server.use(
      http.get('/api/v1/accounts/auth/wechat/mode', () =>
        HttpResponse.json({ enabled: true, auto_register: false, redirect_uri: 'https://x/cb' }),
      ),
    )
    renderLogin()
    expect(await screen.findByTestId('wechat-login-btn')).toHaveTextContent('微信扫码登录')
  })

  it('?wechat=not_bound 时给出「先密码登录再绑定」的引导', async () => {
    renderProviders(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>,
      { route: '/login?wechat=not_bound' },
    )
    const hint = await screen.findByTestId('wechat-not-bound-hint')
    expect(hint).toHaveTextContent('该微信还没有绑定账号')
    expect(hint).toHaveTextContent('账号安全')
  })
})

describe('LoginPage 登录', () => {
  it('必填校验：空表单提交显示错误提示', async () => {
    renderLogin()
    fireEvent.click(screen.getByRole('button', { name: /^登\s*录$/ }))

    expect(await screen.findByText('请输入用户名或邮箱')).toBeInTheDocument()
    expect(screen.getByText('请输入密码')).toBeInTheDocument()
    expect(screen.queryByTestId('ws-probe')).not.toBeInTheDocument()
  })

  // 需求 0206 C1：登录后默认落概览首页 /home（`/` 也重定向到它）
  it('登录成功跳转到 returnTo（默认 /home 概览首页）', async () => {
    renderLogin()
    await fillAndSubmit('alice', 'secret123')

    await waitFor(() => expect(screen.getByTestId('ws-probe')).toHaveTextContent('/home'))
    expect(await screen.findByText('登录成功')).toBeInTheDocument()
  })

  it('登录失败显示错误消息，不发生跳转', async () => {
    server.use(
      http.post('/api/v1/accounts/auth/login', () =>
        HttpResponse.json({ detail: 'bad credentials' }, { status: 401 })),
    )
    renderLogin()
    await fillAndSubmit('alice', 'wrong')

    expect(await screen.findByText('用户名或密码错误，请检查后重试')).toBeInTheDocument()
    expect(screen.queryByTestId('ws-probe')).not.toBeInTheDocument()
  })
})
