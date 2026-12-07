/**
 * `bpmn-auto-layout` 没有随包发 `.d.ts`（1.3.0）。只声明本项目用到的那一个导出，
 * 不让整个包变成 `any`（否则排布结果的类型会一路漏到调用方）。
 *
 * 库行为见 https://github.com/bpmn-io/bpmn-auto-layout ：
 * 输入 BPMN 2.0 XML，返回补齐了 DI 坐标段的 XML。
 */
declare module 'bpmn-auto-layout' {
  /** 重排流程并返回新的 BPMN XML（坐标写入 `bpmndi:*`） */
  export function layoutProcess(xml: string): Promise<string>
}
