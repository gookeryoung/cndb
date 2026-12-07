/**
 * 流程图自动排布判定（ADR 0230 P2）：单池可排 / 多池拒绝 / 无元素拒绝 / 引擎不可用.
 *
 * 裁决点在纯字符串分析，所以不需要真引擎；`layoutBpmn` 的透传单独用 mock 验一次，
 * 真实排布结果由 e2e 断言（`document-bpmn-diagram.spec.ts`）。
 */
import { describe, expect, it, vi } from 'vitest'

import { autoLayoutBlock, countParticipants, layoutBpmn } from './bpmnAutoLayout'

const DI = 'xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"'
const MODEL = 'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"'

function xml(body: string, di = true): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${MODEL} ${DI} id="d1">
${body}
${di ? '<bpmndi:BPMNDiagram id="BPMNDiagram_1"><bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="p1" /></bpmndi:BPMNDiagram>' : ''}
</bpmn:definitions>`
}

const SINGLE_POOL = xml(`  <bpmn:process id="p1" />
  <bpmn:task id="t1" />
  <bpmn:sequenceFlow id="f1" sourceRef="t1" targetRef="t2" />`)

const TWO_POOLS = xml(`  <bpmn:collaboration id="c1" />
  <bpmn:participant id="part1" processRef="p1" />
  <bpmn:participant id="part2" processRef="p2" />
  <bpmn:process id="p1"><bpmn:task id="t1" /></bpmn:process>
  <bpmn:process id="p2"><bpmn:task id="t2" /></bpmn:process>`)

const EMPTY = xml('  <bpmn:process id="p1" />')

describe('autoLayoutBlock：唯一判定入口', () => {
  it('单池有元素时可排布', () => {
    expect(autoLayoutBlock(SINGLE_POOL)).toBeNull()
  })

  it('多池拒绝（库只排第一个池，其余错位）', () => {
    const block = autoLayoutBlock(TWO_POOLS)
    expect(block?.reason).toBe('multi-player')
    expect(block?.message).toContain('多个池')
  })

  it('多池 + 无元素时优先报多池（用户更需要这个解释）', () => {
    const block = autoLayoutBlock(xml('  <bpmn:participant id="a" />\n  <bpmn:participant id="b" />'))
    expect(block?.reason).toBe('multi-player')
  })

  it('无流程元素时拒绝', () => {
    expect(autoLayoutBlock(EMPTY)?.reason).toBe('no-elements')
  })

  it('引擎不可用时拒绝（优先于内容判定之外的最后一道）', () => {
    expect(autoLayoutBlock(SINGLE_POOL, { engineAvailable: false })?.reason).toBe('engine-unavailable')
  })

  it('countParticipants 认带前缀与不带前缀两种写法', () => {
    expect(countParticipants('<participant id="a" />')).toBe(1)
    expect(countParticipants('<bpmn:participant id="a" />')).toBe(1)
    expect(countParticipants('<bpmn:participant id="a"/><bpmn:participant id="b"/>')).toBe(2)
    expect(countParticipants('<bpmn:participants id="x" />')).toBe(0)
  })
})

describe('layoutBpmn：只做库的薄封装', () => {
  it('透传库返回值，不做二次修图', async () => {
    vi.doMock('bpmn-auto-layout', () => ({
      layoutProcess: vi.fn(async (input: string) => `layouted:${input}`),
    }))
    await expect(layoutBpmn('x')).resolves.toBe('layouted:x')
    vi.doUnmock('bpmn-auto-layout')
  })
})
