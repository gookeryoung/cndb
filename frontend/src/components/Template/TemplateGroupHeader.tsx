/** 模板清单分组头原语（ADR 0213 D2 / D7）—— 折叠箭头 + 计数 + `aria-expanded` 的唯一实现.
 *
 * 现状是三页各写一份 `.cn-doc-tpl-group`：内容模板走 `groupHeader()` 工厂，
 * 导出 / 白板模板各内联两个按钮。折叠状态由调用方持有，组件无内部状态（D1）。
 */

import { DownOutlined, RightOutlined } from '@ant-design/icons'

export interface TemplateGroupHeaderProps {
  /** 分组名（内置 / 自定义 / 分类名） */
  label: string
  /** 组内条目数（显示在右侧） */
  count: number
  /** 当前是否折叠（true 时箭头向右、`aria-expanded=false`） */
  collapsed: boolean
  onToggle: () => void
  testId?: string
}

export default function TemplateGroupHeader({
  label,
  count,
  collapsed,
  onToggle,
  testId,
}: TemplateGroupHeaderProps) {
  return (
    <button
      type="button"
      className="cn-doc-tpl-group"
      aria-expanded={!collapsed}
      data-testid={testId}
      onClick={onToggle}
    >
      <span className="cn-doc-tpl-group-title">
        {collapsed ? <RightOutlined /> : <DownOutlined />}
        {label}
      </span>
      <span>{count}</span>
    </button>
  )
}
