/**
 * 流程图标签字号（ADR 0251）——**唯一判定入口与唯一写入口**.
 *
 * 字号存在 BPMN 正文里（文档数据，不是渲染偏好）：
 * - 文档级：`bpmn:definitions@cn:labelFontSize`（默认 14）
 * - 元素级：任意流程元素 `@cn:fontSize`（缺省继承文档级）
 *
 * 三条必须先理解的实现约束：
 *
 * 1. **写带前缀的属性前必须声明命名空间**。`moddle-xml` 序列化时若找不到 `cn` 前缀的 URI，
 *    只打一条 `no namespace uri given for prefix <cn>` 错误日志并**静默丢弃该属性**
 *    （实测：保存「成功」但内容没了）。因此所有写入都经 `ensureCnNamespace()`。
 * 2. **非法值降级不抛错**（ADR 0251 D11）：外部工具可能写任意值，打开失败比字号不准严重得多。
 * 3. **字号变更走命令栈**（ADR 0251 D5）：`commandStack` 是撤销 / 重做的唯一真相（ADR 0230 I2），
 *    绕过它直接改属性会让「撤销」与「未保存」语义分叉。
 */

/** 私有扩展命名空间（外部工具不认识，但会原样保留） */
export const CN_BPMN_NS = 'https://cndb.example/bpmn'
export const CN_NS_ATTR = 'xmlns:cn'
export const DOCUMENT_FONT_ATTR = 'cn:labelFontSize'
export const ELEMENT_FONT_ATTR = 'cn:fontSize'

/** 默认字号：中文标签在 12 下已偏小，14 是新的单一默认（ADR 0251 D6） */
export const DEFAULT_LABEL_FONT_SIZE = 14
/** 合法区间：超出即视为脏值（降级，不改写用户数据） */
export const LABEL_FONT_MIN = 8
export const LABEL_FONT_MAX = 32
/** UI 提供的档位区间：比合法区间窄，避免用户调到不可用的极端值 */
export const LABEL_FONT_UI_MIN = 12
export const LABEL_FONT_UI_MAX = 24

/** 字号命令名（`commandStack.registerHandler` 的键） */
export const SET_LABEL_FONT_COMMAND = 'cn.setLabelFontSize'

/** BPMN 元素的 moddle 对象最小面：字号只读 / 写 `$attrs` */
export interface LabelFontBusinessObject {
  $attrs?: Record<string, unknown>
}

/** 引擎里的元素（`elementRegistry` / `selection` 交出来的东西） */
export interface LabelFontElement {
  businessObject?: LabelFontBusinessObject
  /** 外部标签元素（`bpmn:TextAnnotation` 等）挂在宿主元素上 */
  label?: LabelFontElement
}

/** `bpmn:definitions` 的 moddle 对象（字号落在它的 `$attrs` 上） */
export interface LabelFontDefinitions extends LabelFontBusinessObject {
  $type?: string
}

/** 引擎最小面：宿主与命令处理器共用，避免把 bpmn-js 类型拖进每个消费方 */
export interface LabelFontEngine {
  get: (name: string) => unknown
  getDefinitions?: () => LabelFontDefinitions | undefined
}

/** 命令上下文（`preExecute` 回填 `previous` 供 `revert` 使用） */
export interface SetLabelFontSizeContext {
  definitions: LabelFontDefinitions
  /** `document` = 整份流程图；`elements` = 选中元素 */
  scope: 'document' | 'elements'
  elements?: LabelFontElement[]
  /** `null` = 清除元素级字号（回落到文档级） */
  size: number | null
  previous?: {
    documentSize: number | null
    elements: Array<{ element: LabelFontElement; size: number | null }>
  }
}

/**
 * 解析单个字号值：非法 / 越界返回 `null`（不抛错，ADR 0251 D11）。
 *
 * 接受数字或数字前缀字符串（`"16px"` 这类外部工具写出的脏值能读出来就用），
 * 四舍五入到整数后再夹取区间。
 */
export function parseFontSize(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const raw = typeof value === 'number' ? value : Number.parseFloat(String(value).trim())
  if (!Number.isFinite(raw)) return null
  const size = Math.round(raw)
  if (size < LABEL_FONT_MIN || size > LABEL_FONT_MAX) return null
  return size
}

/** 文档级字号（缺省 / 非法都回落到默认值） */
export function readDocumentFontSize(definitions: LabelFontDefinitions | undefined): number {
  return parseFontSize(definitions?.$attrs?.[DOCUMENT_FONT_ATTR]) ?? DEFAULT_LABEL_FONT_SIZE
}

/** 元素自身的字号；`null` = 跟随文档级 */
export function readElementFontSize(element: LabelFontElement | undefined): number | null {
  return parseFontSize(element?.businessObject?.$attrs?.[ELEMENT_FONT_ATTR])
}

/**
 * 最终字号（ADR 0251 I1 的唯一入口）：元素级 → 文档级 → 默认 14。
 *
 * 渲染器、UI 回显、导出全部走这里，不得各自读 `$attrs`。
 */
export function resolveLabelFontSize(
  element: LabelFontElement | undefined,
  documentFontSize: number | undefined,
): number {
  const own = readElementFontSize(element)
  if (own !== null) return own
  return parseFontSize(documentFontSize) ?? DEFAULT_LABEL_FONT_SIZE
}

/**
 * 补 `xmlns:cn` 声明（幂等）。**写任何 `cn:*` 属性前必须先调它**，
 * 否则 moddle 导出会静默丢弃该属性（见文件头约束 1）。
 */
export function ensureCnNamespace(definitions: LabelFontDefinitions | undefined): boolean {
  if (!definitions) return false
  const attrs = (definitions.$attrs ??= {})
  if (attrs[CN_NS_ATTR] !== CN_BPMN_NS) attrs[CN_NS_ATTR] = CN_BPMN_NS
  return true
}

/** 写文档级字号；`null` 删除属性（回到默认 14）。返回实际写入值 */
export function setDocumentFontSize(
  definitions: LabelFontDefinitions | undefined,
  size: number | null,
): number | null {
  if (!definitions) return null
  ensureCnNamespace(definitions)
  const attrs = (definitions.$attrs ??= {})
  const next = parseFontSize(size)
  if (next === null) delete attrs[DOCUMENT_FONT_ATTR]
  else attrs[DOCUMENT_FONT_ATTR] = String(next)
  return next
}

/** 写元素级字号；`null` 删除属性。返回实际写入值 */
export function setElementFontSize(
  element: LabelFontElement | undefined,
  size: number | null,
): number | null {
  const businessObject = element?.businessObject
  if (!businessObject) return null
  const attrs = (businessObject.$attrs ??= {})
  const next = parseFontSize(size)
  if (next === null) delete attrs[ELEMENT_FONT_ATTR]
  else attrs[ELEMENT_FONT_ATTR] = String(next)
  return next
}

/** 选中集的字号读数：`null` = 未选中；`'mixed'` = 不一致（ADR 0251 C10） */
export function readSelectionFontSize(elements: LabelFontElement[]): number | 'mixed' | null {
  if (elements.length === 0) return null
  const first = readElementFontSize(elements[0])
  return elements.every(element => readElementFontSize(element) === first) ? first : 'mixed'
}

/** 控件面：引擎 `textRenderer` 上由 `bpmnLabelRenderer` 补的两个方法 */
interface FontAwareTextRenderer {
  setDocumentFontSize?: (size: number) => void
  getDocumentFontSize?: () => number
}

/** 从引擎读文档级字号（`definitions` 由引擎给，宿主不自己解析 XML） */
export function readDocumentFontSizeFromEngine(engine: LabelFontEngine | null | undefined): number {
  return readDocumentFontSize(engine?.getDefinitions?.())
}

/**
 * 把正文里的文档级字号推给渲染器（导入之后必须调一次）。
 *
 * 渲染器持有引擎 `TextRenderer` 的样式对象引用，改值即影响后续测量，
 * 所以**不需要重建引擎**（ADR 0251 D4）。
 */
export function applyDocumentFontSize(engine: LabelFontEngine | null | undefined): number {
  const size = readDocumentFontSizeFromEngine(engine)
  pushDocumentFontSize(engine?.get('textRenderer') as FontAwareTextRenderer | undefined, size)
  return size
}

/** 把文档级字号推给渲染器（命令的 execute / revert 也走这里，保证撤销后度量同步） */
function pushDocumentFontSize(textRenderer: FontAwareTextRenderer | undefined, size: number): void {
  textRenderer?.setDocumentFontSize?.(size)
}

/** 让一组元素重新渲染（字号是渲染期输入，必须重跑 `drawShape` 才会重新测量换行） */
function refreshElements(
  eventBus: { fire?: (name: string, event: unknown) => unknown } | undefined,
  elements: LabelFontElement[],
): void {
  for (const element of elements) {
    eventBus?.fire?.('element.changed', { element })
    // 外部标签是独立元素：宿主重渲染不一定带上它，显式补一次
    if (element.label) eventBus?.fire?.('element.changed', { element: element.label })
  }
}

/** 命令实际生效的元素集：文档级 = 全部，元素级 = 选中元素 */
function targetElements(
  context: SetLabelFontSizeContext,
  registry: { getAll?: () => LabelFontElement[] } | undefined,
): LabelFontElement[] {
  if (context.scope === 'document') return registry?.getAll?.() ?? []
  return context.elements ?? []
}

/**
 * 命令处理器：`cn.setLabelFontSize`（ADR 0251 D5）。
 *
 * `execute` / `revert` 只做「写属性 + 推字号给渲染器 + 重渲染」；脏标记与撤销可用态由
 * `commandStack.changed` 驱动，宿主不另存状态。
 *
 * 文档级字号必须在这里推给渲染器：`refreshElements` 只会让引擎重跑 `drawShape`，
 * 而标签字号来自 `TextRenderer` 持有的样式对象——只写 `$attrs` 不同步样式，
 * 画布会继续按旧字号渲染（撤销 / 重做同样要同步，故不能只靠宿主的一次性推送）。
 */
class SetLabelFontSizeHandler {
  static $inject = ['eventBus', 'elementRegistry', 'textRenderer']

  private readonly _eventBus: { fire?: (name: string, event: unknown) => unknown }
  private readonly _registry: { getAll?: () => LabelFontElement[] }
  private readonly _textRenderer: FontAwareTextRenderer | undefined

  constructor(
    eventBus: { fire?: (name: string, event: unknown) => unknown },
    elementRegistry: { getAll?: () => LabelFontElement[] },
    textRenderer?: FontAwareTextRenderer,
  ) {
    this._eventBus = eventBus
    this._registry = elementRegistry
    this._textRenderer = textRenderer
  }

  /** 文档级字号变化后把同一份度量对象刷新到新值（`revert` 也走这里） */
  private syncDocumentFontSize(definitions: LabelFontDefinitions): void {
    pushDocumentFontSize(this._textRenderer, readDocumentFontSize(definitions))
  }

  preExecute(context: SetLabelFontSizeContext): void {
    context.previous = {
      documentSize: readDocumentFontSize(context.definitions),
      elements: (context.elements ?? []).map(element => ({ element, size: readElementFontSize(element) })),
    }
  }

  execute(context: SetLabelFontSizeContext): void {
    if (context.scope === 'document') {
      setDocumentFontSize(context.definitions, context.size)
      this.syncDocumentFontSize(context.definitions)
    } else for (const element of context.elements ?? []) setElementFontSize(element, context.size)
    refreshElements(this._eventBus, targetElements(context, this._registry))
  }

  revert(context: SetLabelFontSizeContext): void {
    const previous = context.previous
    if (context.scope === 'document') {
      setDocumentFontSize(context.definitions, previous?.documentSize ?? null)
      this.syncDocumentFontSize(context.definitions)
    } else for (const entry of previous?.elements ?? []) setElementFontSize(entry.element, entry.size)
    refreshElements(this._eventBus, targetElements(context, this._registry))
  }
}

/** 注册字号命令（只读态 `NavigatedViewer` 不调用）。返回是否注册成功 */
export function registerLabelFontCommand(engine: LabelFontEngine | null | undefined): boolean {
  const stack = engine?.get('commandStack') as
    | { registerHandler?: (command: string, handler: unknown) => void }
    | undefined
  if (!stack?.registerHandler) return false
  stack.registerHandler(SET_LABEL_FONT_COMMAND, SetLabelFontSizeHandler)
  return true
}

/**
 * 执行一次字号变更（`scope` 决定作用于文档还是元素）。返回是否真的执行了命令。
 *
 * 引擎未就绪 / 缺 `definitions` / 缺命令栈 / 元素级但没选中时返回 `false`，
 * 由宿主给出可见失败（I4：不静默失败）。
 */
export function executeSetLabelFontSize(
  engine: LabelFontEngine | null | undefined,
  options: { scope: 'document' | 'elements'; size: number | null; elements?: LabelFontElement[] },
): boolean {
  const definitions = engine?.getDefinitions?.()
  const stack = engine?.get('commandStack') as
    | { execute?: (command: string, context?: unknown) => unknown }
    | undefined
  if (!engine || !definitions || !stack?.execute) return false
  if (options.scope === 'elements' && (options.elements ?? []).length === 0) return false
  const context: SetLabelFontSizeContext = {
    definitions,
    scope: options.scope,
    size: options.size,
    elements: options.elements ?? [],
  }
  stack.execute(SET_LABEL_FONT_COMMAND, context)
  return true
}
