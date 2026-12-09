/**
 * SettingsModal 组件测试 —— 个人设置（用户资料 + 主题/字体 + 表格）.
 *
 * 覆盖：Tab 结构与 initialTab 定位 / 用户资料紧凑表单（用户名只读）保存 /
 * 主题卡片选择持久化 / 字体设置（字号/加粗）持久化 /
 * 表格页签：显示模式（间距/每页）即时生效写 store /
 * 操作风格（新增行位置）写入 store / 恢复默认。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import SettingsModal from './SettingsModal'
import { renderProviders } from '@/test/render-providers'
import { server } from '@/test/msw'
import { useTableSettingsStore, useDocSettingsStore, useAuthStore } from '@/store'
import { DEFAULT_TABLE_SETTINGS } from '@/theme/tableSettings'
import { DEFAULT_DOC_SETTINGS } from '@/theme/docSettings'
import type { ResponsiveState } from '@/hooks/useResponsive'

// 可控 useResponsive mock：默认桌面端，移动端用例在其内部切换
let responsiveState: ResponsiveState = {
  deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
  width: 1280, height: 800,
}
vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveState }
})

// mock authApi，避免真实网络请求
vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    authApi: {
      ...actual.authApi,
      updateProfile: vi.fn().mockResolvedValue({ id: 1, username: 'me', nickname: '新昵称', email: 'me@x.com' }),
      me: vi.fn().mockResolvedValue({ id: 1, username: 'me', nickname: '新昵称', email: 'me@x.com' }),
      changePassword: vi.fn().mockResolvedValue({ ok: true, revoked_sessions: 1 }),
      logout: vi.fn().mockResolvedValue({ revoked: 1 }),
    },
  }
})

const profileUser = {
  id: 1,
  username: 'me',
  nickname: '旧昵称',
  email: 'old@x.com',
  role: 'user' as const,
}

describe('SettingsModal 个人设置', () => {
  beforeEach(() => {
    localStorage.clear()
    useAuthStore.setState({ user: null, token: null, loading: false, expired: false })
    // 表格设置 store 复位为默认值（保留 action）
    const { updateSettings, resetSettings, ...rest } = useTableSettingsStore.getState()
    void updateSettings
    void resetSettings
    useTableSettingsStore.setState({ ...rest, ...DEFAULT_TABLE_SETTINGS })
  })

  it('渲染六个 Tab 与推荐 4 张 / 更多 7 张主题卡片，主题页含配色与字体、编辑器独立成页', () => {
    renderProviders(<SettingsModal open onClose={() => { }} />)

    // 页签顺序：修改密码并入用户资料（无独立「账号安全」页签，微信登录取消）；
    // 「默认页」紧跟「主题」（需求 0161）
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
      '用户资料', '主题', '默认页', '表格', '文档', '编辑器',
    ])
    // GitHub 风格布局：桌面端左侧竖向列表 + 右侧内容区（独立滚动由样式承担）
    const tabs = document.querySelector('.settings-modal-tabs')
    expect(tabs?.classList.contains('is-side')).toBe(true)
    expect(tabs?.querySelector('.ant-tabs-nav')).not.toBeNull()
    expect(tabs?.querySelector('.ant-tabs-body-holder')).not.toBeNull()
    // 用户资料页签默认激活，修改密码表单（账号安全节）直接可见
    const activeTab = document.querySelector('.ant-tabs-tab.ant-tabs-tab-active')
    expect(activeTab?.textContent).toContain('用户资料')
    expect(screen.getAllByText('账号安全').length).toBeGreaterThan(0)
    // 两个表单不再各带按钮，只在底部保留统一的「更新资料」
    expect(screen.getByRole('button', { name: '更新资料' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /保\s*存/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /修改密码/ })).not.toBeInTheDocument()
    // GitHub 风格分区：每节标题下紧跟分隔线，而不是在两个内容块之间插 Divider
    const profileSections = document.querySelectorAll('.settings-section-header')
    expect(profileSections).toHaveLength(2)
    profileSections.forEach(section => {
      expect((section as HTMLElement).style.borderBottom).toContain('1px solid')
    })
    expect(document.querySelector('.settings-modal .ant-divider')).toBeNull()
    // 主题卡片惰性渲染，切到主题 Tab 后才能查到
    fireEvent.click(screen.getByRole('tab', { name: '主题' }))
    const grid = document.querySelector('[data-testid="theme-grid"]')
    expect(grid?.querySelectorAll('[data-theme-card]')).toHaveLength(4)
    fireEvent.click(screen.getByTestId('theme-more-toggle'))
    const moreGrid = document.querySelector('[data-testid="theme-more-grid"]')
    expect(moreGrid?.querySelectorAll('[data-theme-card]')).toHaveLength(7)
    // 首节标题为「配色」（不再叫「主题」），并含「字体」节；编辑器配置已拆到独立页签
    expect(screen.getAllByText('配色').length).toBeGreaterThan(0)
    expect(screen.getAllByText('字体').length).toBeGreaterThan(0)
    expect(screen.queryByTestId('editor-theme-select')).not.toBeInTheDocument()
    // 编辑器页签排在「文档」之后，内部含独立配色 / 字体 / 字号与预览
    fireEvent.click(screen.getByRole('tab', { name: '编辑器' }))
    expect(screen.getByTestId('editor-theme-select')).toBeInTheDocument()
    expect(screen.getByTestId('editor-theme-preview')).toBeInTheDocument()
  })

  it('initialTab="table" 打开时直接定位表格页签', () => {
    renderProviders(<SettingsModal open initialTab="table" onClose={() => { }} />)

    // 页签激活态在 .ant-tabs-tab 容器上（role=tab 命中的是内部 .ant-tabs-tab-btn）
    const activeTab = document.querySelector('.ant-tabs-tab.ant-tabs-tab-active')
    expect(activeTab?.textContent).toContain('表格')
    // 表格页签内容直接可见（显示模式 + 操作风格两节）
    expect(screen.getByText('显示模式')).toBeInTheDocument()
    expect(screen.getByText('操作风格')).toBeInTheDocument()
    expect(screen.getByText('新增行默认位置')).toBeInTheDocument()
  })

  it('用户资料 Tab：用户名只读，点击底部「更新资料」保存并刷新 auth store（密码留空不改密）', async () => {
    const refreshSpy = vi.spyOn(useAuthStore.getState(), 'refresh').mockResolvedValue(undefined)
    renderProviders(<SettingsModal open onClose={() => { }} />, {
      initialAuth: { user: profileUser, token: 't' },
    })

    fireEvent.click(screen.getByRole('tab', { name: '用户资料' }))

    // 用户名只读且展示当前账号，附不可修改说明
    const usernameInput = screen.getByLabelText('用户名') as HTMLInputElement
    expect(usernameInput).toHaveValue('me')
    expect(usernameInput).toBeDisabled()
    expect(screen.getByText('注册后不可修改')).toBeInTheDocument()
    // 不再有重复的「个人资料」节标题
    expect(screen.queryByText('个人资料')).not.toBeInTheDocument()

    const nicknameInput = screen.getByLabelText('昵称')
    expect(nicknameInput).toHaveValue('旧昵称')
    fireEvent.change(nicknameInput, { target: { value: '新昵称' } })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'me@x.com' } })
    fireEvent.click(screen.getByRole('button', { name: '更新资料' }))

    const { authApi } = await import('@/api')
    await waitFor(() =>
      expect(authApi.updateProfile).toHaveBeenCalledWith({ nickname: '新昵称', email: 'me@x.com' }),
    )
    await waitFor(() => expect(refreshSpy).toHaveBeenCalled())
    // 三个密码字段都留空时不应触发改密
    expect(authApi.changePassword).not.toHaveBeenCalled()
    refreshSpy.mockRestore()
  })

  it('点击主题卡片切换主题并持久化到 localStorage', async () => {
    renderProviders(<SettingsModal open onClose={() => { }} />)

    // 默认 Tab 为用户资料，先切到主题 Tab
    fireEvent.click(screen.getByRole('tab', { name: '主题' }))
    // ocean 在「更多配色」里，先展开再选
    fireEvent.click(screen.getByTestId('theme-more-toggle'))
    const oceanCard = document.querySelector<HTMLElement>('[data-theme-card="ocean"]')
    expect(oceanCard).not.toBeNull()
    fireEvent.click(oceanCard!)

    await waitFor(() => expect(localStorage.getItem('cndb_theme')).toBe('ocean'))
    expect(oceanCard!.style.border).toContain('2px solid')
  })

  it('字体节：切换字号档位持久化到 localStorage 并同步 body 字号', async () => {
    renderProviders(<SettingsModal open onClose={() => { }} />)

    fireEvent.click(screen.getByRole('tab', { name: '主题' }))
    // mousedown 需派发到 rc-select 的 combobox 输入元素才能打开下拉
    fireEvent.mouseDown(screen.getByTestId('font-scale-select').querySelector('input')!)
    fireEvent.click(await screen.findByText('大', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem('cndb_font') ?? '{}') as { scale?: string }
      expect(persisted.scale).toBe('large')
    })
    expect(document.body.style.fontSize).toBe('16px')
  })

  it('字体节：开启全局加粗持久化到 localStorage 并同步 body 字重', async () => {
    // 默认不加粗，先持久化关闭态再点击验证「开启」路径
    localStorage.setItem('cndb_font', JSON.stringify({ scale: 'standard', bold: false }))
    renderProviders(<SettingsModal open onClose={() => { }} />)

    fireEvent.click(screen.getByRole('tab', { name: '主题' }))
    fireEvent.click(document.querySelector<HTMLElement>('[data-testid="font-bold-switch"]')!)

    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem('cndb_font') ?? '{}') as { bold?: boolean }
      expect(persisted.bold).toBe(true)
    })
    expect(document.body.style.fontWeight).toBe('600')
  })

  it('表格 Tab：切换间距与每页行数即时写入 store 与 localStorage', async () => {
    renderProviders(<SettingsModal open initialTab="table" onClose={() => { }} />)

    // 间距：适中 → 紧凑（mousedown 派发到选中值文本，冒泡至选择器打开下拉）
    expect(useTableSettingsStore.getState().density).toBe('comfortable')
    fireEvent.mouseDown(screen.getByText('适中'))
    fireEvent.click(await screen.findByText('紧凑', { selector: '.ant-select-item-option-content' }))

    // 每页行数：50 → 100
    fireEvent.mouseDown(screen.getByText('50 条'))
    fireEvent.click(await screen.findByText('100 条', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => {
      expect(useTableSettingsStore.getState().density).toBe('compact')
      expect(useTableSettingsStore.getState().defaultPageSize).toBe(100)
    })
    const persisted = JSON.parse(localStorage.getItem('cndb_table_settings') ?? '{}') as {
      state?: { density?: string; defaultPageSize?: number }
    }
    expect(persisted.state?.density).toBe('compact')
    expect(persisted.state?.defaultPageSize).toBe(100)
  })

  it('表格 Tab：新增行默认位置变更写入 store 与 localStorage', async () => {
    renderProviders(<SettingsModal open initialTab="table" onClose={() => { }} />)

    // 默认为 tail（表格尾部），打开下拉切换为 top
    expect(useTableSettingsStore.getState().newRowPosition).toBe('tail')
    fireEvent.mouseDown(screen.getByText('表格尾部'))
    fireEvent.click(await screen.findByText('表格顶部', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => expect(useTableSettingsStore.getState().newRowPosition).toBe('top'))
    // zustand persist 存储格式为 { state: {...}, version: 0 }
    const persisted = JSON.parse(localStorage.getItem('cndb_table_settings') ?? '{}') as {
      state?: { newRowPosition?: string }
    }
    expect(persisted.state?.newRowPosition).toBe('top')
  })

  it('表格 Tab：恢复默认重置全部设置项', async () => {
    useTableSettingsStore.getState().updateSettings({ density: 'spacious', defaultPageSize: 200, newRowPosition: 'top' })
    renderProviders(<SettingsModal open initialTab="table" onClose={() => { }} />)

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))

    await waitFor(() => {
      expect(useTableSettingsStore.getState().density).toBe('comfortable')
      expect(useTableSettingsStore.getState().defaultPageSize).toBe(DEFAULT_TABLE_SETTINGS.defaultPageSize)
      expect(useTableSettingsStore.getState().newRowPosition).toBe('tail')
    })
    expect(screen.getByText('适中')).toBeInTheDocument()
  })

  it('主题 Tab：恢复默认重置配色与字体（默认=跟随系统 auto，0066 C5）', () => {
    localStorage.setItem('cndb_theme', 'oled')
    localStorage.setItem('cndb_font', JSON.stringify({ scale: 'huge', bold: false }))
    localStorage.setItem(
      'cndb_editor_settings',
      JSON.stringify({ theme: 'one-dark', font: { family: 'system', size: 16 } }),
    )
    renderProviders(<SettingsModal open initialTab="theme" onClose={() => { }} />)

    expect(screen.getByText('特大')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))

    expect(localStorage.getItem('cndb_theme')).toBe('auto')
    expect(JSON.parse(localStorage.getItem('cndb_font') ?? '{}')).toEqual({ scale: 'standard', bold: false })
    // 编辑器配置已独立，主题页的「恢复默认」不再连带重置
    expect(JSON.parse(localStorage.getItem('cndb_editor_settings') ?? '{}')).toEqual({
      theme: 'one-dark',
      font: { family: 'system', size: 16 },
    })
    expect(screen.getByText('标准')).toBeInTheDocument()
    expect(screen.queryByText('特大')).not.toBeInTheDocument()
    // auto 生效回显：jsdom polyfill 系统浅色 → 解析「浅色」（github-light）
    expect(screen.getByText(/跟随系统中/)).toBeInTheDocument()
  })

  it('编辑器 Tab：配色 / 字体 / 字号可独立选择并持久化', async () => {
    renderProviders(<SettingsModal open initialTab="editor" onClose={() => { }} />)

    expect(screen.getByText('编辑器外观')).toBeInTheDocument()
    expect(screen.getByTestId('editor-theme-preview')).toBeInTheDocument()

    // 配色：跟随应用 → One Dark
    fireEvent.mouseDown(screen.getByTestId('editor-theme-select').querySelector('input')!)
    fireEvent.click(await screen.findByText('One Dark', { selector: '.ant-select-item-option-content' }))
    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem('cndb_editor_settings') ?? '{}') as {
        theme?: string
      }
      expect(persisted.theme).toBe('one-dark')
    })

    // 字体：JetBrains Mono → 系统等宽
    fireEvent.mouseDown(screen.getByTestId('editor-font-select').querySelector('input')!)
    fireEvent.click(await screen.findByText('系统等宽', { selector: '.ant-select-item-option-content' }))
    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem('cndb_editor_settings') ?? '{}') as {
        font?: { family?: string }
      }
      expect(persisted.font?.family).toBe('system')
    })

    // 字号：跟随全站 → 16 px
    fireEvent.mouseDown(screen.getByTestId('editor-font-size-select').querySelector('input')!)
    fireEvent.click(await screen.findByText('16 px', { selector: '.ant-select-item-option-content' }))
    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem('cndb_editor_settings') ?? '{}') as {
        font?: { size?: number }
      }
      expect(persisted.font?.size).toBe(16)
    })
    // 新增等宽字体：Maple Mono 可选并即时持久化 / 预览
    fireEvent.mouseDown(screen.getByTestId('editor-font-select').querySelector('input')!)
    fireEvent.click(await screen.findByText('Maple Mono', { selector: '.ant-select-item-option-content' }))
    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem('cndb_editor_settings') ?? '{}') as {
        font?: { family?: string }
      }
      expect(persisted.font?.family).toBe('maple-mono')
    })
    expect(screen.getByTestId('editor-theme-preview').style.fontFamily).toContain('Maple Mono')

    // 预览随配色切换（One Dark 背景）
    expect(screen.getByTestId('editor-theme-preview').style.background).toBe('rgb(40, 44, 52)')

    // 编辑器页签自己的「恢复默认」只重置编辑器外观
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(JSON.parse(localStorage.getItem('cndb_editor_settings') ?? '{}')).toEqual({
      theme: 'auto',
      font: { family: 'jetbrains', size: 'auto' },
    })
  })
})

describe('SettingsModal 文档页签（表格/图片对齐与默认宽度）', () => {
  beforeEach(() => {
    localStorage.clear()
    const { updateSettings, resetSettings, ...rest } = useDocSettingsStore.getState()
    void updateSettings
    void resetSettings
    useDocSettingsStore.setState({ ...rest, ...DEFAULT_DOC_SETTINGS })
  })

  it('默认值：表格/图片居中，表格 75%、图片 50%', () => {
    renderProviders(<SettingsModal open initialTab="doc" onClose={() => { }} />)

    expect(screen.getByText('对齐方式')).toBeInTheDocument()
    expect(screen.getByText('默认宽度')).toBeInTheDocument()
    // 各下拉的选中值（AntD Select 选中值文本直接出现在选择框内）
    expect(screen.getAllByText('居中')).toHaveLength(2)
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
  })

  it('表格对齐：居中 → 靠左，写入 store 与 localStorage', async () => {
    renderProviders(<SettingsModal open initialTab="doc" onClose={() => { }} />)

    fireEvent.mouseDown(screen.getAllByText('居中')[0])
    fireEvent.click(await screen.findByText('靠左', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => expect(useDocSettingsStore.getState().tableAlign).toBe('left'))
    const persisted = JSON.parse(localStorage.getItem('cndb_doc_settings') ?? '{}') as {
      state?: { tableAlign?: string }
    }
    expect(persisted.state?.tableAlign).toBe('left')
  })

  it('表格默认宽度：75% → 100%，写入 store 与 localStorage', async () => {
    renderProviders(<SettingsModal open initialTab="doc" onClose={() => { }} />)

    fireEvent.mouseDown(screen.getByText('75%'))
    fireEvent.click(await screen.findByText('100%', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => expect(useDocSettingsStore.getState().tableDefaultWidth).toBe(100))
    const persisted = JSON.parse(localStorage.getItem('cndb_doc_settings') ?? '{}') as {
      state?: { tableDefaultWidth?: number }
    }
    expect(persisted.state?.tableDefaultWidth).toBe(100)
  })

  it('图片默认宽度：50% → 75%，写入 store 与 localStorage', async () => {
    renderProviders(<SettingsModal open initialTab="doc" onClose={() => { }} />)

    // 图片宽度下拉通过 testid 定位，避免与表格宽度的「75%」文本混淆
    fireEvent.mouseDown(screen.getByTestId('doc-image-width-select').querySelector('input')!)
    fireEvent.click(await screen.findByText('75%', { selector: '.ant-select-item-option-content' }))

    await waitFor(() => expect(useDocSettingsStore.getState().imageDefaultWidth).toBe(75))
    const persisted = JSON.parse(localStorage.getItem('cndb_doc_settings') ?? '{}') as {
      state?: { imageDefaultWidth?: number }
    }
    expect(persisted.state?.imageDefaultWidth).toBe(75)
  })

  it('恢复默认重置全部文档设置项', async () => {
    useDocSettingsStore.getState().updateSettings({ tableAlign: 'left', imageAlign: 'left', tableDefaultWidth: 100, imageDefaultWidth: 75 })
    renderProviders(<SettingsModal open initialTab="doc" onClose={() => { }} />)

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))

    await waitFor(() => {
      expect(useDocSettingsStore.getState()).toMatchObject(DEFAULT_DOC_SETTINGS)
    })
    expect(screen.getAllByText('居中')).toHaveLength(2)
  })
})

describe('SettingsModal 用户资料页签（自助改密）', () => {
  beforeEach(() => {
    localStorage.clear()
    useAuthStore.setState({ user: profileUser, token: 't', loading: false, expired: false })
  })

  it('两次新密码不一致时阻止提交并提示', async () => {
    renderProviders(<SettingsModal open onClose={() => { }} />, {
      initialAuth: { user: profileUser, token: 't' },
    })

    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'oldpass1' } })
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'newpass1' } })
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'newpass2' } })
    fireEvent.click(screen.getByRole('button', { name: '更新资料' }))

    expect(await screen.findByText('两次输入的新密码不一致')).toBeInTheDocument()
    const { authApi } = await import('@/api')
    expect(authApi.changePassword).not.toHaveBeenCalled()
  })

  it('新密码与当前密码相同时阻止提交', async () => {
    renderProviders(<SettingsModal open onClose={() => { }} />, {
      initialAuth: { user: profileUser, token: 't' },
    })

    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'samepass' } })
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'samepass' } })
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'samepass' } })
    fireEvent.click(screen.getByRole('button', { name: '更新资料' }))

    expect(await screen.findByText('新密码不能与当前密码相同')).toBeInTheDocument()
    const { authApi } = await import('@/api')
    expect(authApi.changePassword).not.toHaveBeenCalled()
  })

  it('提交成功后清空本地登录态（强制重新登录）', async () => {
    renderProviders(<SettingsModal open onClose={() => { }} />, {
      initialAuth: { user: profileUser, token: 't' },
    })

    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'oldpass1' } })
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'newpass1' } })
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'newpass1' } })
    fireEvent.click(screen.getByRole('button', { name: '更新资料' }))

    const { authApi } = await import('@/api')
    await waitFor(() =>
      expect(authApi.changePassword).toHaveBeenCalledWith({
        current_password: 'oldpass1',
        new_password: 'newpass1',
      }),
    )
    await waitFor(() => {
      expect(useAuthStore.getState().token).toBeNull()
      expect(useAuthStore.getState().user).toBeNull()
    })
  })
})

describe('SettingsModal 移动端适配', () => {
  afterEach(() => {
    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
  })

  it('窄屏下用户资料三字段纵向堆叠，桌面端保持同行', () => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
    const { unmount } = renderProviders(<SettingsModal open onClose={() => { }} />)

    expect((screen.getByTestId('profile-fields') as HTMLElement).style.flexDirection).toBe('column')
    unmount()

    responsiveState = {
      deviceType: 'desktop', isMobile: false, isTablet: false, isDesktop: true,
      width: 1280, height: 800,
    }
    renderProviders(<SettingsModal open onClose={() => { }} />)
    expect((screen.getByTestId('profile-fields') as HTMLElement).style.flexDirection).toBe('row')
  })

  it('表格页签「间距 / 每页行数」一行允许换行，避免下拉被压缩', () => {
    renderProviders(<SettingsModal open onClose={() => { }} initialTab="table" />)

    const row = screen.getByTestId('table-display-row') as HTMLElement
    expect(row.style.flexWrap).toBe('wrap')
    expect(screen.getByTestId('density-select')).toBeInTheDocument()
    expect(screen.getByTestId('page-size-select')).toBeInTheDocument()
  })

  it('窄屏下导航回落为顶部横排，不再挤压内容宽度', () => {
    responsiveState = {
      deviceType: 'mobile', isMobile: true, isTablet: false, isDesktop: false,
      width: 390, height: 844,
    }
    renderProviders(<SettingsModal open onClose={() => { }} />)

    const tabs = document.querySelector('.settings-modal-tabs')
    expect(tabs?.classList.contains('is-top')).toBe(true)
    expect(tabs?.classList.contains('is-side')).toBe(false)
  })
})

// ─────────────── 默认页：进入工作区的落地优先级（需求 0161） ───────────────

describe('SettingsModal 默认页', () => {
  /** 命中落地顺序用例的偏好读写（msw 默认 GET 恒返回默认序，这里改成有状态） */
  function useLandingOrderHandlers(initial: string[] = ['tables', 'documents']) {
    let stored = [...initial]
    server.use(
      http.get('/api/v1/accounts/preferences', () =>
        HttpResponse.json({
          active_views: {}, workspace_order: [], favorite_view_ids: [], landing_order: stored,
        })),
      http.put('/api/v1/accounts/preferences/landing-order', async ({ request }) => {
        const body = await request.json() as { landing_order?: string[] }
        stored = body.landing_order ?? []
        return HttpResponse.json({ landing_order: stored })
      }),
    )
    return () => stored
  }

  it('默认顺序时展示「数据表 → 文档」，首/末位按钮禁用且恢复默认置灰', async () => {
    useLandingOrderHandlers()
    renderProviders(<SettingsModal open initialTab="landing" onClose={() => { }} />)

    await waitFor(() => expect(screen.getByTestId('landing-order-tables')).toHaveTextContent('1. 数据表'))
    expect(screen.getByTestId('landing-order-documents')).toHaveTextContent('2. 文档')
    expect(screen.getByTestId('landing-order-preview')).toHaveTextContent(
      '进入工作区时优先打开：数据表 → 文档',
    )
    expect(screen.getByTestId('landing-order-up-tables')).toBeDisabled()
    expect(screen.getByTestId('landing-order-down-documents')).toBeDisabled()
    expect(screen.getByTestId('landing-order-reset')).toBeDisabled()
  })

  it('上移 / 下移即时改写偏好并同步预览', async () => {
    const readStored = useLandingOrderHandlers()
    renderProviders(<SettingsModal open initialTab="landing" onClose={() => { }} />)

    await waitFor(() => expect(screen.getByTestId('landing-order-tables')).toHaveTextContent('1. 数据表'))
    // 数据表下移一位 → 文档优先
    fireEvent.click(screen.getByTestId('landing-order-down-tables'))
    await waitFor(() => expect(screen.getByTestId('landing-order-documents')).toHaveTextContent('1. 文档'))
    expect(screen.getByTestId('landing-order-tables')).toHaveTextContent('2. 数据表')
    expect(screen.getByTestId('landing-order-preview')).toHaveTextContent(
      '进入工作区时优先打开：文档 → 数据表',
    )
    await waitFor(() => expect(readStored()).toEqual(['documents', 'tables']))

    // 再把文档下移 → 数据表重新排到首位
    fireEvent.click(screen.getByTestId('landing-order-down-documents'))
    await waitFor(() => expect(screen.getByTestId('landing-order-tables')).toHaveTextContent('1. 数据表'))
    await waitFor(() => expect(readStored()).toEqual(['tables', 'documents']))
  })

  it('恢复默认把顺序写回 数据表 → 文档', async () => {
    const readStored = useLandingOrderHandlers(['documents', 'tables'])
    renderProviders(<SettingsModal open initialTab="landing" onClose={() => { }} />)

    await waitFor(() => expect(screen.getByTestId('landing-order-documents')).toHaveTextContent('1. 文档'))
    fireEvent.click(screen.getByTestId('landing-order-reset'))
    await waitFor(() => expect(screen.getByTestId('landing-order-tables')).toHaveTextContent('1. 数据表'))
    await waitFor(() => expect(readStored()).toEqual(['tables', 'documents']))
  })
})
