/**
 * 白板编辑态宿主的回归测试（ADR 0203 P2b / 2026-11-30 缺陷修复轮）。
 *
 * 这一轮用户报了三个现象，根因都在本组件与宿主页面的配合上：
 *
 * 1. **「白板编辑器不可用，已切换为只读预览 / 引擎加载超时」**：`handleLoad` 里的 8s
 *    超时回调读的是 state（闭包永远是挂载时的 `false`），引擎握手成功后也不清定时器
 *    → 正常编辑器必然在 8s 后自我降级。
 * 2. **「保存后再编辑丢失信息」**：保存成功后引擎侧脏基线不重置，宿主以为仍有改动；
 *    且 `getScene` 之外的兜底正文没有随引擎更新。
 * 3. **「编辑后不可查看」**：宿主切走时先卸载 iframe 再异步取正文，取不到只能回落到旧 state。
 *
 * jsdom 跑不动引擎，所以这里用 `MessageEvent` 直接驱动协议：断言的是**宿主侧状态机**
 * （超时判据 / 降级与重试 / 脏标记 / getScene 兜底），真引擎行为由
 * `frontend/tests/e2e/critical/document-scene-whiteboard.spec.ts` 覆盖。
 */
import { act, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SceneEditorView, { type SceneEditorViewHandle } from './SceneEditorView'
import { SCENE_VERSION } from './sceneModel'

const sceneOf = (count: number) =>
  JSON.stringify({
    type: 'excalidraw',
    version: SCENE_VERSION,
    elements: Array.from({ length: count }, (_, i) => ({
      id: `r${i}`,
      type: 'rectangle',
      x: i * 10,
      y: 0,
      width: 40,
      height: 30,
    })),
    appState: { viewBackgroundColor: '#ffffff' },
  })

/** 拿到本组件那个 iframe 的 contentWindow（消息来源校验的唯一判据） */
function frameWindow(): Window {
  const frame = screen.getByTestId('scene-edit-frame') as HTMLIFrameElement
  return frame.contentWindow as Window
}

/** 以「子应用」身份给宿主发消息：source 必须是那个 iframe 的 contentWindow */
function postFromScene(data: unknown) {
  const event = new MessageEvent('message', { data, origin: 'null' })
  Object.defineProperty(event, 'source', { value: frameWindow() })
  act(() => {
    window.dispatchEvent(event)
  })
}

beforeEach(() => {
  vi.useRealTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SceneEditorView 引擎就绪判定', () => {
  it('收到 ready 后 8s 不会被误判为「加载超时」（缺陷 1）', async () => {
    vi.useFakeTimers()
    render(<SceneEditorView content={sceneOf(1)} />)
    // 触发 iframe onLoad：真机上脚本可能还没执行，这里只验证超时兜底被挂上
    act(() => {
      ;(screen.getByTestId('scene-edit-frame') as HTMLIFrameElement).dispatchEvent(new Event('load'))
    })
    postFromScene({ type: 'ready' })
    act(() => {
      vi.advanceTimersByTime(20_000)
    })
    expect(screen.queryByTestId('scene-engine-failed')).not.toBeInTheDocument()
    expect(screen.getByTestId('scene-edit')).toBeInTheDocument()
  })

  it('一直不握手才降级为只读兜底（提示文案含「没有丢失」）', async () => {
    vi.useFakeTimers()
    render(<SceneEditorView content={sceneOf(2)} />)
    act(() => {
      ;(screen.getByTestId('scene-edit-frame') as HTMLIFrameElement).dispatchEvent(new Event('load'))
      vi.advanceTimersByTime(8_100)
    })
    expect(screen.getByTestId('scene-engine-failed')).toBeInTheDocument()
    expect(screen.getByText(/白板编辑器不可用/)).toBeInTheDocument()
    // 兜底视图仍能看到内容（用户不会白屏，也不会以为数据丢了）
    expect(screen.getByTestId('scene-fallback-view')).toBeInTheDocument()
    expect(screen.getByTestId('scene-fallback-meta')).toHaveTextContent('2 个元素')
  })

  it('引擎自报 error 立即降级并回报宿主', () => {
    const onEngineUnavailable = vi.fn()
    render(<SceneEditorView content={sceneOf(1)} onEngineUnavailable={onEngineUnavailable} />)
    postFromScene({ type: 'error', message: '引擎崩溃' })
    expect(screen.getByTestId('scene-engine-failed')).toBeInTheDocument()
    expect(onEngineUnavailable).toHaveBeenCalledWith('引擎崩溃')
  })

  it('降级后点「重试」回到编辑器并清掉宿主的不可用标记（缺陷 3 的前置）', async () => {
    const onEngineUnavailable = vi.fn()
    render(<SceneEditorView content={sceneOf(1)} onEngineUnavailable={onEngineUnavailable} />)
    postFromScene({ type: 'error', message: '引擎崩溃' })
    act(() => {
      screen.getByTestId('scene-engine-retry').click()
    })
    expect(screen.queryByTestId('scene-engine-failed')).not.toBeInTheDocument()
    expect(screen.getByTestId('scene-edit')).toBeInTheDocument()
    // 必须回调空串：否则宿主页面的 sceneEngineFailed 一直有值，编辑器会被永久锁在只读
    expect(onEngineUnavailable).toHaveBeenLastCalledWith('')
  })
})

describe('SceneEditorView 脏标记与保存链路', () => {
  it('初始为「已同步」，引擎回报 dirty 后才变「未保存」', () => {
    const onDirtyChange = vi.fn()
    render(<SceneEditorView content={sceneOf(1)} onDirtyChange={onDirtyChange} />)
    expect(screen.getByTestId('scene-dirty-tag')).toHaveTextContent('已同步')
    postFromScene({ type: 'ready' })
    postFromScene({ type: 'dirty', dirty: true })
    expect(screen.getByTestId('scene-dirty-tag')).toHaveTextContent('未保存')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('markSynced 清脏标记并给引擎发 synced（保存成功后不再显示「未保存」）', () => {
    const onDirtyChange = vi.fn()
    const ref = createRef<SceneEditorViewHandle>()
    render(<SceneEditorView ref={ref} content={sceneOf(1)} onDirtyChange={onDirtyChange} />)
    // jsdom 不实现 postMessage 转发，替换成 spy 观察宿主发出的消息
    const postMessage = vi.fn()
    Object.defineProperty(frameWindow(), 'postMessage', { value: postMessage, configurable: true })

    postFromScene({ type: 'ready' })
    postFromScene({ type: 'dirty', dirty: true })
    expect(screen.getByTestId('scene-dirty-tag')).toHaveTextContent('未保存')

    act(() => {
      ref.current?.markSynced()
    })
    expect(postMessage).toHaveBeenCalledWith({ type: 'synced' }, '*')
    expect(screen.getByTestId('scene-dirty-tag')).toHaveTextContent('已同步')
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('getScene 在引擎未就绪时回落到已保存正文（不阻塞保存）', async () => {
    const ref = createRef<SceneEditorViewHandle>()
    const content = sceneOf(3)
    render(<SceneEditorView ref={ref} content={content} />)
    await expect(ref.current?.getScene()).resolves.toBe(content)
  })
})

describe('SceneEditorView 协议安全口径', () => {
  it('别的窗口发来的消息一律忽略（即使内容合法）', () => {
    render(<SceneEditorView content={sceneOf(1)} />)
    const event = new MessageEvent('message', { data: { type: 'error', message: '伪造' }, origin: 'null' })
    Object.defineProperty(event, 'source', { value: {} })
    act(() => {
      window.dispatchEvent(event)
    })
    expect(screen.queryByTestId('scene-engine-failed')).not.toBeInTheDocument()
  })

  it('iframe 不带 allow-same-origin（D7 沙箱口径）', () => {
    render(<SceneEditorView content={sceneOf(1)} />)
    const frame = screen.getByTestId('scene-edit-frame')
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
  })
})

describe('SceneEditorView 卸载清理', () => {
  it('卸载后不再触发超时降级（避免对已卸载组件 setState）', () => {
    vi.useFakeTimers()
    const { unmount } = render(<SceneEditorView content={sceneOf(1)} />)
    act(() => {
      ;(screen.getByTestId('scene-edit-frame') as HTMLIFrameElement).dispatchEvent(new Event('load'))
    })
    unmount()
    // 没有断言目标：只要不报「update on an unmounted component」即通过
    act(() => {
      vi.advanceTimersByTime(20_000)
    })
  })
})
