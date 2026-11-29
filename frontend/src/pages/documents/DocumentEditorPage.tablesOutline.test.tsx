/**
 * 数据表动态引用 + 大纲面板
 *
 * 由原 DocumentEditorPage.test.tsx 拆分而来：单文件 35s 是前端套件的临界路径
 * （单文件只能占一个 worker），拆分后按主题并行。共享装置见
 * ./documentEditorHarness.tsx，断言口径不变。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { message } from 'antd'
import { OUTLINE_PREFS_KEY } from './outlinePrefs'
import { mockDocuments, mockTable, server } from '@/test/msw'
import {
  enterSourceMode,
  openSelect,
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


describe('DocumentEditorPage 数据表动态引用', () => {
    beforeEach(() => {
        server.resetHandlers()
    })

    it('插入辅助：选表弹窗 → 插入占位符到光标处，预览侧动态渲染', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))

        // 打开插入弹窗
        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        expect(await screen.findByText('选择要引用的数据表')).toBeInTheDocument()

        // 选择「客户表」（下拉选项）：等表列表 query 就绪后打开下拉
        const combo = await screen.findByTestId('insert-table-select')
        openSelect(combo)
        fireEvent.click(await screen.findByText('客户表'))

        // 确认插入（「插入」按钮）；成功提示带可读名（0071）
        const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never)
        fireEvent.click(screen.getByRole('button', { name: /^插\s*入$/ }))
        await waitFor(() => {
            expect(successSpy).toHaveBeenCalledWith('已插入数据表引用：客户表')
        })

        // 编辑区出现占位符且独占首段（光标在文首时插到最前，随后空行分隔正文）
        await waitFor(() => {
            expect(ta.value.startsWith('{{table:100}}')).toBe(true)
        })

        // 切到查看模式：预览侧动态渲染数据表（行数据出现即视为渲染成功；表名与 Select 选项重名不唯一）
        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))
        // 数据行需「表详情 → 行数据」两次串行请求后才渲染；CI 高负载下默认 1s 的 findBy
        // 等待偶发超时（曾整例顶到 10s 上限）。放宽等待窗口并给整例留出余量，消除抖动。
        expect(await screen.findByText('张三', {}, { timeout: 8000 })).toBeInTheDocument()
        expect(screen.getByText('李四')).toBeInTheDocument()
    }, 30_000)

    it('未选择表时插入按钮禁用', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        const okBtn = await screen.findByRole('button', { name: /^插\s*入$/ })
        expect(okBtn).toBeDisabled()
    })

    it('选表后可选视图，插入带 view 参数的占位符（ADR 0045）', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))

        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        const tableCombo = await screen.findByTestId('insert-table-select')
        const viewCombo = screen.getByTestId('insert-table-view')
        // 未选表时视图下拉禁用
        expect(viewCombo.className).toContain('ant-select-disabled')

        openSelect(tableCombo)
        fireEvent.click(await screen.findByText('客户表'))
        await waitFor(() => expect(viewCombo.className).not.toContain('ant-select-disabled'))

        // 视图选项来自 viewApi.list（mockViews：全部数据 / id=200）
        openSelect(viewCombo)
        fireEvent.click(await screen.findByText('全部数据'))

        // message 提示（0071）：用 spy 断言，规避 portal 渲染时序
        const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never)
        fireEvent.click(screen.getByRole('button', { name: /^插\s*入$/ }))
        await waitFor(() => {
            expect(ta.value.startsWith('{{table:100|view=200}}')).toBe(true)
        })
        await waitFor(() => {
            expect(successSpy).toHaveBeenCalledWith('已插入数据表引用：客户表 · 全部数据')
        })
    }, 30_000)

    it('插入时可预设显示宽度：非 75 才写入 width 参数（ADR 0051）', async () => {
        renderEditor()
        const ta = await enterSourceMode()
        await waitFor(() => expect(ta.value).toContain('需求说明'))

        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        const tableCombo = await screen.findByTestId('insert-table-select')
        openSelect(tableCombo)
        fireEvent.click(await screen.findByText('客户表'))

        const widthInput = screen.getByTestId('insert-table-width') as HTMLInputElement
        fireEvent.change(widthInput, { target: { value: '50' } })
        fireEvent.blur(widthInput)
        fireEvent.click(screen.getByRole('button', { name: /^插\s*入$/ }))

        await waitFor(() => {
            expect(ta.value.startsWith('{{table:100|width=50}}')).toBe(true)
        })
    }, 30_000)

    it('切换数据表后清空已选视图（ADR 0045）', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/tables', () =>
                HttpResponse.json([
                    mockTable,
                    { ...mockTable, id: 101, name: '订单表' },
                ])),
        )
        renderEditor()
        await enterSourceMode()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        const tableCombo = await screen.findByTestId('insert-table-select')
        openSelect(tableCombo)
        fireEvent.click(await screen.findByText('客户表'))

        const viewCombo = screen.getByTestId('insert-table-view')
        openSelect(viewCombo)
        fireEvent.click(await screen.findByText('全部数据'))
        await waitFor(() =>
            expect(viewCombo.querySelector('.ant-select-content')?.textContent).toContain('全部数据'))

        // 换表：已选视图应被清空
        openSelect(tableCombo)
        fireEvent.click(await screen.findByText('订单表'))
        // antd 6 单选清空后 .ant-select-content 失去 has-value 类（无 selection-item 包装）
        await waitFor(() =>
            expect(viewCombo.querySelector('.ant-select-content')).not.toHaveClass('ant-select-content-has-value'))
    }, 30_000)

    it('关闭弹窗后重开不残留已选表（ADR 0045）', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        const tableCombo = await screen.findByTestId('insert-table-select')
        openSelect(tableCombo)
        fireEvent.click(await screen.findByText('客户表'))
        fireEvent.click(screen.getByRole('button', { name: /^取\s*消$/ }))

        fireEvent.click(screen.getByRole('button', { name: /插入表格引用/ }))
        expect(await screen.findByText('选择要引用的数据表')).toBeInTheDocument()
        // 重开后不残留已选表 / 视图
        await waitFor(() =>
            expect(
                // antd 6：单选有值时 .ant-select-content 带 has-value 类
                screen.getAllByTestId('insert-table-select').filter(el => el.querySelector('.ant-select-content-has-value')),
            ).toHaveLength(0))
        expect(screen.getByRole('button', { name: /^插\s*入$/ })).toBeDisabled()
    }, 30_000)

    it('查看模式不出现插入图片 / 插入表格引用入口（只读，ADR 0042）', async () => {
        renderEditor()
        expect(await screen.findByRole('heading', { level: 4, name: '需求说明' })).toBeInTheDocument()
        // 默认编辑模式（draft 文档）：两个插入入口在编辑工具栏
        expect(screen.getByTestId('md-toolbar-image')).toBeInTheDocument()
        expect(screen.getByTestId('md-toolbar-table-ref')).toBeInTheDocument()

        // 切到查看模式：编辑工具栏连同插入入口一起消失，顶栏也不再出现
        fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByText('查看'))
        expect(await screen.findByTestId('doc-view-mode')).toBeInTheDocument()
        expect(screen.queryByTestId('md-toolbar')).toBeNull()
        expect(screen.queryByTestId('md-toolbar-image')).toBeNull()
        expect(screen.queryByTestId('md-toolbar-table-ref')).toBeNull()
        expect(screen.queryByRole('button', { name: /插入表格引用/ })).toBeNull()
        expect(screen.queryByRole('button', { name: /图片/ })).toBeNull()
    })
})

describe('DocumentEditorPage 大纲面板', () => {
    beforeEach(() => {
        server.resetHandlers()
        // 多级标题文档：大纲与预览锚点的数据源
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
                HttpResponse.json({
                    ...mockDocuments[1],
                    content: '# 需求说明\n\n## 背景\n\n正文。\n\n## 目标\n\n### 细分\n',
                    version_number: 1,
                })),
        )
    })

    it('桌面端默认常驻大纲栏：实时解析标题层级，点击定位预览锚点', async () => {
        // jsdom 无 scrollIntoView，mock 捕获调用
        const scrollIntoView = vi.fn()
        Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView
        renderEditor()

        // 顶栏大纲按钮显示条目数（4 个标题）
        expect(await screen.findByRole('button', { name: /大纲\s*\(4\)/ })).toBeInTheDocument()

        // 默认展开：不点按钮即可看到层级条目，且不渲染遮罩抽屉
        const panel = await screen.findByTestId('doc-outline-panel')
        expect(within(panel).getByTestId('doc-outline-item-0')).toHaveTextContent('需求说明')
        expect(within(panel).getByTestId('doc-outline-item-1')).toHaveTextContent('背景')
        expect(within(panel).getByTestId('doc-outline-item-3')).toHaveTextContent('细分')
        expect(document.querySelector('.ant-drawer')).toBeNull()

        // 预览侧锚点在切到查看模式后才渲染（草稿文档默认编辑模式）
        expect(document.getElementById('doc-h-目标')).toBeNull()

        // 点击「目标」：切到查看模式并滚动定位到对应锚点
        fireEvent.click(within(panel).getByTestId('doc-outline-item-2'))
        await waitFor(() => {
            expect(document.getElementById('doc-h-目标')).toBeInTheDocument()
            expect(scrollIntoView).toHaveBeenCalled()
        })
    })

    it('编辑输入实时更新大纲（未保存也生效）', async () => {
        renderEditor()
        expect(await screen.findByRole('button', { name: /大纲\s*\(4\)/ })).toBeInTheDocument()

        const panel = await screen.findByTestId('doc-outline-panel')
        const ta = await enterSourceMode()
        fireEvent.change(ta, { target: { value: '# 新标题\n\n正文' } })
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /大纲\s*\(1\)/ })).toBeInTheDocument()
            expect(within(panel).getByTestId('doc-outline-item-0')).toHaveTextContent('新标题')
        })
    })

    it('顶栏按钮收起 / 展开右侧大纲栏，并记忆展开态', async () => {
        renderEditor()
        expect(await screen.findByTestId('doc-outline-panel')).toBeInTheDocument()
        expect(screen.getByTestId('doc-outline-toggle')).toHaveAttribute('aria-expanded', 'true')

        fireEvent.click(screen.getByTestId('doc-outline-toggle'))
        expect(screen.queryByTestId('doc-outline-panel')).toBeNull()
        expect(screen.getByTestId('doc-outline-toggle')).toHaveAttribute('aria-expanded', 'false')
        expect(JSON.parse(localStorage.getItem(OUTLINE_PREFS_KEY) ?? '{}')).toMatchObject({ open: false })

        fireEvent.click(screen.getByTestId('doc-outline-toggle'))
        expect(await screen.findByTestId('doc-outline-panel')).toBeInTheDocument()
        expect(screen.getByTestId('doc-outline-toggle')).toHaveAttribute('aria-expanded', 'true')
    })

    it('拖拽手柄缩窄大纲栏：实时预览、边界 clamp、松手落定并持久化', async () => {
        renderEditor()
        const panel = await screen.findByTestId('doc-outline-panel')
        expect(panel.style.width).toBe('240px')

        const handle = screen.getByTestId('doc-outline-resizer')
        // 向右拖 60px → 240 - 60 = 180（最小宽度）
        fireEvent.mouseDown(handle, { button: 0, clientX: 500 })
        fireEvent.mouseMove(document, { clientX: 560 })
        await waitFor(() => expect(screen.getByTestId('doc-outline-panel').style.width).toBe('180px'))
        fireEvent.mouseUp(document)
        expect(document.body.style.userSelect).toBe('')
        expect(JSON.parse(localStorage.getItem(OUTLINE_PREFS_KEY) ?? '{}')).toMatchObject({ width: 180 })

        // 向左拖 300px → 180 + 300 超出上限，clamp 到 400
        fireEvent.mouseDown(screen.getByTestId('doc-outline-resizer'), { button: 0, clientX: 500 })
        fireEvent.mouseMove(document, { clientX: 200 })
        await waitFor(() => expect(screen.getByTestId('doc-outline-panel').style.width).toBe('400px'))
        fireEvent.mouseUp(document)
        expect(JSON.parse(localStorage.getItem(OUTLINE_PREFS_KEY) ?? '{}')).toMatchObject({ width: 400 })
    })

    it('拖拽手柄支持键盘调宽（方向键 / Home / End）', async () => {
        renderEditor()
        expect(await screen.findByTestId('doc-outline-panel')).toHaveStyle({ width: '240px' })

        fireEvent.keyDown(screen.getByTestId('doc-outline-resizer'), { key: 'ArrowLeft' })
        await waitFor(() => expect(screen.getByTestId('doc-outline-panel').style.width).toBe('256px'))
        fireEvent.keyDown(screen.getByTestId('doc-outline-resizer'), { key: 'ArrowRight' })
        await waitFor(() => expect(screen.getByTestId('doc-outline-panel').style.width).toBe('240px'))
        fireEvent.keyDown(screen.getByTestId('doc-outline-resizer'), { key: 'Home' })
        await waitFor(() => expect(screen.getByTestId('doc-outline-panel').style.width).toBe('180px'))
        fireEvent.keyDown(screen.getByTestId('doc-outline-resizer'), { key: 'End' })
        await waitFor(() => expect(screen.getByTestId('doc-outline-panel').style.width).toBe('400px'))
        expect(JSON.parse(localStorage.getItem(OUTLINE_PREFS_KEY) ?? '{}')).toMatchObject({ width: 400 })
    })
})
