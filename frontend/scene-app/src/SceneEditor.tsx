/**
 * 引擎宿主组件（ADR 0203 P2b / D7）：把 Excalidraw 包在 `postMessage` 协议里。
 *
 * 职责只有三件，其余交给引擎与宿主：
 * 1. 收 `init` / `reload` → 把场景塞进引擎（只读时 `viewModeEnabled`）；
 * 2. 用户改动 → 回报 `dirty`（**不**每次都把整份 JSON 过信道，避免大场景抖动）；
 * 3. 收 `flush` → 此刻才 `serializeAsJSON` 取正文回给宿主。
 *
 * 刻意**不**在子应用做校验 / 权限 / 文案：服务端才是权威（D4），宿主负责提示。
 *
 * **`dirty` 必须是「相对最近一次载入 / 已落库正文」的净变化**：引擎挂载与程序化
 * `updateScene` 都会触发 `onChange`，直接上报会让宿主一打开白板就显示「未保存」
 * （2026-11-30 缺陷：保存按钮的可用性反过来又依赖这个脏标记）。因此用
 * `getSceneVersion` 记基线，只有版本真的变了才算脏。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Excalidraw, getSceneVersion, serializeAsJSON } from '@excalidraw/excalidraw'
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
  files: BinaryFiles
}

function parseScene(scene: string): ParsedScene {
  try {
    const parsed = JSON.parse(scene) as {
      elements?: ExcalidrawElement[]
      appState?: { viewBackgroundColor?: unknown }
      files?: BinaryFiles
    }
    const background = parsed.appState?.viewBackgroundColor
    const files = parsed.files
    return {
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      background: typeof background === 'string' ? background : '#ffffff',
      files: files && typeof files === 'object' && !Array.isArray(files) ? files : {},
    }
  } catch {
    return { elements: [], background: '#ffffff', files: {} }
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
  /** 最近一次「已同步」的场景版本：用来区分用户改动与程序化载入（见文件头注释） */
  const syncedVersionRef = useRef(0)
  /** onChange 里要读只读态，用 ref 避免闭包读到挂载时的旧值 */
  const readOnlyRef = useRef(false)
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
    // 载入即视为已同步：**必须先上基线再 updateScene**。
    // updateScene 会触发 onChange，先更新就会把「刚打开白板」误报成用户改动。
    syncedVersionRef.current = getSceneVersion(parsed.elements)
    // 图片元素只有 fileId，必须先把 files 交给引擎，否则渲染成「裂图」
    const files = Object.values(parsed.files)
    if (files.length > 0) api.addFiles(files)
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
        readOnlyRef.current = data.readOnly
        setReadOnly(data.readOnly)
        applyScene(data.scene)
        post({ type: 'dirty', dirty: false })
        return
      }
      if (data.type === 'reload') {
        dirtyRef.current = false
        applyScene(data.scene)
        post({ type: 'dirty', dirty: false })
        return
      }
      if (data.type === 'synced') {
        // 宿主已落库：以当前画布为新基线，不再算脏（否则保存完仍显示「未保存」）
        const api = apiRef.current
        if (api) syncedVersionRef.current = getSceneVersion(api.getSceneElements())
        dirtyRef.current = false
        post({ type: 'dirty', dirty: false })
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
          const api = apiRef.current
          if (!api || readOnlyRef.current) return
          // 版本没变 = 程序化载入 / 纯视图态变化，不算用户改动
          const version = getSceneVersion(api.getSceneElements())
          if (version === syncedVersionRef.current) return
          syncedVersionRef.current = version
          if (dirtyRef.current) return
          dirtyRef.current = true
          post({ type: 'dirty', dirty: true })
        }}
      />
    </div>
  )
}
