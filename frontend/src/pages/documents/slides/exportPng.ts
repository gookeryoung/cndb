/**
 * 演示文稿 PNG 逐页快照（ADR 0254 C6 / D6）.
 *
 * **为什么在前端**：服务端没有 DOM，做无头渲染等于再造一套 SVG→位图管线；而页面上
 * 已经有 `SlideRenderer` 渲染出的真实 SVG，直接快照就是「所见即所得」。因此
 * `pptx` / `pdf` 走服务端（几何已由 `slidesLayout.ts` 定好），`png` 在浏览器里生成。
 *
 * 三条口径：
 * 1. **零新依赖**：`html2canvas-pro` / `jsPDF` 均已在依赖内，且**点击导出时才动态
 *    import**（H31 / H96：不得进文档页主 chunk）；
 * 2. **逐页一图**：每页渲染一次、等比放大到固定宽度，打包成一个 zip
 *    （`slides-01.png` …），不拼长图（长图在放映 / 印刷里都没法用）；
 * 3. **Chrome 81 垫片**：`html2canvas-pro` 无条件 `new Intl.Segmenter`，
 *    旧内核必须先补 `@formatjs/intl-segmenter`（与既有 PDF 导出一致）。
 */
import '@/compat/polyfills'

/** 单页输出宽度（px）：1280 设计宽度的 2 倍，兼顾清晰度与体积 */
export const PAGE_RENDER_WIDTH = 2560
/** 单页最长边上限：避免超出浏览器画布限制 */
export const MAX_CANVAS_SIDE = 16_384
/** 打包时每页文件名（1 基、两位序号） */
export function pageFileName(index: number): string {
  return `slides-${String(index + 1).padStart(2, '0')}.png`
}

/** Chrome 81 没有 Intl.Segmenter（Chrome 87+），html2canvas-pro 会无条件构造它. */
export async function ensureIntlSegmenter(): Promise<void> {
  const hasSegmenter =
    typeof Intl !== 'undefined' &&
    typeof (Intl as unknown as Record<string, unknown>).Segmenter === 'function'
  if (hasSegmenter) return
  await import('@formatjs/intl-segmenter/polyfill.js')
}

export interface RenderPagePngOptions {
  /** 目标元素（应包含一页的 SVG） */
  element: HTMLElement
  /** 背景色（SVG 自带底色，透明容器需要兜底） */
  background?: string
  /** 输出宽度（px），默认 `PAGE_RENDER_WIDTH` */
  width?: number
}

/**
 * 单个元素 → PNG Blob.
 *
 * 先按 1:1 快照目标元素（它内部是自适应 SVG），再在 canvas 上等比放大到目标宽度，
 * 这样既保住矢量清晰度又不依赖 SSR。
 */
export async function renderElementPng(options: RenderPagePngOptions): Promise<Blob> {
  await ensureIntlSegmenter()
  const { default: html2canvas } = await import('html2canvas-pro')
  const { element, background = '#FFFFFF', width = PAGE_RENDER_WIDTH } = options

  const rect = element.getBoundingClientRect()
  const baseWidth = Math.max(1, Math.round(rect.width || 1280))
  const baseHeight = Math.max(1, Math.round(rect.height || Math.round((baseWidth * 9) / 16)))
  const scale = Math.min(width / baseWidth, MAX_CANVAS_SIDE / Math.max(baseWidth, baseHeight))

  const canvas = await html2canvas(element, {
    backgroundColor: background,
    scale: Math.max(1, scale),
    // 演示页是固定设计空间，不需要跟随滚动
    scrollX: 0,
    scrollY: 0,
    useCORS: true,
    logging: false,
  })
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('页面快照生成失败')
  return blob
}

/** 一页快照的产物：文件名 + PNG 字节（打包由服务端用标准库 zip 完成，零新依赖） */
export interface PageSnapshot {
  name: string
  blob: Blob
}

/**
 * 逐页快照（不打包）.
 *
 * **不在浏览器里 zip**：`jszip` / `fflate` 都不在依赖内，而 H122 禁止为此新增依赖；
 * 服务端用标准库 `zipfile` 打包既零依赖又能复用既有下载响应（一次请求拿一个 zip）。
 *
 * 调用方负责在导出期间把「当前页」切到每一页（受控组件），本函数只按顺序快照。
 * 任何一页失败都抛错——PNG 导出的价值就是「每一页都在」，静默少页比失败更糟。
 */
export async function snapshotPages(
  pages: Array<{ element: HTMLElement; background?: string }>,
): Promise<PageSnapshot[]> {
  const shots: PageSnapshot[] = []
  for (let index = 0; index < pages.length; index += 1) {
    const blob = await renderElementPng({
      element: pages[index].element,
      background: pages[index].background,
    })
    shots.push({ name: pageFileName(index), blob })
  }
  return shots
}
