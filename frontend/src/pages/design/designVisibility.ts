/** 装配结构树显隐状态（需求 0193 C1 / C3 / C4）
 *
 * 结构树勾选（侧栏 DesignStructureNav）与视口显隐（DesignEditorPage / PreviewCanvas）
 * 是两个独立组件（侧栏在 MainLayout，视口在编辑器页），显隐状态必须单一来源，
 * 否则两处勾选会漂移（0193 C3）。这里用「模块级 store + useSyncExternalStore」实现：
 * - key = 设计 id（字符串）：切产品各自独立；刷新即重置为全显（C4 口径）；
 * - 值 = 被取消勾选的大纲树 key 集合（Set<string>，冻结快照，变更时整体替换）；
 * - 订阅粒度按 designId：只通知正在看该设计的组件。
 * 刻意不用 localStorage：显隐是画布会话态，不是用户偏好（0193 C4 明确刷新重置）。
 */

import { useSyncExternalStore } from 'react'

/** designId（字符串）→ 取消勾选的树 key 集合 */
const hiddenByDesign = new Map<string, ReadonlySet<string>>()

type Listener = () => void
const listeners = new Map<string, Set<Listener>>()

function emit(designId: string) {
  for (const listener of listeners.get(designId) ?? []) listener()
}

/** 取当前取消勾选集合（无记录 = 全勾 = 全显示）；返回冻结快照，引用稳定 */
export function getHiddenKeys(designId: number | string): ReadonlySet<string> {
  return hiddenByDesign.get(String(designId)) ?? EMPTY
}

const EMPTY: ReadonlySet<string> = new Set()

/** 整体替换某设计的取消勾选集合（传空集合 = 全部显示，C4） */
export function setHiddenKeys(designId: number | string, keys: ReadonlySet<string>) {
  const id = String(designId)
  if (keys.size === 0) hiddenByDesign.delete(id)
  else hiddenByDesign.set(id, new Set(keys))
  emit(id)
}

/** 切换一个 key：勾上 = 从隐藏集合移除，取消勾 = 加入 */
export function toggleHiddenKey(designId: number | string, key: string, hidden: boolean) {
  setKeysHidden(designId, [key], hidden)
}

/** 批量设置一组 key 的隐藏态，**只提交一次**（需求 0193 修复）。
 *
 * 父节点取消勾选要把整棵子树级联下推。旧实现逐个 key 调 `toggleHiddenKey`，
 * 每个 key 都 `emit` 一次，订阅方（编辑器页 → 视口）就跟着重算隐藏下标并重建场景，
 * 大装配（数百节点）一次取消勾选 = 几百次全量网格重建，主线程卡死到「转不过来」。
 * 这里先在本地集合上汇总再一次性提交：一次 emit、一次重建。
 * 无变化时不 emit（避免「已全勾再点全勾」的无谓重建）。
 */
export function setKeysHidden(
  designId: number | string,
  keys: Iterable<string>,
  hidden: boolean,
) {
  const id = String(designId)
  const current = hiddenByDesign.get(id) ?? EMPTY
  const next = new Set(current)
  let changed = false
  for (const key of keys) {
    if (hidden) {
      if (!next.has(key)) {
        next.add(key)
        changed = true
      }
    } else if (next.delete(key)) {
      changed = true
    }
  }
  if (changed) setHiddenKeys(id, next)
}

/** 树 key 的祖先链（不含自身），由近及远：`a-b-c` → [`a-b`, `a`]。
 * `design-<id>` 两段是最小前缀（设计根），不再往上。
 * 按 `-` 分段比较而不是字符串前缀，避免 `design-1-1` 误判为 `design-1-10` 的祖先。 */
export function ancestorKeys(key: string): string[] {
  const parts = key.split('-')
  const result: string[] = []
  for (let end = parts.length - 1; end >= 2; end -= 1) result.push(parts.slice(0, end).join('-'))
  return result
}

/** 判断 candidate 是否为 key 的后代（严格，不含相等） */
export function isDescendantKey(candidate: string, key: string): boolean {
  return candidate.startsWith(`${key}-`)
}

/** 应用一次勾选变更，并维持**最小 key 集**不变式（需求 0193 勾选切换修复）。
 *
 * 隐藏集合的语义是「用户显式取消勾选的层级」，因此一次变更要做三件事：
 * 1. **取消勾选**（`hidden=true`）：加入该 key，并移除它已有的**后代 key**——
 *    后代被祖先覆盖，留着不但无意义，还会在「单独勾回某个后代」时压制勾选；
 * 2. **勾选**（`hidden=false`）：移除该 key，移除它所有**祖先 key**，并移除它所有
 *    **后代 key**。前者是「子件可见 + 父级隐藏」自相矛盾（勾上子件必须以撤销祖先隐藏
 *    为前提）；后者对应**半选态**——`checkStrictly` 下 antd 对半选节点回送的永远是
 *    `checked = true`（不会送 `false`），若只移除自身，`{父级}` 之外的「子树里被单独
 *    取消勾选的后代 key」原封不动，父级仍然半选、视口里那部分零件也仍然隐藏 =
 *    「取消勾选后再勾选结构，结构没更新」（需求 0193 P4 修复）；
 * 3. 只在集合**真的变化**时提交（一次 emit，避免无谓的视口重建）。
 *
 * 两条分支都让「被操作 key 的整棵子树」与操作结果一致：取消 = 子树全隐藏（只记父级），
 * 勾选 = 子树全显示（父级与后代 key 全清）。
 */
export function applyVisibilityChange(
  designId: number | string,
  key: string,
  hidden: boolean,
) {
  const id = String(designId)
  const current = hiddenByDesign.get(id) ?? EMPTY
  const next = new Set(current)
  let changed = false
  if (hidden) {
    for (const existing of current) {
      if (isDescendantKey(existing, key) && next.delete(existing)) changed = true
    }
    if (!next.has(key)) {
      next.add(key)
      changed = true
    }
  } else {
    for (const ancestor of ancestorKeys(key)) {
      if (next.delete(ancestor)) changed = true
    }
    for (const existing of current) {
      if (isDescendantKey(existing, key) && next.delete(existing)) changed = true
    }
    if (next.delete(key)) changed = true
  }
  if (changed) setHiddenKeys(id, next)
}

/** 把一组 key 归约成**最小 key 集**：丢弃所有「祖先已在集合中」的 key。
 *
 * `applyVisibilityChange` 已保证新写入的集合是最小集；这里是**读侧防御**：
 * 历史会话 / 其他入口可能留下级联冗余 key（如同时有 `chassis` 与 `chassis/box`），
 * 归约后判定口径与侧栏「单独勾回子件」一致（需求 0193 勾选切换修复）。
 */
export function minimizeHiddenKeys(keys: Iterable<string>): ReadonlySet<string> {
  const all = new Set(keys)
  const result = new Set<string>()
  for (const key of all) {
    if (ancestorKeys(key).some(ancestor => all.has(ancestor))) continue
    result.add(key)
  }
  return result
}

/** 清空某设计的隐藏集合（「全部显示」C4） */
export function clearHiddenKeys(designId: number | string) {
  setHiddenKeys(designId, EMPTY)
}

/** 订阅某设计的显隐变更（返回退订函数）。
 * 导出供 React 绑定与测试用：测试靠它数「一次操作通知了几次」——
 * 级联下推必须只通知一次（需求 0193 卡死修复）。 */
export function subscribeHiddenKeys(designId: number | string, listener: Listener): () => void {
  return subscribe(String(designId), listener)
}

function subscribe(designId: string, listener: Listener): () => void {
  let set = listeners.get(designId)
  if (!set) {
    set = new Set()
    listeners.set(designId, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set?.size === 0) listeners.delete(designId)
  }
}

/** React 绑定：某设计的取消勾选集合（引用稳定，变更才重渲染） */
export function useDesignHiddenKeys(designId: number | string | undefined): ReadonlySet<string> {
  return useSyncExternalStore(
    designId === undefined ? () => () => {} : listener => subscribe(String(designId), listener),
    () => (designId === undefined ? EMPTY : getHiddenKeys(designId)),
    () => EMPTY,
  )
}
