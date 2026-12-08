/**
 * 正式流程图（BPMN 2.0）编辑态容器（ADR 0212 P2）。
 *
 * 与白板（`scene/SceneEditorView.tsx`）同构的宿主契约：引擎在 chunk 内动态加载，
 * 宿主持一个 ref 句柄，保存前向引擎索取**当前**正文，落库成功后告知引擎「已同步」。
 *
 * 三条硬约束：
 * 1. **lazy**：`Modeler`（P0 实测 170 KiB gzip）与查看器（58 KiB）分开打包，
 *    只读场景绝不加载编辑器（H31）。
 * 2. **Chromium 81**：`structuredClone` / `Object.hasOwn` 由 `bpmnPolyfills.ts`
 *    先于引擎加载——`Canvas.prototype.viewbox()` 在缓存命中时无 typeof 守卫。
 * 3. **不静默丢改动**：引擎不可用 / 单次取正文失败时回落到最近一次已知正文，
 *    并回报 `onEngineUnavailable`，由宿主降级到只读视图。
 *
 * 脏标记来自引擎的 `commandStack.changed` 事件：用户的编辑只存在于引擎内存，
 * 宿主的 `content` state 要等保存 / 提交才更新，不订阅这个事件「保存」按钮会永远禁用。
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Alert, Space, Tag, Tooltip, Button, Modal } from 'antd'
import {
  AlignLeftOutlined,
  ApartmentOutlined,
  CompressOutlined,
  DownloadOutlined,
  DragOutlined,
  FontSizeOutlined,
  FunctionOutlined,
  NodeIndexOutlined,
  RedoOutlined,
  ReloadOutlined,
  RollbackOutlined,
  UndoOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons'

import { classifyBpmnFailure, ensureBpmnDiagram, type BpmnFailure } from './bpmnDocument'
import { bpmnTranslateModule } from './bpmnI18n'
import { fitViewport, watchViewport, type EngineCanvas } from './bpmnCanvas'
import CanvasControls from './CanvasControls'
import BpmnFontSizePanel from './BpmnFontSizePopover'
import {
  applyDocumentFontSize,
  executeSetLabelFontSize,
  readDocumentFontSizeFromEngine,
  readSelectionFontSize,
  registerLabelFontCommand,
  DEFAULT_LABEL_FONT_SIZE as DEFAULT_LABEL_FONT_SIZE_FALLBACK,
  type LabelFontElement,
} from './bpmnLabelFont'
import { bpmnLabelFontModule } from './bpmnLabelRenderer'
import { autoLayoutBlock, layoutBpmn } from './bpmnAutoLayout'
import 'bpmn-js/dist/assets/diagram-js.css'
import 'bpmn-js/dist/assets/bpmn-js.css'
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css'
import './BpmnEditor.css'

/**
 * 引擎最小接口（只声明用到的部分，避免把 bpmn-js 类型拖进宿主编译单元）。
 *
 * `get` 是引擎的服务取用口：画布控件按需取 `canvas` / `editorActions` / `commandStack` 等
 * （ADR 0230 D2 / D4），不在这里逐个展开服务类型。
 */
interface BpmnModelerInstance {
  importXML: (xml: string) => Promise<{ warnings: unknown[] }>
  saveXML: (options?: { format?: boolean }) => Promise<{ xml: string | undefined }>
  saveSVG: () => Promise<{ svg: string | undefined }>
  on: (event: string, handler: (event?: unknown) => void) => void
  get: (name: string) => unknown
  destroy: () => void
}

/** 引擎 `editorActions` 服务（撤销 / 重做 / 定位 / 相对缩放的官方入口，D2）
 *
 * diagram-js 15 的 EditorActions 只有 `trigger(action, opts)`，动作参数放在 `opts`：
 * - `trigger('stepZoom', { value: 1 })` 相对步进放大 / 缩小（`zoomScroll.stepZoom`）；
 * - `trigger('undo' | 'redo' | 'selectElements')` 无参数。
 * 直接把数字传给动作会把 `opts.value` 变成 undefined，缩放静默失效。
 *
 * 注意「适应画布」**不走**这个入口：动作版是 `canvas.zoom('fit-viewport')`，不带参考点
 * 时引擎把图形钉在左上角。居中口径统一在 `bpmnCanvas.fitViewport`（与只读视图共用）。
 */
interface EngineEditorActions {
  trigger: (
    action: 'undo' | 'redo' | 'selectElements' | 'stepZoom',
    opts?: { value?: number },
  ) => unknown
}

/** 引擎 `commandStack` 服务：撤销 / 重做的**可用态**唯一来源（D2 / I2） */
interface EngineCommandStack {
  canUndo: () => boolean
  canRedo: () => boolean
}

/** 引擎 `selection` 服务：选中集（对齐 / 分布的门槛判定要用，D4） */
interface EngineSelection {
  get: () => Array<{ id?: string }>
}

/** 引擎 `alignElements` / `distributeElements` / `gridSnapping` 服务（D4 / C5） */
interface EngineAlignElements {
  trigger: (elements: Array<{ id?: string }>, type: string) => void
}
interface EngineDistributeElements {
  trigger: (elements: Array<{ id?: string }>, axis: 'x' | 'y') => void
}
interface EngineGridSnapping {
  isActive: () => boolean
  toggleActive: () => void
}

export interface BpmnEditorHandle {
  /** 向引擎索取**当前**正文（保存 / 提交前调用）；引擎不可用时回落最近已知正文 */
  getDiagram: () => Promise<string>
  /** 告知引擎「当前画布已落库」：清掉脏标记 */
  markSynced: () => void
}

export interface BpmnEditorProps {
  /** 已保存的 BPMN 2.0 XML */
  content: string
  title?: string
  /** 引擎层只读（归档 / 无编辑权由宿主另行判定） */
  readOnly?: boolean
  /** 引擎回报有改动（宿主「未保存」提示用） */
  onDirtyChange?: (dirty: boolean) => void
  /** 引擎不可用（加载失败 / 导入失败）：宿主可据此降级为只读视图 */
  onEngineUnavailable?: (reason: string) => void
  /** 下载 SVG（与只读视图同一引擎出图） */
  onDownloadSvg?: () => void
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

function safeName(title: string | undefined, fallback: string): string {
  return (title ?? '').replace(/[\\/:*?"<>|]/g, '_').trim() || fallback
}

/** 流程元素计数（排布前后对比，用来算「N 个元素未参与」） */
function flowElementCount(xml: string): number {
  return (
    xml.match(
      /<(?:\w+:)?(?:task|userTask|serviceTask|scriptTask|sendTask|receiveTask|manualTask|businessRuleTask|callActivity|subProcess|transaction|startEvent|endEvent|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|exclusiveGateway|parallelGateway|inclusiveGateway|eventBasedGateway|complexGateway|sequenceFlow|messageFlow|participant|lane|dataObjectReference|dataStoreReference|textAnnotation|group|association)[\s/>]/g,
    )?.length ?? 0
  )
}

/**
 * 排布后的提示条文案（边界 2 / 3）：库不参与分组 / 文本注释 / 关联 / 消息流，
 * 且子流程按折叠处理。元素数对得上时仍提示子流程折叠，因为那会改变可见形态。
 */
function layoutNoticeFor(before: string, after: string): string {
  const missing = Math.max(0, flowElementCount(before) - flowElementCount(after))
  const parts = ['已重新排布，可用「撤销排布」回到操作前']
  if (missing > 0) parts.push(`${missing} 个元素未参与排布（注释 / 分组 / 关联 / 消息流）`)
  if (/<(?:\w+:)?subProcess[\s/>]/.test(before)) parts.push('子流程已按折叠处理')
  return parts.join('；')
}

const BpmnEditor = forwardRef<BpmnEditorHandle, BpmnEditorProps>(function BpmnEditor(
  { content, title, readOnly = false, onDirtyChange, onEngineUnavailable, onDownloadSvg },
  ref,
) {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const instanceRef = useRef<BpmnModelerInstance | null>(null)
  /** 最近一次从引擎拿到的正文：取正文失败时的兜底（不静默丢改动） */
  const latestXmlRef = useRef(content)
  const [engineReady, setEngineReady] = useState(false)
  const [engineFailed, setEngineFailed] = useState<BpmnFailure | null>(null)
  const [dirty, setDirty] = useState(false)
  /** 缩放读数（百分比整数）：唯一来源是 `canvas.viewbox().scale`（I1），不另存倍率 */
  const [zoomPercent, setZoomPercent] = useState(100)
  /**
   * 撤销 / 重做可用态。**只读引擎** `commandStack.canUndo/canRedo`（I2），
   * 前端不维护自己的历史栈；引擎每次命令后发 `commandStack.changed`，据此刷新。
   */
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  /** 网格吸附开关态：唯一来源 `gridSnapping.isActive()`（不另存偏好） */
  const [gridSnap, setGridSnap] = useState(true)
  /** 选中元素数：对齐需 ≥2、分布需 ≥3（引擎内部行为，按钮层必须先判，D4 / 边界 7） */
  const [selectionCount, setSelectionCount] = useState(0)
  /**
   * 字号面板读数（ADR 0251 C10）：文档值 / 选中集值（`null` 都跟随文档、`'mixed'` 不一致）。
   * 只存**读数**，真值始终从引擎与 `$attrs` 重新解析（I1）。
   */
  const [labelFontDocumentSize, setLabelFontDocumentSize] = useState(DEFAULT_LABEL_FONT_SIZE_FALLBACK)
  const [labelFontSelectionSize, setLabelFontSelectionSize] = useState<number | 'mixed' | null>(null)
  /** 字号变更失败时的可见提示（I4：不静默失败） */
  const [labelFontNotice, setLabelFontNotice] = useState<string | null>(null)
  /**
   * 排布前的 XML 快照。`importXML` 会清空命令栈，`undo()` 回不到排布前（D3），
   * 所以「撤销排布」是「拿快照再导入一次」，且只保留一级（再排一次覆盖快照）。
   */
  const [layoutSnapshot, setLayoutSnapshot] = useState<string | null>(null)
  const [layoutPending, setLayoutPending] = useState(false)
  /** 排布后提示条：未参与排布的元素数 / 子流程折叠说明（边界 2 / 3） */
  const [layoutNotice, setLayoutNotice] = useState<string | null>(null)
  /** 排布确认框开关：受控 Modal（静态 Modal.confirm 拿不到 App context，也不可测） */
  const [confirmLayout, setConfirmLayout] = useState(false)
  /** 递增的挂载代次：reload 时用它让旧实例的异步回调失效 */
  const mountSeqRef = useRef(0)
  /**
   * 宿主回调放进 ref：`DocumentEditorPage` 每次渲染都会传新的箭头函数，
   * 若把它们写进 `mount` 的依赖，每次父组件重渲染都会重建引擎实例，
   * 刚拖出来的图形连同脏标记一起被抹掉（实测症状：标签一直停在「已同步」）。
   */
  const onDirtyChangeRef = useRef(onDirtyChange)
  const onEngineUnavailableRef = useRef(onEngineUnavailable)

  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange
    onEngineUnavailableRef.current = onEngineUnavailable
  })

  /**
   * 从引擎刷新「可用态」四件套：撤销 / 重做 / 选中数 / 吸附态，并顺带刷新字号读数
   * （ADR 0251 C10）。所有值都读引擎服务（I2 / I1），宿主只做展示。
   */
  const syncEngineState = useCallback(() => {
    const modeler = instanceRef.current
    if (!modeler) return
    const stack = modeler.get('commandStack') as EngineCommandStack | undefined
    const selection = modeler.get('selection') as EngineSelection | undefined
    const snapping = modeler.get('gridSnapping') as EngineGridSnapping | undefined
    try {
      setCanUndo(stack?.canUndo() ?? false)
      setCanRedo(stack?.canRedo() ?? false)
      const selected = (selection?.get() ?? []) as LabelFontElement[]
      setSelectionCount(selected.length)
      setGridSnap(snapping?.isActive() ?? true)
      // 字号读数：文档级经 `getDefinitions()` 解析（不自己读 XML），元素级经同一入口
      setLabelFontDocumentSize(readDocumentFontSizeFromEngine(modeler as never))
      setLabelFontSelectionSize(readSelectionFontSize(selected))
    } catch {
      // 引擎销毁中的事件：保留上一次可用态
    }
  }, [])

  const reportDirty = useCallback((next: boolean) => {
    setDirty(prev => (prev === next ? prev : next))
    onDirtyChangeRef.current?.(next)
  }, [])

  /**
   * 排布是否被阻塞：**复用唯一判定入口**（I4），JSX 不重写规则。
   * 用已保存正文做判定：排布按钮的可用态不该等用户取一次引擎正文才有答案。
   * `engineFailed` 参与判定，所以引擎挂掉时按钮同样禁用并说明原因。
   */
  const layoutBlocker = engineFailed
    ? { reason: 'engine-unavailable' as const, message: '编辑器引擎不可用，重载后可重试' }
    : autoLayoutBlock(latestXmlRef.current, { engineAvailable: engineReady })

  /** 向引擎索取当前正文（不抛错：失败回落最近已知正文，与 getDiagram 同口径） */
  const latestXml = useCallback(async (): Promise<string> => {
    const modeler = instanceRef.current
    if (!modeler || !engineReady || engineFailed) return latestXmlRef.current
    try {
      const { xml } = await modeler.saveXML({ format: true })
      if (typeof xml === 'string') latestXmlRef.current = xml
      return latestXmlRef.current
    } catch {
      return latestXmlRef.current
    }
  }, [engineReady, engineFailed])

  const mount = useCallback(async () => {
    const container = canvasRef.current
    if (!container) return
    const seq = ++mountSeqRef.current

    // 卸载 / 重载：先销毁旧实例，避免两个画布叠在同一个容器里
    instanceRef.current?.destroy()
    instanceRef.current = null
    setEngineReady(false)
    setEngineFailed(null)
    reportDirty(false)

    try {
      // 垫片必须在引擎之前求值：见文件头约束 2
      await import('./bpmnPolyfills')
      const { default: Modeler } = await import('bpmn-js/lib/Modeler')
      if (seq !== mountSeqRef.current) return
      // 不再显式传 `keyboard.bindTo`：当前 diagram-js 已移除该配置（传了会打一条
      // 「unsupported configuration」错误），键盘绑定随容器隐式生效（需求 0214 C4）
      // 调色板（左侧可拖拽元素）的 title 由引擎调 `translate()` 生成：挂中文词表后
      // 渲染出来就是中文说明 tooltip，未命中的条目回退英文。
      const modeler = new Modeler({
        container,
        // 字号渲染模块与中文词表一同注入：三端（编辑 / 只读 / 分享）共用同一份模块（C5）
        additionalModules: [bpmnTranslateModule, bpmnLabelFontModule],
      }) as unknown as BpmnModelerInstance
      instanceRef.current = modeler
      // 命令注册必须早于首次 importXML：导入后用户可能立刻按 Ctrl+Z
      registerLabelFontCommand(modeler as never)

      modeler.on('commandStack.changed', () => {
        if (seq !== mountSeqRef.current) return
        reportDirty(true)
        // 可用态跟着命令栈走：撤销一条后 canRedo 变 true、canUndo 可能变 false（I2）
        syncEngineState()
      })

      // 选中集变化：对齐 / 分布按钮的可用态只看它（边界 7）
      modeler.on('selection.changed', () => {
        if (seq !== mountSeqRef.current) return
        syncEngineState()
      })

      // 缩放读数：引擎在滚轮 / 按钮 / 适应画布后都会发 `canvas.viewbox.changed`，
      // 订阅它是唯一不漏的读法（自己记倍率会与滚轮缩放漂移，I1）。
      modeler.on('canvas.viewbox.changed', () => {
        if (seq !== mountSeqRef.current) return
        const canvas = modeler.get('canvas') as EngineCanvas | undefined
        try {
          setZoomPercent(Math.round((canvas?.viewbox().scale ?? 1) * 100))
        } catch {
          // 引擎销毁中的事件：忽略，读数保留上一次
        }
      })

      // 历史文档（早期空白模板）没有 BPMNDiagram：补空画布后再交给引擎，
      // 否则 bpmn-js 直接抛「no diagram to display」，页面显示「加载失败」
      await modeler.importXML(ensureBpmnDiagram(content))
      if (seq !== mountSeqRef.current) return
      latestXmlRef.current = content
      // 正文里的文档级字号推给渲染器（ADR 0251 D4：不重建引擎，改同一份 style 对象）
      applyDocumentFontSize(modeler as never)
      // 导入过程本身会触发一次 commandStack.changed（初始命令），落库基线要在此之后复位
      reportDirty(false)
      syncEngineState()
      setEngineReady(true)
    } catch (err) {
      if (seq !== mountSeqRef.current) return
      const failure = classifyBpmnFailure(err)
      setEngineFailed(failure)
      onEngineUnavailableRef.current?.(failure.detail)
    }
  }, [content, reportDirty, syncEngineState])

  useEffect(() => {
    void mount()
    return () => {
      mountSeqRef.current += 1
      instanceRef.current?.destroy()
      instanceRef.current = null
    }
    // 正文变化（版本切换 / 丢弃草稿后重载）时重建实例：引擎没有可靠的「原地替换」入口
  }, [mount])

  /**
   * 视图适配：**必须在画布可见之后**（ready 前容器带 `hidden`，0×0，引擎算出的倍率是
   * 0 / NaN，图形只能停在左上角）。effect 在 ready 那次提交后运行，尺寸已可读，
   * `fitViewport` 才能按视口中心居中；reload / 换正文重建引擎时会再跑一次。
   * 适配失败只影响视图：`fitViewport` 内部已兜异常，不改 state。
   */
  useEffect(() => {
    if (!engineReady) return
    const canvas = () => instanceRef.current?.get('canvas') as EngineCanvas | undefined
    const fit = () => fitViewport(canvas())
    fit()
    // 与查看态同一策略：视口定型（含 0×0 → 有尺寸、右栏展开导致收窄）前保持居中适配
    return watchViewport(canvasRef.current, fit)
  }, [engineReady])

  // 只读态切换：bpmn-js Modeler 没有 viewModeEnabled，改用禁用调色板与拖拽的模块开关
  useEffect(() => {
    const modeler = instanceRef.current as unknown as { get?: (name: string) => unknown } | null
    if (!modeler?.get) return
    const palette = modeler.get('palette') as { _container?: HTMLElement } | undefined
    const container = palette?._container
    if (!container) return
    container.style.display = readOnly ? 'none' : ''
  }, [readOnly, engineReady])

  /**
   * 调色板悬浮提示：diagram-js 15 的 `Palette` 只给条目写 `aria-label`（供读屏），
   * **不写 `title`**，所以鼠标悬停在可拖拽元素上什么提示都没有。
   *
   * 这里把引擎给出的标签（已被 `bpmnI18n` 换成中文说明）复制到 `data-cn-tip`，
   * 由 `BpmnEditor.css` 渲染成贴着条目的提示气泡。为什么不直接写 `title`：
   * 原生 tooltip 有约 1 秒延迟且样式不可控，与全站 antd Tooltip 的观感差太远。
   */
  useEffect(() => {
    if (!engineReady) return
    const modeler = instanceRef.current as unknown as { get?: (name: string) => unknown } | null
    const palette = modeler?.get?.('palette') as { _container?: HTMLElement } | undefined
    const container = palette?._container
    if (!container) return
    for (const entry of Array.from(container.querySelectorAll<HTMLElement>('.entry[data-action]'))) {
      const label = entry.getAttribute('aria-label')
      if (label) entry.setAttribute('data-cn-tip', label)
    }
  }, [engineReady])

  /**
   * 自动排布：确认 → 存快照 → 排布 → 再导入。
   *
   * 三个必须做对的地方：
   * 1. **先存快照**：`importXML` 清空命令栈，事后没法 `undo()` 回排布前（D3 / 边界 4）。
   * 2. **排布后显式保持 dirty**：`importXML` 会发一次初始 `commandStack.changed`，宿主
   *    原本在导入后复位脏标记；排布路径必须重新置 true，否则用户以为没改动（边界 5）。
   * 3. **未参与排布的元素要说明**：库不处理分组 / 文本注释 / 关联 / 消息流，且子流程按
   *    折叠处理；静默产出「少了几条线」的图比拒绝更糟（边界 2 / 3）。
   */
  const runAutoLayout = useCallback(async () => {
    const modeler = instanceRef.current
    if (!modeler || layoutPending) return
    const before = await latestXml()
    const block = autoLayoutBlock(before, { engineAvailable: !engineFailed })
    if (block) {
      setLayoutNotice(block.message)
      return
    }
    setLayoutPending(true)
    try {
      const next = await layoutBpmn(before)
      setLayoutSnapshot(before)
      await modeler.importXML(ensureBpmnDiagram(next))
      // 导入后复位脏标记是既有逻辑；排布是真实改动，必须显式置脏（边界 5）
      reportDirty(true)
      latestXmlRef.current = next
      syncEngineState()
      setLayoutNotice(layoutNoticeFor(before, next))
    } catch (err) {
      setLayoutNotice(`自动排布失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setLayoutPending(false)
    }
  }, [engineFailed, layoutPending, latestXml, reportDirty, syncEngineState])

  /**
   * 自动排布入口：先确认再执行。排布会重写正文（DI 坐标段），
   * 且 `undo()` 回不去，所以必须在动手前让用户点一次（边界 4 / I4）。
   */
  const handleAutoLayout = useCallback(async () => {
    const modeler = instanceRef.current
    if (!modeler || layoutPending) return
    const before = await latestXml()
    const block = autoLayoutBlock(before, { engineAvailable: !engineFailed })
    if (block) {
      setLayoutNotice(block.message)
      return
    }
    setConfirmLayout(true)
  }, [engineFailed, latestXml, layoutPending])

  /** 确认框点「排布」：关框再执行（排布是异步且会重导，避免遮罩期间两次点击） */
  const confirmAndLayout = useCallback(() => {
    setConfirmLayout(false)
    void runAutoLayout()
  }, [runAutoLayout])

  /** 撤销排布：拿快照再导入（不是 `undo()`，D3）；只保留一级 */
  const handleUndoLayout = useCallback(async () => {
    const modeler = instanceRef.current
    if (!modeler || !layoutSnapshot) return
    await modeler.importXML(ensureBpmnDiagram(layoutSnapshot))
    reportDirty(true)
    latestXmlRef.current = layoutSnapshot
    setLayoutSnapshot(null)
    setLayoutNotice(null)
    syncEngineState()
  }, [layoutSnapshot, reportDirty, syncEngineState])

  /** 撤销 / 重做：只经引擎 `editorActions`（I2），前端不缓存历史 */
  const handleHistory = useCallback((action: 'undo' | 'redo') => {
    const modeler = instanceRef.current
    if (!modeler) return
    const actions = modeler.get('editorActions') as EngineEditorActions | undefined
    actions?.trigger(action)
  }, [])

  /** 网格吸附开关：读引擎态再 toggle，不自己维护布尔值（否则与引擎分叉） */
  const handleToggleSnap = useCallback(() => {
    const modeler = instanceRef.current
    if (!modeler) return
    const snapping = modeler.get('gridSnapping') as EngineGridSnapping | undefined
    snapping?.toggleActive()
    setGridSnap(snapping?.isActive() ?? true)
  }, [])

  /**
   * 一次字号变更（ADR 0251 D5）：**只能**经 `cn.setLabelFontSize` 命令（I2）。
   *
   * 三种入口共用它（文档级 / 应用到选中 / 清除选中差异只在参数），否则又会出多份写入口。
   * 失败返回 false，由 UI 报错，不假装成功（I4）。
   */
  const applyLabelFontSize = useCallback(
    (options: { scope: 'document' | 'elements'; size: number | null }) => {
      const modeler = instanceRef.current
      if (!modeler) return false
      const elements =
        options.scope === 'elements'
          ? ((modeler.get('selection') as EngineSelection | undefined)?.get() ?? []) as LabelFontElement[]
          : undefined
      const ok = executeSetLabelFontSize(modeler as never, { ...options, elements })
      if (!ok) {
        setLabelFontNotice('字号没有生效：编辑器未就绪或未选中元素，请重新载入后重试')
        return false
      }
      setLabelFontNotice(null)
      // 命令栈会发 `commandStack.changed`，读数在 `syncEngineState` 里刷新；
      // 但「应用文档字号到选中」会改选中集读数而不改文档值，这里补一次刷新。
      syncEngineState()
      return true
    },
    [syncEngineState],
  )

  /** 定位到选中：无选中时按钮已置灰，这里只做一次保护 */
  const handleLocateSelection = useCallback(() => {
    const modeler = instanceRef.current
    if (!modeler) return
    const actions = modeler.get('editorActions') as EngineEditorActions | undefined
    actions?.trigger('selectElements')
  }, [])

  /** 对齐 / 分布：门槛（≥2 / ≥3）由按钮层先判（引擎会直接 return，点了没反应） */
  const handleAlign = useCallback((kind: 'left' | 'right' | 'top' | 'bottom' | 'center') => {
    const modeler = instanceRef.current
    if (!modeler) return
    const selection = (modeler.get('selection') as EngineSelection | undefined)?.get() ?? []
    if (selection.length < 2) return
    ;(modeler.get('alignElements') as EngineAlignElements | undefined)?.trigger(selection, kind)
  }, [])

  const handleDistribute = useCallback((axis: 'x' | 'y') => {
    const modeler = instanceRef.current
    if (!modeler) return
    const selection = (modeler.get('selection') as EngineSelection | undefined)?.get() ?? []
    if (selection.length < 3) return
    ;(modeler.get('distributeElements') as EngineDistributeElements | undefined)?.trigger(selection, axis)
  }, [])

  /**
   * 按引擎倍率缩放。`'fit-viewport'` 走与只读视图同一套「适配 + 居中」
   * （`bpmnCanvas.fitViewport`），不自己求图形包围盒；相对步进仍交给引擎的
   * `editorActions.stepZoom`（D2）。
   *
   * 空画布时引擎算出的缩放是 `NaN` / `Infinity`，`SVGMatrix.scale` 会抛
   * 「The provided float value is non-finite」。两条路径都已兜住：否则用户点一次
   * 「适应画布」就把编辑器打到异常态（与只看不编辑的场景同样脆）。
   */
  const handleZoom = useCallback((next: number | 'fit-viewport') => {
    const modeler = instanceRef.current
    if (!modeler) return
    const canvas = modeler.get('canvas') as EngineCanvas | undefined
    if (next === 'fit-viewport') {
      fitViewport(canvas)
      return
    }
    try {
      const actions = modeler.get('editorActions') as EngineEditorActions | undefined
      actions?.trigger('stepZoom', { value: next })
    } catch {
      // 缩放失败只影响视图，不得打断编辑（文档内容与脏标记都不受影响）
      try {
        canvas?.zoom(1)
      } catch {
        /* 引擎未就绪：保持现状 */
      }
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      getDiagram: async () => {
        const modeler = instanceRef.current
        if (!modeler || !engineReady || engineFailed) return latestXmlRef.current
        try {
          const { xml } = await modeler.saveXML({ format: true })
          if (typeof xml === 'string') latestXmlRef.current = xml
          return latestXmlRef.current
        } catch {
          // 导出失败不抛给保存链路：宁可保存「已知最新」也不要让用户以为保存成功
          return latestXmlRef.current
        }
      },
      markSynced: () => {
        reportDirty(false)
      },
    }),
    [engineReady, engineFailed, reportDirty],
  )

  const handleReload = useCallback(() => {
    void mount()
  }, [mount])

  const handleDownloadSvg = useCallback(async () => {
    const modeler = instanceRef.current
    if (!modeler) return
    const { svg } = await modeler.saveSVG()
    if (!svg) return
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${safeName(title, 'diagram')}.svg`)
  }, [title])

  return (
    <div className="cn-bpmn-edit" data-testid="bpmn-edit">
      <div className="cn-bpmn-edit-bar">
        <Space size={8} wrap>
          <Tag color="purple" data-testid="bpmn-edit-badge">
            流程图
          </Tag>
          <Tag
            color={readOnly ? 'default' : dirty ? 'warning' : 'default'}
            data-testid="bpmn-edit-dirty-tag"
          >
            {readOnly ? '只读' : dirty ? '未保存' : '已同步'}
          </Tag>
          <span className="cn-bpmn-edit-meta">从左侧拖入节点开始建模</span>
        </Space>
        <Space size={8}>
          <Tooltip title="重新载入编辑器（不改动已保存的正文）">
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={handleReload}
              data-testid="bpmn-edit-reload"
            />
          </Tooltip>
          <Tooltip title="下载 SVG（与当前画布一致）">
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={onDownloadSvg ? () => onDownloadSvg() : () => void handleDownloadSvg()}
              data-testid="bpmn-edit-download-svg"
            >
              SVG
            </Button>
          </Tooltip>
        </Space>
      </div>

      {engineFailed && (
        <Alert
          type="warning"
          showIcon
          data-testid="bpmn-edit-failed"
          title={engineFailed.kind === 'engine' ? '流程图编辑器加载失败' : '流程图缺少图形信息'}
          description={(
            <Space direction="vertical" size={4}>
              <span>
                {engineFailed.kind === 'engine'
                  ? '编辑器引擎没有加载成功（网络问题或页面版本已更新）；点「重新载入」重试。'
                  : `${engineFailed.detail || 'BPMN XML 无法解析'}；正文有节点 / 连线但缺少图形信息（BPMNDiagram），补空画布会把元素藏起来，因此不自动修复。`}
                正文仍完整保存在版本里，可切到查看模式或下载 XML 用外部工具打开。
              </span>
              {engineFailed.kind === 'engine' && (
                <Button size="small" icon={<ReloadOutlined />} data-testid="bpmn-edit-retry" onClick={handleReload}>
                  重新载入
                </Button>
              )}
            </Space>
          )}
        />
      )}

      {/* 画布容器始终存在：引擎需要真实 DOM 才能初始化（加载期隐藏而非卸载）。
          控制簇是它的兄弟节点：引擎会清空容器内容，浮层不能放进去（否则被引擎抹掉）。 */}
      <div className="cn-bpmn-edit-canvas-wrap">
        <div
          ref={canvasRef}
          className="cn-bpmn-edit-canvas"
          data-testid="bpmn-edit-canvas"
          hidden={!engineReady && !engineFailed}
        />
        {/* 提示条与控制簇同处右下角：放进同一个纵向堆叠容器，靠 flex 顺序消除重叠
            （此前两者各自绝对定位，必然打架）。 */}
        <div className="cn-bpmn-edit-overlays">
          {layoutNotice && (
            <Alert
              className="cn-bpmn-edit-layout-notice"
              type="info"
              showIcon
              closable
              onClose={() => setLayoutNotice(null)}
              data-testid="bpmn-edit-layout-notice"
              title={layoutNotice}
            />
          )}
          {labelFontNotice && (
            <Alert
              className="cn-bpmn-edit-layout-notice"
              type="warning"
              showIcon
              closable
              onClose={() => setLabelFontNotice(null)}
              data-testid="bpmn-edit-font-notice"
              title={labelFontNotice}
            />
          )}
        {engineReady && !engineFailed && (
          <CanvasControls
            testId="bpmn-edit-controls"
            groups={
              readOnly
                ? [
                    // 只读态只有「视图」一行（边界 6：编辑类控件不渲染，不是 disabled）
                    [
                      {
                        key: 'zoom-out',
                        label: '缩小（Ctrl + 滚轮）',
                        icon: <ZoomOutOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => handleZoom(-1),
                      },
                      {
                        key: 'zoom-readout',
                        label: '当前缩放',
                        readout: `${zoomPercent}%`,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => {},
                      },
                      {
                        key: 'zoom-in',
                        label: '放大（Ctrl + 滚轮）',
                        icon: <ZoomInOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => handleZoom(1),
                      },
                      {
                        key: 'zoom-fit',
                        label: '适应画布',
                        icon: <CompressOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => handleZoom('fit-viewport'),
                      },
                    ],
                  ]
                : [
                    // 行 1 · 编辑：撤销 / 重做 / 网格吸附
                    [
                      {
                        key: 'undo',
                        label: canUndo ? '撤销（Ctrl + Z）' : '撤销（暂无可撤销的操作）',
                        icon: <UndoOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: !canUndo,
                        onClick: () => handleHistory('undo'),
                      },
                      {
                        key: 'redo',
                        label: canRedo ? '重做（Ctrl + Shift + Z）' : '重做（暂无可重做的操作）',
                        icon: <RedoOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: !canRedo,
                        onClick: () => handleHistory('redo'),
                      },
                      {
                        key: 'snap',
                        label: gridSnap ? '网格吸附：开（点击关闭）' : '网格吸附：关（点击开启）',
                        icon: <DragOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        pressed: gridSnap,
                        onClick: handleToggleSnap,
                      },
                    ],
                    // 行 2 · 布局：定位 / 对齐 / 分布 / 自动排布 / 撤销排布
                    [
                      {
                        key: 'locate',
                        label: selectionCount === 0 ? '定位到选中（先选中元素）' : '定位到选中',
                        icon: <NodeIndexOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: selectionCount === 0,
                        onClick: handleLocateSelection,
                      },
                      {
                        key: 'align',
                        label: selectionCount < 2 ? '左对齐（至少选中 2 个元素）' : '左对齐选中元素',
                        icon: <AlignLeftOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: selectionCount < 2,
                        onClick: () => handleAlign('left'),
                      },
                      {
                        key: 'distribute',
                        label: selectionCount < 3 ? '水平分布（至少选中 3 个元素）' : '水平分布选中元素',
                        icon: <FunctionOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: selectionCount < 3,
                        onClick: () => handleDistribute('x'),
                      },
                      {
                        key: 'auto-layout',
                        label: layoutBlocker ? `自动排布：${layoutBlocker.message}` : '自动排布（重写布局，可撤销）',
                        icon: <ApartmentOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: Boolean(layoutBlocker) || layoutPending,
                        onClick: () => void handleAutoLayout(),
                      },
                      {
                        key: 'undo-layout',
                        label: layoutSnapshot ? '撤销排布（回到操作前的布局）' : '撤销排布（暂无可撤销的排布）',
                        icon: <RollbackOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        disabled: !layoutSnapshot,
                        onClick: () => void handleUndoLayout(),
                      },
                    ],
                    // 行 3 · 视图：缩小 / 读数 / 放大 / 适应画布 / 字号
                    [
                      {
                        key: 'zoom-out',
                        label: '缩小（Ctrl + 滚轮）',
                        icon: <ZoomOutOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => handleZoom(-1),
                      },
                      {
                        key: 'zoom-readout',
                        label: '当前缩放',
                        readout: `${zoomPercent}%`,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => {},
                      },
                      {
                        key: 'zoom-in',
                        label: '放大（Ctrl + 滚轮）',
                        icon: <ZoomInOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => handleZoom(1),
                      },
                      {
                        key: 'zoom-fit',
                        label: '适应画布（图形完整可见）',
                        icon: <CompressOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => handleZoom('fit-viewport'),
                      },
                      {
                        // 字号入口并入「视图」行，不新开第 4 行（ADR 0230 D17 / 0251 D9）
                        key: 'font-size',
                        label: '标签字号（文档级 / 选中元素）',
                        icon: <FontSizeOutlined />,
                        testIdPrefix: 'bpmn-edit-',
                        onClick: () => {},
                        popover: {
                          title: '标签字号',
                          content: (
                            <BpmnFontSizePanel
                              documentSize={labelFontDocumentSize}
                              onDocumentSizeChange={size => applyLabelFontSize({ scope: 'document', size })}
                              selectionCount={selectionCount}
                              selectionSize={labelFontSelectionSize}
                              onApplyToSelection={() =>
                                applyLabelFontSize({ scope: 'elements', size: labelFontDocumentSize })
                              }
                              onClearSelection={() => applyLabelFontSize({ scope: 'elements', size: null })}
                            />
                          ),
                        },
                      },
                    ],
                  ]
            }
          />
        )}
        </div>
      </div>

      {/* 自动排布的确认：排布会重写 DI 坐标且 undo() 回不去，必须先确认（I4 / 边界 4） */}
      <Modal
        open={confirmLayout}
        title="自动排布会重写画布布局"
        okText="排布"
        cancelText="取消"
        onOk={confirmAndLayout}
        onCancel={() => setConfirmLayout(false)}
        destroyOnHidden
      >
        排布后可点「撤销排布」回到操作前的布局；但排布本身不进撤销栈（引擎导入会清空历史）。
      </Modal>
    </div>
  )
})

export default BpmnEditor
