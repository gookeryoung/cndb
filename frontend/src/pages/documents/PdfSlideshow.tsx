/** 放映的 PDF 适配层（ADR 0240 D2 / ADR 0238 D4）.
 *
 * 为什么需要它：PPTX 放映此前固定把原件交给 `pptx-preview` 全量解析，即使服务端
 * 已把同一份文档转成了 PDF（ADR 0129 的衍生件）—— 于是「每次放映都要等很久」。
 * 这条适配层让 PPTX 与 Visio 共用同一个「按页渲染 PDF」的实现（D2 / D4），
 * 客户端引擎退回为 PDF 不可用时的回退路径。
 *
 * 页面渲染用 PDF 的 `#page=N` 片段标识：浏览器原生阅读器支持它，不需要引入
 * pdf.js（体积预算内，且与阅读态 iframe 同源同实现）。
 */

import { useCallback, useEffect, useState } from 'react'
import { Empty } from 'antd'
import Slideshow from './Slideshow'

interface Props {
  /** 转出 PDF 的对象 URL（blob:） */
  pdfUrl: string
  /** 总页数；0 表示还没拿到（仍在转换） */
  count: number
  title: string
  /** 页码记忆键 */
  storageKey?: string
  onClose: () => void
  /** testid 前缀：PPTX 传 `doc-pptx-pdf`，Visio 保持 `doc-visio`（既有断言零改动） */
  testIdPrefix?: string
  /** 放映页自身的 testid；缺省 `${testIdPrefix}-slide-page` */
  pageTestId?: string
}

export default function PdfSlideshow({
  pdfUrl,
  count,
  title,
  storageKey,
  onClose,
  testIdPrefix = 'doc-visio',
  pageTestId,
}: Props) {
  // 页码由本层持有，Slideshow 只做受控展示 + 边界钳制
  const [index, setIndex] = useState(() => {
    if (!storageKey) return 0
    const saved = Number(window.localStorage.getItem(storageKey))
    return Number.isFinite(saved) ? Math.max(0, Math.trunc(saved)) : 0
  })
  const handlePageChange = useCallback((next: number) => setIndex(next), [])

  // 恢复的页码可能越界（总页数在初始 state 时还未知：页数来自后端，且转出后可能变少）：
  // 拿到 count 后钳制一次，避免显示「99 / 3」这类不可能状态。
  useEffect(() => {
    if (count <= 0) return
    setIndex(previous => Math.min(previous, count - 1))
  }, [count])

  // 不用 useMemo 包：这里返回的是渲染函数不是组件，包起来只会触发
  // react/display-name（返回函数被当成匿名组件）。闭包本身很轻。
  const renderPage = (page: number) => {
    if (count <= 0) {
      return (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<span style={{ color: '#fff' }}>正在准备放映…</span>}
        />
      )
    }
    return (
      <iframe
        // key 让页号变化时重建 iframe —— 只改 src 的 #page 片段，部分浏览器不重载
        key={`page-${page}`}
        title={`${title} 第 ${page + 1} 页`}
        src={`${pdfUrl}#page=${page + 1}&view=Fit&toolbar=0`}
        data-testid={pageTestId ?? `${testIdPrefix}-slide-page`}
        style={{
          width: 'min(92vw, 1600px)',
          height: 'min(84vh, 1000px)',
          border: 'none',
          background: '#fff',
        }}
      />
    )
  }

  return (
    <Slideshow
      title={title}
      count={count}
      index={index}
      onPageChange={handlePageChange}
      onClose={onClose}
      storageKey={storageKey}
      testIdPrefix={testIdPrefix}
      renderPage={renderPage}
    />
  )
}
