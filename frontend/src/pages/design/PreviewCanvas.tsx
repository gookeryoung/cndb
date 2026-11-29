/** 3D 实时预览画布 —— three.js WebGL2 渲染 + 轨道拖拽（ADR 0079 D4）.
 *
 * 本组件是 three 渲染管线的唯一挂载点，与 `designKernel/`（几何求值）拆开：
 * 求值走 manifold-3d WASM（需求 0195），可在 jsdom / Node 下单测；
 * WebGL 挂载只在真实浏览器 / e2e 下运行。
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
import { disposeKernel } from './designKernel'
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
  /** 首帧可看几何就绪（需求 0192 C5）：骨架构建完成即回调，不等精确几何替换。
   * IR 变更后重新进入「未就绪」，由编辑器页据此开关载入层（D3）。 */
  onFirstFrame?: () => void
  /** 预览求值口径（需求 0194 C1 / 0195 C2）：`lod` 为真时 `fn` 封顶到 `PREVIEW_FN_CAP`。
   * 0195 换内核后默认**关**（全精度已更快），仅作低端设备兜底。 */
  evalOptions?: { lod?: boolean }
  /** 持久缓存分区（需求 0194 C4）：`workspace/design/contentHash`；
   * 提供时命中直接反序列化，否则只走内核内存缓存。 */
  cacheScope?: { workspaceId: number | string; designId: number | string; contentHash: string } | null
}

/** 高亮渐隐时长（ms）：常亮 2.4s 后 0.6s 线性淡出（D8） */
const HIGHLIGHT_HOLD = 2400
const HIGHLIGHT_FADE = 600

/** Worker 池上限（需求 0194 C5）：顶层 nodes 彼此独立，按核数分片；
 * 超过 4 个的收益被调度与内存开销吃掉。 */
const WORKER_POOL_MAX = 4

/** 创建渲染 Worker（失败返回 null：jsdom / 环境不支持时回退主线程同步求值） */
function createDesignWorker(): Worker | null {
  try {
    return new Worker(new URL('./designWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }
}

/** 创建 Worker 池（0194 C5）：`hardwareConcurrency` 上限 4，最少 1 个.
 * 任一 Worker 创建失败即退化为已有的那些（池不是正确性依赖）。
 * 注意：每个 Worker 各持一个 wasm 内核实例（manifold 实例非线程安全）。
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

/** 内核求值结果消息（需求 0195：单 Worker 池，按节点回包） */
interface KernelNodeMessage {
  type: 'node'
  gen: number
  index: number
  key: number
  /** 剥离的公共变换前缀矩阵（列主序 16 元组）；null = 无前缀 */
  matrix: number[] | null
  status: 'ok' | 'fallback'
  geometry: SerializedGeometry | null
}

/** 内核不可用消息（wasm 加载失败）：前端降级为「仅骨架」而非白屏 */
interface KernelErrorPayload {
  type: 'error'
  gen: number
  message: string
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

/** 场景分组计划（纯函数，需求 0193 修复的回归点）。
 *
 * 返回**全部已求值节点**（含隐藏的）+ 各自的 visible 标志：
 * 「隐藏」只能是 `visible = false`，**不能把节点从场景里摘掉**——摘掉之后重新勾选
 * 就没有任何对象可以翻回来，用户看到的是「取消再勾选，零件永久消失」。
 * 提取成纯函数是为了让这条不变式能被 jsdom 单测直接钉住（WebGL 挂载无法在单测里跑）。
 */
export function planSceneGroups(
  indices: Iterable<number>,
  hidden: ReadonlySet<number>,
): Array<{ index: number; visible: boolean }> {
  return [...indices].sort((a, b) => a - b).map(index => ({ index, visible: !hidden.has(index) }))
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

/** 节点的公共变换前缀矩阵（列主序 16 元组）；无前缀返回 null（0194 C2） */
export function prefixMatrixOf(node: DesignIRNode): number[] | null {
  const { prefix } = splitCommonTransform(node)
  return prefix.length > 0 ? prefixMatrix(prefix) : null
}

export default function PreviewCanvas({
  ir, onStats, onViewportApi, onFirstFrame, evalOptions: evalOptionsProp, cacheScope,
}: PreviewCanvasProps) {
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
  // 最新 IR：高亮按需取已求值几何（不重复求值，0195 顺带修掉「高亮触发一次全量 CSG」）
  const irRef = useRef<DesignIR | null>(ir)
  irRef.current = ir
  // 预览求值口径（C1）：属性缺省 = 全精度（0195 D3）
  const evalOptions = useMemo<EvalOptions>(
    () => ({ fnCap: evalOptionsProp?.lod ? PREVIEW_FN_CAP : null }),
    [evalOptionsProp?.lod],
  )
  const [unsupported, setUnsupported] = useState(false)
  // 内核不可用（wasm 加载失败）：降级为「骨架可见 + 状态条提示」，不白屏
  const [kernelDown, setKernelDown] = useState(false)
  // 高亮中的实体数：写进宿主 data 属性，供 e2e 断言联动（canvas 内部状态无法外部观测）
  const [highlightCount, setHighlightCount] = useState(0)
  // 隐藏中的实体数（0193 C2）：同上，data-hidden-nodes 供测试 / 观测
  const [hiddenCount, setHiddenCount] = useState(0)
  // 场景里实际挂着的分组网格数：data-scene-groups 供测试 / 观测。
  // 不变式 = 「隐藏的节点也必须留在场景里（只翻 visible）」，这个读数一旦掉到
  // 可见节点数就说明隐藏节点被从场景里摘掉了（需求 0193 回归点）。
  const [sceneGroups, setSceneGroups] = useState(0)
  // 求值失败计数（0194 C3）：写进 data 属性供测试 / e2e 观测
  const [evalFailed, setEvalFailed] = useState(0)
  const genRef = useRef(0)
  // Worker 池（0194 C5 / 0195）：惰性创建一次；消息处理经 handlerRef 转发到最新 IR effect
  const workersRef = useRef<Worker[]>([])
  const handlerRef = useRef<((event: MessageEvent) => void) | null>(null)
  const nodeGroupsRef = useRef<Map<number, THREE.Group>>(new Map())
  // 每节点几何缓存（0193 C2）：显隐切换重建静态网格时不再重新求值；高亮也复用（0195）
  const nodeGeometriesRef = useRef<Map<number, THREE.BufferGeometry[]>>(new Map())
  // 当前隐藏集合（0193 C2）：IR 重建 / 求值替换后按此恢复显隐
  const hiddenRef = useRef<Set<number>>(new Set())
  /** 静态合并网格（无隐藏时才存在）：几何由本组件生成，需自己 dispose */
  const mergedMeshRef = useRef<THREE.Mesh | null>(null)
  const trianglesRef = useRef(0)
  const lastStatsAtRef = useRef(0)

  // 统一统计上报：nodes 只计可见节点（0193 C2，隐藏的不计入读数），triangles 取当前已挂载几何合计。
  // 节流：渐进替换期间每个节点都会变化，限频 200ms 防止整页 React 重渲染风暴
  const reportStats = (currentIr: DesignIR | null, force = false) => {
    const now = performance.now()
    if (!force && now - lastStatsAtRef.current < 200) return
    lastStatsAtRef.current = now
    const visibleNodes = currentIr ? Math.max(0, currentIr.nodes.length - hiddenRef.current.size) : 0
    statsRef.current?.({ nodes: visibleNodes, triangles: trianglesRef.current })
  }

  /** 显隐应用（0193 C2）：按 nodeGroupsRef（index → Group）置 visible；
   * 静态合并网格场景在 rebuildSceneMesh 里按 hiddenRef 排除，这里只负责分组态 */
  /** 场景读数同步（供 data-hidden-nodes / data-scene-groups 观测）。
   * sceneGroups = **场景里代表的节点数**（含隐藏的）：分组态取分组数，
   * 合并态取几何缓存数（合并后分组已清空，但节点仍在合并结果里）。 */
  const syncSceneCounts = () => {
    setHiddenCount(hiddenRef.current.size)
    setSceneGroups(mergedMeshRef.current
      ? nodeGeometriesRef.current.size
      : nodeGroupsRef.current.size)
  }

  const applyGroupVisibility = () => {
    for (const [index, nodeGroup] of nodeGroupsRef.current) {
      nodeGroup.visible = !hiddenRef.current.has(index)
    }
    syncSceneCounts()
  }

  // ── WebGL 场景：仅挂载一次（上下文创建失败降级为提示块，不抛错） ──
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x1c2430)

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000)
    cameraRef.current = camera

    // 预览性能优先：不开 MSAA（SwiftShader / 低端 GPU 上初始化与渲染代价高），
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
        if (!current.nodes[index]) continue
        // 复用已求值几何（0195）：不再为高亮重新跑一次布尔求值
        const cached = nodeGeometriesRef.current.get(index)
        if (!cached || cached.length === 0) continue
        for (const geometry of cached) highlightGroup.add(new THREE.Mesh(geometry, highlightMaterial))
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
    const orientTo = (keyName: ViewOrientation) => {
      const preset = viewPreset(keyName)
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

  /** 重建场景网格（0193 C2）
   *
   * **不变式**：`nodeGeometriesRef` 里每个已求值节点都有一份 Group（**含隐藏的**），
   * 隐藏只体现为 `group.visible = false`。
   *
   * 旧实现把隐藏节点直接跳过：既不建 Group 也不进 `nodeGroupsRef`，于是
   * 「取消勾选 → 重建」之后这些节点在场景里彻底不存在，重新勾选时既没有对象可翻
   * visible、也没有别的通路把它们加回来——用户看到的就是「取消再勾选后零件再也回不来」
   * （需求 0193 修复）。
   * 几何所有权在 `nodeGeometriesRef`（高亮也复用），这里只解挂、不 dispose。
   */
  const rebuildSceneMesh = () => {
    const group = groupRef.current
    if (!group) return
    // 解挂旧网格（分组态 / 静态合并态都走这一条）
    for (const nodeGroup of nodeGroupsRef.current.values()) nodeGroup.clear()
    nodeGroupsRef.current.clear()
    if (mergedMeshRef.current) {
      mergedMeshRef.current.geometry.dispose()
      mergedMeshRef.current = null
    }
    group.clear()
    trianglesRef.current = 0

    // 每个节点都建 Group（含隐藏），隐藏只翻 visible（不变式见 planSceneGroups）
    for (const { index, visible } of planSceneGroups(nodeGeometriesRef.current.keys(), hiddenRef.current)) {
      const geometries = nodeGeometriesRef.current.get(index) ?? []
      const nodeGroup = new THREE.Group()
      for (const geometry of geometries) {
        nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
        trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
      }
      nodeGroup.visible = visible
      nodeGroupsRef.current.set(index, nodeGroup)
      group.add(nodeGroup)
    }

    // 全显示时合并成单一网格取 draw call 收益（0193 C2 原意：主态是全显示）
    if (hiddenRef.current.size === 0 && nodeGeometriesRef.current.size > 1) {
      const flat: THREE.BufferGeometry[] = []
      for (const geometries of nodeGeometriesRef.current.values()) flat.push(...geometries)
      try {
        const merged = mergeGeometries(flat.map(toMergable), false)
        if (merged) {
          merged.computeVertexNormals()
          for (const nodeGroup of nodeGroupsRef.current.values()) nodeGroup.clear()
          nodeGroupsRef.current.clear()
          group.clear()
          const mesh = new THREE.Mesh(merged, getMaterial())
          mergedMeshRef.current = mesh
          group.add(mesh)
          trianglesRef.current = Math.floor(merged.getAttribute('position').count / 3)
        }
      } catch {
        // 合并失败保留分组态
      }
    }
    syncSceneCounts()
  }

  /** 显隐 API（0193 C2）：整集合替换语义。
   *
   * 分组态下只需翻 `visible`（O(节点数)，无几何动作）；静态合并态必须重建——
   * 合并态把全部节点合成一个 mesh，隐藏集合只体现在重建结果里。 */
  const setVisibleFromApi = (indices: number[]) => {
    hiddenRef.current = new Set(indices)
    const alreadyMerged = mergedMeshRef.current !== null
    // 需要重建的两种情形：当前是合并态（隐藏集合只体现在合并结果里），
    // 或刚恢复成全显示且多节点（值得合并回静态网格拿 draw call 收益）。
    const worthMerging = hiddenRef.current.size === 0 && nodeGeometriesRef.current.size > 1
    if (alreadyMerged || worthMerging) rebuildSceneMesh()
    else applyGroupVisibility()
    reportStats(irRef.current, true)
  }

  // ── Worker 池生命周期（0194 C5）：挂载创建、卸载终止 ──
  useEffect(() => {
    const pool = createDesignWorkerPool()
    if (pool.length === 0) {
      console.warn('[design-worker] 创建失败，回退主线程同步求值')
    } else {
      for (const worker of pool) {
        worker.onerror = (event: ErrorEvent) => console.error('[design-worker] 错误', event.message ?? event)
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
      // 每个 Worker 各持一个 wasm 实例，随 Worker 一并销毁（0195 C6）
      disposeKernel()
    }
  }, [])

  // ── IR 变更：首帧骨架（rAF 分批）+ 内核求值渐进替换（0195：manifold WASM） ──
  useEffect(() => {
    const group = groupRef.current
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!group || !camera) return
    // 清理旧几何
    // 分组态几何归 nodeGeometriesRef（IR 换了整体废弃，必须 dispose）；
    // 静态合并态的 merged 几何是本组件生成的，单独 dispose。
    if (mergedMeshRef.current) {
      mergedMeshRef.current.geometry.dispose()
      mergedMeshRef.current = null
    }
    for (const nodeGroup of nodeGroupsRef.current.values()) nodeGroup.clear()
    nodeGroupsRef.current.clear()
    for (const geometries of nodeGeometriesRef.current.values()) {
      for (const geometry of geometries) geometry.dispose()
    }
    nodeGeometriesRef.current.clear()
    hiddenRef.current = new Set(hiddenRef.current)  // 引用不变，内容交由 setVisible 重发
    group.clear()
    trianglesRef.current = 0
    setEvalFailed(0)
    if (!ir || ir.nodes.length === 0) {
      reportStats(ir)
      return
    }

    const gen = genRef.current + 1
    genRef.current = gen
    let finalized = false
    /** 已就位的精确几何：可能早于骨架批次到达，也可能晚于——两个方向都要兜住 */
    const exact = new Map<number, { payload: SerializedGeometry; matrix: number[] | null }>()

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
      // 形状去重（0194 C2）：公共变换前缀在 Worker 侧被剥离，这里补回位姿
      if (entry.matrix) geometry.applyMatrix4(matrixFromArray(entry.matrix))
      nodeGeometriesRef.current.set(index, [geometry])
      nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
      trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
    }

    let remaining = ir.nodes.length
    /** 一个节点收口；全部到位后合并静态网格并收尾（幂等） */
    const settle = () => {
      remaining -= 1
      if (remaining > 0 || finalized) return
      finalized = true
      // 统一走重建：它会把隐藏节点也建成 Group（只翻 visible），全显示时顺带合并。
      // 旧实现只在无隐藏时重建、否则只翻 visible——隐藏节点因未建 Group 而无处恢复
      // （需求 0193 修复：取消勾选后再勾选，零件回不来）。
      rebuildSceneMesh()
      reportStats(ir, true)
      handlerRef.current = null
    }

    /** 首帧骨架：图元展开按 rAF 分批（每批一小片，避免单次长任务）.
     * 骨架不走内核（不需要布尔），用 three 的图元几何直接铺出轮廓；
     * 内核加载失败时它就是最终画面（降级路径）。 */
    let batchIndex = 0
    const BATCH = 25
    const buildBatch = () => {
      if (gen !== genRef.current || finalized) return
      const end = Math.min(batchIndex + BATCH, ir.nodes.length)
      for (; batchIndex < end; batchIndex += 1) {
        const index = batchIndex
        const nodeGroup = new THREE.Group()
        const geometries = approximatePrimitives(ir.nodes[index], evalOptions)
        nodeGeometriesRef.current.set(index, geometries)
        for (const geometry of geometries) {
          nodeGroup.add(new THREE.Mesh(geometry, getMaterial()))
          trianglesRef.current += Math.floor(geometry.getAttribute('position').count / 3)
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
        reportStats(ir, true)
        // 首帧可看（0192 C5 / D3）：骨架已铺满，用户能拖拽旋转即可关载入层
        firstFrameRef.current?.()
      }
    }
    buildBatch()

    // 持久缓存分区（0194 C4）：内容 / 口径变化即换分区，读不到过期几何
    const partition = cacheScope
      ? cachePartition({
        workspaceId: cacheScope.workspaceId,
        designId: cacheScope.designId,
        contentHash: cacheScope.contentHash,
        fnCap: evalOptions.fnCap ?? null,
        jitter: false,
      })
      : null

    /** 记下一个节点的精确几何（缓存命中或 Worker 回包），能挂就立刻挂 */
    const deliver = (index: number, payload: SerializedGeometry, matrix: number[] | null) => {
      exact.set(index, { payload, matrix })
      applyExact(index)
      reportStats(ir)
      settle()
    }

    /** 分片投递：按节点下标轮转（0194 C5），空分片不投递 */
    const dispatch = (indices: number[]) => {
      const pool = workersRef.current
      if (indices.length === 0) return
      const chunks: Array<Array<{ index: number; node: DesignIRNode }>> = pool.map(() => [])
      indices.forEach((index, i) => {
        chunks[i % pool.length].push({ index, node: ir.nodes[index] })
      })
      chunks.forEach((items, i) => {
        if (items.length === 0) return
        pool[i].postMessage({ type: 'eval', gen, items, options: { fnCap: evalOptions.fnCap ?? null } })
      })
    }

    handlerRef.current = (event: MessageEvent) => {
      const message = event.data as (KernelNodeMessage | KernelErrorPayload) & { type: string }
      if (message.gen !== gen) return
      if (message.type === 'error') {
        // 内核不可用（wasm 加载失败）：骨架已在画布上，收口避免载入层永久停留
        setKernelDown(true)
        remaining = 0
        settle()
        return
      }
      if (message.type !== 'node') return
      if (message.geometry) {
        deliver(message.index, message.geometry, message.matrix)
        if (message.status !== 'ok') setEvalFailed(prev => prev + 1)
        // 回写持久缓存（C4）：只写成功几何，兜底结果不缓存（下次仍应重试）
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

    // 先读持久缓存：命中的节点无需投递 Worker
    const run = async () => {
      const misses: number[] = []
      if (partition) {
        const payloads = await Promise.all(ir.nodes.map(async (node, index) => {
          const { shape } = splitCommonTransform(node)
          return { index, payload: await readGeometry(cacheKey(partition, shapeHash(shape, evalOptions))) }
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
    // evalOptions / cacheScope 的变化也必须重算：口径或内容变了，缓存与几何都不同。
    // 只取分区字段而非整个对象：调用方每次渲染新建 cacheScope 字面量，整对象进依赖会无限重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ir, evalOptions.fnCap, cacheScope?.contentHash, cacheScope?.designId, cacheScope?.workspaceId])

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
      data-scene-groups={sceneGroups > 0 ? sceneGroups : undefined}
      data-eval-failed={evalFailed > 0 ? evalFailed : undefined}
      data-kernel-down={kernelDown ? 'true' : undefined}
      style={{ width: '100%', height: '100%', minHeight: 320 }}
    />
  )
}
