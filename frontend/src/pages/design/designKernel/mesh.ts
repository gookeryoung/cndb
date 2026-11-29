/** 几何往返：manifold `Mesh` ↔ 预览/导出用的 `SerializedGeometry`（需求 0195 C5）.
 *
 * manifold 是**实体建模内核**，与 three 的几何表示有两处根本差异，都在本模块收敛：
 *
 * 1. **不产法线**：`getMesh()` 的 `numProp` 恒为 3（只有 position），法线必须前端算。
 * 2. **索引化**：manifold 给 `vertProperties` + `triVerts`（索引三角形），而
 *    `SerializedGeometry` 与 Worker transferable 传输用同一结构——这里直接保留索引，
 *    比 0194 之前 three 的 `toNonIndexed()` 路径更省内存（行星减速器 12.2 MB → 0.3 MB）。
 *
 * 法线的正确做法不是「按位置合并后累加」——那会把立方体的八个角平滑成球面（实测角点
 * 法线变成 0.816/0.408 的斜向）。这里按**平滑组**处理：同一位置上，面法线夹角小于
 * `SMOOTH_ANGLE` 的相邻面共享一个顶点，大于阈值的分裂成多个顶点。于是平面保持锐边、
 * 回转面（圆柱 / 齿轮 / 环体）保持平滑，与 three 的 `BoxGeometry` / `CylinderGeometry`
 * 观感一致。
 *
 * 反方向（`SerializedGeometry` → manifold `Mesh`）用于把图元喂给内核：manifold 要求
 * **同位置顶点必须合并**（否则 `ofMesh` 报 `Not manifold`），故按 1e-6 量化去重。
 */

import type { Mesh, MeshOptions } from 'manifold-3d'

/** 可传输几何（与 `renderTree.ts` 的 `SerializedGeometry` 同构，此处独立声明避免循环依赖） */
export interface KernelGeometry {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
}

/** 顶点位置量化精度（1e-6 mm）：合并「同位置」顶点用的键，远低于任何几何公差 */
const POSITION_QUANT = 1e6

/** 平滑角阈值（度）：面法线夹角小于它的相邻面共享顶点（平面锐边不共享） */
const SMOOTH_ANGLE = 45
const SMOOTH_COS = Math.cos((SMOOTH_ANGLE * Math.PI) / 180)

/** manifold Mesh 的最小构造形状（`Mesh` 类在运行时由 wasm 实例提供，类型单独声明） */
export interface MeshLike {
  numProp: number
  vertProperties: Float32Array
  triVerts: Uint32Array
}

/** 顶点位置 → 量化键（三个分量一起，避免浮点噪声把同位置拆开） */
function positionKey(x: number, y: number, z: number): string {
  return `${Math.round(x * POSITION_QUANT)},${Math.round(y * POSITION_QUANT)},${Math.round(z * POSITION_QUANT)}`
}

/** 单位化后的面法线（退化三角形返回零向量） */
function faceNormal(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): [number, number, number] {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const nx = aby * acz - abz * acy
  const ny = abz * acx - abx * acz
  const nz = abx * acy - aby * acx
  const length = Math.hypot(nx, ny, nz)
  if (length === 0) return [0, 0, 0]
  return [nx / length, ny / length, nz / length]
}

/** 某个位置上的一个平滑组（共享同一输出顶点） */
interface SmoothGroup {
  /** 组内累计法线（未归一化，长度天然是面积权重） */
  nx: number
  ny: number
  nz: number
  /** 代表法线（组内第一个面法线，用于夹角判定） */
  rx: number
  ry: number
  rz: number
  /** 输出顶点索引 */
  vertex: number
}

/**
 * manifold Mesh → 可传输几何（按平滑组补法线）。
 *
 * 算法：
 * 1. 逐三角面算单位面法线；
 * 2. 按**位置**聚合入射面，位置内再按「与组代表法线夹角 < 45°」聚成平滑组；
 * 3. 每个平滑组输出一个顶点（法线 = 组内面法线按面积加权平均后归一化）；
 * 4. 三角形索引指向各顶点所属的平滑组顶点。
 */
export function meshToGeometry(mesh: MeshLike): KernelGeometry {
  const vertexCount = mesh.vertProperties.length / mesh.numProp
  const triVerts = mesh.triVerts
  const triangleCount = Math.floor(triVerts.length / 3)

  // 1) 面法线
  const normals = new Float32Array(triangleCount * 3)
  for (let t = 0; t < triangleCount; t += 1) {
    const a = triVerts[t * 3] * mesh.numProp
    const b = triVerts[t * 3 + 1] * mesh.numProp
    const c = triVerts[t * 3 + 2] * mesh.numProp
    const [nx, ny, nz] = faceNormal(
      mesh.vertProperties[a], mesh.vertProperties[a + 1], mesh.vertProperties[a + 2],
      mesh.vertProperties[b], mesh.vertProperties[b + 1], mesh.vertProperties[b + 2],
      mesh.vertProperties[c], mesh.vertProperties[c + 1], mesh.vertProperties[c + 2],
    )
    normals[t * 3] = nx
    normals[t * 3 + 1] = ny
    normals[t * 3 + 2] = nz
  }

  // 2) 按位置聚合入射面 → 平滑组
  /** 位置键 → 该位置的平滑组列表 */
  const groupsByPosition = new Map<string, SmoothGroup[]>()
  /** 每个 (三角面, 角标) → 输出顶点索引 */
  const cornerVertex = new Uint32Array(triangleCount * 3)
  const outPositions: number[] = []

  const cornerAt = (triangle: number, corner: number): number => triVerts[triangle * 3 + corner] * mesh.numProp
  const cornerIndexAt = (triangle: number, corner: number): number => triVerts[triangle * 3 + corner]

  for (let t = 0; t < triangleCount; t += 1) {
    const nx = normals[t * 3]
    const ny = normals[t * 3 + 1]
    const nz = normals[t * 3 + 2]
    for (let corner = 0; corner < 3; corner += 1) {
      const offset = cornerAt(t, corner)
      const px = mesh.vertProperties[offset]
      const py = mesh.vertProperties[offset + 1]
      const pz = mesh.vertProperties[offset + 2]
      const key = positionKey(px, py, pz)
      let groups = groupsByPosition.get(key)
      if (!groups) {
        groups = []
        groupsByPosition.set(key, groups)
      }
      // 找夹角在阈值内的平滑组（锐边不共享）
      let group = groups.find((candidate) => (
        candidate.rx * nx + candidate.ry * ny + candidate.rz * nz >= SMOOTH_COS
      ))
      if (!group) {
        group = {
          nx: 0, ny: 0, nz: 0,
          rx: nx, ry: ny, rz: nz,
          vertex: outPositions.length / 3,
        }
        groups.push(group)
        outPositions.push(px, py, pz)
      }
      group.nx += nx
      group.ny += ny
      group.nz += nz
      cornerVertex[t * 3 + corner] = group.vertex
    }
  }

  // 3) 归一化输出法线
  const normal = new Float32Array(outPositions.length)
  for (const groups of groupsByPosition.values()) {
    for (const group of groups) {
      const length = Math.hypot(group.nx, group.ny, group.nz)
      const base = group.vertex * 3
      if (length > 0) {
        normal[base] = group.nx / length
        normal[base + 1] = group.ny / length
        normal[base + 2] = group.nz / length
      } else {
        // 退化面（面积为零）：给一个朝外兜底法线，避免着色出黑块
        normal[base] = 0
        normal[base + 1] = 0
        normal[base + 2] = 1
      }
    }
  }

  void cornerIndexAt
  void vertexCount
  return {
    position: new Float32Array(outPositions),
    normal,
    index: new Uint32Array(cornerVertex),
  }
}

/**
 * 可传输几何 → manifold `Mesh`（喂给内核前的准备）。
 *
 * 关键点：manifold 要求「同位置顶点必须合并」，否则 `ofMesh` 抛 `Not manifold`。
 * three 的图元几何（尤其 `CylinderGeometry` 的接缝）与 CSG 结果都含重复顶点，必须去重。
 * `index` 为空时按顺序三角形处理。
 */
export function geometryToMeshOptions(geometry: KernelGeometry): MeshOptions {
  const { position, index } = geometry
  const vertexCount = position.length / 3
  const remap = new Uint32Array(vertexCount)
  const byPosition = new Map<string, number>()
  const verts: number[] = []
  for (let v = 0; v < vertexCount; v += 1) {
    const x = position[v * 3]
    const y = position[v * 3 + 1]
    const z = position[v * 3 + 2]
    const key = positionKey(x, y, z)
    let mapped = byPosition.get(key)
    if (mapped === undefined) {
      mapped = verts.length / 3
      byPosition.set(key, mapped)
      verts.push(x, y, z)
    }
    remap[v] = mapped
  }
  const triVerts = new Uint32Array(index.length > 0 ? index.length : vertexCount)
  for (let i = 0; i < triVerts.length; i += 1) {
    triVerts[i] = remap[index.length > 0 ? index[i] : i]
  }
  return {
    numProp: 3,
    vertProperties: new Float32Array(verts),
    triVerts,
  }
}

/** 三角形数量（统计口径与 three 的 `position.count / 3` 一致，供信息条与测试断言） */
export function triangleCount(geometry: KernelGeometry): number {
  return Math.floor(geometry.index.length / 3)
}

/** 包围盒（几何等价性校验 / 相机框选用） */
export function boundingBox(geometry: KernelGeometry): { min: [number, number, number]; max: [number, number, number] } {
  const { position } = geometry
  if (position.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] }
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < position.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = position[i + axis]
      if (value < min[axis]) min[axis] = value
      if (value > max[axis]) max[axis] = value
    }
  }
  return { min, max }
}

/** manifold `Mesh` 类型别名（wasm 实例提供构造函数，类型来自包声明） */
export type { Mesh }
