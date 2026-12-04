/** 微信账号绑定面板（ADR 0216 C3 / C4 / C5）——「个人设置 → 账号安全」.
 *
 * 三态：
 * 1. **未启用**（部署未配置 `WECHAT_APP_ID/SECRET/REDIRECT_URI`）：只显示说明与运维提示，
 *    不给任何点不动的按钮；
 * 2. **未绑定**：给「绑定微信」入口（点击 → 后端发绑定用途授权 URL → 跳转微信扫码）；
 * 3. **已绑定**：显示微信昵称 / 绑定时间 / 来源，并给「解绑」（二次确认）。
 *
 * 解绑的错误语义：后端在「该账号没有可用密码」（微信自动建号）时返回
 * `last_credential`，面板必须把用户引到设置密码，而不是含糊报「解绑失败」。
 */
import { useState } from 'react'
import { Alert, App as AntApp, Button, Descriptions, Popconfirm, Space, Spin, Tag, Typography } from 'antd'
import { DisconnectOutlined, LinkOutlined, WechatOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { authApi } from '@/api'
import { useWechatMode } from '@/hooks/useWechatMode'
import { setWechatScene } from '@/utils/wechatScene'

const { Text } = Typography

function errorCode(error: unknown): string {
  // api 层把后端 code 挂在 error.code / error.detail 上；这里宽松取用，取不到就返回空串
  const raw = error as { code?: string; detail?: string; response?: { data?: { code?: string } } }
  return raw?.code ?? raw?.response?.data?.code ?? ''
}

export default function WechatPanel() {
  // 走 AntApp.useApp() 而不是静态 message：静态实例拿不到 ConfigProvider 的主题与
  // 测试注入，且 antd 6 已把静态方法标记为不推荐
  const { message } = AntApp.useApp()
  const { mode, isLoading: modeLoading } = useWechatMode()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)

  const bindingQuery = useQuery({
    queryKey: ['wechat-binding'],
    queryFn: () => authApi.wechatBinding(),
    // 未启用时不请求（后端 501 之外的路径没必要打）
    enabled: mode.enabled,
  })

  const bindMut = useMutation({
    mutationFn: async () => {
      const { authorize_url: url } = await authApi.wechatBindAuthorizeUrl()
      return url
    },
    onSuccess: (url) => {
      // 整页跳微信，回调页读 scene=bind 后调绑定端点（axios 自动带 Bearer，需求 0217 C3）
      setWechatScene('bind')
      window.location.assign(url)
    },
    onError: () => message.error('发起绑定失败，请稍后重试'),
  })

  const unbindMut = useMutation({
    mutationFn: () => authApi.wechatUnbind(),
    onSuccess: () => {
      message.success('已解绑微信')
      void qc.invalidateQueries({ queryKey: ['wechat-binding'] })
    },
    onError: (error) => {
      if (errorCode(error) === 'last_credential') {
        message.error('请先在「用户资料」里设置密码，再解绑微信（否则将无法登录）')
      } else {
        message.error('解绑失败，请稍后重试')
      }
    },
  })

  if (modeLoading) {
    return (
      <div className="cn-state" data-testid="wechat-panel-loading">
        <Spin />
      </div>
    )
  }

  if (!mode.enabled) {
    return (
      <Alert
        type="info"
        showIcon
        icon={<WechatOutlined />}
        data-testid="wechat-disabled"
        title="未启用微信登录"
        description="需要部署方配置 WECHAT_APP_ID / WECHAT_APP_SECRET / WECHAT_REDIRECT_URI 后，此处才会出现绑定入口。"
      />
    )
  }

  const binding = bindingQuery.data

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }} data-testid="wechat-panel">
      {binding?.bound ? (
        <>
          <Descriptions
            size="small"
            column={1}
            bordered
            data-testid="wechat-bound-info"
            items={[
              {
                key: 'nickname',
                label: '微信',
                children: (
                  <span>
                    {binding.nickname || '微信用户'}{' '}
                    <Tag color={binding.source === 'auto_register' ? 'orange' : 'green'}>
                      {binding.source === 'auto_register' ? '微信建号' : '已绑定'}
                    </Tag>
                  </span>
                ),
              },
              { key: 'bound_at', label: '绑定时间', children: binding.bound_at?.slice(0, 10) || '—' },
              {
                key: 'last_login',
                label: '最近微信登录',
                children: binding.last_login_at?.replace('T', ' ').slice(0, 19) || '—',
              },
            ]}
          />
          <Space>
            <Popconfirm
              title="解绑微信"
              description="解绑后只能用账号密码登录。确定解绑？"
              okText="解绑"
              cancelText="取消"
              onConfirm={() => { setBusy(true); unbindMut.mutate(undefined, { onSettled: () => setBusy(false) }) }}
            >
              <Button danger icon={<DisconnectOutlined />} loading={busy} data-testid="wechat-unbind">
                解绑微信
              </Button>
            </Popconfirm>
          </Space>
        </>
      ) : (
        <>
          <Text type="secondary">绑定微信后可直接扫码登录，免去每次输入密码。</Text>
          <Space>
            <Button
              type="primary"
              icon={<LinkOutlined />}
              loading={bindMut.isPending}
              data-testid="wechat-bind"
              onClick={() => bindMut.mutate()}
            >
              绑定微信
            </Button>
            {mode.auto_register && (
              <Text type="secondary">未绑定账号的微信首次扫码会自动创建账号（由部署方开启）。</Text>
            )}
          </Space>
        </>
      )}
    </Space>
  )
}
