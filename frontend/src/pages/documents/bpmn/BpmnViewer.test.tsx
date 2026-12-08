/**
 * 流程图只读视图（ADR 0212 P1）：渲染 / 摘要 / 下载三态 / 坏数据降级.
 *
 * 真引擎在 jsdom 里跑不起来（bpmn-js 依赖 SVG 的 getBBox / getScreenCTM，jsdom 只做桩），
 * 因此这里把 `bpmn-js/lib/NavigatedViewer` 换成受控桩，断言宿主侧的行为：
 * 引擎是否被动态加载、垫片是否先于引擎、XML 是否原样传入、失败是否降级成可下载的警告。
 * 真引擎与真实渲染由 e2e 覆盖（`frontend/tests/e2e/critical/document-bpmn-diagram.spec.ts`）。
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import BpmnViewer, { summarizeDiagram } from './BpmnViewer'

/** 引擎桩的可控状态：让每个用例决定 importXML 成功还是失败 */
const engine = vi.hoisted(() => ({
  /** importXML 收到的 XML（按调用顺序） */
  imported: [] as string[],
  /** 下一次 importXML 是否抛错 */
  fail: false,
  /** 下一次 importXML 抛出的错误消息（区分引擎 / 正文失败） */
  failWith: '',
  /** 引擎 destroy 次数 */
  destroyed: 0,
  /** 模块求值顺序（"polyfills" / "engine"），用来钉死「垫片先于引擎」 */
  loadOrder: [] as string[],
  /** 引擎 `canvas.zoom()` 收到的参数（ADR 0230 D5：缩放必须走引擎） */
  zoomed: [] as (number | 'fit-viewport')[],
  /** `canvas.zoom()` 收到的第二参（适配参考点；缺省 = 图形钉在左上角） */
  centers: [] as ({ x: number; y: number } | undefined)[],
  /** 画布容器尺寸（`viewbox().outer`）：0×0 模拟「容器还隐藏」 */
  outer: { width: 1200, height: 800 },
  /** 当前缩放倍率：`viewbox().scale` 的返回值 */
  scale: 1,
  /** 注册过的事件处理器（`canvas.viewbox.changed` 等） */
  handlers: {} as Record<string, (() => void)[]>,
  /** 让下一次 `canvas.zoom('fit-viewport')` 抛 SVGMatrix 非有限值错误（空画布实测现象） */
  fitThrows: false,
  /** 构造引擎时收到的 options（ADR 0251 C9：只读态也要装字号渲染模块） */
  options: null as null | { additionalModules?: unknown[] },
  /** 文档级字号载体（`getDefinitions()`） */
  definitions: { $attrs: {} as Record<string, unknown> },
  /** 渲染器收到的文档级字号（`textRenderer.setDocumentFontSize`） */
  rendererFontSizes: [] as number[],
}))

// 垫片是副作用模块：mock 掉它只是为了让「是否先加载」可观测，真实内容由
// bpmnPolyfills.ts 自己负责（它只 import core-js，没有可断言的行为）
vi.mock('./bpmnPolyfills', () => {
  engine.loadOrder.push('polyfills')
  return {}
})

vi.mock('bpmn-js/lib/NavigatedViewer', () => ({
  default: class StubViewer {
    constructor(options?: { additionalModules?: unknown[] }) {
      engine.loadOrder.push('engine')
      engine.options = options ?? null
    }
    async importXML(xml: string) {
      engine.imported.push(xml)
      if (engine.fail) throw new Error(engine.failWith || 'unparsable content <')
      return { warnings: [] }
    }
    /** 文档级字号载体：真实引擎由 `moddle` 的 `definitions` 提供 */
    getDefinitions() {
      return engine.definitions
    }
    async saveSVG() {
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>' }
    }
    on(event: string, handler: () => void) {
      ;(engine.handlers[event] ??= []).push(handler)
    }
    get(name: string) {
      if (name === 'textRenderer') {
        return {
          setDocumentFontSize: (size: number) => engine.rendererFontSizes.push(size),
          getDocumentFontSize: () => 14,
        }
      }
      if (name === 'zoomScroll') {
        // 放大 / 缩小是相对步进：只有 stepZoom 才是「在当前倍率上前进一档」
        return {
          stepZoom: (delta: number) => {
            engine.zoomed.push(delta)
            engine.scale += delta
            for (const handler of engine.handlers['canvas.viewbox.changed'] ?? []) handler()
          },
        }
      }
      if (name !== 'canvas') return undefined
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
          for (const handler of engine.handlers['canvas.viewbox.changed'] ?? []) handler()
          return engine.scale
        },
        viewbox: () => ({ scale: engine.scale, outer: engine.outer }),
      }
    }
    destroy() {
      engine.destroyed += 1
    }
  },
}))

const DI = 'xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"'

const DIAGRAM = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ${DI} id="d1">
  <bpmn:process id="p1" name="审批流程" />
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="p1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`

const COLLAB = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ${DI} id="d2">
  <bpmn:collaboration id="c1" />
  <bpmn:process id="p1" />
  <bpmn:process id="p2" />
  <bpmndi:BPMNDiagram id="BPMNDiagram_2">
    <bpmndi:BPMNPlane id="BPMNPlane_2" bpmnElement="c1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`

/** 早期空白模板：有流程定义、没有 BPMNDiagram（需求 0214 C4 的历史文档） */
const NO_DI = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d0">
  <bpmn:process id="p0" name="空流程" />
</bpmn:definitions>`

function reset() {
  engine.zoomed = []
  engine.centers = []
  engine.outer = { width: 1200, height: 800 }
  engine.fitThrows = false
  engine.scale = 1
  engine.handlers = {}
  engine.imported = []
  engine.fail = false
  engine.failWith = ''
  engine.destroyed = 0
  engine.loadOrder = []
  engine.options = null
  engine.definitions = { $attrs: {} }
  engine.rendererFontSizes = []
}

/**
 * 截获 `<a download>` 的实际文件名。
 *
 * 不 mock `URL.createObjectURL` 的返回值以外的东西：jsdom 里 `download` 是反射属性，
 * 直接读点击时那个 anchor 的 `download` 值最接近真实行为。
 */
function captureDownloads() {
  const names: string[] = []
  const createObjectURL = vi.fn(() => 'blob:mock')
  const revokeObjectURL = vi.fn()
  Object.assign(URL, { createObjectURL, revokeObjectURL })
  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download)
    })
  return {
    names,
    restore: () => {
      clickSpy.mockRestore()
    },
  }
}

describe('summarizeDiagram', () => {
  it('按 process / collaboration 计数，与后端 diagram_summary 同口径', () => {
    expect(summarizeDiagram(DIAGRAM)).toBe('1 个流程')
    expect(summarizeDiagram(COLLAB)).toBe('2 个流程 · 1 个协作（池 / 泳道）')
  })

  it('无命名空间前缀（默认命名空间）也能计数', () => {
    const plain = '<definitions><process id="p" /><collaboration id="c" /></definitions>'
    expect(summarizeDiagram(plain)).toBe('1 个流程 · 1 个协作（池 / 泳道）')
  })

  it('空正文给 0 个流程而不是空串（顶栏不能显示空白）', () => {
    expect(summarizeDiagram('')).toBe('0 个流程')
  })
})

describe('BpmnViewer', () => {
  it('动态加载引擎、先补垫片、把 XML 原样交给它', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} title="审批流程" />)
    await waitFor(() => expect(engine.imported).toEqual([DIAGRAM]))
    // 垫片必须先求值：Chrome 81 上 structuredClone 缺失会让引擎首次调用 viewbox() 就抛错
    expect(engine.loadOrder).toEqual(['polyfills', 'engine'])
  })

  it('历史文档没有 BPMNDiagram：补空画布后再交给引擎（缺 DI 是「加载失败」的根因）', async () => {
    reset()
    render(<BpmnViewer content={NO_DI} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    expect(engine.imported[0]).toContain('BPMNDiagram')
    expect(engine.imported[0]).toContain('bpmnElement="p0"')
    expect(screen.queryByTestId('bpmn-invalid')).not.toBeInTheDocument()
  })

  it('加载完给徽标与摘要，且渲染出来的是「流程图」而不是白板', async () => {
    reset()
    render(<BpmnViewer content={COLLAB} />)
    expect(screen.getByTestId('bpmn-badge')).toHaveTextContent('流程图')
    await waitFor(() => expect(screen.getByTestId('bpmn-meta')).toHaveTextContent('2 个流程 · 1 个协作'))
  })

  it('XML 不可渲染时降级为可下载的警告，不留白屏', async () => {
    reset()
    engine.fail = true
    render(<BpmnViewer content="{not xml" />)
    const alert = await screen.findByTestId('bpmn-invalid')
    expect(alert).toHaveTextContent('流程图无法渲染')
    expect(alert).toHaveTextContent(/正文仍完整保存在版本里/)
    // 坏数据下仍能拿回原始 XML（这是唯一还能做的处置）
    expect(screen.getByTestId('bpmn-download-xml')).toBeInTheDocument()
    // SVG / PNG 依赖引擎出图，引擎挂了就不该给按钮（点了只会静默失败）
    expect(screen.queryByTestId('bpmn-download-svg')).not.toBeInTheDocument()
    // 内容是坏的：给「重新加载」没有意义，只保留下载出口
    expect(screen.queryByTestId('bpmn-reload')).not.toBeInTheDocument()
  })

  it('引擎 chunk 加载失败与坏正文分开提示，并给「重新加载」', async () => {
    reset()
    engine.fail = true
    engine.failWith = 'Failed to fetch dynamically imported module: /assets/NavigatedViewer-a1.js'
    render(<BpmnViewer content={DIAGRAM} />)
    const alert = await screen.findByTestId('bpmn-invalid')
    expect(alert).toHaveTextContent('流程图引擎加载失败')
    fireEvent.click(screen.getByTestId('bpmn-reload'))
    // jsdom 里 window.location.reload 不可直接调用，只断言按钮存在且点击不抛错
    expect(screen.getByTestId('bpmn-reload')).toBeInTheDocument()
  })

  it('下载 XML 用 .bpmn 扩展名，且文件名按后端同一口径消毒', async () => {
    reset()
    const downloads = captureDownloads()
    render(<BpmnViewer content={DIAGRAM} title="审批/流程: v2" />)
    await waitFor(() => expect(engine.imported.length).toBe(1))
    fireEvent.click(screen.getByTestId('bpmn-download-xml'))
    expect(downloads.names).toEqual(['审批_流程_ v2.bpmn'])
    downloads.restore()
  })

  it('标题为空时回落固定名（不让下载出「.bpmn」这种无名文件）', async () => {
    reset()
    const downloads = captureDownloads()
    render(<BpmnViewer content={DIAGRAM} title="   " />)
    await waitFor(() => expect(engine.imported.length).toBe(1))
    fireEvent.click(screen.getByTestId('bpmn-download-xml'))
    expect(downloads.names).toEqual(['diagram.bpmn'])
    downloads.restore()
  })

  it('allowDownload=false（分享页）时不给任何下载入口', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} allowDownload={false} testIdPrefix="share-bpmn" />)
    await waitFor(() => expect(screen.getByTestId('share-bpmn-meta')).toHaveTextContent('1 个流程'))
    expect(screen.queryByTestId('share-bpmn-download-xml')).not.toBeInTheDocument()
    expect(screen.queryByTestId('share-bpmn-download-svg')).not.toBeInTheDocument()
  })

  it('卸载时销毁引擎（避免路由切走后残留 canvas 与事件监听）', async () => {
    reset()
    const { unmount } = render(<BpmnViewer content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported.length).toBe(1))
    unmount()
    await waitFor(() => expect(engine.destroyed).toBe(1))
  })

  it('正文变化时重新交导（版本切换 / 草稿对比）', async () => {
    reset()
    const { rerender } = render(<BpmnViewer content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported.length).toBe(1))
    rerender(<BpmnViewer content={COLLAB} />)
    await waitFor(() => expect(engine.imported).toEqual([DIAGRAM, COLLAB]))
  })

  it('缩放走引擎 `canvas.zoom()`，不再有 CSS 两态（ADR 0230 D5 / I1）', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} />)
    // 控制簇只在引擎 ready 后渲染：先等它出现，否则会与动态 import 抢跑
    expect(await screen.findByTestId('bpmn-zoom-in')).toBeInTheDocument()
    const canvas = screen.getByTestId('bpmn-canvas')
    // CSS 两态已退役：画布类名不再随缩放变化
    expect(canvas.className).toBe('cn-bpmn-view-canvas')

    fireEvent.click(screen.getByTestId('bpmn-zoom-in'))
    fireEvent.click(screen.getByTestId('bpmn-zoom-out'))
    fireEvent.click(screen.getByTestId('bpmn-fit'))
    // 初始 fit（导入后）+ 点击的三次：放大 / 缩小走 `zoomScroll.stepZoom(±1)`，
    // 适应画布走 `canvas.zoom('fit-viewport')`；不再把 ±1 当绝对倍率传给 canvas。
    expect(engine.zoomed).toEqual(['fit-viewport', 1, -1, 'fit-viewport'])
    expect(engine.imported.length).toBe(1)
    expect(canvas.className).toBe('cn-bpmn-view-canvas')
  })

  it('初始适配与「适应画布」都按视口中心居中（不再钉在左上角）', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} />)
    expect(await screen.findByTestId('bpmn-fit')).toBeInTheDocument()
    // 导入完成后那次适配：参考点 = 视口中心（1200×800 → 600,400），引擎据此把图形
    // 中心对齐视口中心；不传参考点时 diagram-js 直接把 viewbox 归零，图形贴左上角。
    await waitFor(() => expect(engine.centers[0]).toEqual({ x: 600, y: 400 }))
    fireEvent.click(screen.getByTestId('bpmn-fit'))
    await waitFor(() =>
      expect(engine.centers[engine.centers.length - 1]).toEqual({ x: 600, y: 400 }),
    )
  })

  it('容器还不可测量时不传参考点（0×0 时不把 viewbox 推到无穷远）', async () => {
    reset()
    engine.outer = { width: 0, height: 0 }
    render(<BpmnViewer content={DIAGRAM} />)
    await waitFor(() => expect(engine.imported).toHaveLength(1))
    await waitFor(() => expect(engine.centers.length).toBeGreaterThan(0))
    expect(engine.centers.every(c => c === undefined)).toBe(true)
  })

  it('缩放读数来自 `canvas.viewbox().scale`，随引擎事件刷新（I1 单一缩放源）', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} />)
    expect(await screen.findByTestId('bpmn-zoom-readout')).toHaveTextContent('100%')
    engine.scale = 1.5
    for (const handler of engine.handlers['canvas.viewbox.changed'] ?? []) handler()
    expect(await screen.findByTestId('bpmn-zoom-readout')).toHaveTextContent('150%')
  })

  it('空画布 fit-viewport 抛 SVGMatrix 非有限值时不把文档判成「无法渲染」', async () => {
    // 回归：实测报错「Failed to execute 'scale' on 'SVGMatrix': The provided float value is
    // non-finite」，页面同时显示「正文里缺少图形信息（BPMNDiagram）或 XML 不可解析」——
    // 正文其实是好的，错的是把视图适配的异常当成了导入失败。
    reset()
    engine.fitThrows = true
    render(<BpmnViewer content={DIAGRAM} />)

    // 文档必须渲染成 ready（画布可见），不得出现 invalid 警告
    expect(await screen.findByTestId('bpmn-canvas')).toBeInTheDocument()
    expect(screen.queryByTestId('bpmn-invalid')).not.toBeInTheDocument()
    // 缩放控件仍可用（适配失败只影响「居中」，不影响阅读）
    expect(await screen.findByTestId('bpmn-zoom-in')).toBeInTheDocument()
  })

  it('点击「适应画布」遇到非有限值也不抛错（只回落视图）', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} />)
    expect(await screen.findByTestId('bpmn-fit')).toBeInTheDocument()
    engine.fitThrows = true
    fireEvent.click(screen.getByTestId('bpmn-fit'))
    // 页面仍然可用，读数不为 NaN%
    expect(screen.getByTestId('bpmn-zoom-readout')).not.toHaveTextContent('NaN')
  })

  it('只读态仍提供缩放与适应画布（无编辑类控件）', async () => {
    reset()
    render(<BpmnViewer content={DIAGRAM} />)
    expect(await screen.findByTestId('bpmn-controls')).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-zoom-in')).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-zoom-out')).toBeInTheDocument()
    expect(screen.getByTestId('bpmn-fit')).toBeInTheDocument()
    // 编辑类控件（撤销 / 排布 / 对齐 / 吸附）在只读态不渲染
    expect(screen.queryByTestId('bpmn-undo')).not.toBeInTheDocument()
    expect(screen.queryByTestId('bpmn-auto-layout')).not.toBeInTheDocument()
  })
})
