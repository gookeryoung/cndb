/** 3D 实时预览画布 —— three.js WebGL2 渲染 + 轨道拖拽（ADR 0079 D4）.
 *
 * 本组件是 three 渲染管线的唯一挂载点，与 renderTree（纯几何求值）拆开：
 * 纯求值可在 jsdom 单测，WebGL 挂载只在真实浏览器 / e2e 下运行。
 * 视角口径：机械制图 Z 轴向上（Object3D.DEFAULT_UP 全局置一次，仅本 chunk 生效）。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { DesignIR, DesignIRNode } from '@/api'
import {
  approximatePrimitives,
  deserializeGeometry,
  evalNode,
  matrixFromArray,
  prefixMatrix,
  PREVIEW_FN_CAP,
  shapeCacheKey,
  splitCommonTransform,
  type EvalOptions,
  type SerializedGeometry,
} from './renderTree'
import {
  cacheKey,
  cachePartition,
  readGeometry,
  writeGeometry,
} from './designGeometryCache'
import { viewPreset, type ViewOrientation } from './viewOrient'

// 机械制图 Z 轴向上：模块加载时置一次（本 chunk 才会 import three）
THREE.Object3D.DEFAULT_UP.set(0, 0, 1)

/** 合并前的属性归一：mergeGeometries 要求所有几何 indexed/非 indexed 一致且属性集相同
 *（CSG 结果非 indexed、图元 indexed，混合必失败），统一转非 indexed 并裁剪到 position/normal。 */
function toMergable(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normalized = geometry.index ? geometry.toNonIndexed() : geometry
  for (const key of Object.keys(normalized.attributes)) {
    if (key !== 'position' && key !== 'normal') normalized.deleteAttribute(key)
  }
  if (!normalized.getAttribute('normal')) normalized.computeVertexNormals()
  return normalized
}

export interface PreviewStats {
  nodes: number
  triangles: number
}

/** 视口控制 API（ADR 0103 D4）：工具条 UI 在编辑器页，能力由本组件按引用暴露 */
export interface ViewportApi {
  /** 七向定向（D11 术语表） */
  orientTo: (key: ViewOrientation) => void
  /** 布满视图（框住当前包围盒） */
  fit: () => void
  /** 地面网格受控显隐 */
  setGridVisible: (visible: boolean) => void
  /** 树↔视口联动高亮（D8）：顶层 nodes 下标集合，emissive tint 3s 渐隐 */
  highlight: (indices: number[]) => void
  /** 结构树勾选显隐（需求 0193 C2）：顶层 nodes 下标集合持久显隐；
   * 传空集合 = 全部显示。切 IR 后由编辑器页重发当前集合。 */
  setVisible: (hiddenIndices: number[]) => void
}

interface PreviewCanvasProps {
  ir: DesignIR | null
  /** 渲染完成 / IR 清空时回传统计（信息条展示） */
  onStats?: (stats: PreviewStats) => void
  /** 视口能力就绪回调（挂载后调用一次；卸载时回调 null） */
  onViewportApi?: (api: ViewportApi | null) => void
  /** 首帧可看几何就绪（需求 0192 C5）：骨架构建完成即回调，不等 Worker 精确替换。
   * IR 变更后重新进入「未就绪」，由编辑器页据此开关载入层（D3）。 */
  onFirstFrame?: () => void
  /** 预览求值口径（需求 0194 C1 / C3）：LOD 封顶与微偏移开关；缺省 = 两者都开。
   * 导出与 `buildIRMeshes` 不受本属性影响（始终全精度）。 */
  evalOptions?: { lod?: boolean; jitter?: boolean }
  /** 持久缓存分区（需求 0194 C4）：`workspace/design/contentHash`；
   * 提供时命中直接反序列化，否则只走 Worker 内存缓存。 */
  cacheScope?: { workspaceId: number | string; designId: number | string; contentHash: string } | null
}

/** 高亮渐隐时长（ms）：常亮 2.4s 后 0.6s 线性淡出（D8） */
const HIGHLIGHT_HOLD = 2400
const HIGHLIGHT_FADE = 600

/** Worker 节点结果消息（0194：新增形状哈希 / 实例矩阵 / 求值状态） */
interface WorkerNodeMessage {
  type: 'node'
  gen: number
  index: number
  key: number
  /** 剥离的公共变换前缀矩阵（列主序 16 元组）；null = 无前缀 */
  matrix: number[] | null
  status: 'ok' | 'retry' | 'fallback'
  geometry: SerializedGeometry | null
}

/** Worker 池上限（需求 0194 C5）：顶层 nodes 彼此独立，按核数分片；
 * 超过 4 个的收益被调度与内存开销吃掉（实测 24 核实测 n16/n24 差距有限）。 */
const WORKER_POOL_MAX = 4

/** 形状签名哈希（FNV-1a 32 位；键文本由 `shapeCacheKey` 生成，与 Worker 侧同一口径） */
export function shapeHash(shape: DesignIRNode, options?: EvalOptions): number {
  const text = shapeCacheKey(shape, options)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 节点的公共变换前缀矩阵（列主序 16 元组）；无前缀返回 null（C2） */
export function prefixMatrixOf(node: DesignIRNode): number[] | null {
  const { prefix } = splitCommonTransform(node)
  return prefix.length > 0 ? prefixMatrix(prefix) : null
}

/** 创建渲染 Worker（失败返回 null：jsdom / 环境不支持时回退主线程同步求值） */
function createDesignWorker(): Worker | null {
  try {
    return new Worker(new URL('./designWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }
}

/** 创建 Worker 池（需求 0194 C5）：`hardwareConcurrency` 上限 4，最少 1 个.
 * 任一 Worker 创建失败即退化为单 Worker（池不是正确性依赖）。
 */
export function createDesignWorkerPool(): Worker[] {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency
    ? navigator.hardwareConcurrency
    : 1
  const size = Math.max(1, Math.min(WORKER_POOL_MAX, Math.floor(cores)))
  const pool: Worker[] = []
  for (let i = 0; i < size; i += 1) {
    const worker = createDesignWorker()
    if (!worker) break
    pool.push(worker)
  }
  return pool
}

/** 共享材质（进程级单例；仅挂材质、不随几何销毁） */
let sharedMaterial: THREE.MeshStandardMaterial | null = null
function getMaterial(): THREE.MeshStandardMaterial {
  sharedMaterial ??= new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.15, roughness: 0.55 })
  return sharedMaterial
}

/** 自适应框选距离（纯数学）：取水平 / 竖直视场角中较小者，保证两个方向都框入 */
export function fitDistance(fovDeg: number, aspect: number, radius: number, padding = 1.6): number {
  const halfV = (fovDeg * Math.PI) / 360
  const halfH = Math.atan(Math.tan(halfV) * Math.max(aspect, 1e-6))
  return (Math.max(radius, 1) * padding) / Math.tan(Math.min(halfV, halfH))
}

/** 计算把相机放到能框住包围盒的距离（对角视角） */
export function frameCamera(camera: THREE.PerspectiveCamera, box: THREE.Box3, fit = 1.6): boolean {
  if (box.isEmpty()) return false
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const radius = Math.max(size.length() / 2, 1)
  const distance = radius * fit / Math.tan((camera.fov * Math.PI / 180) / 2)
  // 经典等轴测视角：+X 前、−Y 左、+Z 上（Z-up 世界）
  const dir = new THREE.Vector3(1, -1, 0.65).normalize()
  camera.position.copy(center).addScaledVector(dir, distance)
  camera.near = Math.max(distance / 1000, 0.1)
  camera.far = distance * 100
  camera.updateProjectionMatrix()
  camera.lookAt(center)
  return true
}

export default function PreviewCanvas({ ir, onStats, onViewportApi, onFirstFrame, evalOptions: evalOptionsProp, cacheScope }: PreviewCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const groupRef = useRef<THREE.Group | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const statsRef = useRef(onStats)
  statsRef.current = onStats
  const firstFrameRef = useRef(onFirstFrame)
  firstFrameRef.current = onFirstFrame
  const viewportApiRef = useRef(onViewportApi)
  viewportApiRef.current = onViewportApi
  // 最新 IR：高亮按所需下标即时求值单个节点（不额外常驻几何，ADR 0103 D8）
  const irRef = useRef<DesignIR | null>(ir)
  irRef.current = ir
  // 预览求值口径（C1 / C3）：属性缺省 = 两项都开（与 designPreviewPrefs 默认值一致）
  const evalOptions = useMemo(
    () => ({ lod: evalOptionsProp?.lod ?? true, jitter: evalOptionsProp?.jitter ?? true }),
    [evalOptionsProp?.lod, evalOptionsProp?.jitter],
  )
  const [unsupported, setUnsupported] = useState(false)
  // 高亮中的实体数：写进宿主 data 属性，供 e2e 断言联动（canvas 内部状态无法外部观测）
  const [highlightCount, setHighlightCount] = useState(0)
  // 隐藏中的实体数（0193 C2）：同上，data-hidden-nodes 供测试 / 观测
  const [hiddenCount, setHiddenCount] = useState(0)
  // 求值失败计数（需求 0194 C3）：写进 data 属性供测试 / e2e 观测（canvas 内部状态无法外部观测）
  const [evalFailed, setEvalFailed] = useState(0)
  // Worker 池（C8 / C5）：惰性创建一次；消息处理经 handlerRef 转发到最新 IR effect
  const workersRef = useRef<Worker[]>([])
  const handlerRef = useRef<((event: MessageEvent) => void) | null>(null)
  const genRef = useRef(0)
  const nodeGroupsRef = useRef<Map<number, THREE.Group>>(new Map())
  // 每节点几何缓存（0193 C2）：CSG 合并成静态网格后仍能按节点重建显隐；随 IR effect 清理
  const nodeGeometriesRef = useRef<Map<number, THREE.BufferGeometry[]>>(new Map())
  // 当前隐藏集合（0193 C2）：IR 重建 / Worker 替换后按此恢复显隐
  const hiddenRef = useRef<Set<number>>(new Set())
  const trianglesRef = useRef(0)
  const lastStatsAtRef = useRef(0)

  // 统一统计上报：nodes 只计可见节点（0193 C2，隐藏的不计入读数），triangles 取当前已挂载几何合计。
  // 节流：渐进替换期间每个节点都会变化，限频 200ms 防止整页 React 重渲染风暴
  const reportStats = (ir: DesignIR | null, force = false) => {
    const now = performance.now()
    if (!force && now - lastStatsAtRef.current < 200) return
    lastStatsAtRef.current = now
    const visibleNodes = ir ? Math.max(0, ir.nodes.length - hiddenRef.current.size) : 0
    statsRef.current?.({ nodes: visibleNodes, triangles: trianglesRef.current })
  }

  /** 显隐应用（0193 C2）：按 nodeGroupsRef（index → Group）置 visible；
   * 静态合并网格场景在 rebuildStaticMesh 里按 hiddenRef 排除，这里只负责分组态 */
  const applyGroupVisibility = () => {
    for (const [index, nodeGroup] of nodeGroupsRef.current) {
      nodeGroup.visible = !hiddenRef.current.has(index)
    }
    setHiddenCount(hiddenRef.current.size)
  }

  // ── WebGL 场景：仅挂载一次（上下文创建失败降级为提示块，不抛错） ──
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x1c2430)

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000)
    cameraRef.current = camera

    // 预览性能优先（C8）：不开 MSAA（SwiftShader / 低端 GPU 上初始化与渲染代价高），
    // 以高 pixelRatio + 材质 roughness 弥补观感
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false })
    } catch {
      // WebGL 不可用（无 GPU / 远程会话 / 旧内核 headless）：显示提示而非白屏
      setUnsupported(true)
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    host.appendChild(renderer.domElement)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.setAttribute('data-testid', 'design-preview-canvas')

    // 灯光：环境 + 两盏平行光（主光 + 补光），无阴影（预览性能优先）
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.1))
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(120, -160, 220)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xffffff, 0.5)
    fill.position.set(-180, 120, -80)
    scene.add(fill)

    // 地面网格（XY 平面，Z-up）：机械图视角参考系；显隐由视口工具条控制（C3）
    const grid = new THREE.GridHelper(400, 20, 0x3a4656, 0x2a3342)
    grid.rotation.x = Math.PI / 2
    scene.add(grid)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.12
    controlsRef.current = controls

    const group = new THREE.Group()
    groupRef.current = group
    scene.add(group)

    // ── 视口能力（ADR 0103 C3 / C4 / C7）：定向 / fit / 网格 / 高亮 ──
    const highlightGroup = new THREE.Group()
    scene.add(highlightGroup)
    const highlightMaterial = new THREE.MeshStandardMaterial({
      color: 0xffb44d,
      emissive: 0xff8a1e,
      emissiveIntensity: 0.9,
      transparent: true,
      opacity: 0.85,
      // 与静态合并网格同面高亮：深度偏移避免 z-fighting
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    let fadeTimer = 0
    let fadeFrame = 0
    let disposed = false
    const clearHighlight = () => {
      window.clearTimeout(fadeTimer)
      window.cancelAnimationFrame(fadeFrame)
      for (const child of highlightGroup.children) {
        if (child instanceof THREE.Mesh) child.geometry.dispose()
      }
      highlightGroup.clear()
      highlightMaterial.opacity = 0.85
      if (!disposed) setHighlightCount(0)
    }
    const fadeHighlight = () => {
      const started = performance.now()
      const step = () => {
        if (disposed) return
        const progress = Math.min(1, (performance.now() - started) / HIGHLIGHT_FADE)
        highlightMaterial.opacity = 0.85 * (1 - progress)
        if (progress < 1) fadeFrame = window.requestAnimationFrame(step)
        else clearHighlight()
      }
      fadeFrame = window.requestAnimationFrame(step)
    }
    const highlight = (indices: number[]) => {
      clearHighlight()
      const current = irRef.current
      if (!current || indices.length === 0) return
      let count = 0
      for (const index of indices) {
        const node = current.nodes[index]
        if (!node) continue
        const geometry = evalNode(node)
        if (!geometry) continue
        highlightGroup.add(new THREE.Mesh(geometry, highlightMaterial))
        count += 1
      }
      if (count === 0) return
      setHighlightCount(count)
      fadeTimer = window.setTimeout(fadeHighlight, HIGHLIGHT_HOLD)
    }
    const boxOf = (): THREE.Box3 | null => {
      const box = new THREE.Box3().setFromObject(group)
      return box.isEmpty() ? null : box
    }
    const orientTo = (key: ViewOrientation) => {
      const preset = viewPreset(key)
      if (!preset) return
      const box = boxOf()
      const center = box ? box.getCenter(new THREE.Vector3()) : controls.target.clone()
      const radius = box ? Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1) : 1
      const distance = Math.max(camera.position.distanceTo(controls.target), radius * 0.5)
      camera.up.set(preset.up[0], preset.up[1], preset.up[2])
      camera.position.copy(center).addScaledVector(
        new THREE.Vector3(preset.dir[0], preset.dir[1], preset.dir[2]).normalize(),
        distance,
      )
      camera.lookAt(center)
      controls.target.copy(center)
      controls.update()
    }
    const fit = () => {
      const box = boxOf()
      if (!box) return
      const center = box.getCenter(new THREE.Vector3())
      // 自适应缩放：沿用当前视线方向与 up，仅按视口宽高比调整相机距离，
      // 不改视图方位（定向由 orientTo 负责）
      const dir = camera.position.clone().sub(controls.target)
      if (dir.lengthSq() < 1e-9) dir.set(1, -1, 0.65) // 尚未定向（相机与目标重合）时借等轴测方向
      dir.normalize()
      const size = box.getSize(new THREE.Vector3())
      const distance = fitDistance(camera.fov, camera.aspect, size.length() / 2)
      camera.position.copy(center).addScaledVector(dir, distance)
      camera.near = Math.max(distance / 1000, 0.1)
      camera.far = distance * 100
      camera.updateProjectionMatrix()
      camera.lookAt(center)
      controls.target.copy(center)
      controls.update()
    }
    viewportApiRef.current?.({
      orientTo,
      fit,
      setGridVisible: (visible: boolean) => { grid.visible = visible },
      highlight,
      setVisible: setVisibleFromApi,
    })

    const resize = () => {
      const w = host.clientWidth || 1
      const h = host.clientHeight || 1
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(host)

    let raf = 0
    const tick = () => {
      controls.update()
      renderer.render(scene, camera)
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)

    return () => {
      disposed = true
      viewportApiRef.current?.(null)
      window.clearTimeout(fadeTimer)
      window.cancelAnimationFrame(fadeFrame)
      window.cancelAnimationFrame(raf)
      observer.disconnect()
      controls.dispose()
      highlightMaterial.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      // 几何与材质在 IR 切换 effect 中清理，这里只兜底清空
      group.traverse(obj => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose()
      })
      scene.clear()
    }
    // setVisibleFromApi 只读写 ref / setState，挂载后引用稳定，不进依赖数组
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Worker 池生命周期（0194 C5）：挂载创建、卸载终止 ──
  useEffect(() => {
    const pool = createDesignWorkerPool()
    if (pool.length === 0) {
      console.warn('[design-worker] 创建失败，回退主线程同步求值')
    } else {
      for (const worker of pool) {
        worker.onerror = (event) => console.error('[design-worker] 错误', event.message ?? event)
        worker.onmessage = (event: MessageEvent) => handlerRef.current?.(event)
      }
      workersRef.current = pool
    }
    return () => {
      for (const worker of workersRef.current) {
        worker.onmessage = null
        worker.terminate()
      }
      workersRef.current = []
    }
  }, [])

  /** 重建静态合并网格（0193 C2）：按缓存几何合并可见节点为单一 mesh；
   * 无缓存几何（Worker 结果未回齐）时不动，等 done 消息后再合并 */
  const rebuildStaticMesh = () => {
    const group = groupRef.current
    if (!group) return
    // 清掉旧网格（分组或旧静态）
    for (const nodeGroup of nodeGroupsRef.current.values()) {
      nodeGroup.traverse(obj => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose()
      })
    }
    nodeGroupsRef.current.clear()
    group.clear()
    trianglesRef.current = 0
    let mergedAny = false
    for (const [index, geometries] of nodeGeometriesRef.current) {
      if (hiddenRef.current.has(index)) continue
      const nodeGroup = new THREE.Group()
      for (const geometry of geometries) {
        nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
        trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
      }
      nodeGroupsRef.current.set(index, nodeGroup)
      group.add(nodeGroup)
      mergedAny = true
    }
    // 无隐藏时才合并：draw call 收益只在「全显示」这个绝大多数时间所处的状态下拿（C9）
    if (mergedAny && hiddenRef.current.size === 0 && nodeGeometriesRef.current.size > 1) {
      const flat: THREE.BufferGeometry[] = []
      for (const geometries of nodeGeometriesRef.current.values()) flat.push(...geometries)
      try {
        const merged = mergeGeometries(flat.map(toMergable), false)
        if (merged) {
          merged.computeVertexNormals()
          group.clear()
          nodeGroupsRef.current.clear()
          group.add(new THREE.Mesh(merged, getMaterial()))
          trianglesRef.current = 0
          const position = merged.getAttribute('position')
          trianglesRef.current = Math.floor(position.count / 3)
        }
      } catch {
        // 合并失败保留分组态
      }
    }
    setHiddenCount(hiddenRef.current.size)
  }

  /** 显隐 API（0193 C2）：整集合替换语义；静态网格态需要重建，分组态只翻 visible */
  const setVisibleFromApi = (indices: number[]) => {
    hiddenRef.current = new Set(indices)
    const cached = nodeGeometriesRef.current.size
    const grouped = nodeGroupsRef.current.size
    // 有静态网格（nodeGroups 只有 1 个 mesh 或为空且缓存齐）→ 重建；否则只翻分组 visible
    const isStatic = grouped === 0 && cached > 1
    if (isStatic) rebuildStaticMesh()
    else applyGroupVisibility()
    reportStats(irRef.current, true)
  }

  // ── IR 变更：首帧同步近似骨架，CSG 精确几何由 Worker 池渐进替换（ADR 0086 C8） ──
  useEffect(() => {
    const group = groupRef.current
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!group || !camera) return
    // 清理旧几何（Worker 结果替换在 gen 校验后操作 nodeGroups，不会跨 IR 串扰）
    for (const nodeGroup of nodeGroupsRef.current.values()) {
      nodeGroup.traverse(obj => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose()
      })
    }
    nodeGroupsRef.current.clear()
    nodeGeometriesRef.current.clear()
    hiddenRef.current = new Set(hiddenRef.current)  // 引用不变，内容交由 setVisible 重发（编辑器页在 IR 后重发）
    group.clear()
    trianglesRef.current = 0
    setEvalFailed(0)
    if (!ir || ir.nodes.length === 0) {
      reportStats(ir)
      return
    }

    // 预览求值口径（需求 0194 C1 / C3）：两个开关缺省都开
    const options: EvalOptions = {
      fnCap: evalOptions.lod ? PREVIEW_FN_CAP : null,
      jitter: evalOptions.jitter,
    }

    const workers = workersRef.current
    if (workers.length === 0) {
      // 回退路径（无 Worker 环境）：主线程同步全量求值；按节点分组以便显隐（0193 C2）
      let failures = 0
      for (let index = 0; index < ir.nodes.length; index += 1) {
        const geometry = evalNode(ir.nodes[index], {
          ...options,
          onFailure: () => { failures += 1 },
        })
        if (!geometry) continue
        const nodeGroup = new THREE.Group()
        nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
        nodeGroupsRef.current.set(index, nodeGroup)
        nodeGeometriesRef.current.set(index, [geometry])
        group.add(nodeGroup)
        trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
      }
      if (failures > 0) setEvalFailed(failures)
      applyGroupVisibility()
      const box = new THREE.Box3().setFromObject(group)
      if (frameCamera(camera, box) && controls) {
        controls.target.copy(box.getCenter(new THREE.Vector3()))
        controls.update()
      }
      reportStats(ir, true)
      firstFrameRef.current?.() // 无 Worker 回退：同步求值完成即可看（0192 C5）
      return
    }

    // 首帧骨架：图元展开按 rAF 分批构建（每批一小片，避免单次长任务，C9）；
    // Worker 的 CSG 精确求值与骨架并行推进。骨架同样走 LOD（C1），但不加微偏移。
    const gen = genRef.current + 1
    genRef.current = gen
    let batchIndex = 0
    const BATCH = 25
    /** 已就位的精确几何（C2 / C4）：可能早于骨架批次到达，也可能晚于——两个方向都要兜住 */
    const exact = new Map<number, { payload: SerializedGeometry; matrix: number[] | null }>()
    /** 全部节点收口（只允许执行一次） */
    let finalized = false
    let remaining = ir.nodes.length

    /** 把精确几何挂到某节点的 Group；Group 尚未建好时先记账，由骨架批次补上 */
    const applyExact = (index: number) => {
      const entry = exact.get(index)
      const nodeGroup = nodeGroupsRef.current.get(index)
      if (!entry || !nodeGroup) return
      nodeGroup.traverse(obj => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose()
      })
      nodeGroup.clear()
      const geometry = deserializeGeometry(entry.payload)
      // 形状去重（C2）：公共变换前缀在 Worker 侧被剥离，这里补回位姿
      if (entry.matrix) geometry.applyMatrix4(matrixFromArray(entry.matrix))
      nodeGeometriesRef.current.set(index, [geometry])
      nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
      trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
    }

    /** 一个节点收口；全部到位后合并静态网格并收尾（幂等：只收口一次） */
    const settle = () => {
      remaining -= 1
      if (remaining > 0 || finalized) return
      finalized = true
      if (hiddenRef.current.size === 0) rebuildStaticMesh()
      applyGroupVisibility()
      reportStats(ir, true) // CSG 替换完成：强制上报最终统计
      handlerRef.current = null
    }

    const buildBatch = () => {
      if (gen !== genRef.current || finalized) return // IR 已变 / 已收口：骨架构建作废
      const end = Math.min(batchIndex + BATCH, ir.nodes.length)
      for (; batchIndex < end; batchIndex += 1) {
        const index = batchIndex
        const nodeGroup = new THREE.Group()
        const geometries = approximatePrimitives(ir.nodes[index], options)
        // 按节点合并为单个网格：draw call 从图元数降到节点数（软渲染首帧代价线性相关）
        let merged: THREE.BufferGeometry | null = null
        if (geometries.length > 1) {
          try {
            merged = mergeGeometries(geometries.map(toMergable), false)
          } catch {
            merged = null
          }
        }
        // 缓存每节点几何（0193 C2）：显隐切换重建静态网格时不再重新求值
        nodeGeometriesRef.current.set(index, geometries)
        if (merged) {
          for (const geometry of geometries) geometry.dispose()
          merged.computeVertexNormals()
          nodeGroup.add(new THREE.Mesh(merged, getMaterial()))
          trianglesRef.current += Math.floor(merged.getAttribute('position').count / 3)
        } else {
          for (const geometry of geometries) {
            nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
            trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
          }
        }
        nodeGroupsRef.current.set(index, nodeGroup)
        group.add(nodeGroup)
        nodeGroup.visible = !hiddenRef.current.has(index)
        // 精确几何早于骨架到达（持久缓存命中）：建好 Group 后立即换上
        if (exact.has(index)) applyExact(index)
      }
      const box = new THREE.Box3().setFromObject(group)
      if (frameCamera(camera, box) && controls) {
        controls.target.copy(box.getCenter(new THREE.Vector3()))
        controls.update()
      }
      reportStats(ir)
      if (batchIndex < ir.nodes.length) {
        window.requestAnimationFrame(buildBatch)
      } else {
        reportStats(ir, true) // 骨架构建完成：强制上报一次最终统计
        // 首帧可看（0192 C5 / D3）：骨架已铺满，用户能拖拽旋转即可关载入层，
        // 不等 Worker 的 CSG 精确替换（那一步可能还要几百 ms，但已有可看的轮廓）。
        firstFrameRef.current?.()
      }
    }
    buildBatch()

    // 持久缓存分区（C4）：内容 / 开关变化即换分区，读不到过期几何
    const partition = cacheScope
      ? cachePartition({
        workspaceId: cacheScope.workspaceId,
        designId: cacheScope.designId,
        contentHash: cacheScope.contentHash,
        fnCap: options.fnCap ?? null,
        jitter: options.jitter === true,
      })
      : null

    /** 记下一个节点的精确几何（缓存命中或 Worker 回包），能挂就立刻挂 */
    const deliver = (index: number, payload: SerializedGeometry, matrix: number[] | null) => {
      exact.set(index, { payload, matrix })
      applyExact(index)
      reportStats(ir)
      settle()
    }

    /** 分片投递：按节点下标轮转（C5），空分片不投递 */
    const dispatch = (indices: number[]) => {
      const pool = workersRef.current
      if (indices.length === 0) return // 全部命中持久缓存，remaining 已在 run() 里扣到 0
      const chunks: Array<Array<{ index: number; node: DesignIRNode }>> = pool.map(() => [])
      indices.forEach((index, i) => {
        chunks[i % pool.length].push({ index, node: ir.nodes[index] })
      })
      chunks.forEach((items, i) => {
        if (items.length === 0) return
        pool[i].postMessage({
          type: 'eval',
          gen,
          items,
          options: { fnCap: options.fnCap ?? null, jitter: options.jitter === true },
        })
      })
    }

    handlerRef.current = (event: MessageEvent) => {
      const message = event.data as WorkerNodeMessage & { type: string }
      if (message.type !== 'node') return
      if (message.gen !== gen) return
      if (message.geometry) {
        deliver(message.index, message.geometry, message.matrix)
        if (message.status !== 'ok') setEvalFailed(prev => prev + 1)
        // 回写持久缓存（C4）：只写成功几何，失败 / 兜底结果不缓存（下次仍应重试）
        if (partition && message.status === 'ok') {
          void writeGeometry(cacheKey(partition, message.key), message.geometry)
        }
      } else {
        nodeGeometriesRef.current.delete(message.index)
        setEvalFailed(prev => prev + 1)
        reportStats(ir)
        settle()
      }
    }

    // 先读持久缓存（C4）：命中的节点无需投递 Worker
    const run = async () => {
      const misses: number[] = []
      if (partition) {
        const payloads = await Promise.all(ir.nodes.map(async (node, index) => {
          const { shape } = splitCommonTransform(node)
          return { index, payload: await readGeometry(cacheKey(partition, shapeHash(shape, options))) }
        }))
        if (gen !== genRef.current) return
        for (const { index, payload } of payloads) {
          if (payload) deliver(index, payload, prefixMatrixOf(ir.nodes[index]))
          else misses.push(index)
        }
      } else {
        for (let index = 0; index < ir.nodes.length; index += 1) misses.push(index)
      }
      if (gen !== genRef.current) return
      if (misses.length === 0) settle() // 全命中：remaining 已扣到 0，补一次收口
      else dispatch(misses)
    }
    void run()

    return () => {
      // 新 IR / 卸载：旧任务的回包由 gen 校验丢弃，这里只解绑回调
      handlerRef.current = null
    }
    // evalOptions / cacheScope 的变化也必须重算：LOD 或内容变了，缓存与几何都不同。
    // 只取分区字段而非整个对象：调用方每次渲染新建 cacheScope 字面量，整对象进依赖会无限重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ir, evalOptions.lod, evalOptions.jitter, cacheScope?.contentHash, cacheScope?.designId, cacheScope?.workspaceId])

  if (unsupported) {
    return (
      <div
        data-testid="design-preview-webgl-unsupported"
        style={{
          width: '100%', height: '100%', minHeight: 320, display: 'flex',
          alignItems: 'center', justifyContent: 'center',
          color: 'rgba(128, 128, 128, 0.9)', fontSize: 'var(--cn-text-sm)',
        }}
      >
        当前环境不支持 WebGL，无法渲染 3D 预览（DSL 编辑与保存不受影响）
      </div>
    )
  }

  return (
    <div
      ref={hostRef}
      data-testid="design-preview-host"
      data-highlight-nodes={highlightCount > 0 ? highlightCount : undefined}
      data-hidden-nodes={hiddenCount > 0 ? hiddenCount : undefined}
      data-eval-failed={evalFailed > 0 ? evalFailed : undefined}
      style={{ width: '100%', height: '100%', minHeight: 320 }}
    />
  )
}
