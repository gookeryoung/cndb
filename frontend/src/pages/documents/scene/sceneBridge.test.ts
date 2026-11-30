/**
 * 白板引擎桥的协议与安全口径（ADR 0203 P2b / D7）。
 *
 * 这里只测纯逻辑：消息形状校验与「消息是否来自我们那个 iframe」。
 * 安全判据是本模块的**全部价值**——写错就等于沙箱失效，因此逐条断言。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  awaitFlushResult,
  isFromSceneFrame,
  isSceneToHostMessage,
  nextRequestId,
  postToSceneFrame,
  SCENE_APP_PATH,
} from './sceneBridge'

function fakeFrame(contentWindow: unknown): HTMLIFrameElement {
  return { contentWindow } as unknown as HTMLIFrameElement
}

describe('isSceneToHostMessage', () => {
  it('接受 ready / dirty / error / flush-result', () => {
    expect(isSceneToHostMessage({ type: 'ready' })).toBe(true)
    expect(isSceneToHostMessage({ type: 'dirty', dirty: true })).toBe(true)
    expect(isSceneToHostMessage({ type: 'error', message: 'x' })).toBe(true)
    expect(isSceneToHostMessage({ type: 'flush-result', requestId: 'r1', scene: '{}' })).toBe(true)
  })

  it('拒绝字段缺失或类型不对的消息', () => {
    expect(isSceneToHostMessage(null)).toBe(false)
    expect(isSceneToHostMessage('ready')).toBe(false)
    expect(isSceneToHostMessage({ type: 'dirty' })).toBe(false)
    expect(isSceneToHostMessage({ type: 'dirty', dirty: 'yes' })).toBe(false)
    expect(isSceneToHostMessage({ type: 'flush-result', requestId: 'r1' })).toBe(false)
    expect(isSceneToHostMessage({ type: 'unknown' })).toBe(false)
  })
})

describe('isFromSceneFrame', () => {
  const contentWindow = {}
  const frame = fakeFrame(contentWindow)

  it('只有 source === iframe.contentWindow 才算来自子应用', () => {
    expect(isFromSceneFrame({ source: contentWindow, origin: 'null' } as unknown as MessageEvent, frame)).toBe(true)
  })

  it('别的窗口发来的消息一律拒绝（即使 origin 看起来正常）', () => {
    const otherWindow = {}
    expect(isFromSceneFrame({ source: otherWindow, origin: 'null' } as unknown as MessageEvent, frame)).toBe(false)
    expect(
      isFromSceneFrame({ source: otherWindow, origin: window.location.origin } as unknown as MessageEvent, frame),
    ).toBe(false)
  })

  it('iframe 未挂载 / contentWindow 为空时拒绝', () => {
    expect(isFromSceneFrame({ source: contentWindow, origin: 'null' } as unknown as MessageEvent, null)).toBe(false)
    expect(isFromSceneFrame({ source: null, origin: 'null' } as unknown as MessageEvent, fakeFrame(null))).toBe(false)
  })

  it('origin 既不是 null 也不同源时拒绝（防被降级前被跨源冒用）', () => {
    expect(isFromSceneFrame({ source: contentWindow, origin: 'https://evil.example' } as unknown as MessageEvent, frame)).toBe(
      false,
    )
  })
})

describe('postToSceneFrame', () => {
  it('iframe 就绪时发送并返回 true', () => {
    const postMessage = vi.fn()
    const frame = fakeFrame({ postMessage })
    expect(postToSceneFrame(frame, { type: 'init', scene: '{}', readOnly: false })).toBe(true)
    expect(postMessage).toHaveBeenCalledWith({ type: 'init', scene: '{}', readOnly: false }, '*')
  })

  it('iframe 未就绪时返回 false 而不抛错', () => {
    expect(postToSceneFrame(null, { type: 'init', scene: '{}', readOnly: false })).toBe(false)
    expect(postToSceneFrame(fakeFrame(null), { type: 'reload', scene: '{}' })).toBe(false)
  })
})

describe('nextRequestId', () => {
  it('单调递增，便于配对 flush 请求与应答', () => {
    const counter = { current: 0 }
    expect(nextRequestId(counter)).toBe('flush-1')
    expect(nextRequestId(counter)).toBe('flush-2')
  })
})

describe('awaitFlushResult', () => {
  it('收到配对的 flush-result 即解析', async () => {
    const contentWindow = {}
    const frame = fakeFrame(contentWindow)
    const promise = awaitFlushResult(frame, 'flush-1', 1000)
    const event = new MessageEvent('message', {
      data: { type: 'flush-result', requestId: 'flush-1', scene: '{"version":1}' },
      origin: 'null',
    })
    Object.defineProperty(event, 'source', { value: contentWindow })
    window.dispatchEvent(event)
    await expect(promise).resolves.toBe('{"version":1}')
  })

  it('requestId 不匹配时继续等待（不误取别的请求应答）', async () => {
    const contentWindow = {}
    const frame = fakeFrame(contentWindow)
    const promise = awaitFlushResult(frame, 'flush-2', 1000)
    const wrong = new MessageEvent('message', {
      data: { type: 'flush-result', requestId: 'flush-1', scene: 'wrong' },
      origin: 'null',
    })
    Object.defineProperty(wrong, 'source', { value: contentWindow })
    window.dispatchEvent(wrong)
    const right = new MessageEvent('message', {
      data: { type: 'flush-result', requestId: 'flush-2', scene: 'right' },
      origin: 'null',
    })
    Object.defineProperty(right, 'source', { value: contentWindow })
    window.dispatchEvent(right)
    await expect(promise).resolves.toBe('right')
  })

  it('超时拒绝，避免保存链路被永久挂起', async () => {
    vi.useFakeTimers()
    const frame = fakeFrame({})
    const promise = awaitFlushResult(frame, 'flush-9', 50)
    vi.advanceTimersByTime(60)
    await expect(promise).rejects.toThrow(/超时/)
    vi.useRealTimers()
  })

  it('iframe 缺失时立即拒绝', async () => {
    await expect(awaitFlushResult(null, 'flush-1')).rejects.toThrow(/尚未就绪/)
  })
})

describe('SCENE_APP_PATH', () => {
  it('指向随主站发布的子应用入口（站点绝对路径）', () => {
    // 必须是绝对路径：iframe.src 相对值按宿主文档 URL 解析，而白板页在
    // /w/:wid/documents/:docId，相对值会变成 /w/:wid/documents/scene/index.html，
    // 命中 SPA 回退把主站 index.html 塞进沙箱（白板永远打不开）。
    expect(SCENE_APP_PATH).toBe('/scene/index.html')
    expect(SCENE_APP_PATH.startsWith('/')).toBe(true)
  })
})
