/** PathCrumb — 全站统一的导航路径（面包屑）组件（需求 0202 C1–C3 / C5 / C7）.
 *
 * 为什么抽公用组件：改造前有两套各自演进的面包屑 —— 文档列表页只让根「文档」可点，
 * 编辑器把每级都写成 `<a onClick>` 却没有 `href`（不可聚焦、AT 不认作链接）。
 * 同类应用（GitHub / Confluence / Notion / VS Code / Obsidian）的三条共识是：
 *   ① 每一级都可点，只有当前项是纯文本 + `aria-current="page"`；
 *   ② 每级都是真控件（可 Tab 聚焦、Enter 触发、hover 有底色反馈）；
 *   ③ 溢出时折叠**中间**层、保留首尾（首尾才是导航价值所在）。
 * 本组件把这三条收敛成唯一实现，调用方只提供数据。
 *
 * 不用 antd Breadcrumb 的原因：它把分隔符 / 链接 / 折叠都封在内部，
 * 我们既要「`…` 可点开下拉」又要「hover 联动侧栏树」，叠加 `items` 的
 * ReactNode 化反而更绕；自绘 `<nav><ol>` 语义更直白，也顺手满足无障碍要求。
 */

import { useMemo } from 'react'
import { Dropdown } from 'antd'
import { RightOutlined } from '@ant-design/icons'

/** 一段路径：`href` 用于真链接语义（可新标签打开 / 可聚焦），`onNavigate` 走 SPA 导航 */
export interface PathCrumbItem {
  /** 稳定 key（文档 id / 'root'） */
  key: string
  /** 展示文本 */
  label: string
  /** 真实地址（渲染成 `<a href>`，让 Tab / AT / 中键打开都成立） */
  href?: string
  /** 点击（已被 preventDefault）时的 SPA 导航 */
  onNavigate?: () => void
}

export interface PathCrumbProps {
  /** 完整路径（不含当前项）：根在最前，深层在后 */
  items: PathCrumbItem[]
  /** 当前项文本（最末一段，纯文本 + `aria-current`） */
  current?: string
  /** 移动端折叠更激进：>2 段折叠为「首 + … + 末段」（0167 C3 口径延续） */
  compact?: boolean
  /** 鼠标进入 / 离开某段（用于与侧栏树联动高亮，需求 0202 C7） */
  onHoverItem?: (key: string | null) => void
  /** 测试钩子前缀：列表页 / 编辑器各用一套，避免同页多实例冲突 */
  testId?: string
}

/** 折叠阈值：桌面超过 3 段才折叠（首 + … + 末二段），移动端超过 2 段折叠（首 + … + 末段）。
 *
 * 口径来自同类应用：GitHub 在路径很长时才折叠，保留末两级是因为
 * 「父级」与「当前」才是用户回退 / 平级跳转的实际目标。 */
const DESKTOP_KEEP_TAIL = 2
const COMPACT_KEEP_TAIL = 1

/** 拆出「保留的首段 / 被折叠的中间段 / 保留的末段」。
 *
 * 纯函数，单测直接钉住三条不变式：首尾必留、折叠段只来自中间、段数不足时不折叠。
 */
export function planCrumb(
  items: PathCrumbItem[],
  compact: boolean,
): { head: PathCrumbItem[]; hidden: PathCrumbItem[]; tail: PathCrumbItem[] } {
  const keepTail = compact ? COMPACT_KEEP_TAIL : DESKTOP_KEEP_TAIL
  // 展示段数 = 首 1 + 尾 keepTail（当前项独占一段，不计入 items）。
  // 折叠只在「items 段数 > keepTail」时才产生中间段，否则全展示。
  if (items.length <= keepTail) {
    return { head: items, hidden: [], tail: [] }
  }
  return {
    head: items.slice(0, 1),
    hidden: items.slice(1, items.length - keepTail),
    tail: items.slice(items.length - keepTail),
  }
}

export default function PathCrumb({
  items, current, compact = false, onHoverItem, testId = 'path-crumb',
}: PathCrumbProps) {
  const { head, hidden, tail } = useMemo(() => planCrumb(items, compact), [items, compact])

  const renderLink = (item: PathCrumbItem, index: number) => (
    <li key={item.key} className="cn-path-crumb-seg">
      {index > 0 && <RightOutlined className="cn-path-crumb-sep" aria-hidden />}
      <a
        className="cn-path-crumb-link"
        href={item.href ?? '#'}
        data-testid={`${testId}-item-${item.key}`}
        onMouseEnter={() => onHoverItem?.(item.key)}
        onMouseLeave={() => onHoverItem?.(null)}
        onFocus={() => onHoverItem?.(item.key)}
        onBlur={() => onHoverItem?.(null)}
        onClick={(event) => {
          // 修饰键点击（新标签打开 / 新窗口）交回浏览器，保留真链接语义
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
          event.preventDefault()
          item.onNavigate?.()
        }}
      >
        {item.label}
      </a>
    </li>
  )

  /** 折叠段：`…` 是可点开的下拉，展开被折叠的中间层级（需求 0202 C5） */
  const collapsed = hidden.length > 0 && (
    <li className="cn-path-crumb-seg">
      {head.length > 0 && <RightOutlined className="cn-path-crumb-sep" aria-hidden />}
      <Dropdown
        trigger={['click']}
        menu={{
          items: hidden.map(item => ({ key: item.key, label: item.label })),
          onClick: ({ key }) => {
            const item = hidden.find(candidate => candidate.key === key)
            item?.onNavigate?.()
          },
        }}
      >
        <button
          type="button"
          className="cn-path-crumb-ellipsis"
          aria-label={`展开被折叠的 ${hidden.length} 级路径`}
          data-testid={`${testId}-ellipsis`}
        >
          …
        </button>
      </Dropdown>
    </li>
  )

  return (
    <nav className="cn-path-crumb" aria-label="当前位置" data-testid={testId}>
      <ol className="cn-path-crumb-list">
        {head.map((item, index) => renderLink(item, index))}
        {collapsed}
        {tail.map((item, index) => renderLink(item, head.length + (hidden.length > 0 ? 1 : 0) + index))}
        {current !== undefined && (
          <li className="cn-path-crumb-seg">
            {items.length > 0 && <RightOutlined className="cn-path-crumb-sep" aria-hidden />}
            <span
              className="cn-path-crumb-current"
              aria-current="page"
              data-testid={`${testId}-current`}
              onMouseEnter={() => onHoverItem?.(null)}
            >
              {current}
            </span>
          </li>
        )}
      </ol>
    </nav>
  )
}
