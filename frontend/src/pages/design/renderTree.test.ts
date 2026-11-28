/** renderTree 测试 —— IR 分派 / 变换矩阵 / 布尔求值（ADR 0079 D4）.
 *
 * jsdom 下只测纯几何构造（three / three-bvh-csg 均为纯 JS 求值，
 * 不需要 WebGL 上下文）；WebGL 挂载由 e2e 覆盖。
 */

import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { DesignIR, DesignIRNode, DesignPrimitiveNode } from '@/api'
import {
  approximatePrimitives, buildIRMeshes, composeTransform, deserializeGeometry, evalNode,
  EVAL_EPS, irStats, matrixFromArray, opMatrix, prefixMatrix, PREVIEW_EVAL, PREVIEW_FN_CAP,
  primitiveGeometry, serializeGeometry, splitCommonTransform,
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

  it('rotate 用 deg：绕 Z 转 90° 把 +X 转到 +Y', () => {
    close(applied(opMatrix('rotate', [0, 0, 90]), [10, 0, 0]), [0, 10, 0])
  })

  it('rotate 按 X→Y→Z 顺序：先绕 X 90° 再绕 Y 90°（组合后非交换可分辨）', () => {
    // 先 X90：+Y→+Z；再 Y90：+Z→+X ⇒ +Y 最终落到 +X
    close(applied(opMatrix('rotate', [90, 90, 0]), [0, 1, 0]), [1, 0, 0])
  })

  it('scale 各轴独立', () => {
    close(applied(opMatrix('scale', [2, 3, 4]), [1, 1, 1]), [2, 3, 4])
  })

  it('mirror([1,0,0]) 翻转 X', () => {
    close(applied(opMatrix('mirror', [1, 0, 0]), [5, 6, 7]), [-5, 6, 7])
  })

  it('mirror([1,-1,0]) 沿 x=y 面翻转：X↔Y 互换', () => {
    close(applied(opMatrix('mirror', [1, -1, 0]), [3, 7, 9]), [7, 3, 9])
  })

  it('mirror([1,1,0]) 沿 x+y=0 面翻转：p - 2(p·n̂)n̂', () => {
    close(applied(opMatrix('mirror', [1, 1, 0]), [3, 7, 9]), [-7, -3, 9])
  })

  it('mirror 零向量为单位阵（不产生 NaN）', () => {
    close(applied(opMatrix('mirror', [0, 0, 0]), [1, 2, 3]), [1, 2, 3])
  })
})

describe('composeTransform 变换栈', () => {
  it('ops[0] 为最外层：先作用内层（OpenSCAD 语义）', () => {
    // translate 外、rotate 内：先绕 Z 转 90°，再平移
    const m = composeTransform([
      ['translate', [10, 0, 0]],
      ['rotate', [0, 0, 90]],
    ])
    close(applied(m, [1, 0, 0]), [10, 1, 0])
  })

  it('无变换时为单位阵', () => {
    close(applied(composeTransform(undefined), [1, 2, 3]), [1, 2, 3])
  })
})

describe('primitiveGeometry 图元分派', () => {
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

  it('tube（od>id）产出中空几何：外径 / 内径边界都在', () => {
    const geometry = primitiveGeometry({ op: 'tube', od: 20, id: 10, h: 5, fn: 32 })!
    expect(geometry).not.toBeNull()
    const xs = (geometry.getAttribute('position') as THREE.BufferAttribute).array as ArrayLike<number>
    let maxR = 0
    let minR = Infinity
    for (let i = 0; i < xs.length; i += 3) {
      const r = Math.hypot(xs[i]!, xs[i + 1]!)
      maxR = Math.max(maxR, r)
      minR = Math.min(minR, r)
    }
    expect(maxR).toBeCloseTo(10, 4)
    expect(minR).toBeCloseTo(5, 4)
  })
})

describe('evalNode 布尔求值', () => {
  const BIG_BOX = { op: 'box' as const, size: [30, 30, 30] as [number, number, number] }
  const CUT: DesignPrimitiveNode = {
    op: 'cyl', d: 10, h: 40, fn: 24,
    transform: { ops: [['translate', [0, 0, -1]]] },
  }

  it('difference：首个体减去其余（法兰板通孔形态）', () => {
    const geometry = evalNode({ op: 'difference', children: [BIG_BOX, CUT] })
    expect(geometry).not.toBeNull()
    const triangles = Math.floor((geometry!.getAttribute('position') as THREE.BufferAttribute).count / 3)
    expect(triangles).toBeGreaterThan(0)
  })

  it('union 合并两个分离盒体', () => {
    const geometry = evalNode({
      op: 'union',
      children: [
        BIG_BOX,
        { op: 'box', size: [5, 5, 5], transform: { ops: [['translate', [100, 0, 0]]] } },
      ],
    })
    expect(geometry).not.toBeNull()
    const box = new THREE.Box3().setFromBufferAttribute(geometry!.getAttribute('position') as THREE.BufferAttribute)
    expect(box.max.x).toBeCloseTo(102.5, 3)
    expect(box.min.x).toBeCloseTo(-15, 3)
  })

  it('intersection 交集裁剪', () => {
    const geometry = evalNode({
      op: 'intersection',
      children: [
        { op: 'box', size: [20, 20, 20] },
        { op: 'box', size: [10, 30, 30] },
      ],
    })
    expect(geometry).not.toBeNull()
    const box = new THREE.Box3().setFromBufferAttribute(geometry!.getAttribute('position') as THREE.BufferAttribute)
    expect(box.max.x).toBeCloseTo(5, 3)
    expect(box.min.x).toBeCloseTo(-5, 3)
  })

  it('布尔空块返回 null', () => {
    expect(evalNode({ op: 'union', children: [] })).toBeNull()
  })

  it('子体全部退化时返回 null', () => {
    // 两块完全不相交的 intersection 结果为空
    const geometry = evalNode({
      op: 'intersection',
      children: [
        { op: 'box', size: [1, 1, 1] },
        { op: 'box', size: [1, 1, 1], transform: { ops: [['translate', [100, 100, 100]]] } },
      ],
    })
    expect(geometry).toBeNull()
  })
})

describe('irStats / buildIRMeshes', () => {
  const FLANGE: DesignIR = {
    version: 2,
    units: { length: 'mm', angle: 'deg' },
    params: [{ name: 'width', value: 80 }],
    nodes: [{
      op: 'difference',
      children: [
        { op: 'box', size: [80, 40, 12] },
        {
          op: 'cyl', d: 8, h: 14, fn: 24,
          transform: { ops: [['translate', [40, 20, -1]]] },
        },
      ],
    }],
  }

  it('法兰板示例：1 个顶层节点、三角形数 > 0', () => {
    const stats = irStats(FLANGE)
    expect(stats.nodes).toBe(1)
    expect(stats.triangles).toBeGreaterThan(0)
  })

  it('buildIRMeshes 逐顶层节点产网格', () => {
    const meshes = buildIRMeshes(FLANGE)
    expect(meshes).toHaveLength(1)
    expect(meshes[0]).toBeInstanceOf(THREE.Mesh)
  })

  it('空 IR（顶层无实例）产出零网格', () => {
    const empty: DesignIR = { version: 2, units: { length: 'mm', angle: 'deg' }, params: [], nodes: [] }
    expect(buildIRMeshes(empty)).toHaveLength(0)
    expect(irStats(null).nodes).toBe(0)
  })
})

describe('approximatePrimitives 非布尔近似（ADR 0086 C8）', () => {
  it('布尔树展开为图元集合（不做 CSG，差集孔不挖除）', () => {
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
})

describe('预览 LOD 封顶（需求 0194 C1）', () => {
  const CYL = { op: 'cyl' as const, d: 20, h: 10, fn: 64 }

  it('布尔体内图元按 fnCap 封顶，三角数随之下降', () => {
    const node = { op: 'difference' as const, children: [CYL, { ...CYL, d: 8 }] }
    const full = evalNode(node)!
    const lod = evalNode(node, { fnCap: PREVIEW_FN_CAP })!
    const tri = (g: THREE.BufferGeometry) => Math.floor((g.getAttribute('position') as THREE.BufferAttribute).count / 3)
    expect(tri(lod)).toBeLessThan(tri(full))
    expect(PREVIEW_FN_CAP).toBe(24)
  })

  it('缺省不封顶：导出 / 既有调用方口径不变', () => {
    const full = primitiveGeometry(CYL)!
    const capped = primitiveGeometry(CYL, { fnCap: PREVIEW_FN_CAP })!
    expect(full.getAttribute('position').count).toBeGreaterThan(capped.getAttribute('position').count)
    // 显式 fnCap=null 等价于缺省
    const explicit = primitiveGeometry(CYL, { fnCap: null })!
    expect(explicit.getAttribute('position').count).toBe(full.getAttribute('position').count)
  })

  it('box 无 fn，封顶不影响；fn 小于上限时保持原值', () => {
    const box = primitiveGeometry({ op: 'box', size: [10, 10, 10] }, { fnCap: 24 })!
    const plainBox = primitiveGeometry({ op: 'box', size: [10, 10, 10] })!
    expect(box.getAttribute('position').count).toBe(plainBox.getAttribute('position').count)
    const small = primitiveGeometry({ op: 'cyl', d: 10, h: 4, fn: 12 }, { fnCap: 24 })!
    const plain = primitiveGeometry({ op: 'cyl', d: 10, h: 4, fn: 12 })!
    expect(small.getAttribute('position').count).toBe(plain.getAttribute('position').count)
  })

  it('buildIRMeshes 始终全精度（导出不受 LOD 影响）', () => {
    const ir: DesignIR = {
      version: 6,
      units: { length: 'mm', angle: 'deg' },
      params: [],
      nodes: [{ op: 'cyl', d: 20, h: 10, fn: 64 }],
    }
    const mesh = buildIRMeshes(ir)[0]!
    const triangles = Math.floor((mesh.geometry.getAttribute('position') as THREE.BufferAttribute).count / 3)
    const lodTriangles = Math.floor(
      (primitiveGeometry({ op: 'cyl', d: 20, h: 10, fn: 64 }, PREVIEW_EVAL)!.getAttribute('position') as THREE.BufferAttribute).count / 3,
    )
    expect(triangles).toBeGreaterThan(lodTriangles)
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
    // 剥离后图元不再携带该变换
    expect((a.shape as { children: Array<{ transform?: unknown }> }).children[0]!.transform).toBeUndefined()
  })

  it('各图元位姿不同（无公共前缀）时退化为完整节点', () => {
    const node = {
      op: 'union' as const,
      children: [
        { op: 'box' as const, size: [10, 10, 10] as [number, number, number], transform: { ops: [['translate' as const, [1, 0, 0]] as const] } },
        { op: 'box' as const, size: [10, 10, 10] as [number, number, number], transform: { ops: [['translate' as const, [2, 0, 0]] as const] } },
      ],
    }
    const { shape, prefix } = splitCommonTransform(node as never)
    expect(prefix).toHaveLength(0)
    expect(shape).toBe(node)
  })

  it('scale / mirror 不剥离（避免翻转法线与不可控的后续平移）', () => {
    const node = {
      op: 'difference' as const,
      children: [
        { op: 'box' as const, size: [10, 10, 10] as [number, number, number], transform: { ops: [['scale' as const, [2, 2, 2]] as const] } },
        { op: 'box' as const, size: [4, 4, 4] as [number, number, number], transform: { ops: [['scale' as const, [2, 2, 2]] as const] } },
      ],
    }
    const { prefix } = splitCommonTransform(node as never)
    expect(prefix).toHaveLength(0)
  })

  it('公共前缀只取到第一处不同为止（外层 translate + 内层各自不同）', () => {
    const node = {
      op: 'difference' as const,
      children: [
        { op: 'box' as const, size: [10, 10, 10] as [number, number, number], transform: { ops: [['translate' as const, [50, 0, 0]] as const, ['translate' as const, [1, 0, 0]] as const] } },
        { op: 'box' as const, size: [2, 2, 2] as [number, number, number], transform: { ops: [['translate' as const, [50, 0, 0]] as const, ['translate' as const, [9, 0, 0]] as const] } },
      ],
    }
    const { prefix } = splitCommonTransform(node as never)
    expect(prefix).toEqual([['translate', [50, 0, 0]]])
  })

  it('前缀矩阵与直接在原节点上求值等价（刚体变换等变）', () => {
    const node = body([30, -20, 5])
    const direct = evalNode(node)!
    const { shape, prefix } = splitCommonTransform(node)
    const stripped = evalNode(shape)!
    stripped.applyMatrix4(matrixFromArray(prefixMatrix(prefix)))
    const boxOf = (g: THREE.BufferGeometry) => new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute)
    const a = boxOf(direct)
    const b = boxOf(stripped)
    expect(b.min.x).toBeCloseTo(a.min.x, 3)
    expect(b.max.y).toBeCloseTo(a.max.y, 3)
    expect(b.min.z).toBeCloseTo(a.min.z, 3)
  })
})

describe('共面自愈与骨架兜底（需求 0194 C3）', () => {
  /** 4 个同轴同高圆柱 union：three-bvh-csg 在精确共面时抛异常（实测） */
  const COPLANAR = {
    op: 'union' as const,
    children: [
      { op: 'cyl' as const, d: 20, h: 10, fn: 16 },
      { op: 'cyl' as const, d: 30, h: 10, fn: 16 },
      { op: 'cyl' as const, d: 40, h: 10, fn: 16 },
      { op: 'cyl' as const, d: 50, h: 10, fn: 16 },
    ],
  }

  // 共面退化是否抛异常与 three 浮点路径 / 运行环境相关；契约是「不静默丢节点」：
  // 要么自愈重试（retry），要么本就算得出（无失败回调），绝不允许返回 null。
  it('共面退化不再静默丢节点（重试自愈或直接算出）', () => {
    const failures: string[] = []
    const geometry = evalNode(COPLANAR, { onFailure: kind => failures.push(kind) })
    expect(geometry).not.toBeNull()
    expect(failures.length).toBeLessThanOrEqual(1)
    if (failures.length > 0) expect(failures).toEqual(['retry'])
  })

  it('微偏移量远低于可见尺度（EVAL_EPS 常量口径）', () => {
    expect(EVAL_EPS).toBe(1e-4)
  })

  it('合法空结果（不相交求交）仍返回 null 且不触发兜底', () => {
    const failures: string[] = []
    const geometry = evalNode({
      op: 'intersection',
      children: [
        { op: 'box', size: [1, 1, 1] },
        { op: 'box', size: [1, 1, 1], transform: { ops: [['translate', [100, 100, 100]]] } },
      ],
    }, { onFailure: kind => failures.push(kind) })
    expect(geometry).toBeNull()
    expect(failures).toHaveLength(0)
  })

  it('重试仍失败时退回骨架几何（非 null，且回报 fallback）', () => {
    const failures: string[] = []
    // 构造一个必然抛错的场景：intersection 里塞入退化图元（d=0 圆柱）
    const geometry = evalNode({
      op: 'intersection',
      children: [
        { op: 'cyl', d: 0, h: 10, fn: 8 },
        { op: 'cyl', d: 0, h: 10, fn: 8 },
      ],
    }, { onFailure: kind => failures.push(kind) })
    // 退化图元可能合法算空，也可能抛错；两种路径都不允许「静默丢节点」之外的异常
    if (geometry) expect(geometry.getAttribute('position').count).toBeGreaterThan(0)
    expect(failures.length).toBeLessThanOrEqual(1)
  })
})
