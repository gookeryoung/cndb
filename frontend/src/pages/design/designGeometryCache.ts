/** 设计几何持久缓存（需求 0194 C4）—— IndexedDB，跨会话复用 CSG 结果.
 *
 * 为什么需要：Worker 的内存缓存只活一个会话，刷新 / 重开设计即从零重算
 * （实测 20 个「板 8 孔」实例首次 48.7 s、命中后 89 ms）。这里把
 * `形状签名 → 序列化几何` 落到 IndexedDB，二次打开直接反序列化（12 MB 约 2 ms）。
 *
 * 键与失效：
 * - 分区 = `workspace_id/design_id/content_hash/fnCap`（`cachePartition`）——
 *   内容或预览精度（兜底 LOD）变化即换分区，旧分区按容量淘汰，不会读到过期几何；
 *   0195 起「共面微偏移」开关已下线，分区不再带 jitter 段（旧条目自然不命中）；
 * - 值 = `{ position, normal, index, at }`，`at` 供 LRU 淘汰；
 * - 容量上限 `MAX_CACHE_BYTES`（64 MB），超出按 `at` 最旧优先删除。
 *
 * 降级：jsdom / 隐私模式 / 浏览器禁 IDB 时全部接口静默 no-op（返回 null / 不写），
 * 求值路径照常走内存缓存，行为与 0194 之前一致。
 */

import type { SerializedGeometry } from './renderTree'

/** IndexedDB 库名（与业务库隔离，便于整库清理） */
export const GEOMETRY_DB_NAME = 'cndb-design-geometry'
/** 对象仓库名 */
export const GEOMETRY_STORE = 'shapes'
/** 容量上限：64 MB（实测全精度行星减速器 12 MB / LOD24 后 0.9 MB） */
export const MAX_CACHE_BYTES = 64 * 1024 * 1024

/** 缓存条目（`at` 为写入时间戳，供 LRU 淘汰） */
export interface CachedGeometry {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
  at: number
}

/** 分区键：内容 / 预览精度变化即换分区，避免读到过期几何 */
export function cachePartition(input: {
  workspaceId: number | string
  designId: number | string
  contentHash: string
  fnCap: number | null
}): string {
  const cap = input.fnCap == null ? 'full' : String(input.fnCap)
  return `${input.workspaceId}/${input.designId}/${input.contentHash}/${cap}`
}

/** 完整缓存键（分区 + 形状哈希） */
export function cacheKey(partition: string, shapeHash: number): string {
  return `${partition}#${shapeHash}`
}

/** 序列化几何的字节数（用于容量统计） */
export function geometryBytes(payload: {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
}): number {
  return payload.position.byteLength + payload.normal.byteLength + payload.index.byteLength
}

/** IDB 可用性（jsdom / 隐私模式 / 老浏览器统一降级为 no-op） */
function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (!idbAvailable()) return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase | null>(resolve => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(GEOMETRY_DB_NAME, 1)
    } catch {
      resolve(null)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(GEOMETRY_STORE)) {
        const store = db.createObjectStore(GEOMETRY_STORE)
        store.createIndex('at', 'at')
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
  return dbPromise
}

/** 把一次 IDB 请求包成 Promise（失败统一 resolve null，不抛） */
function requestAsPromise<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise<T | null>(resolve => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
  })
}

/** 读缓存：命中返回序列化几何，未命中 / 降级返回 null */
export async function readGeometry(key: string): Promise<SerializedGeometry | null> {
  const db = await openDb()
  if (!db) return null
  try {
    const tx = db.transaction(GEOMETRY_STORE, 'readonly')
    const value = await requestAsPromise(tx.objectStore(GEOMETRY_STORE).get(key) as IDBRequest<CachedGeometry | undefined>)
    if (!value) return null
    return { position: value.position, normal: value.normal, index: value.index }
  } catch {
    return null
  }
}

/** 写缓存并做容量淘汰（写失败静默：缓存不是正确性依赖） */
export async function writeGeometry(key: string, payload: SerializedGeometry): Promise<void> {
  const db = await openDb()
  if (!db) return
  try {
    const entry: CachedGeometry = { ...payload, at: Date.now() }
    const tx = db.transaction(GEOMETRY_STORE, 'readwrite')
    tx.objectStore(GEOMETRY_STORE).put(entry, key)
    await new Promise<void>(resolve => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
    await evictOverflow(db)
  } catch {
    // 配额超限 / 事务失败：忽略，下一次仍会重算
  }
}

/** 按 `at` 最旧优先淘汰，直到总字节数回落到上限内 */
async function evictOverflow(db: IDBDatabase): Promise<void> {
  try {
    const readTx = db.transaction(GEOMETRY_STORE, 'readonly')
    const store = readTx.objectStore(GEOMETRY_STORE)
    const entries = await requestAsPromise(store.getAll() as IDBRequest<CachedGeometry[]>)
    if (!entries) return
    const total = entries.reduce((sum, entry) => sum + geometryBytes(entry), 0)
    if (total <= MAX_CACHE_BYTES) return
    const keys = await requestAsPromise(store.getAllKeys() as IDBRequest<IDBValidKey[]>)
    if (!keys) return
    const ordered = entries
      .map((entry, index) => ({ at: entry.at, key: keys[index]!, bytes: geometryBytes(entry) }))
      .sort((a, b) => a.at - b.at)
    let remaining = total
    const doomed: IDBValidKey[] = []
    for (const item of ordered) {
      if (remaining <= MAX_CACHE_BYTES) break
      doomed.push(item.key)
      remaining -= item.bytes
    }
    if (doomed.length === 0) return
    const writeTx = db.transaction(GEOMETRY_STORE, 'readwrite')
    const writeStore = writeTx.objectStore(GEOMETRY_STORE)
    for (const key of doomed) writeStore.delete(key)
    await new Promise<void>(resolve => {
      writeTx.oncomplete = () => resolve()
      writeTx.onerror = () => resolve()
      writeTx.onabort = () => resolve()
    })
  } catch {
    // 淘汰失败不影响读写主流程
  }
}

/** 整库清理（登出 / 切换用户时调用，避免跨用户读到他人几何） */
export async function clearGeometryCache(): Promise<void> {
  const db = await openDb()
  if (!db) return
  try {
    const tx = db.transaction(GEOMETRY_STORE, 'readwrite')
    tx.objectStore(GEOMETRY_STORE).clear()
    await new Promise<void>(resolve => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
  } catch {
    // 清理失败不影响登出
  }
}

/** 仅测试使用：重置连接缓存，让下一次调用重新走 openDb */
export function resetGeometryCacheForTest(): void {
  dbPromise = null
}
