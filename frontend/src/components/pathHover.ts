/** 导航路径悬停联动（需求 0202 C7）.
 *
 * 场景：鼠标移到面包屑某一级时，侧栏文档树里对应的节点要一起高亮（GitHub 的
 * path ↔ tree 联动）。问题在组件层级 —— 面包屑在 `DocumentsPage`（Outlet 内），
 * 侧栏树在 `MainLayout`（Outlet 外），两者是父子之上的兄弟关系，无法用 props 传递。
 *
 * 所以用一个模块级 store：面包屑写「当前悬停的 key」，侧栏树订阅。
 * 与 `designVisibility` 同一范式（`useSyncExternalStore` + 冻结快照），
 * 不做持久化 —— 悬停是纯瞬时交互态。
 */

import { useSyncExternalStore } from 'react'

type Listener = () => void
const listeners = new Set<Listener>()
let hoveredKey: string | null = null

function emit() {
  for (const listener of listeners) listener()
}

/** 取当前悬停的路径 key（无则 null） */
export function getHoveredPathKey(): string | null {
  return hoveredKey
}

/** 设置悬停的路径 key；相同值不通知（避免无谓重渲染） */
export function setHoveredPathKey(key: string | null) {
  if (hoveredKey === key) return
  hoveredKey = key
  emit()
}

/** 清除悬停（仅供测试 / 卸载时复位） */
export function clearHoveredPathKey() {
  setHoveredPathKey(null)
}

/** 订阅悬停变更（返回退订函数，导出供测试数通知次数） */
export function subscribeHoveredPathKey(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** React 绑定：当前悬停的路径 key */
export function useHoveredPathKey(): string | null {
  return useSyncExternalStore(subscribeHoveredPathKey, getHoveredPathKey, () => null)
}
