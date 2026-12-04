/** 微信 OAuth 回调页（需求 0217 C1–C4）.
 *
 * 微信扫完码后整页跳回本页（``/wechat/callback?code=...&state=...``）。本页负责：
 * 1. 从 URL 取 ``code`` / ``state``；
 * 2. 从 ``sessionStorage`` 取本轮场景（login / bind，取后即清）；
 * 3. 用 axios 调后端回调端点 —— 登录拿 ``TokenResponse`` 落地并跳首页；绑定则因
 *    拦截器自动带 ``Bearer`` 通过后端 header 校验，成功后回设置页「账号安全」；
 * 4. 失败分支给出明确文案与返回入口，不把用户留在空白页（C2）。
 *
 * 后端 7 个端点零改动：ADR 0216 的回调契约原样复用。
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Alert, Button, Card, Space, Spin, Typography } from 'antd'
import { authApi } from '@/api'
import { useAuthStore } from '@/store'
import { useUiStore } from '@/store/ui'
import { takeWechatScene } from '@/utils/wechatScene'

const { Title, Text, Paragraph } = Typography

type Phase = 'loading' | 'error'

export default function WechatCallbackPage() {
  const navigate = useNavigate()
  const [sp] = useSearchParams()
  const loginWithToken = useAuthStore(s => s.loginWithToken)
  const openSettings = useUiStore(s => s.openSettings)
  const [phase, setPhase] = useState<Phase>('loading')
  const [message, setMessage] = useState('')
  // React StrictMode 与路由重渲染都会重跑 effect；state 一次性消费，重放必然失败。
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true

    const code = sp.get('code')
    const state = sp.get('state')
    const scene = takeWechatScene()

    if (!code || !state) {
      setPhase('error')
      setMessage('微信授权未完成：缺少回调参数，请重新发起扫码。')
      return
    }

    void (async () => {
      try {
        if (scene === 'bind') {
          await authApi.wechatBindCallback(code, state)
          // 绑定成功回到首页并直接打开「账号安全」，让用户看到刚绑定的微信
          navigate('/home', { replace: true })
          openSettings('security')
          return
        }
        const res = await authApi.wechatCallback(code, state)
        await loginWithToken(res.access_token, res.refresh_token)
        navigate('/home', { replace: true })
      } catch (error) {
        const err = error as { code?: string; response?: { status?: number } }
        // 未绑定：沿用 ADR 0216 C4 的引导条，登录后去设置里绑定
        if (err?.code === 'wechat_not_bound') {
          navigate('/login?wechat=not_bound', { replace: true })
          return
        }
        if (scene === 'bind' && err?.response?.status === 401) {
          setMessage('登录状态已失效，请重新登录后再绑定微信。')
        } else {
          setMessage('微信登录失败，请返回重试；若反复失败，请检查微信开放平台配置。')
        }
        setPhase('error')
      }
    })()
  }, [sp, navigate, loginWithToken, openSettings])

  return (
    <Card className="auth-card" data-testid="wechat-callback">
      {phase === 'loading' ? (
        <div style={{ textAlign: 'center', padding: 24 }} data-testid="wechat-callback-loading">
          <Spin size="large" />
          <Paragraph style={{ marginTop: 16, marginBottom: 0 }}>
            <Text type="secondary">正在完成微信授权…</Text>
          </Paragraph>
        </div>
      ) : (
        <div style={{ textAlign: 'center' }}>
          <Title level={4}>微信授权未成功</Title>
          <Alert type="error" showIcon title={message} data-testid="wechat-callback-error" />
          <Space style={{ marginTop: 20 }}>
            <Button type="primary" onClick={() => navigate('/login', { replace: true })}>
              返回登录
            </Button>
          </Space>
        </div>
      )}
    </Card>
  )
}
