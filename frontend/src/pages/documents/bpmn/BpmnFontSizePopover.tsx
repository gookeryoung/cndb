/**
 * 流程图字号面板（ADR 0251 P2）——`Aa` 控件 Popover 的内容.
 *
 * 拆成独立组件的原因：控制簇（`CanvasControls`）只提供「一格按钮 + 浮层」，
 * 面板自己有四块状态（文档值 / 选中数 / 选中值 / 混合态），塞进宿主会让
 * `BpmnEditor`（已 800 行）继续膨胀。
 *
 * 口径（ADR 0251 C2 / C9 / C10）：
 * - 文档级字号在这里改；元素级只能「把当前文档字号应用到选中」或「清除」，
 *   不做逐元素 stepper（多选时无法给出一个值，UI 会自相矛盾）。
 * - 未选中时批量动作 `disabled`，并用一句说明讲清原因（I4：不静默失败）。
 * - 只读态不渲染本面板（由宿主决定是否挂控件）。
 */
import { Button, Divider, InputNumber, Space, Typography } from 'antd'

import { LABEL_FONT_UI_MAX, LABEL_FONT_UI_MIN } from './bpmnLabelFont'

const { Text } = Typography

export interface BpmnFontSizePanelProps {
  /** 文档级字号（缺省 14） */
  documentSize: number
  onDocumentSizeChange: (size: number) => void
  /** 当前选中元素数（0 = 只能改文档级） */
  selectionCount: number
  /** 选中集的元素级字号：`null` = 都跟随文档级；`'mixed'` = 不一致 */
  selectionSize: number | 'mixed' | null
  onApplyToSelection: () => void
  onClearSelection: () => void
}

/** 选中集读数的一句话说明 */
function selectionHint(count: number, size: number | 'mixed' | null): string {
  if (count === 0) return '先选中元素，再把它设成指定字号'
  if (size === 'mixed') return `已选 ${count} 个，字号不一致`
  if (size === null) return `已选 ${count} 个：跟随文档字号`
  return `已选 ${count} 个：${size}px`
}

export default function BpmnFontSizePanel({
  documentSize,
  onDocumentSizeChange,
  selectionCount,
  selectionSize,
  onApplyToSelection,
  onClearSelection,
}: BpmnFontSizePanelProps) {
  const noSelection = selectionCount === 0
  return (
    <Space orientation="vertical" size={8} style={{ width: 208 }} data-testid="bpmn-font-panel">
      <Text strong>文档字号</Text>
      <InputNumber
        size="small"
        min={LABEL_FONT_UI_MIN}
        max={LABEL_FONT_UI_MAX}
        step={1}
        precision={0}
        value={documentSize}
        onChange={value => {
          if (typeof value === 'number') onDocumentSizeChange(value)
        }}
        data-testid="bpmn-font-doc-size"
        style={{ width: '100%' }}
        aria-label="文档字号（像素）"
      />
      <Text type="secondary" style={{ fontSize: 12 }}>
        作用于全部标签；只改文字，不改节点大小
      </Text>
      <Divider style={{ margin: '4px 0' }} />
      <Space.Compact size="small">
        <Button
          size="small"
          disabled={noSelection}
          onClick={onApplyToSelection}
          data-testid="bpmn-font-apply-selection"
        >
          应用到选中
        </Button>
        <Button
          size="small"
          disabled={noSelection}
          onClick={onClearSelection}
          data-testid="bpmn-font-clear-selection"
        >
          清除
        </Button>
      </Space.Compact>
      <Text type="secondary" style={{ fontSize: 12 }} data-testid="bpmn-font-selection-hint">
        {selectionHint(selectionCount, selectionSize)}
      </Text>
    </Space>
  )
}
