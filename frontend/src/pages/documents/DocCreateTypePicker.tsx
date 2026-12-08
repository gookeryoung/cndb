/** 新建文档的体裁选择器（需求 0241 C1 / C8）—— 列表页与左栏树共用同一个控件.
 *
 * 为什么是卡片而不是 Select：三项都有「能做什么 / 不能做什么」的差异（白板不进双链、
 * 不导出文档格式），下拉一收起就看不见；卡片让差异在选择前就在视线里。
 * 与工作区模块勾选（`ModuleCheckCards`）同范式，不为这一处再发明一种控件。
 */

import { Card, Space, Typography } from 'antd'
import {
  FileTextOutlined as MdIcon, HighlightOutlined as SceneIcon, PartitionOutlined as BpmnIcon,
  BranchesOutlined as MindmapIcon,
} from '@ant-design/icons'

import { DOC_CREATE_TYPES, type DocCreateType } from './docCreateTypes'

const { Text } = Typography

const ICONS: Record<DocCreateType, React.ReactNode> = {
  markdown: <MdIcon />,
  scene: <SceneIcon />,
  bpmn: <BpmnIcon />,
  mindmap: <MindmapIcon />,
}

export interface DocCreateTypePickerProps {
  value: DocCreateType
  onChange: (next: DocCreateType) => void
  disabled?: boolean
}

export default function DocCreateTypePicker({ value, onChange, disabled }: DocCreateTypePickerProps) {
  return (
    <div
      role="radiogroup"
      aria-label="文档类别"
      data-testid="doc-create-type"
      className="cn-doc-create-types"
    >
      {DOC_CREATE_TYPES.map(opt => {
        const active = opt.value === value
        return (
          <Card
            key={opt.value}
            size="small"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            tabIndex={disabled ? -1 : 0}
            data-testid={`doc-create-type-${opt.value}`}
            className={`cn-doc-create-type-card${active ? ' is-active' : ''}${disabled ? ' is-disabled' : ''}`}
            onClick={() => { if (!disabled) onChange(opt.value) }}
            onKeyDown={e => {
              if (disabled) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onChange(opt.value)
              }
            }}
          >
            <Space size={8} align="start">
              <span className="cn-doc-create-type-icon">{ICONS[opt.value]}</span>
              <Space orientation="vertical" size={2}>
                <Text strong>{opt.label}</Text>
                <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>{opt.desc}</Text>
              </Space>
            </Space>
          </Card>
        )
      })}
    </div>
  )
}
