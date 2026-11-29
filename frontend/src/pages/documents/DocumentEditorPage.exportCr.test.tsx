/**
 * 文档导出 + 导出模板默认值 + 修改申请
 *
 * 由原 DocumentEditorPage.test.tsx 拆分而来：单文件 35s 是前端套件的临界路径
 * （单文件只能占一个 worker），拆分后按主题并行。共享装置见
 * ./documentEditorHarness.tsx，断言口径不变。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { message } from 'antd'
import { mockDocuments, server } from '@/test/msw'
import {
  enterSourceMode,
  renderEditor,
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


describe('DocumentEditorPage 文档导出', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    it('导出 Word：请求 export 端点并触发浏览器下载', async () => {
        const createSpy = vi.fn(() => 'blob:mock-doc')
        const revokeSpy = vi.fn()
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createSpy })
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeSpy })

        let requestedUrl = ''
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/export', ({ request }) => {
                requestedUrl = request.url
                return new HttpResponse(new Blob(['PK']), { status: 200 })
            }),
        )

        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-export-btn'))
        fireEvent.click(await screen.findByText('导出 Word (.docx)'))
        // ADR 0152：Word / PDF 导出改二级菜单，先选模板（默认模板 = 工作区默认链）
        fireEvent.mouseEnter(await screen.findByText('导出 Word (.docx)'))
        fireEvent.click(await screen.findByText(/默认模板/))

        await waitFor(() => {
            expect(requestedUrl).toContain('/documents/2/export')
            expect(requestedUrl).toContain('format=docx')
        })
        await waitFor(() => expect(createSpy).toHaveBeenCalled())
        expect(revokeSpy).toHaveBeenCalled()
    })

    it('导出时可选模板：子菜单列出内置模板并携带 template 参数', async () => {
        let requestedUrl = ''
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/templates', () =>
                HttpResponse.json({
                    items: [
                        {
                            ref: 'builtin:research',
                            name: '研究报告',
                            description: '',
                            source: 'builtin',
                            is_default: false,
                            config: {},
                            updated_at: null,
                        },
                        {
                            ref: 'builtin:thesis',
                            name: '论文',
                            description: '',
                            source: 'builtin',
                            is_default: false,
                            config: {},
                            updated_at: null,
                        },
                    ],
                    default_ref: 'builtin:research',
                }),
            ),
            http.get('/api/v1/workspaces/:wid/documents/:docId/export', ({ request }) => {
                requestedUrl = request.url
                return new HttpResponse(new Blob(['PK']), { status: 200 })
            }),
        )

        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-export-btn'))
        fireEvent.mouseEnter(await screen.findByText('导出 Word (.docx)'))
        fireEvent.click(await screen.findByText('内置 · 论文'))

        await waitFor(() => {
            expect(requestedUrl).toContain('format=docx')
            expect(decodeURIComponent(requestedUrl)).toContain('template=builtin:thesis')
        })
    })

    it('导出失败时展示后端明细，不再只提示「导出失败」', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/export', () =>
                HttpResponse.json({ detail: '导出内容过大，请先分批导出' }, { status: 400 }),
            ),
        )
        const errorSpy = vi
            .spyOn(message, 'error')
            .mockImplementation((() => {}) as unknown as typeof message.error)

        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-export-btn'))
        fireEvent.click(await screen.findByText('导出 Markdown (.md)'))

        await waitFor(() =>
            expect(errorSpy).toHaveBeenCalledWith('导出失败：导出内容过大，请先分批导出'),
        )
    })

    it('所选模板已不存在（404）时刷新候选并按默认模板重试导出', async () => {
        const calls: string[] = []
        let listCalls = 0
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/templates', () => {
                listCalls += 1
                return HttpResponse.json({
                    items: [
                        {
                            ref: 'builtin:thesis',
                            name: '论文',
                            description: '',
                            source: 'builtin',
                            is_default: false,
                            config: {},
                            updated_at: null,
                        },
                    ],
                    default_ref: 'builtin:thesis',
                })
            }),
            http.get('/api/v1/workspaces/:wid/documents/:docId/export', ({ request }) => {
                calls.push(request.url)
                if (new URL(request.url).searchParams.get('template')) {
                    return HttpResponse.json({ detail: '模板不存在' }, { status: 404 })
                }
                return new HttpResponse(new Blob(['PK']), { status: 200 })
            }),
        )
        const createSpy = vi.fn(() => 'blob:mock-doc')
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createSpy })
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
        const warningSpy = vi
            .spyOn(message, 'warning')
            .mockImplementation((() => {}) as unknown as typeof message.warning)

        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-export-btn'))
        fireEvent.mouseEnter(await screen.findByText('导出 Word (.docx)'))
        fireEvent.click(await screen.findByText('内置 · 论文'))

        await waitFor(() => expect(calls).toHaveLength(2))
        expect(decodeURIComponent(calls[0])).toContain('template=builtin:thesis')
        expect(calls[1]).not.toContain('template=')
        // 重试成功后仍然触发下载，并提示模板已不存在
        await waitFor(() => expect(createSpy).toHaveBeenCalled())
        expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('所选模板已不存在'))
        // 列表被重新拉取（打开菜单 1 次 + 404 后 refetch）
        expect(listCalls).toBeGreaterThanOrEqual(2)
    })

    it('导出 Markdown：请求 format=md', async () => {
        let requestedUrl = ''
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/export', ({ request }) => {
                requestedUrl = request.url
                return new HttpResponse('# 需求说明', { status: 200 })
            }),
        )

        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-export-btn'))
        fireEvent.click(await screen.findByText('导出 Markdown (.md)'))

        await waitFor(() => {
            expect(requestedUrl).toContain('format=md')
        })
    })
})

describe('DocumentEditorPage 修改申请（双轨制保存）', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    it('无直编资格时提交转为修改申请：正文不落库，提示待审核', async () => {
        const submitBodies: Record<string, unknown>[] = []
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    content: '# 需求说明\n\n正文段落。\n',
                    version_number: 1,
                    draft: null,
                    write_mode: 'change_request',
                })),
            http.post('/api/v1/workspaces/:wid/documents/:docId/submit', async ({ request }) => {
                submitBodies.push(await request.json() as Record<string, unknown>)
                return HttpResponse.json(
                    {
                        mode: 'change_request',
                        message: '已提交修改申请 #7，审核通过后生效',
                        change_request: { id: 7, status: 'open', document_id: 2, title: '修改文档《需求说明》' },
                    },
                    { status: 202 },
                )
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))
        fireEvent.change(ta, { target: { value: '# 需求说明\n\n修改后的正文。\n' } })

        fireEvent.click(screen.getByTestId('doc-submit-btn'))
        // 修改申请模式下弹窗文案为「提交审核」
        fireEvent.click(await screen.findByRole('button', { name: /提交审核/ }))

        expect(await screen.findByTestId('doc-cr-notice')).toHaveTextContent('已提交修改申请 #7')
        // 提交携带正文、变更说明与基准版本号，供后端做段落级合并 / 基准漂移判断
        // （未改默认值 → 携带预填的默认提交信息，需求 0063）
        expect(submitBodies[0]).toMatchObject({
            content: '# 需求说明\n\n修改后的正文。\n',
            change_summary: '更新文档',
            base_version_number: 1,
        })
        // 修改申请待审：回到查看模式展示当前发布版
        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()
    })

    it('「修改申请」入口打开抽屉并展示空态', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-cr-open'))

        expect(await screen.findByText(/暂无修改申请/)).toBeInTheDocument()
    })
})

it('导出菜单可把排版模板设为本文档默认（PATCH export_template_ref）', async () => {
    let patchBody: Record<string, unknown> | null = null
    server.use(
        http.get('/api/v1/workspaces/:wid/documents/templates', () =>
            HttpResponse.json({
                items: [
                    {
                        ref: 'builtin:thesis',
                        name: '论文',
                        description: '',
                        source: 'builtin',
                        is_default: false,
                        config: {},
                        updated_at: null,
                    },
                ],
                total: 1,
                default_ref: 'builtin:research',
            }),
        ),
        http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
            patchBody = (await request.json()) as Record<string, unknown>
            return HttpResponse.json({ ...mockDocuments[1], export_template_ref: 'builtin:thesis' })
        }),
    )

    renderEditor()
    await screen.findByRole('heading', { level: 4, name: '需求说明' })

    fireEvent.click(screen.getByTestId('doc-export-btn'))
    fireEvent.mouseEnter(await screen.findByText('本文档默认排版模板'))
    fireEvent.click(await screen.findByText('内置 · 论文'))

    await waitFor(() => expect(patchBody).toMatchObject({ export_template_ref: 'builtin:thesis' }))
})
