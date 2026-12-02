/** 可选列表行原语（ADR 0213 D3 / D7）—— 选中态 + 键盘行为的唯一实现.
 *
 * 现状是模板三页、流水线、修改申请、文档列表各自手写同款
 * `cn-qc-row cn-qc-row--selectable cn-qc-row--active` + `role/tabIndex/onKeyDown`，
 * 漏写 `preventDefault` / `role` 不会被测试发现。
 *
 * 只负责：选中态 class 拼装、`role` / `tabIndex` / `aria-selected`、Enter/Space 处理、
 * 可选 className 合并。不限制子内容，不依赖 `CnListMeta`，不感知业务类型（D5）。
 */
import { useCallback, type ReactNode } from 'react'

export interface SelectableListRowProps {
  /** 渲染标签：`div`（默认）或 `button`（原生可聚焦，键盘行为交给浏览器） */
  as?: 'div' | 'button'
  /** 选中态：追加 `cn-qc-row--active` */
  active?: boolean
  /** 键盘 / 无障碍角色（列表内一般用 `option`，独立行用 `button`） */
  role?: string
  /** 显式 aria-selected；不传则按 role 决定是否输出 */
  ariaSelected?: boolean
  /** 附加 class（如 `cn-list-item` / `cn-qc-row--draggable`） */
  className?: string
  /** 透传给行的 testId（组件不生成业务 testid） */
  testId?: string
  /** 拖拽等需要透传到行元素的额外属性 */
  draggable?: boolean
  onDragStart?: () => void
  onDragEnd?: () => void
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void
  /** 行内其它属性（如 `data-drag-over`） */
  dataAttrs?: Record<string, string | undefined>
  onClick: () => void
  children: ReactNode
}

export default function SelectableListRow({
  as = 'div',
  active = false,
  role = 'button',
  ariaSelected,
  className,
  testId,
  draggable,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  dataAttrs,
  onClick,
  children,
}: SelectableListRowProps) {
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      // 行内可能嵌着按钮 / 开关：它们的回车与空格只属于自己，不能顺带上抛成「选中本行」
      if (event.target !== event.currentTarget) return
      // 原生 button 已由浏览器把回车 / 空格翻成 click，再补一次就是重复选中
      if (as === 'button') return
      if (event.key === 'Enter' || event.key === ' ') {
        // 空格默认会滚动页面，必须拦下（ADR 0213 D7：键盘行为统一）
        event.preventDefault()
        onClick()
      }
    },
    [onClick, as],
  )

  const classes = ['cn-qc-row']
  if (role === 'button' || role === 'option') classes.push('cn-qc-row--selectable')
  if (active) classes.push('cn-qc-row--active')
  if (className) classes.push(className)

  const selected = ariaSelected ?? (role === 'option' ? active : undefined)

  const classNames = classes.join(' ')

  // 原生 button 自己就是键盘可达的，回车 / 空格由浏览器翻成 click，不再挂 keydown
  if (as === 'button') {
    return (
      <button
        type="button"
        role={role}
        aria-selected={selected}
        data-testid={testId}
        className={classNames}
        onClick={onClick}
        {...dataAttrs}
      >
        {children}
      </button>
    )
  }

  return (
    <div
      role={role}
      tabIndex={0}
      aria-selected={selected}
      data-testid={testId}
      className={classNames}
      draggable={draggable}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      {...dataAttrs}
    >
      {children}
    </div>
  )
}
