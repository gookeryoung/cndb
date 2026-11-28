/** 设计渲染 Worker —— CSG / 布尔求值移出主线程（ADR 0086 C8）.
 *
 * 协议（需求 0194 起扩展）：
 * - 主线程 → `{ type: 'eval', gen, items, options }`：`items` 为 `[{ index, node }]`
 *   分片（多 Worker 池按节点切分，C5），逐项求值布尔树，每项回一条
 *   `{ type: 'node', gen, index, key, matrix, status, geometry }`（transferable 数组），
 *   末尾回 `{ type: 'done', gen }`。gen 不匹配时静默丢弃——新 IR 到达即取消旧任务。
 * - `options`：`{ fnCap, jitter }`（C1 LOD / C3 微偏移），由编辑器页的预览开关决定。
 * - 缓存（C2）：键是「形状签名」而不是完整节点 JSON —— 同零件多实例只有实例变换不同，
 *   剥离公共变换前缀后形状签名一致，几何只算一次；位姿由 `matrix` 回传给主线程复现。
 * - `key` 是形状签名的 FNV-1a 哈希（供主线程做持久缓存读写，无安全语义）。
 * - `status`：`ok` / `retry`（共面自愈成功）/ `fallback`（退回骨架），供 C3 观测。
 */

import type { DesignIRNode } from '@/api'
import {
  evalNode,
  prefixMatrix,
  serializeGeometry,
  shapeCacheKey,
  splitCommonTransform,
  type EvalOptions,
  type SerializedGeometry,
} from './renderTree'

/** Worker 上下文（局部断言，避免 reference lib="webworker" 污染全局 DOM lib） */
const ctx = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
}

/** 求值状态（C3）：`retry` = 微偏移自愈，`fallback` = 退回骨架 */
export type EvalStatus = 'ok' | 'retry' | 'fallback'

/** FNV-1a 32 位（字符串哈希，仅作缓存键，无安全语义） */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 形状签名哈希 → 序列化几何缓存 */
const cache = new Map<number, SerializedGeometry>()

/** 当前接受的代际：旧 gen 的求值结果一律不发（新 IR 取消旧任务） */
let currentGen = 0

interface EvalItem {
  index: number
  node: DesignIRNode
}

interface EvalMessage {
  type: 'eval'
  gen: number
  items: EvalItem[]
  options?: { fnCap?: number | null; jitter?: boolean }
}

ctx.onmessage = (event: MessageEvent) => {
  const message = event.data as Partial<EvalMessage> & { type?: string }
  if (message.type !== 'eval' || !Array.isArray(message.items)) return
  currentGen = message.gen ?? 0
  const gen = currentGen
  const items = message.items as EvalItem[]
  const raw = message.options ?? {}
  const options: EvalOptions = { fnCap: raw.fnCap ?? null, jitter: raw.jitter ?? false }

  for (let i = 0; i < items.length; i += 1) {
    if (gen !== currentGen) return // 已被更新的 eval 取代，停止分片求值
    const { index, node } = items[i]
    // 形状去重（C2）：剥离公共变换前缀后求值，位姿以矩阵回传
    const { shape, prefix } = splitCommonTransform(node)
    // 缓存键含求值口径（C1 / C3）：与主线程持久缓存同一函数，避免两侧口径漂移
    const key = fnv1a(shapeCacheKey(shape, options))
    let payload = cache.get(key)
    let status: EvalStatus = 'ok'
    if (!payload) {
      try {
        const geometry = evalNode(shape, {
          ...options,
          onFailure: kind => { status = kind === 'fallback' ? 'fallback' : 'retry' },
        })
        payload = geometry ? serializeGeometry(geometry) : undefined
      } catch {
        payload = undefined
        status = 'fallback'
      }
      if (payload) cache.set(key, payload)
    }
    const matrix = prefix.length > 0 ? prefixMatrix(prefix) : null
    if (payload) {
      // 拷贝一份用于 transfer，缓存内保留原件
      const transfer: SerializedGeometry = {
        position: payload.position.slice(),
        normal: payload.normal.slice(),
        index: payload.index.slice(),
      }
      ctx.postMessage({ type: 'node', gen, index, key, matrix, status, geometry: transfer }, [
        transfer.position.buffer,
        transfer.normal.buffer,
        transfer.index.buffer,
      ])
    } else {
      ctx.postMessage({ type: 'node', gen, index, key, matrix, status, geometry: null })
    }
  }
  if (gen === currentGen) ctx.postMessage({ type: 'done', gen })
}

/** 仅测试使用：清空形状缓存（缓存跨 eval 保留，测试需要隔离） */
export function resetWorkerCacheForTest(): void {
  cache.clear()
}
