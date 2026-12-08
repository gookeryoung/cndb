/**
 * 流程图编辑器宿主（ADR 0212 P2）：加载顺序 / 脏标记 / 取正文 / 失败降级.
 *
 * 与 `BpmnViewer.test.tsx` 同一套办法：真引擎在 jsdom 里起不来（bpmn-js 依赖
 * SVG 的 getBBox / getScreenCTM），所以把 `bpmn-js/lib/Modeler` 换成受控桩，
 * 断言宿主侧契约——这些正是 `DocumentEditorPage` 保存链路依赖的部分。
 */
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderProviders } from '@/test/render-providers'
import BpmnEditor, { type BpmnEditorHandle } from './BpmnEditor'

// 排布库在 jsdom 里跑不起来（要真 BPMN 解析 + 几何布局），mock 成受控桩：
// 判定层已有纯函数单测（bpmnAutoLayout.test.ts），这里只验宿主接线与回滚。
vi.mock('bpmn-auto-layout', () => ({
  layoutProcess: async (xml: string) => `${xml}\n<!-- layouted -->`,
}))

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
  /** 引擎当前缩放倍率（`canvas.viewbox().scale` 的返回值） */
  scale: 1,
  /** 引擎 `canvas.zoom()` / `editorActions.zoom()` 收到的参数（ADR 0230 D2） */
  zoomed: [] as (number | 'fit-viewport')[],
  /** `canvas.zoom()` 收到的第二参（适配参考点；缺省 = 图形钉在左上角） */
  centers: [] as ({ x: number; y: number } | undefined)[],
  /** 画布容器尺寸（`viewbox().outer`）：0×0 模拟「容器还隐藏」 */
  outer: { width: 1200, height: 800 },
  /** 引擎 `editorActions.trigger()` 收到的动作（撤销 / 重做 / 定位） */
  actions: [] as string[],
  /** 当前撤销 / 重做可用态（引擎 `commandStack.canUndo/canRedo` 的返回值） */
  canUndo: false,
  canRedo: false,
  /** 当前选中元素 id（对齐 / 分布的门槛判定） */
  selected: [] as string[],
  /** 网格吸附当前态（`gridSnapping.isActive()` 的返回值） */
  snap: true,
  /** `alignElements.trigger` / `distributeElements.trigger` 收到的参数 */
  aligned: [] as string[],
  distributed: [] as string[],
  /** 让下一次 fit-viewport 抛 SVGMatrix 非有限值错误（空画布实测现象） */
  fitThrows: false,
  /** 构造 Modeler 时收到的 options（断言中文词表真的挂上了） */
  options: null as null | { additionalModules?: unknown[] },
  /** 文档级字号载体（`getDefinitions()` 的返回值，ADR 0251 I1 的唯一数据源） */
  definitions: { $attrs: {} as Record<string, unknown> },
  /** 注册过的字号命令（`commandStack.registerHandler`） */
  commands: {} as Record<string, unknown>,
  /** 执行过的命令（断言字号变更真的走命令栈，ADR 0251 I2） */
  executed: [] as Array<{ command: string; context: Record<string, unknown> }>,
  /** 渲染器收到的文档级字号（导出 `applyDocumentFontSize` 是否真的推给渲染器） */
  rendererFontSizes: [] as number[],
  /** 引擎发出的 `element.changed` 次数（字号变更后必须触发重渲染） */
  elementChanged: 0,
}))

vi.mock('./bpmnPolyfills', () => {
  engine.loadOrder.push('polyfills')
  return {}
})

vi.mock('bpmn-js/lib/Modeler', () => ({
  default: class StubModeler {
    private handlers = new Map<string, () => void>()

    constructor(options?: { additionalModules?: unknown[] }) {
      engine.loadOrder.push('engine')
      engine.options = options ?? null
      engine.emitChange = () => this.handlers.get('commandStack.changed')?.()
    }

    async importXML(xml: string) {
      engine.imported.push(xml)
      if (engine.fail) throw new Error(engine.failWith || 'unparsable content <')
      return { warnings: [] }
    }

    async saveXML() {
      if (engine.saveFail) throw new Error('save failed')
      // 正常路径返回「当前正文」：排布快照 / 撤销排布都依赖它拿到操作前的真实 XML
      if (engine.imported.length > 0) return { xml: engine.imported[engine.imported.length - 1] }
      return { xml: '<bpmn:definitions id="saved" />' }
    }

    async saveSVG() {
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>' }
    }

    on(name: string, handler: () => void) {
      engine.events.push(name)
      this.handlers.set(name, handler)
    }

    /** 文档级字号载体（`bpmnLabelFont.readDocumentFontSizeFromEngine` 的唯一入口） */
    getDefinitions() {
      return engine.definitions
    }

    get(name: string) {
      if (name === 'palette') return { _container: paletteRef }
      if (name === 'canvas') {
        return {
          zoom: (level?: number | 'fit-viewport', center?: { x: number; y: number }) => {
            if (level === undefined) return engine.scale
            engine.zoomed.push(level)
            engine.centers.push(center)
            if (level === 'fit-viewport' && engine.fitThrows) {
              // 真实引擎在空画布上的行为：SVGMatrix.scale 拒绝非有限值
              throw new TypeError(
                "Failed to execute 'scale' on 'SVGMatrix': The provided float value is non-finite.",
              )
            }
            if (typeof level === 'number') engine.scale = level
            this.handlers.get('canvas.viewbox.changed')?.()
            return engine.scale
          },
          viewbox: () => ({ scale: engine.scale, outer: engine.outer }),
        }
      }
      if (name === 'commandStack') {
        return {
          canUndo: () => engine.canUndo,
          canRedo: () => engine.canRedo,
          registerHandler: (command: string, handler: unknown) => {
            engine.commands[command] = handler
          },
          execute: (command: string, context: Record<string, unknown>) => {
            const Handler = engine.commands[command] as
              | (new (
                  eventBus: { fire: (n: string, e: unknown) => void },
                  registry: { getAll: () => unknown[] },
                ) => {
                  preExecute?: (c: unknown) => void
                  execute?: (c: unknown) => void
                })
              | undefined
            if (!Handler) return
            const instance = new Handler(
              { fire: (n: string) => { if (n === 'element.changed') engine.elementChanged += 1 } },
              { getAll: () => [] },
            )
            instance.preExecute?.(context)
            instance.execute?.(context)
            engine.executed.push({ command, context })
            this.handlers.get('commandStack.changed')?.()
          },
        }
      }
      if (name === 'textRenderer') {
        return {
          setDocumentFontSize: (size: number) => engine.rendererFontSizes.push(size),
          getDocumentFontSize: () => engine.definitions.$attrs['cn:labelFontSize'] ?? 14,
        }
      }
      if (name === 'elementRegistry') {
        return { getAll: () => [] }
      }
      if (name === 'selection') {
        return { get: () => engine.selected.map(id => ({ id })) }
      }
      if (name === 'gridSnapping') {
        return {
          isActive: () => engine.snap,
          toggleActive: () => {
            engine.snap = !engine.snap
          },
        }
      }
      if (name === 'alignElements') {
        return {
          trigger: (_elements: unknown[], kind: string) => {
            engine.aligned.push(kind)
          },
        }
      }
      if (name === 'distributeElements') {
        return {
          trigger: (_elements: unknown[], axis: string) => {
            engine.distributed.push(axis)
          },
        }
      }
      if (name === 'editorActions') {
        return {
          // diagram-js 15 的 EditorActions：动作 + opts（见 EngineEditorActions 注释）
          trigger: (action: string, opts?: { value?: number | 'fit-viewport' }) => {
            const value = opts?.value
            if (action === 'stepZoom' && typeof value === 'number') {
              engine.zoomed.push(value)
              engine.scale += value
              this.handlers.get('canvas.viewbox.changed')?.()
              return
            }
            if (action === 'zoom' && value === 'fit-viewport') {
              engine.zoomed.push('fit-viewport')
              if (engine.fitThrows) {
                throw new TypeError(
                  "Failed to execute 'scale' on 'SVGMatrix': The provided float value is non-finite.",
                )
              }
              this.handlers.get('canvas.viewbox.changed')?.()
              return
            }
            engine.actions.push(action)
          },
        }
      }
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
  engine.scale = 1
  engine.zoomed = []
  engine.centers = []
  engine.outer = { width: 1200, height: 800 }
  engine.actions = []
  engine.canUndo = false
  engine.canRedo = false
  engine.selected = []
  engine.snap = true
  engine.aligned = []
  engine.distributed = []
  engine.fitThrows = false
  engine.definitions = { $attrs: {} }
  engine.commands = {}
  engine.executed = []
  engine.rendererFontSizes = []
  engine.elementChanged = 0
  paletteRef.style.display = ''
}

/** 单池 + 一个任务 + 一条连线：自动排布的可排布最小样本（多池 / 空图各有用例） */
const WITH_TASK = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ${DI} id="d1">
  <bpmn:process id="p1" name="审批流程">
    <bpmn:task id="t1" />
    <bpmn:task id="t2" />
    <bpmn:sequenceFlow id="f1" sourceRef="t1" targetRef="t2" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="p1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`

describe('流程图编辑器：引擎加载', () => {
  it('垫片先于引擎求值（Chromium 81 的 structuredClone 缺口）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await screen.findByTestId('bpmn-edit-canvas')

    await waitFor(() => expect(engine.loadOrder).toEqual(['polyfills', 'engine']))
  })

  it('构造引擎时挂中文词表，调色板条目因此是中文说明', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.options).not.toBeNull())

    const modules = engine.options?.additionalModules ?? []
    // 词表 + 字号渲染模块（ADR 0251 C5：三端共用同一份渲染模块）
    expect(modules).toHaveLength(2)
    const translate = (modules[0] as { translate: [string, (s: string) => string] }).translate
    expect(translate[0]).toBe('value')
    // 引擎调 translate(title) 取按钮提示：这里验证它确实换成中文
    expect(translate[1]('Create start event')).toContain('开始事件')
    expect(translate[1]('Create task')).toContain('任务')
  })

  it('把调色板条目的中文 aria-label 复制成 data-cn-tip，供悬浮提示渲染', async () => {
    reset()
    // 桩调色板：引擎的 `_update()` 只写 aria-label，不写 title（diagram-js 15 如此），
    // 所以宿主要自己补一层可被 CSS 读取的属性
    paletteRef.innerHTML =
      '<div class="entry" data-action="create.task" aria-label="任务：拖到画布创建活动节点"></div>'
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    const entry = paletteRef.querySelector<HTMLElement>('.entry[data-action="create.task"]')
    expect(entry?.getAttribute('data-cn-tip')).toBe('任务：拖到画布创建活动节点')
    paletteRef.innerHTML = ''
  })

  it('正文原样交给引擎，且监听 commandStack.changed', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)

    await waitFor(() => expect(engine.imported).toEqual([DIAGRAM]))
    expect(engine.events).toContain('commandStack.changed')
  })

  it('历史文档没有 BPMNDiagram：补空画布后再导入，不再报「加载失败」', async () => {
    reset()
    renderProviders(<BpmnEditor content={NO_DI} />)

    await waitFor(() => expect(engine.imported).toHaveLength(1))
    expect(engine.imported[0]).toContain('BPMNDiagram')
    expect(engine.imported[0]).toContain('bpmnElement="p0"')
    expect(screen.queryByTestId('bpmn-edit-failed')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('已同步'))
  })

  it('卸载时销毁引擎实例', async () => {
    reset()
    const view = renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    view.unmount()
    expect(engine.destroyed).toBeGreaterThan(0)
  })
})

describe('流程图编辑器：脏标记', () => {
  it('导入完成即复位为「已同步」，用户改动才置脏', async () => {
    reset()
    const onDirtyChange = vi.fn()
    renderProviders(<BpmnEditor content={DIAGRAM} onDirtyChange={onDirtyChange} />)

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
    renderProviders(<BpmnEditor ref={ref} content={DIAGRAM} />)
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
    const { rerender } = renderProviders(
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
    renderProviders(<BpmnEditor ref={ref} content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    await expect(ref.current!.getDiagram()).resolves.toBe(DIAGRAM)
  })

  it('序列化失败时回落到最近一次已知正文，不静默丢改动', async () => {
    reset()
    const ref = createRef<BpmnEditorHandle>()
    renderProviders(<BpmnEditor ref={ref} content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    engine.saveFail = true
    await expect(ref.current!.getDiagram()).resolves.toBe(DIAGRAM)
  })

  it('引擎不可用（导入失败）时 getDiagram 仍能交回原始正文', async () => {
    reset()
    engine.fail = true
    const ref = createRef<BpmnEditorHandle>()
    renderProviders(<BpmnEditor ref={ref} content={DIAGRAM} />)

    await screen.findByTestId('bpmn-edit-failed')
    await expect(ref.current!.getDiagram()).resolves.toBe(DIAGRAM)
  })
})

describe('流程图编辑器：失败降级', () => {
  it('正文不可渲染：提示「缺少图形信息」，不伪造空画布，仍可下载正文', async () => {
    reset()
    engine.fail = true
    const onEngineUnavailable = vi.fn()
    renderProviders(<BpmnEditor content={DIAGRAM} onEngineUnavailable={onEngineUnavailable} />)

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
    renderProviders(<BpmnEditor content={DIAGRAM} />)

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
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await screen.findByTestId('bpmn-edit-failed')

    engine.fail = false
    fireEvent.click(screen.getByTestId('bpmn-edit-reload'))

    await waitFor(() => expect(screen.queryByTestId('bpmn-edit-failed')).not.toBeInTheDocument())
    expect(engine.imported).toHaveLength(2)
  })
})

describe('流程图编辑器：画布控制簇（ADR 0230 P0）', () => {
  it('缩放读数来自 `canvas.viewbox().scale`，随引擎事件刷新（I1）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    expect(await screen.findByTestId('bpmn-edit-zoom-readout')).toHaveTextContent('100%')

    // editorActions.zoom 按相对步长改倍率（引擎语义），并触发 canvas.viewbox.changed：
    // 读数只认引擎返回值，宿主不自己累加
    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-in'))
    expect(await screen.findByText('200%')).toBeInTheDocument()

    engine.scale = 1.5
    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-in'))
    expect(await screen.findByText('250%')).toBeInTheDocument()
  })

  it('放大 / 缩小 / 适应画布全部走引擎，不自己改倍率', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-in'))
    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-out'))
    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-fit'))
    // 首位是挂载后的初始适配（ready 之后）：编辑态一进来就把图形居中，而不是停在左上角。
    // 「回到 100%」按钮已并入读数行（D17：视图行只有 − 读数 + 适应），不再单独一个按钮。
    expect(engine.zoomed).toEqual(['fit-viewport', 1, -1, 'fit-viewport'])
  })

  it('初始适配与「适应画布」都按视口中心居中（不再钉在左上角）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    // 初始适配：画布 visible 之后才跑，参考点 = 视口中心（1200×800 → 600,400）
    await waitFor(() => expect(engine.centers[0]).toEqual({ x: 600, y: 400 }))
    expect(engine.zoomed[0]).toBe('fit-viewport')

    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-fit'))
    await waitFor(() =>
      expect(engine.centers[engine.centers.length - 1]).toEqual({ x: 600, y: 400 }),
    )
  })

  it('容器还不可测量时不传参考点（0×0 时不把 viewbox 推到无穷远）', async () => {
    reset()
    engine.outer = { width: 0, height: 0 }
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    await waitFor(() => expect(engine.centers.length).toBeGreaterThan(0))
    expect(engine.centers.every(c => c === undefined)).toBe(true)
  })

  it('撤销 / 重做可用态只读引擎 commandStack（I2）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    // 初始：引擎说不可撤销、不可重做
    expect(screen.getByTestId('bpmn-edit-undo')).toBeDisabled()
    expect(screen.getByTestId('bpmn-edit-redo')).toBeDisabled()

    // 引擎发一次 commandStack.changed，并声称 canUndo=true
    engine.canUndo = true
    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-undo')).toBeEnabled())

    fireEvent.click(screen.getByTestId('bpmn-edit-undo'))
    expect(engine.actions).toEqual(['undo'])
  })

  it('网格吸附默认开、点击调引擎 toggleActive（不自己记布尔值）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    const snap = screen.getByTestId('bpmn-edit-snap')
    expect(snap).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(snap)
    expect(engine.snap).toBe(false)
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-snap')).toHaveAttribute('aria-pressed', 'false'))
  })

  it('对齐 / 分布按选中数置灰：0 / 1 个对齐禁用，2 个分布仍禁用，3 个都可用', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    expect(screen.getByTestId('bpmn-edit-align')).toBeDisabled()
    expect(screen.getByTestId('bpmn-edit-distribute')).toBeDisabled()
    expect(screen.getByTestId('bpmn-edit-locate')).toBeDisabled()

    engine.selected = ['a']
    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-locate')).toBeEnabled())
    expect(screen.getByTestId('bpmn-edit-align')).toBeDisabled()

    engine.selected = ['a', 'b']
    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-align')).toBeEnabled())
    expect(screen.getByTestId('bpmn-edit-distribute')).toBeDisabled()

    engine.selected = ['a', 'b', 'c']
    engine.emitChange?.()
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-distribute')).toBeEnabled())

    fireEvent.click(screen.getByTestId('bpmn-edit-align'))
    fireEvent.click(screen.getByTestId('bpmn-edit-distribute'))
    expect(engine.aligned).toEqual(['left'])
    expect(engine.distributed).toEqual(['x'])
  })

  it('只读态不渲染编辑类控件（撤销 / 吸附 / 对齐 / 分布 / 定位）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} readOnly />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    for (const key of ['undo', 'redo', 'snap', 'locate', 'align', 'distribute']) {
      expect(screen.queryByTestId(`bpmn-edit-${key}`)).not.toBeInTheDocument()
    }
    // 缩放仍保留
    expect(screen.getByTestId('bpmn-edit-zoom-in')).toBeInTheDocument()
  })

  it('自动排布：多池时按钮禁用并说明原因（不做「只排第一个池」的降级）', async () => {
    reset()
    const twoPools = DIAGRAM.replace(
      '<bpmn:process id="p1" name="审批流程" />',
      '<bpmn:collaboration id="c1" /><bpmn:participant id="a" processRef="p1" /><bpmn:participant id="b" processRef="p1" />',
    )
    renderProviders(<BpmnEditor content={twoPools} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    const button = screen.getByTestId('bpmn-edit-auto-layout')
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-label', expect.stringContaining('多个池'))
  })

  it('自动排布：无元素时按钮禁用', async () => {
    reset()
    const empty = DIAGRAM.replace('<bpmn:process id="p1" name="审批流程" />', '<bpmn:process id="p1" />')
    renderProviders(<BpmnEditor content={empty} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    const button = screen.getByTestId('bpmn-edit-auto-layout')
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-label', expect.stringContaining('画布为空'))
  })

  it('自动排布：确认框取消则不排布', async () => {
    reset()
    renderProviders(<BpmnEditor content={WITH_TASK} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    const before = engine.imported.length

    fireEvent.click(screen.getByTestId('bpmn-edit-auto-layout'))
    // antd 会在两个中文字之间插空格（「取 消」），所以按 role + 正则匹配
    fireEvent.click(await screen.findByRole('button', { name: /取\s*消/ }))
    await waitFor(() => expect(engine.imported.length).toBe(before))
    expect(screen.queryByTestId('bpmn-edit-undo-layout')).toHaveProperty('disabled', true)
  })

  it('自动排布：执行后出现「撤销排布」，点它回到操作前的正文', async () => {
    reset()
    renderProviders(<BpmnEditor content={WITH_TASK} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    const before = engine.imported[0]

    fireEvent.click(screen.getByTestId('bpmn-edit-auto-layout'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /排\s*布/ }))

    // 导入过一次排布结果（内容带 mock 标记）
    await waitFor(() => expect(engine.imported.length).toBe(2))
    expect(engine.imported[1]).toContain('<!-- layouted -->')
    // 提示条说明与「撤销排布」可用
    expect(await screen.findByTestId('bpmn-edit-layout-notice')).toHaveTextContent('撤销排布')
    const undo = screen.getByTestId('bpmn-edit-undo-layout')
    expect(undo).toBeEnabled()

    fireEvent.click(undo)
    await waitFor(() => expect(engine.imported.length).toBe(3))
    expect(engine.imported[2]).toBe(before)
  })

  it('自动排布后 dirty 必须为 true（导入会复位脏标记，边界 5）', async () => {
    reset()
    renderProviders(<BpmnEditor content={WITH_TASK} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('已同步')

    fireEvent.click(screen.getByTestId('bpmn-edit-auto-layout'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /排\s*布/ }))
    await waitFor(() => expect(engine.imported.length).toBe(2))
    await waitFor(() => expect(screen.getByTestId('bpmn-edit-dirty-tag')).toHaveTextContent('未保存'))
  })

  it('空画布点「适应画布」遇到 SVGMatrix 非有限值不抛错（只回落视图）', async () => {
    // 与查看器同源的回归：引擎在空画布上算出 NaN/Infinity 时 SVGMatrix.scale 会抛，
    // 编辑器不能因此变成异常态（正文与脏标记都不受影响）。
    reset()
    engine.fitThrows = true
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    fireEvent.click(screen.getByTestId('bpmn-edit-zoom-fit'))
    // 控件仍在、读数不是 NaN%
    expect(screen.getByTestId('bpmn-edit-zoom-readout')).not.toHaveTextContent('NaN')
    expect(screen.getByTestId('bpmn-edit-controls')).toBeInTheDocument()
  })

  it('排布提示条与控制簇在同一个堆叠容器里（结构上不可能重叠）', async () => {
    // 回归：此前提示条与控制簇各自绝对定位到右下角，「已重新排布」一出就盖住按钮。
    // 现在两者同属 .cn-bpmn-edit-overlays，由 flex 顺序决定上下。
    reset()
    renderProviders(<BpmnEditor content={WITH_TASK} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    fireEvent.click(screen.getByTestId('bpmn-edit-auto-layout'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /排\s*布/ }))

    const notice = await screen.findByTestId('bpmn-edit-layout-notice')
    const controls = screen.getByTestId('bpmn-edit-controls')
    const overlay = notice.parentElement
    // 同一个父容器 = 同一堆叠，CSS 无从让它们互相覆盖
    expect(overlay).toBe(controls.parentElement)
    expect(overlay).toHaveClass('cn-bpmn-edit-overlays')
    // 提示条在控件之前（DOM 顺序即纵向顺序：提示条在上）
    expect(overlay?.firstElementChild).toBe(notice)
  })

  it('引擎不可用时不渲染控制簇（点了也没反应比不渲染更糟）', async () => {
    reset()
    engine.fail = true
    engine.failWith = 'network'
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    expect(await screen.findByTestId('bpmn-edit-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('bpmn-edit-controls')).not.toBeInTheDocument()
  })
})

describe('流程图编辑器：标签字号（ADR 0251 P2）', () => {
  it('导入后把文档级字号推给渲染器（D4：不重建引擎）', async () => {
    reset()
    engine.definitions = { $attrs: { 'cn:labelFontSize': '18' } }
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    await waitFor(() => expect(engine.rendererFontSizes).toContain(18))
  })

  it('字号入口并入视图行，不新开行（D17 / D9）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    const button = await screen.findByTestId('bpmn-edit-font-size')
    // 与「适应画布」同组（同一行）——新开一行会冲破 3 行预算
    const row = button.closest('.cn-canvas-controls-group')
    expect(row).not.toBeNull()
    expect(within(row as HTMLElement).getByTestId('bpmn-edit-zoom-fit')).toBeInTheDocument()
  })

  it('改文档级字号走 cn.setLabelFontSize 命令（I2：可撤销）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    // 挂载时命令已注册（早于任何 importXML）
    expect(Object.keys(engine.commands)).toContain('cn.setLabelFontSize')

    fireEvent.click(await screen.findByTestId('bpmn-edit-font-size'))
    const input = await screen.findByTestId('bpmn-font-doc-size')
    fireEvent.change(input, { target: { value: '20' } })

    // 只验「经命令栈执行」：属性真实写入由命令层单测（bpmnLabelFont.test.ts）覆盖
    await waitFor(() => expect(engine.executed.length).toBeGreaterThan(0))
    expect(engine.executed[engine.executed.length - 1].command).toBe('cn.setLabelFontSize')
    expect(engine.executed[engine.executed.length - 1].context).toMatchObject({
      scope: 'document',
      size: 20,
    })
  })

  it('未选中时面板的两条批量动作禁用并说明原因（I4）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    fireEvent.click(await screen.findByTestId('bpmn-edit-font-size'))

    expect(await screen.findByTestId('bpmn-font-apply-selection')).toBeDisabled()
    expect(screen.getByTestId('bpmn-font-clear-selection')).toBeDisabled()
  })

  it('只读态不渲染字号控件，也不注册命令（C9 / D8）', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} readOnly />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    expect(screen.queryByTestId('bpmn-edit-font-size')).not.toBeInTheDocument()
    // 只读态整份控件只有「视图」一行
    expect(screen.queryByTestId('bpmn-edit-undo')).not.toBeInTheDocument()
  })
})

describe('流程图编辑器：只读与导出', () => {
  it('只读态隐藏调色板，标签显示「只读」', async () => {
    reset()
    renderProviders(<BpmnEditor content={DIAGRAM} readOnly />)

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

    renderProviders(<BpmnEditor content={DIAGRAM} title={String.raw`审批/流程:草稿*?`} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))

    fireEvent.click(screen.getByTestId('bpmn-edit-download-svg'))
    await waitFor(() => expect(names).toHaveLength(1))
    expect(names[0]).toBe('审批_流程_草稿__.svg')

    spy.mockRestore()
  })
})
