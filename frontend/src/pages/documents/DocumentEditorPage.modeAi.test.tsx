/**
 * 查看/编辑模式 + AI + 分享 + 原件 + 图表块 + 专注模式等
 *
 * 由原 DocumentEditorPage.test.tsx 拆分而来：单文件 35s 是前端套件的临界路径
 * （单文件只能占一个 worker），拆分后按主题并行。共享装置见
 * ./documentEditorHarness.tsx，断言口径不变。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { message } from 'antd'
import { documentsApi } from '@/api/documents'
import { serializeChartBlock } from '@/components/Document/chartBlock'
import { mockDocuments, mockWorkspace, server } from '@/test/msw'
import {
  enterSourceMode,
  renderEditor,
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


describe('草稿发布控件', () => {
  it('草稿显示「发布」按钮，点击后 PATCH status=published 并提示', async () => {
    const bodies: unknown[] = []
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ ...mockDocuments[0], status: 'published' })
      }),
    )

    const successSpy = vi.spyOn(message, 'success').mockImplementation((() => {}) as never)

    renderEditor()
    const toggle = await screen.findByTestId('doc-publish-toggle')
    // 草稿态：按钮文案为「发布」，标签提示仅自己可见
    expect(toggle).toHaveTextContent(/发\s*布/)
    expect(await screen.findByText('草稿（仅自己可见）')).toBeInTheDocument()

    fireEvent.click(toggle)

    await waitFor(() => expect(bodies.length).toBe(1))
    expect(bodies[0]).toMatchObject({ status: 'published' })
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith('已发布：工作区成员现在可以看到这份文档'),
    )
  })

  it('发布成功后自动切回查看模式（需求 0244）', async () => {
    server.use(
      http.patch('/api/v1/workspaces/:wid/documents/:docId', async () =>
        HttpResponse.json({ ...mockDocuments[0], status: 'published' })),
    )
    vi.spyOn(message, 'success').mockImplementation((() => {}) as never)

    renderEditor()
    // 先进入编辑态（标题栏出现「编辑」高亮）
    const modeSwitch = await screen.findByTestId('doc-mode-switch')
    fireEvent.click(within(modeSwitch).getByRole('button', { name: /编\s*辑/ }))
    await waitFor(() =>
      expect(within(modeSwitch).getByRole('button', { name: /编\s*辑/ })).toHaveClass('ant-btn-primary'),
    )

    fireEvent.click(screen.getByTestId('doc-publish-toggle'))

    // 发布成功 → 自动回到查看：查看按钮高亮、编辑按钮不再高亮
    await waitFor(() =>
      expect(within(modeSwitch).getByRole('button', { name: /查\s*看/ })).toHaveClass('ant-btn-primary'),
    )
    expect(within(modeSwitch).getByRole('button', { name: /编\s*辑/ })).not.toHaveClass('ant-btn-primary')
  })

  it('有已保存未提交的草稿时禁止直接发布', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
        HttpResponse.json({
          ...mockDocuments[1],
          status: 'draft',
          content: '# 需求说明\n\n正文段落。\n',
          version_number: 1,
          draft: {
            content: '# 需求说明\n\n草稿改动。\n',
            content_size: 12,
            base_version_number: 1,
            current_version_number: 1,
            stale: false,
            updated_at: '2026-01-02T00:00:00Z',
          },
          write_mode: 'direct',
        })),
    )

    renderEditor()

    const toggle = await screen.findByTestId('doc-publish-toggle')
    expect(toggle).toBeDisabled()
    expect(screen.getByTestId('doc-pending-tag')).toHaveTextContent('待提交')
  })

  it('有未保存到草稿的改动时禁止直接发布', async () => {
    renderEditor()
    const ta = await enterSourceMode()
    await waitFor(() => expect(ta.value).toContain('需求说明'))
    fireEvent.change(ta, { target: { value: '# 需求说明\n\n未保存的改动。\n' } })

    await waitFor(() => expect(screen.getByTestId('doc-publish-toggle')).toBeDisabled())
  })

  it('已发布文档不提供「转为草稿」入口', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
        HttpResponse.json({
          ...mockDocuments[1],
          status: 'published',
          content: '# 已发布文档\n\n正文。\n',
          version_number: 3,
          draft: null,
          write_mode: 'direct',
        })),
    )

    renderEditor()

    expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()
    expect(screen.queryByTestId('doc-publish-toggle')).toBeNull()
    expect(screen.queryByText('转为草稿')).toBeNull()
  })
})

describe('DocumentEditorPage 查看 / 编辑模式与草稿提交', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    it('已发布文档且无草稿：默认进入查看模式', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    status: 'published',
                    content: '# 已发布文档\n\n正文。\n',
                    version_number: 3,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        renderEditor()

        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()
        expect(document.querySelector('.doc-md-preview')).toBeInTheDocument()
        expect(screen.queryByTestId('doc-editor-mode-switch')).toBeNull()
        // 无修改：保存草稿与提交修改均禁用
        expect(screen.getByTestId('doc-save-btn')).toBeDisabled()
        expect(screen.getByTestId('doc-submit-btn')).toBeDisabled()
    })

    it('本人有草稿：默认进入编辑模式并载入草稿内容', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    status: 'published',
                    content: '# 已发布标题\n\n发布版正文。\n',
                    version_number: 2,
                    write_mode: 'direct',
                    draft: {
                        content: '# 草稿标题\n\n草稿正文。\n',
                        content_size: 18,
                        base_version_number: 2,
                        current_version_number: 2,
                        stale: false,
                        updated_at: '2026-02-01T00:00:00Z',
                    },
                })),
        )
        renderEditor()

        expect(await screen.findByTestId('doc-draft-tag')).toHaveTextContent('草稿已保存')
        // 已有服务端草稿 → 追加「待提交」标签
        expect(screen.getByTestId('doc-pending-tag')).toHaveTextContent('待提交')
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('草稿正文'))
        // 草稿载入后尚未再修改：保存禁用（无新改动可存），提交仍可用
        expect(screen.getByTestId('doc-save-btn')).toBeDisabled()
        expect(screen.getByTestId('doc-submit-btn')).toBeEnabled()
    })

    it('保存草稿：只调用 /draft，不生成新版本', async () => {
        const draftBodies: Record<string, unknown>[] = []
        let submitCalls = 0
        server.use(
            http.put('/api/v1/workspaces/:wid/documents/:docId/draft', async ({ request }) => {
                const body = await request.json() as Record<string, unknown>
                draftBodies.push(body)
                const content = String(body.content ?? '')
                return HttpResponse.json({
                    draft: {
                        content,
                        content_size: content.length,
                        base_version_number: 1,
                        current_version_number: 1,
                        stale: false,
                        updated_at: '2026-02-01T00:00:00Z',
                    },
                })
            }),
            http.post('/api/v1/workspaces/:wid/documents/:docId/submit', () => {
                submitCalls += 1
                return HttpResponse.json({ mode: 'direct', message: 'x', content: '', version_number: 2 })
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))
        fireEvent.change(ta, { target: { value: '# 需求说明\n\n草稿内容。\n' } })

        fireEvent.click(screen.getByTestId('doc-save-btn'))

        await waitFor(() => expect(draftBodies).toHaveLength(1))
        expect(draftBodies[0]).toMatchObject({
            content: '# 需求说明\n\n草稿内容。\n',
            base_version_number: 1,
        })
        expect(submitCalls).toBe(0)
        expect(await screen.findByTestId('doc-draft-tag')).toHaveTextContent('草稿已保存')
        // 保存后出现「待提交」标签
        expect(screen.getByTestId('doc-pending-tag')).toHaveTextContent('待提交')
        // 保存后「保存草稿」禁用，再次修改前不可重复保存
        expect(screen.getByTestId('doc-save-btn')).toBeDisabled()
    })

    it('切到查看模式：未保存改动自动落草稿', async () => {
        let draftCalls = 0
        server.use(
            http.put('/api/v1/workspaces/:wid/documents/:docId/draft', () => {
                draftCalls += 1
                return HttpResponse.json({ draft: null })
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))
        fireEvent.change(ta, { target: { value: '# 需求说明\n\n未提交改动。\n' } })
        // 编写中：草稿状态标签显示「草稿未保存」
        expect(await screen.findByTestId('doc-draft-tag')).toHaveTextContent('草稿未保存')

        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))

        await waitFor(() => expect(draftCalls).toBe(1))
        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()
    })

    it('提交修改：先弹窗确认，成功后生成新版本并回到查看模式', async () => {
        const submitBodies: Record<string, unknown>[] = []
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/:docId/submit', async ({ request }) => {
                submitBodies.push(await request.json() as Record<string, unknown>)
                return HttpResponse.json({
                    mode: 'direct',
                    message: '已提交并生成 v2',
                    content: '# 需求说明\n\n提交后的正文。\n',
                    version_number: 2,
                })
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))
        fireEvent.change(ta, { target: { value: '# 需求说明\n\n提交后的正文。\n' } })

        fireEvent.click(screen.getByTestId('doc-submit-btn'))
        // 弹窗出现：默认预填「更新文档」（需求 0063），可修改后确认提交
        const summaryInput = await screen.findByTestId('doc-submit-summary') as HTMLTextAreaElement
        expect(summaryInput.value).toBe('更新文档')
        fireEvent.change(summaryInput, { target: { value: '更新正文' } })
        fireEvent.click(screen.getByRole('button', { name: /确认提交/ }))

        await waitFor(() => expect(submitBodies).toHaveLength(1))
        expect(submitBodies[0]).toMatchObject({
            content: '# 需求说明\n\n提交后的正文。\n',
            change_summary: '更新正文',
            base_version_number: 1,
        })
        // 提交成功后回到查看模式，且与最新版本一致 → 按钮重新禁用
        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()
        expect(screen.getByTestId('doc-submit-btn')).toBeDisabled()
    })

    it('无修改时保存 / 提交按钮禁用，不会产生请求', async () => {
        let draftCalls = 0
        let submitCalls = 0
        server.use(
            http.put('/api/v1/workspaces/:wid/documents/:docId/draft', () => {
                draftCalls += 1
                return HttpResponse.json({ draft: null })
            }),
            http.post('/api/v1/workspaces/:wid/documents/:docId/submit', () => {
                submitCalls += 1
                return HttpResponse.json({ mode: 'direct', message: 'x', content: '', version_number: 2 })
            }),
        )
        renderEditor()
        await enterSourceMode()
        expect(screen.getByTestId('doc-save-btn')).toBeDisabled()
        expect(screen.getByTestId('doc-submit-btn')).toBeDisabled()

        fireEvent.click(screen.getByTestId('doc-save-btn'))
        fireEvent.click(screen.getByTestId('doc-submit-btn'))
        await new Promise(r => setTimeout(r, 100))
        expect(draftCalls).toBe(0)
        expect(submitCalls).toBe(0)
    })
})

describe('DocumentEditorPage AI 能力（ADR 0020 P1）', () => {
    const AI_HEADERS = {
        'Content-Type': 'application/json',
    }

    /** 统一的 AI 动作响应壳 */
    function aiResponse(action: string, result: unknown, extra: Record<string, unknown> = {}) {
        return HttpResponse.json(
            {
                action,
                run_id: 8891,
                model: 'deepseek-chat',
                usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
                result,
                ...extra,
            },
            { headers: AI_HEADERS },
        )
    }

    it('选区润色：请求携带选区与指令，应用后只改内存态正文、不触发保存', async () => {
        const bodies: Record<string, unknown>[] = []
        let draftCalls = 0
        let submitCalls = 0
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/:docId/ai/actions/polish', async ({ request }) => {
                bodies.push(await request.json() as Record<string, unknown>)
                return aiResponse('document.polish', { text: '该方案需重新梳理现有流程。' })
            }),
            http.put('/api/v1/workspaces/:wid/documents/:docId/draft', () => {
                draftCalls += 1
                return HttpResponse.json({ draft: null })
            }),
            http.post('/api/v1/workspaces/:wid/documents/:docId/submit', () => {
                submitCalls += 1
                return HttpResponse.json({ mode: 'direct', message: 'x', version_number: 2 })
            }),
        )

        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('正文段落。'))

        const target = '正文段落。'
        const start = ta.value.indexOf(target)
        ta.setSelectionRange(start, start + target.length)
        fireEvent.click(screen.getByTestId('md-toolbar-ai-polish'))

        await waitFor(() => expect(bodies).toHaveLength(1))
        expect(bodies[0]).toMatchObject({ selection: target, instruction: 'polish' })

        // 结果抽屉展示原文与 AI 结果；点击「应用到编辑器」
        expect(await screen.findByTestId('ai-result-original')).toHaveTextContent(target)
        expect(screen.getByTestId('ai-result-text')).toHaveTextContent('该方案需重新梳理现有流程。')
        fireEvent.click(screen.getByTestId('ai-result-apply'))

        await waitFor(() => {
            expect(ta.value).toContain('该方案需重新梳理现有流程。')
        })
        expect(ta.value).not.toContain(target)
        // AI 只改编辑器内存态：不自动保存草稿 / 不生成版本
        await new Promise(r => setTimeout(r, 100))
        expect(draftCalls).toBe(0)
        expect(submitCalls).toBe(0)
    })

    it('未选中文本时提示「请先选中文本」且不发请求', async () => {
        let calls = 0
        const warningSpy = vi
            .spyOn(message, 'warning')
            .mockImplementation((() => {}) as unknown as typeof message.warning)
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/:docId/ai/actions/polish', () => {
                calls += 1
                return aiResponse('document.polish', { text: '不应返回' })
            }),
        )

        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(0))
        ta.setSelectionRange(0, 0)

        fireEvent.click(screen.getByTestId('md-toolbar-ai-polish'))

        await waitFor(() => expect(warningSpy).toHaveBeenCalledWith('请先选中文本'))
        expect(calls).toBe(0)
        expect(screen.queryByTestId('ai-result-drawer')).toBeNull()
    })

    it('选区超长时提示分段改写，不发请求', async () => {
        let calls = 0
        const warningSpy = vi
            .spyOn(message, 'warning')
            .mockImplementation((() => {}) as unknown as typeof message.warning)
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    content: `# 长文\n\n${'长'.repeat(4100)}\n`,
                    version_number: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
            http.post('/api/v1/workspaces/:wid/documents/:docId/ai/actions/polish', () => {
                calls += 1
                return aiResponse('document.polish', { text: '不应返回' })
            }),
        )

        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(4100))
        ta.setSelectionRange(0, ta.value.length)

        fireEvent.click(screen.getByTestId('md-toolbar-ai-polish'))

        await waitFor(() => expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('请分段改写')))
        expect(calls).toBe(0)
    })

    it('整篇摘要：顶栏 AI 入口请求 summarize，抽屉展示摘要与要点（不改正文）', async () => {
        const bodies: Record<string, unknown>[] = []
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/:docId/ai/actions/summarize', async ({ request }) => {
                bodies.push(await request.json() as Record<string, unknown>)
                return aiResponse(
                    'document.summarize',
                    {
                        summary: '本文给出流程优化的三步方案。',
                        key_points: ['现状有 5 个审批节点', '建议收敛到 3 个'],
                        suggested_tags: ['流程优化', '审批效率'],
                    },
                    { truncated: true },
                )
            }),
        )

        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(0))
        const before = ta.value

        fireEvent.click(await screen.findByTestId('doc-ai-entry'))
        fireEvent.click(await screen.findByText('AI 摘要'))

        expect(await screen.findByTestId('ai-summary')).toHaveTextContent('本文给出流程优化的三步方案。')
        expect(screen.getByTestId('ai-summary-points-chips-item-现状有 5 个审批节点')).toBeInTheDocument()
        expect(screen.getByTestId('ai-summary-tags-chips-item-流程优化')).toBeInTheDocument()
        // 后端 truncated=true：提示只基于截断后的正文生成
        expect(screen.getByTestId('ai-result-hint')).toHaveTextContent('仅基于正文前 12000 字生成')
        // 摘要类没有「应用到编辑器」（P1 不改文档元数据、不改正文）
        expect(screen.queryByTestId('ai-result-apply')).toBeNull()
        expect(ta.value).toBe(before)
        expect(bodies[0]).toEqual({})
    })

    it('标签建议：只展示建议 chips 与手动添加提示，不改文档元数据', async () => {
        let patchCalls = 0
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/:docId/ai/actions/suggest_tags', () =>
                aiResponse('document.suggest_tags', { suggested_tags: ['流程优化', '指标看板'] })),
            http.patch('/api/v1/workspaces/:wid/documents/:docId', () => {
                patchCalls += 1
                return HttpResponse.json(mockDocuments[1])
            }),
        )

        renderEditor()
        await screen.findByRole('heading', { level: 4, name: '需求说明' })
        fireEvent.click(await screen.findByTestId('doc-ai-entry'))
        fireEvent.click(await screen.findByText('AI 标签建议'))

        expect(await screen.findByTestId('ai-suggest-tags-chips-item-流程优化')).toBeInTheDocument()
        expect(screen.getByText(/本期只展示建议，不会自动修改文档标签/)).toBeInTheDocument()

        await new Promise(r => setTimeout(r, 100))
        expect(patchCalls).toBe(0)
    })
})

describe('DocumentEditorPage 分享入口（ADR 0017）', () => {
    beforeEach(() => {
        server.resetHandlers()
        server.use(
            http.get('/api/v1/workspaces/10/documents/2/share', () =>
                HttpResponse.json({ items: [] })),
        )
    })

    it('owner 桌面端显示「分享」并打开分享弹层', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-share-open'))

        expect(await screen.findByTestId('document-share-modal')).toBeInTheDocument()
        expect(screen.getByText(/获得链接的人无需登录即可只读浏览这篇文档/)).toBeInTheDocument()
    })

    it('viewer 不显示分享入口', async () => {
        server.use(
            http.get('/api/v1/workspaces/10', () =>
                HttpResponse.json({ ...mockWorkspace, current_user_role: 'viewer' })),
        )
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        expect(screen.queryByTestId('doc-share-open')).toBeNull()
    })
})

describe('DocumentEditorPage 原件族文档（ADR 0025）', () => {
    beforeEach(() => {
        server.resetHandlers()
        server.use(
            http.get('/api/v1/workspaces/10/documents/2/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    id: 2,
                    title: '季度报告',
                    content_type: 'pdf',
                    asset_mime: 'application/pdf',
                    content_size: 2048,
                    content: '',
                    version_number: 1,
                    version_count: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(
            new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
        )
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('正文区换成阅读器，编辑类入口全部隐藏', async () => {
        renderEditor()

        expect(await screen.findByTestId('doc-asset-view')).toBeInTheDocument()
        expect(screen.getByTestId('doc-asset-pdf')).toBeInTheDocument()
        // 格式 / 只读标识统一在顶栏标题行（正文区不再重复一行）
        const formatTag = screen.getByTestId('doc-asset-format')
        expect(formatTag).toHaveTextContent('PDF · 只读')
        // 格式 / 只读徽标在右侧动作区：其后紧跟信息图标，再往后才是原有图标按钮
        const info = screen.getByTestId('doc-asset-info')
        expect(formatTag.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        const tagsBtn = screen.getByRole('button', { name: /标签/ })
        expect(info.compareDocumentPosition(tagsBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        // 原件只读：没有查看/编辑切换、保存/提交、导出与版本入口
        expect(screen.queryByTestId('doc-mode-switch')).toBeNull()
        expect(screen.queryByTestId('doc-save-btn')).toBeNull()
        expect(screen.queryByTestId('doc-submit-btn')).toBeNull()
        expect(screen.queryByTestId('doc-export-btn')).toBeNull()
        // 标签与分享仍可用
        expect(screen.getByRole('button', { name: /标签/ })).toBeInTheDocument()
    })

    it('点击信息图标显示原件详情（大小 / 格式 / MIME / 只读口径）', async () => {
        renderEditor()
        await screen.findByTestId('doc-asset-view')

        fireEvent.click(screen.getByTestId('doc-asset-info'))
        const panel = await screen.findByTestId('doc-asset-info-panel')
        expect(panel).toHaveTextContent('格式 PDF')
        expect(panel).toHaveTextContent('大小 2.0 KB')
        expect(panel).toHaveTextContent('MIME application/pdf')
        expect(panel).toHaveTextContent('原样存档 · 只读')
        // 徽标本身不再承担详情展示，信息只在气泡里
        expect(screen.getByTestId('doc-asset-format')).toHaveTextContent('PDF · 只读')
    })

    it('PPTX 原件：顶栏提供放映入口，覆盖层由页面状态控制', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/2/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    id: 2,
                    title: '胶片',
                    content_type: 'pptx',
                    asset_mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                    content: '',
                    version_number: 1,
                    version_count: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        vi.spyOn(documentsApi, 'assetBlob').mockResolvedValue(
            new Blob(['PK'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
        )
        renderEditor()

        expect(await screen.findByTestId('doc-asset-format')).toHaveTextContent('PowerPoint · 只读')
        expect(await screen.findByTestId('pptx-preview-stub')).toHaveTextContent('胶片')
        // 放映按钮在顶栏（不再压在预览内容里）
        const present = screen.getByTestId('doc-pptx-present')
        expect(document.querySelector('[data-testid="doc-asset-view"]')?.contains(present)).toBe(false)
        // 主按钮 + 加宽（与普通图标按钮区分，作为进入放映的主操作）
        expect(present).toHaveClass('ant-btn-primary')
        expect(present).toHaveStyle({ minWidth: '96px' })
        expect(present).toHaveTextContent('放映')

        fireEvent.click(present)
        expect(await screen.findByTestId('pptx-slideshow-stub')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: '退出放映' }))
        await waitFor(() => expect(screen.queryByTestId('pptx-slideshow-stub')).not.toBeInTheDocument())
    })

    it('原件族文档在分享左侧提供下载原件图标按钮，点击取回原件', async () => {
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        renderEditor()
        expect(await screen.findByTestId('doc-asset-view')).toBeInTheDocument()

        const downloadBtn = screen.getByTestId('doc-asset-download-btn')
        // 分享按钮在其右侧（同一顶栏组内，下载在前）
        const shareBtn = screen.getByTestId('doc-share-open')
        expect(downloadBtn.compareDocumentPosition(shareBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

        fireEvent.click(downloadBtn)
        await vi.waitFor(() => expect(documentsApi.assetBlob).toHaveBeenCalledWith(10, 2))
        expect(clickSpy).toHaveBeenCalled()
        clickSpy.mockRestore()
    })
})

describe('DocumentEditorPage 图表内嵌块（ADR 0052）', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    const blockOf = (title: string, width = 75) =>
        serializeChartBlock({ version: 1, templateKey: 'bar-line-dual-axis', title, width, config: {} })

    it('编辑模式工具栏「插入图表」→ 从素材库复制定义 → 正文写入图表块', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))

        fireEvent.click(screen.getByTestId('md-toolbar-chart'))
        expect(await screen.findByText('插入图表')).toBeInTheDocument()

        fireEvent.click(await screen.findByText(/图表素材库/))
        fireEvent.click(await screen.findByTestId('chart-existing-insert-300'))

        await waitFor(() => expect(ta.value).toContain('```chart'))
        expect(ta.value).toContain('"template": "bar-line-dual-axis"')
        expect(ta.value).toContain('"title": "产业营业收入与增速"')
        expect(ta.value).not.toContain('{{chart:300}}')
    }, 30_000)

    it('从插入弹窗选模板 → 设计器保存 → 正文插入定义副本', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))

        fireEvent.click(screen.getByTestId('md-toolbar-chart'))
        expect(await screen.findByText('插入图表')).toBeInTheDocument()

        fireEvent.click(await screen.findByTestId('chart-template-item-bar-line-dual-axis'))
        fireEvent.click(await screen.findByTestId('chart-template-pick-bar-line-dual-axis'))
        const title = (await screen.findByTestId('chart-designer-title')) as HTMLInputElement
        await waitFor(() => expect(title.value).toBe('双轴柱线组合图'))

        fireEvent.click(screen.getByTestId('chart-designer-save'))
        await waitFor(() => expect(ta.value).toContain('```chart'))
        expect(ta.value).toContain('"template": "bar-line-dual-axis"')
        expect(ta.value).toContain('"width": 50')
    }, 30_000)

    it('查看模式：按块宽度渲染，owner 调整宽度后写入块字段', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/2/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    content: `# 需求说明\n\n${blockOf('测试图', 50)}\n\n正文。\n`,
                    version_number: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        renderEditor()
        const modeSwitch = await screen.findByTestId('doc-mode-switch')
        fireEvent.click(within(modeSwitch).getByText('查看'))

        const figure = await screen.findByTestId('chart-embed-bar-line-dual-axis', {}, { timeout: 8000 })
        expect(figure).toHaveAttribute('data-width', '50')

        fireEvent.click(await screen.findByTestId('chart-embed-width-0'))
        fireEvent.click(await screen.findByTestId('chart-embed-width-0-preset-25'))
        await waitFor(() => expect(screen.getByTestId('chart-embed-bar-line-dual-axis')).toHaveAttribute('data-width', '25'))

        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('编辑'))
        const ta = await enterSourceMode()
        expect(ta.value).toContain('"width": 25')
        expect(ta.value).toContain('```chart')
        expect(ta.value).toContain('# 需求说明')
    }, 30_000)

    it('查看模式：预览内联渲染图表，owner 可从「编辑图表」进设计器（不查实例）', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/2/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    content: `# 需求说明\n\n${blockOf('正文块图')}\n\n正文。\n`,
                    version_number: 1,
                    draft: null,
                    write_mode: 'direct',
                })),
        )
        renderEditor()
        const modeSwitch = await screen.findByTestId('doc-mode-switch')
        fireEvent.click(within(modeSwitch).getByText('查看'))

        expect(await screen.findByTestId('chart-embed-svg', {}, { timeout: 8000 })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('chart-embed-edit-0'))
        const title = (await screen.findByTestId('chart-designer-title')) as HTMLInputElement
        await waitFor(() => expect(title.value).toBe('正文块图'))
    }, 30_000)
})

describe('DocumentEditorPage 草稿 diff 与丢弃（ADR 0057）', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    /** 渲染一个带个人草稿的文档（草稿基于 v1，最新版本 v2） */
    async function renderWithDraft() {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    status: 'published',
                    content: '# 标题\n\n第一段。\n',
                    version_number: 2,
                    write_mode: 'direct',
                    draft: {
                        content: '# 标题\n\n第一段改。\n',
                        content_size: 20,
                        base_version_number: 1,
                        current_version_number: 2,
                        stale: true,
                        updated_at: '2026-02-01T00:00:00Z',
                    },
                })),
        )
        renderEditor()
        expect(await screen.findByTestId('doc-draft-tag')).toHaveTextContent('草稿已保存')
    }

    it('版本历史出现当前草稿条目并可看草稿 diff，原最新版本标记已发布（需求 0062）', async () => {
        await renderWithDraft()
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/draft/diff', () =>
                HttpResponse.json({
                    base_version: 1,
                    diff: '--- base\n+++ draft\n@@ -1,2 +1,2 @@\n-第一段。\n+第一段改。\n',
                    added: 1,
                    removed: 1,
                    stale: true,
                })),
            http.get('/api/v1/workspaces/:wid/documents/:docId/versions', () =>
                HttpResponse.json({
                    total: 2,
                    versions: [
                        { id: 2, version_number: 2, content_size: 18, content_hash: null, change_summary: '', change_type: 'manual', created_at: '2026-02-01T00:00:00Z', created_by_id: 1 },
                        { id: 1, version_number: 1, content_size: 16, content_hash: null, change_summary: '创建文档', change_type: 'manual', created_at: '2026-01-01T00:00:00Z', created_by_id: 1 },
                    ],
                })),
        )

        // 打开版本历史抽屉（顶栏版本按钮），草稿条目在顶部、原最新版本标记「已发布」
        fireEvent.click(screen.getByRole('button', { name: /版本/ }))
        expect(await screen.findByTestId('version-item-draft')).toBeInTheDocument()
        expect(screen.getByText('已发布')).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('version-diff-toggle-draft'))
        expect(await screen.findByTestId('document-diff')).toBeInTheDocument()
        expect(await screen.findByText('第一段改。')).toBeInTheDocument()
    })

    it('丢弃草稿：确认后调用 DELETE，编辑态重置并回到查看模式', async () => {
        let deleteCalls = 0
        server.use(
            http.delete('/api/v1/workspaces/:wid/documents/:docId/draft', () => {
                deleteCalls += 1
                return new HttpResponse(null, { status: 204 })
            }),
        )
        await renderWithDraft()

        fireEvent.click(await screen.findByTestId('doc-draft-discard-btn'))
        // Popconfirm 确认
        fireEvent.click(await screen.findByRole('button', { name: /^丢\s*弃$/ }))

        await waitFor(() => expect(deleteCalls).toBe(1))
        // 草稿标签与「待提交」标签均消失，回到查看模式
        await waitFor(() => expect(screen.queryByTestId('doc-draft-tag')).toBeNull())
        expect(screen.queryByTestId('doc-pending-tag')).toBeNull()
        expect(screen.getByTestId('doc-view-mode')).toBeInTheDocument()
    })

    it('丢弃草稿：取消确认不调用 DELETE', async () => {
        let deleteCalls = 0
        server.use(
            http.delete('/api/v1/workspaces/:wid/documents/:docId/draft', () => {
                deleteCalls += 1
                return new HttpResponse(null, { status: 204 })
            }),
        )
        await renderWithDraft()

        fireEvent.click(await screen.findByTestId('doc-draft-discard-btn'))
        fireEvent.click(await screen.findByRole('button', { name: /^取\s*消$/ }))
        expect(deleteCalls).toBe(0)
        expect(screen.getByTestId('doc-draft-tag')).toBeInTheDocument()
    })
})

describe('DocumentEditorPage 未配置大模型时隐藏 AI 入口（需求 0069）', () => {
    beforeEach(() => {
        server.resetHandlers()
        server.use(
            http.get('/api/v1/llm/config', () => HttpResponse.json({
                configured: false,
                base_url: '',
                model: '',
                has_api_key: false,
                system_prompt: '',
                default_system_prompt: '',
            })),
        )
    })

    it('桌面端：顶栏 AI 入口不渲染，编辑模式工具栏无 AI 改写入口', async () => {
        renderEditor()
        await screen.findByRole('heading', { level: 4, name: '需求说明' })
        await enterSourceMode()
        expect(screen.queryByTestId('doc-ai-entry')).toBeNull()
        expect(screen.queryByTestId('md-toolbar-ai-polish')).toBeNull()
    })

    it('窄屏：更多菜单中无 AI 摘要 / AI 标签建议项', async () => {
        setResponsiveState({ deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false, width: 390, height: 800 })
        renderEditor()
        await screen.findByRole('heading', { level: 4, name: '需求说明' })
        fireEvent.click(screen.getByTestId('doc-more-actions'))
        await waitFor(() => expect(screen.queryByText('AI 摘要')).toBeNull())
        await waitFor(() => expect(screen.queryByText('AI 标签建议')).toBeNull())
        // 菜单本身有内容（非整体未渲染的假通过）：查找替换项仍在
        expect(await screen.findByText('查找替换')).toBeInTheDocument()
        setResponsiveState({ deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true, width: 1280, height: 800 })
    })
})

describe('DocumentEditorPage 专注模式（需求 0096）', () => {
    beforeEach(() => {
        server.resetHandlers()
        document.body.classList.remove('cn-doc-focus', 'cn-doc-focus-view')
    })

    afterEach(() => {
        document.body.classList.remove('cn-doc-focus', 'cn-doc-focus-view')
    })

    it('查看态进入专注模式：隐藏常规顶栏 / 大纲，正文进入演讲样式，退出后恢复', async () => {
        renderEditor()
        await screen.findByRole('heading', { level: 4, name: '需求说明' })
        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))

        fireEvent.click(screen.getByTestId('doc-focus-toggle'))
        expect(await screen.findByTestId('doc-focus-bar')).toBeInTheDocument()
        expect(screen.getByTestId('doc-focus-mode')).toBeInTheDocument()
        expect(document.body.classList.contains('cn-doc-focus')).toBe(true)
        expect(document.body.classList.contains('cn-doc-focus-view')).toBe(true)
        // 常规操作区（查看 / 编辑切换、保存 / 提交）被极简条替换
        expect(screen.queryByTestId('doc-mode-switch')).not.toBeInTheDocument()
        expect(screen.queryByTestId('doc-save-btn')).not.toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-focus-exit'))
        await waitFor(() => expect(screen.queryByTestId('doc-focus-bar')).not.toBeInTheDocument())
        expect(document.body.classList.contains('cn-doc-focus')).toBe(false)
        expect(document.body.classList.contains('cn-doc-focus-view')).toBe(false)
        expect(await screen.findByTestId('doc-mode-switch')).toBeInTheDocument()
    })

    it('专注态可切到编辑并保留保存 / 提交；Esc 退出（非全屏兜底）', async () => {
        renderEditor()
        await screen.findByRole('heading', { level: 4, name: '需求说明' })
        fireEvent.click(screen.getByTestId('doc-focus-toggle'))
        const bar = await screen.findByTestId('doc-focus-bar')

        fireEvent.click(within(bar).getByText('编辑'))
        await waitFor(() => expect(document.body.classList.contains('cn-doc-focus-view')).toBe(false))
        expect(within(bar).getByText('草稿')).toBeInTheDocument()
        expect(within(bar).getByText('提交')).toBeInTheDocument()

        fireEvent.keyDown(window, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByTestId('doc-focus-bar')).not.toBeInTheDocument())
        expect(document.body.classList.contains('cn-doc-focus')).toBe(false)
    })

    it('全屏目标是 <html>：专注态提交弹窗仍然可见（弹层 portal 在全屏子树内）', async () => {
        const root = document.documentElement
        const originalRequest = Object.getOwnPropertyDescriptor(root, 'requestFullscreen')
        const originalCurrent = Object.getOwnPropertyDescriptor(document, 'fullscreenElement')
        let fullscreenEl: Element | null = null
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenEl })
        const requestSpy = vi.fn(() => {
            fullscreenEl = root
            document.dispatchEvent(new Event('fullscreenchange'))
            return Promise.resolve()
        })
        Object.defineProperty(root, 'requestFullscreen', {
            configurable: true,
            writable: true,
            value: requestSpy,
        })

        try {
            renderEditor()
            const ta = await enterSourceMode()
            await waitFor(() => expect(ta.value).toContain('需求说明'))
            fireEvent.change(ta, { target: { value: '# 需求说明\n\n专注态提交。\n' } })

            fireEvent.click(screen.getByTestId('doc-focus-toggle'))
            const bar = await screen.findByTestId('doc-focus-bar')
            await waitFor(() => expect(requestSpy).toHaveBeenCalledTimes(1))
            // 只对根元素请求全屏：antd 弹层 portal 到 body，根元素全屏才能把它们带进全屏
            expect(fullscreenEl).toBe(root)

            fireEvent.click(within(bar).getByTestId('doc-focus-submit'))
            const summary = await screen.findByTestId('doc-submit-summary')
            const page = screen.getByTestId('doc-focus-mode')
            // 弹窗不在页面容器里（所以只全屏页面容器时看不见），但在全屏子树内 → 可见
            expect(page.contains(summary)).toBe(false)
            expect(document.fullscreenElement?.contains(summary)).toBe(true)
        } finally {
            if (originalRequest) Object.defineProperty(root, 'requestFullscreen', originalRequest)
            else delete (root as unknown as Record<string, unknown>).requestFullscreen
            if (originalCurrent) Object.defineProperty(document, 'fullscreenElement', originalCurrent)
            else delete (document as unknown as Record<string, unknown>).fullscreenElement
        }
    })
})
