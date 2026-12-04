/**
 * 流程图编辑器宿主（ADR 0212 P2）：加载顺序 / 脏标记 / 取正文 / 失败降级.
 *
 * 与 `BpmnViewer.test.tsx` 同一套办法：真引擎在 jsdom 里起不来（bpmn-js 依赖
 * SVG 的 getBBox / getScreenCTM），所以把 `bpmn-js/lib/Modeler` 换成受控桩，
 * 断言宿主侧契约——这些正是 `DocumentEditorPage` 保存链路依赖的部分。
 */
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import BpmnEditor, { type BpmnEditorHandle } from './BpmnEditor'

const engine = vi.hoisted(() => ({
  /** importXML 收到的 XML（按调用顺序） */
  imported: [] as string[],
  /** 下一次 importXML 是否抛错 */
  fail: false,
  /** 下一次 importXML 抛出的错误消息（区分引擎 / 正文失败） */
  failWith: '',
  /** saveXML 是否抛错 */
  saveFail: false,
  /** 引擎 destroy 次数 */
  destroyed: 0,
  /** 模块求值顺序（"polyfills" / "engine"） */
  loadOrder: [] as string[],
  /** 注册过的事件名 */
  events: [] as string[],
  /** 触发一次引擎内部改动（模拟用户拖节点） */
  emitChange: null as null | (() => void),
  /** 调色板容器的 display 样式（只读态应被隐藏） */
  paletteDisplay: '',
}))

vi.mock('./bpmnPolyfills', () => {
  engine.loadOrder.push('polyfills')
  return {}
})

vi.mock('bpmn-js/lib/Modeler', () => ({
  default: class StubModeler {
    private handlers = new Map<string, () => void>()

    constructor() {
      engine.loadOrder.push('engine')
      engine.emitChange = () => this.handlers.get('commandStack.changed')?.()
    }

    async importXML(xml: string) {
      engine.imported.push(xml)
      if (engine.fail) throw new Error(engine.failWith || 'unparsable content <')
      return { warnings: [] }
    }

    async saveXML() {
      if (engine.saveFail) throw new Error('save failed')
      return { xml: '<bpmn:definitions id="saved" />' }
    }

    async saveSVG() {
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>' }
    }

    on(name: string, handler: () => void) {
      engine.events.push(name)
      this.handlers.set(name, handler)
    }

    get(name: string) {
      if (name === 'palette') return { _container: paletteRef }
      return undefined
    }

    destroy() {
      engine.destroyed += 1
    }
  },
}))

/** 调色板容器由桩返回，宿主只改它的 display */
const paletteRef = document.createElement('div')

const DI = 'xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"'

const DIAGRAM = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ${DI} id="d1">
  <bpmn:process id="p1" name="审批流程" />
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="p1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`

/** 早期空白模板：有流程定义、没有 BPMNDiagram（需求 0214 C4 的历史文档） */
const NO_DI = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d0">
  <bpmn:process id="p0" name="空流程" />
</bpmn:definitions>`

function reset() {
  engine.imported = []
  engine.fail = false
  engine.failWith = ''
  engine.saveFail = false
  engine.destroyed = 0
  engine.loadOrder = []
  engine.events = []
  engine.emitChange = null
  engine.paletteDisplay = ''
  paletteRef.style.display = ''
}

describe('流程图编辑器：引擎加载', () => {
  it('垫片先于引擎求值（Chromium 81 的 structuredClone 缺口）', async () => {
    reset()
    render(<BpmnEditor content={DIAGRAM} />)
    await screen.findByTestId('bpmn-edit-canvas')

    await waitFor(() => expect(engine.loadOrder).toEqual(['polyfills', 'engine']))
  })

  it('正文原样交给引擎，且监听 commandStack.changed', async () => {
    reset()
    render(<BpmnEditor content={DIAGRAM} />)

    await waitFor(() => expect(engine.imported).toEqual([DIAGRAM]))
    expect(engine.events).toContain('commandStack.changed')
  })

  it('历史文档没有 BPMNDiagram：补空画布后再导入，不再报「加载失败」', async () => {
    reset()
    render(<BpmnEditor content={NO_DI} />)

    await waitFor(() => expect(engine.imported).toHaveLength(1))
    expect(engine.imported[0]).toContain('BPMNDiagram')
    expect(engine.imported[0]).toContain('bpmnElement="p0"')
    expect(screen.queryByTestId('bpmn-edit-failed')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('已同步'))
  })

  it('卸载时销毁引擎实例', async () => {
    reset()
    const view = render(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    view.unmount()
    expect(engine.destroyed).toBeGreaterThan(0)
  })
})

describe('流程图编辑器：脏标记', () => {
  it('导入完成即复位为「已同步」，用户改动才置脏', async () => {
    reset()
    const onDirtyChange = vi.fn()
    render(<BpmnEditor content={DIAGRAM} onDirtyChange={onDirtyChange} />)

    await waitFor(() => expect(engine.imported).toHaveLength(1))
    // 导入过程本身会触发一次 commandStack.changed，基线必须在此之后复位
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('已同步'))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)

    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('未保存'))
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('markSynced 清脏（落库成功后由宿主调用）', async () => {
    reset()
    const ref = createRef<BpmnEditorHandle>()
    render(<BpmnEditor ref={ref} content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('未保存'))

    ref.current?.markSynced()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('已同步'))
  })
})

describe('流程图编辑器：父组件重渲染', () => {
  it('宿主每次传新的回调引用时，不得重建引擎（否则拖出的图形与脏标记一起被抹掉）', async () => {
    reset()
    const { rerender } = render(
      <BpmnEditor content={DIAGRAM} onDirtyChange={() => {}} onEngineUnavailable={() => {}} />,
    )
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('未保存'))

    // DocumentEditorPage 每次渲染都新增两个箭头函数：回调身份变化不能触发重挂载
    rerender(
      <BpmnEditor content={DIAGRAM} onDirtyChange={() => {}} onEngineUnavailable={() => {}} />,
    )

    expect(engine.imported).toHaveLength(1)
    expect(engine.destroyed).toBe(0)
    expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('未保存')
  })
})

describe('流程图编辑器：取正文', () => {
  it('getDiagram 返回引擎序列化的 XML', async () => {
    reset()
    const ref = createRef<BpmnEditorHandle>()
    render(<BpmnEditor ref={ref} content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    await expect(ref.current!.getDiagram()).resolves.toBe('<bpmn:definitions id="saved" />')
  })

  it('序列化失败时回落到最近一次已知正文，不静默丢改动', async () => {
    reset()
    const ref = createRef<BpmnEditorHandle>()
    render(<BpmnEditor ref={ref} content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    engine.saveFail = true
    await expect(ref.current!.getDiagram()).resolves.toBe(DIAGRAM)
  })

  it('引擎不可用（导入失败）时 getDiagram 仍能交回原始正文', async () => {
    reset()
    engine.fail = true
    const ref = createRef<BpmnEditorHandle>()
    render(<BpmnEditor ref={ref} content={DIAGRAM} />)

    await screen.findByTestId('bpmn-edit-failed')
    await expect(ref.current!.getDiagram()).resolves.toBe(DIAGRAM)
  })
})

describe('流程图编辑器：失败降级', () => {
  it('正文不可渲染：提示「缺少图形信息」，不伪造空画布，仍可下载正文', async () => {
    reset()
    engine.fail = true
    const onEngineUnavailable = vi.fn()
    render(<BpmnEditor content={DIAGRAM} onEngineUnavailable={onEngineUnavailable} />)

    const alert = await screen.findByTestId('bpmn-edit-failed')
    expect(alert).toHaveTextContent('流程图缺少图形信息')
    // 正文没丢：告诉用户还能拿回来
    expect(alert).toHaveTextContent('正文仍完整保存在版本里')
    // 内容问题的处置是导出正文，「重新载入」帮不上忙
    expect(screen.queryByTestId('bpmn-edit-retry')).not.toBeInTheDocument()
    expect(onEngineUnavailable).toHaveBeenCalledWith('unparsable content <')
  })

  it('引擎资源加载失败：提示可重试，并给「重新载入」', async () => {
    reset()
    engine.fail = true
    engine.failWith = 'Failed to fetch dynamically imported module: /assets/Modeler-a1.js'
    render(<BpmnEditor content={DIAGRAM} />)

    const alert = await screen.findByTestId('bpmn-edit-failed')
    expect(alert).toHaveTextContent('流程图编辑器加载失败')
    expect(screen.getByTestId('bpmn-edit-retry')).toBeInTheDocument()

    engine.fail = false
    fireEvent.click(screen.getByTestId('bpmn-edit-retry'))
    await waitFor(() => expect(screen.queryByTestId('bpmn-edit-failed')).not.toBeInTheDocument())
    expect(engine.imported).toHaveLength(2)
  })

  it('可以重试：重新载入后恢复画布', async () => {
    reset()
    engine.fail = true
    render(<BpmnEditor content={DIAGRAM} />)
    await screen.findByTestId('bpmn-edit-failed')

    engine.fail = false
    fireEvent.click(screen.getByTestId('bpmn-edit-reload'))

    await waitFor(() => expect(screen.queryByTestId('bpmn-edit-failed')).not.toBeInTheDocument())
    expect(engine.imported).toHaveLength(2)
  })
})

describe('流程图编辑器：只读与导出', () => {
  it('只读态隐藏调色板，标签显示「只读」', async () => {
    reset()
    render(<BpmnEditor content={DIAGRAM} readOnly />)

    await waitFor(() => expect(engine.imported).toHaveLength(1))
    await waitFor(() => expect(paletteRef.style.display).toBe('none'))
    expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('只读')
  })

  it('下载 SVG 用标题做文件名并消毒非法字符', async () => {
    reset()
    const names: string[] = []
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download)
    })

    render(<BpmnEditor content={DIAGRAM} title={String.raw`审批/流程:草稿*?`} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    fireEvent.click(screen.getByTestId('bpmn-edit-download-svg'))
    await waitFor(() => expect(names).toHaveLength(1))
    expect(names[0]).toBe('审批_流程_草稿__.svg')

    spy.mockRestore()
  })
})
