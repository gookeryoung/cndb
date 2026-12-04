/** Axios 客户端 —— token 注入、错误归一化、401 优雅登出.
 *
 * 401 处理策略：
 *  1. 防抖 —— 同一时间窗口（500ms）内多个并发 401 只触发一次回调，
 *     避免页面加载时 records/views/table 多路请求同时过期造成连锁跳转。
 *  2. 解耦 —— client 只负责发出 auth:expired 事件，不直接操作路由或 store；
 *     应用层（App.tsx / MainLayout）在启动时订阅，决定何时展示提示、何时跳转。
 *  3. 留时 —— 不在拦截器里强制跳转，给正在编辑的用户（如新增行填写中）
 *     留出保存 / 复制草稿的机会；ProtectedRoute 在 user 变 null 后自然触发
 *     路由守卫重定向到 login。
 */

import type {
  AxiosInstance,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from 'axios'

const TOKEN_KEY = 'cndb_access_token'
const REFRESH_KEY = 'cndb_refresh_token'

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}
export function setToken(token: string) {
  try { localStorage.setItem(TOKEN_KEY, token) } catch { /* noop */ }
}
export function getRefreshToken(): string | null {
  try { return localStorage.getItem(REFRESH_KEY) } catch { return null }
}
export function setRefreshToken(token: string) {
  try { localStorage.setItem(REFRESH_KEY, token) } catch { /* noop */ }
}
/** 清除访问令牌与刷新令牌（登出 / 会话失效统一入口） */
export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(REFRESH_KEY)
  } catch { /* noop */ }
}

// ── 访问令牌自动刷新（401 → 刷新一次 → 重放原请求） ─────────────

/** 刷新成功后通知订阅者（auth store 据此同步持久化的 token） */
type TokenRefreshedCallback = (token: string) => void
const _refreshedListeners = new Set<TokenRefreshedCallback>()

export function onTokenRefreshed(cb: TokenRefreshedCallback): () => void {
  _refreshedListeners.add(cb)
  return () => { _refreshedListeners.delete(cb) }
}

function _emitTokenRefreshed(token: string) {
  for (const cb of [..._refreshedListeners]) {
    try { cb(token) } catch { /* 订阅者异常不影响请求链路 */ }
  }
}

/** 这些端点自身返回 401 时不再尝试刷新（避免递归与误报） */
const AUTH_ENDPOINTS = [
  '/v1/accounts/auth/refresh',
  '/v1/accounts/auth/login',
  '/v1/accounts/auth/logout',
  '/v1/accounts/auth/register',
  // 微信回调的 state 是一次性的；401 时自动刷新并重放会重复消费 state（需求 0217 C3）。
  // 绑定态失效由回调页自行提示，不在此处重试。
  '/v1/accounts/auth/wechat/callback',
  '/v1/accounts/auth/wechat/bind/callback',
]

/** 并发 401 只触发一次刷新（共享同一个 Promise） */
let _refreshInFlight: Promise<string | null> | null = null

async function _refreshAccessToken(): Promise<string | null> {
  const refreshToken = getRefreshToken()
  if (!refreshToken) return null
  if (!_refreshInFlight) {
    _refreshInFlight = (async () => {
      try {
        // 走同一个 api 实例：刷新端点若 401 会被识别为 auth 端点，不会递归刷新
        const res = await api.post<{ access_token?: string; refresh_token?: string }>(
          '/v1/accounts/auth/refresh',
          { refresh_token: refreshToken },
        )
        const access = res.data?.access_token
        if (!access) return null
        setToken(access)
        if (res.data?.refresh_token) setRefreshToken(res.data.refresh_token)
        _emitTokenRefreshed(access)
        return access
      } catch {
        return null
      } finally {
        _refreshInFlight = null
      }
    })()
  }
  return _refreshInFlight
}

// ── axios 按需加载 ──────────────────────────────────────
//
// 入口 chunk（ADR 0116 C5）不再静态携带 axios：模块加载时先发起动态 import，
// chunk 与主入口并行下载；真正发请求前 await 加载完成。渲染外壳与首屏不依赖 axios。

let _axiosPromise: Promise<typeof import('axios')> | null = null
function _loadAxios(): Promise<typeof import('axios')> {
  _axiosPromise ??= import('axios')
  return _axiosPromise
}
// 模块求值即开始下载，避免把「下载 axios」推迟到首个请求
void _loadAxios()

let _instancePromise: Promise<AxiosInstance> | null = null

/** 测试可覆写的 defaults（client.test.ts 通过 api.defaults.adapter 注入自定义 adapter） */
const _defaultsTarget: Record<string, unknown> = {}
let _instance: AxiosInstance | null = null
const _defaults = new Proxy(_defaultsTarget, {
  set(target, key, value) {
    target[key as string] = value
    if (_instance) (_instance.defaults as Record<string, unknown>)[key as string] = value
    return true
  },
})

/** 请求拦截器只注册一次；测试通过 api.interceptors.request.handlers 直接读取 */
const _requestHandlers: Array<{ fulfilled: (config: InternalAxiosRequestConfig) => InternalAxiosRequestConfig }> = []
const _requestInterceptor = (config: InternalAxiosRequestConfig) => {
  const token = getToken()
  if (token) {
    config.headers = config.headers ?? {}
    ;(config.headers as Record<string, string>).Authorization = `Bearer ${token}`
  }
  if (config.headers?.['Content-Type'] === 'multipart/form-data') {
    delete (config.headers as Record<string, unknown>)['Content-Type']
  }
  return config
}
_requestHandlers.push({ fulfilled: _requestInterceptor })

/** 响应拦截器 —— 401 刷新 / detail 归一化（逻辑与静态引入版本一致） */
async function _responseErrorHandler(err: any) {
  // responseType: 'blob' 的请求失败时，响应体是 Blob 而非 JSON 对象；
  // 若实际是 JSON（FastAPI detail），先解析出来再走统一的 detail 提取，
  // 否则 blob 请求（备份下载/报告渲染）失败时用户只能看到英文状态码文案
  if (err?.response?.data instanceof Blob && err.response.data.type.includes('application/json')) {
    try {
      err.response.data = JSON.parse(
        await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error)
          reader.readAsText(err.response.data)
        }),
      )
    } catch { /* 非 JSON 内容，保持原样 */ }
  }
  // 保留后端错误码（如 record_stale），供冲突等分支识别（ADR 0140 C2）
  const errCode = err?.response?.data?.code
  if (typeof errCode === 'string' && errCode) err.code = errCode
  // 将 FastAPI 的 detail（字符串或校验错误数组）归一化进 err.message
  const detail = err?.response?.data?.detail
  if (detail) {
    err.message =
      typeof detail === 'string'
        ? detail
        : Array.isArray(detail)
          ? detail.map((d: { msg?: string }) => d?.msg ?? JSON.stringify(d)).join('; ')
          : String(detail?.msg ?? JSON.stringify(detail))
  }

  if (err.response?.status === 401) {
    const url = String(err?.config?.url ?? '')
    const isAuthEndpoint = AUTH_ENDPOINTS.some((p) => url.includes(p))
    const alreadyRetried = Boolean((err?.config as { __retried?: boolean } | undefined)?.__retried)

    if (!isAuthEndpoint) {
      if (!alreadyRetried) {
        const fresh = await _refreshAccessToken()
        if (fresh) {
          const config = err.config as InternalAxiosRequestConfig & { __retried?: boolean }
          config.__retried = true
          config.headers = config.headers ?? {}
          ;(config.headers as Record<string, string>).Authorization = `Bearer ${fresh}`
          return (await _getInstance()).request(config)
        }
      }

      clearToken()
      _emitAuthExpired()
    }
  }

  return Promise.reject(err)
}

async function _getInstance(): Promise<AxiosInstance> {
  if (!_instancePromise) {
    _instancePromise = _loadAxios().then(({ default: axios }) => {
      const instance = axios.create({
        baseURL: '/api',
        timeout: 30000,
        headers: { 'Content-Type': 'application/json' },
      })
      instance.interceptors.request.use(_requestInterceptor)
      instance.interceptors.response.use((res) => res, _responseErrorHandler as any)
      _instance = instance
      for (const [key, value] of Object.entries(_defaultsTarget)) {
        ;(instance.defaults as Record<string, unknown>)[key] = value
      }
      return instance
    })
  }
  return _instancePromise
}

/** 与 axios 实例方法同签名的门面 —— 调用点无需改动，仅在首次请求时等待 axios chunk */
const api = {
  defaults: _defaults as Record<string, unknown> & { adapter?: AxiosRequestConfig['adapter'] },
  interceptors: {
    request: { handlers: _requestHandlers },
  },
  get<T = unknown>(url: string, config?: AxiosRequestConfig) {
    return _getInstance().then((instance) => instance.get<T>(url, config))
  },
  delete<T = unknown>(url: string, config?: AxiosRequestConfig) {
    return _getInstance().then((instance) => instance.delete<T>(url, config))
  },
  post<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig) {
    return _getInstance().then((instance) => instance.post<T>(url, data, config))
  },
  put<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig) {
    return _getInstance().then((instance) => instance.put<T>(url, data, config))
  },
  patch<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig) {
    return _getInstance().then((instance) => instance.patch<T>(url, data, config))
  },
} satisfies Record<string, unknown>

// ── auth:expired 事件总线 ──────────────────────────────────

/** 订阅 401/令牌过期事件。
 *
 *  返回取消订阅函数。回调会在拦截器确认 401 后同步触发（防抖窗口内只触发一次）。
 *  应用层应在订阅里执行：调用 auth store 的 notifyExpired + 弹友好提示 + 后续路由守卫自然跳转。
 */
type AuthExpiredCallback = () => void
const _expiredListeners = new Set<AuthExpiredCallback>()
let _expiredTimer: ReturnType<typeof setTimeout> | null = null
const EXPIRED_DEBOUNCE_MS = 500

export function onAuthExpired(cb: AuthExpiredCallback): () => void {
  _expiredListeners.add(cb)
  return () => { _expiredListeners.delete(cb) }
}

/** 防抖触发过期事件 —— 拦截器调用入口。 */
function _emitAuthExpired() {
  if (_expiredTimer) return
  _expiredTimer = setTimeout(() => {
    _expiredTimer = null
    for (const cb of [..._expiredListeners]) {
      try { cb() } catch { /* 单个回调异常不阻断其它 */ }
    }
  }, EXPIRED_DEBOUNCE_MS)
}

// ── 响应拦截器（已在 _responseErrorHandler 中注册到惰性实例） ──────────

export default api
