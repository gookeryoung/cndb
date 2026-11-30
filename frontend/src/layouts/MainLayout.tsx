import React, { Suspense, lazy, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { Outlet, useNavigate, useParams, useSearchParams, useLocation, Navigate } from 'react-router-dom'
import { Layout, Menu, Dropdown, Avatar, Button, App as AntApp, Tooltip, Tabs, Drawer, Tree, Form, Space } from 'antd'
import type { MenuProps, TabsProps } from 'antd'
import type { DataNode } from 'antd/es/tree'
import {
  LogoutOutlined, TableOutlined,
  UserOutlined, ExclamationCircleOutlined, SearchOutlined,
  SettingOutlined, SafetyOutlined, QuestionCircleOutlined,
  MenuOutlined, InfoCircleOutlined,
  DatabaseOutlined,
  FolderOutlined, FolderOpenOutlined,
  PullRequestOutlined, BarChartOutlined, CloudDownloadOutlined,
  SafetyCertificateOutlined, ToolOutlined,
  RobotOutlined, SnippetsOutlined, FolderFilled, FileTextOutlined, SortAscendingOutlined, PaperClipOutlined,
  MenuUnfoldOutlined, MenuFoldOutlined, FileAddOutlined,
  LockOutlined, ApartmentOutlined, HolderOutlined, HomeOutlined, HighlightOutlined,
} from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { designsApi, systemApi, tableApi, tableGroupApi, teamApi, workspaceApi } from '@/api'
import type { TableGroup, TableSummary, Team, Workspace } from '@/api'
import { useTableHoverPrefetch } from '@/pages/workspace/tablePrefetch'
import { documentsApi } from '@/api/documents'
import { ancestorChain, buildDocTree, type DocTreeNode } from '@/pages/documents/DocumentTree'
import { useHoveredPathKey } from '@/components/pathHover'
import {
  WORKSPACE_SETTINGS_SECTIONS, normalizeWorkspaceSettingsSection,
} from '@/pages/settings/workspaceSettingsSections'
import {
  WORKSPACE_STATS_SECTIONS, normalizeWorkspaceStatsSection,
} from '@/pages/workspace/workspaceStatsSections'
import { ADMIN_SECTIONS, normalizeAdminSection } from '@/pages/admin/adminSections'
import {
  describeSort, DOC_SORT_OPTIONS, setDocTitleFilter, sortDocTree, sortToValue, useDocSortPref,
  useDocTitleFilter, valueToSort,
} from '@/pages/documents/docTreeSort'
import GlobalSearch from '@/components/GlobalSearch'
import SearchInput from '@/components/SearchInput'
import { BrandMark } from '@/components/BrandMark'
import ScopeSwitcher from '@/components/ScopeSwitcher'
import CreateTeamModal, { type CreateTeamValues } from '@/components/CreateTeamModal'
import { useTeamCreate } from '@/hooks/useTeamCreate'
import { useAuthStore, useUiStore } from '@/store'
import { useResponsive } from '@/hooks/useResponsive'
import { useLandingOrder } from '@/hooks/useLandingOrder'
import { usePreferences } from '@/hooks/useFavoriteViews'
import {
  workspaceLandingSegment, workspaceModulesFeatures, workspaceSwitchSegment,
  type WorkspaceNavSegment,
} from '@/utils/workspaceModules'
import { formatMeta } from '@/components/Document/docFormat'
import { scrollActiveTabIntoViewNextFrame } from './tabScroll'
import { readScrollTop, writeScrollTop } from './scrollMemory'
import { recordRecentWorkspace } from '@/utils/recentWorkspaces'
import { usePersistedState } from '@/utils/persistedState'
import { WEIGHT } from '@/theme/tokens'

// 主页导航 rail：只在无工作区上下文（主页 / 团队页）出现，lazy 化避免计入应用外壳体积
const HomeNav = lazy(() => import('@/components/HomeNav'))
// 设计结构导航：仅「设计」段侧栏需要（产品列表 ↔ 结构树），lazy 化把它从应用外壳 chunk 拆出
const DesignStructureNav = lazy(() => import('@/pages/design/DesignStructureNav'))
// Modal 组件 lazy import：点击打开时才加载
const SettingsModal = lazy(() => import('@/pages/settings/SettingsModal'))
// 关于系统弹窗 lazy import：点击打开时才加载
const AboutModal = lazy(() => import('@/components/AboutModal'))
// 新手引导：MainLayout 挂载一次，内部自行判定触发时机
const OnboardingTour = lazy(() => import('@/components/onboarding/OnboardingTour'))

function ModalFallback() {
  return null
}

/** 侧栏宽度约束（需求 0162 C5）：默认 260，可拖拽范围 200–420，越界夹取 */
export const SIDER_WIDTH_DEFAULT = 260
export const SIDER_WIDTH_MIN = 200
export const SIDER_WIDTH_MAX = 420

export function clampSiderWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDER_WIDTH_DEFAULT
  return Math.min(SIDER_WIDTH_MAX, Math.max(SIDER_WIDTH_MIN, Math.round(width)))
}

/** 数据表模块工作区级页签 → 路由段（其余页签 key 即路由段） */
const TABLE_LEVEL_TAB_PATHS: Record<string, string> = {
  // 关联图（需求 0187 C7）：路由段是 tables/graph，与页签 key 不同名，
  // 缺这一项时会按 key 直拼成 /w/:wid/table-graph → 命中 * 兜底跳回 /home（实测）
  'table-graph': 'tables/graph',
  'change-requests': 'tables/change-requests',
  issues: 'tables/issues',
}

/** 文档区二级页定义 —— 与表级子页同形，但作用域是工作区下的全部文档（无「文档设置」）.
 * 「文档结构」在前（0082 C4）：指向既有文档总览列表页（/documents），作为文档模块的根级页签入口；
 * 「质量检查」（ADR 0080 D4）指向文档上下文的质量检查页（/documents/pipelines），
 * 只呈现 document/* 检查动作与规则，不跳到数据表段；其余子页同样导航到 /documents/<key>。 */
const DOCUMENT_SUBPAGES = [
  { key: 'structure', label: '文档结构', icon: <FolderOpenOutlined />, to: '' },
  // 需求 0189 C1：称谓统一为「知识图谱」（页面标题同名），路由段仍是 graph（C2 只改称谓不改契约）
  { key: 'graph', label: '知识图谱', icon: <ApartmentOutlined />, to: 'graph' },
  { key: 'pipelines', label: '质量检查', icon: <SafetyCertificateOutlined />, to: 'pipelines' },
  // 内容模板（需求 0169 / ADR 0177 C3）：从模板新建文档的正文骨架，与导出模板同一页的不同分区
  // 顺序：内容模板在导出模板之前（先写什么、再长什么样）
  { key: 'content-templates', label: '内容模板', icon: <FileTextOutlined />, to: 'templates?kind=content' },
  // 导出模板（ADR 0152 / 0177）：工作区级 Word / PDF 排版模板
  // 命名取直白一套（ADR 0177 C2 / D3）：「导出模板」/「内容模板」，不再用泛称「模板」
  { key: 'templates', label: '导出模板', icon: <SnippetsOutlined />, to: 'templates' },
  // 白板模板（ADR 0203 P3）：本期只读内置库；放在最后，避免挤占内容 / 导出模板的常规位置
  { key: 'scene-templates', label: '白板模板', icon: <HighlightOutlined />, to: 'templates?kind=scene' },
  // 附件（需求 0174）：工作区上传文件与孤儿回收
  { key: 'attachments', label: '附件', icon: <PaperClipOutlined />, to: 'attachments' },
  { key: 'change-requests', label: '修改申请', icon: <PullRequestOutlined />, to: 'change-requests' },
  { key: 'issues', label: '问题清单', icon: <ExclamationCircleOutlined />, to: 'issues' },
] as const

/** 设计区二级页定义 —— 与文档区同形（cn-table-crumb + cn-table-tab）。
 * 0083：仅「设计结构」一项，`to: ''` 即模块根页（/w/:wid/design）作为默认页；
 * 编辑器页（/w/:wid/design/:id）显示页签但无子页激活。设计区不引入双轨修改申请（ADR 0079 D6）。 */
const DESIGN_SUBPAGES = [
  { key: 'structure', label: '设计结构', icon: <ApartmentOutlined />, to: '' },
] as const

/** 文档树节点 → antd Tree 节点：文件夹/文档区分图标，原始节点挂在 docNode 供点击导航. */
/** 大纲节点 → antd 节点（`hoveredKey` 用于路径联动高亮，需求 0202 C7） */
function toTreeNode(node: DocTreeNode, hoveredKey: string | null = null): DataNode {
  // 格式图标与文档页树同口径（docFormat 单点维护）：PDF / 图片等按格式区分形状与配色
  const fmt = formatMeta(node.content_type, node.is_folder)
  const FormatIcon = fmt.Icon
  return {
    key: String(node.id),
    icon: node.is_folder
      ? <FolderFilled style={{ color: 'var(--cn-primary, #1677ff)' }} />
      : <FormatIcon style={{ color: fmt.color }} />,
    // 可见性提示：未发布的文档同事看不到，明确告知以免误以为"文档丢了"（与旧文档树口径一致）
    // 单行省略：文本占满剩余宽度截断（完整标题放 title 悬停提示），私有锁等尾缀图标不参与截断
    title: (
      <span
        className={
          hoveredKey === String(node.id)
            ? 'cn-doc-sider-title cn-doc-sider-title-path-hover'
            : 'cn-doc-sider-title'
        }
        title={node.title}
        data-testid={`doc-tree-doc-${node.id}`}
      >
        <span className="cn-doc-sider-title-text">{node.title}</span>
        {!node.is_folder && node.visibility === 'private' && (
          <Tooltip title="未发布：仅你与工作区所有者可见">
            <LockOutlined
              aria-label="仅自己可见"
              data-testid={`doc-visibility-${node.id}`}
              style={{ marginLeft: 6, fontSize: 'var(--cn-text-2xs)', color: 'var(--cn-text-secondary, #8c8c8c)' }}
            />
          </Tooltip>
        )}
      </span>
    ),
    docNode: node,
    children: node.children.map(child => toTreeNode(child, hoveredKey)),
  } as DataNode
}

/** 树标题过滤：保留命中节点及其祖先链（空关键词返回原树） */
function filterDocTree(nodes: DocTreeNode[], keyword: string): DocTreeNode[] {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return nodes
  const walk = (node: DocTreeNode): DocTreeNode | null => {
    const children = node.children.map(walk).filter((c): c is DocTreeNode => c !== null)
    if (node.title.toLowerCase().includes(kw) || children.length > 0) return { ...node, children }
    return null
  }
  return nodes.map(walk).filter((n): n is DocTreeNode => n !== null)
}

/** 内容区骨架 —— 懒加载页面在 Content 内挂起时的占位，避免整页高度跳动 */
function ContentFallback() {
  return (
    <div className="cn-page" aria-label="页面加载中">
      <div style={{ height: 28, width: 220, borderRadius: 'var(--cn-radius-base)', background: 'var(--cn-border)' }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--cn-space-lg)' }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} style={{ height: 40, borderRadius: 'var(--cn-radius-lg)', background: 'var(--cn-border)', opacity: 0.5 }} />
        ))}
      </div>
    </div>
  )
}

/** 移动端团队导航只消费工作区的跳转字段 */
type TeamWorkspaceLike = Pick<Workspace, 'id' | 'name' | 'modules'>

const { Header, Sider, Content } = Layout

export default function MainLayout() {
  const navigate = useNavigate()
  const { modal, message } = AntApp.useApp()
  const { wid, tid, docId } = useParams<{ wid: string; tid?: string; docId?: string }>()
  const routerLocation = useLocation()
  const location = routerLocation.pathname
  /** 查询串：模板页用 `?kind=export|content` 分区（ADR 0177 C3 / D4） */
  const locationSearch = routerLocation.search
  /** 管理台上下文（/admin）：无工作区语义，侧栏改列管理台分项 */
  const inAdminConsole = location.startsWith('/admin')
  const user = useAuthStore(s => s.user)
  const logout = useAuthStore(s => s.logout)
  const { isMobile, width: viewportWidth } = useResponsive()
  /** 顶栏紧凑档（<1280）：收起品牌字 / 面包屑 / 导航文字，避免与搜索和操作按钮互相挤压 */
  const compactHeader = !isMobile && viewportWidth < 1280
  /** 窄档（<1024）：在紧凑档基础上进一步收窄搜索框 */
  const narrowHeader = !isMobile && viewportWidth < 1024
  const queryClient = useQueryClient()
  // 侧栏折叠态：本地偏好持久化，刷新 / 重新进入后保持用户最后一次选择
  const [collapsed, setCollapsed] = usePersistedState('cndb_sider_collapsed', false)
  // 侧栏宽度：桌面端可拖拽并记忆（需求 0162 C5），默认 260
  const [siderWidth, setSiderWidth] = usePersistedState<number>('cndb_sider_width_v1', SIDER_WIDTH_DEFAULT)
  const siderResizeRef = useRef<{ startX: number; startWidth: number } | null>(null)

  /** 拖拽侧栏右边缘：按下后跟随鼠标更新宽度，松手解绑（需求 0162 C5） */
  const startSiderResize = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    siderResizeRef.current = { startX: event.clientX, startWidth: siderWidth }
    const handleMove = (moveEvent: MouseEvent) => {
      const origin = siderResizeRef.current
      if (!origin) return
      setSiderWidth(clampSiderWidth(origin.startWidth + (moveEvent.clientX - origin.startX)))
    }
    const handleUp = () => {
      siderResizeRef.current = null
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }, [siderWidth, setSiderWidth])
  const settingsOpen = useUiStore(s => s.settingsOpen)
  const settingsTab = useUiStore(s => s.settingsTab)
  const openSettings = useUiStore(s => s.openSettings)
  const closeSettings = useUiStore(s => s.closeSettings)
  // 新建团队（需求 0204 C3）：顶栏切换器与移动端抽屉共用同一弹窗与同一条提交链（C4）
  const [createTeamOpen, setCreateTeamOpen] = useState(false)
  const [createTeamForm] = Form.useForm<CreateTeamValues>()
  const { create: createTeam, creating: creatingTeam } = useTeamCreate({
    onCreated: () => { setCreateTeamOpen(false); createTeamForm.resetFields() },
  })
  // 关于系统弹窗开关 —— 所有登录用户可见
  const [aboutOpen, setAboutOpen] = useState(false)
  /** 顶部导航横滑容器（工作区页签 + 二级页签）—— 窄屏下把激活项滚入可视区 */
  const wsTabsRef = useRef<HTMLDivElement>(null)
  /** 内容区滚动容器：滚动时记录位置，返回 / 刷新同页后恢复（会话级） */
  const contentRef = useRef<HTMLDivElement>(null)
  const scrollSaveTimerRef = useRef<number | undefined>(undefined)
  const handleContentScroll = useCallback(() => {
    const el = contentRef.current
    if (!el) return
    const top = el.scrollTop
    window.clearTimeout(scrollSaveTimerRef.current)
    scrollSaveTimerRef.current = window.setTimeout(() => writeScrollTop(location, top), 150)
  }, [location])

  // 路由切换后恢复上次滚动位置；内容为懒加载，等两帧让高度稳定后再设置，避免被 clamp 到 0
  useEffect(() => {
    const top = readScrollTop(location)
    if (top <= 0) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const el = contentRef.current
        if (el) el.scrollTop = top
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [location])

  // 离开路由 / 卸载时清掉待写定时器，避免把上一页位置写到新路径
  useEffect(() => () => window.clearTimeout(scrollSaveTimerRef.current), [location])
  const [searchParams, setSearchParams] = useSearchParams()
  // 移动端抽屉导航开关（仅 isMobile 时渲染汉堡入口）
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  /** 跨表导航时保留当前 URL 的 query params（如 ?mode=calendar、?view=123）. */
  const navigateToTable = useCallback((targetWid: string | number, targetTid: string | number) => {
    const params = new URLSearchParams()
    // 复制需要保留的 params
    for (const key of ['mode', 'view']) {
      const v = searchParams.get(key)
      if (v) params.set(key, v)
    }
    const qs = params.toString()
    navigate(`/w/${targetWid}/tables/${targetTid}${qs ? `?${qs}` : ''}`)
  }, [searchParams, navigate])

  /** hover 预取表详情 / 视图 / 首帧行数据 / GridPage chunk —— 200ms 防抖，离开即取消（ADR 0116 C7）. */
  const prefetchTable = useTableHoverPrefetch(queryClient, wid)

  const { data: workspaces = [], isLoading: wsLoading } = useQuery({
    queryKey: ['workspaces'],
    queryFn: () => workspaceApi.list(),
  })

  // 团队列表（需求 0157）：顶栏切换器与移动端抽屉按团队分组；失败不阻断导航
  const { data: teams = [] } = useQuery<Team[]>({
    queryKey: ['teams'],
    queryFn: () => teamApi.list(),
    retry: false,
  })

  // 「关于系统」弹窗的缓存预热（需求 0190 C2）：版本号已从顶栏移出，
  // 这份查询仅用于保持与弹窗共享的缓存键，避免打开弹窗时再拉一次。
  // 版本是非关键信息，失败静默不重试。
  useQuery({
    queryKey: ['system-about'],
    queryFn: systemApi.about,
    staleTime: 60_000,
    retry: false,
  })

  const currentWs = workspaces.find(w => String(w.id) === wid)
  /** 当前工作区按勾选模块开放的功能（模块缺失/非法时按默认全三模块兜底） */
  const wsFeatures = workspaceModulesFeatures(currentWs?.modules)
  /** 进入工作区的默认落地页优先级（需求 0161；缺省等价 tables → documents → design） */
  const landingOrder = useLandingOrder()
  /** 偏好未就绪时不得先按默认序重定向（否则会落到错误段且不再纠正，需求 0161 C3） */
  const { isPending: landingPrefsPending } = usePreferences()

  const { data: tables = [], isSuccess: tablesReady } = useQuery({
    queryKey: ['workspaces', wid, 'tables'],
    queryFn: () => (wid ? tableApi.list(wid) : Promise.resolve([])),
    enabled: !!wid && wsFeatures.tables,
  })

  // 表分组（需求 0137）：无分组时侧栏保持平铺，有分组时按组展示（默认不分组）
  const { data: tableGroups = [] } = useQuery({
    queryKey: ['workspaces', wid, 'table-groups'],
    queryFn: () => (wid ? tableGroupApi.list(wid) : Promise.resolve([])),
    enabled: !!wid && wsFeatures.tables,
  })
  /** 侧栏分组拖拽中的分组 id（HTML5 DnD；落点即目标分组位置） */
  const [dragGroupId, setDragGroupId] = useState<number | null>(null)

  // 文档数徽标：limit=1 仅取 total 计数，避免拉全量
  const { data: docCount, isSuccess: docsReady } = useQuery({
    queryKey: ['documents', Number(wid), 'count'],
    queryFn: () => documentsApi.list(Number(wid), { limit: 1 }),
    enabled: !!wid && wsFeatures.documents,
    staleTime: 60_000,
  })

  // 设计数徽标：设计列表端点无分页，与设计管理页共用 ['designs', wid] 缓存，新建 / 删除后自动刷新
  const { data: designs = [], isSuccess: designsReady } = useQuery({
    queryKey: ['designs', wid],
    queryFn: () => (wid ? designsApi.list(wid) : Promise.resolve([])),
    enabled: !!wid && wsFeatures.design,
    staleTime: 60_000,
  })

  // 文档侧栏的文档树：与文档管理页同源 tree 端点（共享 react-query 缓存），全量文档+文件夹
  const inDocumentsContext = !!wid && location.startsWith(`/w/${wid}/documents`)
  // 设计模块上下文：页签行不再渲染工作区级质量检查（2026-11-02 用户口径）
  const inDesignContext = !!wid && location.startsWith(`/w/${wid}/design`)
  const { data: docsTreeData, isSuccess: docsTreeReady } = useQuery({
    // 注意 key 用数字 wid：文档页 invalidateQueries 按 ['documents', <number>] 前缀失效，
    // 字符串 wid 与数字 workspaceId 严格不等会导致前缀匹配不上、侧边栏不随页面变更刷新
    queryKey: ['documents', Number(wid), 'tree'],
    queryFn: () => documentsApi.tree(Number(wid)),
    enabled: !!wid && wsFeatures.documents && inDocumentsContext,
  })
  const docTree = useMemo(() => buildDocTree(docsTreeData ?? []), [docsTreeData])
  // 树排序偏好（沿用原页面内左树的 docTreeSort 口径）：与文档内容区排序控件共享同一偏好，实时同步
  const [docSort, setDocSort] = useDocSortPref()
  // 标题过滤（与文档内容区过滤框联动，共享同一关键词；命中节点及其祖先链保留）
  const [docTreeKeyword] = useDocTitleFilter()
  // 编辑器路由参数：仅纯数字为真实文档 id（静态子页段不会落入 docId，此处双保险）
  const activeDocId = docId && /^\d+$/.test(docId) ? docId : undefined
  // 树展开态：用户展开/收起前按「当前文档祖先链 + 一级文件夹」自动展开；
  // 首次手动交互后以持久化状态为准（按工作区、会话级），刷新 / 返回不丢。
  const [docTreeState, setDocTreeState] = usePersistedState<{
    expanded: string[] | null
    collapsedAll: boolean
  }>(
    `cndb_doc_tree_state_v1:${wid ?? 'none'}`,
    { expanded: null, collapsedAll: false },
    'session',
  )
  /** 当前树中的文件夹 id —— 写入展开态时剪掉已删除节点，避免持久化集合无限膨胀 */
  const folderIds = useMemo(() => {
    const ids = new Set<string>()
    const walk = (nodes: DocTreeNode[]) => {
      for (const node of nodes) {
        if (node.is_folder) ids.add(String(node.id))
        walk(node.children)
      }
    }
    walk(docTree)
    return ids
  }, [docTree])
  const setDocTreeExpanded = (keys: string[]) => {
    setDocTreeState(s => ({ ...s, expanded: keys.filter(k => folderIds.has(k)) }))
  }
  const autoExpanded = useMemo(() => {
    const rootFolders = docTree.filter(n => n.is_folder).map(n => String(n.id))
    if (!activeDocId) return rootFolders
    return [...ancestorChain(docsTreeData ?? [], Number(activeDocId)).map(d => String(d.id)), ...rootFolders]
  }, [docTree, docsTreeData, activeDocId])
  const docTreeExpanded = docTreeState.expanded ?? autoExpanded
  // 路径 → 侧栏联动（需求 0202 C7）：面包屑悬停的层级，对应节点加高亮类
  const hoveredPathKey = useHoveredPathKey()
  // 侧栏 reveal（需求 0202 C6）：当前文档 / 目录变化时把树里的目标行滚进可视区。
  // 与设计结构树（DesignStructureNav）已有的 scrollTo 口径对齐 —— 深链进入后
  // 选中节点可能落在滚动区外，侧栏就看不到「我在哪」。expand 交给 autoExpanded，
  // 这里只负责滚动，且用 block:'nearest' 避免把已可见行也顶到顶部。
  const docTreeRef = useRef<HTMLDivElement | null>(null)
  const docParentId = searchParams.get('parent')
  const revealKey = activeDocId ?? docParentId
  useEffect(() => {
    if (!revealKey || !docTreeRef.current) return
    // 树是虚拟列表：节点可能尚未渲染，等一帧让展开态生效后再找
    const raf = requestAnimationFrame(() => {
      const row = docTreeRef.current?.querySelector<HTMLElement>(
        `[data-testid="doc-tree-doc-${CSS.escape(revealKey)}"]`,
      )
      row?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(raf)
  }, [revealKey, docTreeExpanded])
  // 展开全部 / 收起全部：图标随切换变化（收起态下一键展开全部节点，展开态下一键收起）
  const treeCollapsed = docTreeState.collapsedAll
  const toggleTreeExpanded = () => {
    setDocTreeState(s => ({
      collapsedAll: !s.collapsedAll,
      expanded: s.collapsedAll ? docTree.map(n => String(n.id)) : [],
    }))
  }

  // 后端已按 DataTable.order（用户拖拽顺序）返回，这里直接使用即可。
  /** 侧栏表搜索关键词：按表名过滤，按工作区会话级记忆（去编辑器再回来不丢） */
  const [tableKeyword, setTableKeyword] = usePersistedState(
    `cndb_table_keyword:${wid ?? 'none'}`, '', 'session',
  )
  const orderedTables = useMemo(
    () => tables.filter(t => t.name.toLowerCase().includes(tableKeyword.trim().toLowerCase())),
    [tables, tableKeyword],
  )

  // ── 表上下文 ──
  // 2026-11-03 用户口径：取消表级导航（表名 / 数据表设置入口 / 分隔符），
  // 选中单表时只保留工作区级页签；表设置路由仍可直接访问。
  const inTableContext = !!wid && !!tid && location.startsWith(`/w/${wid}/tables/${tid}`)

  // 激活态由 pathname 驱动：表详情页及表级子页一律落在「数据表」，
  // 避免表设置页（/tables/:tid/settings）被误判为「工作区设置」
  const activeWsTab = inTableContext
    ? 'tables'
    : location.includes('/documents')
      ? 'documents'
      : location.includes('/design')
        ? 'design'
        : location.includes(`/w/${wid}/tables/graph`)
          ? 'table-graph'
          : location.includes(`/w/${wid}/tables/change-requests`)
            ? 'change-requests'
            : location.includes(`/w/${wid}/tables/issues`)
              ? 'issues'
        : location.includes('/analytics')
          ? 'analytics'
          : location.includes('/datasource')
            ? 'datasource'
            : location.includes('/pipelines')
              ? 'pipelines'
              : location.includes(`/w/${wid}/stats`)
                ? 'stats'
                : location.includes('/settings')
                  ? 'settings'
              : 'tables'

  /** 数据表派生二级功能（数据分析 / 数据同步）的显示窗口：仅在数据表模块上下文
   * （表列表、表级页、分析段、同步段、质量检查段）显示；切到文档 / 设计 / 工作区设置一级模块时隐藏，
   * 避免与当前模块无关的入口干扰导航。工作区级质量检查页（/pipelines）属数据表域：
   * 落在该页时窗口保持开启（与数据分析行为一致），页签行不消失。 */
  const tablesDerivedActive =
    activeWsTab === 'tables' || activeWsTab === 'analytics' || activeWsTab === 'datasource'
    || activeWsTab === 'pipelines'
    || activeWsTab === 'change-requests' || activeWsTab === 'issues'
    || activeWsTab === 'table-graph'

  /** 当前所在的一级导航段 —— 切换工作区时保持（0081 C4）。
   * 二级派生段（数据分析 / 数据同步 / 质量检查）属数据表域，折算为 `tables`；
   * 「工作区设置」恒显，保持不变。 */
  const currentNavSegment: WorkspaceNavSegment =
    activeWsTab === 'documents' ? 'documents'
      : activeWsTab === 'design' ? 'design'
        : activeWsTab === 'stats' ? 'stats'
          : activeWsTab === 'settings' ? 'settings'
            : 'tables'

  /** 顶栏一级模块导航（需求 0081 C4）：数据表 → 文档 → 设计 → 项目 → 统计 → 工作区设置.
   *
   * 前三项按勾选模块门控（ADR 0080 口径），「统计」「工作区设置」恒显；
   * 统计放在工作区设置左侧（GitHub Insights 同形）。
   * 数据表 / 文档 / 设计带数量徽标（仅数据就绪后渲染，0 也显示）；
   * key 即路由段（/w/:wid/{key}），激活态由 activeWsTab 驱动。
   * 仅桌面端渲染：移动端顶栏放不下，一级模块维持页签行承载（C5）。
   */
  const headerNavItems = [
    ...(wsFeatures.tables ? [{
      key: 'tables',
      icon: <DatabaseOutlined />,
      label: '数据表',
      count: tablesReady ? tables.length : undefined,
    }] : []),
    ...(wsFeatures.documents ? [{
      key: 'documents',
      icon: <FileTextOutlined />,
      label: '文档',
      count: docsReady && docCount ? docCount.total : undefined,
    }] : []),
    ...(wsFeatures.design ? [{
      key: 'design',
      icon: <ToolOutlined />,
      label: '设计',
      count: designsReady ? designs.length : undefined,
    }] : []),
    { key: 'stats', icon: <BarChartOutlined />, label: '统计', count: undefined },
    { key: 'settings', icon: <SettingOutlined />, label: '工作区设置', count: undefined },
  ] as const

  /** 工作区级分页导航（需求 0081 C5）：仅承载二级功能模块，维持原位置.
   *
   * 顺序：数据列表 → 数据分析 → 数据同步 → 质量检查 → 修改申请 → 问题清单（2026-11-03 用户口径）。
   * 数据分析 / 数据同步随数据表开放，且仅在数据表模块上下文显示
   * （切到文档 / 设计 / 工作区设置时隐藏，tablesDerivedActive 收敛）；
   * 工作区级质量检查（/pipelines）为数据表域入口，恒显（ADR 0080），
   * 但文档 / 设计 / 工作区设置模块上下文除外：文档区胶囊页签已承载文档质量检查（/documents/pipelines），
   * 页签行再渲染一份属冗余；设计模块按 2026-11-02 用户口径不承载质量检查入口；
   * 工作区设置按 2026-11-08 用户口径不显示质量检查，页签行整体收敛为空。
   * 一级模块已上移顶栏（C4），
   * 仅移动端仍在页签行全量渲染（顶栏空间不足，移动端形态维持现状）。
   */
  const secondaryTabItems: TabsProps['items'] = [
    // 「数据列表」为数据表一级导航的第一个二级页签：进入数据表模块默认落在 /tables（数据列表视图），
    // 从数据分析 / 质量检查等二级功能点击可回到列表。仅桌面端渲染：
    // 移动端页签行一级模块已有「数据表」入口（key 同为 tables），避免重复。
    ...(wsFeatures.tables && !isMobile && tablesDerivedActive ? [{
      key: 'tables',
      label: (
        <span>
          <TableOutlined /> 数据列表
        </span>
      ),
    }] : []),
    // 关联图（需求 0187 C7，需求 0209 C1 前置）：结构视图（谁引用谁 + 每张表有哪些字段）
    // 是理解数据的第一步，排在「数据分析」之前——先看结构再做分析（2026-12-06 用户口径）。
    ...(wsFeatures.tables && tablesDerivedActive ? [{
      key: 'table-graph',
      label: (
        <span>
          <ApartmentOutlined /> 关联图
        </span>
      ),
    }] : []),
    ...(wsFeatures.analytics && tablesDerivedActive ? [{
      key: 'analytics',
      label: (
        <span>
          <BarChartOutlined /> 数据分析
        </span>
      ),
    }] : []),
    ...(wsFeatures.datasource && tablesDerivedActive ? [{
      key: 'datasource',
      label: (
        <span>
          <CloudDownloadOutlined /> 数据同步
        </span>
      ),
    }] : []),
    // 质量检查 / 修改申请 / 问题清单（2026-11-03 用户口径）：排在数据分析、数据同步之后。
    // 质量检查在文档 / 设计 / 工作区设置上下文不显示——文档区胶囊页签已有入口，
    // 设计模块不承载该入口，设置页只保留设置分项（2026-11-08 用户口径）；
    // 修改申请 / 问题清单参考文档模块上移到数据表一级模块层级，跨可读表聚合，表级子页只保留「数据表设置」。
    ...(wsFeatures.quality && !inDocumentsContext && !inDesignContext && activeWsTab !== 'settings' ? [{
      key: 'pipelines',
      label: (
        <span>
          <SafetyCertificateOutlined /> 质量检查
        </span>
      ),
    }] : []),
    ...(wsFeatures.tables && tablesDerivedActive ? [{
      key: 'change-requests',
      label: (
        <span>
          <PullRequestOutlined /> 修改申请
        </span>
      ),
    }, {
      key: 'issues',
      label: (
        <span>
          <ExclamationCircleOutlined /> 问题清单
        </span>
      ),
    }] : []),
  ]
  const wsTabItems: TabsProps['items'] = isMobile
    ? [
      ...headerNavItems.map(item => ({
        key: item.key,
        label: (
          <span>
            {item.icon} {item.label}
            {item.count !== undefined && <span className="cn-ws-tab-count">{item.count}</span>}
          </span>
        ),
      })),
      ...secondaryTabItems,
    ]
    : secondaryTabItems

  // ── 文档区二级页签（与表级同形：竖线分割 + 胶囊页签）──
  // 进入 /w/:wid/documents 及其子页时，在工作区 Tabs 右侧渲染子页页签（无根入口，「文档结构」即根）。
  // 注意：/w/:wid/documents/:docId 也在该前缀下（编辑器页），此时无子页激活。
  // inDocumentsContext 已在上方文档侧栏查询处定义
  // 「文档结构」页签即文档总览列表页本体（/documents 无子段时激活）；
  // 其余子页由 pathname 中的静态段驱动；「质量检查」指向文档上下文页 /documents/pipelines。
  const activeDocumentTab = location === `/w/${wid}/documents`
    ? 'structure'
    : location.startsWith(`/w/${wid}/documents/templates`)
      ? ({ content: 'content-templates', scene: 'scene-templates' }[
          new URLSearchParams(locationSearch).get('kind') ?? ''
        ] ?? 'templates')
      : location.startsWith(`/w/${wid}/documents/graph`)
        ? 'graph'
      : location.startsWith(`/w/${wid}/documents/content-templates`)
        ? 'content-templates'
        : location.startsWith(`/w/${wid}/documents/attachments`)
          ? 'attachments'
        : location.startsWith(`/w/${wid}/documents/pipelines`)
        ? 'pipelines'
        : location.includes('/change-requests')
          ? 'change-requests'
          : location.includes('/issues')
            ? 'issues'
            : ''
  const activeDocumentSubpage = DOCUMENT_SUBPAGES.find(p => p.key === activeDocumentTab)

  // 设计区二级页激活态（0083 C1 / ADR 0109 D1）：设计模块收敛为单一工作台后，
  // 「设计结构」在整个设计上下文（根页 / 编辑器页）保持激活，不再出现「进了设计却没有选中子页」。
  const inDesignModuleContext = !!wid
    && (location === `/w/${wid}/design` || location.startsWith(`/w/${wid}/design/`))
  const activeDesignSubpage = inDesignModuleContext
    ? DESIGN_SUBPAGES.find(p => p.key === 'structure')
    : undefined

  // ── 侧边栏形态：按当前功能段切换（需求 0065）──
  // documents → 文档侧栏（文档树）；design → 设计侧栏（装配结构树，ADR 0084 D4）；
  // settings → 设置分项侧栏（与个人设置同形：侧栏列分项，内容区渲染选中分项）；
  // stats → 统计分项侧栏（「概览 / 贡献统计」，与工作区设置同形）；
  // 其余（数据表 / 分析 / 同步）→ 数据表导航始终展开，不再自动折叠。
  // 2026-11-08 用户口径：工作区设置不再沿用来源模块侧栏，
  // 侧栏固定为「常规设置 / 权限管理」，分项由 ?section= 驱动。
  // 2026-11-06 用户口径（ADR 0109 D8）：设计模块收敛为单一工作台，根页 /w/:wid/design
  // 与编辑器页 /w/:wid/design/:id 都渲染同一设计侧栏（产品列表 ↔ 结构树两态）；
  // 根页只负责默认选中最近更新的产品并跳转，不再隐藏侧栏。
  // 无工作区上下文（主页 /w、团队页 /teams*）不渲染工作区级侧栏（需求 0157），
  // 改为渲染「主页导航 rail」（需求 0160 C1）：侧栏位置复用但换 Scope ——
  // 内容是工作区 / 团队 / 收藏视图入口，不是空的工作区级导航；
  // 进入 /w/:wid/* 后同一位置换回工作区侧栏，同一时刻只有一条侧栏。
  // 管理台 /admin 有自己的侧栏；/help 由页面自带两级侧栏（下方渲染条件排除）。
  type SiderMode = 'documents' | 'design' | 'tables' | 'settings' | 'stats' | 'admin' | 'home' | 'hidden'
  const moduleSiderMode: 'documents' | 'design' | null =
    inDocumentsContext && wsFeatures.documents
      ? 'documents'
      : inDesignContext && wsFeatures.design
        ? 'design'
        : null
  const siderMode: SiderMode =
    inAdminConsole
      ? 'admin'
      : !wid
        ? 'home'
        : activeWsTab === 'settings'
          ? 'settings'
          : activeWsTab === 'stats'
            ? 'stats'
            : moduleSiderMode
              ?? (wsFeatures.tables ? 'tables' : 'hidden')

  // 路由变化后（含进入表/文档二级页）把激活页签滚入可视区：窄屏横滑时激活项可能在视口外。
  // 依赖页签计数徽标：徽标异步到达会改变页签宽度与整行可滚动范围，需再校准一次，
  // 否则首帧按较窄内容滚动会被 clamp 在中间位置，激活项仍露出一截。
  useEffect(
    () => scrollActiveTabIntoViewNextFrame(wsTabsRef.current),
    [location, wid, isMobile, tablesReady, tables.length, docsReady, docCount?.total],
  )

  // 「最近访问」记录（需求 0160 C4）：进入工作区任意页面时写一条本地记录，
  // 供主页 rail「继续上次」使用（只存 localStorage，不落库、不进备份）。
  useEffect(() => {
    if (!wid) return
    recordRecentWorkspace(location)
  }, [wid, location])

  // 模块门控：当前 URL 落在该工作区未开放的功能区（如仅勾「文档」访问 /tables）时，
  // 重定向到该工作区的落地段，避免出现空页签/空白内容（ADR 0080；质量检查恒开放）。
  useEffect(() => {
    if (!wid || !currentWs || landingPrefsPending) return
    const feat = workspaceModulesFeatures(currentWs.modules)
    const inTables = location.startsWith(`/w/${wid}/tables`)
    const inDocuments = location.startsWith(`/w/${wid}/documents`)
    const inAnalytics = location.startsWith(`/w/${wid}/analytics`)
    const inDatasource = location.startsWith(`/w/${wid}/datasource`)
    const inDesign = location.startsWith(`/w/${wid}/design`)
    if (
      (!feat.tables && inTables) ||
      (!feat.documents && inDocuments) ||
      (!feat.analytics && inAnalytics) ||
      (!feat.datasource && inDatasource) ||
      (!feat.design && inDesign)
    ) {
      navigate(`/w/${wid}/${workspaceLandingSegment(currentWs.modules, landingOrder)}`, { replace: true })
    }
  }, [location, wid, currentWs, navigate, landingOrder, landingPrefsPending])

  const isAdmin = !!user && (user.is_superuser || user.role === 'system_admin')

  // ── 顶栏工作区搜索 ──
  // 数据表侧的检索范围随当前激活视图收敛：表上下文 + ?view= 时把 table_id / view_id 带下去，
  // 后端仅在「数据表」范围应用视图收敛；「工作区」范围覆盖全部可读表（ADR 0012 / 原 0015）。
  const [searchMobileOpen, setSearchMobileOpen] = useState(false)
  const viewParam = Number(searchParams.get('view'))
  const searchContext = inTableContext && tid
    ? {
      tableId: Number(tid),
      viewId: Number.isFinite(viewParam) && viewParam > 0 ? viewParam : undefined,
    }
    : { tableId: undefined, viewId: undefined }
  // 顶栏搜索三态（需求 0081 C3）：工作区上下文 = 工作区范围；无工作区上下文
  // （/w 主页、/admin、/help）= 主页模式，跨工作区检索（进入工作区前也可搜索）。
  // 移动端一律收为图标入口 + 顶部抽屉，避免挤压顶栏横向空间。
  const searchNode = isMobile ? (
    <Button
      type="text"
      icon={<SearchOutlined />}
      aria-label="搜索"
      data-testid="global-search-mobile-open"
      onClick={() => setSearchMobileOpen(true)}
    />
  ) : (
    <GlobalSearch
      workspaceId={wid ? Number(wid) : undefined}
      workspaceName={currentWs?.name}
      tableId={wid ? searchContext.tableId : undefined}
      viewId={wid ? searchContext.viewId : undefined}
    />
  )

  const onLogout = useCallback(() => {
    modal.confirm({
      title: '退出登录？',
      icon: React.createElement(ExclamationCircleOutlined),
      onOk: () => {
        logout()
        queryClient.clear()
        navigate('/login', { replace: true })
      },
    })
  }, [logout, navigate, queryClient, modal])

  const userMenuItems: MenuProps['items'] = [
    { key: 'user', icon: <UserOutlined />, label: user?.username || '用户', disabled: true },
    { type: 'divider' },
    { key: 'settings', icon: <SettingOutlined />, label: '个人设置', onClick: () => openSettings() },
    // 大模型设置 / 帮助：桌面端顶栏有常驻图标入口；移动端或顶栏紧凑档放不下，收进用户菜单
    ...(isMobile || compactHeader
      ? [
        { key: 'llm', icon: <RobotOutlined />, label: '大模型设置', onClick: () => openSettings('llm') },
        { key: 'help', icon: <QuestionCircleOutlined />, label: '帮助文档', onClick: () => navigate('/help') },
      ]
      : []),
    // 关于系统：普通用户与管理员均可见，查看版本等基本信息
    { key: 'about', icon: <InfoCircleOutlined />, label: '关于系统', onClick: () => setAboutOpen(true) },
    { type: 'divider' },
    { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: onLogout },
  ]

  /** 帮助文档页（/help）：无工作区语义，侧栏由帮助页自带的两级导航承担 */
  const inHelpDocs = location.startsWith('/help')

  if (!wid) {
    if (wsLoading) {
      return <div className="cn-state">加载中…</div>
    }
    // 访问 / 时，让 index route 的 <Navigate to="/w" /> 生效；访问 /w 时让 Outlet 渲染 WorkspaceList.
    // 两种情况都必须返回 <Outlet /> 所在的布局，否则子路由（包括 Navigate）根本不会挂载。
    // 无 wid 的合法路径（/、/w、/admin 等）正常渲染布局；仅对需要 wid 的 /w/... 路径重定向
    if (!location.startsWith('/w/')) {
      // 正常落到下方 return 的布局 —— Outlet 渲染子路由
    } else if (workspaces.length > 0) {
      // 访问了需要 wid 的 URL 但没带 wid → 跳到第一个工作区（偏好未就绪时先等，避免落错段）
      if (landingPrefsPending) {
        return <div className="cn-state">加载中…</div>
      }
      const first = workspaces[0]
      return <Navigate to={`/w/${first.id}/${workspaceLandingSegment(first.modules, landingOrder)}`} replace />
    } else {
      // 空工作区 + 需要 wid 的 URL（不是 / 也不是 /w）→ 跳到 /w 让用户创建
      return <Navigate to="/w" replace />
    }
  }

  /** 侧栏表项（分组 / 平铺共用） */
  const buildTableMenuItem = (t: TableSummary, mobile: boolean): NonNullable<MenuProps['items']>[number] => ({
    key: String(t.id),
    icon: <TableOutlined />,
    label: (
      <span
        onMouseEnter={() => prefetchTable.onEnter(t.id)}
        onMouseLeave={() => prefetchTable.onLeave(t.id)}
      >
        {t.name}
      </span>
    ),
    onClick: () => {
      navigateToTable(wid!, t.id)
      if (mobile) setMobileNavOpen(false)
    },
  })

  /** 是否存在真实分组（系统「未分组」占位行不算）；没有则侧栏保持平铺 */
  const hasRealGroups = tableGroups.some(g => !g.is_ungrouped)
  /** 当前用户是否可管理分组（owner/editor；后端同样校验） */
  const canEditGroups = currentWs?.current_user_role === 'owner' || currentWs?.current_user_role === 'editor'

  /** 拖拽分组：把 source 插到 target 位置（含「未分组」占位行，一起持久化排序） */
  const moveGroupBefore = async (sourceId: number, targetId: number) => {
    if (!wid || sourceId === targetId) return
    const ids = tableGroups.map(g => Number(g.id))
    const from = ids.indexOf(sourceId)
    const to = ids.indexOf(targetId)
    if (from < 0 || to < 0) return
    const next = ids.slice()
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    try {
      await tableGroupApi.reorder(wid, next)
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'table-groups'] })
    } catch {
      message.error('分组排序失败')
    }
  }

  /** 侧栏分组标题（可拖拽调整分组顺序） */
  const renderGroupTitle = (g: TableGroup): React.ReactNode => {
    const title = g.is_ungrouped ? '未分组' : g.name
    return (
      <span
        className="cn-sider-group-title"
        draggable={canEditGroups}
        data-testid={`sider-group-${g.id}`}
        data-dragging={dragGroupId === Number(g.id) ? 'true' : undefined}
        onDragStart={(e) => {
          if (!canEditGroups) return
          e.stopPropagation()
          e.dataTransfer?.setData('text/plain', String(g.id))
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
          setDragGroupId(Number(g.id))
        }}
        onDragEnd={() => setDragGroupId(null)}
        onDragOver={(e) => { if (canEditGroups) e.preventDefault() }}
        onDrop={(e) => {
          if (!canEditGroups) return
          e.preventDefault()
          e.stopPropagation()
          const sourceId = Number(e.dataTransfer?.getData('text/plain'))
          setDragGroupId(null)
          if (Number.isFinite(sourceId) && sourceId) void moveGroupBefore(sourceId, Number(g.id))
        }}
      >
        <span className="cn-sider-group-title-text">{title}</span>
        {canEditGroups && <HolderOutlined className="cn-sider-group-grip" />}
      </span>
    )
  }

  /** 侧栏菜单项：无分组（或折叠态）→ 平铺；有分组 → 按组标题展示（按分组排序，
   * 包含「未分组」占位行的位置）。搜索时隐藏没有命中表的空分组。 */
  const buildTableMenuItems = (mobile: boolean, collapsed: boolean): NonNullable<MenuProps['items']> => {
    const flat = orderedTables.map(t => buildTableMenuItem(t, mobile))
    // 折叠态空间不足，保持图标平铺；无真实分组时行为与改造前完全一致
    if (collapsed || !hasRealGroups) return flat
    const keyword = tableKeyword.trim()
    const byGroup = new Map<string, TableSummary[]>()
    for (const t of orderedTables) {
      const key = t.group_id == null ? '' : String(t.group_id)
      const list = byGroup.get(key) ?? []
      list.push(t)
      byGroup.set(key, list)
    }
    const items: NonNullable<MenuProps['items']> = []
    let ungroupedRendered = false
    for (const g of tableGroups) {
      const isUngrouped = !!g.is_ungrouped
      const rows = isUngrouped ? (byGroup.get('') ?? []) : (byGroup.get(String(g.id)) ?? [])
      if (rows.length === 0 && keyword) continue
      if (isUngrouped) ungroupedRendered = true
      items.push({
        type: 'group',
        label: renderGroupTitle(g),
        children: rows.map(t => buildTableMenuItem(t, mobile)),
      })
    }
    // 兼容旧接口 / 尚未懒创建的占位行：未分组兜底追加在最后
    if (!ungroupedRendered) {
      const ungrouped = byGroup.get('') ?? []
      if (ungrouped.length > 0 || !keyword) {
        items.push({
          type: 'group',
          label: '未分组',
          children: ungrouped.map(t => buildTableMenuItem(t, mobile)),
        })
      }
    }
    return items
  }

  /** 表导航内容 —— 桌面端 Sider 与移动端抽屉共用；mobile=true 时点击表项后自动收起抽屉.
   * collapsed 仅桌面端 Sider 折叠态使用，与既有折叠隐藏逻辑保持一致。 */
  const renderTableNav = (mobile: boolean, collapsed = false) => {
    if (!wid) {
      // 兜底：正常路由下无 wid 上下文已由 siderMode='hidden' 收敛（主页 / 团队页），
      // 此处防御未来直接调用；保留提示避免出现空导航
      return (
        <div data-testid="sider-no-workspace" className="cn-state" style={{ display: collapsed ? 'none' : 'block' }}>
          <p>请先从顶部选择一个工作区</p>
        </div>
      )
    }
    return (
      <div data-testid="sider-tables" className="cn-table-nav">
        <div style={{
          padding: 'var(--cn-space-md) var(--cn-space-lg)', borderBottom: '1px solid var(--cn-border)',
          display: collapsed ? 'none' : 'flex', alignItems: 'center', gap: 8,
        }}>
          <SearchInput placeholder="搜索表…" value={tableKeyword} onChange={e => setTableKeyword(e.target.value)} style={{ width: '100%' }} />
        </div>
        {/* 模块标签（需求 0190 C7 续修）：展开态带计数，折叠态（60px）只留「数据表」
            —— 原先折叠态整行 `display: none`，图标条上一个文字都不留；
            且与文档 / 设计侧栏共用 `.cn-sider-caption` 同一把尺。 */}
        <div className="cn-sider-caption" data-testid="sider-caption">
          {collapsed ? '数据表' : `数据表 (${orderedTables.length})`}
        </div>
        {tables.length === 0 ? (
          collapsed ? (
            <div className="cn-state">无表</div>
          ) : (
            <div className="cn-state">
              <p>还没有数据表，先创建或导入一张吧</p>
            </div>
          )
        ) : (
          <Menu
            mode="inline"
            selectedKeys={tid ? [String(tid)] : []}
            items={buildTableMenuItems(mobile, collapsed)}
          />
        )}
      </div>
    )
  }

  /** 文档导航内容 —— 文档段下 Sider 与移动端抽屉共用（需求 0065）.
   * 文档/文件夹树（与文档管理页同源 tree 端点）：点文档进编辑器，点文件夹进对应层级管理页。
   * 编辑器视图下同样显示该树并高亮当前文档（大纲仍由编辑器右侧大纲栏承担，侧栏不再显示大纲）。 */
  const renderDocumentNav = (mobile: boolean, collapsed = false) => {
    if (!wid) return null
    // 树排序（文件夹恒在前，参考 Obsidian）+ 标题过滤后转 antd 节点
    const sortedTree = sortDocTree(docTree, docSort)
    const treeData: DataNode[] = filterDocTree(sortedTree, docTreeKeyword)
      .map(node => toTreeNode(node, hoveredPathKey))
    return (
      /* 统一面板（0190 C7）：标题行 → 过滤行 → 工具行 → 树。
       * 原先这三段各写行内 style，左内边距分别为 space-lg / space-lg / space-xs，
       * 靠注释人工对齐；现在左基线由 .cn-doc-nav 一处控制。 */
      <div data-testid="sider-documents" className="cn-doc-nav">
        {/* 折叠态（60px）只留模块标签（需求 0190 C7 续修）：
            原先标题与「新建文档」按钮同排在 60px 内互挤，「文档」二字被压成竖排 / 截断。
            展开态仍是「标题 + 新建入口」的标题行。 */}
        {collapsed ? (
          <div className="cn-sider-caption" data-testid="sider-caption">文档</div>
        ) : (
          <div className="cn-doc-nav-head">
            <span className="cn-doc-nav-title">文档</span>
            {/* 新建入口（0190 C7）：空态与满态都能直接建文档，不用先跑去文档页 */}
            <Tooltip title="新建文档">
              <Button
                size="small"
                type="text"
                icon={<FileAddOutlined />}
                aria-label="新建文档"
                data-testid="doc-nav-create"
                onClick={() => navigate(`/w/${wid}/documents?create=1`)}
              />
            </Tooltip>
          </div>
        )}
        {collapsed ? null : (
          <>
            {/* 过滤行独占一行（0190 C7）：原先与两个图标按钮同排抢宽度，窄侧栏下互相挤 */}
            <div className="cn-doc-nav-filter">
              <SearchInput
                placeholder="过滤标题…"
                value={docTreeKeyword}
                onChange={e => setDocTitleFilter(e.target.value)}
                data-testid="doc-tree-filter"
              />
            </div>
            {/* 工具行：排序 + 展开/收起归组在右，与上方标题、下方树行首同一左基线 */}
            <div className="cn-doc-nav-tools">
              {/* 展开/收起全部：图标随切换变化，置于排序按钮前面 */}
              <Tooltip title={treeCollapsed ? '展开全部' : '收起全部'}>
                <Button
                  size="small"
                  icon={treeCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                  aria-label={treeCollapsed ? '展开全部文档节点' : '收起全部文档节点'}
                  data-testid="doc-tree-expand-toggle"
                  onClick={toggleTreeExpanded}
                />
              </Tooltip>
              <Dropdown
                menu={{
                  items: DOC_SORT_OPTIONS.map(o => ({ key: o.value, label: o.label })),
                  selectable: true,
                  selectedKeys: [sortToValue(docSort)],
                  onClick: ({ key }) => setDocSort(valueToSort(key)),
                }}
                trigger={['click']}
              >
                <Tooltip title={`排序：${describeSort(docSort)}`}>
                  <Button
                    size="small"
                    icon={<SortAscendingOutlined />}
                    aria-label={`排序方式：${describeSort(docSort)}`}
                    data-testid="doc-tree-sort"
                  />
                </Tooltip>
              </Dropdown>
            </div>
            {docsTreeReady && treeData.length === 0 ? (
              <div className="cn-state cn-doc-nav-empty" data-testid="doc-nav-empty">
                <p>还没有文档</p>
                {/* 空态带动作（0190 C10）：与知识图谱页空态同口径，不再只给一句话 */}
                <Button
                  size="small"
                  type="primary"
                  icon={<FileAddOutlined />}
                  data-testid="doc-nav-empty-create"
                  onClick={() => navigate(`/w/${wid}/documents?create=1`)}
                >
                  新建文档
                </Button>
              </div>
            ) : (
              <div className="cn-doc-nav-tree" ref={docTreeRef}>
                <Tree
                  blockNode
                  showIcon
                  className="cn-doc-sider-tree"
                  treeData={treeData}
                  selectedKeys={activeDocId ? [activeDocId] : []}
                  expandedKeys={docTreeExpanded}
                  onExpand={keys => setDocTreeExpanded(keys as string[])}
                  onClick={(_, node) => {
                    const raw = node as unknown as { docNode?: DocTreeNode }
                    if (!raw.docNode) return
                    if (raw.docNode.is_folder) {
                      // 进入层级时保留已选筛选（?tag=&status=）
                      const kept = new URLSearchParams()
                      for (const k of ['tag', 'status']) {
                        const v = searchParams.get(k)
                        if (v) kept.set(k, v)
                      }
                      const qs = kept.toString()
                      navigate(`/w/${wid}/documents?parent=${raw.docNode.id}${qs ? `&${qs}` : ''}`)
                    } else {
                      navigate(`/w/${wid}/documents/${raw.docNode.id}`)
                    }
                    if (mobile) setMobileNavOpen(false)
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  /** 设计导航内容 —— 设计段下 Sider 与移动端抽屉共用（ADR 0109 D8）.
   * 单侧栏两态：产品列表（搜索 / 筛选 / 新建 / 改名 / 删除）↔ 当前产品结构树；
   * 点产品进编辑器、点大纲节点带 ?line= 定位（ADR 0083 D7）；侧栏只读（0084 D6）。 */
  const renderDesignNav = (mobile: boolean, collapsed = false) => {
    if (!wid) return null
    return (
      <Suspense fallback={null}>
        <DesignStructureNav
          workspaceId={wid}
          mobile={mobile}
          collapsed={collapsed}
          onNavigate={() => setMobileNavOpen(false)}
        />
      </Suspense>
    )
  }

  /** 设置导航内容 —— 工作区设置段下 Sider 与移动端抽屉共用.
   * 与个人设置同形：侧栏列出设置分项，选中项由 ?section= 驱动，内容区渲染对应分项。 */
  const renderSettingsNav = (mobile: boolean, collapsed = false) => {
    if (!wid) return null
    const activeSection = normalizeWorkspaceSettingsSection(searchParams.get('section'))
    return (
      <div data-testid="sider-settings" className="cn-table-nav">
        <div style={{
          padding: 'var(--cn-space-md) var(--cn-space-lg)',
          borderBottom: '1px solid var(--cn-border)',
          fontWeight: WEIGHT.semibold,
          color: 'var(--cn-text-secondary)',
          fontSize: 'var(--cn-text-xs)',
          display: collapsed ? 'none' : 'block',
        }}>
          工作区设置
        </div>
        <Menu
          mode="inline"
          selectedKeys={[activeSection]}
          items={WORKSPACE_SETTINGS_SECTIONS.map(s => ({
            key: s.key,
            icon: s.icon,
            label: s.label,
            onClick: () => {
              navigate(`/w/${wid}/settings?section=${s.key}`)
              if (mobile) setMobileNavOpen(false)
            },
          }))}
        />
      </div>
    )
  }

  /** 管理台导航内容 —— /admin 段下 Sider 与移动端抽屉共用.
   * 布局参考工作区设置 / 统计：侧栏列出管理台分项，选中项由 ?section= 驱动；
   * 切换分项时保留事件流自身的 ?action= / ?keyword= 筛选参数。 */
  const renderAdminNav = (mobile: boolean, collapsed = false) => {
    const activeSection = normalizeAdminSection(searchParams.get('section'))
    return (
      <div data-testid="sider-admin" className="cn-table-nav">
        <div style={{
          padding: 'var(--cn-space-md) var(--cn-space-lg)',
          borderBottom: '1px solid var(--cn-border)',
          fontWeight: WEIGHT.semibold,
          color: 'var(--cn-text-secondary)',
          fontSize: 'var(--cn-text-xs)',
          display: collapsed ? 'none' : 'block',
        }}>
          系统管理台
        </div>
        <Menu
          mode="inline"
          selectedKeys={[activeSection]}
          items={ADMIN_SECTIONS.map(s => ({
            key: s.key,
            icon: s.icon,
            label: s.label,
            onClick: () => {
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev)
                next.set('section', s.key)
                return next
              }, { replace: true })
              if (mobile) setMobileNavOpen(false)
            },
          }))}
        />
      </div>
    )
  }

  /** 统计导航内容 —— 「统计」段下 Sider 与移动端抽屉共用.
   * 布局参考工作区设置：侧栏列出统计分项（概览 / 贡献统计），选中项由 ?section= 驱动。 */
  const renderStatsNav = (mobile: boolean, collapsed = false) => {
    if (!wid) return null
    const activeSection = normalizeWorkspaceStatsSection(searchParams.get('section'))
    return (
      <div data-testid="sider-stats" className="cn-table-nav">
        <div style={{
          padding: 'var(--cn-space-md) var(--cn-space-lg)',
          borderBottom: '1px solid var(--cn-border)',
          fontWeight: WEIGHT.semibold,
          color: 'var(--cn-text-secondary)',
          fontSize: 'var(--cn-text-xs)',
          display: collapsed ? 'none' : 'block',
        }}>
          统计
        </div>
        <Menu
          mode="inline"
          selectedKeys={[activeSection]}
          items={WORKSPACE_STATS_SECTIONS.map(s => ({
            key: s.key,
            icon: s.icon,
            label: s.label,
            onClick: () => {
              navigate(`/w/${wid}/stats?section=${s.key}`)
              if (mobile) setMobileNavOpen(false)
            },
          }))}
        />
      </div>
    )
  }

  /** 移动端抽屉顶部的团队 / 工作区导航（需求 0157 C7；需求 0204 C2 / C3 收口与扩展）：
   * 团队 → 工作区两级，默认收起；平铺组内工作区，无树（ADR 0153 C1）。
   *
   * **一份实现**（0204）：`siderMode === 'home'` 抽屉里已由 `HomeNav` 的「我的团队」分区
   * 承担团队入口，此处不再重复渲染（详见调用点），否则同一抽屉里会出现两份团队导航。
   * 无团队时给出空态说明 + 「新建团队」（未加入团队也不能感知不到它的存在）。 */
  const renderMobileTeamsNav = () => {
    const personal = workspaces.filter(w => w.team_id == null)
    const renderWs = (w: TeamWorkspaceLike) => (
      <button
        type="button"
        key={w.id}
        className="cn-mobile-team-ws"
        data-testid={`mobile-team-ws-${w.id}`}
        onClick={() => {
          navigate(`/w/${w.id}/${workspaceSwitchSegment(currentNavSegment, w.modules, landingOrder)}`)
          setMobileNavOpen(false)
        }}
      >
        <FolderOutlined />
        <span className="cn-mobile-team-ws-name">{w.name}</span>
        {String(w.id) === wid && <span className="cn-mobile-team-current">当前</span>}
      </button>
    )
    return (
      <div className="cn-mobile-team-nav" data-testid="mobile-team-nav">
        <div className="cn-mobile-team-nav-head">
          <span>我的团队</span>
          <Space size={0}>
            <Button
              type="link"
              size="small"
              data-testid="mobile-create-team"
              onClick={() => { setCreateTeamOpen(true); setMobileNavOpen(false) }}
            >
              新建团队
            </Button>
            <Button
              type="link"
              size="small"
              data-testid="mobile-manage-teams"
              onClick={() => { navigate('/teams'); setMobileNavOpen(false) }}
            >
              全部团队
            </Button>
          </Space>
        </div>
        {teams.length === 0 && (
          <div className="cn-mobile-team-empty" data-testid="mobile-team-empty">
            你还没有加入团队。团队用于统一管理工作区的成员与策略。
          </div>
        )}
        {teams.map(team => {
          const rows = workspaces.filter(w => w.team_id != null && String(w.team_id) === String(team.id))
          return (
            <details key={team.id} className="cn-mobile-team-group" data-testid={`mobile-team-${team.id}`}>
              <summary>
                <ApartmentOutlined />
                <span className="cn-mobile-team-name">{team.name}</span>
                <span className="cn-ws-group-count">{rows.length}</span>
              </summary>
              <div className="cn-mobile-team-list">
                {rows.length > 0
                  ? rows.map(renderWs)
                  : <span className="cn-mobile-team-empty">还没有工作区</span>}
                <button
                  type="button"
                  className="cn-mobile-team-link"
                  data-testid={`mobile-team-manage-${team.id}`}
                  onClick={() => { navigate(`/teams/${team.id}`); setMobileNavOpen(false) }}
                >
                  打开团队页
                </button>
              </div>
            </details>
          )
        })}
        {personal.length > 0 && (
          <details className="cn-mobile-team-group" data-testid="mobile-team-personal">
            <summary>
              <UserOutlined />
              <span className="cn-mobile-team-name">个人工作区</span>
              <span className="cn-ws-group-count">{personal.length}</span>
            </summary>
            <div className="cn-mobile-team-list">{personal.map(renderWs)}</div>
          </details>
        )}
      </div>
    )
  }

  return (
    <Layout style={{ height: '100vh', minHeight: 0 }}>
      {/* 留白与控件间距走 index.css（桌面基准 + 移动端收窄），不再 JS 分叉（ADR 0123 C7） */}
      {/* 高度与纵向布局走样式表（0190 C6 / H29）：44px 不再写内联字面量 */}
      <Header
        className={`cn-app-header${compactHeader ? ' cn-header-compact' : ''}${narrowHeader ? ' cn-header-narrow' : ''}`}
        data-compact={compactHeader ? 'true' : undefined}
      >
        {/* ── 左区（需求 0081 C1 / 0190 C1）：品牌块 + 位置控件 + 一级模块导航 ── */}
        <div className="cn-header-left">
          {/* 移动端汉堡入口：替代常驻 Sider，点击打开抽屉导航；无可渲染侧栏时不显示，避免死按钮 */}
          {isMobile && siderMode !== 'hidden' && (
            <Button
              type="text"
              icon={<MenuOutlined />}
              aria-label="打开导航菜单"
              data-testid="mobile-nav-btn"
              onClick={() => setMobileNavOpen(true)}
            />
          )}
          {/* 品牌块（0190 C1 / C2）：LOGO + 品牌字。版本号已移出顶栏（只在「关于系统」展示）：
              44px 里塞 v0.3.0 这类低变动信息，收益远低于它占掉的横向空间。

              需求 0208 C1 / C2：主图标是用户的第一反射入口，必须回**首页**（`/home`），
              不是第二层的「全部工作区」（0206 引入 `/home` 后此处曾漏同步）。
              渲染成真 `<a href>`（需求 0202 同口径）：可 Tab 聚焦、可中键新标签打开、
              AT 认作链接；点击仍走 SPA 导航不整页刷新。 */}
          <a
            className="cn-header-brand"
            href="/home"
            aria-label="返回首页"
            title="返回首页"
            data-testid="home-logo"
            onClick={event => {
              // 带修饰键 / 中键点击交给浏览器（新标签打开是用户明确意图）
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              navigate('/home')
            }}
          >
            <BrandMark size={24} />
            <span className="cn-brand-word cn-header-brand-word">晶格协同</span>
          </a>

          {/* 位置控件（0190 C1）：团队面包屑 + 分隔符 + 工作区切换器合成**一个**可扫视的复合块，
              读作「团队 › 工作区 ▾」。原先这三件是平铺的独立元素，视觉上像三件事。 */}
          <div className="cn-header-loc" data-testid="header-loc">
            {/* 层级面包屑（需求 0157 C4）：团队名可点回团队页；个人工作区显示「个人」 */}
            {currentWs && (
              currentWs.team ? (
                <Tooltip title={`返回「${currentWs.team.name}」团队页`}>
                  <button
                    type="button"
                    className="cn-header-team-crumb"
                    data-testid="header-team-crumb"
                    onClick={() => navigate(`/teams/${currentWs.team!.id}`)}
                  >
                    <ApartmentOutlined />
                    <span>{currentWs.team.name}</span>
                  </button>
                </Tooltip>
              ) : (
                <span className="cn-header-team-crumb cn-header-team-crumb-personal" data-testid="header-personal-crumb">
                  <UserOutlined />
                  <span>个人</span>
                </span>
              )
            )}
            {/* 无工作区上下文时的层级锚点（需求 0157 补充；0206 C5 补齐三页同名锚点）：
                /home = 概览、/w = 全部工作区、/teams* = 全部团队。
                命名与 rail / 页面标题三处一致，不再出现「我的工作区」这种同名不同指的标签。 */}
            {!currentWs && !wid && location === '/home' && (
              <span
                className="cn-header-team-crumb cn-header-team-crumb-personal"
                data-testid="header-home-crumb"
              >
                <HomeOutlined />
                <span>概览</span>
              </span>
            )}
            {!currentWs && !wid && location === '/w' && (
              <span
                className="cn-header-team-crumb cn-header-team-crumb-personal"
                data-testid="header-all-workspaces-crumb"
              >
                <FolderOpenOutlined />
                <span>全部工作区</span>
              </span>
            )}
            {!currentWs && !wid && (location === '/teams' || location.startsWith('/teams/')) && (
              <span
                className="cn-header-team-crumb cn-header-team-crumb-personal"
                data-testid="header-all-teams-crumb"
              >
                <ApartmentOutlined />
                <span>全部团队</span>
              </span>
            )}
            {currentWs && <span className="cn-header-crumb-sep" aria-hidden>/</span>}

            {/* 团队 / 工作区统一切换器（需求 0157 C2）：分组列出工作区，底部提供团队页入口。
                0190 C1 起面包屑与切换器同处 .cn-header-loc，团队名只由面包屑承担，
                不再需要 compactHeader 分支用 prefix 补归属（C6 改 CSS 驱动）。 */}
            <ScopeSwitcher
              teams={teams}
              workspaces={workspaces}
              currentWorkspaceId={wid}
              showLabel={!isMobile}
              onCreateTeam={() => setCreateTeamOpen(true)}
              workspaceHref={w => `/w/${w.id}/${workspaceSwitchSegment(currentNavSegment, w.modules, landingOrder)}`}
            />
          </div>

          {/* 一级模块导航（需求 0081 C4 / 0190 C3）—— 数据表 / 文档 / 设计 / 统计 / 工作区设置；
              仅桌面端渲染（移动端一级模块维持在下方页签行，C5）。
              激活态由路由段驱动：表级子页（/tables/:tid/settings 等）一律落在「数据表」。
              激活形状由底部 2px 墨条改为胶囊底（C3）：三层导航不再靠「线宽 2px vs 3px」区分，
              层级只靠位置（顶栏 / 内容区上方）+ 形状（胶囊 / 墨条）区分。 */}
          {!isMobile && wid && (
            <nav className="cn-header-nav" data-testid="ws-module-nav" aria-label="工作区一级功能导航">
              {headerNavItems.map(item => {
                const active = activeWsTab === item.key
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    aria-label={item.label}
                    title={item.label}
                    data-testid={`ws-nav-${item.key}`}
                    className={active ? 'cn-header-nav-item cn-header-nav-item-active' : 'cn-header-nav-item'}
                    onClick={() => navigate(`/w/${wid}/${item.key}`)}
                  >
                    {item.icon}
                    <span className="cn-header-nav-label">{item.label}</span>
                    {item.count !== undefined && (
                      <span className="cn-ws-tab-count">{item.count}</span>
                    )}
                  </button>
                )
              })}
            </nav>
          )}
        </div>

        {/* ── 右区（需求 0081 C1/C2/C3）：搜索框 + 操作按钮组 ──
            搜索框固定在操作按钮左侧（顶栏最右一组的首位），主页与工作区两种视图
            位置一致，不再随左区宽度 / 一级导航有无而浮动；GitHub 风格顶栏搜索框：
            工作区上下文默认范围=整个工作区，处于某张表时把数据表侧收敛到当前激活
            视图（table_id + view_id）；主页（/w）等无工作区上下文 = 跨工作区检索，
            进入工作区前也可搜索（0081 C3）。移动端收为图标入口并展开抽屉，避免挤压
            顶栏横向空间。操作区维持 GitHub 风格带边框图标按钮（antd 默认尺寸 32px），
            文字说明收进 Tooltip，降低顶栏视觉密度。 */}
        <div className="cn-header-right">
          {isMobile ? searchNode : <div className="cn-header-search">{searchNode}</div>}
          {/* 大模型设置入口 —— 个人级连接与调用记录；桌面端常驻图标（帮助左侧）。
              0190 C5：工具类按钮改为无描边（GitHub 顶栏 icon-only 本来就没有边框），
              与管理类（管理台）区分主次。 */}
          {!isMobile && (
            <Tooltip title="大模型设置：配置连接、查看调用记录">
              <Button
                type="text"
                className="cn-header-btn-ghost cn-header-tool"
                icon={<RobotOutlined />}
                aria-label="大模型设置"
                data-testid="llm-settings-btn"
                onClick={() => openSettings('llm')}
              />
            </Tooltip>
          )}
          {/* 帮助文档入口（ADR 0029）—— 桌面端常驻图标，整页路由；移动端收进用户菜单 */}
          {!isMobile && (
            <Tooltip title="帮助文档：使用说明、操作教程与新手引导">
              <Button
                type="text"
                className="cn-header-btn-ghost cn-header-tool"
                icon={<QuestionCircleOutlined />}
                aria-label="帮助文档"
                data-testid="help-btn"
                onClick={() => navigate('/help')}
              />
            </Tooltip>
          )}
          {/* 系统管理台入口 —— 仅管理员可见，置于用户头像左侧以区别于常规导航；
              /admin 上下文时以品牌色描边高亮（cn-header-icon-btn-active） */}
          {isAdmin && (
            <Tooltip title="管理台：账号、空间、备份与实例设置">
              <Button
                className={`cn-header-btn-outlined${location.includes('/admin') ? ' cn-header-icon-btn-active' : ''}`}
                icon={<SafetyOutlined />}
                aria-label="管理台"
                onClick={() => navigate('/admin')}
              />
            </Tooltip>
          )}
          {/* 用户下拉 —— GitHub 风格：仅头像（带边框圆形按钮），昵称收进 Tooltip */}
          <Dropdown menu={{ items: userMenuItems }} placement="bottomRight">
            <Tooltip title={user?.nickname || user?.username || ''}>
              <Button
                shape="circle"
                className="cn-header-btn-outlined cn-header-avatar"
                aria-label="用户菜单"
                data-testid="user-menu-trigger"
                icon={<Avatar size={22} icon={<UserOutlined />} />}
              />
            </Tooltip>
          </Dropdown>
        </div>
      </Header>

      <Layout style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        {/* 移动端不渲染常驻 Sider，改用下方抽屉导航；桌面端行为不变。
            帮助文档（/help）不渲染：导航由帮助页自带的两级侧栏承担，内容区拿整幅宽度。
            侧栏形态随功能段切换（需求 0065 / ADR 0084 / ADR 0109 D8）：文档段=文档导航，
            设计段（根页 + 编辑器页）=产品列表 / 结构树两态侧栏，
            工作区设置段=设置分项侧栏，统计段=统计分项侧栏，
            管理台（/admin）=管理台分项侧栏（与设置 / 统计同形）；
            数据表 / 分析 / 同步段=表导航保持展开，无 tables 能力的类型不渲染侧栏 */}
        {!isMobile && !inHelpDocs && siderMode !== 'hidden' && (
          <Sider
            /* 主页 rail 不参与折叠（需求 0160 A′）：只有 3 段，折叠后 group title 与文字全丢、
               只剩一排无语义图标；`collapsed` 是跳模式持久的，若不显式关闭，
               用户曾在工作区里折叠过侧栏就会把主页 rail 渲染成 60px 图标条。 */
            collapsible={siderMode !== 'home'}
            collapsed={siderMode === 'home' ? false : collapsed}
            onCollapse={setCollapsed}
            width={siderWidth} collapsedWidth={60}
            /* 侧栏底比内容区容器底低一档（0190 C9）：原先两边同底色，只靠 1px 线分开，
               眼睛分不出层次；--cn-bg-subtle 是现成 token，零新增。 */
            className="cn-app-sider"
            style={{ flexShrink: 0, overflow: 'auto' }}
          >
            {siderMode === 'admin'
              ? renderAdminNav(false, collapsed)
              : siderMode === 'home'
                ? <Suspense fallback={null}><HomeNav /></Suspense>
                : siderMode === 'documents'
                ? renderDocumentNav(false, collapsed)
                : siderMode === 'design'
                  ? renderDesignNav(false, collapsed)
                  : siderMode === 'settings'
                    ? renderSettingsNav(false, collapsed)
                    : siderMode === 'stats'
                      ? renderStatsNav(false, collapsed)
                      : renderTableNav(false, collapsed)}
          </Sider>
        )}
        {/* 侧栏拖拽把手（需求 0162 C5）：绝对定位在 Sider 右缘，双击恢复默认宽度 */}
        {!isMobile && !inHelpDocs && siderMode !== 'hidden' && (
          <div
            className="cn-sider-resizer"
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="调整侧栏宽度"
            data-testid="sider-resizer"
            style={{ left: collapsed && siderMode !== 'home' ? 60 : siderWidth }}
            onMouseDown={startSiderResize}
            onDoubleClick={() => setSiderWidth(SIDER_WIDTH_DEFAULT)}
          />
        )}

        <Layout style={{ flex: 1, minHeight: 0 }}>
          {/* 工作区级分页导航 —— 位于 Content 之外，跨页切换不重挂载；无工作区上下文时不渲染。
              表上下文不再追加表级页签段（2026-11-03 取消表名 / 数据表设置入口 / 分隔符） */}
          {wid && (
            <div className="cn-ws-tabs" ref={wsTabsRef} style={{
              background: 'var(--cn-bg-container)', borderBottom: '1px solid var(--cn-border)', flexShrink: 0,
              display: 'flex', alignItems: 'stretch', overflowX: 'auto',
            }}>
              {/* 文档上下文（桌面端）二级页签为空：文档区胶囊页签已承载全部入口，
                  空 Tabs 仍会渲染带内边距的空页签栏，在胶囊页签左侧留出空白，故不渲染 */}
              {wsTabItems.length > 0 && (
                <Tabs
                  activeKey={activeWsTab}
                  items={wsTabItems}
                  // 窄屏：工作区页签保持内容宽度，由整行横滑承载（否则二级页签 448px 会把
                  // 工作区页签挤成 0 宽而被裁掉，手机上看不到也切不了数据表/文档/设置）
                  style={{ flex: isMobile ? '0 0 auto' : '0 1 auto', minWidth: 0 }}
                  tabBarStyle={{ margin: 0, padding: '0 12px' }}
                  onChange={(key) => navigate(`/w/${wid}/${TABLE_LEVEL_TAB_PATHS[key] ?? key}`)}
                />
              )}
              {inDocumentsContext && (
                <div className="cn-table-crumb" data-testid="documents-crumb">
                  {/* 文档区子页页签 —— 形式与表级页签一致，作用域为工作区下全部文档 */}
                  <nav className="cn-table-tabs" aria-label="文档页面切换">
                    {DOCUMENT_SUBPAGES.map(p => {
                      const active = activeDocumentSubpage?.key === p.key
                      return (
                        <button
                          key={p.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-testid={`document-tab-${p.key}`}
                          className={active ? 'cn-table-tab cn-table-tab-active' : 'cn-table-tab'}
                          onClick={() => navigate(`/w/${wid}/documents${p.to ? `/${p.to}` : ''}`)}
                        >
                          {p.icon}
                          {p.label}
                        </button>
                      )
                    })}
                  </nav>
                </div>
              )}
              {inDesignContext && (
                <div className="cn-table-crumb" data-testid="design-crumb">
                  {/* 设计区子页页签 —— 形式与文档区一致，作用域为工作区下全部设计（0083 C1） */}
                  <nav className="cn-table-tabs" aria-label="设计页面切换">
                    {DESIGN_SUBPAGES.map(p => {
                      const active = activeDesignSubpage?.key === p.key
                      return (
                        <button
                          key={p.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-testid={`design-tab-${p.key}`}
                          className={active ? 'cn-table-tab cn-table-tab-active' : 'cn-table-tab'}
                          onClick={() => navigate(`/w/${wid}/design${p.to ? `/${p.to}` : ''}`)}
                        >
                          {p.icon}
                          {p.label}
                        </button>
                      )
                    })}
                  </nav>
                </div>
              )}
            </div>
          )}
          <Content
            key={location}
            ref={contentRef}
            onScroll={handleContentScroll}
            className="cn-page-enter"
            style={{ background: 'var(--cn-bg-page)', flex: 1, minHeight: 0, overflow: 'auto' }}
          >
            {/* 懒加载页面在 Content 内挂起 —— MainLayout 保持挂载，仅内容区显示骨架，整页不再跳动 */}
            <Suspense fallback={<ContentFallback />}>
              <Outlet />
            </Suspense>
          </Content>
        </Layout>
      </Layout>

      {/* 移动端抽屉导航：替代常驻 Sider，点击条目后自动收起；内容随功能段切换（需求 0065） */}
      <Drawer
        title="导航"
        placement="left"
        open={isMobile && mobileNavOpen && siderMode !== 'hidden'}
        onClose={() => setMobileNavOpen(false)}
        size={280}
        styles={{ body: { padding: 0 } }}
        data-testid="navigation-drawer"
      >
        {/* 主页导航（需求 0160 C6）：无工作区上下文时抽屉顶部先给入口，其后接既有团队分组 */}
        {siderMode === 'home' && (
          <Suspense fallback={null}>
            <HomeNav mobile onNavigate={() => setMobileNavOpen(false)} />
          </Suspense>
        )}
        {/* 主页上下文不再渲染第二份团队导航（需求 0204：同一抽屉只能有一份）——
            `HomeNav` 的「我的团队」分区已在此位置提供团队入口与空态引导。 */}
        {siderMode !== 'home' && renderMobileTeamsNav()}
        {siderMode === 'admin'
          ? renderAdminNav(true)
          : siderMode === 'home'
            ? null
            : siderMode === 'documents'
            ? renderDocumentNav(true)
            : siderMode === 'design'
              ? renderDesignNav(true)
              : siderMode === 'settings'
                ? renderSettingsNav(true)
                : siderMode === 'stats'
                  ? renderStatsNav(true)
                  : siderMode === 'tables' && renderTableNav(true)}
      </Drawer>

      {/* 移动端搜索：顶部抽屉承载与桌面同款搜索面板（主页模式 = 跨工作区，0081 C3） */}
      <Drawer
        title={wid ? '搜索工作区' : '搜索全部工作区'}
        placement="top"
        open={isMobile && searchMobileOpen}
        onClose={() => setSearchMobileOpen(false)}
        size="auto"
        styles={{ body: { padding: 12 } }}
        data-testid="global-search-drawer"
      >
        <div className="cn-search-in-drawer">
          <GlobalSearch
            workspaceId={wid ? Number(wid) : undefined}
            workspaceName={currentWs?.name}
            tableId={wid ? searchContext.tableId : undefined}
            viewId={wid ? searchContext.viewId : undefined}
          />
        </div>
      </Drawer>

      <Suspense fallback={<ModalFallback />}>
        <SettingsModal open={settingsOpen} initialTab={settingsTab} onClose={closeSettings} />
      </Suspense>

      <Suspense fallback={<ModalFallback />}>
        <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
      </Suspense>

      {/* 新建团队（需求 0204 C3 / C4）：顶栏切换器与移动端抽屉共用同一弹窗与同一提交链 */}
      <CreateTeamModal
        open={createTeamOpen}
        form={createTeamForm}
        loading={creatingTeam}
        onCancel={() => { setCreateTeamOpen(false); createTeamForm.resetFields() }}
        onOk={values => createTeam(values)}
      />

      <Suspense fallback={<ModalFallback />}>
        <OnboardingTour />
      </Suspense>
    </Layout>
  )
}
