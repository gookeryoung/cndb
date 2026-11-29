/** 设计渲染 Worker —— 几何求值移出主线程（ADR 0086 C8 / 需求 0195）.
 *
 * 内核已换为 `manifold-3d`（WASM 拓扑实体建模）。wasm 实例**非线程安全**且初始化有
 * 20–60 ms 成本，因此**一个 Worker 一个实例**、Worker 内串行求值；多 Worker 池由主线程
 * 按节点分片调度（0194 C5）。
 *
 * 协议：
 * - 主线程 → `{ type: 'eval', gen, items, options }`：`items` 为 `[{ index, node }]` 分片，
 *   逐项求值布尔树，每项回一条
 *   `{ type: 'node', gen, index, key, matrix, status, geometry }`（transferable 数组），
 *   末尾回 `{ type: 'done', gen }`。gen 不匹配时静默丢弃——新 IR 到达即取消旧任务。
 * - 内核加载失败 → `{ type: 'error', gen, message }`，主线程降级为「骨架可见 + 提示」。
 * - 缓存：键是**形状签名**（剥离公共变换前缀，0194 C2）而不是完整节点 JSON —— 同零件
 *   多实例只有实例变换不同，几何只算一次；位姿由 `matrix` 回传给主线程复现。
 */

import type { DesignIRNode } from '@/api'
import {
  prefixMatrix,
  shapeCacheKey,
  splitCommonTransform,
  type EvalOptions,
  type SerializedGeometry,
} from './renderTree'
import { getKernel, KernelUnavailableError, type EvalStatus } from './designKernel'

/** Worker 上下文（局部断言，避免 reference lib="webworker" 污染全局 DOM lib） */
const ctx = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
}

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
  options?: { fnCap?: number | null }
}

/** 处理一条 eval 消息（异步：首次调用会触发 wasm 加载） */
async function handleEval(message: EvalMessage): Promise<void> {
  currentGen = message.gen
  const gen = currentGen
  const items = message.items
  const raw = message.options ?? {}
  const options: EvalOptions = { fnCap: raw.fnCap ?? null }

  let kernel
  try {
    kernel = await getKernel()
  } catch (error) {
    ctx.postMessage({
      type: 'error',
      gen,
      message: error instanceof KernelUnavailableError
        ? '几何求值内核加载失败，当前仅显示轮廓'
        : `几何求值内核异常：${error instanceof Error ? error.message : String(error)}`,
    })
    return
  }
  if (gen !== currentGen) return

  for (let i = 0; i < items.length; i += 1) {
    if (gen !== currentGen) return // 已被更新的 eval 取代，停止分片求值
    const { index, node } = items[i]
    // 形状去重（0194 C2）：剥离公共变换前缀后求值，位姿以矩阵回传
    const { shape, prefix } = splitCommonTransform(node)
    const key = fnv1a(shapeCacheKey(shape, options))
    let payload = cache.get(key)
    let status: EvalStatus = 'ok'
    if (!payload) {
      const result = kernel.evalNode(shape, options)
      payload = result.geometry ?? undefined
      status = result.status
      if (payload && status === 'ok') cache.set(key, payload)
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

ctx.onmessage = (event: MessageEvent) => {
  const message = event.data as Partial<EvalMessage> & { type?: string }
  if (message.type !== 'eval' || !Array.isArray(message.items)) return
  // 串行化：wasm 实例非线程安全，同一 Worker 内必须一条一条处理
  void handleEval(message as EvalMessage)
}

/** 仅测试使用：清空形状缓存（缓存跨 eval 保留，测试需要隔离） */
export function resetWorkerCacheForTest(): void {
  cache.clear()
}
