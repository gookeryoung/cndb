import { Alert, Card, Form, Input, Button, Divider, Typography, App as AntApp, Checkbox } from 'antd'
import { UserOutlined, LockOutlined, WechatOutlined } from '@ant-design/icons'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { authApi } from '@/api'
import { useAuthStore } from '@/store'
import { BrandMark } from '@/components/BrandMark'
import { useWechatMode } from '@/hooks/useWechatMode'
import { setWechatScene } from '@/utils/wechatScene'

const { Title, Text } = Typography

export default function LoginPage() {
  const { message } = AntApp.useApp()
  const login = useAuthStore(s => s.login)
  const navigate = useNavigate()
  const [sp] = useSearchParams()
  const returnTo = sp.get('return_to') || '/home'
  // 微信扫码登录（ADR 0216 C4）：未配置时整块不渲染，避免出现点了报错的按钮
  const { mode: wechatMode } = useWechatMode()
  const wechatNotBound = sp.get('wechat') === 'not_bound'
  const wechatMut = useMutation({
    mutationFn: () => authApi.wechatAuthorizeUrl(),
    onSuccess: ({ authorize_url: url }) => {
      // 标记本轮为登录场景，回调页据此调登录端点（需求 0217 C4）
      setWechatScene('login')
      // 未绑定时后端 409，回调页把用户带回本页并给绑定引导
      window.location.assign(url)
    },
    onError: () => message.error('发起微信登录失败，请稍后重试'),
  })

  const onFinish = async (values: { login: string; password: string }) => {
    try {
      await login(values)
      message.success('登录成功')
      navigate(returnTo, { replace: true })
    } catch {
      message.error('用户名或密码错误，请检查后重试')
    }
  }

  return (
    <Card className="auth-card">
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          <BrandMark size={44} />
        </div>
        <Title level={3} style={{ marginBottom: 4 }}>晶格协同</Title>
        <Text type="secondary">登录以继续</Text>
      </div>
      {wechatNotBound && (
        <Alert
          type="warning"
          showIcon
          data-testid="wechat-not-bound-hint"
          style={{ marginBottom: 16 }}
          title="该微信还没有绑定账号"
          description="请先用账号密码登录，然后在「个人设置 → 账号安全」里绑定微信；绑定后即可扫码登录。"
        />
      )}
      <Form layout="vertical" onFinish={onFinish} initialValues={{ remember: true }}>
        <Form.Item
          name="login"
          label="用户名"
          extra="用户名或邮箱都可以登录"
          rules={[{ required: true, message: '请输入用户名或邮箱' }]}
        >
          <Input prefix={<UserOutlined />} placeholder="用户名或邮箱" size="large" />
        </Form.Item>
        <Form.Item
          name="password"
          label="密码"
          extra="区分大小写"
          rules={[{ required: true, message: '请输入密码' }]}
        >
          <Input.Password prefix={<LockOutlined />} placeholder="密码" size="large" />
        </Form.Item>
        <Form.Item name="remember" valuePropName="checked" style={{ marginBottom: 16 }}>
          <Checkbox>记住我</Checkbox>
        </Form.Item>
        <Button type="primary" htmlType="submit" block size="large">登录</Button>
        {wechatMode.enabled && (
          <>
            <Divider plain style={{ margin: '16px 0' }}>
              <Text type="secondary" style={{ fontSize: 12 }}>或</Text>
            </Divider>
            <Button
              block
              size="large"
              icon={<WechatOutlined />}
              loading={wechatMut.isPending}
              data-testid="wechat-login-btn"
              onClick={() => wechatMut.mutate()}
            >
              微信扫码登录
            </Button>
          </>
        )}
        <div style={{ textAlign: 'center', marginTop: 16 }}>
          <Text type="secondary">还没有账号？</Text>{' '}
          <Link to="/register">立即注册</Link>
        </div>
      </Form>
    </Card>
  )
}
