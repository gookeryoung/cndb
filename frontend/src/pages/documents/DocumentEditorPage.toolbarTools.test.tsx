/**
 * 窄屏工具栏 + Markdown 快捷工具 + 查找替换 + 插入图片等
 *
 * 由原 DocumentEditorPage.test.tsx 拆分而来：单文件 35s 是前端套件的临界路径
 * （单文件只能占一个 worker），拆分后按主题并行。共享装置见
 * ./documentEditorHarness.tsx，断言口径不变。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Routes, Route, useLocation } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { renderProviders } from '@/test/render-providers'
import DocumentEditorPage from './DocumentEditorPage'
import { mockUser, server } from '@/test/msw'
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


describe('DocumentEditorPage 窄屏工具栏', () => {
    beforeEach(() => {
        setResponsiveState({
            deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
            width: 390, height: 844,
        })
        // 文档详情/正文沿用 msw.ts 默认 handler（其 fixture 字段完整）
    })

    afterEach(() => {
        setResponsiveState({
            deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
            width: 1280, height: 800,
        })
    })

    it('窄屏不渲染常驻大纲栏，点「大纲」打开抽屉', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()
        expect(screen.queryByTestId('doc-outline-panel')).toBeNull()

        fireEvent.click(screen.getByTestId('doc-outline-toggle'))
        const drawer = await screen.findByRole('dialog')
        expect(within(drawer).getByTestId('doc-outline-item-0')).toHaveTextContent('需求说明')
    })

    it('只保留大纲 / 更多 / 保存，其余入口收进更多菜单并可触发', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        // 窄屏：桌面常显的次级入口不直接渲染
        expect(screen.queryByTestId('doc-cr-open')).toBeNull()
        expect(screen.queryByTestId('doc-links-open')).toBeNull()
        expect(screen.queryByTestId('doc-export-btn')).toBeNull()
        expect(screen.getByText(/大\s*纲/)).toBeInTheDocument()
        expect(screen.getByTestId('doc-save-btn')).toBeInTheDocument()
        expect(screen.getByTestId('doc-more-actions')).toBeInTheDocument()

        // 更多菜单承载次级入口（含导出子菜单）
        fireEvent.click(screen.getByTestId('doc-more-actions'))
        for (const label of ['反向链接', '文档链接', '插入表格引用', '标签', '修改申请', '版本', '导出']) {
            // 标签/修改申请/版本可能带数量后缀，用前缀正则匹配
            expect(await screen.findByText(new RegExp(`^${label}`))).toBeInTheDocument()
        }
    })

    it('编辑模式「更多」菜单含插入入口，点「插入表格引用」打开选表弹窗（ADR 0042）', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()
        // 默认编辑模式（draft 文档）：窄屏不渲染工具栏插入按钮，入口在菜单
        expect(screen.queryByTestId('md-toolbar-image')).toBeNull()
        expect(screen.queryByTestId('md-toolbar-table-ref')).toBeNull()

        fireEvent.click(screen.getByTestId('doc-more-actions'))
        expect(await screen.findByText('插入图片')).toBeInTheDocument()
        fireEvent.click(screen.getByText('插入表格引用'))
        expect(await screen.findByText('选择要引用的数据表')).toBeInTheDocument()
    })

    it('查看模式「更多」菜单不含插入入口（只读，ADR 0042）', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))
        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-more-actions'))
        // 次级入口仍在，写入口不出现
        expect(await screen.findByText(new RegExp('^反向链接'))).toBeInTheDocument()
        expect(screen.queryByText('插入图片')).toBeNull()
        expect(screen.queryByText('插入表格引用')).toBeNull()
    })

    it('更多菜单里的「文档链接」打开链接抽屉', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/2/links', () =>
                HttpResponse.json({
                    items: [{ title: '销售运营手册', document_id: 3, exists: true, broken: false }],
                    total: 1,
                    broken: 0,
                })),
        )
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByTestId('doc-more-actions'))
        fireEvent.click(await screen.findByText('文档链接'))

        await waitFor(() => expect(screen.getAllByText('文档链接').length).toBeGreaterThan(0))
        expect(await screen.findByText('已解析')).toBeInTheDocument()
    })

    it('窄屏用「查看 / 编辑」模式切换，单面板无左右分栏', async () => {
        renderEditor()
        await enterSourceMode()

        // 草稿文档默认编辑；窄屏不再有独立的分屏页签
        expect(screen.queryByTestId('doc-mobile-pane-switch')).toBeNull()
        expect(document.querySelector('.ant-splitter')).toBeNull()
        expect(screen.getByTestId('doc-editor-mode-switch')).toBeInTheDocument()
        expect(document.querySelector('.doc-md-preview')).toBeNull()

        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))
        await waitFor(() => expect(document.querySelector('.doc-md-preview')).toBeInTheDocument())
        expect(screen.queryByTestId('doc-editor-mode-switch')).toBeNull()

        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('编辑'))
        expect(await screen.findByTestId('doc-editor-mode-switch')).toBeInTheDocument()
    })

    it('桌面端同样使用模式切换，不再左右分栏', async () => {
        setResponsiveState({
            deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
            width: 1280, height: 800,
        })
        renderEditor()
        await enterSourceMode()

        expect(screen.queryByTestId('doc-mobile-pane-switch')).toBeNull()
        expect(document.querySelector('.ant-splitter')).toBeNull()
        expect(screen.getByTestId('doc-mode-switch')).toBeInTheDocument()
    })

    it('大纲点击锚点时先切到查看模式再定位', async () => {
        // 本 describe 默认窄屏，锚点用例需要桌面常驻大纲栏
        setResponsiveState({
            deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
            width: 1280, height: 800,
        })
        const scrollIntoView = vi.fn()
        Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView
        renderEditor()
        await enterSourceMode()

        // 桌面端大纲常驻：直接点栏内标题
        const panel = await screen.findByTestId('doc-outline-panel')
        fireEvent.click(within(panel).getByTestId('doc-outline-item-0'))

        await waitFor(() => expect(document.querySelector('.doc-md-preview')).toBeInTheDocument())
        await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    })

    it('桌面端保持全部按钮常显，不渲染更多入口', async () => {
        setResponsiveState({
            deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
            width: 1280, height: 800,
        })
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        expect(screen.getByTestId('doc-links-open')).toBeInTheDocument()
        expect(screen.getByTestId('doc-cr-open')).toBeInTheDocument()
        expect(screen.getByTestId('doc-export-btn')).toBeInTheDocument()
        expect(screen.queryByTestId('doc-more-actions')).toBeNull()
    })

describe('DocumentEditorPage Markdown 快捷工具', () => {
    it('点击工具栏「加粗」把选中文本包裹为 **…** 并保留选区', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        const original = ta.value
        ta.setSelectionRange(0, 2)

        fireEvent.click(screen.getByTestId('md-toolbar-bold'))

        await waitFor(() => expect(ta.value.startsWith(`**${original.slice(0, 2)}**`)).toBe(true))
        // 光标恢复到文字上（不是跳到末尾）
        await waitFor(() => {
            expect(ta.selectionStart).toBe(2)
            expect(ta.selectionEnd).toBe(4)
        })
    })

    it('Ctrl+B / Ctrl+I / Ctrl+K 快捷键生效', async () => {
        renderEditor()
        const ta = await enterSourceMode()

        ta.setSelectionRange(0, 1)
        fireEvent.keyDown(ta, { key: 'b', ctrlKey: true })
        await waitFor(() => expect(ta.value.startsWith('**')).toBe(true))

        const afterBold = ta.value
        // 文本域先于文档内容渲染：先等内容加载完再改标题，
        // 否则标题操作作用在空内容上（CI 上曾因此偶发 "expected false to be true"）
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(0))
        ta.setSelectionRange(0, 0)
        fireEvent.keyDown(ta, { key: 'i', ctrlKey: true })
        await waitFor(() => expect(ta.value).not.toBe(afterBold))

        ta.setSelectionRange(0, 3)
        fireEvent.keyDown(ta, { key: 'k', ctrlKey: true })
        await waitFor(() => expect(ta.value).toContain('](https://)'))
    })

    it('列表 / 引用 / 代码块按钮作用于整行', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        // 文本域先于文档内容渲染：先等内容加载完再改标题，
        // 否则标题操作作用在空内容上（CI 上曾因此偶发 "expected false to be true"）
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(0))
        ta.setSelectionRange(0, 0)

        fireEvent.click(screen.getByTestId('md-toolbar-ul'))
        await waitFor(() => expect(ta.value.startsWith('- ')).toBe(true))

        fireEvent.click(screen.getByTestId('md-toolbar-codeblock'))
        await waitFor(() => expect(ta.value).toContain('```'))
    })
})
})

describe('DocumentEditorPage 查看态查找（需求 0245）', () => {
    /** 切到查看模式并等预览挂载（mock 正文 '# 需求说明\n\n正文段落。\n'） */
    async function enterViewMode() {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()
        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))
        await waitFor(() => expect(document.querySelector('.doc-md-preview')).toBeInTheDocument())
    }

    it('查看态点击「更多 → 查找」打开查找条，且不带替换区', async () => {
        setResponsiveState({
            deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
            width: 390, height: 844,
        })
        await enterViewMode()

        expect(screen.queryByTestId('doc-find-bar')).toBeNull()
        fireEvent.click(screen.getByTestId('doc-more-actions'))
        // 查看态文案跟随模式：只查不替换
        fireEvent.click(await screen.findByText('查找'))

        expect(await screen.findByTestId('doc-find-bar')).toBeInTheDocument()
        expect(screen.queryByTestId('doc-find-replace')).toBeNull()
        expect(screen.queryByTestId('doc-find-replace-all')).toBeNull()
        expect(screen.queryByTestId('doc-find-replacement')).toBeNull()
    })

    it('查看态输入查询串：计数与预览区 mark 命中同步', async () => {
        setResponsiveState({
            deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
            width: 390, height: 844,
        })
        await enterViewMode()
        fireEvent.click(screen.getByTestId('doc-more-actions'))
        fireEvent.click(await screen.findByText('查找'))

        fireEvent.change(await screen.findByTestId('doc-find-input'), { target: { value: '正文' } })
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('1/1'))
        await waitFor(() =>
            expect(document.querySelectorAll('.doc-md-preview mark.cn-md-hit').length).toBe(1),
        )

        fireEvent.change(screen.getByTestId('doc-find-input'), { target: { value: '不存在的词' } })
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('无结果'))
        expect(document.querySelectorAll('.doc-md-preview mark.cn-md-hit').length).toBe(0)
    })

    it('查看态「下一个」按序号环绕并标记当前命中项', async () => {
        setResponsiveState({
            deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
            width: 390, height: 844,
        })
        await enterViewMode()
        fireEvent.click(screen.getByTestId('doc-more-actions'))
        fireEvent.click(await screen.findByText('查找'))

        fireEvent.change(await screen.findByTestId('doc-find-input'), { target: { value: '段落' } })
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('1/1'))

        fireEvent.click(screen.getByTestId('doc-find-next'))
        await waitFor(() =>
            expect(document.querySelectorAll('.doc-md-preview mark[data-current="true"]').length).toBe(1),
        )
        // 单处命中时环绕回自己
        fireEvent.click(screen.getByTestId('doc-find-next'))
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('1/1'))
    })

    it('查看态 Ctrl+F 打开查找条（编辑态仍由编辑器拦截）', async () => {
        await enterViewMode()
        expect(screen.queryByTestId('doc-find-bar')).toBeNull()
        fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
        expect(await screen.findByTestId('doc-find-bar')).toBeInTheDocument()
    })
})

describe('DocumentEditorPage 查找与替换', () => {
    // mock 正文为 '# 需求说明\n\n正文段落。\n'
    it('Ctrl+F 打开查找条并实时统计匹配数', async () => {
        renderEditor()
        const ta = await enterSourceMode()

        expect(screen.queryByTestId('doc-find-bar')).toBeNull()
        fireEvent.keyDown(ta, { key: 'f', ctrlKey: true })

        expect(await screen.findByTestId('doc-find-bar')).toBeInTheDocument()
        fireEvent.change(screen.getByTestId('doc-find-input'), { target: { value: '正文' } })
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('1/1'))

        fireEvent.change(screen.getByTestId('doc-find-input'), { target: { value: '不存在的词' } })
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('无结果'))
    })

    it('「下一个」定位匹配：textarea 选区落到匹配文字上', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        fireEvent.keyDown(ta, { key: 'f', ctrlKey: true })
        await screen.findByTestId('doc-find-bar')
        fireEvent.change(screen.getByTestId('doc-find-input'), { target: { value: '正文' } })

        fireEvent.click(screen.getByTestId('doc-find-next'))
        await waitFor(() => {
            expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe('正文')
        })
    })

    it('全部替换改写正文并提示处数，Esc 关闭查找条', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        fireEvent.keyDown(ta, { key: 'f', ctrlKey: true })
        await screen.findByTestId('doc-find-bar')
        fireEvent.change(screen.getByTestId('doc-find-input'), { target: { value: '段落' } })
        fireEvent.change(screen.getByTestId('doc-find-replacement'), { target: { value: '内容' } })

        const before = ta.value
        expect(before).toContain('段落')
        fireEvent.click(screen.getByTestId('doc-find-replace-all'))

        await waitFor(() => expect(ta.value).not.toBe(before))
        expect(ta.value).toContain('正文内容')
        expect(ta.value).not.toContain('段落')
        // 正文被改动 → 出现「草稿未保存」标签
        expect(screen.getByTestId('doc-draft-tag')).toHaveTextContent('草稿未保存')

        fireEvent.keyDown(ta, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByTestId('doc-find-bar')).toBeNull())
    })

    it('顶部不再有「查找」按钮；Ctrl+F 打开查找条后区分大小写开关影响匹配数', async () => {
        renderEditor()
        const ta = await enterSourceMode()

        // 查找入口收敛到快捷键（顶栏「查找」按钮已移除）
        expect(screen.queryByTestId('doc-find-open')).toBeNull()
        fireEvent.keyDown(ta, { key: 'f', ctrlKey: true })
        await screen.findByTestId('doc-find-bar')
        // 写入混合大小写文本，便于验证大小写开关
        fireEvent.change(ta, { target: { value: 'Alpha alpha ALPHA' } })
        fireEvent.change(screen.getByTestId('doc-find-input'), { target: { value: 'alpha' } })
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('1/3'))

        fireEvent.click(screen.getByTestId('doc-find-case'))
        await waitFor(() => expect(screen.getByTestId('doc-find-count')).toHaveTextContent('1/1'))
    })
})

describe('DocumentEditorPage 路径面包屑', () => {
    function renderWithListProbe(route = '/w/10/documents/2') {
        function Probe() {
            const loc = useLocation()
            return <div data-testid="list-location">{loc.pathname + loc.search}</div>
        }
        return renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<Probe />} />
                <Route path="/w/:wid/documents/:docId" element={<DocumentEditorPage />} />
            </Routes>,
            { route, initialAuth: { user: mockUser, token: 'fake-token' } },
        )
    }

    it('展示祖先路径（文档 / 文件夹），点击文件夹跳到该文件夹列表', async () => {
        renderWithListProbe()

        const crumb = await screen.findByTestId('doc-path-crumb')
        expect(crumb).toHaveTextContent('文档')
        expect(crumb).toHaveTextContent('产品文档')

        fireEvent.click(within(crumb).getByText('产品文档'))
        await waitFor(() => expect(screen.getByTestId('list-location')).toHaveTextContent('/w/10/documents?parent=1'))
    })

    it('点击「文档」回到总览（不带 parent 参数）', async () => {
        renderWithListProbe()

        const crumb = await screen.findByTestId('doc-path-crumb')
        fireEvent.click(within(crumb).getByText('文档'))
        await waitFor(() => {
            const loc = screen.getByTestId('list-location')
            expect(loc).toHaveTextContent('/w/10/documents')
            expect(loc.textContent).not.toContain('parent=')
        })
    })
})

describe('DocumentEditorPage 插入图片', () => {
    it('选择图片后上传到工作区文件存储，并在光标处插入站内引用', async () => {
        const hits: string[] = []
        server.use(
            http.post('/api/v1/workspaces/10/files', ({ request }) => {
                hits.push(request.url)
                return HttpResponse.json(
                    { file_key: 'abc123.png', filename: 'arch.png', size: 4, mime_type: 'image/png' },
                    { status: 201 },
                )
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        // 光标放到正文末尾
        ta.setSelectionRange(ta.value.length, ta.value.length)

        const input = screen.getByTestId('doc-image-input') as HTMLInputElement
        const file = new File([new Uint8Array([137, 80, 78, 71])], 'arch.png', { type: 'image/png' })
        // jsdom 中 input.files 只读：注入后触发 change（与真实选择文件同一条链路）
        Object.defineProperty(input, 'files', { value: [file], configurable: true })
        fireEvent.change(input)

        await waitFor(() => expect(hits).toHaveLength(1))
        await waitFor(() => expect(ta.value).toContain('![arch.png](file:abc123.png)'))
        // 插入后标记为未保存
        expect(screen.getByTestId('doc-draft-tag')).toHaveTextContent('草稿未保存')
    })

    it('上传失败时不改动正文（请求已发起但不插入引用）', async () => {
        const hits: string[] = []
        server.use(
            http.post('/api/v1/workspaces/10/files', ({ request }) => {
                hits.push(request.url)
                return new HttpResponse(null, { status: 500 })
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        const before = ta.value

        const input = screen.getByTestId('doc-image-input') as HTMLInputElement
        const file = new File([new Uint8Array([137, 80, 78, 71])], 'x.png', { type: 'image/png' })
        Object.defineProperty(input, 'files', { value: [file], configurable: true })
        fireEvent.change(input)

        await waitFor(() => expect(hits).toHaveLength(1))
        // 失败路径不得改动正文、不得出现未保存标记
        expect(ta.value).toBe(before)
        expect(screen.queryByText('草稿未保存')).toBeNull()
    })

describe('DocumentEditorPage 粘贴图片与状态栏', () => {
    /** 构造带图片文件的剪贴板事件（jsdom 无 ClipboardEvent 构造器，手工拼 payload） */
    function pasteImage(ta: HTMLTextAreaElement, files: File[], plain = '') {
        const items = files.map(f => ({
            kind: 'file',
            type: f.type,
            getAsFile: () => f,
        }))
        // jsdom 的 ClipboardEvent.clipboardData 为只读，手工构造事件后挂载 payload
        const event = new Event('paste', { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'clipboardData', {
            value: {
                items,
                getData: () => plain,
                types: files.length > 0 ? ['Files'] : ['text/plain'],
            },
        })
        fireEvent(ta, event)
    }

    it('粘贴图片：直接上传并插入站内引用', async () => {
        const hits: string[] = []
        server.use(
            http.post('/api/v1/workspaces/10/files', ({ request }) => {
                hits.push(request.url)
                return HttpResponse.json(
                    { file_key: 'paste-1.png', filename: 'pasted.png', size: 4, mime_type: 'image/png' },
                    { status: 201 },
                )
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        ta.setSelectionRange(ta.value.length, ta.value.length)

        const file = new File([new Uint8Array([137, 80, 78, 71])], 'pasted.png', { type: 'image/png' })
        pasteImage(ta, [file])

        await waitFor(() => expect(hits).toHaveLength(1))
        await waitFor(() => expect(ta.value).toContain('![pasted.png](file:paste-1.png)'))
    })

    it('粘贴纯文本：不上传、不拦截默认行为', async () => {
        let hits = 0
        server.use(
            http.post('/api/v1/workspaces/10/files', () => {
                hits += 1
                return HttpResponse.json({ file_key: 'x.png', filename: 'x.png' }, { status: 201 })
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()

        pasteImage(ta, [], '普通文本')

        await new Promise(r => setTimeout(r, 200))
        expect(hits).toBe(0)
    })

    it('一次粘贴多张图片：按顺序上传并插入多条引用', async () => {
        const keys = ['a1.png', 'b2.png']
        let seq = 0
        server.use(
            http.post('/api/v1/workspaces/10/files', () => {
                const key = keys[Math.min(seq, keys.length - 1)]
                seq += 1
                return HttpResponse.json({ file_key: key, filename: key, size: 4, mime_type: 'image/png' }, { status: 201 })
            }),
        )
        renderEditor()
        const ta = await enterSourceMode()
        ta.setSelectionRange(ta.value.length, ta.value.length)

        const f1 = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' })
        const f2 = new File([new Uint8Array([2])], 'b.png', { type: 'image/png' })
        pasteImage(ta, [f1, f2])

        await waitFor(() => expect(ta.value).toContain('![a.png](file:a1.png)'))
        await waitFor(() => expect(ta.value).toContain('![b.png](file:b2.png)'))
        // 两条引用都在（函数式插入不会互相覆盖）
        expect(ta.value.indexOf('![a.png]')).toBeLessThan(ta.value.indexOf('![b.png]'))
    })

    it('状态栏实时展示字数 / 行数', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        const stats = await screen.findByTestId('doc-stats')
        // 初始正文 '# 需求说明\n\n正文段落。\n'
        expect(stats.textContent).toMatch(/\d+ 字 · \d+ 行/)

        fireEvent.change(ta, { target: { value: '第一行\n第二行' } })
        await waitFor(() => expect(screen.getByTestId('doc-stats')).toHaveTextContent('7 字 · 2 行'))
    })

    it('查看态展示总字数与预计阅读时长', async () => {
        renderEditor()
        // 草稿默认进编辑态，先切到查看再断言阅读态状态栏
        fireEvent.click(within(await screen.findByTestId('doc-mode-switch')).getByText('查看'))
        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()

        const stats = await screen.findByTestId('doc-stats')
        // 与编辑态同口径：字数 · 行数 · 预计阅读时长
        expect(stats.textContent).toMatch(/\d+ 字 · \d+ 行 · 约 \d+ 分钟/)
    })
})

describe('DocumentEditorPage 最近打开记录', () => {
    it('打开文档后写入本地最近打开历史', async () => {
        window.localStorage.removeItem('cndb_recent_docs_v1:10')
        renderEditor()
        await enterSourceMode()

        await waitFor(() => {
            const raw = window.localStorage.getItem('cndb_recent_docs_v1:10')
            expect(raw).toBeTruthy()
            expect(JSON.parse(raw as string)[0]).toMatchObject({ id: 2, title: '需求说明' })
        })
    })
})

describe('DocumentEditorPage 表格骨架与标题层级', () => {
    it('工具栏表格下拉：按预设插入 Markdown 表格骨架到光标处', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        ta.setSelectionRange(ta.value.length, ta.value.length)

        fireEvent.click(screen.getByTestId('md-toolbar-table'))
        fireEvent.click(await screen.findByText('2 列 × 2 行'))

        await waitFor(() => expect(ta.value).toContain('| 列 1 | 列 2 |'))
        expect(ta.value).toContain('| --- | --- |')
        expect(ta.value.split('\n').filter(l => l.startsWith('| \u00a0')).length).toBe(2)
        // 插入后标记未保存
        expect(screen.getByTestId('doc-draft-tag')).toHaveTextContent('草稿未保存')
    })

    it('工具栏标题下拉：所选行变为三级标题', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        // 光标放在第一行（# 需求说明）
        // 文本域先于文档内容渲染：先等内容加载完再改标题，
        // 否则标题操作作用在空内容上（CI 上曾因此偶发 "expected false to be true"）
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(0))
        ta.setSelectionRange(0, 0)

        fireEvent.click(screen.getByTestId('md-toolbar-heading'))
        fireEvent.click(await screen.findByText('三级标题'))

        await waitFor(() => expect(ta.value.startsWith('### 需求说明')).toBe(true))
    })

    it('工具栏标题下拉「正文」：取消已有标题', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        // 文本域先于文档内容渲染：先等内容加载完再改标题，
        // 否则标题操作作用在空内容上（CI 上曾因此偶发 "expected false to be true"）
        await waitFor(() => expect(ta.value.length).toBeGreaterThan(0))
        ta.setSelectionRange(0, 0)

        fireEvent.click(screen.getByTestId('md-toolbar-heading'))
        fireEvent.click(await screen.findByText('正文'))

        await waitFor(() => expect(ta.value.startsWith('需求说明')).toBe(true))
    })
})
})
