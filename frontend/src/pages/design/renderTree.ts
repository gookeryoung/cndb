/** IR → three.js 几何求值（ADR 0079 D4）.
 *
 * 本模块是前端唯一消费 IR 的位置（I1：前端零解析、零求值，只把编译好的
 * 字面量 IR 落成几何）。布尔树自顶向下求值：
 * - 图元 → three 内置几何（tube 为「外圆柱 − 内圆柱」CSG 结果）；
 * - 变换栈按「先外后内」复合（ops[0] 为最外层，M = M0·M1·…·Mn）；
 * - union / difference / intersection 经 three-bvh-csg 求值（首个子实例为保留体）。
 *
 * 单位固定 mm / deg（I5）：不做任何缩放；deg → rad 仅在 rotate 一处换算。
 * 本文件只做纯几何构造（jsdom 可测），WebGL 挂载见 PreviewCanvas。
 */

import * as THREE from 'three'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { DesignIR, DesignIRNode, DesignPrimitiveNode, DesignTransformKind } from '@/api'

const DEG2RAD = Math.PI / 180

/** 预览 LOD 分段上限（需求 0194 C1）.
 *
 * fn 与 CSG 耗时近似平方关系（实测同一回转体 fn=32/48/64/96 → 52/54/83/188 ms），
 * 而 45° FOV 下 24 段与 64 段的三角数差异肉眼不可辨。封顶**只作用于预览求值**：
 * IR、`GET /ir` 与导出（`buildIRMeshes`）一律保持全精度——fn 是用户的导出精度
 * 意图（0192 D6 口径不变）。
 */
export const PREVIEW_FN_CAP = 24

/** 共面自愈的确定性微偏移（mm，需求 0194 C3）.
 *
 * `three-bvh-csg` 在精确共面 / 共边时三角数爆炸甚至抛错（实测 4 个同轴同高圆柱
 * union 必抛 `Cannot read properties of null`）。给布尔体内的图元加 1e-4 mm 偏移
 * 即可绕开，偏移量远低于任何加工公差与像素尺度。
 */
export const EVAL_EPS = 1e-4

/** 单个变换算子（与 IR `transform.ops` 元素同构） */
export type TransformOp = [DesignTransformKind, [number, number, number]]

/** 求值选项（需求 0194 C1 / C3）；缺省 = 全精度、无微偏移（导出与单测口径） */
export interface EvalOptions {
  /** 布尔体内图元的 fn 封顶；`null` / 缺省 = 全精度 */
  fnCap?: number | null
  /** 布尔体内图元追加确定性微偏移（破精确共面） */
  jitter?: boolean
  /** 失败回调：`retry` = 微偏移重试成功，`fallback` = 退回骨架几何（C3） */
  onFailure?: (kind: 'retry' | 'fallback') => void
}

/** 预览默认口径：LOD 封顶 + 微偏移（编辑器页两个开关缺省都开启，见 C1 / C3） */
export const PREVIEW_EVAL: EvalOptions = { fnCap: PREVIEW_FN_CAP, jitter: true }

/** CSG 求值器（单例复用；无状态、线程安全仅限主线程渲染场景） */
let evaluator: Evaluator | null = null
function getEvaluator(): Evaluator {
  evaluator ??= new Evaluator()
  return evaluator
}

/** 把两个几何按布尔算子合并，失败（退化输入）返回 null.
 *
 * `onThrow` 只在求值器**抛异常**时触发（共面退化等），供 `evalNode` 区分
 * 「真的算空」（合法空结果）与「算炸了」（应自愈重试 / 骨架兜底，C3）。
 */
export function evaluatePair(
  a: THREE.BufferGeometry,
  b: THREE.BufferGeometry,
  op: 'union' | 'difference' | 'intersection',
  onThrow?: (error: unknown) => void,
): THREE.BufferGeometry | null {
  const brushA = new Brush(a)
  const brushB = new Brush(b)
  brushA.updateMatrixWorld()
  brushB.updateMatrixWorld()
  const operation = op === 'union' ? ADDITION : op === 'difference' ? SUBTRACTION : INTERSECTION
  try {
    const result = getEvaluator().evaluate(brushA, brushB, operation)
    const geometry = result.geometry
    if (!geometry.getAttribute('position') || geometry.getAttribute('position').count === 0) return null
    return geometry
  } catch (error) {
    onThrow?.(error)
    return null
  }
}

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

/** fn 分段数 → 高度向 / 截面辅助分段（球与环体的另一维取一半，下限 3） */
function halfSegments(fn: number): number {
  return Math.max(3, Math.round(fn / 2))
}

/** 图元 fn 按 LOD 封顶（C1）：`cap` 为空时原样返回；`box` 无 fn 不受影响 */
function cappedFn(fn: number, cap: number | null | undefined): number {
  return cap == null ? fn : Math.min(fn, cap)
}

/** 图元的确定性微偏移（C3）：按「序号 + 算子签名」散列到 [0, eps) 的立方内偏移.
 *
 * 只用于共面重试路径；同一 IR 每次重跑偏移完全相同（I3 确定性口径不破）。
 */
function jitterOps(ops: TransformOp[] | undefined, seq: number): TransformOp[] {
  const base = ops ?? []
  if (base.some(([kind]) => kind === 'scale' || kind === 'mirror')) {
    // 缩放 / 镜像后追加平移会被一起缩放，偏移量不可控：这类图元不参与微偏移
    return base
  }
  const offset = (seq % 7) + 1
  const dx = EVAL_EPS * ((offset % 3) - 1)
  const dy = EVAL_EPS * (((offset >> 1) % 3) - 1)
  const dz = EVAL_EPS * (((offset >> 2) % 3) - 1)
  return [...base, ['translate', [dx, dy, dz]]]
}

/** 图元节点 → 几何（六种，op 与 DSL 图元名一一对应；图元均以原点为中心）.
 *
 * `options.fnCap` 非空时按 LOD 封顶分段（C1）；`options.jitter` 为真时追加微偏移（C3）。
 * 缺省参数 = 全精度、无偏移（导出与既有单测口径）。
 */
export function primitiveGeometry(node: DesignPrimitiveNode, options?: EvalOptions, seq = 0): THREE.BufferGeometry | null {
  const fn = 'fn' in node ? cappedFn(node.fn, options?.fnCap) : 0
  let geometry: THREE.BufferGeometry | null = null
  switch (node.op) {
    case 'box':
      geometry = new THREE.BoxGeometry(node.size[0], node.size[1], node.size[2])
      break
    case 'cyl':
      // DSL 约定 cyl 沿 Z 轴：three 圆柱默认沿 Y，绕 X 旋 90° 把 Y 对到 Z
      geometry = new THREE.CylinderGeometry(node.d / 2, node.d / 2, node.h, fn).rotateX(Math.PI / 2)
      break
    case 'sphere':
      geometry = new THREE.SphereGeometry(node.r, fn, halfSegments(fn))
      break
    case 'cone':
      // d1 为底径（−Z 端）、d2 为顶径（+Z 端）
      geometry = new THREE.CylinderGeometry(node.d2 / 2, node.d1 / 2, node.h, fn).rotateX(Math.PI / 2)
      break
    case 'torus':
      // three 环体默认绕 Z 轴（XY 平面内），与机械口径一致
      geometry = new THREE.TorusGeometry(node.r, node.tube, halfSegments(fn), fn)
      break
    case 'tube':
      geometry = evaluatePair(
        new THREE.CylinderGeometry(node.od / 2, node.od / 2, node.h, fn).rotateX(Math.PI / 2),
        new THREE.CylinderGeometry(node.id / 2, node.id / 2, node.h, fn).rotateX(Math.PI / 2),
        'difference',
      )
      break
    default:
      geometry = null
  }
  const ops = options?.jitter ? jitterOps(node.transform?.ops, seq) : node.transform?.ops
  if (geometry) geometry.applyMatrix4(composeTransform(ops))
  return geometry
}

/** 求值结果：`threw` 区分「求值器抛异常」与「合法空结果」 */
interface EvalAttempt {
  geometry: THREE.BufferGeometry | null
  threw: boolean
}

/** 图元序号游标：微偏移按序号散列，保证布尔体内各图元偏移互不相同（C3） */
interface EvalCursor {
  n: number
}

/** 单次布尔树求值（内部；不处理失败重试） */
function evalOnce(node: DesignIRNode, options: EvalOptions | undefined, cursor: EvalCursor): EvalAttempt {
  if (!('children' in node)) {
    cursor.n += 1
    return { geometry: primitiveGeometry(node, options, cursor.n), threw: false }
  }
  const parts: THREE.BufferGeometry[] = []
  let threw = false
  for (const child of node.children) {
    const childResult = evalOnce(child, options, cursor)
    threw ||= childResult.threw
    if (childResult.geometry) parts.push(childResult.geometry)
  }
  if (parts.length === 0) return { geometry: null, threw }
  let acc = parts[0]
  for (let i = 1; i < parts.length; i += 1) {
    const merged = evaluatePair(acc, parts[i], node.op, () => { threw = true })
    if (!merged) return { geometry: null, threw }
    acc = merged
  }
  return { geometry: acc, threw }
}

/** IR 节点 → 几何（布尔树递归求值；空结果 / 全部子体退化时返回 null）.
 *
 * 需求 0194 C3：求值器抛异常（共面退化）时**不再直接丢整个节点**——
 * ① 先用带微偏移的图元重试一次（自愈，`onFailure('retry')`）；
 * ② 仍失败则退回该节点的 `approximatePrimitives` 骨架并合并为单几何
 *    （`onFailure('fallback')`），保证「看得见、不静默消失」。
 * 合法空结果（如两个不相交体求交）仍返回 null，不触发兜底。
 */
export function evalNode(node: DesignIRNode, options?: EvalOptions): THREE.BufferGeometry | null {
  const first = evalOnce(node, options, { n: 0 })
  if (!first.threw) return first.geometry

  // ① 微偏移重试：无论调用方是否已开 jitter，重试一律带 jitter
  const retried = evalOnce(node, { ...options, jitter: true }, { n: 0 })
  if (!retried.threw && retried.geometry) {
    options?.onFailure?.('retry')
    return retried.geometry
  }

  // ② 骨架兜底：图元近似 + 合并，保证节点仍有可看几何
  const parts = approximatePrimitives(node, options)
  if (parts.length === 0) return null
  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts.map(toMergeable), false)
  options?.onFailure?.('fallback')
  return merged
}

/** 合并前的属性归一（与 PreviewCanvas.toMergable 同口径）：统一非 indexed + 只留 position/normal */
function toMergeable(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normalized = geometry.index ? geometry.toNonIndexed() : geometry
  for (const key of Object.keys(normalized.attributes)) {
    if (key !== 'position' && key !== 'normal') normalized.deleteAttribute(key)
  }
  if (!normalized.getAttribute('normal')) normalized.computeVertexNormals()
  return normalized
}

/** 非布尔近似（ADR 0086 C8 首帧）：布尔树只展开图元、跳过 CSG 求值.
 *
 * 每个图元独立套用自己的 transform；布尔节点无 transform（编译期已下推），
 * 递归拼接即可。首帧同步渲染该结果作为骨架，CSG 精确结果由 Worker 渐进替换。
 * 需求 0194 起支持 `options.fnCap`（骨架也走 LOD）；骨架**不加微偏移**——
 * 它不参与 CSG，偏移只会让位姿与精确结果对不上。
 */
export function approximatePrimitives(node: DesignIRNode, options?: EvalOptions): THREE.BufferGeometry[] {
  const skeletonOptions = options?.jitter ? { ...options, jitter: false } : options
  if (!('children' in node)) {
    const geometry = primitiveGeometry(node, skeletonOptions)
    return geometry ? [geometry] : []
  }
  const out: THREE.BufferGeometry[] = []
  for (const child of node.children) out.push(...approximatePrimitives(child, options))
  return out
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
 * 现有 Worker 缓存一次都命中不了（实测 200 × 板 8 孔 = 200 次全量 CSG）。
 * 这里把公共前缀剥出来，得到「形状签名」用于缓存，位姿由调用方套矩阵复现：
 * - 布尔运算对**刚体变换**（translate / rotate）等变，先算再套矩阵与先套再算等价；
 * - `scale` / `mirror` 不剥离：镜像会翻转绕向、缩放的后续平移量不可控，
 *   这类节点整体退化为现有完整哈希口径（行为与今天一致）。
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
 * 必须含求值口径（`fnCap` / `jitter`）：同一形状在快速档与完整档下几何不同，
 * 只用形状哈希会让「切到完整档」仍拿到低模（或反之）。分区键里已有这两项，
 * 这里再带上是为了让 **Worker 内存缓存**（不分区）也能正确区分。
 */
export function shapeCacheKey(shape: DesignIRNode, options?: EvalOptions): string {
  const cap = options?.fnCap == null ? 'full' : String(options.fnCap)
  return `${cap}|${options?.jitter ? 'j' : 'n'}|${JSON.stringify(shape)}`
}

/** 公共变换前缀 → 4×4 矩阵（列主序 16 元组，供 Worker 消息传输） */
export function prefixMatrix(prefix: TransformOp[]): number[] {
  return composeTransform(prefix).toArray()
}

/** 4×4 列主序 16 元组 → Matrix4 */
export function matrixFromArray(values: number[]): THREE.Matrix4 {
  return new THREE.Matrix4().fromArray(values)
}

/** 序列化几何（Worker → 主线程传输；transferable 数组） */
export interface SerializedGeometry {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
}

/** three BufferGeometry → 可传输结构（拷贝，源几何可继续持有缓存） */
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

/** 序列化几何 → three BufferGeometry（主线程重建） */
export function deserializeGeometry(data: SerializedGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3))
  if (data.normal.length === data.position.length) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3))
  }
  if (data.index.length > 0) geometry.setIndex(new THREE.BufferAttribute(data.index, 1))
  return geometry
}

/** IR 统计（预览信息条 / 测试断言用） */
export function irStats(ir: DesignIR | null | undefined): { nodes: number; triangles: number } {
  let triangles = 0
  for (const node of ir?.nodes ?? []) {
    const geometry = evalNode(node)
    const position = geometry?.getAttribute('position')
    if (position) triangles += Math.floor(position.count / 3)
  }
  return { nodes: ir?.nodes.length ?? 0, triangles }
}

/** IR → 三维网格组（材质统一由 PreviewCanvas 提供；本函数只产几何） */
export function buildIRMeshes(ir: DesignIR | null | undefined): THREE.Mesh[] {
  const material = new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.15, roughness: 0.55 })
  const meshes: THREE.Mesh[] = []
  for (const node of ir?.nodes ?? []) {
    const geometry = evalNode(node)
    if (!geometry) continue
    meshes.push(new THREE.Mesh(geometry, material))
  }
  return meshes
}
