/** IR 几何工具（ADR 0079 D4 / 需求 0195）—— 变换、形状去重、几何容器.
 *
 * **求值已不在本文件**：0195 把布尔求值内核从 `three-bvh-csg` 彻底换为 `manifold-3d`
 * （WASM 拓扑实体建模），求值入口在 `designKernel/`。本文件只保留三类与内核无关的东西：
 *
 * 1. **变换栈**：IR 的 `transform.ops` → 4×4 矩阵（`composeTransform`）。矩阵同时喂给
 *    内核（`solid.transform(matrix)`）与主线程（实例化复现位姿），两边必须同一口径。
 * 2. **形状去重**（0194 C2）：剥离「所有图元的公共变换前缀」得到形状签名，让同零件多实例
 *    只求值一次。这是内核无关的纯结构变换，换内核后收益更大（实测板 8 孔 ×20 实例
 *    171 ms → 9 ms）。
 * 3. **几何容器**：`SerializedGeometry`（position / normal / index 三件套），Worker 传输、
 *    持久缓存、导出三处共用同一结构。
 *
 * 单位固定 mm / deg（I5）：不做任何缩放；deg → rad 仅在 `opMatrix` 一处换算。
 */

import * as THREE from 'three'
import type { DesignIR, DesignIRNode, DesignPrimitiveNode, DesignTransformKind } from '@/api'

const DEG2RAD = Math.PI / 180

/** 预览 LOD 分段上限（需求 0194 C1，0195 C2 起降级为**兜底开关、默认关**）.
 *
 * 换内核后全精度已快于旧的 LOD 路径（实测行星减速器 62 ms vs 145 ms），封顶只会损失精度；
 * 仅在低端设备 / 超大模型手动打开。导出与 `GET /ir` 始终不受影响。
 */
export const PREVIEW_FN_CAP = 24

/** 单个变换算子（与 IR `transform.ops` 元素同构） */
export type TransformOp = [DesignTransformKind, [number, number, number]]

/** 求值选项（需求 0194 C1 / 0195 C2）；缺省 = 全精度 */
export interface EvalOptions {
  /** 图元 `fn` 封顶；`null` / 缺省 = 全精度（默认口径） */
  fnCap?: number | null
  /** 失败回调：`fallback` = 退回骨架几何（内核抛异常时） */
  onFailure?: (kind: 'retry' | 'fallback') => void
}

/** 预览默认口径：全精度（0195 D3：换内核后不再需要 LOD 换速度） */
export const PREVIEW_EVAL: EvalOptions = { fnCap: null }

/** 单个变换 → 矩阵（deg 语义：绕 X、再绕 Y、再绕 Z，OpenSCAD 同序） */
export function opMatrix(kind: DesignTransformKind, v: [number, number, number]): THREE.Matrix4 {
  const [x, y, z] = v
  switch (kind) {
    case 'translate':
      return new THREE.Matrix4().makeTranslation(x, y, z)
    case 'rotate': {
      // 先绕 X 再绕 Y 再绕 Z：M = Rz·Ry·Rx（列向量右乘语义）
      const rx = new THREE.Matrix4().makeRotationX(x * DEG2RAD)
      const ry = new THREE.Matrix4().makeRotationY(y * DEG2RAD)
      const rz = new THREE.Matrix4().makeRotationZ(z * DEG2RAD)
      return new THREE.Matrix4().multiplyMatrices(rz, new THREE.Matrix4().multiplyMatrices(ry, rx))
    }
    case 'scale':
      return new THREE.Matrix4().makeScale(x, y, z)
    case 'mirror': {
      // 关于法向量为 (x,y,z) 过原点平面的镜像：M = I − 2nnᵀ/(n·n)
      const d = x * x + y * y + z * z
      if (d === 0) return new THREE.Matrix4()
      return new THREE.Matrix4().set(
        1 - (2 * x * x) / d, (-2 * x * y) / d, (-2 * x * z) / d, 0,
        (-2 * y * x) / d, 1 - (2 * y * y) / d, (-2 * y * z) / d, 0,
        (-2 * z * x) / d, (-2 * z * y) / d, 1 - (2 * z * z) / d, 0,
        0, 0, 0, 1,
      )
    }
    default:
      return new THREE.Matrix4()
  }
}

/** 变换栈复合：ops[0] 为最外层，M = M0·M1·…·Mn（内层先作用于点） */
export function composeTransform(ops: Array<[DesignTransformKind, [number, number, number]]> | undefined): THREE.Matrix4 {
  const m = new THREE.Matrix4()
  for (const [kind, v] of ops ?? []) m.multiply(opMatrix(kind, v))
  return m
}

/** 可传输几何（position / normal / index 三件套）.
 *
 * 与 0194 的差别：**保留索引**。manifold 直接给索引三角形，不再需要 three 的
 * `toNonIndexed()` 展开——行星减速器序列化体积 12.2 MB → 0.3 MB（0195 C5）。
 */
export interface SerializedGeometry {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
}

/** 形状签名拆分结果（需求 0194 C2） */
export interface ShapeSplit {
  /** 剥掉公共变换前缀后的节点（用作缓存键 / 求值输入） */
  shape: DesignIRNode
  /** 公共变换前缀（应用顺序与 `transform.ops` 一致；空数组 = 无可剥离前缀） */
  prefix: TransformOp[]
}

/** 两个变换算子是否等价（同 kind + 三分量逐项相等） */
function sameOp(a: TransformOp, b: TransformOp): boolean {
  if (a[0] !== b[0]) return false
  for (let i = 0; i < 3; i += 1) {
    if (Math.abs(a[1][i] - b[1][i]) > 1e-9) return false
  }
  return true
}

/** 剥离「所有图元的公共变换前缀」（需求 0194 C2）.
 *
 * 同零件多实例的 IR 里，每个图元的 `transform.ops` 都以同一个实例变换开头
 * （编译器把变换下推到图元，ADR 0079 §2），因此完整节点 JSON 因位姿不同而互不相同，
 * 缓存一次都命中不了。这里把公共前缀剥出来，得到「形状签名」用于缓存，位姿由调用方
 * 套矩阵复现：
 * - 布尔运算对**刚体变换**（translate / rotate）等变，先算再套矩阵与先套再算等价；
 * - `scale` / `mirror` 不剥离：镜像会翻转绕向、缩放的后续平移量不可控（0195 内核
 *   支持负行列式，但去重口径不变，避免扩大改动面）。
 */
export function splitCommonTransform(node: DesignIRNode): ShapeSplit {
  const leaves: TransformOp[][] = []
  const collect = (current: DesignIRNode) => {
    if ('children' in current) {
      for (const child of current.children) collect(child)
      return
    }
    leaves.push(current.transform?.ops ?? [])
  }
  collect(node)
  if (leaves.length === 0) return { shape: node, prefix: [] }

  const shortest = Math.min(...leaves.map(ops => ops.length))
  let prefixLength = 0
  for (let i = 0; i < shortest; i += 1) {
    const head = leaves[0][i]
    if (head[0] !== 'translate' && head[0] !== 'rotate') break
    if (!leaves.every(ops => sameOp(ops[i], head))) break
    prefixLength = i + 1
  }
  if (prefixLength === 0) return { shape: node, prefix: [] }

  const strip = (current: DesignIRNode): DesignIRNode => {
    if ('children' in current) {
      return { ...current, children: current.children.map(strip) } as DesignIRNode
    }
    const rest = (current.transform?.ops ?? []).slice(prefixLength)
    const { transform: _dropped, ...rest0 } = current
    return (rest.length > 0 ? { ...rest0, transform: { ops: rest } } : rest0) as DesignIRNode
  }
  return { shape: strip(node), prefix: leaves[0].slice(0, prefixLength) }
}

/** 形状缓存键（Worker 内存缓存 + 主线程持久缓存共用同一口径）.
 *
 * 必须含求值口径（`fnCap`）：同一形状在兜底档与全精度档下几何不同，只用形状哈希会让
 * 「切到完整档」仍拿到低模（或反之）。
 */
export function shapeCacheKey(shape: DesignIRNode, options?: EvalOptions): string {
  const cap = options?.fnCap == null ? 'full' : String(options.fnCap)
  return `${cap}|${JSON.stringify(shape)}`
}

/** 公共变换前缀 → 4×4 矩阵（列主序 16 元组，供 Worker 消息传输） */
export function prefixMatrix(prefix: TransformOp[]): number[] {
  return composeTransform(prefix).toArray()
}

/** 4×4 列主序 16 元组 → Matrix4 */
export function matrixFromArray(values: number[]): THREE.Matrix4 {
  return new THREE.Matrix4().fromArray(values)
}

/** 序列化几何 → three BufferGeometry（主线程渲染用） */
export function deserializeGeometry(data: SerializedGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3))
  if (data.normal.length === data.position.length) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3))
  }
  if (data.index.length > 0) geometry.setIndex(new THREE.BufferAttribute(data.index, 1))
  return geometry
}

/** three BufferGeometry → 序列化几何（无内核路径的兜底与测试用） */
export function serializeGeometry(geometry: THREE.BufferGeometry): SerializedGeometry {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  return {
    position: position.array.slice() as Float32Array,
    normal: normal ? (normal.array.slice() as Float32Array) : new Float32Array(0),
    index: index ? (index.array.slice() as Uint32Array) : new Uint32Array(0),
  }
}

/** fn 分段数 → 高度向 / 截面辅助分段（球与环体的另一维取一半，下限 3） */
function halfSegments(fn: number): number {
  return Math.max(3, Math.round(fn / 2))
}

/** 图元 fn 按 LOD 封顶（0194 C1 兜底开关；缺省不封顶） */
function cappedFn(fn: number, cap: number | null | undefined): number {
  return cap == null ? fn : Math.min(fn, cap)
}

/** 单个图元的 three 几何（**仅用于首帧骨架**，不参与布尔求值）.
 *
 * 骨架必须与内核无关：① 它的价值是「立刻有东西可看」，走 wasm 反而多一次内核调用；
 * ② 内核加载失败（wasm 不可用）时骨架就是最终画面，降级路径必须能独立工作。
 * 与 `designKernel/manifold.ts` 的实体构造同口径（box 居中、cyl/cone 沿 Z、torus 绕 Z）。
 */
export function primitiveGeometry(node: DesignPrimitiveNode, options?: EvalOptions): THREE.BufferGeometry | null {
  const fn = 'fn' in node ? cappedFn(node.fn, options?.fnCap) : 0
  const segments = Math.max(3, fn)
  let geometry: THREE.BufferGeometry | null = null
  switch (node.op) {
    case 'box':
      geometry = new THREE.BoxGeometry(node.size[0], node.size[1], node.size[2])
      break
    case 'cyl':
      // DSL 约定 cyl 沿 Z 轴：three 圆柱默认沿 Y，绕 X 旋 90° 把 Y 对到 Z
      geometry = new THREE.CylinderGeometry(node.d / 2, node.d / 2, node.h, segments).rotateX(Math.PI / 2)
      break
    case 'cone':
      // d1 为底径（−Z 端）、d2 为顶径（+Z 端）
      geometry = new THREE.CylinderGeometry(node.d2 / 2, node.d1 / 2, node.h, segments).rotateX(Math.PI / 2)
      break
    case 'sphere':
      geometry = new THREE.SphereGeometry(node.r, segments, halfSegments(fn))
      break
    case 'torus':
      geometry = new THREE.TorusGeometry(node.r, node.tube, halfSegments(fn), segments)
      break
    case 'tube':
      // 骨架不挖内孔（只画外圆柱）：首帧只要轮廓，孔洞由内核精确结果补上
      geometry = new THREE.CylinderGeometry(node.od / 2, node.od / 2, node.h, segments).rotateX(Math.PI / 2)
      break
    default:
      geometry = null
  }
  if (geometry) geometry.applyMatrix4(composeTransform(node.transform?.ops))
  return geometry
}

/** 非布尔近似（ADR 0086 C8 首帧）：布尔树只展开图元、跳过布尔求值.
 *
 * 每个图元独立套用自己的 transform；布尔节点无 transform（编译期已下推），
 * 递归拼接即可。首帧同步渲染该结果作为骨架，精确几何由内核渐进替换。
 */
export function approximatePrimitives(node: DesignIRNode, options?: EvalOptions): THREE.BufferGeometry[] {
  if (!('children' in node)) {
    const geometry = primitiveGeometry(node, options)
    return geometry ? [geometry] : []
  }
  const out: THREE.BufferGeometry[] = []
  for (const child of node.children) out.push(...approximatePrimitives(child, options))
  return out
}

/** IR 统计（预览信息条 / 测试断言用；**骨架口径**，不做布尔求值）.
 *
 * 0195 起求值是异步的（wasm 内核），同步统计只能按骨架算。真实三角数由
 * `PreviewCanvas.onStats` 在几何就位后上报；本函数只用于「IR 有没有东西」这类快速判定。
 */
export function irStats(ir: DesignIR | null | undefined): { nodes: number; triangles: number } {
  let triangles = 0
  for (const node of ir?.nodes ?? []) {
    for (const geometry of approximatePrimitives(node)) {
      const position = geometry.getAttribute('position')
      if (position) triangles += Math.floor(position.count / 3)
      geometry.dispose()
    }
  }
  return { nodes: ir?.nodes?.length ?? 0, triangles }
}
