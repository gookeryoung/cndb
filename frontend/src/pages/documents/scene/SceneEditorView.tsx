/**
 * 白板编辑态宿主（ADR 0203 P2b）：顶栏 + sandbox iframe + 引擎桥。
 *
 * 分工（D7）：
 * - **本组件（宿主）**：拿正文、判只读、调 API、保存链路、提示文案、导出入口；
 * - **iframe 内子应用**：只管画与改，不接触 token / API / 宿主 DOM。
 *
 * 只读 / 引擎不可用时的兜底：P2a 的 `SceneReadonlyView`（静态 SVG）永远可用，
 * 因此「引擎加载失败」不会变成白屏——是本组件主动切换到只读视图并给出提示。
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Alert, Button, Space, Tag, Tooltip } from 'antd'
import { DownloadOutlined, EditOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  SCENE_APP_PATH,
  awaitFlushResult,
  isFromSceneFrame,
  isSceneToHostMessage,
  nextRequestId,
  postToSceneFrame,
} from './sceneBridge'
import SceneReadonlyView from './SceneReadonlyView'
import { sceneSummary } from './sceneSvg'
import { parseScene } from './sceneModel'
// 样式随所属 lazy chunk 加载（docs/DESIGN_SYSTEM.md §1.1）
import './SceneEditorView.css'

export interface SceneEditorViewHandle {
  /** 向引擎索取**当前**正文（保存前调用）：引擎不可用时回落到传入的 fallback */
  getScene: () => Promise<string>
  /** 告知引擎「当前画布已落库」：清掉脏标记并把基线上移（保存 / 提交成功后调用） */
  markSynced: () => void
}

export interface SceneEditorViewProps {
  /** 已保存的场景 JSON（打开白板时的正文） */
  content: string
  title?: string
  /** 只读（归档 / viewer 无编辑权由宿主另行判定；这里是引擎层只读） */
  readOnly?: boolean
  /** 引擎回报有改动（用于宿主的「未保存」提示） */
  onDirtyChange?: (dirty: boolean) => void
  /** 引擎不可用（加载失败 / 超时）：宿主可据此隐藏编辑入口 */
  onEngineUnavailable?: (reason: string) => void
  /** 下载 SVG（与只读视图同一渲染器） */
  onDownloadSvg?: () => void
}

const SceneEditorView = forwardRef<SceneEditorViewHandle, SceneEditorViewProps>(function SceneEditorView(
  { content, title, readOnly = false, onDirtyChange, onEngineUnavailable, onDownloadSvg },
  ref,
) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const flushCounter = useRef(0)
  /** 引擎已握手（收到 ready）后才发 init，避免消息早于监听注册 */
  const [engineReady, setEngineReady] = useState(false)
  const [engineFailed, setEngineFailed] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  /** 最近一次从引擎取到的正文：getScene 失败时的兜底（不静默丢改动） */
  const latestSceneRef = useRef(content)
  /** 已发过 init 的正文：避免宿主重渲染反复重置引擎（会丢用户改动） */
  const initializedRef = useRef(false)
  /** 握手超时定时器：收到 ready / 卸载时必须清掉 */
  const readyTimerRef = useRef<number | null>(null)
  /** ready 的最新值：定时器回调里读 state 会拿到闭包里的旧值（超时误判的根因） */
  const engineReadyRef = useRef(false)

  const clearReadyTimer = useCallback(() => {
    if (readyTimerRef.current !== null) {
      window.clearTimeout(readyTimerRef.current)
      readyTimerRef.current = null
    }
  }, [])

  useEffect(() => clearReadyTimer, [clearReadyTimer])

  // 宿主切换主题时把明暗推给子应用（白板打开期间也能跟随）
  useEffect(() => {
    const push = () => {
      const theme = document.body.classList.contains('theme-dark') ? 'dark' : 'light'
      postToSceneFrame(frameRef.current, { type: 'theme', theme })
    }
    const observer = new MutationObserver(push)
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const summary = parseScene(content)

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  // 宿主 ↔ 子应用消息
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFromSceneFrame(event, frameRef.current)) return
      const data: unknown = event.data
      if (!isSceneToHostMessage(data)) return

      if (data.type === 'ready') {
        engineReadyRef.current = true
        // 握手成功就撤掉超时兜底：否则 8s 后必把正常编辑器误降级为只读
        clearReadyTimer()
        setEngineReady(true)
        return
      }
      if (data.type === 'error') {
        clearReadyTimer()
        setEngineFailed(data.message || '白板引擎加载失败')
        onEngineUnavailable?.(data.message || '白板引擎加载失败')
        return
      }
      if (data.type === 'dirty') {
        setDirty(data.dirty)
        return
      }
      // flush-result 由 awaitFlushResult 自己消费（这里不重复处理）
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onEngineUnavailable, clearReadyTimer])

  // 引擎就绪后发一次 init（正文只在打开时给一次，之后由用户编辑驱动）
  useEffect(() => {
    if (!engineReady || initializedRef.current) return
    initializedRef.current = true
    latestSceneRef.current = content
    setDirty(false)
    // 子应用在沙箱里拿不到宿主 CSS 变量，只同步明暗（宿主主题 class 由 ThemeProvider 挂载）
    const theme = document.body.classList.contains('theme-dark') ? 'dark' : 'light'
    postToSceneFrame(frameRef.current, { type: 'init', scene: content, readOnly, theme })
  }, [engineReady, content, readOnly])

  // 只读态变化：重载一次，让引擎切 viewModeEnabled 之外的行为也一致
  useEffect(() => {
    if (!engineReady || !initializedRef.current) return
    postToSceneFrame(frameRef.current, { type: 'reload', scene: latestSceneRef.current })
  }, [engineReady, readOnly])

  useImperativeHandle(
    ref,
    () => ({
      getScene: async () => {
        const frame = frameRef.current
        // 引擎未就绪 / 已失败：不阻塞保存，用最近一次已知正文（含用户改动）
        if (!frame || !engineReady || engineFailed) return latestSceneRef.current
        const requestId = nextRequestId(flushCounter)
        const pending = awaitFlushResult(frame, requestId)
        if (!postToSceneFrame(frame, { type: 'flush', requestId })) return latestSceneRef.current
        try {
          const scene = await pending
          latestSceneRef.current = scene
          return scene
        } catch {
          // 超时不抛给保存链路：宁可保存「已知最新」也不要让用户以为保存成功
          return latestSceneRef.current
        }
      },
      markSynced: () => {
        // 引擎不在位时也要复位本地脏标记，否则宿主会一直以为有未保存改动
        setDirty(false)
        postToSceneFrame(frameRef.current, { type: 'synced' })
      },
    }),
    [engineReady, engineFailed],
  )

  const handleLoad = useCallback(() => {
    // iframe 加载完成不保证子应用脚本已执行；ready 消息才是可靠信号。
    // 这里只做「超时兜底」：8s 内没握手就判定不可用，避免无限白屏。
    // 判据必须读 ref：state 在闭包里永远是挂载时的 `false`，会导致「引擎早就绪、
    // 8s 后仍被降级为只读」——用户看到的就是「编辑一会儿突然变只读」。
    clearReadyTimer()
    readyTimerRef.current = window.setTimeout(() => {
      readyTimerRef.current = null
      if (engineReadyRef.current) return
      setEngineFailed((prev) => prev ?? '白板引擎加载超时')
    }, 8000)
  }, [clearReadyTimer])

  const handleReload = useCallback(() => {
    clearReadyTimer()
    engineReadyRef.current = false
    setEngineFailed(null)
    setEngineReady(false)
    initializedRef.current = false
    setDirty(false)
    const frame = frameRef.current
    if (frame) {
      // 重新赋值 src 是最彻底的复位（引擎崩溃后仅发消息无效）
      const src = frame.getAttribute('src')
      frame.setAttribute('src', 'about:blank')
      window.setTimeout(() => {
        if (src) frame.setAttribute('src', src)
      }, 30)
    }
    // 清掉宿主侧「引擎不可用」标记，否则编辑器会被永久锁在只读兜底
    onEngineUnavailable?.('')
  }, [onEngineUnavailable, clearReadyTimer])

  // 引擎不可用 → 静态 SVG 只读兜底（P2a 渲染器始终可用）
  if (engineFailed) {
    return (
      <div className="cn-scene-edit" data-testid="scene-engine-failed">
        <Alert
          type="warning"
          showIcon
          title="白板编辑器不可用，已切换为只读预览"
          description={`${engineFailed}。你的数据没有丢失：仍可查看与导出 SVG，编辑功能在刷新后重试。`}
          action={
            <Space>
              <Button size="small" icon={<ReloadOutlined />} onClick={handleReload} data-testid="scene-engine-retry">
                重试
              </Button>
            </Space>
          }
        />
        <SceneReadonlyView content={latestSceneRef.current} title={title} testIdPrefix="scene-fallback" />
      </div>
    )
  }

  return (
    <div className="cn-scene-edit" data-testid="scene-edit">
      <div className="cn-scene-edit-bar">
        <Space size={8} wrap>
          <Tag color="orange">白板</Tag>
          {readOnly ? (
            <Tag data-testid="scene-readonly-tag">只读</Tag>
          ) : (
            <Tag color={dirty ? 'warning' : 'default'} data-testid="scene-dirty-tag">
              {dirty ? '未保存' : '已同步'}
            </Tag>
          )}
          <span className="cn-scene-view-meta" data-testid="scene-edit-meta">
            {summary.ok ? `${sceneSummary(content).elements} 个元素` : '场景数据异常'}
          </span>
        </Space>
        <Space size={8}>
          <Tooltip title="重新载入编辑器（不改动已保存的正文）">
            <Button size="small" icon={<ReloadOutlined />} onClick={handleReload} data-testid="scene-edit-reload" />
          </Tooltip>
          {onDownloadSvg && (
            <Tooltip title="下载 SVG（与只读预览一致）">
              <Button size="small" icon={<DownloadOutlined />} onClick={onDownloadSvg} data-testid="scene-download-svg">
                SVG
              </Button>
            </Tooltip>
          )}
        </Space>
      </div>
      <div className="cn-scene-edit-canvas">
        <iframe
          ref={frameRef}
          className="cn-scene-edit-frame"
          data-testid="scene-edit-frame"
          title={title ? `${title}（白板编辑器）` : '白板编辑器'}
          /* ADR 0203 D7：只给 allow-scripts。**不加** allow-same-origin ——
             否则子应用可触达宿主同源 DOM / cookie，沙箱形同虚设。 */
          sandbox="allow-scripts"
          src={SCENE_APP_PATH}
          onLoad={handleLoad}
          /* 子应用不改父级历史 / 不弹窗：referrer 也不带出去 */
          referrerPolicy="no-referrer"
        />
        {!engineReady && (
          <div className="cn-scene-edit-loading" data-testid="scene-edit-loading">
            <EditOutlined /> 正在加载白板编辑器…
          </div>
        )}
      </div>
    </div>
  )
})

export default SceneEditorView
