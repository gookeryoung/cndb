/** 模板双栏布局原语（ADR 0213 D4）—— 固定 `320px + 1fr` 的唯一实现.
 *
 * 内容模板页原先用内联 `flex: 1 1 260px` / `flex: 2 1 480px`，导出与白板模板用
 * `.cn-doc-tpl-split` 的 `320px + 1fr`，同类页面左栏宽度不一致。这里统一到既有
 * class（样式仍在 index.css，组件不写内联视觉 —— D6）。
 *
 * 只负责左右两槽的摆放，不感知业务类型（D5）。
 */

import type { ReactNode } from 'react'

export interface TemplateSplitProps {
  /** 左栏（模板清单） */
  sidebar: ReactNode
  /** 右栏（详情 / 配置 / 预览） */
  detail: ReactNode
  testId?: string
}

export default function TemplateSplit({ sidebar, detail, testId }: TemplateSplitProps) {
  return (
    <div className="cn-doc-tpl-split" data-testid={testId}>
      {/* minWidth: 0 让网格子项可以收缩；内含长文本时不撑破 320px 轨道 */}
      <div style={{ minWidth: 0 }}>{sidebar}</div>
      <div style={{ minWidth: 0 }}>{detail}</div>
    </div>
  )
}
