/** DesignStructureNav 测试 —— 设计侧栏「产品列表 ↔ 结构树」两态（ADR 0109 D2 / D4 / D5）
 *
 * 覆盖：列表态（搜索 / 类型筛选 / 新建 / 改名 / 删除 / viewer 门控）、
 * 选产品就地切树态且 URL 变化、返回列表不改 URL、
 * 结构树（根 = 产品 / 懒加载大纲 / 层级 / ?line= 定位 / 缓存优先 / 历史快照 / 依赖陈旧 / use 源文件）。
 */

import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import DesignStructureNav from './DesignStructureNav'
import {
  clearHiddenKeys, getHiddenKeys, setHiddenKeys, subscribeHiddenKeys,
} from './designVisibility'
import { renderProviders } from '@/test/render-providers'
import { mockWorkspace, server } from '@/test/msw'
import type { DesignDetail, DesignListItem, DesignOutlineNode } from '@/api'

const AUTH = { initialAuth: { user: null, token: 'fake' } }

const DESIGN: DesignListItem = {
  id: 20,
  workspace_id: 10,
  title: '小车',
  description: '',
  kind: 'assembly',
  file_key: 'rover',
  folder: '',
  dependencies_stale: false,
  version_count: 2,
  created_at: '2026-10-01T08:00:00Z',
  updated_at: '2026-10-02T08:00:00Z',
}

/** 系统级大纲：system rover → 组件 chassis（差集 → 立方体 + 圆柱）+ 顶层零件球体 */
const OUTLINE: DesignOutlineNode[] = [{
  kind: 'system',
  name: 'rover',
  line: 27,
  col: 1,
  children: [
    {
      kind: 'assembly',
      name: 'chassis',
      line: 28,
      col: 3,
      children: [{
        kind: 'group',
        op: 'difference',
        line: 21,
        col: 3,
        children: [
          { kind: 'part', primitive: 'box', line: 22, col: 5 },
          { kind: 'part', primitive: 'cyl', line: 23, col: 27 },
        ],
      }],
    },
    { kind: 'part', primitive: 'sphere', line: 34, col: 3 },
  ],
}]

function EditorStub() {
  const loc = useLocation()
  return <div data-testid="editor-stub">{loc.pathname}{loc.search}</div>
}

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="location-probe">{loc.pathname}</div>
}

function renderNav(route: string) {
  return renderProviders(
    <>
      <Routes>
        <Route path="/w/:wid/design" element={<DesignStructureNav workspaceId="10" />} />
      <Route
        path="/w/:wid/design/library/:moduleId"
        element={<><DesignStructureNav workspaceId="10" /><EditorStub /></>}
      />
      <Route
        path="/w/:wid/design/:designId"
        element={<><DesignStructureNav workspaceId="10" /><EditorStub /></>}
      />
      <Route path="*" element={<EditorStub />} />
      </Routes>
      <LocationProbe />
    </>,
    { route, ...AUTH },
  )
}

function useListHandler(items: DesignListItem[] = [DESIGN]) {
  server.use(http.get('/api/v1/workspaces/10/designs', () => HttpResponse.json(items)))
}

function useOutlineHandler(source: 'compiled' | 'content' = 'compiled') {
  server.use(http.get('/api/v1/workspaces/10/designs/:designId/outline', ({ params }) => {
    const designId = Number(params.designId)
    return HttpResponse.json({
      design_id: designId,
      version_number: 2,
      outline: { children: designId === 20 ? OUTLINE : [] },
      source,
    })
  }))
}

/** 4 个同级零件的系统（需求 0193 P6 回归：中间项勾选不得波及后面的兄弟） */
const SIBLINGS_DESIGN_ID = 22
const SIBLING_KEYS = [0, 1, 2, 3].map(index => `design-${SIBLINGS_DESIGN_ID}-0-${index}`)
const SIBLINGS_OUTLINE: DesignOutlineNode[] = [{
  kind: 'system',
  name: 'rover',
  line: 10,
  col: 1,
  children: [
    { kind: 'part', primitive: 'box', line: 11, col: 3 },
    { kind: 'part', primitive: 'cyl', line: 12, col: 3 },
    { kind: 'part', primitive: 'sphere', line: 13, col: 3 },
    { kind: 'part', primitive: 'cone', line: 14, col: 3 },
  ],
}]

function useSiblingsHandler() {
  server.use(http.get('/api/v1/workspaces/10/designs', () => HttpResponse.json([
    { ...DESIGN, id: SIBLINGS_DESIGN_ID },
  ])))
  server.use(http.get('/api/v1/workspaces/10/designs/:designId/outline', ({ params }) =>
    HttpResponse.json({
      design_id: Number(params.designId),
      version_number: 2,
      outline: { children: SIBLINGS_OUTLINE },
      source: 'compiled',
    })))
}

function useViewerHandler() {
  server.use(http.get('/api/v1/workspaces/10', () => HttpResponse.json({
    ...mockWorkspace, id: 10, current_user_role: 'viewer',
  })))
}

/** 点击树节点展开箭头（antd 展开动画窗口约 600ms 会吞下一次点击，先等待） */
async function expandNode(testId: string) {
  await new Promise(resolve => setTimeout(resolve, 600))
  const switcher = screen.getByTestId(testId)
    .closest('.ant-tree-treenode')
    ?.querySelector('.ant-tree-switcher')
  expect(switcher).toBeTruthy()
  fireEvent.click(switcher as Element)
  await waitFor(() => {
    expect(screen.getByTestId(testId).closest('.ant-tree-treenode')?.getAttribute('aria-expanded')).toBe('true')
  })
}

async function openRowMenu(title: string) {
  fireEvent.click(await screen.findByLabelText(`${title} 操作`))
  return screen.findAllByRole('menuitem')
}

describe('设计侧栏 · 产品列表态（ADR 0109 D2 / C4）', () => {
  it('根页渲染产品列表：名称 / 类型 / 版本 / 更新时间，不渲染结构树', async () => {
    useListHandler()
    renderNav('/w/10/design')

    expect(await screen.findByTestId('design-products-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('design-outline-panel')).toBeNull()
    expect(await screen.findByTestId('design-row-20')).toHaveTextContent('小车')
    expect(screen.getByTestId('design-row-20')).toHaveTextContent('装配')
    expect(screen.getByTestId('design-row-20')).toHaveTextContent('v2')
    expect(screen.getByTestId('design-row-20')).toHaveTextContent('2026')
    expect(screen.getByTestId('design-nav-filter')).toBeInTheDocument()
    expect(screen.getByTestId('design-kind-filter')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /新建设计/ })).toBeInTheDocument()
  })

  it('标题搜索与类型筛选只收窄列表，不影响 Content', async () => {
    useListHandler([
      DESIGN,
      { ...DESIGN, id: 21, title: '法兰板', kind: 'part' },
    ])
    renderNav('/w/10/design')

    fireEvent.change(await screen.findByTestId('design-nav-filter'), { target: { value: '小车' } })
    await waitFor(() => expect(screen.queryByTestId('design-row-21')).toBeNull())
    expect(screen.getByTestId('design-row-20')).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('design-nav-filter'), { target: { value: '' } })
    fireEvent.click(within(screen.getByTestId('design-kind-filter')).getByText('零件'))
    await waitFor(() => expect(screen.queryByTestId('design-row-20')).toBeNull())
    expect(screen.getByTestId('design-row-21')).toBeInTheDocument()
  })

  it('筛选条件按工作区会话记忆：刷新后恢复搜索词并继续收窄列表', async () => {
    sessionStorage.setItem('cndb_design_nav_filters_v1:10', JSON.stringify({
      keyword: '小车', kindFilter: 'all', libraryScope: 'all',
      libraryOwnedOnly: false, libraryIncludeArchived: false, libraryKeyword: '',
    }))
    useListHandler([
      DESIGN,
      { ...DESIGN, id: 21, title: '法兰板', kind: 'part' },
    ])
    renderNav('/w/10/design')

    await screen.findByTestId('design-row-20')
    expect(screen.getByTestId('design-nav-filter')).toHaveValue('小车')
    await waitFor(() => expect(screen.queryByTestId('design-row-21')).toBeNull())
  })

  it('空列表显示新建引导，viewer 不显示新建入口', async () => {
    useListHandler([])
    useViewerHandler()
    renderNav('/w/10/design')

    expect(await screen.findByText('当前工作区还没有结构设计')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /新建设计/ })).toBeNull()
  })

  it('viewer 行内菜单只有打开，没有编辑 / 删除', async () => {
    useListHandler()
    useViewerHandler()
    renderNav('/w/10/design')

    await screen.findByTestId('design-row-20')
    fireEvent.click(screen.getByLabelText('小车 操作'))
    expect(await screen.findByRole('menuitem', { name: /打开/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /编辑/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /删除/ })).toBeNull()
  })
})

describe('设计侧栏 · 就地切入结构树（ADR 0109 C1 / C2 / D4）', () => {
  it('点击产品：URL 进入编辑器，侧栏就地切树态（列表消失）', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design')

    fireEvent.click(await screen.findByTestId('design-row-20'))

    expect(await screen.findByTestId('editor-stub')).toHaveTextContent('/w/10/design/20')
    expect(await screen.findByTestId('design-outline-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('design-products-panel')).toBeNull()
  })

  it('「产品列表」返回键只切侧栏态，URL 与 Content 不变', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')

    await screen.findByTestId('design-outline-panel')
    fireEvent.click(screen.getByTestId('design-nav-back'))

    expect(await screen.findByTestId('design-products-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('design-outline-panel')).toBeNull()
    expect(screen.getByTestId('editor-stub')).toHaveTextContent('/w/10/design/20')
  })

  it('进入编辑器页直接呈现当前产品结构树', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')

    expect(await screen.findByText('rover')).toBeInTheDocument()
    expect(screen.getByTestId('design-node-20')).toHaveTextContent('小车')
    expect(screen.getByTestId('design-node-20').closest('.ant-tree-treenode')?.className)
      .toContain('ant-tree-treenode-selected')
  })
})

describe('设计侧栏 · 结构树（ADR 0109 D5 / D6）', () => {
  it('系统 → 组件 → 分组 → 零件逐级展开', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')

    expect(await screen.findByText('rover')).toBeInTheDocument()
    expect(screen.getByText('系统 · 第 27 行 · 3 个零件')).toBeInTheDocument()

    await expandNode('design-outline-node-design-20-0')
    expect(await screen.findByText('chassis')).toBeInTheDocument()
    expect(screen.getByText('组件 · 第 28 行 · 2 个零件')).toBeInTheDocument()

    await expandNode('design-outline-node-design-20-0-0')
    expect(await screen.findByText('差集')).toBeInTheDocument()
    expect(screen.getByText('球体')).toBeInTheDocument()
  })

  it('?line= 反选大纲节点并展开祖先链', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20?line=34')

    expect(await screen.findByText('rover')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('球体').closest('.ant-tree-treenode')?.className)
        .toContain('ant-tree-treenode-selected')
    })
    expect(screen.getByText('chassis')).toBeInTheDocument()
  })

  it('?line= 早于首行时回落到产品根选中', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20?line=1')

    expect(await screen.findByText('rover')).toBeInTheDocument()
    expect(screen.getByTestId('design-node-20').closest('.ant-tree-treenode')?.className)
      .toContain('ant-tree-treenode-selected')
  })

  it('点击零件节点进入编辑器并定位源行', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')

    await screen.findByText('rover')
    await expandNode('design-outline-node-design-20-0')
    fireEvent.click(await screen.findByText('球体'))
    expect(await screen.findByTestId('editor-stub')).toHaveTextContent('/w/10/design/20?line=34')
  })

  it('历史快照派生与依赖陈旧标记', async () => {
    useListHandler([{ ...DESIGN, kind: 'part', dependencies_stale: true }])
    useOutlineHandler('content')
    renderNav('/w/10/design/20')

    expect(await screen.findByTestId('design-stale-20')).toBeInTheDocument()
    expect(await screen.findByText('历史快照派生')).toBeInTheDocument()
    expect(screen.getByText('零件')).toBeInTheDocument()
  })

  it('use 实例带源文件时点击打开源文件（ADR 0086 C7）', async () => {
    useListHandler()
    server.use(http.get('/api/v1/workspaces/10/designs/:designId/outline', ({ params }) => {
      const designId = Number(params.designId)
      return HttpResponse.json({
        design_id: designId,
        version_number: 2,
        outline: {
          children: designId === 20
            ? [{
                kind: 'assembly',
                name: 'chassis',
                line: 28,
                col: 3,
                ref: { file_id: 30, file_key: 'rover__chassis', kind: 'part' },
                children: [{ kind: 'part', primitive: 'box', line: 5, col: 3 }],
              }]
            : [],
        },
        source: 'compiled',
      })
    }))
    renderNav('/w/10/design/20')

    const label = await screen.findByText('组件（rover__chassis） · 1 个零件')
    fireEvent.click(label)
    expect(await screen.findByTestId('editor-stub')).toHaveTextContent('/w/10/design/30')
  })

  it('IR 快照缓存命中时不重复请求 /outline（ADR 0086 D10）', async () => {
    useListHandler()
    let outlineCalls = 0
    server.use(http.get('/api/v1/workspaces/10/designs/:designId/outline', () => {
      outlineCalls += 1
      return HttpResponse.json({ detail: 'should not be called' }, { status: 500 })
    }))
    const { queryClient } = renderNav('/w/10/design')
    await screen.findByTestId('design-row-20')

    // 列表态先播种编辑器 IR 缓存，再选产品：树态复用快照，不打 outline 端点
    queryClient.setQueryData(['designs', '10', '20', 'ir'], {
      design_id: 20,
      version_number: 2,
      content_hash: 'h',
      ir: { version: 4, units: { length: 'mm', angle: 'deg' }, params: [], nodes: [], outline: { children: OUTLINE } },
    })
    fireEvent.click(screen.getByTestId('design-row-20'))

    expect(await screen.findByText('rover')).toBeInTheDocument()
    expect(outlineCalls).toBe(0)
  })
})

describe('设计侧栏 · 新建 / 改名 / 删除（ADR 0109 D2）', () => {
  it('新建设计后进入编辑器', async () => {
    server.use(
      http.get('/api/v1/workspaces/10/designs', () => HttpResponse.json([])),
      http.post('/api/v1/workspaces/10/designs', async ({ request }) => {
        const body = await request.json() as { title: string }
        return HttpResponse.json({
          ...DESIGN, id: 31, title: body.title, version_number: 1, content: '', content_hash: 'h',
        } satisfies DesignDetail)
      }),
      http.get('/api/v1/workspaces/10/designs/:designId/outline', () => HttpResponse.json({
        design_id: 31, version_number: 1, outline: { children: [] }, source: 'compiled',
      })),
    )
    renderNav('/w/10/design')

    fireEvent.click(await screen.findByRole('button', { name: /新建设计/ }))
    fireEvent.change(await screen.findByLabelText('名称'), { target: { value: '新法兰板' } })
    fireEvent.click(await screen.findByRole('button', { name: /创\s*建/ }))

    expect(await screen.findByTestId('editor-stub')).toHaveTextContent('/w/10/design/31')
  })

  it('改名走更新接口并刷新列表', async () => {
    useListHandler()
    let renamed = ''
    server.use(http.put('/api/v1/workspaces/10/designs/20', async ({ request }) => {
      const body = await request.json() as { title: string }
      renamed = body.title
      return HttpResponse.json({ ...DESIGN, title: body.title })
    }))
    renderNav('/w/10/design')

    await openRowMenu('小车')
    fireEvent.click(await screen.findByRole('menuitem', { name: /编辑/ }))
    const input = await screen.findByLabelText('名称')
    fireEvent.change(input, { target: { value: '新小车' } })
    fireEvent.click(await screen.findByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(renamed).toBe('新小车'))
  })

  it('删除需二次确认并调用删除接口', async () => {
    useListHandler([
      DESIGN,
      { ...DESIGN, id: 21, title: '法兰板' },
    ])
    let removed = 0
    server.use(http.delete('/api/v1/workspaces/10/designs/20', () => {
      removed += 1
      return new HttpResponse(null, { status: 204 })
    }))
    renderNav('/w/10/design')

    await openRowMenu('小车')
    fireEvent.click(await screen.findByRole('menuitem', { name: /删除/ }))
    fireEvent.click(await screen.findByRole('button', { name: /删\s*除/ }))

    await waitFor(() => expect(removed).toBe(1))
  })
})

describe('设计侧栏 · 复用模块库（ADR 0118 P1）', () => {
  const MODULE = {
    id: 7,
    module_key: 'flange',
    name: '法兰模块',
    description: '',
    visibility: 'public',
    owner_workspace_id: 10,
    is_archived: false,
    version_count: 2,
    latest_version: 2,
    params: [{ name: 'd', default: 10 }],
    updated_at: '2026-10-02T08:00:00Z',
  }

  it('从产品列表切到模块库，点击模块打开只读页', async () => {
    useListHandler([])
    server.use(http.get('/api/v1/workspaces/10/design-library/modules', () => HttpResponse.json([MODULE])))
    renderNav('/w/10/design')

    fireEvent.click(await screen.findByTestId('design-library-open'))
    expect(await screen.findByTestId('library-row-7')).toBeInTheDocument()
    expect(screen.getByText('法兰模块')).toBeInTheDocument()
    expect(screen.getByText('v2')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('library-row-7'))
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/w/10/design/library/7')
    })
    // 模块库路由同样保持库态（不被重置回产品列表）
    expect(screen.getByTestId('design-library-panel')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('design-library-back'))
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/w\/10\/design$/)
    })
  })
})

const SEL_CHECKBOX = '.' + 'ant-tree-checkbox'
const SEL_CHECKBOX_IND = SEL_CHECKBOX + '-indeterminate'
const SEL_TREENODE = '.' + 'ant-tree-treenode'

describe('设计侧栏 · 结构树勾选显隐（需求 0193 C1 / C4）', () => {
  it('默认全勾（checkable 树渲染勾选框），取消勾选写入 store', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()

    const tree = screen.getByTestId('design-outline-tree')
    expect(tree.querySelector('.ant-tree-checkbox')).toBeTruthy()

    // 展开 chassis 并取消勾选
    await expandNode('design-outline-node-design-20-0')
    const checkbox = screen.getByTestId('design-outline-node-design-20-0')
      .closest('.ant-tree-treenode')
      ?.querySelector(SEL_CHECKBOX) as HTMLElement
    expect(checkbox).toBeTruthy()
    fireEvent.click(checkbox)
    await waitFor(() => {
      // 最小 key 集：只记用户点的那一层（rover），级联在判定时展开——
      // 不把后代 key 写进集合，否则「单独勾回子件」会被父级 key 压制（需求 0193 修复）
      expect([...getHiddenKeys(20)]).toEqual(['design-20-0'])
    })
    clearHiddenKeys(20)
  })

  it('父节点取消 / 恢复：只提交一个 key（需求 0193 卡死与切换修复）', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()

    // 订阅变更次数：一次勾选只能 emit 一次，否则视口会重建多次场景
    const countRef = { value: 0 }
    const unsubscribe = subscribeHiddenKeys(20, () => { countRef.value += 1 })

    await expandNode('design-outline-node-design-20-0')
    const checkbox = screen.getByTestId('design-outline-node-design-20-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement
    fireEvent.click(checkbox)
    await waitFor(() => expect([...getHiddenKeys(20)]).toEqual(['design-20-0']))
    expect(countRef.value).toBe(1)

    // 重新勾选：同样只提交一次，隐藏集合清空
    fireEvent.click(screen.getByTestId('design-outline-node-design-20-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => expect(getHiddenKeys(20).size).toBe(0))
    expect(countRef.value).toBe(2)
    unsubscribe()
    clearHiddenKeys(20)
  })

  it('取消父级后单独勾回子件：子件恢复显示（需求 0193 切换修复）', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()

    // 取消 rover（父级）→ 只写最小 key
    await expandNode('design-outline-node-design-20-0')
    fireEvent.click(screen.getByTestId('design-outline-node-design-20-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => expect([...getHiddenKeys(20)]).toEqual(['design-20-0']))

    // 展开 chassis 并单独勾回它（子级撤销父级的隐藏）
    await expandNode('design-outline-node-design-20-0-0')
    // 父级取消勾选后子节点在树上是未勾态；点一下 = 勾上
    fireEvent.click(screen.getByTestId('design-outline-node-design-20-0-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => {
      // 子件的「勾上」会从集合移除自己，同时父级 key 仍在 → 勾选不应被静默吞掉
      const hidden = [...getHiddenKeys(20)]
      expect(hidden).not.toContain('design-20-0-0')
      // 需求 0193 P5：**只作用于勾选项**——rover 的另一个子项 sphere 必须仍然隐藏，
      // 旧实现删掉祖先 key = 把 rover 整棵子树（含 sphere）一并点亮。
      expect(hidden).toEqual(['design-20-0-1'])
    })
    clearHiddenKeys(20)
  })

  it('勾选某一项不会波及它之后的兄弟项（需求 0193 P5）', async () => {
    useListHandler()
    useOutlineHandler()
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()

    // 先取消 rover（父级）→ 整棵子树隐藏
    await expandNode('design-outline-node-design-20-0')
    fireEvent.click(screen.getByTestId('design-outline-node-design-20-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => expect([...getHiddenKeys(20)]).toEqual(['design-20-0']))

    // 展开 chassis（rover 下第 0 个子项）并勾回它
    await expandNode('design-outline-node-design-20-0-0')
    fireEvent.click(screen.getByTestId('design-outline-node-design-20-0-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => {
      // chassis 可见；rover 的第 1 个子项 sphere（design-20-0-1）仍隐藏
      expect([...getHiddenKeys(20)]).toEqual(['design-20-0-1'])
    })
    // 树上：sphere 仍显示未勾（兄弟不受影响）
    const sphereRow = screen.getByTestId('design-outline-node-design-20-0-1')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement
    expect(sphereRow.classList.contains('ant-tree-checkbox-checked')).toBe(false)
    clearHiddenKeys(20)
  })

  it('半选父节点点击：一次勾选即恢复全显（需求 0193 P4）', async () => {
    useListHandler()
    useOutlineHandler()
    // 先只隐藏顶层 sphere（design-20-0-1）→ rover 系统根呈半选
    setHiddenKeys(20, new Set(['design-20-0-1']))
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()

    const roverCheckbox = () => screen.getByTestId('design-outline-node-design-20-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement
    await waitFor(() => {
      expect(roverCheckbox().classList.contains('ant-tree-checkbox-indeterminate')).toBe(true)
    })

    // checkStrictly 下半选节点点击 → antd 送 checked=true；
    // 旧实现只清自身 + 祖先，子树的 design-20-0-1 留在集合里 = 点击无任何效果
    fireEvent.click(roverCheckbox())
    await waitFor(() => expect(getHiddenKeys(20).size).toBe(0))
    expect(roverCheckbox().classList.contains('ant-tree-checkbox-checked')).toBe(true)
  })

  it('重新勾选：隐藏集合清空恢复全显（C1）', async () => {
    useListHandler()
    useOutlineHandler()
    setHiddenKeys(20, new Set(['design-20-0']))
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()

    await expandNode('design-outline-node-design-20-0')
    const checkbox = screen.getByTestId('design-outline-node-design-20-0')
      .closest(SEL_TREENODE)
      ?.querySelector(SEL_CHECKBOX) as HTMLElement
    fireEvent.click(checkbox)
    await waitFor(() => {
      expect(getHiddenKeys(20).size).toBe(0)
    })
  })

  it('半选态：部分子件隐藏时父节点呈 indeterminate（C1）', async () => {
    useListHandler()
    useOutlineHandler()
    // 只隐藏顶层 sphere（design-20-0-1）→ rover 系统根半选
    setHiddenKeys(20, new Set(['design-20-0-1']))
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()
    await waitFor(() => {
      // rover（chassis 全勾 + sphere 取消）呈半选
      const roverCheckbox = screen.getByTestId('design-outline-node-design-20-0')
        .closest(SEL_TREENODE)
        ?.querySelector(SEL_CHECKBOX)
      expect(roverCheckbox?.classList.contains('ant-tree-checkbox-indeterminate')).toBe(true)
    })
    clearHiddenKeys(20)
  })

  // 需求 0193 P6 回归：勾选 / 取消勾选中间某一项，其后所有项都跟着变。
  // 根因是 checkedKeys 派生用 `children.some(walk)`——命中第一个未勾子树就短路，
  // 它之后的兄弟压根没被 walk，于是全部落不进 checkedKeys，被渲染成未勾选。
  it('取消 / 恢复中间某一项：后面的兄弟项勾选态不变（P6）', async () => {
    useSiblingsHandler()
    renderNav(`/w/10/design/${SIBLINGS_DESIGN_ID}`)
    expect(await screen.findByText('rover')).toBeInTheDocument()
    await expandNode(`design-outline-node-design-${SIBLINGS_DESIGN_ID}-0`)

    /** 某零件当前是否显示为已勾选 */
    const isChecked = (key: string) => !!screen.getByTestId(`design-outline-node-${key}`)
      .closest(SEL_TREENODE)?.querySelector(`${SEL_CHECKBOX}-checked`)
    // 初始全勾（C1 默认态）
    for (const key of SIBLING_KEYS) expect(isChecked(key)).toBe(true)

    // 取消第 2 个零件（中间项）
    fireEvent.click(screen.getByTestId(`design-outline-node-${SIBLING_KEYS[1]}`)
      .closest(SEL_TREENODE)?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => expect([...getHiddenKeys(SIBLINGS_DESIGN_ID)]).toEqual([SIBLING_KEYS[1]]))
    // 只有被点的这一项变未勾；第 3 / 4 个零件仍是勾选态（旧实现会一起变未勾）
    await waitFor(() => {
      expect(isChecked(SIBLING_KEYS[1]!)).toBe(false)
      expect(isChecked(SIBLING_KEYS[2]!)).toBe(true)
      expect(isChecked(SIBLING_KEYS[3]!)).toBe(true)
    })

    // 再勾回中间项：后面的兄弟同样不受影响，集合回到全显
    fireEvent.click(screen.getByTestId(`design-outline-node-${SIBLING_KEYS[1]}`)
      .closest(SEL_TREENODE)?.querySelector(SEL_CHECKBOX) as HTMLElement)
    await waitFor(() => expect(getHiddenKeys(SIBLINGS_DESIGN_ID).size).toBe(0))
    await waitFor(() => {
      for (const key of SIBLING_KEYS) expect(isChecked(key)).toBe(true)
    })
    clearHiddenKeys(SIBLINGS_DESIGN_ID)
  })

  it('刷新（重新挂载）后隐藏集合按 store 记忆保留、测试间互不串扰', async () => {
    useListHandler()
    useOutlineHandler()
    setHiddenKeys(20, new Set(['design-20-0-1']))
    renderNav('/w/10/design/20')
    expect(await screen.findByText('rover')).toBeInTheDocument()
    // sphere 勾选框呈未勾态（子树 key 在隐藏集合中）
    await waitFor(() => {
      // 球体在树中可见（未展开时不渲染），用 rover 的半选间接证明 store 已接入
      expect(
        screen.getByTestId('design-outline-node-design-20-0')
          .closest(SEL_TREENODE)
          ?.querySelector(SEL_CHECKBOX_IND),
      ).toBeTruthy()
    })
    clearHiddenKeys(20)
  })
})
