/** PPTX 全屏放映：`Slideshow` 的 PPTX 适配层（ADR 0238 D4）.
 *
 * 放映态（全屏 / 键盘翻页 / 缩放 / 页码记忆 / 退出）全部由 `Slideshow` 负责；
 * 这里只做 PPTX 专属的两件事：
 *
 * 1. **页面渲染**：按需加载 pptx-preview 库，按视口算尺寸，`renderSingleSlide(i)`；
 * 2. **标记笔**：覆盖在幻灯片上的 canvas（PDF / Visio 放映不启用）。
 *
 * 拆开的原因：三套放映（PPTX / PDF / Visio）共用翻页逻辑，但渲染引擎完全不同 ——
 * 把引擎塞进通用组件只会让组件知道太多。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Button } from 'antd'
import { DeleteOutlined, EditOutlined } from '@ant-design/icons'
import { loadPptxModule } from './pptxLoader'
import Slideshow from './Slideshow'

interface Props {
  blob: Blob
  title: string
  /** 页码记忆键（通常是 workspaceId + docId）；为空则不持久化 */
  storageKey?: string
  onClose: () => void
}

interface Viewer {
  destroy: () => void
  preview: (buffer: ArrayBuffer) => Promise<unknown>
  renderSingleSlide: (index: number) => void
  slideCount: number
}

interface CanvasBox {
  left: number
  top: number
  width: number
  height: number
}

export default function PptxSlideshow({ blob, title, storageKey, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<Viewer | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [index, setIndex] = useState(0)
  const [count, setCount] = useState(0)
  const [penOn, setPenOn] = useState(false)
  const [hasMarks, setHasMarks] = useState(false)
  const [canvasBox, setCanvasBox] = useState<CanvasBox | null>(null)

  /** 清空标记笔（换页 / 退出 / 点击清除时调用） */
  const clearMarks = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
    setHasMarks(false)
  }, [])

  // 解析并渲染第一页（放映页恢复由 Slideshow 的 storageKey 决定起始页）
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    host.innerHTML = ''
    setStatus('loading')
    setCanvasBox(null)

    void (async () => {
      try {
        const [{ init }, buffer] = await Promise.all([loadPptxModule(), blob.arrayBuffer()])
        if (cancelled) return
        // 幻灯片按视口缩放：留出底部控制条与四周留白
        const maxWidth = Math.min(Math.max(window.innerWidth - 96, 320), 1600)
        const maxHeight = Math.min(Math.max(window.innerHeight - 160, 200), 1000)

        const createViewer = async (width: number) => {
          host.innerHTML = ''
          const instance = init(host, { width, height: maxHeight, mode: 'slide' })
          viewerRef.current = instance
          await instance.preview(buffer)
          // 库自带的翻页按钮 / 页码与底部控制条重复，移除后只保留本组件的控制
          host.querySelectorAll('.pptx-preview-wrapper-next, .pptx-preview-wrapper-pagination')
            .forEach(element => element.remove())
          return instance
        }

        // 先按常见 16:9 排版；若实际幻灯片更高（如 4:3）超出可用高度，按实际比例重排一次
        let viewer = await createViewer(Math.min(maxWidth, Math.round(maxHeight * 16 / 9)))
        if (cancelled) return
        const findSlide = () => host.querySelector<HTMLElement>('.pptx-preview-slide-wrapper')
        const firstSlide = findSlide()
        if (firstSlide && firstSlide.offsetHeight > maxHeight + 1) {
          const ratio = firstSlide.offsetWidth / Math.max(firstSlide.offsetHeight, 1)
          viewer.destroy()
          viewer = await createViewer(Math.max(320, Math.round(maxHeight * ratio)))
          if (cancelled) return
        }

        // 上次放映页：读 localStorage，越界钳制到末页
        const saved = storageKey ? Number(window.localStorage.getItem(storageKey)) : 0
        const startIndex = Number.isFinite(saved)
          ? Math.max(0, Math.min(Math.trunc(saved), viewer.slideCount - 1))
          : 0
        if (startIndex > 0) viewer.renderSingleSlide(startIndex)
        setIndex(startIndex)
        setCount(viewer.slideCount)

        // 标记画布覆盖在幻灯片上（不含黑边），换页尺寸不变可复用
        const wrapper = host.querySelector<HTMLElement>('.pptx-preview-wrapper')
        const slide = findSlide()
        if (wrapper && slide) {
          setCanvasBox({
            left: wrapper.offsetLeft + slide.offsetLeft,
            top: wrapper.offsetTop + slide.offsetTop,
            width: slide.offsetWidth,
            height: slide.offsetHeight,
          })
        }
        setStatus('ready')
      } catch {
        if (!cancelled) setStatus('error')
      }
    })()

    return () => {
      cancelled = true
      viewerRef.current?.destroy()
      viewerRef.current = null
      host.innerHTML = ''
    }
  }, [blob, storageKey])

  // 画布尺寸跟随幻灯片布局尺寸；改尺寸会清空内容，同时复位「有标记」状态
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !canvasBox) return
    canvas.width = Math.max(1, Math.round(canvasBox.width))
    canvas.height = Math.max(1, Math.round(canvasBox.height))
    setHasMarks(false)
  }, [canvasBox])

  /** 换页：驱动 pptx 引擎渲染并清空临时标记 */
  const handlePageChange = useCallback((next: number) => {
    viewerRef.current?.renderSingleSlide(next)
    setIndex(next)
    clearMarks()
  }, [clearMarks])

  /** 标记笔坐标：按画布实际显示尺寸换算，兼容缩放 */
  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * (canvas.width / Math.max(rect.width, 1)),
      y: (event.clientY - rect.top) * (canvas.height / Math.max(rect.height, 1)),
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!penOn) return
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
    drawingRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const { x, y } = canvasPoint(event)
    ctx.strokeStyle = '#e11d48'
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(x, y)
    setHasMarks(true)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!penOn || !drawingRef.current) return
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
    const { x, y } = canvasPoint(event)
    ctx.lineTo(x, y)
    ctx.stroke()
  }

  const endStroke = () => {
    drawingRef.current = false
  }

  // 舞台内容：pptx 引擎宿主 + 标记画布
  const stage = (
    <>
      <div ref={hostRef} style={{ lineHeight: 0 }} />
      {canvasBox && (
        <canvas
          ref={canvasRef}
          data-testid="doc-pptx-mark-canvas"
          aria-label="临时标记画布"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerLeave={endStroke}
          onPointerCancel={endStroke}
          style={{
            position: 'absolute',
            left: canvasBox.left,
            top: canvasBox.top,
            width: canvasBox.width,
            height: canvasBox.height,
            zIndex: 2,
            pointerEvents: penOn ? 'auto' : 'none',
            cursor: penOn ? 'crosshair' : 'default',
            touchAction: 'none',
          }}
        />
      )}
    </>
  )

  // 标记笔按钮组（控制条左侧，仅 PPTX 有）
  const penControls = status === 'ready' ? (
    <>
      <Button
        ghost
        icon={<EditOutlined />}
        aria-label="标记笔"
        aria-pressed={penOn}
        title="临时标记笔（仅本次放映有效）"
        type={penOn ? 'primary' : 'default'}
        onClick={() => setPenOn(v => !v)}
      />
      <Button
        ghost
        icon={<DeleteOutlined />}
        aria-label="清除标记"
        disabled={!hasMarks}
        onClick={clearMarks}
      />
    </>
  ) : null

  return (
    <Slideshow
      title={title}
      count={count}
      index={index}
      onPageChange={handlePageChange}
      onClose={onClose}
      loading={status === 'loading'}
      error={status === 'error' ? '无法放映：原件可能已损坏或加密，请退出后下载查看。' : null}
      storageKey={storageKey}
      testIdPrefix="doc-pptx"
      overlayTestId="doc-asset-pptx-slideshow"
      renderPage={() => stage}
      extraControls={penControls}
    />
  )
}
