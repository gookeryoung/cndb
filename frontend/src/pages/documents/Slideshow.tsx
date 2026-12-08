/** 通用放映覆盖层：翻页 / 缩放 / 全屏降级 / 页码记忆 / 可选标记笔（ADR 0238 D4）.
 *
 * 从 `PptxSlideshow` 抽出，PPTX / PDF / Visio 三方共用 —— 三套翻页逻辑改一处漏两处
 * 是这类组件的典型退化。差异全部收进插槽：
 *
 * - `renderPage(index)`：**受控**渲染，调用方决定用哪个引擎画第 index 页；
 * - `count`：总页数（0 表示还在加载）；
 * - `onPageChange`：换页通知（调用方据此驱动自己的渲染）；
 * - `annotation`：标记笔插槽，只有 PPTX 传（PDF / Visio 不启用）。
 *
 * 为什么是「受控页码」而不是「组件自己管引擎」：PPTX 的 pptx-preview 库、PDF 的
 * pdf.js、Visio 的转出 PDF 三者渲染方式完全不同，把它们塞进一个组件只会让
 * 组件知道太多。组件只负责**放映态**（全屏 / 键盘 / 缩放 / 页码记忆），渲染归调用方。
 *
 * `testIdPrefix` 让既有 PPTX 断言零改动（传 `doc-pptx` 得到 `doc-pptx-slide-index` 等）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Spin, Typography } from 'antd'
import {
  CloseOutlined, LeftOutlined, MinusOutlined, PlusOutlined, RightOutlined,
} from '@ant-design/icons'

const { Text } = Typography

const MIN_ZOOM = 0.5
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.25

export interface SlideshowProps {
  /** 放映标题（用于无障碍标签） */
  title: string
  /** 总页数；0 = 还在加载（禁用翻页并显示 loading） */
  count: number
  /** 当前页（0 基）。受控：调用方持有页码真相 */
  index: number
  /** 换页回调；组件已做边界钳制 */
  onPageChange: (index: number) => void
  /** 渲染第 index 页。返回 null 表示该页还没准备好 */
  renderPage: (index: number) => ReactNode
  /** 关闭放映 */
  onClose: () => void
  /** 加载态（渲染库 / 转出 PDF 未就绪） */
  loading?: boolean
  /** 错误文案；有值时代替舞台显示 */
  error?: string | null
  /** 页码记忆键（通常是 workspace + docId）；为空则不持久化 */
  storageKey?: string
  /** testid 前缀，默认 `doc-slideshow`。PPTX 传 `doc-pptx` 保持既有断言 */
  testIdPrefix?: string
  /** 覆盖层自身的 testid；不传则 `${testIdPrefix}-slideshow`。
   *  PPTX 的历史断言用的是 `doc-asset-pptx-slideshow`（与其余 `doc-pptx-*` 不同前缀），
   *  单独留一个口子，避免为了迁就历史命名去改全部断言。 */
  overlayTestId?: string
  /** 标记笔插槽（仅 PPTX）：渲染在舞台内的覆盖层 */
  annotation?: ReactNode
  /** 控制条左侧额外控件插槽（仅 PPTX 的标记笔按钮组）；不传则控制条只剩缩放 */
  extraControls?: ReactNode
  /** 舞台额外样式（调用方按内容比例调整） */
  stageStyle?: React.CSSProperties
}

export default function Slideshow({
  title,
  count,
  index,
  onPageChange,
  renderPage,
  onClose,
  loading = false,
  error = null,
  storageKey,
  testIdPrefix = 'doc-slideshow',
  overlayTestId,
  annotation,
  extraControls,
  stageStyle,
}: SlideshowProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const indexRef = useRef(index)
  indexRef.current = index
  const countRef = useRef(count)
  countRef.current = count
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // 已经真正进入全屏 / 正在退出：用于区分「浏览器 Esc 退出」与清理或重复事件
  const enteredFullscreenRef = useRef(false)
  const closingRef = useRef(false)

  // 全屏覆盖层 + 退出全屏时自动关闭（用户按浏览器 Esc 也走这里）
  useEffect(() => {
    const el = overlayRef.current
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onFullscreenChange = () => {
      if (document.fullscreenElement === el) {
        enteredFullscreenRef.current = true
        return
      }
      // 只有「确实进入过全屏」后的退出才算用户主动退出；
      // React StrictMode 的 effect 清理 / 首次请求竞态不会触发 onClose
      if (enteredFullscreenRef.current && !closingRef.current) {
        closingRef.current = true
        onCloseRef.current()
      }
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)

    const request = el?.requestFullscreen?.()
    if (request) void request.catch(() => undefined)

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      document.body.style.overflow = previousOverflow
      // 不在清理里主动 exitFullscreen：退出统一走 close 回调，
      // 否则 StrictMode 的二次执行会「刚进全屏就被退出」
    }
  }, [])

  /** 退出放映：先退出全屏再通知父组件卸载，退出事件由 closingRef 吞掉 */
  const close = useCallback(() => {
    closingRef.current = true
    if (document.fullscreenElement) {
      const exit = document.exitFullscreen?.()
      if (exit) void exit.catch(() => undefined)
    }
    onCloseRef.current()
  }, [])

  /** 翻到第 next 页（已做边界钳制，越界或原地不动则不回调） */
  const go = useCallback((next: number) => {
    if (countRef.current <= 0) return
    const bounded = Math.max(0, Math.min(next, countRef.current - 1))
    if (bounded === indexRef.current) return
    onPageChange(bounded)
  }, [onPageChange])

  // 每次换页记录页码，供下次进入时恢复
  useEffect(() => {
    if (!storageKey || count <= 0) return
    try {
      window.localStorage.setItem(storageKey, String(index))
    } catch {
      // 隐私模式 / 配额不可用时忽略，不影响放映
    }
  }, [count, index, storageKey])

  const changeZoom = (delta: number) => {
    setZoom(prev => {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev + delta))
      return Math.round(next * 100) / 100
    })
  }

  // 键盘翻页：→ / ↓ / 空格 / PageDown 下一页，← / ↑ / PageUp 上一页，Esc 关闭
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (['ArrowRight', 'ArrowDown', ' ', 'PageDown'].includes(event.key)) {
        event.preventDefault()
        go(indexRef.current + 1)
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) {
        event.preventDefault()
        go(indexRef.current - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, go])

  const ready = count > 0 && !loading && !error
  const canPrev = ready && index > 0
  const canNext = ready && index < count - 1

  return (
    <div
      ref={overlayRef}
      className="cn-slideshow"
      data-testid={overlayTestId ?? `${testIdPrefix}-slideshow`}
      role="dialog"
      aria-modal="true"
      aria-label={`${title || '放映'} 放映`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1200, background: '#000',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {error ? (
        <Text style={{ color: '#fff' }}>{error}</Text>
      ) : (
        <div
          data-testid={`${testIdPrefix}-stage`}
          style={{
            position: 'relative',
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 0.15s ease',
            ...stageStyle,
          }}
        >
          {renderPage(index)}
          {annotation}
        </div>
      )}

      {loading && <Spin style={{ position: 'absolute' }} />}

      {/* 左右点击区：点击左侧上一页、点击右侧下一页（底部控制条区域留空避免遮挡） */}
      <button
        type="button"
        className="cn-slideshow-nav-zone cn-slideshow-nav-zone-prev"
        aria-label="点击左侧上一页"
        disabled={!canPrev}
        onClick={() => go(index - 1)}
      >
        <LeftOutlined />
      </button>
      <button
        type="button"
        className="cn-slideshow-nav-zone cn-slideshow-nav-zone-next"
        aria-label="点击右侧下一页"
        disabled={!canNext}
        onClick={() => go(index + 1)}
      >
        <RightOutlined />
      </button>

      {/* 底部控制条：标记笔插槽 / 缩放 + 上一页 / 页码 / 下一页 + 退出放映 */}
      <div
        style={{
          position: 'absolute', bottom: 16, left: 24, right: 24,
          display: 'flex', alignItems: 'center', gap: 12,
          // 半透明深色条：内容全白时白色图标 / 页码仍然可见
          padding: '6px 12px',
          background: 'rgba(0, 0, 0, 0.55)',
          borderRadius: 'var(--cn-radius-pill)',
          backdropFilter: 'blur(6px)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {extraControls}
          <Button
            ghost
            icon={<MinusOutlined />}
            aria-label="缩小"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => changeZoom(-ZOOM_STEP)}
          />
          <Button
            ghost
            aria-label="重置缩放"
            style={{ minWidth: 56 }}
            onClick={() => setZoom(1)}
          >
            {Math.round(zoom * 100)}%
          </Button>
          <Button
            ghost
            icon={<PlusOutlined />}
            aria-label="放大"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => changeZoom(ZOOM_STEP)}
          />
        </div>

        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
          <Button
            ghost
            icon={<LeftOutlined />}
            aria-label="上一页"
            disabled={!canPrev}
            onClick={() => go(index - 1)}
          />
          <Text style={{ color: '#fff', minWidth: 56, textAlign: 'center' }} data-testid={`${testIdPrefix}-slide-index`}>
            {count > 0 ? `${index + 1} / ${count}` : '—'}
          </Text>
          <Button
            ghost
            icon={<RightOutlined />}
            aria-label="下一页"
            disabled={!canNext}
            onClick={() => go(index + 1)}
          />
        </div>

        <Button
          ghost
          icon={<CloseOutlined />}
          aria-label="退出放映"
          onClick={close}
        >
          退出放映
        </Button>
      </div>
    </div>
  )
}
