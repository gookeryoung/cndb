/**
 * 画布控制簇（ADR 0230 P0 / D17）——编辑态与只读态共用的**表现层原语**。
 *
 * 与「文档知识图谱」(`DocumentGraphPage.tsx` 的 `.cn-graph-controls`) 同一套语言：
 * 画布右下角、竖排右对齐、**按类别分 3 行**，帧不占用页头与文档工具条
 * （ADR 0230 D9 / D17，沿用需求 0228 C9 / 0189 C5）。
 *
 * 三个刻意的设计：
 * 1. **不持有引擎引用**：动作与可用态全部由 props 传入。同一套原语同时服务
 *    `Modeler`（可编辑）与 `NavigatedViewer`（只读），也不会把 bpmn-js 类型拖进宿主。
 * 2. **图标优先 + tooltip 说明**：与知识图谱一致——按钮是图标，语义写成 tooltip 与
 *    `aria-label`。中文文字按钮在窄屏会把控制簇撑成两行。
 * 3. **行数是有预算的**：编辑器最多 3 行（编辑 / 布局 / 视图）。每加一个控件先问
 *    「能不能并进已有行、能不能删」，否则控制簇会盖住画布（D17）。
 */
import type { ReactNode } from 'react'
import { Button, Popover, Space, Tooltip } from 'antd'

import './CanvasControls.css'

export interface CanvasControlButton {
  /** 稳定 testid 后缀（`${testIdPrefix}-${key}`） */
  key: string
  /** tooltip 文案；也作为无障碍名称（图标按钮没有可见文字） */
  label: string
  icon?: ReactNode
  onClick: () => void
  /** 不可用：disabled + tooltip 说明原因（ADR 0230 I4，禁止静默失败） */
  disabled?: boolean
  /** 按下态（网格吸附等开关类控件），与知识图谱的 `type="primary"` 同义 */
  pressed?: boolean
  testIdPrefix?: string
  /** 行内读数（缩放百分比）：渲染在按钮之间，等宽数字（同知识图谱口径） */
  readout?: ReactNode
  /**
   * 点击展开的浮层（字号这类「一格按钮 + 面板」的控件）：
   * 内容放浮层里，**不新增行**（D17 行数预算）。
   */
  popover?: { title: string; content: ReactNode }
}

export interface CanvasControlsProps {
  /** 控制簇整体的 testid */
  testId: string
  /**
   * 行：一行一组，组间自动留空。**行数即控制簇高度**，编辑器固定 3 行（D17）：
   * 编辑 / 布局 / 视图。只读态只有 1 行（视图）。
   */
  groups: CanvasControlButton[][]
}

/** 单个控件：图标按钮 + tooltip（tooltip 同时承担「为什么不可用」的说明） */
function ControlButton({ control }: { control: CanvasControlButton }) {
  const testId = `${control.testIdPrefix ?? ''}${control.key}`
  // 读数项：不是按钮，只占一行里的一格（缩放的 − 42% + 结构）
  if (control.readout !== undefined) {
    // 读数不是按钮（同知识图谱的 `graph-zoom-pct` 口径）：不包 Button、不触发 onClick，
    // testid 由 key 直接派生（不追加后缀，避免 `zoom-readout-readout` 这种双尾巴）。
    return (
      <span className="cn-canvas-controls-readout" data-testid={testId}>
        {control.readout}
      </span>
    )
  }
  const button = (
    <Button
      size="small"
      icon={control.icon}
      // 与知识图谱的开关语义一致：按下态用 primary，普通态用 default
      type={control.pressed ? 'primary' : 'default'}
      aria-label={control.label}
      aria-pressed={control.pressed === undefined ? undefined : control.pressed}
      disabled={control.disabled}
      onClick={control.popover ? undefined : control.onClick}
      data-testid={testId}
    />
  )
  // 浮层控件：按钮开面板，所以 tooltip 让位给 Popover 标题（避免两层浮层打架）
  if (control.popover) {
    return (
      <Popover
        title={control.popover.title}
        content={control.popover.content}
        trigger="click"
        placement="topRight"
        destroyOnHidden
      >
        {button}
      </Popover>
    )
  }
  return <Tooltip title={control.label}>{button}</Tooltip>
}

export default function CanvasControls({ testId, groups }: CanvasControlsProps) {
  return (
    <div className="cn-canvas-controls" data-testid={testId}>
      {groups.map((group, index) => (
        // 行的 key 用下标：控件集合本身就是类别语义（编辑 / 布局 / 视图），
        // 没有稳定业务 id 可用。
        <Space.Compact size="small" className="cn-canvas-controls-group" key={index}>
          {group.map(control => (
            <ControlButton key={control.key} control={control} />
          ))}
        </Space.Compact>
      ))}
    </div>
  )
}
