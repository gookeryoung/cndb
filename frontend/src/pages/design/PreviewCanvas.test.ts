/** 视口纯函数单测（ADR 0103 C3 / 需求 0194 C2 C5）：fitDistance、形状哈希、Worker 池规模. */

import { describe, expect, it, vi } from 'vitest'
import { createDesignWorkerPool, fitDistance, prefixMatrixOf, shapeHash } from './PreviewCanvas'
import { splitCommonTransform } from './renderTree'
import type { DesignIRNode } from '@/api'

const HALF_V = (45 * Math.PI) / 360
const BASE = (10 * 1.6) / Math.tan(HALF_V)

describe('fitDistance', () => {
  it('宽视口（aspect > 1）由竖直视场角决定距离', () => {
    expect(fitDistance(45, 2, 10)).toBeCloseTo(BASE, 6)
  })

  it('窄视口（aspect < 1）由水平视场角决定距离，距离相应变大', () => {
    const narrow = fitDistance(45, 0.5, 10)
    expect(narrow).toBeGreaterThan(fitDistance(45, 2, 10))
    expect(narrow).toBeCloseTo((10 * 1.6) / Math.tan(Math.atan(Math.tan(HALF_V) * 0.5)), 6)
  })

  it('半径下限为 1，退化包围盒不会产生零距离', () => {
    expect(fitDistance(45, 1, 0)).toBeCloseTo(fitDistance(45, 1, 1), 6)
  })
})

describe('形状哈希与实例矩阵（需求 0194 C2）', () => {
  const instance = (translate: [number, number, number]): DesignIRNode => ({
    op: 'difference',
    children: [
      { op: 'box', size: [40, 40, 10], transform: { ops: [['translate', translate]] } },
      { op: 'cyl', d: 12, h: 12, fn: 32, transform: { ops: [['translate', translate]] } },
    ],
  })

  it('同形状不同实例：形状哈希一致（缓存可命中）', () => {
    const a = splitCommonTransform(instance([0, 0, 0]))
    const b = splitCommonTransform(instance([500, 0, 0]))
    expect(shapeHash(a.shape)).toBe(shapeHash(b.shape))
  })

  it('形状哈希含求值口径：快速档与完整档不同（避免串用低模）', () => {
    const { shape } = splitCommonTransform(instance([0, 0, 0]))
    expect(shapeHash(shape, { fnCap: 24, jitter: true }))
      .not.toBe(shapeHash(shape, { fnCap: null, jitter: true }))
    expect(shapeHash(shape, { fnCap: 24, jitter: true }))
      .not.toBe(shapeHash(shape, { fnCap: 24, jitter: false }))
  })

  it('实例矩阵按公共前缀还原位姿：平移量落在第 13–15 位（列主序）', () => {
    const matrix = prefixMatrixOf(instance([120, -30, 5]))!
    expect(matrix).toHaveLength(16)
    expect(matrix[12]).toBeCloseTo(120, 6)
    expect(matrix[13]).toBeCloseTo(-30, 6)
    expect(matrix[14]).toBeCloseTo(5, 6)
  })

  it('无公共前缀时矩阵为 null（回退完整节点口径）', () => {
    const node: DesignIRNode = {
      op: 'union',
      children: [
        { op: 'box', size: [10, 10, 10], transform: { ops: [['translate', [1, 0, 0]]] } },
        { op: 'box', size: [10, 10, 10], transform: { ops: [['translate', [2, 0, 0]]] } },
      ],
    }
    expect(prefixMatrixOf(node)).toBeNull()
  })
})

describe('Worker 池规模（需求 0194 C5）', () => {
  /** jsdom 没有 Worker：给一个能构造成功的桩，只为验证池的规模与降级分支 */
  const stubWorker = () => vi.stubGlobal('Worker', class {
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    postMessage() {}
    terminate() {}
  })

  it('按 hardwareConcurrency 建池，上限 4', () => {
    stubWorker()
    vi.stubGlobal('navigator', { hardwareConcurrency: 16 })
    try {
      expect(createDesignWorkerPool()).toHaveLength(4)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('单核时退化为 1 个 Worker', () => {
    stubWorker()
    vi.stubGlobal('navigator', { hardwareConcurrency: 1 })
    try {
      expect(createDesignWorkerPool()).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('Worker 构造失败时返回空池（上层回退主线程同步求值）', () => {
    vi.stubGlobal('Worker', function FailingWorker() { throw new Error('unsupported') })
    try {
      expect(createDesignWorkerPool()).toHaveLength(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
