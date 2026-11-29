/** manifold-3d WASM 内核适配（需求 0195 C1）.
 *
 * 本模块是**唯一**直接接触 `manifold-3d` 的位置。对外只暴露两件事：
 * ① 把 IR 节点求值成几何；② 释放实例。IR、DSL、编译期与其它模块都不感知内核。
 *
 * 与 three-bvh-csg 的语义差异（决定了调用方要处理的分支）：
 * - **空结果**：`isEmpty()` 为真即合法空结果（three 用 `null`，语义歧义）；
 * - **退化输入**：`Manifold.ofMesh` 对非流形输入抛 `Not manifold`，由 `evalNode` 捕获后
 *   按 0194 C3 口径退回骨架几何并回报 `fallback`，不让节点静默消失；
 * - **n-ary 布尔**：`Manifold.union([...])` / `difference` / `intersection` 一次吃全部子体，
 *   不再是二叉链（这是 0192 时代「中间结果反复膨胀」的根因）；
 * - **刚体变换**：`transform(matrix)` 直接吃列主序 4×4，支持负行列式（镜像），
 *   因此图元的 `transform.ops` 可以整体合成一个矩阵传入。
 */

import type { DesignIRNode, DesignPrimitiveNode } from '@/api'
import { composeTransform, type EvalOptions, type TransformOp } from '../renderTree'
import {
  boundingBox,
  geometryToMeshOptions,
  meshToGeometry,
  type KernelGeometry,
  type MeshLike,
} from './mesh'

/** manifold wasm 模块（`manifold-3d` 默认导出工厂的返回值） */
export interface ManifoldModule {
  Manifold: {
    cube(size: [number, number, number], center?: boolean): ManifoldSolid
    cylinder(height: number, radiusLow: number, radiusHigh: number, segments: number, center?: boolean): ManifoldSolid
    sphere(radius: number, segments: number): ManifoldSolid
    ofMesh(mesh: MeshLike): ManifoldSolid
    union(solids: ManifoldSolid[]): ManifoldSolid
    difference(solids: ManifoldSolid[]): ManifoldSolid
    intersection(solids: ManifoldSolid[]): ManifoldSolid
  }
  Mesh: new (options: ReturnType<typeof geometryToMeshOptions>) => MeshLike
  setup(): void
}

/** manifold 实体（embind 对象，**必须手动 `delete()`**） */
export interface ManifoldSolid {
  add(other: ManifoldSolid): ManifoldSolid
  subtract(other: ManifoldSolid): ManifoldSolid
  intersect(other: ManifoldSolid): ManifoldSolid
  transform(matrix: number[]): ManifoldSolid
  getMesh(): MeshLike
  isEmpty(): boolean
  numTri(): number
  numVert(): number
  boundingBox(): { min: [number, number, number]; max: [number, number, number] }
  delete(): void
}

/** 求值状态（与 0194 C3 的 `EvalStatus` 同口径） */
export type EvalStatus = 'ok' | 'retry' | 'fallback'

/** 单节点求值结果 */
export interface KernelResult {
  geometry: KernelGeometry | null
  status: EvalStatus
}

/** 圆柱 / 圆锥的分段数下限（与 three 一致，避免退化几何） */
const MIN_SEGMENTS = 3

/** 球 / 环体的另一维分段（与 `renderTree.halfSegments` 同口径） */
function halfSegments(fn: number): number {
  return Math.max(MIN_SEGMENTS, Math.round(fn / 2))
}

/** 图元 fn 按 LOD 封顶（0194 C1；内核换掉后默认不封顶，`fnCap` 为兜底开关） */
function cappedFn(fn: number, cap: number | null | undefined): number {
  return cap == null ? fn : Math.min(fn, cap)
}

/**
 * manifold 内核实例。
 *
 * 生命周期：一个 Worker / 主线程回退路径一个实例；`dispose()` 后所有方法不可再用。
 * 并发：wasm 实例非线程安全，调用方必须串行（Worker 内天然串行，主线程回退路径同步）。
 */
export class ManifoldKernel {
  private readonly module: ManifoldModule
  private disposed = false
  /** 当前存活的 embind 实体数（仅测试与内存自检用） */
  private liveSolids = 0

  constructor(module: ManifoldModule) {
    this.module = module
    this.module.setup()
  }

  /** 是否已释放 */
  get isDisposed(): boolean {
    return this.disposed
  }

  /** 存活实体数（测试断言「求值 N 次后不增长」） */
  get liveCount(): number {
    return this.liveSolids
  }

  /** 创建一个实体并计入存活统计 */
  private track(solid: ManifoldSolid): ManifoldSolid {
    this.liveSolids += 1
    const original = solid.delete.bind(solid)
    let deleted = false
    solid.delete = () => {
      if (deleted) return
      deleted = true
      this.liveSolids -= 1
      original()
    }
    return solid
  }

  /** 释放内核（embind 实例由 wasm 侧回收，这里只置不可用标记） */
  dispose(): void {
    this.disposed = true
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error('manifold kernel 已释放，不能继续求值')
  }

  /** 图元节点 → 实体（含变换下推） */
  private primitiveSolid(node: DesignPrimitiveNode, options: EvalOptions | undefined): ManifoldSolid | null {
    const { Manifold } = this.module
    const fn = 'fn' in node ? cappedFn(node.fn, options?.fnCap) : 0
    let solid: ManifoldSolid | null = null
    switch (node.op) {
      case 'box':
        // three 的 BoxGeometry 以原点为中心；manifold 的 cube 需要显式 center
        solid = Manifold.cube([node.size[0], node.size[1], node.size[2]], true)
        break
      case 'cyl':
        // DSL 约定 cyl 沿 Z 轴、以原点为中心；manifold 的 cylinder 默认沿 Z 且底面在 0
        solid = Manifold.cylinder(node.h, node.d / 2, node.d / 2, Math.max(MIN_SEGMENTS, fn), true)
        break
      case 'cone':
        // d1 为底径（−Z 端）、d2 为顶径（+Z 端）
        solid = Manifold.cylinder(node.h, node.d1 / 2, node.d2 / 2, Math.max(MIN_SEGMENTS, fn), true)
        break
      case 'sphere':
        solid = Manifold.sphere(node.r, Math.max(MIN_SEGMENTS, fn))
        break
      case 'torus':
        solid = this.torusSolid(node.r, node.tube, fn)
        break
      case 'tube':
        solid = this.tubeSolid(node.od, node.id, node.h, fn)
        break
      default:
        solid = null
    }
    if (!solid) return null
    const tracked = this.track(solid)
    const matrix = transformMatrix(node.transform?.ops)
    if (matrix) {
      const transformed = this.track(tracked.transform(matrix))
      tracked.delete()
      return transformed
    }
    return tracked
  }

  /** 圆环：绕 Z 轴的回转体（用 cross-section 回转，避免三角化接缝问题） */
  private torusSolid(radius: number, tube: number, fn: number): ManifoldSolid {
    const segments = Math.max(MIN_SEGMENTS, fn)
    const tubeSegments = halfSegments(fn)
    // 用球体沿圆周阵列 union 会引入 O(n²) 布尔；这里直接构造网格：环体解析参数化
    const positions: number[] = []
    const indices: number[] = []
    for (let j = 0; j <= tubeSegments; j += 1) {
      const v = (j / tubeSegments) * Math.PI * 2
      for (let i = 0; i <= segments; i += 1) {
        const u = (i / segments) * Math.PI * 2
        positions.push(
          (radius + tube * Math.cos(v)) * Math.cos(u),
          (radius + tube * Math.cos(v)) * Math.sin(u),
          tube * Math.sin(v),
        )
      }
    }
    for (let j = 1; j <= tubeSegments; j += 1) {
      for (let i = 1; i <= segments; i += 1) {
        const a = (segments + 1) * (j - 1) + (i - 1)
        const b = (segments + 1) * j + (i - 1)
        const c = (segments + 1) * j + i
        const d = (segments + 1) * (j - 1) + i
        indices.push(a, b, d, b, c, d)
      }
    }
    return this.solidFromArrays(positions, indices)
  }

  /** 圆管：外圆柱 − 内圆柱 */
  private tubeSolid(od: number, id: number, h: number, fn: number): ManifoldSolid {
    const { Manifold } = this.module
    const segments = Math.max(MIN_SEGMENTS, fn)
    const outer = this.track(Manifold.cylinder(h, od / 2, od / 2, segments, true))
    const inner = this.track(Manifold.cylinder(h, id / 2, id / 2, segments, true))
    const result = this.track(outer.subtract(inner))
    outer.delete()
    inner.delete()
    return result
  }

  /** 顶点 / 索引数组 → 实体（网格构造，用于环体这类解析形体） */
  private solidFromArrays(positions: number[], indices: number[]): ManifoldSolid {
    const { Manifold, Mesh } = this.module
    const options = geometryToMeshOptions({
      position: new Float32Array(positions),
      normal: new Float32Array(0),
      index: new Uint32Array(indices),
    })
    return Manifold.ofMesh(new Mesh(options))
  }

  /**
   * IR 节点 → 几何。
   *
   * 失败处理（0194 C3 口径，内核换掉后仍保留）：
   * ① 抛异常（`Not manifold` 等）→ 该节点退回骨架几何并回报 `fallback`；
   * ② 合法空结果（`isEmpty()`）→ 返回 null，不触发兜底。
   */
  evalNode(node: DesignIRNode, options?: EvalOptions): KernelResult {
    this.assertAlive()
    try {
      const solid = this.solidOf(node, options)
      if (!solid) return { geometry: null, status: 'ok' }
      try {
        if (solid.isEmpty()) return { geometry: null, status: 'ok' }
        const geometry = meshToGeometry(solid.getMesh())
        return { geometry, status: 'ok' }
      } finally {
        solid.delete()
      }
    } catch {
      // 退化输入：退回骨架（图元级近似，不参与布尔），保证「看得见、不静默消失」
      const skeleton = this.skeletonOf(node, options)
      options?.onFailure?.('fallback')
      return { geometry: skeleton, status: 'fallback' }
    }
  }

  /** 布尔树递归求值（n-ary：一次吃全部子体） */
  private solidOf(node: DesignIRNode, options: EvalOptions | undefined): ManifoldSolid | null {
    if (!('children' in node)) return this.primitiveSolid(node, options)
    const { Manifold } = this.module
    const parts: ManifoldSolid[] = []
    try {
      for (const child of node.children) {
        const part = this.solidOf(child, options)
        if (part) parts.push(part)
      }
      if (parts.length === 0) return null
      if (parts.length === 1) {
        const only = parts[0]
        parts.length = 0
        return only
      }
      const combined = node.op === 'union'
        ? Manifold.union(parts)
        : node.op === 'difference'
          ? Manifold.difference(parts)
          : Manifold.intersection(parts)
      return this.track(combined)
    } finally {
      for (const part of parts) part.delete()
    }
  }

  /** 骨架几何（`approximatePrimitives` 的 manifold 版）：图元独立、不做布尔、合并为单实体 */
  private skeletonOf(node: DesignIRNode, options: EvalOptions | undefined): KernelGeometry | null {
    const { Manifold } = this.module
    const parts: ManifoldSolid[] = []
    try {
      collectPrimitives(this, node, options, parts)
      if (parts.length === 0) return null
      const merged = parts.length === 1 ? parts[0] : Manifold.union(parts)
      const owned = parts.length === 1 ? merged : this.track(merged)
      try {
        if (owned.isEmpty()) return null
        return meshToGeometry(owned.getMesh())
      } finally {
        owned.delete()
      }
    } catch {
      return null
    } finally {
      for (const part of parts) part.delete()
    }
  }

  /** 供 `skeletonOf` 递归使用的图元收集（保持 public 以便闭包访问私有构造） */
  collectPrimitive(node: DesignPrimitiveNode, options: EvalOptions | undefined, out: ManifoldSolid[]): void {
    const solid = this.primitiveSolid(node, options)
    if (solid) out.push(solid)
  }

  /** 几何包围盒（几何等价性校验 / 相机框选） */
  static boundingBox = boundingBox
}

/** 收集布尔树里的全部图元（骨架用；不参与 CSG） */
function collectPrimitives(
  kernel: ManifoldKernel,
  node: DesignIRNode,
  options: EvalOptions | undefined,
  out: ManifoldSolid[],
): void {
  if ('children' in node) {
    for (const child of node.children) collectPrimitives(kernel, child, options, out)
    return
  }
  kernel.collectPrimitive(node, options, out)
}

/** 变换栈 → 列主序 4×4 矩阵数组（无变换时返回 null，省掉一次 transform 调用） */
export function transformMatrix(ops: TransformOp[] | undefined): number[] | null {
  if (!ops || ops.length === 0) return null
  return composeTransform(ops).toArray()
}
