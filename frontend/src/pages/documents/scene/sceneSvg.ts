/**
 * 场景 → 静态 SVG 的只读渲染（ADR 0203 P2a）。
 *
 * 为什么先做这一个：白板的**只读态**（查看、分享页、缩略图、PNG 导出）不需要
 * 交互引擎，只需要把元素画出来。用一份纯函数渲染器换来三个收益：
 *
 * 1. 只读链路零引擎依赖——引擎不可用 / 未加载时白板照样能看（D7 的 C 路线兜底）；
 * 2. 与引擎解耦——将来换引擎不影响查看态；
 * 3. 纯函数可进 `pure-tests`，覆盖率高、跑得快。
 *
 * 覆盖的元素类型是「只读态够用」的子集：矩形 / 椭圆 / 菱形 / 箭头 / 线 /
 * 自由绘制 / 文本。未知类型画成虚线占位框（不静默消失，用户能看出「这里有东西」）。
 *
 * 安全：文本一律经 `escapeXml` 转义；输出只含白名单标签与属性，可作为
 * `<img>` 的 Blob URL 渲染（img 上下文不执行脚本，D15 双保险）。
 * `sceneSvgDataUrl` 仅供小体积场景（内置模板预览）使用；含内嵌图片的正文必须走 Blob。
 */

import { parseScene, type SceneElement, type SceneFile } from './sceneModel'

/** 只读渲染的默认视图尺寸（元素超出时按边界自动扩张） */
export const SCENE_VIEW_PADDING = 24
export const SCENE_DEFAULT_WIDTH = 960
export const SCENE_DEFAULT_HEIGHT = 600

export interface SceneSvgOptions {
  /** 固定画布宽度（像素）；缺省按内容边界计算 */
  width?: number
  /** 固定画布高度（像素）；缺省按内容边界计算 */
  height?: number
  /** 背景色（缺省用 appState.viewBackgroundColor，再缺省透明） */
  background?: string
  /** 是否在无法渲染时返回占位说明（缺省 true） */
  fallback?: boolean
  /** 深色底时反转元素明度（黑线 → 浅色，浅色填充 → 深色）；缺省按背景亮度自动判断 */
  invertColors?: boolean
}

const FONT_STACK = "'Helvetica Neue', Helvetica, Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif"
const DEFAULT_STROKE = '#1e1e1e'
const DEFAULT_TEXT = '#1e1e1e'
const PLACEHOLDER_STROKE = '#9aa4b2'

/** XML 文本转义：所有用户可控文本必经此处（防注入） */
export function escapeXml(value: string): string {
  // XML 1.0 禁止 C0 控制字符（\t / \n / \r 除外）与孤立代理项。留着它们会让整份
  // SVG 解析失败 —— 浏览器只显示裂图，且只在文本里恰好有这类字符时出现（粘贴自
  // Office / 网页时常见），表现为「有时预览不出来」。
  let cleaned = ''
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp === 0x9 || cp === 0xa || cp === 0xd) {
      cleaned += ch
    } else if (cp < 0x20 || cp === 0xfffe || cp === 0xffff) {
      // C0 控制字符 / XML 非字符：直接丢弃
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      cleaned += '\uFFFD' // for..of 把孤立代理项当作单码点字符
    } else {
      cleaned += ch
    }
  }
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** 内嵌图片白名单：只收 base64 位图，SVG 可携带脚本 */
const FILE_DATA_URL = /^data:image\/(?:png|jpeg|gif|webp);base64,/i

/** 画布尺寸上限：超大坐标（元素被拖到很远）会让浏览器拒绝解码整张 SVG */
const MAX_SVG_DIMENSION = 8192

function renderImage(element: SceneElement, files?: Record<string, SceneFile>): string | null {
  const fileId = String(element.fileId ?? '')
  const dataURL = fileId ? files?.[fileId]?.dataURL : undefined
  if (typeof dataURL !== 'string' || !FILE_DATA_URL.test(dataURL)) return null
  const x = num(element.x)
  const y = num(element.y)
  const w = Math.max(num(element.width), 1)
  const h = Math.max(num(element.height), 1)
  const angle = num(element.angle)
  const rotate = angle ? ` transform="rotate(${(angle * 180) / Math.PI} ${x + w / 2} ${y + h / 2})"` : ''
  return `<image href="${escapeXml(dataURL)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"${rotate} />`
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

function zoomValue(appState: unknown): number {
  const zoom = (appState as { zoom?: unknown } | undefined)?.zoom
  if (typeof zoom === 'number') return zoom > 0 ? zoom : 1
  const value = (zoom as { value?: unknown } | undefined)?.value
  const n = num(value, 1)
  return n > 0 ? n : 1
}

/** 元素的可视边界（矩形 / 椭圆 / 菱形 / 线 / 文本框统一按 bbox 近似） */
function boundsOf(element: SceneElement): { x: number; y: number; w: number; h: number } {
  const x = num(element.x)
  const y = num(element.y)
  let w = num(element.width)
  let h = num(element.height)

  // 线 / 箭头 / 自由绘制：points 是相对首点的偏移，需要自己算包围盒
  if (Array.isArray(element.points) && element.points.length > 0) {
    const xs = element.points.map(p => num(p[0]))
    const ys = element.points.map(p => num(p[1]))
    const minX = Math.min(...xs, 0)
    const maxX = Math.max(...xs, 0)
    const minY = Math.min(...ys, 0)
    const maxY = Math.max(...ys, 0)
    return { x: x + minX, y: y + minY, w: Math.max(maxX - minX, 1), h: Math.max(maxY - minY, 1) }
  }

  if (element.type === 'text') {
    // 文本框宽度可能为 0（自动宽度）：按字符数估一个下限，避免全挤在一点
    const text = String(element.text ?? '')
    const fontSize = num((element as { fontSize?: unknown }).fontSize, 20)
    if (!w) w = Math.max(text.length * fontSize * 0.6, fontSize)
    if (!h) h = fontSize * 1.35 * Math.max(text.split('\n').length, 1)
  }
  return { x, y, w: Math.max(w, 1), h: Math.max(h, 1) }
}

function contentBounds(elements: SceneElement[]) {
  if (elements.length === 0) {
    return { minX: 0, minY: 0, maxX: SCENE_DEFAULT_WIDTH, maxY: SCENE_DEFAULT_HEIGHT }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const element of elements) {
    if (element.type === 'delete') continue // 已删除元素的墓碑不参与边界
    const b = boundsOf(element)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.w)
    maxY = Math.max(maxY, b.y + b.h)
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: SCENE_DEFAULT_WIDTH, maxY: SCENE_DEFAULT_HEIGHT }
  }
  return { minX, minY, maxX, maxY }
}

/** 元素 → SVG 片段（未知类型给占位框，不静默消失） */

/** 解析常见颜色写法（#rgb / #rrggbb / rgb() / rgba()）；无法解析返回 null */
function parseColor(value: string): [number, number, number] | null {
  const text = value.trim().toLowerCase()
  if (!text || text === 'transparent' || text === 'none' || text.startsWith('url(')) return null
  if (text === 'black') return [0, 0, 0]
  if (text === 'white') return [255, 255, 255]
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)
  if (hex) {
    const raw = hex[1]
    const full = raw.length === 3 ? raw.split('').map(ch => ch + ch).join('') : raw
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
  }
  const rgb = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return null
}

function luminance([r, g, b]: [number, number, number]): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

/** 只翻转 HSL 的明度（保留色相 / 饱和度），避免纯 RGB 反相把蓝色变黄色 */
function invertColor(value: string): string {
  const rgb = parseColor(value)
  if (!rgb) return value
  const [r, g, b] = rgb.map(channel => channel / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) {
    const v = Math.round((1 - l) * 255)
    return `#${v.toString(16).padStart(2, '0').repeat(3)}`
  }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const hue = (() => {
    if (max === r) return ((g - b) / d + (g < b ? 6 : 0)) / 6
    if (max === g) return ((b - r) / d + 2) / 6
    return ((r - g) / d + 4) / 6
  })()
  const target = 1 - l
  const q = target < 0.5 ? target * (1 + s) : target + s - target * s
  const p = 2 * target - q
  const channel = (t: number) => {
    let v = t
    if (v < 0) v += 1
    if (v > 1) v -= 1
    if (v < 1 / 6) return p + (q - p) * 6 * v
    if (v < 1 / 2) return q
    if (v < 2 / 3) return p + (q - p) * (2 / 3 - v) * 6
    return p
  }
  const to = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')
  return `#${to(channel(hue + 1 / 3))}${to(channel(hue))}${to(channel(hue - 1 / 3))}`
}

/** 背景是否偏暗（决定是否自动反色） */
function isDarkBackground(value: string): boolean {
  const rgb = parseColor(value)
  return rgb ? luminance(rgb) < 0.45 : false
}

function renderElement(element: SceneElement, files?: Record<string, SceneFile>, invert = false): string {
  const rawStroke = String(element.strokeColor ?? DEFAULT_STROKE) || DEFAULT_STROKE
  const rawFill = String(element.backgroundColor ?? 'transparent') || 'transparent'
  const stroke = invert ? invertColor(rawStroke) : rawStroke
  const fill = invert ? invertColor(rawFill) : rawFill
  const strokeWidth = Math.max(num(element.strokeWidth, 2), 0.5)
  const opacity = clamp01(num(element.opacity, 100) / 100)
  // 形状：描边 + 填充 + 透明度
  const common = `stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" fill="${escapeXml(fill)}" opacity="${opacity}"`
  // 线 / 箭头 / 自由绘制：不能带 fill（否则与模板里的 fill="none" 重复，整份 SVG
  // 变成非法 XML，查看态直接裂图；2026-12-12 定位到含箭头的白板必现）
  const strokeOnly = `stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" opacity="${opacity}"`

  const x = num(element.x)
  const y = num(element.y)
  const w = num(element.width)
  const h = num(element.height)

  switch (element.type) {
    case 'rectangle':
      return `<rect x="${x}" y="${y}" width="${Math.max(w, 0)}" height="${Math.max(h, 0)}" rx="8" ${common} />`
    case 'ellipse':
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(w / 2, 0)}" ry="${Math.max(h / 2, 0)}" ${common} />`
    case 'diamond': {
      const cx = x + w / 2
      const cy = y + h / 2
      const points = `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`
      return `<polygon points="${points}" ${common} />`
    }
    case 'arrow':
    case 'line': {
      const points = Array.isArray(element.points) && element.points.length > 0 ? element.points : [[0, 0], [w, h]]
      const d = points
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x + num(p[0])} ${y + num(p[1])}`)
        .join(' ')
      const marker = element.type === 'arrow' ? ' marker-end="url(#cn-scene-arrow)"' : ''
      return `<path d="${d}" fill="none" ${strokeOnly}${marker} />`
    }
    case 'freedraw': {
      const points = Array.isArray(element.points) ? element.points : []
      if (points.length === 0) return ''
      const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x + num(p[0])} ${y + num(p[1])}`).join(' ')
      return `<path d="${d}" fill="none" ${strokeOnly} stroke-linecap="round" stroke-linejoin="round" />`
    }
    case 'text': {
      const text = String(element.text ?? '')
      if (!text) return ''
      const fontSize = num((element as { fontSize?: unknown }).fontSize, 20)
      const anchorX = x + num((element as { textAlign?: unknown }) && 0, 0)
      const lines = text.split('\n')
      const lineHeight = fontSize * 1.25
      const tspans = lines
        .map((line, i) => `<tspan x="${anchorX}" y="${y + fontSize * 0.95 + i * lineHeight}">${escapeXml(line)}</tspan>`)
        .join('')
      return (
        `<text font-family="${FONT_STACK}" font-size="${fontSize}" fill="${escapeXml(
          invert ? invertColor(String(element.strokeColor ?? DEFAULT_TEXT) || DEFAULT_TEXT) : String(element.strokeColor ?? DEFAULT_TEXT) || DEFAULT_TEXT,
        )}" opacity="${opacity}">${tspans}</text>`
      )
    }
    case 'image': {
      const image = renderImage(element, files)
      // 文件缺失（旧数据 / 超限被丢弃）：画占位框，不静默消失
      return image ?? `<rect x="${x}" y="${y}" width="${Math.max(w, 12)}" height="${Math.max(h, 12)}" rx="4" fill="none" stroke="${PLACEHOLDER_STROKE}" stroke-width="1" stroke-dasharray="4 4" />`
    }
    case 'delete':
      return '' // 墓碑，不渲染
    case 'group':
      // 分组本身不画，子元素由 iterSceneElements 展开后单独渲染
      return ''
    default:
      // 未知类型：占位框（虚线）+ 类型名，避免元素「凭空消失」
      return (
        `<rect x="${x}" y="${y}" width="${Math.max(w, 12)}" height="${Math.max(h, 12)}" rx="4" ` +
        `fill="none" stroke="${PLACEHOLDER_STROKE}" stroke-width="1" stroke-dasharray="4 4" />` +
        `<text x="${x + 4}" y="${y + 14}" font-family="${FONT_STACK}" font-size="12" ` +
        `fill="${PLACEHOLDER_STROKE}">${escapeXml(String(element.type ?? 'unknown'))}</text>`
      )
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * 把场景 JSON 渲染为一份自包含 SVG 字符串。
 *
 * 解析失败 / 空场景：`fallback` 为 true 时返回一段说明文字（供导出 / 分享页
 * 有内容可看），否则返回空串。
 */
export function renderSceneSvg(content: string, options: SceneSvgOptions = {}): string {
  const result = parseScene(content)
  const appState = result.ok ? result.payload.appState : undefined
  const elements = result.ok ? result.elements : []

  if (!result.ok && options.fallback === false) return ''

  const bounds = contentBounds(elements)
  const padding = SCENE_VIEW_PADDING
  const rawWidth = Math.max(bounds.maxX - bounds.minX + padding * 2, 320)
  const rawHeight = Math.max(bounds.maxY - bounds.minY + padding * 2, 200)
  // 元素被拖到极远时边界会到百万级，浏览器会拒绝解码这么大的 SVG（裂图）。
  // 等比缩到 MAX_SVG_DIMENSION 内，正常场景 fit === 1，输出不变。
  const fit = Math.min(1, MAX_SVG_DIMENSION / rawWidth, MAX_SVG_DIMENSION / rawHeight)
  const width = options.width ?? Math.max(Math.round(rawWidth * fit), 320)
  const height = options.height ?? Math.max(Math.round(rawHeight * fit), 200)
  const background = options.background ?? String(appState?.viewBackgroundColor ?? 'transparent')

  // 视口平移：把内容边界搬进画布（只读态不需要引擎的 zoom，但 appState.zoom 仍要认）
  const zoom = zoomValue(appState)
  const scrollX = num(appState?.scrollX)
  const scrollY = num(appState?.scrollY)
  const translateX = padding - bounds.minX * zoom - scrollX
  const translateY = padding - bounds.minY * zoom - scrollY

  const files = result.ok ? result.payload.files : undefined
  const invert = options.invertColors ?? isDarkBackground(background)
  const body = elements.map(element => renderElement(element, files, invert)).filter(Boolean).join('\n  ')
  const bodyOrPlaceholder = result.ok
    ? body || ''
    : `<text x="${padding}" y="${padding + 20}" font-family="${FONT_STACK}" font-size="14" fill="${PLACEHOLDER_STROKE}">场景数据无法解析（${escapeXml(
        result.code,
      )}）</text>`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '  <defs>',
    '    <marker id="cn-scene-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">',
    '      <path d="M0 0 L10 5 L0 10 z" fill="context-stroke" />',
    '    </marker>',
    '  </defs>',
    background && background !== 'transparent'
      ? `  <rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml(background)}" />`
      : '',
    ...(fit < 1 ? [`  <g transform="scale(${fit})">`] : []),
    `  <g transform="translate(${translateX} ${translateY}) scale(${zoom})">`,
    bodyOrPlaceholder ? `  ${bodyOrPlaceholder}` : '',
    '  </g>',
    ...(fit < 1 ? ['  </g>'] : []),
    '</svg>',
  ]
    .filter(Boolean)
    .join('\n')
}

/** 场景 → data URL（`<img>` 渲染用；img 上下文不执行脚本，D15） */
export function sceneSvgDataUrl(content: string, options: SceneSvgOptions = {}): string {
  const svg = renderSceneSvg(content, options)
  if (!svg) return ''
  // encodeURIComponent 比 base64 更省事，且不依赖 btoa 的 latin1 限制（中文安全）
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** 场景概览：元素数 / 文本卡片数（列表页与只读页头用，不渲染） */
export function sceneSummary(content: string): { elements: number; texts: number } {
  const result = parseScene(content)
  if (!result.ok) return { elements: 0, texts: 0 }
  return {
    elements: result.elements.filter(e => e.type !== 'delete').length,
    texts: result.elements.filter(e => e.type === 'text').length,
  }
}

export type { SceneElement }
