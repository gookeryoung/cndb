/** Visio 放映：`PdfSlideshow` 的薄包装（ADR 0238 D4 / D5，ADR 0240 D2 收敛）.
 *
 * Visio 的「页」= 转出 PDF 的页（D5）—— 不解析 VSDX 内部 `pages/pages.xml`，
 * 因为渲染走的是 LibreOffice 转出的 PDF，自解析会得到与渲染结果不一致的页序。
 *
 * 渲染实现（`#page=N` 片段、页码持有、空态）已抽到 `PdfSlideshow`，与 PPTX 放映共用
 * 一份（ADR 0240 D2）。本文件只保留「Visio 用它」这一个事实与既有 testid。
 */

import PdfSlideshow from './PdfSlideshow'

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
  return (
    <PdfSlideshow
      pdfUrl={pdfUrl}
      count={count}
      title={title}
      storageKey={storageKey}
      onClose={onClose}
      testIdPrefix="doc-visio"
    />
  )
}
