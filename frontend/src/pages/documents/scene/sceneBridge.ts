/**
 * 宿主 ↔ 白板沙箱子应用的 iframe 桥（ADR 0203 P2b / D7）。
 *
 * 安全与职责边界（这一份是**唯一**的协议实现，`scene-app/src/protocol.ts` 是其对端）：
 *
 * - iframe `sandbox="allow-scripts"`，**不给** `allow-same-origin`：子应用拿不到宿主
 *   DOM / cookie / localStorage，`location.origin` 会是字符串 `"null"`；
 * - 因此不能用 `event.origin` 校验对端，判据是 **`event.source === iframe.contentWindow`**；
 *   两者都做（origin 已知时叠加校验），避免只靠一个信号；
 * - 鉴权留在宿主：子应用从不接触 token，所有读写都由宿主以自身身份调 API；
 * - 只在用户真正打开白板时才给 `src` 赋值（不预加载），未打开白板零请求。
 *
 * 消息只在 `init` / `flush` / `dirty` / `ready` 之间往返，正文按需传（保存时才要）。
 */
import type { RefObject } from 'react'

/** 子应用 → 宿主 */
export type SceneToHostMessage =
  | { type: 'ready' }
  | { type: 'dirty'; dirty: boolean }
  | { type: 'flush-result'; requestId: string; scene: string }
  | { type: 'error'; message: string }

/** 宿主 → 子应用 */
export type HostToSceneMessage =
  | { type: 'init'; scene: string; readOnly: boolean; theme?: 'light' | 'dark' }
  | { type: 'flush'; requestId: string }
  | { type: 'reload'; scene: string }
  /** 宿主切换明暗主题：子应用同步引擎与顶栏，不必重载画面 */
  | { type: 'theme'; theme: 'light' | 'dark' }
  /** 宿主已把当前画布落库：引擎据此把「脏」基线上移（与 `scene-app/src/protocol.ts` 同口径） */
  | { type: 'synced' }

/** 子应用入口路径：随主站静态资源发布到 `dist/scene/index.html`。
 *
 * **必须是站点绝对路径**（以 `/` 开头）：`iframe.src` 的相对路径是按**宿主文档 URL**
 * 解析的，而白板页 URL 形如 `/w/1/documents/42`，相对值会解析成
 * `/w/1/documents/scene/index.html` —— 命中后端 SPA 回退，把**主站** index.html
 * 塞进沙箱 iframe（表现为 `@vite/client` 被 origin `null` 拦 CORS，白板永远打不开）。
 * 主站本身就以站点根为 base（`index.html` 里 `/favicon.svg`、`/assets/…` 全是绝对路径），
 * 部署前缀变化时两者一起变，不存在只改子应用的必要。 */
export const SCENE_APP_PATH = '/scene/index.html'

export function isSceneToHostMessage(value: unknown): value is SceneToHostMessage {
  if (!value || typeof value !== 'object') return false
  const type = (value as { type?: unknown }).type
  if (type === 'ready') return true
  if (type === 'dirty') return typeof (value as { dirty?: unknown }).dirty === 'boolean'
  if (type === 'error') return typeof (value as { message?: unknown }).message === 'string'
  if (type === 'flush-result') {
    const msg = value as { requestId?: unknown; scene?: unknown }
    return typeof msg.requestId === 'string' && typeof msg.scene === 'string'
  }
  return false
}

/**
 * 消息是否来自**我们自己的那个** iframe。
 *
 * 沙箱无 `allow-same-origin` 时 `event.origin` 是 `"null"`，所以不能当唯一判据；
 * 主判据是 `source`（只有同窗口树里的那个 contentWindow 能匹配）。
 */
export function isFromSceneFrame(event: MessageEvent, frame: HTMLIFrameElement | null): boolean {
  if (!frame) return false
  const target = frame.contentWindow
  if (!target || event.source !== target) return false
  // origin 已知（未被 sandbox 降级为 "null"）时再叠一层：只接受同源或 "null"
  if (event.origin && event.origin !== 'null' && event.origin !== window.location.origin) return false
  return true
}

/** 给子应用发消息；iframe 尚未就绪时静默丢弃（由 ready 握手后的 init 兜底） */
export function postToSceneFrame(
  frame: HTMLIFrameElement | null,
  message: HostToSceneMessage,
  targetOrigin = '*',
): boolean {
  const target = frame?.contentWindow
  if (!target) return false
  target.postMessage(message, targetOrigin)
  return true
}

/** 生成一个 requestId（仅用于配对 flush 请求与应答，不做安全用途） */
export function nextRequestId(counter: RefObject<number>): string {
  counter.current = (counter.current ?? 0) + 1
  return `flush-${counter.current}`
}

/**
 * 等待子应用应答某次 `flush`。
 *
 * 超时是**必需**的：引擎可能在加载中 / 崩溃 / 被浏览器拦截，宿主不能因此永远挂起保存。
 * 超时后由调用方决定报错（不静默丢改动）。
 */
export function awaitFlushResult(
  frame: HTMLIFrameElement | null,
  requestId: string,
  timeoutMs = 5000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!frame) {
      reject(new Error('白板编辑器尚未就绪'))
      return
    }
    const onMessage = (event: MessageEvent) => {
      if (!isFromSceneFrame(event, frame)) return
      const data: unknown = event.data
      if (!isSceneToHostMessage(data) || data.type !== 'flush-result' || data.requestId !== requestId) return
      cleanup()
      resolve(data.scene)
    }
    const timer = window.setTimeout(() => {
      cleanup()
      reject(new Error('白板编辑器响应超时，请刷新后重试'))
    }, timeoutMs)
    const cleanup = () => {
      window.clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
    window.addEventListener('message', onMessage)
  })
}
