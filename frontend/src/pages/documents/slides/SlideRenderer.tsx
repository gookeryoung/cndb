/**
 * 演示文稿渲染器（ADR 0254 C1 / I2）——把 `SlideLayoutTree` 画成 SVG.
 *
 * 三条口径：
 *
 * 1. **只认布局树**：几何、字号、颜色全部来自 `slidesLayout.ts`（H119 唯一来源），
 *    本组件不测量、不避让、不重算（否则预览与导出必然漂移）。
 * 2. **无脚本注入面**：只用 SVG 图元与 `<text>`，`payload` 里的文本一律当纯文本渲染
 *    （C2：block 不含 raw HTML，这里也绝不用 `dangerouslySetInnerHTML`）。
 * 3. **缩放归外层**：组件铺满 1280×720 的 viewBox，由宿主用容器宽度缩放（放映 / 编辑 /
 *    分享页各自决定倍率），内部不做响应式重排——重排会让导出与预览不一致。
 */
import { useMemo } from 'react'

import type { LayoutElement, SlideLayoutTree } from './slidesLayout'

export interface SlideRendererProps {
  tree: SlideLayoutTree
  /** 页序号（0 基） */
  index: number
  /** 额外 class（用于容器尺寸 / 打印） */
  className?: string
  testId?: string
}

const FONT_FAMILY = "'Inter Variable', 'Inter', system-ui, 'Noto Sans SC', sans-serif"

/** 按估算宽度切行（与 PDF 出口同一估算口径，保证换行位置一致） */
function wrap(text: string, fontSize: number, maxWidth: number): string[] {
  if (!text) return []
  const lines: string[] = []
  let current = ''
  let width = 0
  for (const ch of text) {
    const w = fontSize * ((ch.codePointAt(0) ?? 0) > 0x2e7f ? 1 : 0.55)
    if (width + w > maxWidth && current) {
      lines.push(current)
      current = ''
      width = 0
    }
    current += ch
    width += w
  }
  if (current) lines.push(current)
  return lines
}

function textOf(element: LayoutElement): string {
  const payload = element.payload
  if (typeof payload === 'string') return payload
  if (!payload || typeof payload !== 'object') return ''
  const record = payload as Record<string, unknown>
  if (element.kind === 'kpi') {
    const value = String(record.value ?? '')
    const label = String(record.label ?? '')
    return `${value} ${label}`.trim()
  }
  if (element.kind === 'quote') return String(record.quote ?? '')
  if (element.kind === 'code') return String(record.code ?? '')
  return String(record.text ?? '')
}

function bulletsOf(element: LayoutElement): string[] {
  const payload = element.payload
  if (!payload || typeof payload !== 'object') return []
  const items = (payload as Record<string, unknown>).items
  return Array.isArray(items) ? items.map(item => String(item)) : []
}

function alignAnchor(align: LayoutElement['align']): 'start' | 'middle' | 'end' {
  if (align === 'center') return 'middle'
  if (align === 'right') return 'end'
  return 'start'
}

function textX(element: LayoutElement): number {
  if (element.align === 'center') return element.frame.x + element.frame.w / 2
  if (element.align === 'right') return element.frame.x + element.frame.w
  return element.frame.x
}

/** 多行文本 → `<text>` + `<tspan>`（行高取自布局树，不再计算） */
function TextLines({ element, text }: { element: LayoutElement; text: string }) {
  const lines = wrap(text, element.fontSize, element.frame.w)
  return (
    <text
      x={textX(element)}
      y={element.frame.y + element.fontSize}
      fill={element.color}
      fontSize={element.fontSize}
      fontFamily={FONT_FAMILY}
      textAnchor={alignAnchor(element.align)}
      dominantBaseline="auto"
    >
      {lines.map((line, index) => (
        <tspan key={index} x={textX(element)} dy={index === 0 ? 0 : element.fontSize * element.lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  )
}

function ElementShape({ element, theme }: { element: LayoutElement; theme: SlideLayoutTree['theme'] }) {
  const { frame } = element
  if (element.kind === 'text' || element.kind === 'code') {
    return <TextLines element={element} text={textOf(element)} />
  }
  if (element.kind === 'kpi') {
    const payload = (element.payload ?? {}) as Record<string, unknown>
    return (
      <g>
        <text
          x={frame.x}
          y={frame.y + element.fontSize}
          fill={element.color}
          fontSize={element.fontSize}
          fontFamily={FONT_FAMILY}
          fontWeight={600}
        >
          {String(payload.value ?? '')}
        </text>
        <text
          x={frame.x}
          y={frame.y + element.fontSize + element.fontSize * 1.4}
          fill={theme.colors.muted}
          fontSize={Math.round(element.fontSize * 0.45)}
          fontFamily={FONT_FAMILY}
        >
          {String(payload.label ?? '')}
        </text>
      </g>
    )
  }
  if (element.kind === 'quote') {
    return (
      <g>
        <rect
          x={frame.x}
          y={frame.y}
          width={4}
          height={frame.h}
          fill={theme.colors.brand}
          rx={2}
        />
        <TextLines element={{ ...element, frame: { ...frame, x: frame.x + 16, w: frame.w - 16 } }} text={textOf(element)} />
      </g>
    )
  }
  if (element.kind === 'bullets') {
    const items = bulletsOf(element)
    const lineH = element.fontSize * element.lineHeight
    return (
      <g>
        {items.map((item, index) => {
          const y = frame.y + element.fontSize + index * lineH
          if (y > frame.y + frame.h) return null
          return (
            <g key={index}>
              <circle cx={frame.x + 6} cy={y - element.fontSize * 0.35} r={4} fill={theme.colors.brand} />
              <text
                x={frame.x + 20}
                y={y}
                fill={element.color}
                fontSize={element.fontSize}
                fontFamily={FONT_FAMILY}
              >
                {item}
              </text>
            </g>
          )
        })}
      </g>
    )
  }
  // image / table / chart：占位框 + 说明（P0 不内嵌字节；不静默丢内容）
  return (
    <g>
      <rect
        x={frame.x}
        y={frame.y}
        width={frame.w}
        height={frame.h}
        fill={theme.colors.surfaceAlt}
        stroke={theme.colors.border}
        strokeDasharray="6 6"
        rx={8}
      />
      <text
        x={frame.x + frame.w / 2}
        y={frame.y + frame.h / 2}
        fill={theme.colors.muted}
        fontSize={16}
        fontFamily={FONT_FAMILY}
        textAnchor="middle"
      >
        {element.kind === 'image' ? '图片' : element.kind === 'table' ? '表格快照' : '图表快照'}
      </text>
    </g>
  )
}

export default function SlideRenderer({ tree, index, className, testId = 'slide-renderer' }: SlideRendererProps) {
  const page = tree.slides[index]
  const { w, h } = tree.size
  const elements = useMemo(() => page?.elements ?? [], [page])

  if (!page) {
    return <div data-testid={`${testId}-empty`}>没有这一页</div>
  }

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width="100%"
      height="100%"
      role="img"
      aria-label={`第 ${index + 1} 页（${page.layout}）`}
      className={className}
      data-testid={testId}
      style={{ display: 'block', background: page.background }}
      preserveAspectRatio="xMidYMid meet"
    >
      <rect x={0} y={0} width={w} height={h} fill={page.background} />
      {elements.map(element => (
        <g key={element.blockId} data-testid="slide-element" data-kind={element.kind}>
          <ElementShape element={element} theme={tree.theme} />
        </g>
      ))}
    </svg>
  )
}
