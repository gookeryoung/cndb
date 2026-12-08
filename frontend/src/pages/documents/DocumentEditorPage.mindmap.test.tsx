/**
 * 思维导图结构化编辑面板接入（ADR 0243 P1）
 *
 * 断言三件事：
 * 1) 正文**含可解析 mindmap 围栏**时，顶栏出现开关且面板渲染；
 * 2) 正文不含（或结构非法）时，开关与面板都不出现（不给无关文档加无用按钮）；
 * 3) 面板里改节点 → 编辑器正文随之变化（正文是唯一真相）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { mockDocuments, server } from '@/test/msw'
import { EDITOR_MOUNT_TIMEOUT, renderEditor, resetResponsiveState } from './documentEditorHarness'

vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => ({ deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true, width: 1280, height: 800 }) }
})
vi.mock('./PptxPreview', () => ({ default: ({ title }: { title: string }) => <div data-testid="pptx-preview-stub">{title}</div> }))
vi.mock('./PptxSlideshow', () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="pptx-slideshow-stub"><button type="button" onClick={onClose}>退出放映</button></div>
  ),
}))

const MINDMAP_CONTENT = `# 规划

\`\`\`mermaid
mindmap
  root((规划))
    分支一
      子项
    分支二
\`\`\`
`

/** 把内容接口切成指定正文 */
function serveContent(content: string) {
  server.use(
    http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
      HttpResponse.json({ ...mockDocuments[1], content, content_type: 'markdown' })),
  )
}

describe('思维导图面板接入（ADR 0243）', () => {
  beforeEach(() => {
    resetResponsiveState()
  })

  it('正文含可解析 mindmap 围栏时出现开关与面板', async () => {
    serveContent(MINDMAP_CONTENT)
    renderEditor()

    // 编辑区挂载后才渲染侧栏
    await screen.findByTestId('doc-page', undefined, { timeout: EDITOR_MOUNT_TIMEOUT })
    expect(await screen.findByTestId('doc-mindmap-toggle')).toBeInTheDocument()
    expect(await screen.findByTestId('mindmap-panel')).toBeInTheDocument()
    expect(screen.getByTestId('mindmap-text-0')).toHaveTextContent('规划')
  })

  it('普通 Markdown 文档不出现开关与面板（C1：不给无关文档加按钮）', async () => {
    serveContent('# 需求说明\n\n正文段落。\n')
    renderEditor()

    await screen.findByTestId('doc-page', undefined, { timeout: EDITOR_MOUNT_TIMEOUT })
    expect(screen.queryByTestId('doc-mindmap-toggle')).toBeNull()
    expect(screen.queryByTestId('mindmap-panel')).toBeNull()
  })

  it('结构非法（多根）时不提供编辑入口', async () => {
    serveContent('```mermaid\nmindmap\n  a\n  b\n```\n')
    renderEditor()

    await screen.findByTestId('doc-page', undefined, { timeout: EDITOR_MOUNT_TIMEOUT })
    expect(screen.queryByTestId('doc-mindmap-toggle')).toBeNull()
    expect(screen.queryByTestId('mindmap-panel')).toBeNull()
  })

  it('开关可收起 / 展开面板', async () => {
    serveContent(MINDMAP_CONTENT)
    renderEditor()

    await screen.findByTestId('mindmap-panel', undefined, { timeout: EDITOR_MOUNT_TIMEOUT })
    fireEvent.click(screen.getByTestId('doc-mindmap-toggle'))
    await waitFor(() => expect(screen.queryByTestId('mindmap-panel')).toBeNull())

    fireEvent.click(screen.getByTestId('doc-mindmap-toggle'))
    expect(await screen.findByTestId('mindmap-panel')).toBeInTheDocument()
  })

  it('面板改节点后正文同步变化（正文唯一真相，I1）', async () => {
    serveContent(MINDMAP_CONTENT)
    renderEditor()

    await screen.findByTestId('mindmap-panel', undefined, { timeout: EDITOR_MOUNT_TIMEOUT })
    // 添加子节点到「分支二」
    fireEvent.click(screen.getByTestId('mindmap-add-child-0.1'))

    // 面板重算后应出现「分支二」下的新节点
    await waitFor(() => {
      expect(screen.getByTestId('mindmap-text-0.1.0')).toHaveTextContent('新节点')
    })
  })
})
