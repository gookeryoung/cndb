/**
 * 演示文稿结构化差异面板（ADR 0254 P2）.
 *
 * 只做展示：差异已由 `deckDiff.ts` 算好（纯函数），这里把「页 / 块 / 元信息」
 * 三层变化渲染成可读列表，替掉 JSON 的 unified diff。
 *
 * 无写入口、无导出：这是阅读面。
 */
import { useMemo } from 'react'
import { Empty, Tag, Typography } from 'antd'

import { diffDecks, hasDeckChanges, type BlockChange } from './deckDiff'
import './SlidesDiff.css'

const { Text } = Typography

export interface SlidesDiffProps {
  /** 基准版本正文（deck JSON） */
  baseContent: string | null
  /** 对比版本正文（deck JSON） */
  headContent: string | null
  baseLabel?: string
  headLabel?: string
}

const KIND_LABEL: Record<BlockChange['kind'], string> = {
  added: '新增',
  removed: '删除',
  changed: '修改',
}

const KIND_COLOR: Record<BlockChange['kind'], string> = {
  added: 'green',
  removed: 'red',
  changed: 'blue',
}

function BlockRow({ change }: { change: BlockChange }) {
  return (
    <li className="cn-slides-diff-block" data-testid="slides-diff-block">
      <Tag color={KIND_COLOR[change.kind]} style={{ marginInlineEnd: 6 }}>
        {KIND_LABEL[change.kind]}
      </Tag>
      <Text type="secondary" style={{ fontSize: 12, marginInlineEnd: 6 }}>
        {change.type}
      </Text>
      {change.kind === 'changed' ? (
        <>
          <Text delete type="secondary" className="cn-slides-diff-before">
            {change.before || '（空）'}
          </Text>
          <Text className="cn-slides-diff-after">{change.after || '（空）'}</Text>
        </>
      ) : (
        <Text>{change.kind === 'added' ? change.after : change.before || '（空）'}</Text>
      )}
    </li>
  )
}

export default function SlidesDiff({
  baseContent,
  headContent,
  baseLabel = '基准',
  headLabel = '对比',
}: SlidesDiffProps) {
  const diff = useMemo(() => diffDecks(baseContent, headContent), [baseContent, headContent])

  if (!diff.comparable) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="有一端正文不是合法的演示文稿，无法结构化比对"
        data-testid="slides-diff-incomparable"
      />
    )
  }

  if (!hasDeckChanges(diff)) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="两个版本内容一致"
        data-testid="slides-diff-empty"
      />
    )
  }

  return (
    <div className="cn-slides-diff" data-testid="slides-diff">
      <div className="cn-slides-diff-head">
        <Text type="secondary">
          {baseLabel} → {headLabel}：
          {diff.addedPages > 0 && <Text type="success"> 新增 {diff.addedPages} 页</Text>}
          {diff.removedPages > 0 && <Text type="danger"> 删除 {diff.removedPages} 页</Text>}
          {diff.changedPages > 0 && <Text> 修改 {diff.changedPages} 页</Text>}
        </Text>
      </div>

      {diff.meta.length > 0 && (
        <ul className="cn-slides-diff-meta" data-testid="slides-diff-meta">
          {diff.meta.map((item, index) => (
            <li key={index}>
              <Text type="secondary">{item}</Text>
            </li>
          ))}
        </ul>
      )}

      <ul className="cn-slides-diff-pages">
        {diff.pages.map(page => (
          <li key={`${page.kind}-${page.pageId}`} data-testid="slides-diff-page">
            <div className="cn-slides-diff-page-head">
              <Tag color={KIND_COLOR[page.kind]}>{KIND_LABEL[page.kind]}</Tag>
              <Text strong>{page.title}</Text>
            </div>
            {page.meta.length > 0 && (
              <div className="cn-slides-diff-page-meta">
                {page.meta.map((item, index) => (
                  <Text key={index} type="secondary" style={{ fontSize: 12 }}>
                    {item}
                    {index < page.meta.length - 1 ? '，' : ''}
                  </Text>
                ))}
              </div>
            )}
            {page.blocks.length > 0 && (
              <ul className="cn-slides-diff-blocks">
                {page.blocks.map(change => (
                  <BlockRow key={`${change.kind}-${change.blockId}`} change={change} />
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
