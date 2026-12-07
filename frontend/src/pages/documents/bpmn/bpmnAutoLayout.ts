/**
 * 流程图自动排布（ADR 0230 P2）——**排布可行性的唯一判定入口**。
 *
 * 为什么要有这一层而不是在按钮里直接调库：
 * 1. 「能不能排」有三个阻塞条件（多池 / 无元素 / 引擎不可用），散落在 UI 里必然出现
 *    两处判断、口径分叉（I4「破坏性操作有守卫」）。
 * 2. 判定必须可单测：真库在 jsdom 里跑不起来，但判定是纯字符串分析，完全可测。
 *
 * 库的已知限制（`bpmn-auto-layout@1.3.0` 自述）：协作（多 participant）只排第一个池，
 * 其余池停在原地形成错位。因此**多池直接拒绝**，不做「只排第一个池」的降级——宁可禁用
 * 并说明，也不产出本地看着能动、别人打开错位的图（ADR 0230 边界 1）。
 */
import { hasFlowElements } from './bpmnDocument'

export type AutoLayoutBlockReason = 'multi-player' | 'no-elements' | 'engine-unavailable'

export interface AutoLayoutBlock {
  reason: AutoLayoutBlockReason
  /** 面向用户的说明（直接进 tooltip / 提示条，不在 UI 里再写一套文案） */
  message: string
}

/** 池的数量：`bpmn:participant`（含带前缀写法） */
const PARTICIPANT = /<(?:\w+:)?participant[\s/>]/g

export function countParticipants(xml: string): number {
  return xml.match(PARTICIPANT)?.length ?? 0
}

/**
 * 返回阻塞原因；`null` 表示可以排布。
 *
 * 判定顺序固定（前一条命中即返回），因为多池 + 无元素同时成立时，
 * 「多池」是用户更需要的解释：它有元素，只是排不了。
 */
export function autoLayoutBlock(xml: string, options: { engineAvailable?: boolean } = {}): AutoLayoutBlock | null {
  if (countParticipants(xml) > 1) {
    return {
      reason: 'multi-player',
      message: '含多个池（协作），自动排布只能排第一个池、其余会错位，因此不提供',
    }
  }
  if (!hasFlowElements(xml)) {
    return { reason: 'no-elements', message: '画布为空，没有可排布的元素' }
  }
  if (options.engineAvailable === false) {
    return { reason: 'engine-unavailable', message: '编辑器引擎不可用，重载后可重试' }
  }
  return null
}

/**
 * 执行排布并返回新 XML。
 *
 * 只做 `layoutProcess()` 的薄封装（不二次修图）：库自己负责补齐缺失的 DI 坐标。
 * **调用方负责确认与回滚快照**——`importXML` 会清空命令栈，`undo()` 回不到排布前
 * （ADR 0230 边界 4 / D3）。
 */
export async function layoutBpmn(xml: string): Promise<string> {
  const { layoutProcess } = await import('bpmn-auto-layout')
  return layoutProcess(xml)
}
