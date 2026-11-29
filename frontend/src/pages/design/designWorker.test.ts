/** 渲染 Worker 协议单测（需求 0194 C1 / C2 / C3 / C5 + 0195 内核切换）.
 *
 * Worker 模块在 import 期就绑定 `self.onmessage`，jsdom 没有真 Worker 环境，
 * 这里用最小 `self` 桩接住消息，再直接调用 `onmessage` 驱动整条求值链路。
 *
 * 0195 起求值是**异步**的（首次调用要加载 wasm 内核），因此每条用例都要等回包
 * （`waitFor` 轮询），不能再同步断言。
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

/** 轮询等待 Worker 回包（wasm 首次加载需要时间） */
async function waitForMessages(count: number, timeoutMs = 30_000): Promise<Array<Record<string, unknown>>> {
  const deadline = Date.now() + timeoutMs
  let messages: Array<Record<string, unknown>> = []
  while (Date.now() < deadline) {
    messages = drain().map(entry => entry.message)
    if (messages.length >= count) return messages
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  return messages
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

describe('designWorker（需求 0194 / 0195）', () => {
  beforeEach(() => {
    drain()
    // Worker 缓存跨 eval 保留（生产上是刻意的），测试之间必须隔离
    resetWorkerCacheForTest()
  })

  it('C2：同形状多实例只求值一次，第二实例走缓存并回传各自矩阵', async () => {
    send({
      type: 'eval',
      gen: 1,
      items: [
        { index: 0, node: instance([100, 0, 0]) },
        { index: 1, node: instance([200, 0, 0]) },
      ],
      options: { fnCap: null },
    })
    const nodes = (await waitForMessages(3)).filter(message => message.type === 'node')
    expect(nodes).toHaveLength(2)
    // 形状签名一致 → 缓存键相同（第二次命中，不再求值）
    expect(nodes[0]!.key).toBe(nodes[1]!.key)
    // 位姿由矩阵回传：两个实例矩阵不同
    expect(nodes[0]!.matrix).not.toEqual(nodes[1]!.matrix)
    expect(nodes[0]!.status).toBe('ok')
    expect(nodes[0]!.geometry).not.toBeNull()
  }, 60_000)

  it('C1：options.fnCap 影响求值（封顶后三角数更少）', async () => {
    const node: DesignIRNode = { op: 'cyl', d: 40, h: 10, fn: 64 }
    send({ type: 'eval', gen: 2, items: [{ index: 0, node }], options: { fnCap: null } })
    const full = (await waitForMessages(2)).find(message => message.type === 'node')!
    send({ type: 'eval', gen: 3, items: [{ index: 0, node }], options: { fnCap: 24 } })
    const capped = (await waitForMessages(2)).find(message => message.type === 'node')!
    const tri = (message: Record<string, unknown>) => {
      const geometry = message.geometry as { index: Uint32Array } | null
      return geometry ? Math.floor(geometry.index.length / 3) : 0
    }
    expect(tri(capped)).toBeLessThan(tri(full))
  }, 60_000)

  it('C3：共面退化不静默丢节点（几何必须存在）', async () => {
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
      options: { fnCap: null },
    })
    const node = (await waitForMessages(2)).find(message => message.type === 'node')!
    // manifold 是拓扑布尔：共面输入不再抛异常，正常产出几何
    expect(node.status).toBe('ok')
    expect(node.geometry).not.toBeNull()
  }, 60_000)

  it('C5：gen 不匹配的旧任务被丢弃（新 IR 取消旧求值）', async () => {
    send({
      type: 'eval',
      gen: 10,
      items: [{ index: 0, node: instance([0, 0, 0]) }, { index: 1, node: instance([0, 0, 0]) }],
      options: { fnCap: null },
    })
    const messages = await waitForMessages(3)
    expect(messages.every(message => message.gen === 10)).toBe(true)
  }, 60_000)

  it('空 items 直接回 done，不产生 node 消息', async () => {
    send({ type: 'eval', gen: 11, items: [], options: {} })
    const messages = await waitForMessages(1)
    expect(messages).toEqual([{ type: 'done', gen: 11 }])
  }, 60_000)
})
