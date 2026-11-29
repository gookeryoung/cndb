/** renderTree 测试 —— 变换矩阵 / 形状去重 / 骨架近似 / 几何容器（ADR 0079 D4 / 需求 0195）.
 *
 * 0195 把布尔求值换成了 manifold-3d WASM，求值相关用例移到
 * `designKernel/manifold.test.ts`；本文件只测与内核无关的纯逻辑：
 * 变换矩阵口径、形状签名剥离、首帧骨架展开、序列化往返、骨架统计。
 */

import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { DesignIR, DesignIRNode, DesignPrimitiveNode } from '@/api'
import {
  approximatePrimitives, composeTransform, deserializeGeometry, irStats, matrixFromArray,
  opMatrix, prefixMatrix, PREVIEW_EVAL, PREVIEW_FN_CAP, primitiveGeometry, serializeGeometry,
  shapeCacheKey, splitCommonTransform,
} from './renderTree'

/** 变换矩阵应用到点，断言近似相等 */
function applied(matrix: THREE.Matrix4, point: [number, number, number]): [number, number, number] {
  const v = new THREE.Vector3(...point).applyMatrix4(matrix)
  return [v.x, v.y, v.z]
}

function close(actual: [number, number, number], expected: [number, number, number]) {
  expect(actual[0]).toBeCloseTo(expected[0], 6)
  expect(actual[1]).toBeCloseTo(expected[1], 6)
  expect(actual[2]).toBeCloseTo(expected[2], 6)
}

describe('opMatrix 变换口径', () => {
  it('translate 平移', () => {
    close(applied(opMatrix('translate', [1, 2, 3]), [0, 0, 0]), [1, 2, 3])
  })

  it('rotate 先绕 X 再绕 Y 再绕 Z（deg 语义）', () => {
    // 绕 Z 90°：+X 轴的点转到 +Y
    close(applied(opMatrix('rotate', [0, 0, 90]), [1, 0, 0]), [0, 1, 0])
    // 绕 X 90°：+Y 转到 +Z
    close(applied(opMatrix('rotate', [90, 0, 0]), [0, 1, 0]), [0, 0, 1])
  })

  it('scale 缩放', () => {
    close(applied(opMatrix('scale', [2, 3, 4]), [1, 1, 1]), [2, 3, 4])
  })

  it('mirror 关于法向平面镜像', () => {
    // 关于 XY 平面（法向 +Z）镜像：Z 取反
    close(applied(opMatrix('mirror', [0, 0, 1]), [1, 2, 3]), [1, 2, -3])
    // 零法向退化为单位矩阵
    close(applied(opMatrix('mirror', [0, 0, 0]), [1, 2, 3]), [1, 2, 3])
  })
})

describe('composeTransform 变换栈', () => {
  it('ops[0] 为最外层：先平移再旋转 = 旋转作用于平移结果', () => {
    const matrix = composeTransform([['translate', [10, 0, 0]], ['rotate', [0, 0, 90]]])
    // 内层 rotate 先作用于原点（不动），外层 translate 再移 10
    close(applied(matrix, [0, 0, 0]), [10, 0, 0])
    // 内层 rotate 把 (1,0,0) 转到 (0,1,0)，外层再平移
    close(applied(matrix, [1, 0, 0]), [10, 1, 0])
  })

  it('空栈为单位矩阵', () => {
    const matrix = composeTransform(undefined)
    close(applied(matrix, [1, 2, 3]), [1, 2, 3])
  })
})

describe('primitiveGeometry 骨架图元（0195：仅用于首帧轮廓）', () => {
  it('box 尺寸生效且无变换时位于原点', () => {
    const geometry = primitiveGeometry({ op: 'box', size: [80, 40, 12] })!
    const box = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute)
    expect(box.min.x).toBeCloseTo(-40, 6)
    expect(box.min.y).toBeCloseTo(-20, 6)
    expect(box.min.z).toBeCloseTo(-6, 6)
  })

  it('cyl 沿 Z 轴：高度落在 Z 向', () => {
    const geometry = primitiveGeometry({ op: 'cyl', d: 8, h: 14, fn: 32 })!
    const box = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute)
    expect(box.max.z).toBeCloseTo(7, 4)
    expect(box.max.x).toBeCloseTo(4, 4)
  })

  it('sphere 半径生效', () => {
    const geometry = primitiveGeometry({ op: 'sphere', r: 5, fn: 32 })!
    const box = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute)
    expect(box.max.x).toBeCloseTo(5, 4)
  })

  it('图元携带变换栈时被下推应用', () => {
    const geometry = primitiveGeometry({
      op: 'box',
      size: [10, 10, 10],
      transform: { ops: [['translate', [40, 20, -1]]] },
    })
    expect(geometry).not.toBeNull()
    const box = new THREE.Box3().setFromBufferAttribute(geometry!.getAttribute('position') as THREE.BufferAttribute)
    expect(box.min.x).toBeCloseTo(35, 4)
    expect(box.min.z).toBeCloseTo(-6, 4)
  })

  it('tube 骨架只画外圆柱（孔洞由内核精确结果补上）', () => {
    const geometry = primitiveGeometry({ op: 'tube', od: 20, id: 10, h: 5, fn: 32 })!
    const xs = (geometry.getAttribute('position') as THREE.BufferAttribute).array as ArrayLike<number>
    let maxR = 0
    for (let i = 0; i < xs.length; i += 3) maxR = Math.max(maxR, Math.hypot(xs[i]!, xs[i + 1]!))
    // 骨架取外径（半径 10），内孔不挖
    expect(maxR).toBeCloseTo(10, 3)
  })
})

describe('预览 LOD 兜底开关（0194 C1 / 0195 C2）', () => {
  const CYL: DesignPrimitiveNode = { op: 'cyl', d: 20, h: 10, fn: 64 }

  it('缺省不封顶：全精度（0195 D3 默认口径）', () => {
    const full = primitiveGeometry(CYL)!
    const explicit = primitiveGeometry(CYL, { fnCap: null })!
    expect(explicit.getAttribute('position').count).toBe(full.getAttribute('position').count)
    expect(PREVIEW_EVAL.fnCap).toBeNull()
  })

  it('显式 fnCap 时封顶，三角数下降', () => {
    const full = primitiveGeometry(CYL)!
    const capped = primitiveGeometry(CYL, { fnCap: PREVIEW_FN_CAP })!
    expect(capped.getAttribute('position').count).toBeLessThan(full.getAttribute('position').count)
  })

  it('box 无 fn，封顶不影响；fn 小于上限时保持原值', () => {
    const box = primitiveGeometry({ op: 'box', size: [10, 10, 10] }, { fnCap: 24 })!
    const plainBox = primitiveGeometry({ op: 'box', size: [10, 10, 10] })!
    expect(box.getAttribute('position').count).toBe(plainBox.getAttribute('position').count)
    const small = primitiveGeometry({ op: 'cyl', d: 10, h: 4, fn: 12 }, { fnCap: 24 })!
    const plain = primitiveGeometry({ op: 'cyl', d: 10, h: 4, fn: 12 })!
    expect(small.getAttribute('position').count).toBe(plain.getAttribute('position').count)
  })
})

describe('形状去重：公共变换前缀剥离（需求 0194 C2）', () => {
  const body = (translate: [number, number, number]): DesignIRNode => ({
    op: 'difference',
    children: [
      { op: 'box', size: [40, 40, 10], transform: { ops: [['translate', translate]] } },
      { op: 'cyl', d: 12, h: 12, fn: 32, transform: { ops: [['translate', translate]] } },
    ],
  })

  it('同零件不同实例平移：形状签名一致、前缀为实例变换', () => {
    const a = splitCommonTransform(body([100, 0, 0]))
    const b = splitCommonTransform(body([200, 0, 0]))
    expect(a.prefix).toEqual([['translate', [100, 0, 0]]])
    expect(b.prefix).toEqual([['translate', [200, 0, 0]]])
    expect(JSON.stringify(a.shape)).toBe(JSON.stringify(b.shape))
    expect((a.shape as { children: Array<{ transform?: unknown }> }).children[0]!.transform).toBeUndefined()
  })

  it('各图元位姿不同（无公共前缀）时退化为完整节点', () => {
    const node: DesignIRNode = {
      op: 'union',
      children: [
        { op: 'box', size: [10, 10, 10], transform: { ops: [['translate', [1, 0, 0]]] } },
        { op: 'box', size: [10, 10, 10], transform: { ops: [['translate', [2, 0, 0]]] } },
      ],
    }
    const { shape, prefix } = splitCommonTransform(node)
    expect(prefix).toHaveLength(0)
    expect(shape).toBe(node)
  })

  it('scale / mirror 不剥离（避免翻转绕线与不可控的后续平移）', () => {
    const node: DesignIRNode = {
      op: 'difference',
      children: [
        { op: 'box', size: [10, 10, 10], transform: { ops: [['scale', [2, 2, 2]]] } },
        { op: 'box', size: [4, 4, 4], transform: { ops: [['scale', [2, 2, 2]]] } },
      ],
    }
    expect(splitCommonTransform(node).prefix).toHaveLength(0)
  })

  it('公共前缀只取到第一处不同为止', () => {
    const node: DesignIRNode = {
      op: 'difference',
      children: [
        { op: 'box', size: [10, 10, 10], transform: { ops: [['translate', [50, 0, 0]], ['translate', [1, 0, 0]]] } },
        { op: 'box', size: [2, 2, 2], transform: { ops: [['translate', [50, 0, 0]], ['translate', [9, 0, 0]]] } },
      ],
    }
    expect(splitCommonTransform(node).prefix).toEqual([['translate', [50, 0, 0]]])
  })

  it('前缀矩阵按列主序还原平移量（第 13–15 位）', () => {
    const matrix = prefixMatrix([['translate', [120, -30, 5]]])
    expect(matrix).toHaveLength(16)
    expect(matrix[12]).toBeCloseTo(120, 6)
    expect(matrix[13]).toBeCloseTo(-30, 6)
    expect(matrix[14]).toBeCloseTo(5, 6)
    const roundTrip = matrixFromArray(matrix)
    close(applied(roundTrip, [0, 0, 0]), [120, -30, 5])
  })

  it('缓存键含求值口径：兜底档与全精度档不共用缓存', () => {
    const { shape } = splitCommonTransform(body([0, 0, 0]))
    expect(shapeCacheKey(shape, { fnCap: 24 })).not.toBe(shapeCacheKey(shape, { fnCap: null }))
    expect(shapeCacheKey(shape)).toContain('full|')
  })
})

describe('approximatePrimitives 非布尔近似（ADR 0086 C8 首帧骨架）', () => {
  it('布尔树展开为图元集合（不做布尔，差集孔不挖除）', () => {
    const geometries = approximatePrimitives({
      op: 'difference',
      children: [
        { op: 'box', size: [80, 40, 12] },
        { op: 'cyl', d: 8, h: 14, fn: 24, transform: { ops: [['translate', [40, 20, -1]]] } },
      ],
    })
    expect(geometries).toHaveLength(2)
  })

  it('嵌套布尔节点递归展开', () => {
    const geometries = approximatePrimitives({
      op: 'union',
      children: [
        { op: 'difference', children: [{ op: 'box', size: [10, 10, 10] }, { op: 'box', size: [1, 1, 1] }] },
        { op: 'sphere', r: 3, fn: 16 },
      ],
    })
    expect(geometries).toHaveLength(3)
  })

  it('图元独立套用 transform：平移后的 box 落在目标位置', () => {
    const geometries = approximatePrimitives({
      op: 'difference',
      children: [
        { op: 'box', size: [10, 10, 10] },
        { op: 'box', size: [2, 2, 2], transform: { ops: [['translate', [100, 0, 0]]] } },
      ],
    })
    const boxes = geometries.map(g => new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute))
    expect(boxes[0]!.min.x).toBeCloseTo(-5, 6)
    expect(boxes[1]!.min.x).toBeCloseTo(99, 6)
  })
})

describe('irStats 骨架统计（0195：同步口径只算骨架）', () => {
  const FLANGE: DesignIR = {
    version: 6,
    units: { length: 'mm', angle: 'deg' },
    params: [{ name: 'width', value: 80 }],
    nodes: [{
      op: 'difference',
      children: [
        { op: 'box', size: [80, 40, 12] },
        { op: 'cyl', d: 8, h: 14, fn: 24, transform: { ops: [['translate', [40, 20, -1]]] } },
      ],
    }],
  }

  it('法兰板示例：1 个顶层节点、骨架三角数 > 0', () => {
    const stats = irStats(FLANGE)
    expect(stats.nodes).toBe(1)
    expect(stats.triangles).toBeGreaterThan(0)
  })

  it('空 IR / null 统计为零', () => {
    const empty: DesignIR = { version: 6, units: { length: 'mm', angle: 'deg' }, params: [], nodes: [] }
    expect(irStats(empty)).toEqual({ nodes: 0, triangles: 0 })
    expect(irStats(null)).toEqual({ nodes: 0, triangles: 0 })
  })
})

describe('serializeGeometry / deserializeGeometry 往返', () => {
  it('序列化往返后几何顶点与索引一致', () => {
    const geometry = primitiveGeometry({ op: 'cyl', d: 8, h: 14, fn: 16 })!
    const restored = deserializeGeometry(serializeGeometry(geometry))
    const a = geometry.getAttribute('position') as THREE.BufferAttribute
    const b = restored.getAttribute('position') as THREE.BufferAttribute
    expect(b.count).toBe(a.count)
    expect(Array.from(b.array)).toEqual(Array.from(a.array))
    expect(restored.getIndex()!.count).toBe(geometry.getIndex()!.count)
  })

  it('法线缺失时反序列化不写 normal 属性（内核结果由 Worker 补齐）', () => {
    const restored = deserializeGeometry({
      position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normal: new Float32Array(0),
      index: new Uint32Array([0, 1, 2]),
    })
    expect(restored.getAttribute('normal')).toBeUndefined()
    expect(restored.getIndex()!.count).toBe(3)
  })
})
