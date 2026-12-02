/** 模板清单行原语（ADR 0213 D3）—— `SelectableListRow` + `CnListMeta` 的模板组合.
 *
 * 三页的模板行结构一致：选中态行壳 + 图标 + 名称（选中加粗）+ 标签 + 描述。
 * 组件不负责选中状态本身，只根据 `active` 渲染（D1）。
 */

import { Typography } from 'antd'
import type { ReactNode } from 'react'

import CnListMeta from '@/components/CnListMeta'
import SelectableListRow from '@/components/SelectableListRow'

const { Text } = Typography
export interface TemplateRowProps {
  active?: boolean
  /** 行首图标 */
  icon?: ReactNode
  title: ReactNode
  /** 标题行尾的标签（内置 / 自定义 / 默认等） */
  tags?: ReactNode
  description?: ReactNode
  testId?: string
  /** 附加 class（如 `cn-qc-row--draggable`） */
  className?: string
  /** 拖拽排序等行级状态透传（如 `data-drag-over`） */
  dataAttrs?: Record<string, string | undefined>
  draggable?: boolean
  onDragStart?: () => void
  onDragEnd?: () => void
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void
  /** 行首拖拽抓手等额外节点（渲染在 `cn-list-meta` 之前） */
  prefix?: ReactNode
  onClick: () => void
}

export default function TemplateRow({
  active = false,
  icon,
  title,
  tags,
  description,
  testId,
  className,
  dataAttrs,
  draggable,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  prefix,
  onClick,
}: TemplateRowProps) {
  return (
    <SelectableListRow
      active={active}
      testId={testId}
      className={className}
      dataAttrs={dataAttrs}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onClick={onClick}
    >
      {prefix}
      <CnListMeta
        avatar={icon}
        title={
          <span className="cn-doc-tpl-row-title">
            <Text strong={active}>{title}</Text>
            {tags}
          </span>
        }
        description={description}
      />
    </SelectableListRow>
  )
}
