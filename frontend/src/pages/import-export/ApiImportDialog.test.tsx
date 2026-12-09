/**
 * ApiImportDialog 组件测试 —— API 抓取对话框（追加到当前表）.
 *
 * 覆盖：初始渲染 / URL 校验 / 分析成功与失败 / 追加导入成功。
 * （建表模式随「API 抓取建表」入口下线一并移除，见需求 0228 与 ADR 0264 后的清理。）
 */

import { describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { fireEvent, screen } from '@testing-library/react'
import ApiImportDialog from './ApiImportDialog'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'

const analyzeUrl = '/api/v1/workspaces/10/import-api/analyze'

const analyzeResult = {
  total_rows: 5,
  sample_row_keys: ['name', 'stars'],
  columns: [
    { name: 'name', field_type: 'text', non_null_count: 5, null_ratio: 0, samples: ['react', 'vue', 'antd'] },
    { name: 'stars', field_type: 'number', non_null_count: 4, null_ratio: 0.2, samples: [100, 200] },
  ],
}

/** 填写 API URL 输入框 */
function fillUrl(url = 'https://api.example.com/repos') {
  fireEvent.change(screen.getByTestId('api-url-input'), { target: { value: url } })
}

/** 填 URL 并点击「分析」，等待预览出现 */
async function runAnalyze() {
  server.use(http.post(analyzeUrl, () => HttpResponse.json(analyzeResult)))
  fillUrl()
  fireEvent.click(screen.getByRole('button', { name: /分\s*析$/ }))
  await screen.findByTestId('api-analyze-preview')
}

describe('ApiImportDialog API 抓取对话框', () => {
  it('初始渲染：表单与占位提示，未分析时导入按钮禁用', () => {
    renderProviders(<ApiImportDialog wid="10" tid="100" />)

    expect(screen.getByTestId('api-url-input')).toBeInTheDocument()
    expect(screen.getByTestId('api-placeholder')).toBeInTheDocument()
    // 建表模式已下线：不再出现「新表名称」
    expect(screen.queryByText('新表名称')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /追加到当前表$/ })).toBeDisabled()
  })

  it('URL 为空时点击分析显示校验错误', async () => {
    renderProviders(<ApiImportDialog wid="10" tid="100" />)

    fireEvent.click(screen.getByRole('button', { name: /分\s*析$/ }))

    expect(await screen.findByText('请输入 API URL')).toBeInTheDocument()
  })

  it('分析成功：显示结构预览并启用导入按钮', async () => {
    renderProviders(<ApiImportDialog wid="10" tid="100" />)

    await runAnalyze()

    expect(screen.getByText('命中记录数')).toBeInTheDocument()
    expect(screen.getByText('name')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /追加到当前表$/ })).toBeEnabled()
  })

  it('分析失败：显示请求失败与后端 detail 错误', async () => {
    server.use(
      http.post(analyzeUrl, () =>
        HttpResponse.json({ detail: '目标站点不可达' }, { status: 502 })),
    )
    renderProviders(<ApiImportDialog wid="10" tid="100" />)

    fillUrl()
    fireEvent.click(screen.getByRole('button', { name: /分\s*析$/ }))

    expect(await screen.findByText('目标站点不可达')).toBeInTheDocument()
    expect(screen.getByText('请求失败')).toBeInTheDocument()
  })

  it('追加成功：提示追加行数并回调 onSuccess', async () => {
    const onSuccess = vi.fn()
    server.use(
      http.post(analyzeUrl, () => HttpResponse.json(analyzeResult)),
      http.post('/api/v1/workspaces/10/tables/100/import-api', () =>
        HttpResponse.json({ table_id: 100, appended_rows: 4 })),
    )
    renderProviders(<ApiImportDialog wid="10" tid="100" onSuccess={onSuccess} />)

    fillUrl()
    fireEvent.click(screen.getByRole('button', { name: /分\s*析$/ }))
    await screen.findByTestId('api-analyze-preview')
    fireEvent.click(screen.getByRole('button', { name: /追加到当前表$/ }))

    expect(await screen.findByText('已追加 4 行')).toBeInTheDocument()
    expect(onSuccess).toHaveBeenCalledWith({ appended_rows: 4 })
  })
})
