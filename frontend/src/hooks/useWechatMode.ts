/** 微信登录功能探测 hook（ADR 0216 C4 / C7）.
 *
 * 为什么单独成 hook：登录页与设置页都要判断「是否启用微信登录」，两处各自请求会
 * 在路由切换时重复打接口；react-query 的缓存（长 staleTime）天然去重。
 *
 * 失败语义：接口不可用一律按「未启用」处理——**宁可少显示一个入口，也不要给出一个
 * 点了报错的按钮**。
 */
import { useQuery } from '@tanstack/react-query'

import { authApi } from '@/api'
import type { WechatMode } from '@/api/types'

const DISABLED: WechatMode = { enabled: false, auto_register: false, redirect_uri: '' }

export function useWechatMode(): { mode: WechatMode; isLoading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: ['wechat-mode'],
    queryFn: () => authApi.wechatMode(),
    // 功能开关由部署配置决定，运行期不会突变：缓存 10 分钟，失败不重试（避免登录页抖动）
    staleTime: 10 * 60 * 1000,
    retry: false,
  })
  return { mode: data ?? DISABLED, isLoading }
}

export { DISABLED as WECHAT_DISABLED }
