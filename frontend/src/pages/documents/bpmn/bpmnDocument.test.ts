/**
 * 流程图体裁的「正文口径」单测（需求 0214 C4）.
 *
 * 这里钉的是纯字符串逻辑，不碰引擎：
 * - 新建模板必须自带 `bpmndi:BPMNDiagram`（bpmn-js 没它直接拒绝导入，
 *   早期模板缺 DI 导致「新建流程图」一打开就显示加载失败）；
 * - `ensureBpmnDiagram` 只给「有流程定义但没有任何图形信息」的正文补空画布，
 *   已经画过东西的正文一律不动（补空画布会把元素藏起来）；
 * - 失败分类决定给「重新加载」还是「下载 XML」。
 */
import { describe, expect, it } from 'vitest'

import {
  BPMN_DI_NS,
  CN_BPMN_NS,
  DEFAULT_LABEL_FONT_SIZE,
  classifyBpmnFailure,
  createEmptyBpmn,
  ensureBpmnDiagram,
  hasBpmnDiagram,
  hasFlowElements,
} from './bpmnDocument'
import {
  CN_BPMN_NS as LABEL_FONT_CN_NS,
  DEFAULT_LABEL_FONT_SIZE as LABEL_FONT_DEFAULT,
} from './bpmnLabelFont'

const NO_DI = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="${BPMN_DI_NS}"
  id="Definitions_1"
  targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_1" name="空流程" isExecutable="false" />
</bpmn:definitions>
`

const WITH_DI = createEmptyBpmn('审批')

const WITH_SHAPES_NO_DI = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d1">
  <bpmn:process id="p1">
    <bpmn:startEvent id="Start_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_1" />
  </bpmn:process>
</bpmn:definitions>
`

describe('createEmptyBpmn', () => {
  it('自带空画布平面，引擎可导入（早期版本缺 DI 是加载失败的直接原因）', () => {
    const xml = createEmptyBpmn('我的流程')
    expect(hasBpmnDiagram(xml)).toBe(true)
    expect(xml).toContain('<bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1" />')
    expect(xml).toContain('name="我的流程"')
    expect(hasFlowElements(xml)).toBe(false)
  })

  it('标题里的 XML 保留字符被转义，不会拼坏属性', () => {
    const xml = createEmptyBpmn('A & B <C> "D"')
    expect(xml).toContain('name="A &#38; B &#60;C&#62; &#34;D&#34;"')
  })

  it('自带 cn 命名空间与默认字号 14（ADR 0251 C8 / D6）', () => {
    const xml = createEmptyBpmn('我的流程')
    // 缺 `xmlns:cn` 时 moddle 导出会静默丢弃 `cn:*`（ADR 0251 现状 #9），模板必须自带声明
    expect(xml).toContain(`xmlns:cn="${CN_BPMN_NS}"`)
    expect(xml).toContain(`cn:labelFontSize="${DEFAULT_LABEL_FONT_SIZE}"`)
  })

  it('两个模块的命名空间与默认字号常量一致（两处声明不得漂移）', () => {
    expect(CN_BPMN_NS).toBe(LABEL_FONT_CN_NS)
    expect(DEFAULT_LABEL_FONT_SIZE).toBe(LABEL_FONT_DEFAULT)
  })
})

describe('ensureBpmnDiagram', () => {
  it('无图形信息的空流程：补一个空平面（老版本新建的文档靠它恢复）', () => {
    const repaired = ensureBpmnDiagram(NO_DI)
    expect(hasBpmnDiagram(repaired)).toBe(true)
    expect(repaired).toContain('bpmnElement="Process_1"')
    // 原正文保留，修复只追加（不重写用户内容）
    expect(repaired).toContain('<bpmn:process id="Process_1" name="空流程" isExecutable="false" />')
  })

  it('已有图形信息：原样返回（幂等）', () => {
    expect(ensureBpmnDiagram(WITH_DI)).toBe(WITH_DI)
    expect(ensureBpmnDiagram(ensureBpmnDiagram(NO_DI))).toBe(ensureBpmnDiagram(NO_DI))
  })

  it('有节点 / 连线却没有图形信息：不补空画布（会把元素藏起来）', () => {
    expect(ensureBpmnDiagram(WITH_SHAPES_NO_DI)).toBe(WITH_SHAPES_NO_DI)
  })

  it('自闭合根 / 非 BPMN / 空串：原样返回，交给引擎报真实错误', () => {
    const selfClosed = '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" />'
    expect(ensureBpmnDiagram(selfClosed)).toBe(selfClosed)
    expect(ensureBpmnDiagram('<html />')).toBe('<html />')
    expect(ensureBpmnDiagram('')).toBe('')
    expect(ensureBpmnDiagram('{not xml')).toBe('{not xml')
  })

  it('默认命名空间（无前缀）也能补全，并补上 bpmndi 声明', () => {
    const plain = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d1">
  <process id="p9" />
</definitions>`
    const repaired = ensureBpmnDiagram(plain)
    expect(repaired).toContain(`xmlns:bpmndi="${BPMN_DI_NS}"`)
    expect(repaired).toContain('<bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="p9" />')
  })

  it('优先复用文档已声明的 DI 前缀', () => {
    const custom = NO_DI.replace('xmlns:bpmndi=', 'xmlns:di=')
    const repaired = ensureBpmnDiagram(custom)
    expect(repaired).toContain('<di:BPMNDiagram id="BPMNDiagram_1">')
    expect(repaired).not.toContain('<bpmndi:BPMNDiagram')
  })
})

describe('classifyBpmnFailure', () => {
  it('动态 chunk 加载失败归为引擎问题（给「重新加载」）', () => {
    expect(classifyBpmnFailure(new Error('Failed to fetch dynamically imported module: /assets/Modeler-a1.js')).kind)
      .toBe('engine')
    expect(classifyBpmnFailure(new Error('Importing a module script failed.')).kind).toBe('engine')
    expect(classifyBpmnFailure(new Error('ChunkLoadError: Loading chunk 12 failed')).kind).toBe('engine')
  })

  it('正文解析失败归为内容问题（给「下载 XML」）', () => {
    expect(classifyBpmnFailure(new Error('unparsable content <')).kind).toBe('content')
    expect(classifyBpmnFailure(new Error('no diagram to display')).kind).toBe('content')
    expect(classifyBpmnFailure('不是 Error 对象').kind).toBe('content')
  })
})
