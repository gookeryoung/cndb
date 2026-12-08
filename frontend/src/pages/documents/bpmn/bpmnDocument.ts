/**
 * 流程图（BPMN）体裁的前端常量、空白文档与导入前修复（ADR 0212 P1 / 需求 0214 C4）.
 *
 * 空白文档要能过**后端**校验：根必须是 `bpmn:definitions` 且至少含一个
 * `bpmn:process` 或 `bpmn:collaboration`（`services/bpmn/validate.py`）。
 *
 * **必须带 `bpmndi:BPMNDiagram`**：bpmn-js 的 viewer / modeler 都要求图形信息才能导入，
 * 缺了直接抛错（页面显示「流程图编辑器加载失败」/「流程图无法渲染」）。早期空白模板刻意
 * 不带 DI，导致「新建流程图」一打开就失败；现在两个入口（新建 / 打开历史文档）都过一遍
 * `ensureBpmnDiagram()`。
 */
export const BPMN_MODEL_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL'
export const BPMN_DI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI'
/**
 * 私有扩展命名空间（ADR 0251 D2）：字号等文档级属性挂在 `cn:*` 上。
 *
 * **必须在这里重复声明一次**（不能只靠 `bpmnLabelFont.CN_BPMN_NS` 在运行时补）：
 * 新建的空白流程图一出生就该带着 `xmlns:cn`，否则用户第一次改字号要等一次保存往返，
 * 期间任何「先写属性、后补声明」的路径都可能让属性被 moddle 静默丢弃（现状 #9）。
 * 两处常量同值，由 `bpmnDocument.test.ts` 断言一致。
 */
export const CN_BPMN_NS = 'https://cndb.example/bpmn'

/** 新建文档的默认标签字号（ADR 0251 D6：单一常量 14，与 `bpmnLabelFont` 同值） */
export const DEFAULT_LABEL_FONT_SIZE = 14

/** 新建流程图时的初始正文：一个空流程 + 空画布平面，过得了服务端校验，也进得去引擎 */
export function createEmptyBpmn(title = '流程'): string {
  // 标题里可能有 XML 保留字符（& < > "），直接拼进属性会解析失败
  const safe = title.replace(/[&<>"]/g, ch => `&#${ch.charCodeAt(0)};`)
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="${BPMN_MODEL_NS}"
  xmlns:bpmndi="${BPMN_DI_NS}"
  xmlns:cn="${CN_BPMN_NS}"
  cn:labelFontSize="${DEFAULT_LABEL_FONT_SIZE}"
  id="Definitions_1"
  targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_1" name="${safe}" isExecutable="false" />
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`
}

const DI_TAG = /<(?:\w+:)?BPMNDiagram[\s/>]/

/**
 * 可绘制的流程元素（不含 `definitions` / `process` / `collaboration` / `bpmndi:*`）。
 *
 * 用途只有一个：区分「空流程但缺图形信息」（可安全补空画布）与「有节点 / 连线却缺图形
 * 信息」（补空画布会把元素藏起来，不能假装成功）。
 */
const FLOW_ELEMENT =
  /<(?:\w+:)?(?:task|userTask|serviceTask|scriptTask|businessRuleTask|sendTask|receiveTask|manualTask|callActivity|subProcess|transaction|startEvent|endEvent|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|exclusiveGateway|parallelGateway|inclusiveGateway|eventBasedGateway|complexGateway|sequenceFlow|messageFlow|participant|lane|dataObjectReference|dataStoreReference|textAnnotation|group|association)[\s/>]/

/** 正文是否已带图形信息（bpmn-js 能导入的充要条件之一） */
export function hasBpmnDiagram(xml: string): boolean {
  return DI_TAG.test(xml)
}

/** 正文是否含可绘制元素（节点 / 连线 / 池 / 泳道…） */
export function hasFlowElements(xml: string): boolean {
  return FLOW_ELEMENT.test(xml)
}

/**
 * 给「有流程定义但没有任何图形信息」的正文补一个空画布平面。
 *
 * - 已有 `BPMNDiagram`：原样返回（幂等）；
 * - 有节点 / 连线却没图形信息：原样返回 —— 补空平面只会让元素变得看不见，
 *   交给引擎报错并由宿主给出「缺图形信息」的提示；
 * - 找不到 `definitions` 根、自闭合根、找不到 process / collaboration id：原样返回，
 *   让引擎抛真实解析错误，不在这里猜。
 *
 * 返回值是**新正文**（不修改入参），宿主负责把它交给 `importXML` / 保存。
 */
export function ensureBpmnDiagram(xml: string): string {
  if (hasBpmnDiagram(xml) || hasFlowElements(xml)) return xml

  const root = /<(?:(\w+):)?definitions[\s>]/.exec(xml)
  if (!root) return xml
  const modelPrefix = root[1] ? `${root[1]}:` : ''
  const closeTag = `</${modelPrefix}definitions>`
  if (!xml.includes(closeTag)) return xml

  const focus = new RegExp(`<${modelPrefix}(?:process|collaboration)\\b[^>]*\\bid="([^"]+)"`).exec(xml)
  if (!focus) return xml

  const diPrefix = /xmlns:(\w+)="http:\/\/www\.omg\.org\/spec\/BPMN\/20100524\/DI"/.exec(xml)?.[1]
  let repaired = xml
  if (!diPrefix) {
    // 模型用了默认命名空间（无前缀）时也要补 DI 声明，否则补出来的平面是未声明前缀
    repaired = xml.replace(/(<(?:(\w+):)?definitions\b[^>]*?)(\/?>)/, `$1 xmlns:bpmndi="${BPMN_DI_NS}"$3`)
  }
  const prefix = diPrefix ?? 'bpmndi'
  const plane = `<${prefix}:BPMNDiagram id="BPMNDiagram_1"><${prefix}:BPMNPlane id="BPMNPlane_1" bpmnElement="${focus[1]}" /></${prefix}:BPMNDiagram>`
  const at = repaired.lastIndexOf(closeTag)
  return `${repaired.slice(0, at)}  ${plane}\n${repaired.slice(at)}`
}

export type BpmnFailureKind = 'engine' | 'content'

export interface BpmnFailure {
  kind: BpmnFailureKind
  detail: string
}

/** 动态 import 失败（发布后旧页面拿不到新 chunk / 网络问题）与正文问题的区分 */
const ENGINE_FAILURE = /dynamically imported module|module script failed|ChunkLoadError|Failed to fetch|NetworkError|Importing a module/i

export function classifyBpmnFailure(err: unknown): BpmnFailure {
  const detail = err instanceof Error ? err.message : String(err)
  return { kind: ENGINE_FAILURE.test(detail) ? 'engine' : 'content', detail }
}
