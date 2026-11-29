/** 设计预览偏好（需求 0194 C1 / 0195 C2）：LOD 兜底开关.
 *
 * **0195 换内核后默认全精度**：manifold 的拓扑布尔在全精度 fn=64 下已快于旧的
 * LOD 路径（实测行星减速器 62 ms vs 145 ms），封顶只会损失精度。因此 `lod` 从
 * 「默认开」降级为**兜底开关、默认关**，只在低端设备 / 超大模型时手动打开。
 *
 * 0194 的「共面自愈微偏移」开关已删除：manifold 不需要用偏差换稳定
 * （4 个同轴同高圆柱 union 3.3 ms 正常出几何），保留该开关只会误导。
 *
 * 存 localStorage（I5：用户偏好只存本地，不进后端 / 备份）。模块级 store +
 * `useSyncExternalStore`，与 `designVisibility` 同范式：视口与工具栏共享同一份状态。
 */

import { useSyncExternalStore } from 'react'

/** 预览 LOD 兜底开关键（`'1'` = 开，其余 / 缺省 = 关） */
export const LOD_KEY = 'cn-design-preview-lod'

export interface PreviewPrefs {
  /** 预览 LOD 封顶（0195 起默认 false = 全精度） */
  lod: boolean
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw == null) return fallback
    return raw === '1'
  } catch {
    return fallback
  }
}

let current: PreviewPrefs = { lod: false }
let loaded = false

function ensureLoaded() {
  if (loaded) return
  loaded = true
  current = { lod: readFlag(LOD_KEY, false) }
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
  if (merged.lod === current.lod) return
  current = merged
  try {
    window.localStorage.setItem(LOD_KEY, merged.lod ? '1' : '0')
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
  current = { lod: false }
  loaded = false
  listeners.clear()
}
