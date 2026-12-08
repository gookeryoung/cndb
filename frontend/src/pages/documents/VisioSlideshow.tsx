/** Visio 放映：`Slideshow` 的 PDF 适配层（ADR 0238 D4 / D5 / C6 / C7）.
 *
 * Visio 的「页」= 转出 PDF 的页（D5）—— 不解析 VSDX 内部 `pages/pages.xml`，
 * 因为渲染走的是 LibreOffice 转出的 PDF，自解析会得到与渲染结果不一致的页序。
 *
 * 页面渲染用 PDF 的 `#page=N` 片段标识：浏览器原生阅读器支持它，不需要引入
 * pdf.js（体积预算内，且与阅读态 iframe 同源同实现）。
 */

import { useCallback, useState } from 'react'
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
}

export default function VisioSlideshow({ pdfUrl, count, title, storageKey, onClose }: Props) {
  // 页码由本层持有，Slideshow 只做受控展示 + 边界钳制
  const [index, setIndex] = useState(() => {
    if (!storageKey) return 0
    const saved = Number(window.localStorage.getItem(storageKey))
    return Number.isFinite(saved) ? Math.max(0, Math.trunc(saved)) : 0
  })
  const handlePageChange = useCallback((next: number) => setIndex(next), [])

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
          data-testid="doc-visio-slide-page"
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
      testIdPrefix="doc-visio"
      renderPage={renderPage}
    />
  )
}
