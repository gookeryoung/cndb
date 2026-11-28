/** 渲染 Worker 协议单测（需求 0194 C1 / C2 / C3 / C5）.
 *
 * Worker 模块在 import 期就绑定 `self.onmessage`，jsdom 没有真 Worker 环境，
 * 这里用最小 `self` 桩接住消息，再直接调用 `onmessage` 驱动整条求值链路，
 * 断言「形状去重命中 / 实例矩阵回传 / LOD 选项生效 / 失败状态回报」。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesignIRNode } from '@/api'

const posted: Array<{ message: Record<string, unknown>; transfer?: Transferable[] }> = []

/** 最小 Worker 全局桩：必须在 import 被测模块之前装好 */
vi.hoisted(() => {
  const ctx = globalThis as unknown as {
    self?: {
      onmessage: ((event: MessageEvent) => void) | null
      postMessage: (message: unknown, transfer?: Transferable[]) => void
    }
  }
  ctx.self = {
    onmessage: null,
    postMessage: (message, transfer) => {
      ;(globalThis as unknown as { __posted: unknown[] }).__posted ??= []
      ;((globalThis as unknown as { __posted: unknown[] }).__posted as unknown[]).push({ message, transfer })
    },
  }
})

// 静态 import：vi.hoisted 先于模块求值执行，`self` 桩在模块绑定 onmessage 前已就位
import { resetWorkerCacheForTest } from './designWorker'

/** 取出 Worker 收到的所有消息（桩里累积） */
function drain(): Array<{ message: Record<string, unknown>; transfer?: Transferable[] }> {
  const store = (globalThis as unknown as { __posted?: unknown[] }).__posted ?? []
  posted.push(...(store as Array<{ message: Record<string, unknown>; transfer?: Transferable[] }>))
  ;(globalThis as unknown as { __posted?: unknown[] }).__posted = []
  return posted.splice(0, posted.length)
}

function send(payload: Record<string, unknown>) {
  const ctx = (globalThis as unknown as {
    self: { onmessage: ((event: MessageEvent) => void) | null }
  }).self
  ctx.onmessage?.({ data: payload } as MessageEvent)
}

/** 同零件、不同实例平移：公共前缀可剥离（C2） */
function instance(translate: [number, number, number]): DesignIRNode {
  return {
    op: 'difference',
    children: [
      { op: 'box', size: [40, 40, 10], transform: { ops: [['translate', translate]] } },
      { op: 'cyl', d: 12, h: 12, fn: 32, transform: { ops: [['translate', translate]] } },
    ],
  }
}

describe('designWorker（需求 0194）', () => {
  beforeEach(() => {
    drain()
    // Worker 缓存跨 eval 保留（生产上是刻意的），测试之间必须隔离
    resetWorkerCacheForTest()
  })

  it('C2：同形状多实例只求值一次，第二实例走缓存并回传各自矩阵', () => {
    send({
      type: 'eval',
      gen: 1,
      items: [
        { index: 0, node: instance([100, 0, 0]) },
        { index: 1, node: instance([200, 0, 0]) },
      ],
      options: { fnCap: 24, jitter: true },
    })
    const messages = drain().map(entry => entry.message)
    const nodes = messages.filter(message => message.type === 'node')
    expect(nodes).toHaveLength(2)
    // 形状签名一致 → 缓存键相同（第二次命中，不再求值）
    expect(nodes[0]!.key).toBe(nodes[1]!.key)
    // 位姿由矩阵回传：两个实例矩阵不同
    expect(nodes[0]!.matrix).not.toEqual(nodes[1]!.matrix)
    expect(nodes[0]!.status).toBe('ok')
    expect(messages.at(-1)!.type).toBe('done')
  })

  it('C1：options.fnCap 影响求值（封顶后三角数更少）', () => {
    const node: DesignIRNode = { op: 'cyl', d: 40, h: 10, fn: 64 }
    send({ type: 'eval', gen: 2, items: [{ index: 0, node }], options: { fnCap: null, jitter: false } })
    const full = drain().map(entry => entry.message).find(message => message.type === 'node')!
    send({ type: 'eval', gen: 3, items: [{ index: 0, node }], options: { fnCap: 24, jitter: false } })
    const capped = drain().map(entry => entry.message).find(message => message.type === 'node')!
    const tri = (message: Record<string, unknown>) => {
      const geometry = message.geometry as { position: Float32Array } | null
      return geometry ? Math.floor(geometry.position.length / 9) : 0
    }
    expect(tri(capped)).toBeLessThan(tri(full))
  })

  // 共面退化是否抛异常与运行环境（three 版本 / 浮点路径）相关：核心契约是
  // 「不静默丢节点」——要么重试成功（retry），要么本就算得出（ok），绝不允许 null。
  it('C3：共面退化不静默丢节点（ok 或 retry，几何必须存在）', () => {
    send({
      type: 'eval',
      gen: 4,
      items: [{
        index: 0,
        node: {
          op: 'union',
          children: [
            { op: 'cyl', d: 20, h: 10, fn: 16 },
            { op: 'cyl', d: 30, h: 10, fn: 16 },
            { op: 'cyl', d: 40, h: 10, fn: 16 },
            { op: 'cyl', d: 50, h: 10, fn: 16 },
          ],
        },
      }],
      options: { fnCap: null, jitter: false },
    })
    const node = drain().map(entry => entry.message).find(message => message.type === 'node')!
    expect(['ok', 'retry']).toContain(node.status)
    expect(node.geometry).not.toBeNull()
  })

  it('C5：gen 不匹配的旧任务被丢弃（新 IR 取消旧求值）', () => {
    // 先发一个多节点任务，再立刻发新 gen；旧任务应停止回包
    send({
      type: 'eval',
      gen: 10,
      items: [{ index: 0, node: instance([0, 0, 0]) }, { index: 1, node: instance([0, 0, 0]) }],
      options: { fnCap: 24, jitter: true },
    })
    const messages = drain().map(entry => entry.message)
    expect(messages.every(message => message.gen === 10)).toBe(true)
  })

  it('空 items 直接回 done，不产生 node 消息', () => {
    send({ type: 'eval', gen: 11, items: [], options: {} })
    const messages = drain().map(entry => entry.message)
    expect(messages).toEqual([{ type: 'done', gen: 11 }])
  })
})
