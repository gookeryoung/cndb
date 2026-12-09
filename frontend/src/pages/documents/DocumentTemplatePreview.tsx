/** 新建文档弹窗的模板预览（需求 0252 C4）.
 *
 * 为什么单独成文件并整体懒加载（H31）：三类预览各自带重型依赖——
 * `MarkdownPreview` → react-markdown 依赖链，`BpmnViewer` → bpmn-js。
 * 它们都不能进文档列表的常驻 chunk；弹窗只渲染外壳与「加载中」，按需再取。
 *
 * 白板预览走 `sceneSvgDataUrl`（纯函数 + `<img>`）：只读态不需要交互引擎，
 * 与模板页（ADR 0203 P2a）同一渲染器，模板正文不执行脚本。
 */

import { lazy, Suspense, useMemo } from 'react'
import { Empty, Spin } from 'antd'

import { sceneSvgDataUrl } from './scene/sceneSvg'

const MarkdownPreview = lazy(() => import('@/components/Document/MarkdownPreview'))
const BpmnViewer = lazy(() => import('./bpmn/BpmnViewer'))
/* 演示文稿预览（ADR 0254 C5）：只取渲染器，不拉编辑 chunk */
const SlidesPreview = lazy(() => import('./slides/SlidesPreview'))

export interface DocumentTemplatePreviewProps {
  /** 模板名（下载 / 无障碍文案用） */
  name: string
  /** 模板体裁：决定用哪个渲染器 */
  contentType: 'markdown' | 'scene' | 'bpmn' | 'slides'
  /** 模板正文（Markdown / 场景 JSON / BPMN XML） */
  content: string
  /** 工作区 ID：Markdown 预览里的 `{{table:…}}` / 图表块需要 */
  workspaceId: number
}

function Loading() {
  return (
    <div className="cn-dcn-preview-loading">
      <Spin size="small" />
    </div>
  )
}

export default function DocumentTemplatePreview({
  name, contentType, content, workspaceId,
}: DocumentTemplatePreviewProps) {
  // 白板预览是纯函数 → 只随正文变化重算；宽 760 足够弹窗内看清结构
  const sceneUrl = useMemo(
    () => (contentType === 'scene'
      ? sceneSvgDataUrl(content, { width: 760, background: 'transparent' })
      : null),
    [contentType, content],
  )

  if (contentType === 'markdown') {
    if (!content.trim()) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="模板正文为空" />
    return (
      <Suspense fallback={<Loading />}>
        <div className="cn-dcn-preview-md">
          <MarkdownPreview content={content} workspaceId={workspaceId} />
        </div>
      </Suspense>
    )
  }

  if (contentType === 'scene') {
    if (!sceneUrl) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无法解析场景正文" />
    return (
      <div className="cn-dcn-preview-scene">
        <img src={sceneUrl} alt={`${name} 预览`} />
      </div>
    )
  }

  if (contentType === 'slides') {
    return (
      <Suspense fallback={<Loading />}>
        <div className="cn-dcn-preview-slides">
          <SlidesPreview content={content} title={name} />
        </div>
      </Suspense>
    )
  }

  return (
    <Suspense fallback={<Loading />}>
      <div className="cn-dcn-preview-bpmn">
        <BpmnViewer content={content} title={name} allowDownload={false} testIdPrefix="doc-create-bpmn-preview" />
      </div>
    </Suspense>
  )
}
