/**
 * AdminPanel 页面组件测试 —— 系统管理台.
 *
 * 覆盖：非管理员 403 拦截 / 系统信息渲染 / 备份成功与失败回调 / 恢复文件校验摘要.
 */

import { describe, expect, it, vi, afterEach } from 'vitest'
import { http, HttpResponse } from 'msw'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import AdminPanel from './AdminPanel'
import * as apiModule from '@/api'
import { renderProviders } from '@/test/render-providers'
import { server, mockUser } from '@/test/msw'
import type { BackupManifest } from '@/api'
import type { ResponsiveState } from '@/hooks/useResponsive'

// 可控 useResponsive mock：默认桌面端，窄屏用例在其内部切换
let responsiveState: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveState }
})

afterEach(() => {
  vi.restoreAllMocks()
})

const INFO = {
  app_name: '晶格协同',
  app_version: '1.2.3',
  database_url: 'sqlite:///data/cndb.db',
  upload_dir: '/data/uploads',
  data_dir: '/data',
  auth_enabled: true,
  timezone: 'Asia/Shanghai',
}

const MANIFEST: BackupManifest = {
  version: '1.0',
  app_version: '1.2.3',
  created_at: '2026-01-01T08:00:00Z',
  database: {
    path: '/data/cndb.db',
    db_type: 'sqlite',
    backup_mode: 'native',
    tables: ['workspaces', 'table_ab12cd34ef56'],
    row_counts: { workspaces: 3, table_ab12cd34ef56: 5 },
    schema_version: '6399e5f0f61f',
    fallback_mode: 'sqlalchemy',
  },
  uploads: { included: true, file_count: 2, total_size: 2048 },
  schema_known: true,
  backup_ahead: false,
  table_groups: { system: ['workspaces'], user: ['table_ab12cd34ef56'] },
}

function renderPanel(user = mockUser, route = '/admin') {
  return renderProviders(<AdminPanel />, { route, initialAuth: { user, token: 'fake-token' } })
}

describe('AdminPanel 系统管理台', () => {
  it('非系统管理员显示无权访问提示且不发起管理端请求', async () => {
    renderPanel({ id: 2, username: 'bob', email: null, role: 'user', is_active: true })

    // 若误发 /api/v1/admin/info 请求，MSW onUnhandledRequest: 'error' 会直接报错
    expect(await screen.findByText('无权访问系统管理台')).toBeInTheDocument()
  })

  it('系统信息展示运行时形态：默认单 worker 显示绿色「单 worker」', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json({ ...INFO, workers: 1, singleton_state: 'ok', long_task_mode: 'inline' })))
    renderPanel(mockUser, '/admin?section=info')

    expect(await screen.findByTestId('admin-runtime-workers')).toHaveTextContent('workers=1')
    expect(screen.getByTestId('admin-runtime-state')).toHaveTextContent('单 worker')
    // inline 模式不显示「长任务外置」标签
    expect(screen.queryByTestId('admin-runtime-long-task')).not.toBeInTheDocument()
  })

  it('多 worker 未授权时红标签提示降级（进程内状态已失效）', async () => {
    server.use(http.get('/api/v1/admin/info', () =>
      HttpResponse.json({ ...INFO, workers: 4, singleton_state: 'degraded', long_task_mode: 'inline' })))
    renderPanel(mockUser, '/admin?section=info')

    expect(await screen.findByTestId('admin-runtime-workers')).toHaveTextContent('workers=4')
    expect(screen.getByTestId('admin-runtime-state')).toHaveTextContent('多 worker（未授权）')
  })

  it('多 worker 已显式授权时橙标签说明代价；defer 模式额外标注长任务外置', async () => {
    server.use(http.get('/api/v1/admin/info', () =>
      HttpResponse.json({ ...INFO, workers: 2, singleton_state: 'forced', long_task_mode: 'defer' })))
    renderPanel(mockUser, '/admin?section=info')

    expect(await screen.findByTestId('admin-runtime-state')).toHaveTextContent('多 worker（已授权）')
    expect(screen.getByTestId('admin-runtime-long-task')).toHaveTextContent('长任务外置')
  })

  it('管理员加载并展示系统运行信息', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)))
    renderPanel(mockUser, '/admin?section=info')

    // 分项由 URL ?section= 驱动
    expect(await screen.findByText('应用名称')).toBeInTheDocument()
    expect(screen.getByText('晶格协同')).toBeInTheDocument()
    expect(screen.getByText('sqlite:///data/cndb.db')).toBeInTheDocument()
  })

  it('立即备份成功后生成下载并提示', async () => {
    server.use(
      http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)),
      http.post('/api/v1/admin/backup', () =>
        new HttpResponse('fake-backup-bytes', { headers: { 'Content-Type': 'application/gzip' } }),
      ),
    )
    // jsdom 未实现 createObjectURL，组件 onSuccess 里会调用
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:mock' })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => { } })
    renderPanel(mockUser, '/admin?section=backup')

    fireEvent.click(await screen.findByRole('button', { name: /立即备份并下载/ }))

    expect(await screen.findByText('系统备份已生成并开始下载')).toBeInTheDocument()
  })

  it('立即备份失败时显示后端错误信息', async () => {
    server.use(
      http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)),
      http.post('/api/v1/admin/backup', () =>
        HttpResponse.json({ detail: '磁盘空间不足' }, { status: 500 }),
      ),
    )
    renderPanel(mockUser, '/admin?section=backup')

    fireEvent.click(await screen.findByRole('button', { name: /立即备份并下载/ }))

    expect(await screen.findByText('磁盘空间不足')).toBeInTheDocument()
  })

  it('上传备份文件校验通过后展示 manifest 摘要', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)))
    // jsdom+MSW 下 axios 的 FormData 传输不可用（环境级限制，真实浏览器正常），
    // 在 API 边界 mock 校验方法，组件侧"选文件 → 校验 → 渲染摘要"逻辑仍全链路覆盖
    const inspectSpy = vi.spyOn(apiModule.adminApi, 'restoreInspect').mockResolvedValue(MANIFEST)
    renderPanel(mockUser, '/admin?section=restore')

    const file = new File(['fake-tar-gz'], 'backup.tar.gz', { type: 'application/gzip' })
    const input = document.querySelector('input[type="file"]')
    expect(input).not.toBeNull()
    fireEvent.change(input as Element, { target: { files: [file] } })

    expect(await screen.findByText(/已选择备份文件/)).toBeInTheDocument()
    expect(inspectSpy).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('备份版本')).toBeInTheDocument()
    // 表清单按系统表/用户表分组，标签渲染为 "表名 (行数)"
    expect(screen.getByText('系统表（1）')).toBeInTheDocument()
    expect(screen.getByText('用户表（1）')).toBeInTheDocument()
    expect(screen.getByText('workspaces (3)')).toBeInTheDocument()
    expect(screen.getByText('table_ab12cd34ef56 (5)')).toBeInTheDocument()
    // schema 元信息与恢复模式选择器
    expect(screen.getByText('数据结构版本')).toBeInTheDocument()
    expect(screen.getByText('有')).toBeInTheDocument()
    expect(screen.getByText('自动选择（推荐）')).toBeInTheDocument()
  })

  it('备份 schema 领先时显示降级警告并自动选中 sqlalchemy 模式', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)))
    vi.spyOn(apiModule.adminApi, 'restoreInspect').mockResolvedValue({
      ...MANIFEST,
      schema_known: false,
      backup_ahead: true,
    })
    renderPanel(mockUser, '/admin?section=restore')

    const file = new File(['fake-tar-gz'], 'backup.tar.gz', { type: 'application/gzip' })
    const input = document.querySelector('input[type="file"]')
    fireEvent.change(input as Element, { target: { files: [file] } })

    expect(await screen.findByText('备份由更新版本的程序生成')).toBeInTheDocument()
    // 校验通过后恢复模式自动切到"兼容恢复"
    expect(await screen.findByText('兼容恢复（逐表导入，适用范围更广）')).toBeInTheDocument()
  })

  it('降级恢复返回裁剪报告时弹窗呈现丢失面', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)))
    const file = new File(['fake-tar-gz'], 'backup.tar.gz', { type: 'application/gzip' })
    vi.spyOn(apiModule.adminApi, 'restoreInspect').mockResolvedValue(MANIFEST)
    const restoreSpy = vi.spyOn(apiModule.adminApi, 'restore').mockResolvedValue({
      status: 'ok',
      message: '恢复完成',
      loss_report: {
        summary: '跳过未知表 1 个: future_table',
        skipped_tables: ['future_table'],
        dropped_columns: {},
      },
    })
    renderPanel(mockUser, '/admin?section=restore')

    const input = document.querySelector('input[type="file"]')
    fireEvent.change(input as Element, { target: { files: [file] } })
    // 恢复按钮包在 Popconfirm 内：先点开气泡再点确认
    fireEvent.click(await screen.findByRole('button', { name: /执行系统恢复（覆盖）/ }))
    fireEvent.click(await screen.findByRole('button', { name: /确认恢复/ }))

    // restore 调用未显式传 mode（auto → undefined），报告经 modal 呈现
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledTimes(1))
    expect(restoreSpy).toHaveBeenCalledWith(file, true, undefined)
    expect(
      await screen.findByText('恢复完成 — 部分数据未导入', { selector: '.ant-modal-title' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('跳过未知表 1 个: future_table', { selector: '.ant-modal-body div' }),
    ).toBeInTheDocument()
  })

  it('缺省 / 未知 ?section= 回落到用户管理', async () => {
    renderPanel(mockUser, '/admin?section=unknown')

    expect(await screen.findByTestId('users-page')).toBeInTheDocument()
    expect(screen.getByText('用户管理')).toBeInTheDocument()
  })

  it('页头展示当前分项标题与说明（与统计页同形）', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)))
    renderPanel(mockUser, '/admin?section=info')

    expect(await screen.findByText('系统信息')).toBeInTheDocument()
    expect(screen.getByText('版本、数据库与存储路径等运行期信息。')).toBeInTheDocument()
    expect(document.querySelector('.cn-ws-settings-card')).not.toBeNull()
  })
})

describe('AdminPanel 系统信息窄屏布局', () => {
  afterEach(() => {
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
  })

  it('窄屏系统信息改为单列竖排（标签在上），桌面端保持两列', async () => {
    server.use(http.get('/api/v1/admin/info', () => HttpResponse.json(INFO)))

    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
    const { unmount } = renderPanel(mockUser, '/admin?section=info')
    await screen.findByText('应用名称')

    const mobileRow = document.querySelector('.ant-descriptions-row') as HTMLElement
    expect(mobileRow.querySelectorAll('.ant-descriptions-item-label')).toHaveLength(1)
    expect(document.querySelector('.ant-descriptions')).toHaveClass('ant-descriptions-bordered')
    unmount()

    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
    renderPanel(mockUser, '/admin?section=info')
    await screen.findByText('应用名称')

    const desktopRow = document.querySelector('.ant-descriptions-row') as HTMLElement
    expect(desktopRow.querySelectorAll('.ant-descriptions-item-label')).toHaveLength(2)
  })
})
