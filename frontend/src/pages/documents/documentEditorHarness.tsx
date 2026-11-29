/**
 * 文档编辑器页面测试的共享装置（harness）.
 *
 * 原本这些内容是 `DocumentEditorPage.test.tsx` 的头部，被 21 个 describe 共用。
 * 该文件单跑约 35s，是前端全量套件的临界路径（单文件只能在一个 worker 内串行），
 * 因此按主题拆成多个测试文件；页面渲染、路由探针、响应式桩与常用交互工具统一放这里，
 * 拆分后的文件只保留各自用例，**断言口径不变**。
 *
 * 注意：`vi.mock` 只在**声明它的测试文件**里生效，放在本模块里对导入方无效
 * （vitest 只在测试文件的模块作用域注册 mock）。因此每个拆分文件都要自己写一段
 * `vi.mock('@/hooks/useResponsive', ...)`，用下面的 `responsiveStub` 作为共享可变态。
 */
import { fireEvent, screen, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import DocumentEditorPage from './DocumentEditorPage'
import { renderProviders } from '@/test/render-providers'
import type { RenderResult } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { mockUser } from '@/test/msw'
import type { ResponsiveState } from '@/hooks/useResponsive'

export const DESKTOP_STATE: ResponsiveState = {
    deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
    width: 1280, height: 800,
}

export const MOBILE_STATE: ResponsiveState = {
    deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
    width: 390, height: 844,
}

/** 共享可变响应式档位：各测试文件用自己的 vi.mock 读取它 */
export const responsiveStub: { value: ResponsiveState } = { value: DESKTOP_STATE }

export function setResponsiveState(next: ResponsiveState) {
    responsiveStub.value = next
}

export function resetResponsiveState() {
    responsiveStub.value = DESKTOP_STATE
}

/** 每个拆分测试文件应原样复制的 mock 片段（vi.mock 必须在测试文件里声明）：
 *
 * ```ts
 * import { responsiveStub } from './documentEditorHarness'
 * vi.mock('@/hooks/useResponsive', async () => {
 *     const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
 *     return { ...actual, useResponsive: () => responsiveStub.value }
 * })
 * vi.mock('./PptxPreview', () => ({ default: ({ title }: { title: string }) => <div data-testid="pptx-preview-stub">{title}</div> }))
 * vi.mock('./PptxSlideshow', () => ({ default: ({ onClose }: { onClose: () => void }) => (
 *     <div data-testid="pptx-slideshow-stub"><button type="button" onClick={onClose}>退出放映</button></div>) }))
 * ```
 */

const AUTH = { initialAuth: { user: mockUser, token: 'fake-token' } } as const

type RenderOut = RenderResult & { queryClient: QueryClient }

export function renderEditor(route = '/w/10/documents/2'): RenderOut {
    return renderProviders(
        <Routes>
            <Route path="/w/:wid/documents/:docId" element={<DocumentEditorPage />} />
        </Routes>,
        { route, ...AUTH },
    )
}

/** jsdom 无布局引擎：给元素装上可控的滚动尺寸与位置（scrollTop 可直接读写） */
export function mockScrollBox(el: HTMLElement, scrollHeight: number, clientHeight: number) {
    let top = 0
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
        configurable: true,
        get: () => top,
        set: (v: number) => { top = v },
    })
}

/** 打开 antd Select 的下拉：须在内部 combobox 上触发 mousedown（root 上不生效） */
export function openSelect(select: HTMLElement) {
    fireEvent.mouseDown(within(select).getByRole('combobox'))
}

/** MarkdownLiveEditor 是 React.lazy（动态 import chunk）：CI 上 4 worker 并行时首帧常超过
 *  默认 1s 的 findBy 窗口，`源码` 按钮 / textarea 短暂不存在就被误判成功能回归。
 *  这里统一给 5s 挂载窗口，断言本身不变。 */
export const EDITOR_MOUNT_TIMEOUT = 5000

/** 等编辑器挂载完成后的源码 textarea */
export function findSourceTextarea(): Promise<HTMLTextAreaElement> {
    return screen.findByPlaceholderText(
        '输入 Markdown 内容…',
        {},
        { timeout: EDITOR_MOUNT_TIMEOUT },
    ) as Promise<HTMLTextAreaElement>
}

/** 切到「源码」模式：既有断言基于 textarea（实时预览用 CodeMirror，无法直接读写 value） */
export async function enterSourceMode() {
    fireEvent.click(await screen.findByText('源码', {}, { timeout: EDITOR_MOUNT_TIMEOUT }))
    return findSourceTextarea()
}

/** 位置探针：展示当前 pathname 供跳转断言 */
export function LocationProbe() {
    const loc = useLocation()
    return <div data-testid="editor-location">{`${loc.pathname}${loc.search}`}</div>
}

/** 带图谱路由的探针渲染：断言「在图谱中查看」跳转带 ?focus=&depth=（0182 C4） */
export function renderEditorWithGraphProbe(route = '/w/10/documents/2'): RenderOut {
    return renderProviders(
        <Routes>
            <Route
                path="/w/:wid/documents/:docId"
                element={
                    <>
                        <DocumentEditorPage />
                        <LocationProbe />
                    </>
                }
            />
            <Route path="/w/:wid/documents/graph" element={<LocationProbe />} />
        </Routes>,
        { route, ...AUTH },
    )
}

/** 带位置探针的编辑器渲染：跳转类用例（双链 / 反链）断言 URL 变化 */
export function renderEditorWithProbe(route = '/w/10/documents/2'): RenderOut {
    return renderProviders(
        <Routes>
            <Route
                path="/w/:wid/documents/:docId"
                element={
                    <>
                        <DocumentEditorPage />
                        <LocationProbe />
                    </>
                }
            />
        </Routes>,
        { route, ...AUTH },
    )
}
