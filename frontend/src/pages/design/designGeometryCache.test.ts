/** 设计几何持久缓存单测（需求 0194 C4）.
 *
 * 环境差异：
 * - jsdom 不实现 IndexedDB → 全部接口必须静默降级（返回 null / 不抛），
 *   这是「缓存不是正确性依赖」的口径；
 * - 缓存键 / 分区 / 容量计算是纯函数，任何环境都可测。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cacheKey,
  cachePartition,
  clearGeometryCache,
  GEOMETRY_DB_NAME,
  geometryBytes,
  MAX_CACHE_BYTES,
  readGeometry,
  resetGeometryCacheForTest,
  writeGeometry,
} from './designGeometryCache'

const SCOPE = { workspaceId: 1, designId: 42, contentHash: 'abc123' }

describe('缓存分区与键（纯函数）', () => {
  it('分区包含工作区 / 设计 / 内容哈希 / 求值口径', () => {
    const partition = cachePartition({ ...SCOPE, fnCap: 24, jitter: true })
    expect(partition).toBe('1/42/abc123/24-j')
  })

  it('完整档（fnCap=null）与快速档分区不同', () => {
    const fast = cachePartition({ ...SCOPE, fnCap: 24, jitter: true })
    const full = cachePartition({ ...SCOPE, fnCap: null, jitter: true })
    expect(fast).not.toBe(full)
    expect(full).toContain('full-j')
  })

  it('微偏移开关改变分区（几何不同，不能互相命中）', () => {
    const on = cachePartition({ ...SCOPE, fnCap: 24, jitter: true })
    const off = cachePartition({ ...SCOPE, fnCap: 24, jitter: false })
    expect(on).not.toBe(off)
  })

  it('内容哈希变化即换分区（版本失效）', () => {
    const a = cachePartition({ ...SCOPE, fnCap: 24, jitter: true })
    const b = cachePartition({ ...SCOPE, contentHash: 'def456', fnCap: 24, jitter: true })
    expect(a).not.toBe(b)
  })

  it('cacheKey 拼接分区与形状哈希', () => {
    expect(cacheKey('1/42/abc/24-j', 12345)).toBe('1/42/abc/24-j#12345')
  })

  it('geometryBytes 统计三块缓冲的总字节', () => {
    const bytes = geometryBytes({
      position: new Float32Array(3),
      normal: new Float32Array(3),
      index: new Uint32Array(3),
    })
    expect(bytes).toBe(3 * 4 + 3 * 4 + 3 * 4)
  })

  it('容量上限为 64 MB', () => {
    expect(MAX_CACHE_BYTES).toBe(64 * 1024 * 1024)
  })
})

describe('IndexedDB 降级路径', () => {
  afterEach(() => {
    resetGeometryCacheForTest()
    vi.unstubAllGlobals()
  })

  it('无 IndexedDB 时读返回 null、写与清理不抛', async () => {
    const original = globalThis.indexedDB
    // @ts-expect-error 故意移除，模拟 jsdom / 隐私模式
    delete globalThis.indexedDB
    resetGeometryCacheForTest()
    try {
      expect(await readGeometry('k')).toBeNull()
      await expect(writeGeometry('k', {
        position: new Float32Array(0),
        normal: new Float32Array(0),
        index: new Uint32Array(0),
      })).resolves.toBeUndefined()
      await expect(clearGeometryCache()).resolves.toBeUndefined()
    } finally {
      globalThis.indexedDB = original
      resetGeometryCacheForTest()
    }
  })

  it('open 抛错时同样静默降级', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => { throw new Error('blocked') },
    })
    resetGeometryCacheForTest()
    expect(await readGeometry('k')).toBeNull()
  })

  it('库名固定，便于整库清理与排查', () => {
    expect(GEOMETRY_DB_NAME).toBe('cndb-design-geometry')
  })
})
