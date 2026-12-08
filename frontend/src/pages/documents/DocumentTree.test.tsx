/**
 * 文档结构树测试 —— 组树纯函数 + 组件交互（展开导航 / 新建 / 重命名 / 移动 / 删除）.
 */

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Routes, Route, Outlet, useLocation } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import DocumentTree, {
    ancestorChain,
    buildDocTree,
    descendantIds,
    flattenVisibleIds,
    planDropMove,
    planMultiDrag,
} from './DocumentTree'
import { renderProviders } from '@/test/render-providers'
import { mockDocuments, mockUser, server } from '@/test/msw'
import type { DocumentItem } from '@/api/documents'

// ─────────────── 纯函数 ───────────────

describe('buildDocTree 组树', () => {
    it('按 parent_id 组装层级：根 → 文件夹 → 子项', () => {
        const tree = buildDocTree(mockDocuments)
        expect(tree).toHaveLength(1)
        expect(tree[0].title).toBe('产品文档')
        expect(tree[0].children.map(c => c.title)).toEqual(['需求说明', '会议纪要'])
    })

    it('孤儿节点（父不在列表中）挂到根，不丢失', () => {
        const orphan: DocumentItem = { ...mockDocuments[2], id: 9, parent_id: 404 }
        const tree = buildDocTree([...mockDocuments, orphan])
        const rootTitles = tree.map(n => n.title)
        expect(rootTitles).toContain('会议纪要')
        expect(tree).toHaveLength(2)
    })
})

describe('ancestorChain 祖先链', () => {
    it('返回从根到自身的完整链路', () => {
        const chain = ancestorChain(mockDocuments, 2)
        expect(chain.map(n => n.id)).toEqual([1, 2])
    })

    it('目标不存在时返回空链', () => {
        expect(ancestorChain(mockDocuments, 999)).toEqual([])
    })
})

describe('descendantIds 子孙集合', () => {
    it('含自身与全部子孙（用于移动环检测）', () => {
        const tree = buildDocTree(mockDocuments)
        expect(descendantIds(tree[0]).sort()).toEqual([1, 2, 3])
    })
})

describe('flattenVisibleIds 可见顺序（需求 0199 C4）', () => {
    it('未展开的子树不进入顺序，展开后按前序插入', () => {
        const tree = buildDocTree(mockDocuments)
        const nodes = tree.map(node => ({
            key: node.id,
            title: node.title,
            children: node.children.length > 0 ? node.children.map(c => ({ key: c.id, title: c.title })) : undefined,
        }))
        expect(flattenVisibleIds(nodes, new Set())).toEqual([1])
        expect(flattenVisibleIds(nodes, new Set(['1']))).toEqual([1, 2, 3])
    })
})

describe('planMultiDrag 多选拖拽（需求 0199 C6）', () => {
    const tree = buildDocTree(mockDocuments)

    it('勾选的多项都移到目标父级', () => {
        const ops = planMultiDrag(tree, [2, 3], 1, 0)
        expect(ops).toEqual([
            { id: 2, parent_id: 1 },
            { id: 3, parent_id: 1 },
        ])
    })

    it('拖到根层同级位置时 parent_id 为空（移回根目录）', () => {
        // 目标 1 是根文件夹，rel=1 → 新父级 = 目标的父级 = null
        const ops = planMultiDrag(tree, [2], 1, 1)
        expect(ops).toEqual([{ id: 2, parent_id: undefined }])
    })

    it('目标非文件夹 / 全部落在目标子树内时整体拦截', () => {
        // rel=0 要求目标是文件夹：2 是文档
        expect(planMultiDrag(tree, [3], 2, 0)).toBeNull()
        // 只勾了父文件夹 1，拖进它自己的子文件夹 3 → 全被防环过滤 → 拦截
        expect(planMultiDrag(tree, [1], 3, 0)).toBeNull()
        // 混合勾选时只跳过落在子树内的项，其余照常移动
        expect(planMultiDrag(tree, [1, 2], 3, 0)).toEqual([{ id: 2, parent_id: 3 }])
    })
})

describe('planDropMove 拖拽规划', () => {
    const tree = buildDocTree(mockDocuments)

    it('rel=0 成为文件夹子节点：生成 parent 变更操作', () => {
        // 需求说明(2) 拖入会议纪要(3)：父变更，追加后 sort 仍为 0 无变化
        expect(planDropMove(tree, 2, 3, 0)).toEqual([{ id: 2, parent_id: 3 }])
    })

    it('rel=1 移到目标之后：仅生成发生变化的 sort_order', () => {
        // 需求说明(2) 移到会议纪要(3) 之后：同级顺序对调，两项 sort 均变化
        expect(planDropMove(tree, 2, 3, 1)).toEqual([
            { id: 3, sort_order: 0 },
            { id: 2, sort_order: 1 },
        ])
    })

    it('移到根目录：parent_id 使用 0 约定（null 语义为不更新）', () => {
        const rootDoc: DocumentItem = { ...mockDocuments[1], id: 4, parent_id: null, sort_order: 1 }
        const tree2 = buildDocTree([...mockDocuments, rootDoc])
        // 需求说明(2) 拖到根级散文档(4) 之后：移出文件夹回到根
        expect(planDropMove(tree2, 2, 4, 1)).toEqual([
            { id: 2, parent_id: 0 },
            { id: 2, sort_order: 2 },
        ])
    })

    it('拖到自身或自身子孙：环检测拦截返回 null', () => {
        expect(planDropMove(tree, 1, 1, 0)).toBeNull()
        expect(planDropMove(tree, 1, 2, 0)).toBeNull()
        expect(planDropMove(tree, 1, 3, 0)).toBeNull()
    })

    it('rel=0 但目标非文件夹：拦截返回 null', () => {
        expect(planDropMove(tree, 3, 2, 0)).toBeNull()
    })

    it('落点即当前位置：不产生操作（幂等）', () => {
        // 会议纪要(3) 已在需求说明(2) 之后，原位放置无操作
        expect(planDropMove(tree, 3, 2, 1)).toEqual([])
    })
})

// ─────────────── 组件交互 ───────────────

/** 编辑页路由桩：展示当前 pathname 供导航断言 */
function EditorStub() {
    const loc = useLocation()
    return <div data-testid="doc-editor-stub">{loc.pathname}</div>
}

/** 树宿主：模拟 DocumentsLayout —— 树常驻 + Outlet 承接内容区 */
function TreeHost({ onNavigate }: { onNavigate?: () => void }) {
    return (
        <>
            <DocumentTree onNavigate={onNavigate} />
            <Outlet />
        </>
    )
}

function renderTree(route = '/w/10/documents') {
    // 嵌套路由：树在 /w/:wid 段常驻渲染（路由内取 useParams），内容区经 Outlet 切换
    return renderProviders(
        <Routes>
            <Route path="/w/:wid" element={<TreeHost />}>
                <Route path="documents" element={<span data-testid="doc-list-stub" />} />
                <Route path="documents/:docId" element={<EditorStub />} />
            </Route>
        </Routes>,
        { route, initialAuth: { user: mockUser, token: 'fake-token' } },
    )
}

describe('DocumentTree 组件', () => {
    it('文档节点按格式渲染图标：PDF / 图片 / Markdown 形状与配色不同（ADR 0025）', async () => {
        // 覆盖默认 mock：根级三个不同格式的文档
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({
                    items: [
                        { ...mockDocuments[1], id: 21, title: '报告', content_type: 'pdf', asset_mime: 'application/pdf' },
                        { ...mockDocuments[1], id: 22, title: '封面', content_type: 'image', asset_mime: 'image/png' },
                        { ...mockDocuments[1], id: 23, title: '笔记', content_type: 'markdown' },
                    ],
                }),
            ),
        )
        renderTree()

        const pdf = await screen.findByTestId('doc-tree-format-21')
        const image = screen.getByTestId('doc-tree-format-22')
        const md = screen.getByTestId('doc-tree-format-23')
        expect(pdf).toHaveAttribute('aria-label', '格式：PDF')
        expect(image).toHaveAttribute('aria-label', '格式：图片')
        expect(md).toHaveAttribute('aria-label', '格式：Markdown')
        // 格式专属色：三者配色互不相同
        const colors = [pdf, image, md].map(node => node.getAttribute('style'))
        expect(new Set(colors).size).toBe(3)
    })

    it('渲染根级文件夹，点击展开后显示子节点，点击文档导航到编辑页', async () => {
        renderTree()

        // 根级文件夹可见（默认折叠）
        expect(await screen.findByTestId('doc-tree-folder-1')).toBeVisible()

        // 点击文件夹标题展开（expandAction=click）
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible()
        })

        // 点击文档节点 → 导航到编辑页
        fireEvent.click(screen.getByTestId('doc-tree-doc-2'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-editor-stub')).toHaveTextContent('/w/10/documents/2')
        })
    })

    it('编辑页上下文（?docId 路由）选中态对应当前文档并自动展开祖先链', async () => {
        renderTree('/w/10/documents/2')

        // 祖先链自动展开：子文档直接可见
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible()
        })
        // 选中节点带 ant-tree-node-selected 类
        expect(
            screen.getByTestId('doc-tree-doc-2').closest('.ant-tree-treenode'),
        ).toHaveClass('ant-tree-treenode-selected')
    })

    it('树内过滤：关键词命中分支保留，未命中节点隐藏', async () => {
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible()
        })

        // 过滤"会议"：仅命中的「会议纪要」分支保留
        fireEvent.change(screen.getByTestId('doc-tree-filter'), { target: { value: '会议' } })
        await waitFor(() => {
            expect(screen.queryByTestId('doc-tree-doc-2')).toBeNull()
        })
        expect(screen.getByTestId('doc-tree-folder-1')).toBeVisible()

        // 过滤命中子项时父链保留（分支剪枝语义）
        fireEvent.change(screen.getByTestId('doc-tree-filter'), { target: { value: '需求' } })
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible()
        })
    })

    it('排序菜单：切换「名称 A → Z」后同级重排，并写入本地偏好', async () => {
        // 三个根级文档，后端按 sort_order 返回（zeta → Alpha → mid）
        const roots: DocumentItem[] = ['zeta', 'Alpha', 'mid'].map((title, i) => ({
            ...mockDocuments[1],
            id: 20 + i,
            parent_id: null,
            title,
            sort_order: i,
        }))
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({ items: roots })),
        )
        renderTree()
        await screen.findByTestId('doc-tree-doc-20')

        const order = () => screen.getAllByTestId(/^doc-tree-doc-\d+$/).map(el => el.textContent)
        // 默认「手动排序」：保持后端顺序
        expect(order()).toEqual(['zeta', 'Alpha', 'mid'])

        fireEvent.click(screen.getByTestId('doc-tree-sort'))
        fireEvent.click(await screen.findByText('名称 A → Z'))

        await waitFor(() => expect(order()).toEqual(['Alpha', 'mid', 'zeta']))
        expect(localStorage.getItem('cn-doc-tree-sort')).toBe('name-asc')
    })

    it('排序偏好从本地读取：进入页面即按上次排序渲染', async () => {
        localStorage.setItem('cn-doc-tree-sort', 'name-desc')
        const roots: DocumentItem[] = ['Alpha', 'zeta'].map((title, i) => ({
            ...mockDocuments[1],
            id: 30 + i,
            parent_id: null,
            title,
            sort_order: i,
        }))
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({ items: roots })),
        )
        renderTree()
        await screen.findByTestId('doc-tree-doc-30')

        await waitFor(() => {
            expect(screen.getAllByTestId(/^doc-tree-doc-\d+$/).map(el => el.textContent))
                .toEqual(['zeta', 'Alpha'])
        })
    })

    it('新建文档：工具栏入口 → 与列表页同一个弹窗 → 创建成功并跳转编辑页', async () => {
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')

        fireEvent.click(screen.getByTestId('doc-tree-new-doc'))
        const input = await screen.findByTestId('doc-create-title')
        fireEvent.change(input, { target: { value: '新文档' } })
        fireEvent.click(screen.getByTestId('doc-create-submit'))

        // POST 成功（msw 返回 id=99）→ 导航到新文档编辑页
        await waitFor(() => {
            expect(screen.getByTestId('doc-editor-stub')).toHaveTextContent('/w/10/documents/99')
        })
    })

    it('树内新建默认白板，切到流程图后提交 content_type=bpmn（需求 0250 / 0241 C4）', async () => {
        const posted: Array<Record<string, unknown>> = []
        server.use(
            http.post('/api/v1/workspaces/:wid/documents', async ({ request }) => {
                const body = await request.json() as Record<string, unknown>
                posted.push(body)
                return HttpResponse.json(
                    { id: 99, title: body.title, content_type: body.content_type, is_folder: false },
                    { status: 201 },
                )
            }),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')

        fireEvent.click(screen.getByTestId('doc-tree-new-doc'))
        // 0250：默认类别是白板（与列表页同一弹窗、同一默认值）
        expect(await screen.findByTestId('doc-create-type-scene')).toHaveAttribute('aria-selected', 'true')

        fireEvent.click(screen.getByTestId('doc-create-type-bpmn'))
        fireEvent.change(screen.getByTestId('doc-create-title'), { target: { value: '流程一号' } })
        fireEvent.click(screen.getByTestId('doc-create-submit'))

        await waitFor(() => expect(posted.length).toBe(1))
        expect(posted[0].content_type).toBe('bpmn')
        expect(String(posted[0].content)).toContain('bpmn:definitions')
    })

    it('新建文件夹不显示类别选择（文件夹不是体裁）', async () => {
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')

        fireEvent.click(screen.getByTestId('doc-tree-new-folder'))
        await screen.findByTestId('doc-tree-dialog-input')
        expect(screen.queryByTestId('doc-create-types')).toBeNull()
    })

    it('右键文档节点：重命名就地编辑，回车提交 PATCH title（需求 0197）', async () => {
        const bodies: unknown[] = []
        server.use(
            http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json(mockDocuments[1])
            }),
        )
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible()
        })

        // 右键文档节点 → 菜单出现
        fireEvent.contextMenu(screen.getByTestId('doc-tree-doc-2'))
        fireEvent.click(await screen.findByText('重命名'))

        // 就地输入框回填原标题，改为新标题后回车提交（不再弹 Modal）
        const input = await screen.findByTestId('doc-tree-rename-input')
        expect(input).toHaveValue('需求说明')
        fireEvent.change(input, { target: { value: '需求说明-v2' } })
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })

        await waitFor(() => {
            expect(bodies).toEqual([{ title: '需求说明-v2' }])
        })
    })

    it('节点悬停铅笔就地改名；Esc 取消不发请求（需求 0197 C1/C2）', async () => {
        const bodies: unknown[] = []
        server.use(
            http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json(mockDocuments[1])
            }),
        )
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        const pencil = screen.getByTestId('doc-tree-rename-btn-2')
        expect(pencil).toHaveAttribute('aria-label', '重命名：需求说明')
        fireEvent.click(pencil)

        const input = await screen.findByTestId('doc-tree-rename-input')
        expect(input).toHaveValue('需求说明')
        fireEvent.change(input, { target: { value: '放弃的标题' } })
        fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' })

        await waitFor(() => expect(screen.queryByTestId('doc-tree-rename-input')).toBeNull())
        expect(bodies).toEqual([])
    })

    it('F2 对最近点击的节点进入就地编辑并提交（需求 0197 C3）', async () => {
        const bodies: unknown[] = []
        server.use(
            http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json(mockDocuments[1])
            }),
        )
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        // 点节点即记录 F2 落点（点击文档会导航，测试里仍可用）
        fireEvent.click(screen.getByTestId('doc-tree-doc-2'))
        fireEvent.keyDown(screen.getByTestId('document-tree'), { key: 'F2', code: 'F2' })

        const input = await screen.findByTestId('doc-tree-rename-input')
        fireEvent.change(input, { target: { value: '需求说明-v3' } })
        fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })
        await waitFor(() => expect(bodies).toEqual([{ title: '需求说明-v3' }]))
    })

    it('viewer 无铅笔入口、F2 无响应（需求 0197 C5）', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/capabilities', () =>
                HttpResponse.json({
                    data_role: 'viewer',
                    team_role: null,
                    capabilities: ['READ'],
                    sources: { data: 'workspace_member:viewer' },
                })),
        )
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        expect(screen.queryByTestId('doc-tree-rename-btn-2')).toBeNull()
        fireEvent.click(screen.getByTestId('doc-tree-doc-2'))
        fireEvent.keyDown(screen.getByTestId('document-tree'), { key: 'F2', code: 'F2' })
        expect(screen.queryByTestId('doc-tree-rename-input')).toBeNull()
    })

    /** 取某节点行的勾选框（antd 渲染为 role=checkbox 的 span） */
    function checkboxOf(nodeTestId: string): HTMLElement {
        const row = screen.getByTestId(nodeTestId).closest('.ant-tree-treenode') as HTMLElement
        return within(row).getByRole('checkbox') as HTMLElement
    }

    it('勾选两个节点出现批量条，点击节点仍导航（需求 0199 C4/C5）', async () => {
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        expect(screen.queryByTestId('doc-tree-batch-bar')).toBeNull()
        fireEvent.click(checkboxOf('doc-tree-doc-2'))
        fireEvent.click(checkboxOf('doc-tree-folder-3'))
        const bar = await screen.findByTestId('doc-tree-batch-bar')
        expect(bar).toHaveTextContent('已选 2 项')

        // 勾选不影响点击导航语义（勾选框与标题是两条独立路径）
        fireEvent.click(screen.getByTestId('doc-tree-doc-2'))
        await waitFor(() =>
            expect(screen.getByTestId('doc-editor-stub')).toHaveTextContent('/w/10/documents/2'))
    })

    it('Shift+勾选按可见顺序区间勾选（需求 0199 C4）', async () => {
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        // 可见顺序 = [1, 2, 3]：锚点 1，Shift 勾到 3 → 区间内三个节点全部勾上
        fireEvent.click(checkboxOf('doc-tree-folder-1'))
        expect(screen.getByTestId('doc-tree-batch-bar')).toHaveTextContent('已选 1 项')
        fireEvent.click(checkboxOf('doc-tree-folder-3'), { shiftKey: true })

        const bar = await screen.findByTestId('doc-tree-batch-bar')
        expect(bar).toHaveTextContent('已选 3 项')
        expect(checkboxOf('doc-tree-doc-2')).toBeChecked()
    })

    it('批量条：删除提交 action=delete 与勾选 ids（需求 0199 C5）', async () => {
        const payloads: unknown[] = []
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/batch', async ({ request }) => {
                payloads.push(await request.json())
                return HttpResponse.json({ action: 'delete', updated: 2, skipped: [] })
            }),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        fireEvent.click(checkboxOf('doc-tree-doc-2'))
        fireEvent.click(checkboxOf('doc-tree-folder-3'))
        await screen.findByTestId('doc-tree-batch-bar')
        fireEvent.click(screen.getByTestId('doc-tree-batch-delete'))
        fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }))

        await waitFor(() => expect(payloads).toEqual([{ action: 'delete', ids: [2, 3] }]))
    })

    it('批量条：移动打开目标选择并提交 action=move（需求 0199 C5）', async () => {
        const payloads: unknown[] = []
        server.use(
            http.post('/api/v1/workspaces/:wid/documents/batch', async ({ request }) => {
                payloads.push(await request.json())
                return HttpResponse.json({ action: 'move', updated: 1, skipped: [] })
            }),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        fireEvent.click(checkboxOf('doc-tree-doc-2'))
        await screen.findByTestId('doc-tree-batch-bar')
        fireEvent.click(screen.getByTestId('doc-tree-batch-move'))
        // 默认目标（根目录）直接确认
        fireEvent.click(await screen.findByRole('button', { name: /^移\s*动$/ }))

        await waitFor(() => expect(payloads).toEqual([{ action: 'move', ids: [2], parent_id: 0 }]))
    })

    it('右键文件夹：移动到根目录提交 PATCH parent_id=0（移回根的约定）', async () => {
        const bodies: unknown[] = []
        server.use(
            http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ request }) => {
                bodies.push(await request.json())
                return HttpResponse.json(mockDocuments[2])
            }),
        )
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.contextMenu(screen.getByTestId('doc-tree-folder-1'))
        fireEvent.click(await screen.findByText('移动到…'))

        // 弹窗内 TreeSelect 默认值 = 当前 parent（根 → 0），直接确认即移回根
        await screen.findByText('移动「产品文档」到…')
        fireEvent.click(screen.getByRole('button', { name: /^移\s*动$/ }))

        await waitFor(() => {
            expect(bodies).toEqual([{ parent_id: 0 }])
        })
    })

    it('右键节点：删除弹确认框，确认后调用 DELETE', async () => {
        const deleted: string[] = []
        server.use(
            http.delete('/api/v1/workspaces/:wid/documents/:docId', ({ params }) => {
                deleted.push(String(params.docId))
                return HttpResponse.json({ id: 1, deleted: true })
            }),
        )
        renderTree()

        const folder = await screen.findByTestId('doc-tree-folder-1')
        fireEvent.contextMenu(folder)
        // 菜单项文本无插空（antd 仅对 Button 两字文本加空格）
        fireEvent.click(await screen.findByText('删除'))

        // Modal.confirm 弹出：确认删除（Button 两字文本渲染为「删 除」）
        const okBtn = await screen.findByRole('button', { name: /^删\s*除$/ })
        fireEvent.click(okBtn)

        await waitFor(() => {
            expect(deleted).toEqual(['1'])
        })
    })

    it('空树渲染 Empty 引导', async () => {
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({ items: [] })),
        )
        renderTree()

        expect(await screen.findByText('暂无文档')).toBeVisible()
    })

    it('无效工作区（wid 非数字）不渲染', () => {
        const { container } = renderProviders(
            <Routes>
                <Route path="/w/:wid/documents" element={<DocumentTree />} />
            </Routes>,
            { route: '/w/abc/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
        )
        expect(container.querySelector('[data-testid="document-tree"]')).toBeNull()
    })

    it('onNavigate 回调：点击文档导航后触发（移动端抽屉收起）', async () => {
        const onNavigate = vi.fn()
        renderProviders(
            <Routes>
                <Route path="/w/:wid" element={<TreeHost onNavigate={onNavigate} />}>
                    <Route path="documents" element={<span data-testid="doc-list-stub" />} />
                    <Route path="documents/:docId" element={<EditorStub />} />
                </Route>
            </Routes>,
            { route: '/w/10/documents', initialAuth: { user: mockUser, token: 'fake-token' } },
        )

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible()
        })
        fireEvent.click(screen.getByTestId('doc-tree-doc-2'))
        await waitFor(() => {
            expect(onNavigate).toHaveBeenCalled()
        })
    })
})

describe('DocumentTree 拖拽整理', () => {
    /** 拖拽 fixture：根级文件夹 A（含 doc1 与子文件夹 B）+ 根级散文档 doc2 */
    const dragDocs: DocumentItem[] = [
        { ...mockDocuments[0], id: 1, title: 'A' },
        { ...mockDocuments[1], id: 2, title: 'doc1' },
        { ...mockDocuments[2], id: 3, title: 'B' },
        { ...mockDocuments[1], id: 4, title: 'doc2', parent_id: null, sort_order: 1 },
    ]

    /** 取树节点标题对应的可拖拽 selector 元素 */
    const wrapperOf = (testid: string) =>
        screen.getByTestId(testid).closest('.ant-tree-node-content-wrapper') as HTMLElement

    it('按名称排序时拖拽仍可改父级：只提交 parent_id（同级换位被忽略）', async () => {
        localStorage.setItem('cn-doc-tree-sort', 'name-asc')
        const patches: Array<{ id: string; body: unknown }> = []
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({ items: dragDocs })),
            http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ params, request }) => {
                patches.push({ id: String(params.docId), body: await request.json() })
                return HttpResponse.json(dragDocs[3])
            }),
        )
        renderTree()

        fireEvent.click(await screen.findByTestId('doc-tree-folder-1'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-folder-3')).toBeVisible()
        })

        fireEvent.dragStart(wrapperOf('doc-tree-doc-4'))
        fireEvent.dragEnter(wrapperOf('doc-tree-folder-3'))
        fireEvent.dragOver(wrapperOf('doc-tree-folder-3'))
        fireEvent.drop(wrapperOf('doc-tree-folder-3'))
        fireEvent.dragEnd(wrapperOf('doc-tree-doc-4'))

        // 排序档下 sort_order 无意义 → 只保留 parent_id 变更
        await waitFor(() => {
            expect(patches).toEqual([{ id: '4', body: { parent_id: 3 } }])
        })
    })

    it('拖 doc2 到子文件夹 B 之后：提交移动与排序两次 PATCH', async () => {
        const patches: Array<{ id: string; body: unknown }> = []
        server.use(
            http.get('/api/v1/workspaces/:wid/documents/tree', () =>
                HttpResponse.json({ items: dragDocs })),
            http.patch('/api/v1/workspaces/:wid/documents/:docId', async ({ params, request }) => {
                patches.push({ id: String(params.docId), body: await request.json() })
                return HttpResponse.json(dragDocs[3])
            }),
        )
        renderTree()

        // 展开 A 使子文件夹 B 可见
        fireEvent.click(await screen.findByTestId('doc-tree-folder-1'))
        await waitFor(() => {
            expect(screen.getByTestId('doc-tree-folder-3')).toBeVisible()
        })

        // HTML5 拖拽事件序列：拖起 doc2 → 移入 B 上方 → 释放在 B 上
        // （jsdom 无法测量真实缩进 indent=0，rc-tree 回退为「放入目标内部」语义）
        fireEvent.dragStart(wrapperOf('doc-tree-doc-4'))
        fireEvent.dragEnter(wrapperOf('doc-tree-folder-3'))
        fireEvent.dragOver(wrapperOf('doc-tree-folder-3'))
        fireEvent.drop(wrapperOf('doc-tree-folder-3'))
        fireEvent.dragEnd(wrapperOf('doc-tree-doc-4'))

        // 规划结果：doc2 从根移入 B（parent null→3）且成为其唯一子项（sort_order 0）
        await waitFor(() => {
            expect(patches).toEqual([
                { id: '4', body: { parent_id: 3 } },
                { id: '4', body: { sort_order: 0 } },
            ])
        })
    })

describe('DocumentTree 个人置顶', () => {
    it('置顶节点展示置顶标记；未置顶节点不展示', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({
                    items: mockDocuments.map(d => ({ ...d, pinned: d.id === 2 })),
                })),
        )
        renderTree()

        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        expect(screen.getByTestId('doc-tree-pinned-2')).toBeInTheDocument()
        expect(screen.queryByTestId('doc-tree-pinned-3')).toBeNull()
    })

    it('节点「更多」按钮（触摸可达）打开菜单，可置顶并调用 API', async () => {
        let pinCalls = 0
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({ items: mockDocuments.map(d => ({ ...d, pinned: false })) })),
            http.post('/api/v1/workspaces/10/documents/2/pin', () => {
                pinCalls += 1
                return HttpResponse.json({ document_id: 2, pinned: true })
            }),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        fireEvent.click(screen.getByTestId('doc-tree-more-2'))
        fireEvent.click(await screen.findByText('置顶'))

        await waitFor(() => expect(pinCalls).toBe(1))
    })

    it('已置顶节点的菜单项为「取消置顶」并调用 DELETE', async () => {
        let unpinCalls = 0
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({ items: mockDocuments.map(d => ({ ...d, pinned: d.id === 2 })) })),
            http.delete('/api/v1/workspaces/10/documents/2/pin', () => {
                unpinCalls += 1
                return new HttpResponse(null, { status: 204 })
            }),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        fireEvent.click(screen.getByTestId('doc-tree-more-2'))
        fireEvent.click(await screen.findByText('取消置顶'))

        await waitFor(() => expect(unpinCalls).toBe(1))
    })
})
})

describe('可见性提示', () => {
    it('未发布且未授权的文档显示「仅自己可见」并说明原因', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({
                    items: mockDocuments.map(d =>
                        d.id === 2
                            ? { ...d, status: 'draft' as const, visibility: 'private' as const }
                            : d,
                    ),
                }),
            ),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        const mark = screen.getByTestId('doc-visibility-2')
        expect(mark).toHaveAttribute('aria-label', '仅自己可见')
        fireEvent.mouseEnter(mark)
        // 提示文案要说明"同事看不到"，避免误以为文档丢了
        expect(await screen.findByText(/仅你与工作区所有者可见/)).toBeInTheDocument()
    })

    it('已发布文档不显示可见性标记（成员均可见，无需提示）', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({
                    items: mockDocuments.map(d =>
                        d.id === 2 ? { ...d, status: 'published' as const, visibility: 'workspace' as const } : d,
                    ),
                }),
            ),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        expect(screen.queryByTestId('doc-visibility-2')).toBeNull()
    })
})

describe('状态图标', () => {
    /** 取状态图标的 antd 图标名（anticon-xxx），用于断言不同状态图标不同 */
    const iconName = (id: number) => {
        const icon = screen.getByTestId(`doc-status-${id}`)
        const cls = Array.from(icon.classList).find(c => c.startsWith('anticon-'))
        return cls ?? ''
    }

    it('草稿与已发布使用不同图标，颜色分别沿用灰 / 绿', async () => {
        // 根级追加一篇已发布文档（id 3 是文件夹，无状态图标）
        const publishedDoc: DocumentItem = {
            ...mockDocuments[1],
            id: 4,
            parent_id: null,
            title: '已发布文档',
            status: 'published',
            sort_order: 1,
        }
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({
                    items: mockDocuments.map(d => (d.id === 2 ? { ...d, status: 'draft' as const } : d)).concat(publishedDoc),
                }),
            ),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        // 图标不同（草稿是笔、已发布是对勾）
        expect(iconName(2)).not.toBe(iconName(4))
        expect(iconName(2)).toContain('edit')
        expect(iconName(4)).toContain('check-circle')

        // 无障碍标签带状态文案
        expect(screen.getByTestId('doc-status-2')).toHaveAttribute('aria-label', '文档状态：草稿')
        expect(screen.getByTestId('doc-status-4')).toHaveAttribute('aria-label', '文档状态：已发布')
    })

    it('归档状态使用独立图标（橙色）', async () => {
        server.use(
            http.get('/api/v1/workspaces/10/documents/tree', () =>
                HttpResponse.json({
                    items: mockDocuments.map(d =>
                        d.id === 2 ? { ...d, status: 'archived' as const } : d,
                    ),
                }),
            ),
        )
        renderTree()
        await screen.findByTestId('doc-tree-folder-1')
        fireEvent.click(screen.getByTestId('doc-tree-folder-1'))
        await waitFor(() => expect(screen.getByTestId('doc-tree-doc-2')).toBeVisible())

        expect(iconName(2)).toContain('inbox')
        expect(screen.getByTestId('doc-status-2')).toHaveAttribute('aria-label', '文档状态：归档')
    })
})
