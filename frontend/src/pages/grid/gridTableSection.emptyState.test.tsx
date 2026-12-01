/**
 * gridTableSection 首屏空态回归测试 —— 复现「行数据未到时闪一下『这张表还没有数据』」。
 *
 * 缺陷（2026-12-01）：`GridPage` 用 `isLoading`（只覆盖表**元数据**查询）决定是否渲染
 * 骨架屏；元数据一回来就挂 `GridTableSection`，而此时**行数据仍在请求**（`rowsFetching`
 * 以 `loading` 传给 antd Table）。antd 的 `loading` 只是叠一层 spin，`locale.emptyText`
 * 仍会进 DOM 并参与绘制 —— 于是用户先看到空态、再被真实行替换。
 *
 * 实测（员工表，Playwright 埋点）：loading 106ms → 假空态 1061ms → 真实行 1137ms；
 * 且该空态的 `ant-empty-description`（7650px）成了 LCP 元素，把「进表页 LCP」
 * 门禁读数从 ~700ms 抬到 ~1100ms。所以这不只是性能问题，是可见的交互缺陷。
 *
 * 口径：**只有「确实没有数据」（取数已结束且 rows 为空）才渲染空态**；
 * 首屏取数中渲染骨架占位，两者用不同 testid 区分。
 */

import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import GridTableSection from './gridTableSection'
import { buildColumns } from './cells/buildColumns'
import { renderProviders } from '@/test/render-providers'
import { makeField } from '@/test/fixtures'
import type { Field, RowResponse } from '@/api'

const FIELDS: Field[] = [
  makeField({ id: 1, name: '姓名', field_type: 'text', order: 0 }),
]

const ROWS: RowResponse[] = [{ id: 1, 姓名: '张三' }]

function renderSection({ isLoading, rows }: { isLoading: boolean; rows: RowResponse[] }) {
  const columns = buildColumns(FIELDS, 10, [], [], () => { }, () => { })
  return renderProviders(
    <GridTableSection
      tableRef={{ current: null }}
      columns={columns}
      settings={{ density: 'comfortable' }}
      isLoading={isLoading}
      rows={rows}
      total={rows.length}
      newRowActive={false}
      newRowPosition="top"
      canEditRecords={true}
      selectedRowKeys={[]}
      onSelectionChange={() => { }}
      onAddRow={() => { }}
      onRowDoubleClick={() => { }}
      onSort={() => { }}
      gridAreaSize={{ width: 1200, height: 600 }}
      offset={0}
      limit={50}
      onPageChange={() => { }}
      prefetchNext={() => { }}
    />,
  )
}

describe('gridTableSection 首屏空态', () => {
  it('首屏取数中（isLoading 且无行）渲染骨架占位，不渲染「还没有数据」空态', () => {
    renderSection({ isLoading: true, rows: [] })

    // 缺陷复现点：此前这里会渲染 grid-empty-state（「这张表还没有数据」）
    expect(screen.queryByTestId('grid-empty-state')).toBeNull()
    expect(screen.getByTestId('grid-first-load-placeholder')).toBeInTheDocument()
  })

  it('取数结束且确实没有数据时才渲染空态', () => {
    renderSection({ isLoading: false, rows: [] })

    expect(screen.getByTestId('grid-empty-state')).toBeInTheDocument()
    expect(screen.queryByTestId('grid-first-load-placeholder')).toBeNull()
  })

  it('已有行时不渲染空态（即便正在刷新）', () => {
    renderSection({ isLoading: true, rows: ROWS })

    expect(screen.queryByTestId('grid-empty-state')).toBeNull()
    expect(screen.queryByTestId('grid-first-load-placeholder')).toBeNull()
  })
})
