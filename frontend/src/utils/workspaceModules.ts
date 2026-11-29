/** 工作区功能模块 —— 模块元数据与「按模块开放的功能」计算（ADR 0080）.
 *
 * 创建弹窗、工作区设置、顶部页签与侧栏门控共用，与后端
 * `workspaces/modules.py` 语义逐项一致（I2/I3）。
 * 三模块可任意勾选组合；数据分析 / 数据同步强绑定数据表（派生功能，
 * 不出现在勾选 UI 与 API 字段）；采集策略要求「有表或文档」二者其一；
 * 质量检查恒开放（D4）。
 */

export type WorkspaceModule = 'tables' | 'documents' | 'design'

/** 模块清单（有序：决定勾选 UI 与校验归一化顺序） */
export const WORKSPACE_MODULES: readonly WorkspaceModule[] = ['tables', 'documents', 'design']

/** 新建工作区默认模块：三模块全选（ADR 0080 D8） */
export const DEFAULT_WORKSPACE_MODULES: WorkspaceModule[] = ['tables', 'documents', 'design']

/** 模块中文名 */
export const WORKSPACE_MODULE_LABEL: Record<WorkspaceModule, string> = {
  tables: '数据表',
  documents: '文档',
  design: '设计',
}

/**
 * 模块成熟度徽标（创建 / 设置卡片上跟在模块名后的小标记）.
 *
 * 只有进入 public 之前的模块才登记在这里：`design` 的建模能力与导入 / 导出文件格式
 * 仍在演进，建工作区时先给一句标识，避免用户按「稳定功能」预期使用。
 * 未列出的模块不显示徽标。
 */
export const WORKSPACE_MODULE_BADGE: Partial<Record<WorkspaceModule, string>> = {
  design: 'beta',
}

/** 模块一句话说明（创建/设置卡片展示） */
export const WORKSPACE_MODULE_HINT: Record<WorkspaceModule, string> = {
  tables: '数据表、数据分析与数据同步（三者强绑定）',
  documents: '结构化文档协作与分享',
  design: '结构 DSL 建模与 3D 实时预览（beta：能力与文件格式仍在演进）',
}

/** 模块图标（antd 图标组件名，选型卡片渲染用） */
export const WORKSPACE_MODULE_ICON: Record<WorkspaceModule, string> = {
  tables: 'DatabaseOutlined',
  documents: 'FileTextOutlined',
  design: 'ToolOutlined',
}

/** 允许在新增/修改时勾选的模块选项（顺序即展示顺序） */
export const WORKSPACE_MODULE_OPTIONS: Array<{ value: WorkspaceModule; label: string }> =
  WORKSPACE_MODULES.map(m => ({ value: m, label: WORKSPACE_MODULE_LABEL[m] }))

/** 校验并归一模块集合：非空、白名单、去重、按 WORKSPACE_MODULES 固定顺序.
 *  非法输入回退全三模块（容忍旧数据/旧备份），语义对齐后端 workspace_modules_from_meta. */
export function normalizeModules(value: unknown): WorkspaceModule[] {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_WORKSPACE_MODULES]
  const known = new Set<string>(WORKSPACE_MODULES)
  const filtered = value.filter((v): v is WorkspaceModule => typeof v === 'string' && known.has(v))
  if (filtered.length === 0) return [...DEFAULT_WORKSPACE_MODULES]
  return WORKSPACE_MODULES.filter(m => filtered.includes(m))
}

export interface WorkspaceFeatures {
  /** 数据表功能（列表 / 表详情 / 侧栏导航） */
  tables: boolean
  /** 文档功能（文档页签 / 文档区） */
  documents: boolean
  /** 设计功能（结构 DSL + 3D 实时预览） */
  design: boolean
  /** 数据分析功能（数据表派生，强绑定） */
  analytics: boolean
  /** 数据同步功能（数据表派生，强绑定） */
  datasource: boolean
  /** 质量检查功能：所有工作区恒开放（ADR 0080 D4） */
  quality: boolean
}

/** 按模块集合解析开放的功能模块；缺失/非法时按默认全三模块处理. */
export function workspaceModulesFeatures(modules?: WorkspaceModule[] | null): WorkspaceFeatures {
  const enabled = new Set(normalizeModules(modules))
  return {
    tables: enabled.has('tables'),
    documents: enabled.has('documents'),
    design: enabled.has('design'),
    analytics: enabled.has('tables'),
    datasource: enabled.has('tables'),
    quality: true,
  }
}

/** 默认落地页优先级：与后端 `DEFAULT_LANDING_ORDER`（需求 0161）逐项一致.
 *  未设置偏好 / 值非法时即用它，等价 ADR 0080 D9 的 tables → documents → design。 */
export const DEFAULT_LANDING_ORDER: WorkspaceModule[] = [...WORKSPACE_MODULES]

/** 归一落地页顺序：去重 → 丢未知项 → 缺失模块按默认序补到尾部.
 *  结果恒为三模块完整排列（与后端 `normalize_landing_order` 同口径）。 */
export function normalizeLandingOrder(order?: unknown): WorkspaceModule[] {
  const items = Array.isArray(order) ? order : []
  const seen = new Set<WorkspaceModule>()
  const ordered: WorkspaceModule[] = []
  const known = new Set<string>(WORKSPACE_MODULES)
  for (const value of items) {
    if (typeof value !== 'string' || !known.has(value)) continue
    const module = value as WorkspaceModule
    if (seen.has(module)) continue
    seen.add(module)
    ordered.push(module)
  }
  ordered.push(...DEFAULT_LANDING_ORDER.filter(m => !seen.has(m)))
  return ordered
}

/** 工作区落地页路由段：按用户偏好顺序取该工作区**已启用**的第一个模块（需求 0161）.
 *
 * - `landingOrder` 缺省 / 非法 → 默认 `tables → documents → design`（ADR 0080 D9，存量行为不变）；
 * - 偏好首位模块在目标工作区未启用时顺延下一个，不会落到空页。
 */
export function workspaceLandingSegment(
  modules?: WorkspaceModule[] | null,
  landingOrder?: WorkspaceModule[] | null,
): 'tables' | 'documents' | 'design' {
  const enabled = new Set(normalizeModules(modules))
  const hit = normalizeLandingOrder(landingOrder).find(m => enabled.has(m))
  return hit ?? 'tables'
}

/** 切换工作区时保持的一级导航段（三模块 + 恒开放的统计 / 工作区设置）. */
export type WorkspaceNavSegment = WorkspaceModule | 'stats' | 'settings'

/** 切换工作区时的目标路由段：保持当前一级模块（目标工作区已启用时）；
 * 目标工作区不存在该模块时，落到它有的**第一个一级模块默认页**（数据表 → 文档 → 设计，
 * 与顶部导航顺序一致，即 `workspaceLandingSegment`）；「工作区设置」恒显，保持不变。
 *
 * 口径（0081 C4 补充）：顶部一级导航是「当前工作区」的功能切面，切换工作区后仍停在同一
 * 一级模块，用户看到的是目标工作区的对应内容；二级派生段（数据分析 / 数据同步 /
 * 质量检查）由调用方统一折算为 `tables` 再传入。
 */
export function workspaceSwitchSegment(
  current: WorkspaceNavSegment | null | undefined,
  modules?: WorkspaceModule[] | null,
  landingOrder?: WorkspaceModule[] | null,
): string {
  if (current === 'stats') return 'stats'
  if (current === 'settings') return 'settings'
  if (current && new Set(normalizeModules(modules)).has(current)) return current
  return workspaceLandingSegment(modules, landingOrder)
}
