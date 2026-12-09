/**
 * 流程图标签字号：判定层 + 写入层 + 命令层（ADR 0251 §7）.
 *
 * 这里覆盖 ADR 0251 里三条最容易破的口径：
 * - **I1 单一解析入口**：元素级 → 文档级 → 默认 14，非法值降级不抛错（D11）；
 * - **I3 写入必带命名空间**：`ensureCnNamespace()` 单点，且缺声明时**不**悄悄丢属性；
 * - **I2 历史真相不破**：变更只能经 `cn.setLabelFontSize`，`revert` 回到原值。
 *
 * 换行 / 溢出正确性只能 e2e（ADR 0251 现状 #11），不在本文件范围。
 */
import { describe, expect, it, vi } from 'vitest'

import {
  CN_BPMN_NS,
  CN_NS_ATTR,
  DEFAULT_LABEL_FONT_SIZE,
  DOCUMENT_FONT_ATTR,
  ELEMENT_FONT_ATTR,
  LABEL_FONT_MAX,
  LABEL_FONT_MIN,
  applyDocumentFontSize,
  ensureCnNamespace,
  executeSetLabelFontSize,
  parseFontSize,
  readDocumentFontSize,
  readDocumentFontSizeFromEngine,
  readSelectionFontSize,
  registerLabelFontCommand,
  resolveLabelFontSize,
  setDocumentFontSize,
  setElementFontSize,
  SET_LABEL_FONT_COMMAND,
  type LabelFontDefinitions,
  type LabelFontElement,
} from './bpmnLabelFont'

/** 元素桩：只带字号解析需要的面 */
function element(attrs: Record<string, unknown> = {}): LabelFontElement {
  return { businessObject: { $attrs: { ...attrs } } }
}

function definitions(attrs: Record<string, unknown> = {}): LabelFontDefinitions {
  return { $type: 'bpmn:Definitions', $attrs: { ...attrs } }
}

describe('parseFontSize（非法值降级，ADR 0251 D11）', () => {
  it('接受整数与数字前缀，四舍五入到整数', () => {
    expect(parseFontSize(16)).toBe(16)
    expect(parseFontSize('18')).toBe(18)
    expect(parseFontSize('20px')).toBe(20)
    expect(parseFontSize(17.6)).toBe(18)
  })

  it('空值 / 非数字 / 越界一律 null（不抛错）', () => {
    for (const bad of [null, undefined, '', 'abc', 'NaN', Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(parseFontSize(bad)).toBeNull()
    }
    expect(parseFontSize(LABEL_FONT_MIN - 1)).toBeNull()
    expect(parseFontSize(LABEL_FONT_MAX + 1)).toBeNull()
    expect(parseFontSize('999')).toBeNull()
  })

  it('区间端点可用（夹取口径不误杀边界）', () => {
    expect(parseFontSize(LABEL_FONT_MIN)).toBe(LABEL_FONT_MIN)
    expect(parseFontSize(LABEL_FONT_MAX)).toBe(LABEL_FONT_MAX)
  })
})

describe('resolveLabelFontSize（I1 唯一入口）', () => {
  it('元素级优先于文档级', () => {
    expect(resolveLabelFontSize(element({ [ELEMENT_FONT_ATTR]: '22' }), 18)).toBe(22)
  })

  it('缺元素级时跟随文档级', () => {
    expect(resolveLabelFontSize(element(), 18)).toBe(18)
  })

  it('两级都缺 / 都非法时回落默认 14（不回落引擎的 12）', () => {
    expect(resolveLabelFontSize(element(), undefined)).toBe(DEFAULT_LABEL_FONT_SIZE)
    expect(resolveLabelFontSize(element({ [ELEMENT_FONT_ATTR]: 'abc' }), 999)).toBe(
      DEFAULT_LABEL_FONT_SIZE,
    )
    expect(resolveLabelFontSize(undefined, undefined)).toBe(DEFAULT_LABEL_FONT_SIZE)
  })

  it('元素级非法但文档级合法：降级到文档级而不是默认值', () => {
    expect(resolveLabelFontSize(element({ [ELEMENT_FONT_ATTR]: '0' }), 20)).toBe(20)
  })
})

describe('读写文档级 / 元素级属性', () => {
  it('缺属性读默认 14，非法值同样降级', () => {
    expect(readDocumentFontSize(definitions())).toBe(DEFAULT_LABEL_FONT_SIZE)
    expect(readDocumentFontSize(definitions({ [DOCUMENT_FONT_ATTR]: '999' }))).toBe(
      DEFAULT_LABEL_FONT_SIZE,
    )
    expect(readDocumentFontSize(undefined)).toBe(DEFAULT_LABEL_FONT_SIZE)
  })

  it('写文档级同时补 xmlns:cn（I3：缺声明会静默丢属性）', () => {
    const doc = definitions()
    expect(setDocumentFontSize(doc, 18)).toBe(18)
    expect(doc.$attrs?.[DOCUMENT_FONT_ATTR]).toBe('18')
    expect(doc.$attrs?.[CN_NS_ATTR]).toBe(CN_BPMN_NS)
  })

  it('写元素级只动元素，不碰文档级', () => {
    const doc = definitions({ [DOCUMENT_FONT_ATTR]: '16' })
    const target = element()
    expect(setElementFontSize(target, 22)).toBe(22)
    expect(target.businessObject?.$attrs?.[ELEMENT_FONT_ATTR]).toBe('22')
    expect(doc.$attrs?.[DOCUMENT_FONT_ATTR]).toBe('16')
  })

  it('清除 = 删除属性（不写 0 / -1 之类哨兵，ADR 0251 C4）', () => {
    const doc = definitions({ [DOCUMENT_FONT_ATTR]: '18' })
    expect(setDocumentFontSize(doc, null)).toBeNull()
    expect(DOCUMENT_FONT_ATTR in (doc.$attrs ?? {})).toBe(false)

    const target = element({ [ELEMENT_FONT_ATTR]: '22' })
    expect(setElementFontSize(target, null)).toBeNull()
    expect(ELEMENT_FONT_ATTR in (target.businessObject?.$attrs ?? {})).toBe(false)
  })

  it('写到非法值时删除属性（不把脏值落盘）', () => {
    const doc = definitions({ [DOCUMENT_FONT_ATTR]: '18' })
    expect(setDocumentFontSize(doc, 999)).toBeNull()
    expect(DOCUMENT_FONT_ATTR in (doc.$attrs ?? {})).toBe(false)
  })

  it('缺 definitions 时写入是空操作（返回 null，不抛错）', () => {
    expect(setDocumentFontSize(undefined, 18)).toBeNull()
    expect(setElementFontSize(undefined, 18)).toBeNull()
  })
})

describe('ensureCnNamespace（I3 单点守卫）', () => {
  it('幂等：重复调用不改变内容', () => {
    const doc = definitions()
    expect(ensureCnNamespace(doc)).toBe(true)
    const first = { ...doc.$attrs }
    expect(ensureCnNamespace(doc)).toBe(true)
    expect(doc.$attrs).toEqual(first)
  })

  it('已有同值声明时不重写（避免无意义 diff）', () => {
    const doc = definitions({ [CN_NS_ATTR]: CN_BPMN_NS })
    ensureCnNamespace(doc)
    expect(doc.$attrs?.[CN_NS_ATTR]).toBe(CN_BPMN_NS)
  })

  it('已有错误声明时纠正为权威 URL', () => {
    const doc = definitions({ [CN_NS_ATTR]: 'https://wrong.example/ns' })
    ensureCnNamespace(doc)
    expect(doc.$attrs?.[CN_NS_ATTR]).toBe(CN_BPMN_NS)
  })

  it('缺 definitions 返回 false（调用方据此判定「写不进去」）', () => {
    expect(ensureCnNamespace(undefined)).toBe(false)
  })

  it('反向用例：绕过守卫直接写属性时命名空间缺失（证明守卫不是装饰）', () => {
    const doc = definitions()
    // 模拟「忘记调 ensureCnNamespace」：属性在内存里存在，但 moddle 导出会丢弃它
    doc.$attrs![DOCUMENT_FONT_ATTR] = '18'
    expect(doc.$attrs?.[CN_NS_ATTR]).toBeUndefined()
    // 守卫补上之后才可往返
    ensureCnNamespace(doc)
    expect(doc.$attrs?.[CN_NS_ATTR]).toBe(CN_BPMN_NS)
  })
})

describe('readSelectionFontSize（C10 三种显示态）', () => {
  it('未选中返回 null', () => {
    expect(readSelectionFontSize([])).toBeNull()
  })

  it('选中集一致：返回该值（都跟随文档级时也是 null）', () => {
    expect(readSelectionFontSize([element(), element()])).toBeNull()
    expect(
      readSelectionFontSize([
        element({ [ELEMENT_FONT_ATTR]: '20' }),
        element({ [ELEMENT_FONT_ATTR]: '20' }),
      ]),
    ).toBe(20)
  })

  it('选中集不一致：返回 mixed', () => {
    expect(
      readSelectionFontSize([
        element({ [ELEMENT_FONT_ATTR]: '20' }),
        element({ [ELEMENT_FONT_ATTR]: '22' }),
      ]),
    ).toBe('mixed')
    // 一个元素级、一个跟随文档级也算不一致
    expect(readSelectionFontSize([element({ [ELEMENT_FONT_ATTR]: '20' }), element()])).toBe('mixed')
  })
})

describe('applyDocumentFontSize（D4：不重建引擎，改同一份 style）', () => {
  it('把正文里的文档级字号推给渲染器', () => {
    const setDocumentFontSizeSpy = vi.fn()
    const engine = {
      get: (name: string) =>
        name === 'textRenderer' ? { setDocumentFontSize: setDocumentFontSizeSpy } : undefined,
      getDefinitions: () => definitions({ [DOCUMENT_FONT_ATTR]: '20' }),
    }
    expect(applyDocumentFontSize(engine as never)).toBe(20)
    expect(setDocumentFontSizeSpy).toHaveBeenCalledWith(20)
  })

  it('引擎不可用时按默认值回落，不抛错', () => {
    expect(applyDocumentFontSize(undefined)).toBe(DEFAULT_LABEL_FONT_SIZE)
    expect(applyDocumentFontSize({ get: () => undefined } as never)).toBe(DEFAULT_LABEL_FONT_SIZE)
    expect(readDocumentFontSizeFromEngine(null)).toBe(DEFAULT_LABEL_FONT_SIZE)
  })
})

describe('命令层 cn.setLabelFontSize（I2：撤销栈是唯一历史真相）', () => {
  /** 极简引擎桩：够跑命令的注册 / 执行，且能观察重渲染事件 */
  function makeEngine(selected: LabelFontElement[] = []) {
    const handlers: Record<string, unknown> = {}
    const fired: string[] = []
    const pushed: number[] = []
    const doc = definitions({ [CN_NS_ATTR]: CN_BPMN_NS, [DOCUMENT_FONT_ATTR]: '14' })
    const eventBus = { fire: (name: string) => fired.push(name) }
    const textRenderer = { setDocumentFontSize: (size: number) => pushed.push(size) }
    const engine = {
      handlers,
      fired,
      pushed,
      definitions: doc,
      get(name: string) {
        if (name === 'commandStack') {
          return {
            registerHandler: (command: string, handler: unknown) => {
              handlers[command] = handler
            },
            execute: (command: string, context: Record<string, unknown>) => {
              const Handler = handlers[command] as new (
                bus: unknown,
                registry: unknown,
                renderer: unknown,
              ) => { preExecute?: (c: unknown) => void; execute?: (c: unknown) => void }
              const instance = new Handler(eventBus, { getAll: () => selected }, textRenderer)
              instance.preExecute?.(context)
              instance.execute?.(context)
            },
          }
        }
        if (name === 'eventBus') return eventBus
        if (name === 'elementRegistry') return { getAll: () => selected }
        if (name === 'textRenderer') return textRenderer
        return undefined
      },
      getDefinitions: () => doc,
    }
    return engine
  }

  it('注册命令返回 true；没有命令栈时返回 false（只读态不注册）', () => {
    const engine = makeEngine()
    expect(registerLabelFontCommand(engine as never)).toBe(true)
    expect(engine.handlers[SET_LABEL_FONT_COMMAND]).toBeDefined()
    expect(registerLabelFontCommand(undefined)).toBe(false)
    expect(registerLabelFontCommand({ get: () => undefined } as never)).toBe(false)
  })

  it('文档级命令写入、刷新渲染器度量并触发全部元素重渲染', () => {
    const selected = [element(), element()]
    const engine = makeEngine(selected)
    registerLabelFontCommand(engine as never)
    expect(executeSetLabelFontSize(engine as never, { scope: 'document', size: 18 })).toBe(true)
    expect(engine.definitions.$attrs?.[DOCUMENT_FONT_ATTR]).toBe('18')
    // 只写 $attrs 不同步 TextRenderer 的话，画布仍按旧字号渲染（e2e 回归点）
    expect(engine.pushed).toEqual([18])
    expect(engine.fired.filter(name => name === 'element.changed')).toHaveLength(2)
  })

  it('元素级命令只写选中元素（未选中时返回 false，不静默成功）', () => {
    const target = element()
    const engine = makeEngine([target])
    registerLabelFontCommand(engine as never)
    expect(executeSetLabelFontSize(engine as never, { scope: 'elements', size: 22, elements: [target] })).toBe(true)
    expect(target.businessObject?.$attrs?.[ELEMENT_FONT_ATTR]).toBe('22')

    const empty = makeEngine([])
    registerLabelFontCommand(empty as never)
    expect(executeSetLabelFontSize(empty as never, { scope: 'elements', size: 22, elements: [] })).toBe(false)
  })

  it('revert 把文档级与元素级都还原（可撤销）', () => {
    const target = element({ [ELEMENT_FONT_ATTR]: '16' })
    const engine = makeEngine([target])
    registerLabelFontCommand(engine as never)
    const Handler = engine.handlers[SET_LABEL_FONT_COMMAND] as new (
      bus: unknown,
      registry: unknown,
      renderer: unknown,
    ) => {
      preExecute: (c: unknown) => void
      execute: (c: unknown) => void
      revert: (c: unknown) => void
    }
    const pushed: number[] = []
    const handler = new Handler(
      { fire: () => {} },
      { getAll: () => [target] },
      { setDocumentFontSize: (size: number) => pushed.push(size) },
    )

    const docContext = {
      definitions: engine.definitions,
      scope: 'document' as const,
      size: 20,
    }
    handler.preExecute(docContext)
    handler.execute(docContext)
    expect(engine.definitions.$attrs?.[DOCUMENT_FONT_ATTR]).toBe('20')
    handler.revert(docContext)
    expect(engine.definitions.$attrs?.[DOCUMENT_FONT_ATTR]).toBe('14')
    // 撤销也要把度量还原，否则画布停在撤销前的字号
    expect(pushed).toEqual([20, 14])

    const elContext = {
      definitions: engine.definitions,
      scope: 'elements' as const,
      size: 24,
      elements: [target],
    }
    handler.preExecute(elContext)
    handler.execute(elContext)
    expect(target.businessObject?.$attrs?.[ELEMENT_FONT_ATTR]).toBe('24')
    handler.revert(elContext)
    expect(target.businessObject?.$attrs?.[ELEMENT_FONT_ATTR]).toBe('16')
  })

  it('引擎未就绪时执行返回 false（I4：不静默失败）', () => {
    expect(executeSetLabelFontSize(undefined, { scope: 'document', size: 18 })).toBe(false)
    expect(
      executeSetLabelFontSize({ get: () => undefined } as never, { scope: 'document', size: 18 }),
    ).toBe(false)
  })
})
