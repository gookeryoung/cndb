/** 页面壳页头原语（ADR 0213 D2）—— 图标 + 标题 + 副标题 + 操作区的唯一实现.
 *
 * 现状是每个页面各自手写一份 `<header class="cn-page-head">`（约 96 处），
 * 结构靠复制，新增页面继续复制。这里只抽**表现层**：
 * 不承载数据查询、权限判断或路由，也不生成业务 testid（D5 / D6）。
 *
 * 特殊页头（返回按钮、Tab、自定义布局）暂不纳入，仍手写。
 */

import type { ReactNode } from 'react'

export interface PageHeadProps {
  /** 标题前的主色小图标；不传则不渲染图标位 */
  icon?: ReactNode
  /** 主标题（渲染为 `h1.cn-page-head-title`） */
  title: ReactNode
  /** 副标题（可含多个片段，渲染在 `.cn-page-head-sub` 内） */
  subtitle?: ReactNode
  /** 长描述等单行收敛文本：渲染为 `.cn-page-head-meta`（超长省略、title 悬停） */
  meta?: ReactNode
  /** `.cn-page-head-meta` 的 testId / 悬停标题（`meta` 需包成 span 时用它，避免再嵌一层同名 class） */
  metaTestId?: string
  metaTitle?: string
  /** 右侧操作区；不传则不渲染 `.cn-page-head-actions` */
  actions?: ReactNode
  /** `.cn-page-head-actions` 的 testId */
  actionsTestId?: string
  /** 透传给 `<header>` 的 testId（组件不生成业务 testid） */
  testId?: string
}

export default function PageHead({
  icon, title, subtitle, meta, metaTestId, metaTitle, actions, actionsTestId, testId,
}: PageHeadProps) {
  const hasSub = subtitle != null || meta != null
  return (
    <header className="cn-page-head" data-testid={testId}>
      <div className="cn-page-head-main">
        {icon != null ? (
          <span className="cn-page-head-icon" aria-hidden>
            {icon}
          </span>
        ) : null}
        <div className="cn-page-head-text">
          <h1 className="cn-page-head-title">{title}</h1>
          {hasSub ? (
            <div className="cn-page-head-sub">
              {subtitle}
              {meta != null ? (
                <span className="cn-page-head-meta" data-testid={metaTestId} title={metaTitle}>
                  {meta}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {actions != null ? (
        <div className="cn-page-head-actions" data-testid={actionsTestId}>
          {actions}
        </div>
      ) : null}
    </header>
  )
}
