/**
 * 引擎宿主组件（ADR 0203 P2b / D7）：把 Excalidraw 包在 `postMessage` 协议里。
 *
 * 职责只有三件，其余交给引擎与宿主：
 * 1. 收 `init` / `reload` → 把场景塞进引擎（只读时 `viewModeEnabled`）；
 * 2. 用户改动 → 回报 `dirty`（**不**每次都把整份 JSON 过信道，避免大场景抖动）；
 * 3. 收 `flush` → 此刻才 `serializeAsJSON` 取正文回给宿主。
 *
 * 刻意**不**在子应用做校验 / 权限 / 文案：服务端才是权威（D4），宿主负责提示。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Excalidraw, serializeAsJSON } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import '@excalidraw/excalidraw/index.css'
import './index.css'
import { isFromParent, isHostToSceneMessage, type SceneToHostMessage } from './protocol'
import { normalizeScene } from './normalize'

/** 场景 JSON 的最小可读形态；解析失败按空场景处理（宿主已负责提示坏正文） */
interface ParsedScene {
  elements: ExcalidrawElement[]
  background: string
}

function parseScene(scene: string): ParsedScene {
  try {
    const parsed = JSON.parse(scene) as {
      elements?: ExcalidrawElement[]
      appState?: { viewBackgroundColor?: unknown }
    }
    const background = parsed.appState?.viewBackgroundColor
    return {
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      background: typeof background === 'string' ? background : '#ffffff',
    }
  } catch {
    return { elements: [], background: '#ffffff' }
  }
}

export default function SceneEditor() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const [readOnly, setReadOnly] = useState(false)
  const [initialData, setInitialData] = useState<{ elements: ExcalidrawElement[]; appState: { viewBackgroundColor: string } } | null>(
    null,
  )
  /** 待应用的正文：`init` 可能早于引擎挂载（apiRef 为空），挂载后再补一次 */
  const pendingSceneRef = useRef<string | null>(null)
  const dirtyRef = useRef(false)
  /** 收到 init 前引擎就绪时，用它暂存首帧正文 */
  const readySentRef = useRef(false)

  const post = useCallback((message: SceneToHostMessage) => {
    // 沙箱内目标 origin 不可知（自身是 "null"），故用 '*'；安全性由宿主侧 source 校验保证
    window.parent.postMessage(message, '*')
  }, [])

  const applyScene = useCallback((scene: string) => {
    const api = apiRef.current
    if (!api) {
      pendingSceneRef.current = scene
      return
    }
    const parsed = parseScene(scene)
    api.updateScene({ elements: parsed.elements, appState: { viewBackgroundColor: parsed.background } })
    pendingSceneRef.current = null
  }, [])

  const currentScene = useCallback((): string => {
    const api = apiRef.current
    if (!api) return pendingSceneRef.current ?? ''
    const elements = api.getSceneElements() as readonly ExcalidrawElement[]
    const appState = api.getAppState() as AppState
    const files = api.getFiles() as BinaryFiles
    // 引擎的文件格式 version（0.18 为 2）不能直接进我们的版本链：必须归一化，
    // 否则服务端校验会拒绝保存（用户表现为「改完存不上」，见 normalize.ts 注释）
    return normalizeScene(serializeAsJSON(elements, appState, files, 'local'))
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFromParent(event, window.parent)) return
      const data: unknown = event.data
      if (!isHostToSceneMessage(data)) return
      if (data.type === 'init') {
        dirtyRef.current = false
        setReadOnly(data.readOnly)
        applyScene(data.scene)
        return
      }
      if (data.type === 'reload') {
        dirtyRef.current = false
        applyScene(data.scene)
        return
      }
      // flush：宿主保存前索取最新正文
      post({ type: 'flush-result', requestId: data.requestId, scene: currentScene() })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [applyScene, currentScene, post])

  return (
    <div className="cn-scene-engine">
      <Excalidraw
        initialData={initialData ?? undefined}
        viewModeEnabled={readOnly}
        /* 窄屏工具栏会挤成两行，交给引擎自适应；宿主只保证容器占满 iframe */
        excalidrawAPI={api => {
          apiRef.current = api
          setInitialData(current => current ?? { elements: [], appState: { viewBackgroundColor: '#ffffff' } })
          if (!readySentRef.current) {
            readySentRef.current = true
            post({ type: 'ready' })
          }
          if (pendingSceneRef.current !== null) applyScene(pendingSceneRef.current)
        }}
        onChange={() => {
          if (dirtyRef.current || readOnly) return
          dirtyRef.current = true
          post({ type: 'dirty', dirty: true })
        }}
      />
    </div>
  )
}
