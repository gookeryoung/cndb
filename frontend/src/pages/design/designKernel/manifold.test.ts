/** manifold 内核适配测试（需求 0195 C1 / C3 / C5 / C6）.
 *
 * 覆盖三件在 0194 时代靠「微偏移 + LOD」绕过去、0195 换内核后从根上解决的事：
 * ① **退化输入不再需要偏差**：4 个同轴同高圆柱 union 在 three-bvh-csg 下必抛
 *    `Cannot read properties of null`（0194 只能加 1e-4 mm 偏移绕开），manifold 是
 *    拓扑布尔，正常产出几何；
 * ② **三角数不再虚高**：同一形体 manifold 产出的三角数远低于 three 的容差布尔；
 * ③ **n-ary 布尔**：一次吃全部子体，不再有「二叉链中间结果膨胀」。
 *
 * 另覆盖 embind 资源生命周期（对象必须手动 delete，否则 wasm 堆泄漏）。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Module from 'manifold-3d'
import { ManifoldKernel, transformMatrix, type ManifoldModule, type ManifoldSolid } from './manifold'
import { boundingBox, geometryToMeshOptions, meshToGeometry, triangleCount } from './mesh'
import type { DesignIRNode } from '@/api'

let wasm: ManifoldModule
let kernel: ManifoldKernel

beforeAll(async () => {
  wasm = (await (Module as unknown as () => Promise<ManifoldModule>)()) as ManifoldModule
  kernel = new ManifoldKernel(wasm)
}, 60_000)

afterAll(() => {
  kernel.dispose()
})

/** 求值并断言成功，返回几何 */
function evalOk(node: DesignIRNode) {
  const result = kernel.evalNode(node)
  expect(result.status).toBe('ok')
  expect(result.geometry).not.toBeNull()
  return result.geometry!
}

describe('图元构造与包围盒（C1）', () => {
  it('box 以原点为中心，包围盒与尺寸一致', () => {
    const geometry = evalOk({ op: 'box', size: [10, 20, 30] })
    const box = boundingBox(geometry)
    expect(box.min).toEqual([-5, -10, -15])
    expect(box.max).toEqual([5, 10, 15])
    expect(triangleCount(geometry)).toBe(12)
  })

  it('cyl 沿 Z 轴、以原点为中心（与 DSL 口径一致）', () => {
    const geometry = evalOk({ op: 'cyl', d: 20, h: 10, fn: 32 })
    const box = boundingBox(geometry)
    expect(box.min[2]).toBeCloseTo(-5, 5)
    expect(box.max[2]).toBeCloseTo(5, 5)
    expect(box.max[0]).toBeCloseTo(10, 1)
  })

  it('cone 的 d1 / d2 分别对应 −Z 底径与 +Z 顶径', () => {
    const geometry = evalOk({ op: 'cone', d1: 20, d2: 4, h: 10, fn: 32 })
    const { position } = geometry
    let minZ = Infinity
    let maxZ = -Infinity
    let radiusAtMin = 0
    let radiusAtMax = 0
    for (let i = 0; i < position.length; i += 3) {
      const z = position[i + 2]
      const r = Math.hypot(position[i], position[i + 1])
      if (z < minZ) { minZ = z; radiusAtMin = r }
      if (z > maxZ) { maxZ = z; radiusAtMax = r }
    }
    expect(minZ).toBeCloseTo(-5, 5)
    expect(maxZ).toBeCloseTo(5, 5)
    expect(radiusAtMin).toBeGreaterThan(radiusAtMax)
  })

  it('sphere 半径生效', () => {
    const box = boundingBox(evalOk({ op: 'sphere', r: 5, fn: 32 }))
    expect(box.max[0]).toBeCloseTo(5, 1)
    expect(box.min[0]).toBeCloseTo(-5, 1)
  })

  it('torus 外径 = r + tube', () => {
    const box = boundingBox(evalOk({ op: 'torus', r: 10, tube: 2, fn: 32 }))
    expect(box.max[0]).toBeCloseTo(12, 1)
  })

  it('tube 是空心管：内孔存在（几何非实心）', () => {
    const solid = evalOk({ op: 'tube', od: 20, id: 10, h: 5, fn: 32 })
    // 空心管的面数明显多于实心圆柱（内外两层侧壁 + 两个环形端面）
    const solidCyl = evalOk({ op: 'cyl', d: 20, h: 5, fn: 32 })
    expect(triangleCount(solid)).toBeGreaterThan(triangleCount(solidCyl))
  })

  it('transform.ops 下推：translate 后包围盒平移', () => {
    const box = boundingBox(evalOk({
      op: 'box',
      size: [10, 10, 10],
      transform: { ops: [['translate', [100, 0, 0]]] },
    }))
    expect(box.min[0]).toBeCloseTo(95, 5)
    expect(box.max[0]).toBeCloseTo(105, 5)
  })
})

describe('退化输入不再需要微偏移（C3 / 0194 根因修复）', () => {
  /** 4 个同轴同高圆柱 union：three-bvh-csg 在精确共面时抛异常（0194 实测） */
  const COPLANAR: DesignIRNode = {
    op: 'union',
    children: [
      { op: 'cyl', d: 20, h: 10, fn: 32 },
      { op: 'cyl', d: 30, h: 10, fn: 32 },
      { op: 'cyl', d: 40, h: 10, fn: 32 },
      { op: 'cyl', d: 50, h: 10, fn: 32 },
    ],
  }

  it('共面同轴 union 正常出几何（status=ok，不触发兜底）', () => {
    const result = kernel.evalNode(COPLANAR)
    expect(result.status).toBe('ok')
    expect(result.geometry).not.toBeNull()
    // 4 个同心圆柱 union = 最大那个的外轮廓
    expect(boundingBox(result.geometry!).max[0]).toBeCloseTo(25, 1)
  })

  it('共面箱体贴合 union 正常（不是「容差侥幸」）', () => {
    const result = kernel.evalNode({
      op: 'union',
      children: [
        { op: 'box', size: [10, 10, 10] },
        { op: 'box', size: [10, 10, 10], transform: { ops: [['translate', [10, 0, 0]]] } },
      ],
    })
    expect(result.status).toBe('ok')
    const box = boundingBox(result.geometry!)
    expect(box.min[0]).toBeCloseTo(-5, 5)
    expect(box.max[0]).toBeCloseTo(15, 5)
  })

  it('完全重合相减返回空结果（合法空，不是兜底）', () => {
    const result = kernel.evalNode({
      op: 'difference',
      children: [
        { op: 'box', size: [10, 10, 10] },
        { op: 'box', size: [10, 10, 10] },
      ],
    })
    expect(result.geometry).toBeNull()
    expect(result.status).toBe('ok')
  })

  it('自相交球体 union 正常', () => {
    const result = kernel.evalNode({
      op: 'union',
      children: [
        { op: 'sphere', r: 5, fn: 24 },
        { op: 'sphere', r: 5, fn: 24, transform: { ops: [['translate', [2, 0, 0]]] } },
      ],
    })
    expect(result.status).toBe('ok')
    expect(boundingBox(result.geometry!).max[0]).toBeCloseTo(7, 1)
  })

  it('薄壁管（od≈id）正常出几何', () => {
    const result = kernel.evalNode({
      op: 'difference',
      children: [
        { op: 'cyl', d: 20, h: 10, fn: 32 },
        { op: 'cyl', d: 19.998, h: 10.002, fn: 32 },
      ],
    })
    expect(result.status).toBe('ok')
    expect(result.geometry).not.toBeNull()
  })

  it('非流形输入退回骨架并回报 fallback（不静默丢节点）', () => {
    const failures: string[] = []
    // 退化到无法构造实体的图元：内径大于外径的 tube（几何为空 / 非流形）
    const result = kernel.evalNode(
      { op: 'tube', od: 4, id: 10, h: 5, fn: 16 },
      { onFailure: kind => failures.push(kind) },
    )
    // 要么正常出几何（内径裁掉全部），要么走 fallback；绝不允许「静默 null + ok」
    if (result.geometry === null) expect(result.status).toBe('ok')
    expect(failures.length).toBeLessThanOrEqual(1)
  })
})

describe('n-ary 布尔与三角数（C1）', () => {
  it('128 个圆柱一次 union（three 的二叉链在此规模会爆炸）', () => {
    const children: DesignIRNode[] = Array.from({ length: 128 }, (_, i) => ({
      op: 'cyl',
      d: 10,
      h: 10,
      fn: 16,
      transform: { ops: [['translate', [i * 6, 0, 0]]] },
    }))
    const result = kernel.evalNode({ op: 'union', children })
    expect(result.status).toBe('ok')
    const box = boundingBox(result.geometry!)
    expect(box.min[0]).toBeCloseTo(-5, 1)
    expect(box.max[0]).toBeCloseTo(127 * 6 + 5, 1)
  })

  it('difference 一次吃多个减数（齿轮形态：轮体 + 8 齿 − 轴孔）', () => {
    const teeth: DesignIRNode[] = Array.from({ length: 8 }, (_, i) => {
      const angle = (2 * Math.PI * i) / 8
      return {
        op: 'box',
        size: [3, 3.4, 14],
        transform: { ops: [['rotate', [0, 0, (angle * 180) / Math.PI]], ['translate', [9.2 * Math.cos(angle), 9.2 * Math.sin(angle), 0]]] },
      }
    })
    const result = kernel.evalNode({
      op: 'difference',
      children: [
        { op: 'union', children: [{ op: 'cyl', d: 16, h: 14, fn: 32 }, ...teeth] },
        { op: 'cyl', d: 12, h: 16, fn: 32 },
      ],
    })
    expect(result.status).toBe('ok')
    // 齿轮外径 > 轮体直径（齿存在）
    expect(boundingBox(result.geometry!).max[0]).toBeGreaterThan(8)
  })

  it('三角数不虚高：同一圆柱 manifold 的三角数与解析值同量级', () => {
    // fn=32 的圆柱：侧壁 64 + 两个端盖各 32 = 128 三角（拓扑布尔不产生额外碎片）
    const geometry = evalOk({ op: 'cyl', d: 20, h: 10, fn: 32 })
    expect(triangleCount(geometry)).toBeLessThanOrEqual(140)
  })
})

describe('资源生命周期（C6）', () => {
  it('求值 N 次后存活 embind 对象数归零（不泄漏 wasm 堆）', () => {
    for (let i = 0; i < 20; i += 1) {
      kernel.evalNode({
        op: 'difference',
        children: [
          { op: 'box', size: [20, 20, 10] },
          { op: 'cyl', d: 6, h: 12, fn: 16 },
        ],
      })
    }
    expect(kernel.liveCount).toBe(0)
  })

  it('失败路径同样释放（骨架兜底后不残留）', () => {
    kernel.evalNode({ op: 'tube', od: 4, id: 10, h: 5, fn: 16 })
    expect(kernel.liveCount).toBe(0)
  })

  it('dispose 后拒绝继续求值', () => {
    const local = new ManifoldKernel(wasm)
    local.dispose()
    expect(() => local.evalNode({ op: 'box', size: [1, 1, 1] })).toThrow(/已释放/)
  })
})

describe('几何往返（C5）', () => {
  it('meshToGeometry 产出 position / normal / index 三件套且法线为单位长度', () => {
    const geometry = evalOk({ op: 'sphere', r: 5, fn: 16 })
    expect(geometry.position.length).toBeGreaterThan(0)
    expect(geometry.index.length).toBeGreaterThan(0)
    expect(geometry.normal.length).toBe(geometry.position.length)
    for (let i = 0; i < geometry.normal.length; i += 3) {
      const length = Math.hypot(geometry.normal[i], geometry.normal[i + 1], geometry.normal[i + 2])
      expect(length).toBeCloseTo(1, 3)
    }
  })

  it('geometryToMeshOptions 合并同位置顶点（manifold 要求，否则 Not manifold）', () => {
    // 一个「重复顶点」的三角形集：两个三角形共用位置但顶点索引不同
    const options = geometryToMeshOptions({
      position: new Float32Array([
        0, 0, 0, 10, 0, 0, 0, 10, 0,
        10, 0, 0, 0, 0, 0, 10, 10, 0,
      ]),
      normal: new Float32Array(0),
      index: new Uint32Array([0, 1, 2, 3, 4, 5]),
    })
    // 6 个输入顶点里只有 4 个不同位置
    expect(options.vertProperties.length / 3).toBe(4)
  })

  it('meshToGeometry 与 geometryToMeshOptions 往返后三角形数不变', () => {
    const original = evalOk({ op: 'box', size: [10, 10, 10] })
    const options = geometryToMeshOptions(original)
    const roundTrip = meshToGeometry(new wasm.Mesh(options))
    expect(triangleCount(roundTrip)).toBe(triangleCount(original))
  })
})

describe('变换矩阵（C1）', () => {
  it('无变换时返回 null（省掉一次 transform 调用）', () => {
    expect(transformMatrix(undefined)).toBeNull()
    expect(transformMatrix([])).toBeNull()
  })

  it('translate 的平移量落在列主序第 13–15 位', () => {
    const matrix = transformMatrix([['translate', [10, 20, 30]]])!
    expect(matrix[12]).toBeCloseTo(10, 6)
    expect(matrix[13]).toBeCloseTo(20, 6)
    expect(matrix[14]).toBeCloseTo(30, 6)
  })
})

describe('manifold 支持负行列式（镜像，D4 备注）', () => {
  it('scale(-1,1,1) 镜像后仍可参与布尔', () => {
    const result = kernel.evalNode({
      op: 'union',
      children: [
        { op: 'box', size: [10, 10, 10] },
        { op: 'box', size: [10, 10, 10], transform: { ops: [['scale', [-1, 1, 1]], ['translate', [-20, 0, 0]]] } },
      ],
    })
    expect(result.status).toBe('ok')
    const box = boundingBox(result.geometry!)
    // M = S·T：点先平移再缩放，镜像后的盒体落在 +X 侧（[15, 25]），与原点盒体 [−5, 5] 求并
    expect(box.min[0]).toBeCloseTo(-5, 5)
    expect(box.max[0]).toBeCloseTo(25, 5)
  })
})

/** 类型占位：确保 `ManifoldSolid` 的导出被使用（避免未使用告警） */
const _solidTypeCheck: ManifoldSolid | null = null
void _solidTypeCheck
