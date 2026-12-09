/**
 * 流程图字号渲染层（ADR 0251 P1）——把 `cn:fontSize` / `cn:labelFontSize` 接进引擎.
 *
 * 为什么是「替换两个服务」而不是我们自己画标签：标签由 `BpmnRenderer` 内部的闭包
 * `renderLabel()` 产出（`bpmn-js/lib/draw/BpmnRenderer.js`），它是模块内部函数、
 * **不可覆写**；而换行是 `TextRenderer` 用 `measureText` 按字号算出来的（`diagram-js/lib/util/Text.js`），
 * 所以**只有让 `textRenderer` 知道字号**才能既改字号又重算换行（纯 CSS 覆盖不改换行，
 * 且导出 SVG 与屏幕不一致，ADR 0251 D1 / D3）。
 *
 * 两个覆盖点：
 * 1. `textRenderer`：包装引擎实现。文档级字号改的是**同一份 style 对象**
 *    （引擎 `TextUtil` 持有它的引用，改值即影响后续测量与换行）；元素级字号靠
 *    `withElementFontSize()` 的同步上下文叠加到 `options.style`。
 * 2. `bpmnRenderer`：在既有实例上覆写 `drawShape` / `drawConnection`，绘制前后
 *    设置「当前元素」上下文（绘制是同步的，所以上下文只需进出成对）。
 *
 * 只读视图（`NavigatedViewer`）装同一份模块：三端字号一致靠的是**同一个解析入口**，
 * 不是三份实现。
 */
import BpmnRenderer from 'bpmn-js/lib/draw/BpmnRenderer'
import BpmnTextRenderer from 'bpmn-js/lib/draw/TextRenderer'

import { DEFAULT_LABEL_FONT_SIZE, readElementFontSize, type LabelFontElement } from './bpmnLabelFont'

/** 文字样式（引擎只用到这几个字段，其余原样透传） */
export interface LabelTextStyle {
  fontSize?: number | string
  fontFamily?: string
  fontWeight?: string | number
  lineHeight?: number
  [key: string]: unknown
}

/** `TextRenderer.createText` / `getDimensions` 的入参（只关心 `style`） */
export interface LabelTextOptions {
  style?: LabelTextStyle
  [key: string]: unknown
}

/** 引擎 `TextRenderer` 的最小面（测试可替换成桩，生产由引擎实现） */
export interface LabelTextRendererBase {
  createText: (text: string, options?: LabelTextOptions) => unknown
  getDimensions: (text: string, options?: LabelTextOptions) => { width: number; height: number }
  getDefaultStyle: () => LabelTextStyle
  getExternalStyle: () => LabelTextStyle
  getExternalLabelBounds?: (bounds: unknown, text: string) => unknown
  getTextAnnotationBounds?: (bounds: unknown, text: string) => unknown
}

/** 包装后的控件面：引擎其余消费者（标签编辑器 / 导入器）继续按原接口调用 */
export interface LabelAwareTextRenderer extends LabelTextRendererBase {
  getDocumentFontSize: () => number
  setDocumentFontSize: (size: number) => void
  /** 在同步绘制期间临时套用元素级字号；`null` = 不覆盖 */
  withElementFontSize: <T>(size: number | null, fn: () => T) => T
}

/**
 * 包装 `TextRenderer`（ADR 0251 D4）。
 *
 * `base` 只在单测里替换成桩：jsdom 没有 canvas `measureText`，真实现拿不到尺寸。
 */
export function createLabelTextRenderer(
  base: LabelTextRendererBase,
  initialDocumentFontSize: number = DEFAULT_LABEL_FONT_SIZE,
): LabelAwareTextRenderer {
  const defaultStyle = base.getDefaultStyle()
  const externalStyle = base.getExternalStyle()
  let documentFontSize = initialDocumentFontSize
  let elementFontSize: number | null = null

  const applyDocumentFontSize = (size: number) => {
    documentFontSize = size
    // 改的是**同一份对象**：引擎 TextUtil 持引用，改值即影响后续 measureText / 换行
    defaultStyle.fontSize = size
    // 外部标签（事件 / 文本注释 / 连线标签）与正文同一个字号：
    // 保留引擎的「小 1」会让同一份文档出现两种字号，e2e 验收口径是「其它标签 18」
    externalStyle.fontSize = size
  }

  const withOverride = (options?: LabelTextOptions): LabelTextOptions | undefined => {
    if (elementFontSize === null) return options
    return { ...(options ?? {}), style: { ...(options?.style ?? {}), fontSize: elementFontSize } }
  }

  const renderer: LabelAwareTextRenderer = {
    createText: (text, options) => base.createText(text, withOverride(options)),
    getDimensions: (text, options) => base.getDimensions(text, withOverride(options)),
    getDefaultStyle: () => defaultStyle,
    getExternalStyle: () => externalStyle,
    getDocumentFontSize: () => documentFontSize,
    setDocumentFontSize: applyDocumentFontSize,
    withElementFontSize: (size, fn) => {
      const previous = elementFontSize
      elementFontSize = size
      try {
        return fn()
      } finally {
        elementFontSize = previous
      }
    },
  }
  // 外部标签框的测量也走同一份 style，直接委派（存在才转，避免要求桩实现全接口）
  if (base.getExternalLabelBounds) renderer.getExternalLabelBounds = base.getExternalLabelBounds.bind(base)
  if (base.getTextAnnotationBounds) renderer.getTextAnnotationBounds = base.getTextAnnotationBounds.bind(base)

  applyDocumentFontSize(initialDocumentFontSize)
  return renderer
}

type DrawFn = (parentGfx: unknown, element: unknown, attrs?: unknown) => unknown

/**
 * 在既有 `BpmnRenderer` 实例上覆写 `drawShape` / `drawConnection`（ADR 0251 D3）。
 *
 * 上下文只在同步绘制期间存在：`withElementFontSize` 用 try/finally 保证异常也不残留，
 * 否则上一次的选中元素字号会泄漏到后续所有元素。
 */
export function decorateBpmnRenderer(
  renderer: Record<string, unknown>,
  textRenderer: LabelAwareTextRenderer,
): void {
  const drawShape = renderer.drawShape as DrawFn | undefined
  const drawConnection = renderer.drawConnection as DrawFn | undefined
  if (typeof drawShape !== 'function' || typeof drawConnection !== 'function') {
    throw new Error('bpmnLabelRenderer: 引擎 bpmnRenderer 缺少 drawShape / drawConnection')
  }
  if (typeof textRenderer?.withElementFontSize !== 'function') {
    throw new Error('bpmnLabelRenderer: textRenderer 不是字号渲染器（模块接线顺序错误）')
  }

  const withElementFontSize = (element: unknown, draw: () => unknown) => {
    const own = readElementFontSize(element as LabelFontElement)
    return own === null ? draw() : textRenderer.withElementFontSize(own, draw)
  }

  renderer.drawShape = function (this: unknown, parentGfx: unknown, shape: unknown, attrs?: unknown) {
    return withElementFontSize(shape, () => drawShape.call(this, parentGfx, shape, attrs))
  }
  renderer.drawConnection = function (this: unknown, parentGfx: unknown, element: unknown, attrs?: unknown) {
    return withElementFontSize(element, () => drawConnection.call(this, parentGfx, element, attrs))
  }
}

/** 可注入的构造器面（didi 用 `new` 调，返回对象即替换实例） */
type InjectableClass = ((...args: unknown[]) => unknown) & { $inject?: string[] }

/** `textRenderer` 服务：`$inject` 与引擎一致（`config.textRenderer`），保证配置口径不变 */
function LabelTextRendererFactory(this: unknown, config?: unknown): LabelAwareTextRenderer {
  const base = new BpmnTextRenderer(config as never) as unknown as LabelTextRendererBase
  return createLabelTextRenderer(base)
}
;(LabelTextRendererFactory as InjectableClass).$inject = ['config.textRenderer']

/** `bpmnRenderer` 服务：构造引擎原实现后覆写两个绘制入口 */
function LabelAwareRendererFactory(this: unknown, ...args: unknown[]): unknown {
  const Renderer = BpmnRenderer as unknown as new (...init: unknown[]) => Record<string, unknown>
  const renderer = new Renderer(...args)
  decorateBpmnRenderer(renderer, args[5] as LabelAwareTextRenderer)
  return renderer
}
;(LabelAwareRendererFactory as InjectableClass).$inject = (BpmnRenderer as unknown as InjectableClass).$inject

/**
 * 挂进 `new Modeler({ additionalModules: [...] })` 的最小声明。
 * 编辑态与只读态**都装**它（C5 三端一致）；只读态不装命令与 UI（C9）。
 */
export const bpmnLabelFontModule = {
  textRenderer: ['type', LabelTextRendererFactory] as const,
  bpmnRenderer: ['type', LabelAwareRendererFactory] as const,
}
