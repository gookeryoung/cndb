import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LANDING_ORDER, DEFAULT_WORKSPACE_MODULES, WORKSPACE_MODULE_LABEL, WORKSPACE_MODULES,
  normalizeLandingOrder, normalizeModules, workspaceLandingSegment, workspaceModulesFeatures,
  workspaceSwitchSegment,
} from './workspaceModules'
import type { WorkspaceModule } from './workspaceModules'

describe('workspaceModules 工作区功能模块元数据', () => {
  it('两模块清单与中文标签符合产品定义（顺序即勾选顺序）', () => {
    expect(WORKSPACE_MODULES).toEqual(['tables', 'documents'])
    expect(WORKSPACE_MODULE_LABEL).toEqual({
      tables: '数据表', documents: '文档',
    })
  })

  it('新建默认全部模块全选（ADR 0080 D8）', () => {
    expect(DEFAULT_WORKSPACE_MODULES).toEqual(['tables', 'documents'])
  })

  // 3 种非空组合矩阵 —— 与后端 tests/test_workspace_modules.py 逐项对齐（I3）
  it('3 种非空组合的功能开放矩阵与后端一致', () => {
    const cases: Array<[WorkspaceModule[], Record<string, boolean>]> = [
      [['tables'], { tables: true, documents: false, analytics: true, datasource: true }],
      [['documents'], { tables: false, documents: true, analytics: false, datasource: false }],
      [['tables', 'documents'], { tables: true, documents: true, analytics: true, datasource: true }],
    ]
    for (const [modules, expectPartial] of cases) {
      const feat = workspaceModulesFeatures(modules)
      expect(feat.tables).toBe(expectPartial.tables)
      expect(feat.documents).toBe(expectPartial.documents)
      expect(feat.analytics).toBe(expectPartial.analytics)
      expect(feat.datasource).toBe(expectPartial.datasource)
      // 质量检查恒开放（D4）
      expect(feat.quality).toBe(true)
    }
  })

  it('归一化：去重并按固定顺序输出', () => {
    expect(normalizeModules(['documents', 'tables', 'documents'])).toEqual(['tables', 'documents'])
    expect(normalizeModules(['documents'])).toEqual(['documents'])
  })

  it('归一化：存量含已移除模块（design）时丢弃该值，其余照常生效', () => {
    expect(normalizeModules(['tables', 'design'])).toEqual(['tables'])
    expect(normalizeModules(['design', 'documents'])).toEqual(['documents'])
    // 仅 design → 丢弃后为空 → 回退默认（读路径非空兜底，ADR 0211 D6）
    expect(normalizeModules(['design'])).toEqual(DEFAULT_WORKSPACE_MODULES)
  })

  it('归一化：非法输入（空 / 非数组 / 全未知）回退默认全模块', () => {
    expect(normalizeModules(undefined)).toEqual(DEFAULT_WORKSPACE_MODULES)
    expect(normalizeModules(null)).toEqual(DEFAULT_WORKSPACE_MODULES)
    expect(normalizeModules([])).toEqual(DEFAULT_WORKSPACE_MODULES)
    expect(normalizeModules('tables')).toEqual(DEFAULT_WORKSPACE_MODULES)
    expect(normalizeModules(['nope'])).toEqual(DEFAULT_WORKSPACE_MODULES)
  })

  it('落地页路由段：tables → documents 取第一个可用段（D9）', () => {
    expect(workspaceLandingSegment(['tables', 'documents'])).toBe('tables')
    expect(workspaceLandingSegment(['documents'])).toBe('documents')
    // 缺失/非法 → 默认全模块 → 落地 tables
    expect(workspaceLandingSegment(undefined)).toBe('tables')
    expect(workspaceLandingSegment([])).toBe('tables')
    // 读路径（接口 / 前端）对已移除的 design 是「丢该项后非空兜底 → 全模块」，因此落到 tables；
    // 「仅 design → documents」只发生在存量库的 drop 迁移里（ADR 0211 D4 / D6）。
    expect(workspaceLandingSegment(['design'] as unknown as WorkspaceModule[])).toBe('tables')
  })

  it('切换工作区路由段：保持当前一级模块（目标工作区已启用时）', () => {
    expect(workspaceSwitchSegment('documents', ['tables', 'documents'])).toBe('documents')
    expect(workspaceSwitchSegment('tables', ['tables', 'documents'])).toBe('tables')
    // 工作区设置恒显，不随目标模块变化
    expect(workspaceSwitchSegment('settings', ['documents'])).toBe('settings')
  })

  it('切换工作区路由段：目标未开放当前模块 → 落到目标工作区有的第一个一级模块默认页', () => {
    expect(workspaceSwitchSegment('documents', ['tables'])).toBe('tables')
    expect(workspaceSwitchSegment('tables', ['documents'])).toBe('documents')
    // 无当前段（主页 / 管理台等无工作区上下文）→ 等同于落地段
    expect(workspaceSwitchSegment(null, ['documents'])).toBe('documents')
    expect(workspaceSwitchSegment(undefined, ['tables'])).toBe('tables')
  })
})

describe('workspaceModules 默认落地页顺序（需求 0161）', () => {
  it('默认顺序与 ADR 0080 D9 一致', () => {
    expect(DEFAULT_LANDING_ORDER).toEqual(['tables', 'documents'])
  })

  it('归一：去重 + 丢未知 + 缺失项补尾，结果恒为完整排列', () => {
    expect(normalizeLandingOrder(undefined)).toEqual(['tables', 'documents'])
    expect(normalizeLandingOrder(null)).toEqual(['tables', 'documents'])
    expect(normalizeLandingOrder([])).toEqual(['tables', 'documents'])
    expect(normalizeLandingOrder('documents')).toEqual(['tables', 'documents'])
    expect(normalizeLandingOrder([1, 'bogus'])).toEqual(['tables', 'documents'])
    // 存量偏好里残留 design → 丢弃
    expect(normalizeLandingOrder(['design', 'documents', 'design'])).toEqual(['documents', 'tables'])
    expect(normalizeLandingOrder(['documents', 'tables', 'design'])).toEqual([
      'documents', 'tables',
    ])
  })

  // 偏好顺序 × 工作区模块组合矩阵 —— 只取「该工作区已启用」的第一个
  it('按偏好顺序取已启用模块，偏好首位未启用时顺延', () => {
    const docFirst: WorkspaceModule[] = ['documents', 'tables']

    expect(workspaceLandingSegment(['tables', 'documents'], docFirst)).toBe('documents')
    // 无文档模块 → 顺延到数据表
    expect(workspaceLandingSegment(['tables'], docFirst)).toBe('tables')
    expect(workspaceLandingSegment(['documents'], docFirst)).toBe('documents')
  })

  it('未传 / 非法偏好等价存量行为（I2 零回归）', () => {
    for (const modules of [
      ['tables'], ['documents'], ['tables', 'documents'],
    ] as WorkspaceModule[][]) {
      expect(workspaceLandingSegment(modules)).toBe(
        workspaceLandingSegment(modules, DEFAULT_LANDING_ORDER),
      )
      expect(workspaceLandingSegment(modules, [] as WorkspaceModule[])).toBe(
        workspaceLandingSegment(modules),
      )
    }
  })

  it('切工作区回落段同样按偏好顺序', () => {
    const docFirst: WorkspaceModule[] = ['documents', 'tables']
    // 当前在数据表、目标工作区只有文档 → 按偏好优先文档
    expect(workspaceSwitchSegment('tables', ['documents'], docFirst)).toBe('documents')
    // 目标工作区已启用当前模块 → 保持当前模块（偏好不改变该优先权）
    expect(workspaceSwitchSegment('tables', ['tables', 'documents'], docFirst)).toBe('tables')
  })
})
