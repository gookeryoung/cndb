/**
 * 流程图（BPMN）体裁的前端常量与空白文档（ADR 0212 P1）.
 *
 * 空白文档要能过**后端**校验：根必须是 `bpmn:definitions` 且至少含一个
 * `bpmn:process` 或 `bpmn:collaboration`（`services/bpmn/validate.py`）。
 * 这里刻意不内置 BPMNDI 图形信息——新建后第一件事是去本地工具画，
 * 而不是先看到一张空图；查看器对「有流程无图形」的文档会给出自己的提示。
 */
export const BPMN_MODEL_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL'
export const BPMN_DI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI'

/** 新建流程图时的初始正文：一个空流程，过得了服务端校验 */
export function createEmptyBpmn(title = '流程'): string {
  // 标题里可能有 XML 保留字符（& < > "），直接拼进属性会解析失败
  const safe = title.replace(/[&<>"]/g, ch => `&#${ch.charCodeAt(0)};`)
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="${BPMN_MODEL_NS}"
  xmlns:bpmndi="${BPMN_DI_NS}"
  id="Definitions_1"
  targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_1" name="${safe}" isExecutable="false" />
</bpmn:definitions>
`
}
