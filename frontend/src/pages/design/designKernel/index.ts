/** 设计几何求值内核（需求 0195）—— **唯一入口**.
 *
 * 内核已从 `three-bvh-csg`（浮点容差布尔）彻底换为 `manifold-3d`（WASM 拓扑实体建模）。
 * 本模块负责三件事，其它模块不得直接 `import 'manifold-3d'`：
 *
 * 1. **懒加载**：wasm + glue（gzip 约 220 KB）只在设计编辑器 chunk 内动态 import，
 *    主入口体积不增长（0195 C7 / I5）。
 * 2. **单例**：一个 Worker / 主线程回退路径一个 wasm 实例（wasm 实例非线程安全，
 *    且初始化有 20–60 ms 成本，不能每次求值都建）。
 * 3. **失败降级**：wasm 不可用（老内核 / 禁用 WebAssembly / 实例化失败）时抛
 *    `KernelUnavailableError`，由调用方决定回退语义（0195 C8 / D9）。
 *
 * 关于「单内核」：0195 评审结论是**彻底替换**，`three-bvh-csg` 依赖已从
 * `package.json` 移除，代码里不再保留旧内核实现与切换开关。
 */

import type { DesignIRNode } from '@/api'
import type { EvalOptions } from '../renderTree'
import { ManifoldKernel, type ManifoldModule, type KernelResult } from './manifold'

/**
 * wasm 的显式 URL（`?url` 由打包器重写成最终产物路径）。
 *
 * **为什么不能只靠 glue 自己的 `new URL('manifold.wasm', import.meta.url)`**：
 * dev 下 Vite 把 `manifold-3d` 预构建进 `node_modules/.vite/deps/manifold-3d.js`，
 * 于是 glue 里的相对 URL 解析成 `/node_modules/.vite/deps/manifold.wasm`，
 * 该文件并不存在；dev server 对未命中路径回 SPA `index.html`（`text/html`），
 * `WebAssembly.instantiateStreaming` 直接报 `Incorrect response MIME type`。
 * 生产构建因 glue 里写成相对 URL 恰好解析正确，所以这个坑只在 dev 暴露。
 * 用 `?url` 让打包器给出真实路径，再通过 emscripten 的 `locateFile` 注入即可两边都对。
 */
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url&no-inline'


export type { KernelResult } from './manifold'
export type { KernelGeometry } from './mesh'
export type { EvalStatus } from './manifold'

/** 内核不可用（WebAssembly 缺失 / wasm 实例化失败 / 模块加载失败） */
export class KernelUnavailableError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message)
    this.name = 'KernelUnavailableError'
  }
}

/** 内核对外接口（调用方只依赖这个形状，不依赖具体实现） */
export interface GeometryKernel {
  evalNode(node: DesignIRNode, options?: EvalOptions): KernelResult
  dispose(): void
}

/**
 * 是否 Node 运行时（与 glue 的判定同口径）。
 *
 * vitest 的 pure 项目跑在 node 环境，glue 走 `fs.readFileSync` 读 wasm；
 * 浏览器路径（`/assets/...` 或 `/node_modules/...`）在 node 下是无效文件名，
 * 因此只在非 Node 环境注入 `locateFile`，单元测试路径保持原样。
 */
const IS_NODE = Boolean(
  (globalThis as { process?: { versions?: { node?: string }; type?: string } }).process?.versions?.node,
) && (globalThis as { process?: { type?: string } }).process?.type !== 'renderer'

/** 模块级单例：同一上下文（Worker / 主线程）只实例化一次 wasm */
let kernelPromise: Promise<ManifoldKernel> | null = null
let kernelInstance: ManifoldKernel | null = null

/**
 * 取得内核单例（首次调用触发 wasm 加载）。
 *
 * 失败后**不缓存失败结果**：下一次调用会重试（用户可能临时禁用了 WebAssembly，
 * 或网络恢复后 wasm 可重新拉取）。
 */
export async function getKernel(): Promise<ManifoldKernel> {
  if (kernelInstance) return kernelInstance
  kernelPromise ??= (async () => {
    try {
      // 动态 import：wasm 与 glue 只在真正需要求值时进入 chunk（C7）
      const mod = await import('manifold-3d')
      const factory = (mod as unknown as { default: (options?: unknown) => Promise<ManifoldModule> }).default
      // Node（vitest）下 glue 用 fs 按 import.meta.url 读文件，注入浏览器路径反而找不到，故不传
      const module = await factory(IS_NODE ? undefined : { locateFile: () => manifoldWasmUrl })
      const kernel = new ManifoldKernel(module)
      kernelInstance = kernel
      return kernel
    } catch (error) {
      kernelPromise = null
      throw new KernelUnavailableError('几何求值内核（manifold-3d WASM）加载失败', error)
    }
  })()
  return kernelPromise
}

/** 是否已就绪（不触发加载；供状态条展示与测试断言） */
export function isKernelReady(): boolean {
  return kernelInstance !== null
}

/** 释放内核（Worker 卸载 / 测试清理） */
export function disposeKernel(): void {
  kernelInstance?.dispose()
  kernelInstance = null
  kernelPromise = null
}

/** 仅测试使用：注入伪内核或重置单例 */
export function resetKernelForTest(kernel?: ManifoldKernel | null): void {
  kernelInstance = kernel ?? null
  kernelPromise = kernel ? Promise.resolve(kernel) : null
}
