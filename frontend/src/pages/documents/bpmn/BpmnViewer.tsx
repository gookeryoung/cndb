/**
 * 正式流程图（BPMN 2.0）只读查看器（ADR 0212 D3 / P1）。
 *
 * 为什么是「只读优先」：P1 只解决「能存、能看、能导出标准 XML」，编辑能力属 P2。
 * 把查看器与编辑器分开的原因与白板（ADR 0203 P2a）同构——只读不需要建模引擎的
 * 完整交互层，用 `NavigatedViewer`（带缩放 / 平移，无调色板与属性面板）比 `Modeler`
 * 体积小一半以上（P0 实测 58 KiB vs 170 KiB gzip）。
 *
 * 三条硬约束：
 * 1. **lazy**：bpmn-js 不能静态进任何常驻 chunk（H31）。引擎与垫片都在 effect 里
 *    动态 import，外壳先渲染，引擎到了再挂载。
 * 2. **Chromium 81**：`structuredClone` / `Object.hasOwn` 由 `bpmnPolyfills.ts`
 *    先于引擎加载（P0 实测 `Canvas.prototype.viewbox()` 无 typeof 守卫）。
 * 3. **坏数据不白屏**：XML 不可渲染时给警告 + 允许下载原始 XML，正文始终在版本链里。
 *
 * SVG / PNG 刻意在浏览器侧出（`saveSVG()`）：服务端不渲染 BPMN（ADR 0212 边界 2），
 * 前端拿到的是与当前视图完全一致的画布，不必维护第二套渲染器。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Space, Tag, Tooltip } from 'antd'
import {
  CompressOutlined,
  DownloadOutlined,
  FileTextOutlined,
  PictureOutlined,
  ReloadOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons'

import { classifyBpmnFailure, ensureBpmnDiagram, type BpmnFailure } from './bpmnDocument'
import CanvasControls from './CanvasControls'
// 样式随本 chunk 加载：bpmn 官方 CSS 只被这里用（docs/DESIGN_SYSTEM.md §1.1）
import 'bpmn-js/dist/assets/diagram-js.css'
import 'bpmn-js/dist/assets/bpmn-js.css'
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css'
import './BpmnViewer.css'

/** 引擎最小接口（只声明用到的部分，避免把 bpmn-js 类型拖进所有消费方） */
interface BpmnViewerInstance {
  importXML: (xml: string) => Promise<{ warnings: unknown[] }>
  saveSVG: () => Promise<{ svg: string | undefined }>
  on: (event: string, handler: (event?: unknown) => void) => void
  get: (name: string) => unknown
  destroy: () => void
}

/** 引擎 `canvas` 服务的最小面（缩放真相的唯一来源，ADR 0230 D5 / I1） */
interface EngineCanvas {
  zoom: (level?: number | 'fit-viewport') => number
  viewbox: () => { scale: number }
}

/** 引擎 `zoomScroll` 服务：±1 是相对步进，只能用 `stepZoom(delta)` 表达 */
interface EngineZoomScroll {
  stepZoom: (delta: number) => void
}

export interface BpmnViewerProps {
  /** BPMN 2.0 XML 正文 */
  content: string
  /** 下载文件名用 */
  title?: string
  /** 是否允许下载（分享页可关掉） */
  allowDownload?: boolean
  /** 页面自定义 testid 前缀 */
  testIdPrefix?: string
}

/** 一句话摘要（与后端 `diagram_summary` 同口径）：流程数 / 协作数 */
export function summarizeDiagram(content: string): string {
  const processes = content.match(/<(?:\w+:)?process[\s>]/g)?.length ?? 0
  const collaborations = content.match(/<(?:\w+:)?collaboration[\s>]/g)?.length ?? 0
  const parts = [`${processes} 个流程`]
  if (collaborations > 0) parts.push(`${collaborations} 个协作（池 / 泳道）`)
  return parts.join(' · ')
}

/** 触发一次浏览器下载（Blob URL 走 <a download>，避免 data URL 的长度上限） */
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  // 交给下一轮事件循环回收：同步 revoke 在部分内核上会让下载失效
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** 文件名按下载内容消毒（与后端 `export_filename` 同一口径） */
/**
 * 安全适配视图（`zoom('fit-viewport')`）。
 *
 * 空画布 / 零包围盒时引擎算出的缩放是 `NaN` / `Infinity`，`SVGGraphicsElement.getScreenCTM()`
 * 的 `SVGMatrix.scale(f)` 会直接抛
 * 「Failed to execute 'scale' on 'SVGMatrix': The provided float value is non-finite」。
 * 这个异常若冒泡到 `importXML` 的 try 里，整篇文档会被误报成「无法渲染」——
 * 而正文其实是好的。因此适配只做「锦上添花」：失败就保持引擎默认视图，绝不改变状态。
 */
export function safeZoom(canvas: EngineCanvas | undefined, level: number | 'fit-viewport'): void {
  if (!canvas) return
  try {
    const scale = canvas.zoom(level)
    if (!Number.isFinite(scale) || scale <= 0) {
      // 非有限值说明图形包围盒为空（空画布 / 刚导入还没算布局）：退回 100%，视图仍可用
      canvas.zoom(1)
    }
  } catch {
    // 空画布 / 引擎未就绪 / SVGMatrix 拒绝非有限值：保持现状，绝不抛出
  }
}

/**
 * 相对步进缩放（放大 / 缩小按钮）。
 *
 * `canvas.zoom(n)` 的 n 是**绝对倍率**：传 ±1 会把画布设成 -100% / 100%，
 * 只有 `zoomScroll.stepZoom(±1)` 才是「在当前倍率上前进 / 后退一档」。
 */
export function safeStepZoom(zoomScroll: EngineZoomScroll | undefined, delta: number): void {
  if (!zoomScroll) return
  try {
    zoomScroll.stepZoom(delta)
  } catch {
    // 引擎未就绪 / 画布已销毁：保持现状，缩放失败不得打断阅读
  }
}

/** 适配视图的便捷入口（`safeZoom` 的 `fit-viewport` 特例） */
export function safeFitViewport(canvas: EngineCanvas | undefined): void {
  safeZoom(canvas, 'fit-viewport')
}

function safeName(title: string | undefined, fallback: string): string {
  const cleaned = (title ?? '').replace(/[\\/:*?"<>|]/g, '_').trim()
  return cleaned || fallback
}

export default function BpmnViewer({
  content,
  title,
  allowDownload = true,
  testIdPrefix = 'bpmn',
}: BpmnViewerProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const instanceRef = useRef<BpmnViewerInstance | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'invalid'>('loading')
  const [failure, setFailure] = useState<BpmnFailure | null>(null)
  /**
   * 缩放读数（百分比整数）。ADR 0230 D5：**退役**原来的「适应宽度 / 原始比例」CSS 两态，
   * 改读引擎 `canvas.viewbox().scale`——那是唯一真相（I1），不再有第二套倍率与滚轮打架。
   */
  const [zoomPercent, setZoomPercent] = useState(100)

  useEffect(() => {
    const container = canvasRef.current
    if (!container) return
    let disposed = false
    // 引擎异步到货时组件可能已被卸载（切换视图 / 路由），用这个标志避免往空容器里挂载
    setState('loading')
    setFailure(null)

    void (async () => {
      try {
        // 垫片必须在引擎之前执行：见文件头约束 2
        await import('./bpmnPolyfills')
        const { default: NavigatedViewer } = await import('bpmn-js/lib/NavigatedViewer')
        if (disposed) return
        const viewer = new NavigatedViewer({ container }) as unknown as BpmnViewerInstance
        instanceRef.current = viewer
        // 缩放读数随引擎变化（滚轮 / 按钮 / 适应画布都会发这个事件）
        viewer.on('canvas.viewbox.changed', () => {
          if (disposed) return
          const canvas = viewer.get('canvas') as EngineCanvas | undefined
          try {
            setZoomPercent(Math.round((canvas?.viewbox().scale ?? 1) * 100))
          } catch {
            // 销毁中的事件：忽略
          }
        })
        // 历史文档（早期空白模板）没有 BPMNDiagram：补空画布后再交给引擎
        await viewer.importXML(ensureBpmnDiagram(content))
        if (disposed) return
        // 先置 ready 再做视图适配：适配失败只影响「居中缩放」，不能让整篇文档被判成
        // 「无法渲染」（下面 safeFitViewport 内部已兜异常）。
        setState('ready')
        safeFitViewport(viewer.get('canvas') as EngineCanvas | undefined)
      } catch (err) {
        if (disposed) return
        // 分层失败：引擎本身没加载起来 vs XML 不可渲染。前者重试有意义，后者只能下载正文
        setFailure(classifyBpmnFailure(err))
        setState('invalid')
      }
    })()

    return () => {
      disposed = true
      instanceRef.current?.destroy()
      instanceRef.current = null
    }
  }, [content])

  const downloadXml = useCallback(() => {
    downloadBlob(new Blob([content], { type: 'application/xml;charset=utf-8' }), `${safeName(title, 'diagram')}.bpmn`)
  }, [content, title])

  const downloadSvg = useCallback(async () => {
    const viewer = instanceRef.current
    if (!viewer) return
    const { svg } = await viewer.saveSVG()
    if (!svg) return
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${safeName(title, 'diagram')}.svg`)
  }, [title])

  /**
   * PNG 走 canvas：`saveSVG()` 的出图是自包含的（形状 + 文本，图标是 path 不是字体），
   * 因此离屏画布能画出与预览一致的结果。失败时静默降级——SVG 按钮已经能给到矢量原图。
   */
  const downloadPng = useCallback(async () => {
    const viewer = instanceRef.current
    if (!viewer) return
    const { svg } = await viewer.saveSVG()
    if (!svg) return
    const image = new Image()
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('SVG 转 PNG 失败'))
      image.src = url
    }).finally(() => URL.revokeObjectURL(url))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, image.naturalWidth)
    canvas.height = Math.max(1, image.naturalHeight)
    canvas.getContext('2d')?.drawImage(image, 0, 0)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (blob) downloadBlob(blob, `${safeName(title, 'diagram')}.png`)
  }, [title])

  const handleZoom = useCallback((next: number | 'fit-viewport') => {
    const viewer = instanceRef.current
    if (!viewer) return
    // 与 safeFitViewport 同口径：缩放失败只影响视图，不得打断阅读
    if (next === 'fit-viewport') {
      safeZoom(viewer.get('canvas') as EngineCanvas | undefined, next)
      return
    }
    safeStepZoom(viewer.get('zoomScroll') as EngineZoomScroll | undefined, next)
  }, [])

  return (
    <div className="cn-bpmn-view" data-testid={`${testIdPrefix}-view`}>
      <div className="cn-bpmn-view-bar">
        <Space size={8} wrap>
          <Tag color="purple" data-testid={`${testIdPrefix}-badge`}>
            流程图
          </Tag>
          <span className="cn-bpmn-view-meta" data-testid={`${testIdPrefix}-meta`}>
            {state === 'loading' ? '正在加载…' : summarizeDiagram(content)}
          </span>
        </Space>
        {allowDownload && (
          <Space size={8}>
            <Tooltip title="下载 BPMN XML（可在 bpmn.io / Camunda 等外部工具打开）">
              <Button size="small" icon={<FileTextOutlined />} onClick={downloadXml} data-testid={`${testIdPrefix}-download-xml`}>
                XML
              </Button>
            </Tooltip>
            {state === 'ready' && (
              <>
                <Tooltip title="下载 SVG（与当前预览一致）">
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    onClick={() => void downloadSvg()}
                    data-testid={`${testIdPrefix}-download-svg`}
                  >
                    SVG
                  </Button>
                </Tooltip>
                <Tooltip title="下载 PNG（位图）">
                  <Button
                    size="small"
                    icon={<PictureOutlined />}
                    onClick={() => void downloadPng()}
                    data-testid={`${testIdPrefix}-download-png`}
                  >
                    PNG
                  </Button>
                </Tooltip>
              </>
            )}
          </Space>
        )}
      </div>

      {state === 'invalid' && failure && (
        <Alert
          type="warning"
          showIcon
          data-testid={`${testIdPrefix}-invalid`}
          title={failure.kind === 'engine' ? '流程图引擎加载失败' : '流程图无法渲染'}
          description={(
            <Space direction="vertical" size={4}>
              <span>
                {failure.kind === 'engine'
                  ? '引擎资源没有加载成功（网络问题或页面版本已更新）；重新加载页面即可。'
                  : `${failure.detail || 'BPMN XML 无法解析'}；正文里缺少图形信息（BPMNDiagram）或 XML 不可解析。`}
                正文仍完整保存在版本里，可下载 XML 后用外部工具打开。
              </span>
              {failure.kind === 'engine' && (
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  data-testid={`${testIdPrefix}-reload`}
                  onClick={() => window.location.reload()}
                >
                  重新加载
                </Button>
              )}
            </Space>
          )}
        />
      )}

      {/* 画布容器始终存在：引擎需要真实 DOM 才能初始化（loading / invalid 时隐藏而非卸载）。
          控制簇是兄弟节点——引擎会清空容器内容。 */}
      <div className="cn-bpmn-view-canvas-wrap">
        <div
          ref={canvasRef}
          className="cn-bpmn-view-canvas"
          data-testid={`${testIdPrefix}-canvas`}
          hidden={state !== 'ready'}
        />
        {state === 'ready' && (
          <CanvasControls
            testId={`${testIdPrefix}-controls`}
            groups={[
              // 只读态只有「视图」一行（与编辑器第 3 行同构，D17）
              [
                {
                  key: 'zoom-out',
                  label: '缩小（Ctrl + 滚轮）',
                  icon: <ZoomOutOutlined />,
                  testIdPrefix: `${testIdPrefix}-`,
                  onClick: () => handleZoom(-1),
                },
                {
                  key: 'zoom-readout',
                  label: '当前缩放',
                  readout: `${zoomPercent}%`,
                  testIdPrefix: `${testIdPrefix}-`,
                  onClick: () => {},
                },
                {
                  key: 'zoom-in',
                  label: '放大（Ctrl + 滚轮）',
                  icon: <ZoomInOutlined />,
                  testIdPrefix: `${testIdPrefix}-`,
                  onClick: () => handleZoom(1),
                },
                {
                  key: 'fit',
                  label: '适应画布（图形完整可见）',
                  icon: <CompressOutlined />,
                  testIdPrefix: `${testIdPrefix}-`,
                  onClick: () => handleZoom('fit-viewport'),
                },
              ],
            ]}
          />
        )}
      </div>
    </div>
  )
}
