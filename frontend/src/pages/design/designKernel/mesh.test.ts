/** 几何往返与内核单例测试（需求 0195 C5 / C6 / C8）.
 *
 * `mesh.ts` 的两个转换是整个内核替换里最容易出错的地方：
 * - `meshToGeometry` 要补法线（manifold 不产），且必须按**位置**合并，否则曲面出棱面；
 * - `geometryToMeshOptions` 要合并同位置顶点（manifold 要求流形，否则 `ofMesh` 抛错）。
 * 这两条一旦错，表现是「模型变形」或「模型消失」，都是线上事故级。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import Module from 'manifold-3d'
import {
  boundingBox,
  geometryToMeshOptions,
  meshToGeometry,
  triangleCount,
  type KernelGeometry,
  type MeshLike,
} from './mesh'
import {
  disposeKernel,
  getKernel,
  isKernelReady,
  KernelUnavailableError,
  resetKernelForTest,
} from './index'
import type { ManifoldModule } from './manifold'

/** 构造一个单位立方体的 12 三角索引网格（位置去重后 8 顶点） */
function cubeGeometry(size = 10): KernelGeometry {
  const h = size / 2
  const positions = [
    -h, -h, -h, h, -h, -h, h, h, -h, -h, h, -h,
    -h, -h, h, h, -h, h, h, h, h, -h, h, h,
  ]
  const indices = [
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6,
    1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3,
  ]
  return {
    position: new Float32Array(positions),
    normal: new Float32Array(0),
    index: new Uint32Array(indices),
  }
}

describe('geometryToMeshOptions：合并同位置顶点（manifold 的流形要求）', () => {
  it('索引网格原样保留三角形数，顶点按位置去重', () => {
    const options = geometryToMeshOptions(cubeGeometry())
    expect(options.numProp).toBe(3)
    expect(options.vertProperties.length / 3).toBe(8)
    expect(options.triVerts.length / 3).toBe(12)
  })

  it('非索引网格（无 index）按顺序三角形处理', () => {
    const indexed = cubeGeometry()
    // 展开成非索引（每个三角形 3 个独立顶点），再去掉 index
    const position: number[] = []
    for (let i = 0; i < indexed.index.length; i += 1) {
      const v = indexed.index[i] * 3
      position.push(indexed.position[v], indexed.position[v + 1], indexed.position[v + 2])
    }
    const options = geometryToMeshOptions({
      position: new Float32Array(position),
      normal: new Float32Array(0),
      index: new Uint32Array(0),
    })
    // 顶点按位置去重回 8 个，三角形仍是 12
    expect(options.vertProperties.length / 3).toBe(8)
    expect(options.triVerts.length / 3).toBe(12)
  })

  it('重复位置（three 的接缝顶点）被合并到同一索引', () => {
    // 两个三角形共用一条边，但顶点数组里各写了一份
    const options = geometryToMeshOptions({
      position: new Float32Array([
        0, 0, 0, 10, 0, 0, 0, 10, 0,
        10, 0, 0, 0, 0, 0, 10, 10, 0,
      ]),
      normal: new Float32Array(0),
      index: new Uint32Array([0, 1, 2, 3, 4, 5]),
    })
    // 6 个输入顶点只有 4 个不同位置
    expect(options.vertProperties.length / 3).toBe(4)
  })

  it('1e-6 量化：亚微米差异视为同一顶点（避免 float32 噪声造成非流形）', () => {
    const options = geometryToMeshOptions({
      position: new Float32Array([
        0, 0, 0, 10, 0, 0, 0, 10, 0,
        10, 0, 0, 1e-9, 0, 0, 10, 10, 0,
      ]),
      normal: new Float32Array(0),
      index: new Uint32Array([0, 1, 2, 3, 4, 5]),
    })
    expect(options.vertProperties.length / 3).toBe(4)
  })
})

describe('meshToGeometry：补法线并按位置合并（C5）', () => {
  it('锐边不共享顶点：立方体六个面各自独立法线（不是球面平滑）', () => {
    const geometry = meshToGeometry(geometryToMeshOptions(cubeGeometry()) as MeshLike)
    expect(geometry.normal.length).toBe(geometry.position.length)
    // 立方体 6 面 × 4 顶点 = 24 个输出顶点（面之间夹角 90° > 45° 阈值，不共享）
    expect(geometry.position.length / 3).toBe(24)
    // 每个顶点的法线必须与某个坐标轴对齐（面法线，而非角点斜向）
    for (let v = 0; v < geometry.position.length / 3; v += 1) {
      const nx = geometry.normal[v * 3]
      const ny = geometry.normal[v * 3 + 1]
      const nz = geometry.normal[v * 3 + 2]
      const aligned = [Math.abs(nx), Math.abs(ny), Math.abs(nz)].filter(value => value > 0.99)
      expect(aligned).toHaveLength(1)
    }
  })

  it('平滑角阈值内共享顶点：圆柱侧壁相邻面共享（曲面不出棱面）', () => {
    // 正八边形棱柱：相邻侧面夹角 45°，恰好落在阈值边界，用 16 边形保证远小于阈值
    const segments = 16
    const radius = 10
    const height = 10
    const positions: number[] = []
    const indices: number[] = []
    for (let i = 0; i <= segments; i += 1) {
      const a = (i / segments) * Math.PI * 2
      const x = Math.cos(a) * radius
      const y = Math.sin(a) * radius
      positions.push(x, y, -height / 2, x, y, height / 2)
    }
    for (let i = 0; i < segments; i += 1) {
      const a = i * 2
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
    const geometry = meshToGeometry(geometryToMeshOptions({
      position: new Float32Array(positions),
      normal: new Float32Array(0),
      index: new Uint32Array(indices),
    }) as MeshLike)
    // 侧壁顶点被相邻两面共享（16 边形 → 每圈 16 个输出顶点，而非 16 面 × 3 = 48）
    const ringVerts = segments + 1
    expect(geometry.position.length / 3).toBeLessThanOrEqual(ringVerts * 2)
    // 侧壁法线应近似径向（x² + y² ≈ 1，z ≈ 0）
    for (let v = 0; v < geometry.position.length / 3; v += 1) {
      const nx = geometry.normal[v * 3]
      const ny = geometry.normal[v * 3 + 1]
      const nz = geometry.normal[v * 3 + 2]
      if (Math.abs(nz) > 0.99) continue // 端盖跳过
      expect(Math.hypot(nx, ny)).toBeGreaterThan(0.9)
    }
  })

  it('所有法线长度为 1（无零向量，避免着色出黑块）', () => {
    const geometry = meshToGeometry(geometryToMeshOptions(cubeGeometry()) as MeshLike)
    for (let i = 0; i < geometry.normal.length; i += 3) {
      const length = Math.hypot(geometry.normal[i], geometry.normal[i + 1], geometry.normal[i + 2])
      expect(length).toBeCloseTo(1, 4)
    }
  })

  it('保留索引（不展开为非索引，0195 体积优化）', () => {
    const geometry = meshToGeometry(geometryToMeshOptions(cubeGeometry()) as MeshLike)
    expect(geometry.index.length).toBe(36)
    // 顶点数 < 三角形数 × 3，说明确实复用了顶点
    expect(geometry.position.length / 3).toBeLessThan(36)
  })
})

describe('boundingBox / triangleCount', () => {
  it('空几何返回零盒（不返回 Infinity）', () => {
    const box = boundingBox({ position: new Float32Array(0), normal: new Float32Array(0), index: new Uint32Array(0) })
    expect(box.min).toEqual([0, 0, 0])
    expect(box.max).toEqual([0, 0, 0])
  })

  it('triangleCount 按索引长度计算', () => {
    expect(triangleCount(cubeGeometry())).toBe(12)
  })
})

describe('内核单例与降级（C8 / D9）', () => {
  beforeEach(() => {
    resetKernelForTest(null)
  })

  it('首次 getKernel 触发加载，第二次返回同一实例', async () => {
    const first = await getKernel()
    expect(isKernelReady()).toBe(true)
    const second = await getKernel()
    expect(second).toBe(first)
    disposeKernel()
    expect(isKernelReady()).toBe(false)
  }, 60_000)

  it('加载失败抛 KernelUnavailableError（调用方据此降级）', async () => {
    vi.doMock('manifold-3d', () => ({
      default: () => Promise.reject(new Error('wasm blocked')),
    }))
    vi.resetModules()
    const mod = await import('./index')
    mod.disposeKernel()
    await expect(mod.getKernel()).rejects.toBeInstanceOf(mod.KernelUnavailableError)
    mod.disposeKernel()
    vi.doUnmock('manifold-3d')
    vi.resetModules()
  }, 60_000)

  it('KernelUnavailableError 保留原始错误原因（便于排查）', () => {
    const cause = new Error('network')
    const error = new KernelUnavailableError('加载失败', cause)
    expect(error.cause).toBe(cause)
    expect(error.name).toBe('KernelUnavailableError')
  })

  it('disposeKernel 后再 getKernel 可重新加载（失败不缓存）', async () => {
    const first = await getKernel()
    disposeKernel()
    const second = await getKernel()
    expect(second).not.toBe(first)
    disposeKernel()
  }, 60_000)

  it('Node 环境不注入 locateFile（glue 自己按 import.meta.url 读文件）', async () => {
    const factory = vi.fn(async () => ({ setup: () => {} }))
    vi.doMock('manifold-3d', () => ({ default: factory }))
    vi.resetModules()
    const mod = await import('./index')
    await mod.getKernel()
    expect(factory).toHaveBeenCalledWith(undefined)
    mod.disposeKernel()
    vi.doUnmock('manifold-3d')
    vi.resetModules()
  })

  it('浏览器环境经 locateFile 注入 wasm URL（dev 预构建路径不存在会回 HTML）', async () => {
    // 复现 dev 的坑：Vite 把 glue 预构建到 `node_modules/.vite/deps/manifold-3d.js`，
    // glue 里 `new URL('manifold.wasm', import.meta.url)` 会指向不存在的
    // `.vite/deps/manifold.wasm`，dev server 回 SPA index.html（text/html），
    // instantiateStreaming 报 `Incorrect response MIME type`。故浏览器侧必须显式传 locateFile。
    const factory = vi.fn(
      async (_options?: { locateFile?: (name: string) => string }) => ({ setup: () => {} }),
    )
    vi.doMock('manifold-3d', () => ({ default: factory }))
    const realProcess = process
    const fakeProcess = { ...realProcess, type: 'renderer' }
    vi.stubGlobal('process', fakeProcess)
    try {
      vi.resetModules()
      const mod = await import('./index')
      await mod.getKernel()
      const arg = factory.mock.calls[0]?.[0] as { locateFile: (name: string) => string } | undefined
      expect(arg?.locateFile).toBeInstanceOf(Function)
      expect(arg!.locateFile('manifold.wasm')).toMatch(/manifold.*\.wasm/)
      mod.disposeKernel()
    } finally {
      vi.stubGlobal('process', realProcess)
      vi.doUnmock('manifold-3d')
      vi.resetModules()
    }
  })
})

/** 类型占位：确保 `ManifoldModule` 导出被使用 */
const _moduleTypeCheck: ManifoldModule | null = null
void _moduleTypeCheck
void Module
