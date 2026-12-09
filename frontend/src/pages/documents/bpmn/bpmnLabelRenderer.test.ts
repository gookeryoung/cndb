/**
 * 字号渲染层：`textRenderer` 包装 + `bpmnRenderer` 子类（ADR 0251 §7「渲染接线」）.
 *
 * jsdom 没有 canvas `measureText` / SVG `getBBox`，所以引擎的 `TextRenderer` 与
 * `BpmnRenderer` 在这里换成**受控桩**：只验接线契约（字号真的进了 style、元素级覆盖
 * 成对进出、模块面缺失时报清晰错误），换行正确性只能 e2e（现状 #11）。
 */
import { describe, expect, it, vi } from 'vitest'

import {
  bpmnLabelFontModule,
  createLabelTextRenderer,
  decorateBpmnRenderer,
  type LabelAwareTextRenderer,
  type LabelTextRendererBase,
} from './bpmnLabelRenderer'
import { DEFAULT_LABEL_FONT_SIZE, ELEMENT_FONT_ATTR } from './bpmnLabelFont'

/** 引擎 `TextRenderer` 桩：记录每次调用的 style，供断言字号是否真的传下去 */
function makeBase() {
  const calls: Array<{ fn: string; style: Record<string, unknown> | undefined }> = []
  const defaultStyle = { fontSize: 12, fontFamily: 'Arial', lineHeight: 1.2 }
  const externalStyle = { fontSize: 11, fontFamily: 'Arial', lineHeight: 1.2 }
  const base: LabelTextRendererBase = {
    createText: (_text, options) => {
      calls.push({ fn: 'createText', style: options?.style })
      return 'text-node'
    },
    getDimensions: (_text, options) => {
      calls.push({ fn: 'getDimensions', style: options?.style })
      return { width: 10, height: 10 }
    },
    getDefaultStyle: () => defaultStyle,
    getExternalStyle: () => externalStyle,
  }
  return { base, calls, defaultStyle, externalStyle }
}

describe('createLabelTextRenderer（D4：改同一份 style 对象）', () => {
  it('构造时就写入初始文档字号（缺省 14，不是引擎的 12）', () => {
    const { base, defaultStyle } = makeBase()
    const renderer = createLabelTextRenderer(base)
    expect(renderer.getDocumentFontSize()).toBe(DEFAULT_LABEL_FONT_SIZE)
    expect(defaultStyle.fontSize).toBe(DEFAULT_LABEL_FONT_SIZE)
  })

  it('改文档字号改的是**同一份对象**（引擎 TextUtil 持引用，改值即生效）', () => {
    const { base, defaultStyle, externalStyle } = makeBase()
    const renderer = createLabelTextRenderer(base, 16)
    expect(defaultStyle.fontSize).toBe(16)
    renderer.setDocumentFontSize(20)
    expect(defaultStyle.fontSize).toBe(20)
    // 外部标签与正文同一个字号（ADR 0251 §7：其它标签也是 18）
    expect(externalStyle.fontSize).toBe(20)
  })

  it('元素级覆盖只在 withElementFontSize 的同步窗口内生效（异常也不残留）', () => {
    const { base, calls } = makeBase()
    const renderer = createLabelTextRenderer(base, 14)
    renderer.withElementFontSize(22, () => {
      renderer.createText('a')
    })
    renderer.createText('b')

    expect(calls[0].style?.fontSize).toBe(22)
    // 窗口退出后必须回到文档级：否则上一个元素的字号会泄漏到所有后续元素
    expect(calls[1].style?.fontSize).toBeUndefined()

    expect(() =>
      renderer.withElementFontSize(22, () => {
        throw new Error('draw failed')
      }),
    ).toThrow('draw failed')
    renderer.createText('c')
    expect(calls[2].style?.fontSize).toBeUndefined()
  })

  it('保留基础渲染器的外部标签测量方法（存在才转，不强制桩实现全接口）', () => {
    const { base } = makeBase()
    const getExternalLabelBounds = vi.fn(() => ({ x: 0, y: 0, width: 1, height: 1 }))
    const renderer = createLabelTextRenderer({ ...base, getExternalLabelBounds })
    expect(renderer.getExternalLabelBounds?.({}, 'x')).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(getExternalLabelBounds).toHaveBeenCalled()
  })
})

describe('decorateBpmnRenderer（D3：覆写两个绘制入口提供元素上下文）', () => {
  /** 渲染器桩：只带被覆写的两个方法 */
  function makeRenderer() {
    const drawn: string[] = []
    return {
      drawn,
      renderer: {
        drawShape: (_gfx: unknown, element: unknown) => {
          drawn.push(`shape:${(element as { id: string }).id}`)
          return 'shape'
        },
        drawConnection: (_gfx: unknown, element: unknown) => {
          drawn.push(`conn:${(element as { id: string }).id}`)
          return 'conn'
        },
      } as Record<string, unknown>,
    }
  }

  function makeTextRenderer() {
    const applied: Array<number | null> = []
    const renderer = {
      createText: () => 't',
      getDimensions: () => ({ width: 1, height: 1 }),
      getDefaultStyle: () => ({ fontSize: 14 }),
      getExternalStyle: () => ({ fontSize: 13 }),
      getDocumentFontSize: () => 14,
      setDocumentFontSize: () => {},
      withElementFontSize: <T,>(size: number | null, fn: () => T): T => {
        applied.push(size)
        return fn()
      },
    } as LabelAwareTextRenderer
    return { renderer, applied }
  }

  it('元素自带字号时套用覆盖，否则直接绘制（不多一层上下文）', () => {
    const { renderer, drawn } = makeRenderer()
    const { renderer: textRenderer, applied } = makeTextRenderer()
    decorateBpmnRenderer(renderer, textRenderer)

    const plain = { id: 't1', businessObject: { $attrs: {} } }
    const sized = { id: 't2', businessObject: { $attrs: { [ELEMENT_FONT_ATTR]: '22' } } }

    expect((renderer.drawShape as (...a: unknown[]) => unknown)({}, plain)).toBe('shape')
    expect(applied).toEqual([])

    expect((renderer.drawShape as (...a: unknown[]) => unknown)({}, sized)).toBe('shape')
    expect(applied).toEqual([22])

    ;(renderer.drawConnection as (...a: unknown[]) => unknown)({}, sized)
    expect(applied).toEqual([22, 22])
    expect(drawn).toEqual(['shape:t1', 'shape:t2', 'conn:t2'])
  })

  it('模块面缺失时抛清晰错误，不静默降级（ADR 0251 风险缓解）', () => {
    const { renderer } = makeRenderer()
    const { renderer: textRenderer } = makeTextRenderer()

    expect(() => decorateBpmnRenderer({}, textRenderer)).toThrow(/缺少 drawShape \/ drawConnection/)
    expect(() =>
      decorateBpmnRenderer(renderer, {
        ...textRenderer,
        withElementFontSize: undefined,
      } as unknown as LabelAwareTextRenderer),
    ).toThrow(/不是字号渲染器/)
  })
})

describe('bpmnLabelFontModule（C5：三端共用同一份模块）', () => {
  it('同时替换 textRenderer 与 bpmnRenderer，且都声明了 type', () => {
    expect(Object.keys(bpmnLabelFontModule).sort()).toEqual(['bpmnRenderer', 'textRenderer'])
    expect(bpmnLabelFontModule.textRenderer[0]).toBe('type')
    expect(bpmnLabelFontModule.bpmnRenderer[0]).toBe('type')
  })

  it('textRenderer 工厂的 $inject 与引擎一致（配置口径不变）', () => {
    const factory = bpmnLabelFontModule.textRenderer[1] as unknown as { $inject?: string[] }
    expect(factory.$inject).toEqual(['config.textRenderer'])
  })

  it('bpmnRenderer 工厂的 $inject 继承引擎实现（位置不能自己写死）', () => {
    const factory = bpmnLabelFontModule.bpmnRenderer[1] as unknown as { $inject?: string[] }
    expect(factory.$inject).toEqual([
      'config.bpmnRenderer',
      'eventBus',
      'styles',
      'pathMap',
      'canvas',
      'textRenderer',
    ])
  })
})
