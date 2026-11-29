/**
 * 并排查看 + 链接（反链 / 出链 / 双链）
 *
 * 由原 DocumentEditorPage.test.tsx 拆分而来：单文件 35s 是前端套件的临界路径
 * （单文件只能占一个 worker），拆分后按主题并行。共享装置见
 * ./documentEditorHarness.tsx，断言口径不变。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { message } from 'antd'
import { SPLIT_PREF_KEY, SPLIT_SYNC_PREF_KEY } from './splitPrefs'
import { mockDocuments, server } from '@/test/msw'
import {
  findSourceTextarea,
  mockScrollBox,
  renderEditor,
  renderEditorWithGraphProbe,
  renderEditorWithProbe,
  setResponsiveState,
  responsiveStub,
} from './documentEditorHarness'
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveStub.value }
})
// PPTX 渲染库体积大：单测只验证挂载分派与放映状态
vi.mock('./PptxPreview', () => ({
  default: ({ title }: { title: string }) => <div data-testid="pptx-preview-stub">{title}</div>,
}))
vi.mock('./PptxSlideshow', () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="pptx-slideshow-stub">
      <button type="button" onClick={onClose}>退出放映</button>
    </div>
  ),
}))


describe('DocumentEditorPage 并排查看', () => {
    beforeEach(() => {
        server.resetHandlers()
        localStorage.removeItem(SPLIT_PREF_KEY)
        localStorage.removeItem(SPLIT_SYNC_PREF_KEY)
    })

    afterEach(() => {
        localStorage.removeItem(SPLIT_PREF_KEY)
        localStorage.removeItem(SPLIT_SYNC_PREF_KEY)
    })

    it('默认关闭；顶栏按钮位于「反链」左侧，点击后左编辑右预览并持久化', async () => {
        renderEditor()

        const toggle = await screen.findByTestId('doc-split-toggle')
        const backlinks = screen.getByRole('button', { name: '反链' })
        // 需求 0089：入口固定在反链左侧（DOM 顺序确定，不靠视觉猜测）
        expect(toggle.compareDocumentPosition(backlinks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(toggle).toHaveAttribute('aria-pressed', 'false')
        expect(screen.queryByTestId('doc-split-view')).not.toBeInTheDocument()

        fireEvent.click(toggle)

        const split = await screen.findByTestId('doc-split-view')
        expect(split).toBeInTheDocument()
        expect(toggle).toHaveAttribute('aria-pressed', 'true')
        // 左侧编辑区（实时预览 / 源码开关仍在），右侧渲染预览
        expect(screen.getByTestId('doc-editor-mode-switch')).toBeInTheDocument()
        const preview = screen.getByTestId('doc-split-preview')
        expect(within(preview).getByRole('heading', { name: '需求说明' })).toBeInTheDocument()
        expect(localStorage.getItem(SPLIT_PREF_KEY)).toBe('1')

        // 再点一次关闭：回到单栏编辑
        fireEvent.click(toggle)
        await waitFor(() => expect(screen.queryByTestId('doc-split-view')).not.toBeInTheDocument())
        expect(localStorage.getItem(SPLIT_PREF_KEY)).toBe('0')
    })

    it('记忆偏好：下次打开自动并排；编辑内容实时反映到右侧预览', async () => {
        localStorage.setItem(SPLIT_PREF_KEY, '1')
        renderEditor()

        const preview = await screen.findByTestId('doc-split-preview')
        // 并排预览走 useDeferredValue（长文档不阻塞输入），首帧可能晚一拍
        expect(await within(preview).findByRole('heading', { name: '需求说明' })).toBeInTheDocument()

        // 源码模式下改正文：右侧预览同步（并排的意义所在）
        fireEvent.click(within(screen.getByTestId('doc-editor-mode-switch')).getByText('源码'))
        const textarea = await findSourceTextarea()
        fireEvent.change(textarea, { target: { value: '# 并排新标题\n\n正文' } })
        await waitFor(() =>
            expect(within(screen.getByTestId('doc-split-preview')).getByRole('heading', { name: '并排新标题' })).toBeInTheDocument(),
        )
    })

    it('两栏同步滚动：滚动任意一侧，另一侧按同一进度跟随（作为一组）', async () => {
        localStorage.setItem(SPLIT_PREF_KEY, '1')
        renderEditor()

        const preview = await screen.findByTestId('doc-split-preview')
        // 切到源码模式：左栏滚动容器是 textarea（实时预览为 CodeMirror 内部 scroller）
        fireEvent.click(within(screen.getByTestId('doc-editor-mode-switch')).getByText('源码'))
        const textarea = await findSourceTextarea()

        // jsdom 无布局引擎：用 getter / setter 模拟两栏的滚动尺寸与位置
        mockScrollBox(preview, 4000, 800)
        mockScrollBox(textarea, 3400, 400)

        // 预览滚到 50% → 编辑栏 50%（可滚动 3000px → 1500px）
        preview.scrollTop = 1600
        fireEvent.scroll(preview)
        expect(textarea.scrollTop).toBe(1500)

        // 编辑栏回滚到 10% → 预览栏跟随（可滚动 3200px → 320px）
        textarea.scrollTop = 300
        fireEvent.scroll(textarea)
        expect(preview.scrollTop).toBe(320)
    })

    it('同步滚动是可选的开关按钮：默认启用、紧邻并排查看右侧，可关闭并记住', async () => {
        renderEditor()

        // 未开并排：同步滚动按钮不出现（无并排可同步）
        const toggle = await screen.findByTestId('doc-split-toggle')
        expect(screen.queryByTestId('doc-split-sync-toggle')).not.toBeInTheDocument()

        fireEvent.click(toggle)
        const syncToggle = await screen.findByTestId('doc-split-sync-toggle')
        // 需求 0089 C6：紧邻并排查看右侧（DOM 顺序确定），默认启用
        expect(
            toggle.compareDocumentPosition(syncToggle) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(syncToggle).toHaveAttribute('aria-pressed', 'true')
        expect(syncToggle).toHaveAccessibleName('关闭同步滚动')

        fireEvent.click(syncToggle)
        expect(syncToggle).toHaveAttribute('aria-pressed', 'false')
        expect(localStorage.getItem(SPLIT_SYNC_PREF_KEY)).toBe('0')
        // 关掉后不再同步：滚动预览不牵动编辑栏
        const preview = screen.getByTestId('doc-split-preview')
        fireEvent.click(within(screen.getByTestId('doc-editor-mode-switch')).getByText('源码'))
        const textarea = await findSourceTextarea()
        mockScrollBox(preview, 4000, 800)
        mockScrollBox(textarea, 3400, 400)
        preview.scrollTop = 1600
        fireEvent.scroll(preview)
        expect(textarea.scrollTop).toBe(0)

        // 重新打开：偏好写回 '1'，同步恢复
        fireEvent.click(syncToggle)
        expect(localStorage.getItem(SPLIT_SYNC_PREF_KEY)).toBe('1')
        preview.scrollTop = 1600
        fireEvent.scroll(preview)
        expect(textarea.scrollTop).toBe(1500)
    })

    it('查看模式下点并排：自动进入编辑并渲染双栏', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    status: 'published',
                    content: '# 已发布文档\n\n正文段落。\n',
                    version_number: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        renderEditor()

        // 已发布文档默认查看模式：只有预览，没有编辑工具栏
        await screen.findByTestId('doc-view-mode')
        fireEvent.click(await screen.findByTestId('doc-split-toggle'))

        const split = await screen.findByTestId('doc-split-view')
        expect(split).toBeInTheDocument()
        expect(screen.getByTestId('doc-editor-mode-switch')).toBeInTheDocument()
        expect(within(screen.getByTestId('doc-split-preview')).getByRole('heading', { name: '已发布文档' })).toBeInTheDocument()
    })

    it('归档文档不提供并排入口（只读）', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    status: 'archived',
                    content: '# 归档文档\n\n正文段落。\n',
                    version_number: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        renderEditor()
        // 归档文档只读：默认查看模式，且不出现「查看 / 编辑」与「并排查看」入口
        await screen.findByTestId('doc-view-mode')
        expect(screen.queryByTestId('doc-mode-switch')).not.toBeInTheDocument()
        expect(screen.queryByTestId('doc-split-toggle')).not.toBeInTheDocument()
    })

    it('窄屏不提供并排入口（沿用编辑 / 预览页签）', async () => {
        setResponsiveState({
            deviceType: 'mobile',
            isMobile: true,
            isTablet: false,
            isDesktop: false,
            width: 390,
            height: 780,
        })
        try {
            renderEditor()
            await screen.findByTestId('doc-mode-switch')
            expect(screen.queryByTestId('doc-split-toggle')).not.toBeInTheDocument()
            expect(screen.queryByTestId('doc-split-view')).not.toBeInTheDocument()
        } finally {
            setResponsiveState({
                deviceType: 'desktop',
                isMobile: false,
                isTablet: false,
                isDesktop: true,
                width: 1280,
                height: 800,
            })
        }
    })
})

describe('DocumentEditorPage 反向链接', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    it('反链抽屉：列出引用了本文档的文档，点击跳转', async () => {
        renderEditorWithProbe()
        // 页面加载完成（保存按钮出现）
        expect(await screen.findByRole('button', { name: /保存/ })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /反链/ }))
        // msw 反链 fixture：会议纪要引用了需求说明
        expect(await screen.findByTestId('doc-backlink-3')).toHaveTextContent('会议纪要')

        fireEvent.click(screen.getByTestId('doc-backlink-3'))
        await waitFor(() => {
            expect(screen.getByTestId('editor-location')).toHaveTextContent('/w/10/documents/3')
        })
    })
})

describe('DocumentEditorPage 出链与断链修复', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    it('出链抽屉：区分已解析与断链，可跳转目标文档', async () => {
        renderEditorWithProbe()
        expect(await screen.findByRole('button', { name: /保存/ })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-links-open'))
        expect(await screen.findByTestId('doc-link-需求说明')).toHaveTextContent('已解析')
        expect(screen.getByTestId('doc-link-不存在的文档')).toHaveTextContent('断链')
        expect(screen.getByText('1 条断链')).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-link-open-需求说明'))
        await waitFor(() => {
            expect(screen.getByTestId('editor-location')).toHaveTextContent('/w/10/documents/2')
        })
    })

    it('「在图谱中查看」跳转到局部图并带上 focus 与 depth（0182 C4）', async () => {
        renderEditorWithGraphProbe()
        expect(await screen.findByRole('button', { name: /保存/ })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-graph-focus-open'))
        await waitFor(() => {
            expect(screen.getByTestId('editor-location')).toHaveTextContent(
                '/w/10/documents/graph?focus=2&depth=1',
            )
        })
    })

    it('选择目标文档后修复断链：提交 repairs 并提示修复结果', async () => {
        // stub 静态 message：断言调用即可，同时避免污染全局 setup 清理掉的 message 容器
        const successSpy = vi
            .spyOn(message, 'success')
            .mockImplementation((() => {}) as unknown as typeof message.success)
        const bodies: unknown[] = []
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/:docId/links/repair', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json({
                    document_id: 2,
                    version_number: 2,
                    repaired: [{ title: '不存在的文档', new_title: '会议纪要', document_id: 3, count: 1 }],
                    replaced: 1,
                    document: mockDocuments[1],
                })
            }),
        )
        renderEditor()
        await screen.findByRole('button', { name: /保存/ })

        fireEvent.click(screen.getByTestId('doc-links-open'))
        const repairBtn = await screen.findByTestId('doc-link-repair')
        expect(repairBtn).toBeDisabled()

        fireEvent.mouseDown(
            within(screen.getByTestId('doc-link-target-不存在的文档')).getByRole('combobox'),
        )
        fireEvent.click(await screen.findByText(/会议纪要/))

        await waitFor(() => {
            expect(screen.getByTestId('doc-link-repair')).toBeEnabled()
        })
        fireEvent.click(screen.getByTestId('doc-link-repair'))

        await waitFor(() => {
            expect(bodies).toEqual([
                { repairs: [{ title: '不存在的文档', target_document_id: 3 }] },
            ])
        })
        await waitFor(() => {
            expect(successSpy).toHaveBeenCalledWith(expect.stringContaining('已修复 1 处链接'))
        })
    })
})

describe('DocumentEditorPage 双向链接跳转', () => {
    beforeEach(() => {
        server.resetHandlers()
        // 正文含双链；文档树中存在标题匹配的非文件夹文档 id=5
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    content: '参见 [[客户需求]] 文档。\n',
                    version_number: 1,
                })),
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({
                    items: [
                        ...mockDocuments,
                        { ...mockDocuments[1], id: 5, title: '客户需求', parent_id: null, sort_order: 2 },
                    ],
                })),
        )
    })

    it('点击预览中的 [[标题]]：按标题定位文档树并跳转', async () => {
        renderEditorWithProbe()
        // 预览中才渲染 wikilink：先切到查看模式
        await screen.findByTestId('doc-mode-switch')
        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))

        const link = await screen.findByTestId('doc-wikilink')
        expect(link).toHaveTextContent('客户需求')

        fireEvent.click(link)
        await waitFor(() => {
            expect(screen.getByTestId('editor-location')).toHaveTextContent('/w/10/documents/5')
        })
    })

    it('双链目标不存在：提示未找到且不跳转', async () => {
        const warningSpy = vi
            .spyOn(message, 'warning')
            .mockImplementation((() => {}) as unknown as typeof message.warning)
        // 树中不含「客户需求」标题的文档
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({ items: mockDocuments })),
        )
        renderEditorWithProbe()
        await screen.findByTestId('doc-mode-switch')
        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))

        fireEvent.click(await screen.findByTestId('doc-wikilink'))
        await waitFor(() => {
            expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('未找到文档'))
        })
        expect(screen.getByTestId('editor-location')).toHaveTextContent('/w/10/documents/2')
    })
})
