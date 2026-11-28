/** 设计预览偏好（需求 0194 C1 / C3）：LOD 与共面自愈的开关.
 *
 * 两个开关都是**预览专用**，不影响 IR、导出与保存：
 * - `lod`（默认开）：布尔体内图元 `fn` 封顶到 `PREVIEW_FN_CAP`，换来 5–30 倍求值提速；
 *   关掉即恢复全精度（导出始终全精度，与本开关无关）。
 * - `jitter`（默认开）：给布尔体内图元加 1e-4 mm 确定性微偏移，破精确共面退化；
 *   关掉后共面模型仍会在失败时自愈重试一次（C3 ①），只是不再常态生效。
 *
 * 存 localStorage（I5：用户偏好只存本地，不进后端 / 备份）。模块级 store +
 * `useSyncExternalStore`，与 `designVisibility` 同范式：视口与工具栏共享同一份状态。
 */

import { useSyncExternalStore } from 'react'

/** 预览 LOD 开关键（`'0'` = 关，其余 / 缺省 = 开） */
export const LOD_KEY = 'cn-design-preview-lod'
/** 共面微偏移开关键（`'0'` = 关，其余 / 缺省 = 开） */
export const JITTER_KEY = 'cn-design-preview-jitter'

export interface PreviewPrefs {
  /** 预览 LOD 封顶（默认 true） */
  lod: boolean
  /** 常态微偏移（默认 true） */
  jitter: boolean
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw == null) return fallback
    return raw !== '0'
  } catch {
    return fallback
  }
}

let current: PreviewPrefs = { lod: true, jitter: true }
let loaded = false

function ensureLoaded() {
  if (loaded) return
  loaded = true
  current = { lod: readFlag(LOD_KEY, true), jitter: readFlag(JITTER_KEY, true) }
}

const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

/** 当前偏好快照（引用稳定：变更才换对象） */
export function getPreviewPrefs(): PreviewPrefs {
  ensureLoaded()
  return current
}

/** 整体替换偏好并持久化（写失败只影响持久化，本次会话仍生效） */
export function setPreviewPrefs(next: Partial<PreviewPrefs>): void {
  ensureLoaded()
  const merged = { ...current, ...next }
  if (merged.lod === current.lod && merged.jitter === current.jitter) return
  current = merged
  try {
    window.localStorage.setItem(LOD_KEY, merged.lod ? '1' : '0')
    window.localStorage.setItem(JITTER_KEY, merged.jitter ? '1' : '0')
  } catch {
    // localStorage 不可用（隐私模式）时仅本次会话生效
  }
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** React 绑定：预览偏好（引用稳定，变更才重渲染） */
export function usePreviewPrefs(): PreviewPrefs {
  return useSyncExternalStore(subscribe, getPreviewPrefs, getPreviewPrefs)
}

/** 仅测试使用：重置内存态与加载标记（localStorage 由测试自行清理） */
export function resetPreviewPrefsForTest(): void {
  current = { lod: true, jitter: true }
  loaded = false
  listeners.clear()
}
