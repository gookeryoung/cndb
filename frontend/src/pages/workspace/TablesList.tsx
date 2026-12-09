/** 工作区表列表页 — 数据表目录视图.
 *
 * 支持创建/重命名/复制/删除 + CSV 自动建表 + API 自动建表 + 拖拽排序.
 * 展示 Owner / MyAccess / MemberCount 三个权限元信息列, 并提供按访问级别筛选.
 */

import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button, Modal, Form, Input, Table, Typography, Empty, App as AntApp, Space, Tag, Upload, Dropdown,
  Avatar, Badge, Tooltip, Pagination, Switch, Drawer,
} from 'antd'
import type { MenuProps } from 'antd'
import {
  PlusOutlined, TableOutlined, DeleteOutlined, ClockCircleOutlined, CopyOutlined, EditOutlined,
  UploadOutlined, ApiOutlined, UserOutlined,
  LoginOutlined, MoreOutlined, HolderOutlined, DatabaseOutlined, FolderOutlined,
  ArrowUpOutlined, ArrowDownOutlined, LinkOutlined, ApartmentOutlined,
} from '@ant-design/icons'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import {
  DndContext, DragEndEvent, KeyboardSensor, PointerSensor, TouchSensor, closestCenter,
  useSensor, useSensors,
} from '@dnd-kit/core'
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy, useSortable, arrayMove, sortableKeyboardCoordinates,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { tableApi, tableGroupApi, workspaceApi, importApi, linksApi } from '@/api'
import type { TableSummary, TableGroup, TableUpdate, FileAnalyzeResult } from '@/api'
import { useTableHoverPrefetch } from './tablePrefetch'
import PageHead from '@/components/PageHead'
import SearchInput from '@/components/SearchInput'
import WorkspaceLinksPanel from './WorkspaceLinksPanel'
import { useAuthStore } from '@/store'
import { useResponsive } from '@/hooks/useResponsive'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useCreateParam } from '@/hooks/useCreateParam'
import { usePersistedState } from '@/utils/persistedState'
import { WEIGHT } from '@/theme/tokens'

const ApiImportDialog = lazy(() => import('@/pages/import-export/ApiImportDialog'))

/** 表级读取门槛的角色文案（用于「受限」提示） */
const READ_ROLE_LABEL: Record<string, string> = {
  viewer: '普通成员',
  editor: '编辑者',
  owner: '所有者',
}
const FileImportPreview = lazy(() => import('@/pages/import-export/FileImportPreview'))

const { Text } = Typography

/** 列表时间紧凑格式：`2026-10-18 20:19`
 *
 * 不用 `toLocaleString()`：中文本地化会带秒（19 字符）+ 窄列宽下被挤成两行，
 * 把整行行高翻倍。等宽数字 + 短格式才能在 150px 内单行放完。 */
function formatListTime(value?: string): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 悬停提示用的完整时间（含秒） */
function formatFullTime(value?: string): string {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false })
}

type AccessFilter = 'all' | 'owner' | 'write' | 'read'

/** 访问级别的展示口径（需求 0228 C7）：不再用三色 Tag 把表格染色，
 * 改成一个色点 + 文字（色点颜色统一走主题变量，不写裸色）。
 * 文案与搜索 chips 共用，避免两处各写一份。 */
const ACCESS_META: Record<string, { label: string; dot: string }> = {
  owner: { label: '所有者', dot: 'var(--cn-brand-color)' },
  write: { label: '可编辑', dot: 'var(--cn-text-secondary)' },
  read: { label: '只读', dot: 'var(--cn-text-muted)' },
  none: { label: '默认权限', dot: 'var(--cn-border)' },
}

/** 访问级别筛选 chips 的选项（带档位文案；计数在渲染时算） */
const ACCESS_CHIPS: Array<{ value: AccessFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'owner', label: '我拥有的' },
  { value: 'write', label: '我可编辑的' },
  { value: 'read', label: '我可读的' },
]

/** 列表固定列宽总和（含拖拽列）：窄宽度改为横向滚动，列宽不再压缩导致换行。
 *  各列宽度调整时同步此值（固定表格布局下 scroll.x 即最小宽度）。 */
const TABLE_SCROLL_X = 36 + 220 + 200 + 196 + 196 + 148 + 96

/** 访问级别的统一取值（表格单元格与窄屏卡片共用，需求 0228 C6） */
function accessOf(record: TableSummary) {
  return ACCESS_META[record.my_access ?? 'none'] ?? ACCESS_META.none
}

/** 「结构」读数的统一文案（表格「结构」列与窄屏卡片 meta 共用，需求 0228 C6） */
function structureText(record: TableSummary): string {
  return `${record.record_count ?? 0} 条 · ${record.field_count ?? 0} 字段 · ${record.member_count ?? 0} 成员`
}

/** 拖拽把手的控制对象 —— 由行/卡片组件通过 context 下发，避免整行可拖与「点击进表」抢手势. */
type DragHandleState = {
  attributes: DraggableAttributes
  listeners?: DraggableSyntheticListeners
  setActivatorNodeRef?: (node: HTMLElement | null) => void
}

const DragHandleContext = createContext<DragHandleState | null>(null)

/** AntD Table 可拖拽行 —— 配合 DndContext + SortableContext 使用.
 *
 * 行本身只接管 transform / 拖拽态样式，拖动仅由把手（DragHandle）激活：
 * 此前 listeners 挂整行，按下即开始拖动，导致「点一下进表」与拖动互相抢手势。
 */
function DraggableRow({
  style,
  ...rest
}: React.HTMLAttributes<HTMLTableRowElement>) {
  // 从 data-row-key 读取排序 id（AntD Table 自动传入），统一转 string 与 SortableContext items 对齐
  const rowKey = String((rest as Record<string, unknown>)['data-row-key'])
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: rowKey })
  return (
    <DragHandleContext.Provider value={{ attributes, listeners, setActivatorNodeRef }}>
      <tr
        ref={setNodeRef}
        style={{
          ...style,
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.6 : undefined,
        }}
        data-dragging={isDragging ? 'true' : undefined}
        {...rest}
      />
    </DragHandleContext.Provider>
  )
}

/** 排序把手：桌面表格行与窄屏卡片共用.
 *
 * 键盘可用（Space 提起 / ↑↓ 移动 / Space 放下），也是 e2e 与单测唯一可靠的拖拽入口。
 */
function DragHandle({ enabled, testId }: { enabled: boolean; testId: string }) {
  const ctx = useContext(DragHandleContext)
  // 无排序权限（只读角色）时保留占位，避免列宽抖动
  if (!enabled || !ctx) return <span aria-hidden style={{ display: 'inline-block', width: 16 }} />
  return (
    <Tooltip title="上下拖动调整顺序（松手即保存）">
      <span
        ref={ctx.setActivatorNodeRef}
        data-testid={testId}
        {...ctx.attributes}
        {...ctx.listeners}
        aria-label="拖动调整数据表顺序"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          cursor: 'grab',
          color: 'var(--cn-text-muted)',
          // 触摸设备上把手手势不参与页面滚动，否则按住就滚走了
          touchAction: 'none',
        }}
      >
        <HolderOutlined />
      </span>
    </Tooltip>
  )
}

/** 窄屏卡片：一屏一表，把手在卡片头右侧，点击卡身进表. */
function SortableTableCard({
  record,
  canReorder,
  menu,
  onOpen,
  onPrefetch,
  onPrefetchEnd,
  highlighted = false,
}: {
  record: TableSummary
  canReorder: boolean
  menu: MenuProps['items']
  onOpen: () => void
  onPrefetch: () => void
  onPrefetchEnd?: () => void
  /** 深链定位命中（需求 0228 C17）：描边高亮 2s */
  highlighted?: boolean
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: String(record.id) })
  const access = accessOf(record)
  return (
    <DragHandleContext.Provider value={{ attributes, listeners, setActivatorNodeRef }}>
      <div
        ref={setNodeRef}
        className={`cn-table-list-card${highlighted ? ' cn-table-card-targeted' : ''}`}
        data-testid={`table-card-${record.id}`}
        style={{
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.6 : undefined,
          boxShadow: isDragging ? `0 8px 20px rgb(var(--cn-shadow-color) / 0.16)` : undefined,
          position: 'relative',
          zIndex: isDragging ? 2 : undefined,
        }}
        onClick={onOpen}
        onMouseEnter={onPrefetch}
        onMouseLeave={onPrefetchEnd}
      >
        <div className="cn-table-list-card-head">
          <TableOutlined style={{ color: 'var(--cn-brand-color)' }} />
          <span className="cn-table-list-card-name">{record.name}</span>
          <span className="cn-table-access" data-testid={`table-access-${record.id}`}>
            <span className="cn-table-access-dot" style={{ background: access.dot }} />
            {access.label}
          </span>
          <DragHandle enabled={canReorder} testId={`table-drag-${record.id}`} />
        </div>
        {record.description && <div className="cn-table-list-card-desc">{record.description}</div>}
        <div className="cn-table-list-card-meta">
          <span data-testid={`table-structure-${record.id}`}>{structureText(record)}</span>
          {record.updated_at && <span>更新于 {formatListTime(record.updated_at)}</span>}
        </div>
        <div className="cn-table-list-card-actions">
          <Button size="small" type="link" icon={<LoginOutlined />} data-testid={`open-table-${record.id}`}>打开</Button>
          {/* 触摸设备没有 hover，卡片内菜单用 click 触发 */}
          <Dropdown trigger={['click']} menu={{ items: menu }}>
            <Button
              type="text"
              size="small"
              icon={<MoreOutlined />}
              onClick={(e) => e.stopPropagation()}
              data-testid={`more-table-${record.id}`}
            />
          </Dropdown>
        </div>
      </div>
    </DragHandleContext.Provider>
  )
}

export default function TablesList() {
  const { message, modal } = AntApp.useApp()
  const { wid } = useParams<{ wid: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const user = useAuthStore(s => s.user)
  const location = useLocation()
  const { isMobile } = useResponsive()
  const [createOpen, setCreateOpen] = useState(false)
  // 命令面板「新建数据表」经 URL ?create=1 触发（0067 C3）
  useCreateParam(() => setCreateOpen(true))
  const [editOpen, setEditOpen] = useState<TableSummary | null>(null)
  const [apiImportOpen, setApiImportOpen] = useState(false)
  /** 外部链接（只读引用）改为按需抽屉：不再常驻在数据表列表顶部 */
  const [linksOpen, setLinksOpen] = useState(false)
  /** 隐藏的 Upload input 触发器：工具行的「导入」下拉第一项用它打开系统文件选择框 */
  const importFileBtnRef = useRef<HTMLButtonElement | null>(null)
  /** 深链定位（需求 0228 C17）：关联图「在数据列表中查看」跳到 `/tables#table-<id>`，
   *  列表页据此高亮目标行并把它滚进视口，2s 后自动回落，避免残留「被选中」错觉。 */
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [filter, setFilter] = useState<AccessFilter>('all')
  /** 搜索关键词（需求 0228 C5）：匹配表名与描述，不区分大小写；与访问级别筛选同一条列表链 */
  const [keyword, setKeyword] = useState('')
  // 分页状态（需求 0082 C1/C2）：客户端分页，桌面表格与窄屏卡片共用同一页态；
  // 切换筛选档位时回到第一页，避免停留在他页看到空列表
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  // 外部链接摘要：给顶栏入口提供角标（生效中 + 待我批准），列表本身在抽屉里按需加载
  const { can } = useCapabilities(wid ?? '')
  const canManageLinks = can('MANAGE_LINKS')
  const { data: linkSummary = [] } = useQuery({
    queryKey: ['workspace-links', wid],
    queryFn: () => linksApi.list(wid as string),
    enabled: !!wid,
    retry: false,
  })
  const { data: linkInbox = [] } = useQuery({
    queryKey: ['workspace-links-inbox', wid],
    queryFn: () => linksApi.inbox(wid as string),
    enabled: !!wid && canManageLinks,
    retry: false,
  })
  const linkBadge = linkSummary.filter(l => l.status === 'active').length
    + linkInbox.filter(l => l.status === 'pending').length

  // 文件导入预览 Modal 状态
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewFile, setPreviewFile] = useState<File | null>(null)
  const [previewAnalyze, setPreviewAnalyze] = useState<FileAnalyzeResult | null>(null)
  const [analyzingFile, setAnalyzingFile] = useState(false)
  const [form] = Form.useForm()
  const [editForm] = Form.useForm()

  // workspace 信息（标题展示）
  const { data: workspace } = useQuery({
    queryKey: ['workspaces', wid],
    queryFn: () => workspaceApi.get(wid!),
    enabled: !!wid,
  })

  // 表列表
  const { data: tables = [], isLoading } = useQuery<TableSummary[]>({
    queryKey: ['workspaces', wid, 'tables'],
    queryFn: () => tableApi.list(wid!),
    enabled: !!wid,
  })

  // 表分组（需求 0137）：默认不分组；建组 / 改名 / 删除要求 owner/editor
  const { data: groups = [] } = useQuery<TableGroup[]>({
    queryKey: ['workspaces', wid, 'table-groups'],
    queryFn: () => tableGroupApi.list(wid!),
    enabled: !!wid,
  })
  /** 是否存在真实分组（系统「未分组」占位行不算）；没有则开关不可用 */
  const hasRealGroups = groups.some(g => !g.is_ungrouped)
  // 列表页分组展示是可选开关，默认关闭（平铺）；按工作区分别记忆（localStorage），
  // 刷新 / 重开页面后保持用户上次选择
  const [grouped, setGrouped] = usePersistedState<boolean>(
    wid ? `cndb_tables_grouped:${wid}` : 'cndb_tables_grouped',
    false,
  )
  /** 实际生效的分组态：没有真实分组时强制平铺（避免遗留 true 却无组可分） */
  const groupedView = grouped && hasRealGroups
  const [groupMgrOpen, setGroupMgrOpen] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [editingGroupId, setEditingGroupId] = useState<number | string | null>(null)
  const [editingGroupName, setEditingGroupName] = useState('')

  /** hover 预取表详情 / 视图 / 首帧行数据 / GridPage chunk —— 200ms 防抖，离开即取消（ADR 0116 C7）. */
  const prefetchTable = useTableHoverPrefetch(queryClient, wid)

  /** 单表的访问级别判定（需求 0228 C4）：chips 计数与列表筛选共用这一份，
   *  避免「chip 上的数字」与「点下去剩几张」两套口径。 */
  const accessMatches = useCallback((t: TableSummary, level: AccessFilter) => {
    const access = t.my_access ?? 'none'
    // "我拥有的" 同时也包含显式标记为 owner 的表
    if (level === 'owner') {
      if (access === 'owner') return true
      // 后端若没返回 my_access, 回退到比对 owner.id
      if (access === 'none' && t.owner && user) return String(t.owner.id) === String(user.id)
      return false
    }
    if (level === 'write') return access === 'write' || access === 'owner'
    if (level === 'read') return access === 'read' || access === 'write' || access === 'owner'
    return true
  }, [user])

  /** chips 计数（全量口径，不受搜索影响）：让人先看见「每一档有多少张」再决定筛哪档 */
  const accessCounts = useMemo(() => {
    const counts: Record<AccessFilter, number> = { all: tables.length, owner: 0, write: 0, read: 0 }
    for (const t of tables) {
      if (accessMatches(t, 'owner')) counts.owner += 1
      if (accessMatches(t, 'write')) counts.write += 1
      if (accessMatches(t, 'read')) counts.read += 1
    }
    return counts
  }, [tables, accessMatches])

  // ── 筛选后的表列表（需求 0228 C4 / C5：访问级别 + 关键词）──
  const filteredTables = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (filter === 'all' && !kw) return tables
    return tables.filter(t => {
      if (!accessMatches(t, filter)) return false
      if (kw) {
        const hitName = t.name.toLowerCase().includes(kw)
        const hitDesc = (t.description ?? '').toLowerCase().includes(kw)
        if (!hitName && !hitDesc) return false
      }
      return true
    })
  }, [tables, filter, keyword, accessMatches])

  /** 是否处于「收窄」状态：决定空态是「提示清除筛选」还是「引导建表」 */
  const isNarrowed = filter !== 'all' || keyword.trim() !== ''

  // 深链定位（需求 0228 C17）：`#table-<id>` → 高亮 + 滚进视口。
  // 只认前缀，避免与浏览器原生锚点行为打架（列表行本身没有 id 属性）。
  useEffect(() => {
    const match = /^#table-(\d+)$/.exec(location.hash)
    if (!match) return
    const id = match[1]
    setHighlightId(id)
    // 数据可能还没回：等下一帧再滚，元素存在才滚
    const handle = window.setTimeout(() => {
      const el = document.querySelector(`[data-testid="table-row-${id}"], [data-testid="table-card-${id}"]`)
      el?.scrollIntoView?.({ block: 'center' })
    }, 0)
    const timer = window.setTimeout(() => setHighlightId(null), 2000)
    return () => {
      window.clearTimeout(handle)
      window.clearTimeout(timer)
    }
  }, [location.hash, tables])

  // 页码防越界：筛选/删除导致页数收缩时收敛到最后一页
  const maxPage = Math.max(1, Math.ceil(filteredTables.length / pageSize))
  const safePage = Math.min(page, maxPage)
  // 当前页数据（客户端切片）：筛选结果不足一页时只显示一页，分页器随之隐藏
  const pagedTables = useMemo(() => {
    const start = (safePage - 1) * pageSize
    return filteredTables.slice(start, start + pageSize)
  }, [filteredTables, safePage, pageSize])

  const create = useMutation({
    mutationFn: (v: { name: string; description?: string }) => tableApi.create(wid!, v),
    onSuccess: (t) => {
      message.success(`已创建表 "${t.name}"`)
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid] })
      setCreateOpen(false)
      form.resetFields()
      navigate(`/w/${wid}/tables/${t.id}`)
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '创建表失败'),
  })

  const update = useMutation({
    mutationFn: ({ tid, data }: { tid: number | string; data: TableUpdate }) => tableApi.update(wid!, tid, data),
    onSuccess: () => {
      message.success('已更新')
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
      setEditOpen(null)
      editForm.resetFields()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '更新表失败'),
  })

  const copy = useMutation({
    mutationFn: (args: { tid: number | string; mode: 'structure' | 'all' }) =>
      tableApi.copy(wid!, args.tid, { mode: args.mode }),
    onSuccess: (t, args) => {
      const modeLabel = args.mode === 'all' ? '(含全部数据)' : '(仅结构)'
      message.success(`已复制为 "${t.name}" ${modeLabel}`)
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '复制表失败'),
  })

  const remove = useMutation({
    mutationFn: (tid: number | string) => tableApi.remove(wid!, tid),
    onSuccess: () => {
      message.success('已删除')
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid] })
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '删除表失败'),
  })

  // ── 表顺序拖拽 ──
  // 桌面用指针（移动 4px 才激活，避免误触）；触摸端用长按（180ms）激活，
  // 且只有把手带 touch-action: none，不会与页面滚动抢手势。
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  // 只有 owner / editor 能改顺序（后端 reorder 要求 EDITOR 及以上）
  const canReorder = workspace?.current_user_role !== 'viewer'
  const reorderTables = useMutation({
    mutationFn: (ids: Array<number | string>) => tableApi.reorder(wid!, ids),
    // 乐观重排：不先动本地列表的话，请求返回前松手的那一行会「弹回原位」，
    // 看起来像没生效；失败时用快照回滚。
    onMutate: async (ids) => {
      const key = ['workspaces', wid, 'tables']
      await queryClient.cancelQueries({ queryKey: key })
      const prev = queryClient.getQueryData<TableSummary[]>(key)
      if (prev) {
        const byId = new Map(prev.map(t => [String(t.id), t]))
        const next = ids
          .map(id => byId.get(String(id)))
          .filter((t): t is TableSummary => !!t)
        // 提交序列可能不含全部表（并发新增等），缺失的按原顺序补到尾部，避免本地丢行
        prev.forEach(t => { if (!ids.map(String).includes(String(t.id))) next.push(t) })
        queryClient.setQueryData(key, next)
      }
      return { prev }
    },
    onError: (err, _ids, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['workspaces', wid, 'tables'], ctx.prev)
      message.error(err instanceof Error ? err.message : '排序失败')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
    },
  })
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    // 定位必须在**可见列表**里做：筛选态下 filteredTables 与 tables 的索引不同，
    // 用全量索引换位置会把表错插到别的筛选档位里。
    const oldIndex = filteredTables.findIndex(t => String(t.id) === String(active.id))
    const newIndex = filteredTables.findIndex(t => String(t.id) === String(over.id))
    if (oldIndex < 0 || newIndex < 0) return
    const moved = arrayMove(filteredTables, oldIndex, newIndex)
    // 合并回全量序列：未命中筛选的表保持原位，命中表按新顺序依次填空
    const visibleSet = new Set(filteredTables.map(t => String(t.id)))
    let cursor = 0
    const merged = tables.map(t => (visibleSet.has(String(t.id)) ? moved[cursor++].id : t.id))
    if (merged.every((id, i) => String(id) === String(tables[i].id))) return
    reorderTables.mutate(merged)
  }

  // ── 表分组（需求 0137） ──
  const invalidateGroups = () => {
    queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'table-groups'] })
    queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
  }
  const createGroup = useMutation({
    mutationFn: (name: string) => tableGroupApi.create(wid!, { name }),
    onSuccess: (g) => {
      message.success(`已创建分组「${g.name}」`)
      setNewGroupName('')
      invalidateGroups()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '创建分组失败'),
  })
  const renameGroup = useMutation({
    mutationFn: ({ gid, name }: { gid: number | string; name: string }) =>
      tableGroupApi.update(wid!, gid, { name }),
    onSuccess: () => {
      message.success('分组已重命名')
      setEditingGroupId(null)
      invalidateGroups()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '重命名分组失败'),
  })
  const removeGroup = useMutation({
    mutationFn: (gid: number | string) => tableGroupApi.remove(wid!, gid),
    onSuccess: () => {
      message.success('分组已删除，组内表已回到未分组')
      invalidateGroups()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '删除分组失败'),
  })
  const reorderGroups = useMutation({
    mutationFn: (ids: Array<number | string>) => tableGroupApi.reorder(wid!, ids),
    onSettled: () => invalidateGroups(),
    onError: (err) => message.error(err instanceof Error ? err.message : '分组排序失败'),
  })
  const moveTableToGroup = useMutation({
    mutationFn: ({ tid, groupId }: { tid: number | string; groupId: number | null }) =>
      tableApi.update(wid!, tid, { group_id: groupId }),
    onSuccess: () => {
      message.success('已更新表分组')
      invalidateGroups()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '更新表分组失败'),
  })

  const submitCreateGroup = () => {
    const name = newGroupName.trim()
    if (!name) {
      message.warning('请输入分组名称')
      return
    }
    createGroup.mutate(name)
  }

  /** 分组内拖拽：只重排该组在全局 order 里占用的槽位，其余表位置不变 */
  const handleGroupDragEnd = (rows: TableSummary[]) => (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = rows.findIndex(t => String(t.id) === String(active.id))
    const newIndex = rows.findIndex(t => String(t.id) === String(over.id))
    if (oldIndex < 0 || newIndex < 0) return
    const moved = arrayMove(rows, oldIndex, newIndex)
    const groupIds = new Set(rows.map(t => String(t.id)))
    let cursor = 0
    const merged = tables.map(t => (groupIds.has(String(t.id)) ? moved[cursor++].id : t.id))
    reorderTables.mutate(merged)
  }

  /** 分组展示用的分组分节（过滤后）：按分组的 order 排列，
   * 系统「未分组」占位行按它自己的位置展示（不再恒在最后）。 */
  const groupedSections = useMemo(() => {
    const ordered = groups.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    const sections = ordered.map(g => ({
      key: String(g.id),
      name: g.is_ungrouped ? '未分组' : g.name,
      group: g.is_ungrouped ? null : (g as TableGroup | null),
      rows: g.is_ungrouped
        ? filteredTables.filter(t => t.group_id == null)
        : filteredTables.filter(t => String(t.group_id ?? '') === String(g.id)),
    }))
    // 兼容旧接口 / 尚未懒创建占位行：未分组兜底追加在最后
    if (!ordered.some(g => g.is_ungrouped)) {
      sections.push({
        key: 'ungrouped',
        name: '未分组',
        group: null as unknown as TableGroup | null,
        rows: filteredTables.filter(t => t.group_id == null),
      })
    }
    return sections
  }, [groups, filteredTables])

  /** 表行操作菜单（表格操作列与窄屏卡片共用一套入口） */
  const buildTableMenu = (record: TableSummary) => [
    {
      key: 'rename',
      icon: <EditOutlined />,
      label: '重命名/编辑',
      onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
        e?.domEvent?.stopPropagation?.()
        setEditOpen(record)
        editForm.setFieldsValue({ name: record.name, description: record.description })
      },
    },
    {
      key: 'copy',
      icon: <CopyOutlined />,
      label: '复制表',
      children: [
        {
          key: 'copy-structure',
          label: '仅复制表结构',
          onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
            e?.domEvent?.stopPropagation?.()
            copy.mutate({ tid: record.id, mode: 'structure' })
          },
        },
        {
          key: 'copy-all',
          label: '复制表结构 + 全部数据',
          onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
            e?.domEvent?.stopPropagation?.()
            copy.mutate({ tid: record.id, mode: 'all' })
          },
        },
      ],
    },
    {
      // 需求 0228 C17：数据表 → 关联图（以该表为中心）。图上没有关联也没关系，
      // 关联图会画出这张表并把它标成中心，用户第一眼就知道「它现在没连任何东西」。
      key: 'graph',
      icon: <ApartmentOutlined />,
      label: '查看关联关系',
      onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
        e?.domEvent?.stopPropagation?.()
        navigate(`/w/${wid}/tables/graph?focus=${record.id}`)
      },
    },
    ...(canReorder && hasRealGroups
      ? [
          {
            key: 'group',
            icon: <FolderOutlined />,
            label: '移动到分组',
            children: [
              ...groups.filter(g => !g.is_ungrouped).map(g => ({
                key: `group-${g.id}`,
                label: g.name,
                disabled: String(record.group_id ?? '') === String(g.id),
                onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
                  e?.domEvent?.stopPropagation?.()
                  moveTableToGroup.mutate({ tid: record.id, groupId: Number(g.id) })
                },
              })),
              {
                key: 'group-none',
                label: '未分组',
                disabled: record.group_id == null,
                onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
                  e?.domEvent?.stopPropagation?.()
                  moveTableToGroup.mutate({ tid: record.id, groupId: null })
                },
              },
            ],
          },
        ]
      : []),
    { type: 'divider' as const },
    {
      key: 'delete',
      icon: <DeleteOutlined />,
      label: '删除表',
      danger: true,
      onClick: (e?: { domEvent?: { stopPropagation?: () => void } }) => {
        e?.domEvent?.stopPropagation?.()
        modal.confirm({
          title: `删除表「${record.name}」？`,
          content: '表内所有记录和字段将被永久移除。',
          okText: '删除',
          okType: 'danger',
          cancelText: '取消',
          onOk: () => remove.mutate(record.id),
        })
      },
    },
  ]

  const columns = [
    {
      title: '',
      key: 'drag',
      width: 36,
      render: (_: unknown, record: TableSummary) => (
        <DragHandle enabled={canReorder} testId={`table-drag-${record.id}`} />
      ),
    },
    {
      title: '表名',
      dataIndex: 'name',
      key: 'name',
      width: 220,
      // 固定列宽 + 单行省略：窄宽度下名称换行会撑高整行，并让相邻单元格文字错位
      ellipsis: { showTitle: false },
      render: (name: string, record: TableSummary) => (
        <span className="cn-table-list-name-cell">
          <a
            className="cn-table-list-name"
            title={name}
            onClick={() => navigate(`/w/${wid}/tables/${record.id}`)}
            style={{ fontWeight: WEIGHT.medium }}
          >
            <TableOutlined style={{ marginRight: 8, color: 'var(--cn-brand-color)' }} />
            <span className="cn-table-list-name-text">{name}</span>
          </a>
          {/* 受限提示：普通成员看不到这张表；能让管理员知道"为什么别人说找不到" */}
          {record.is_restricted && (
            <Tooltip
              title={`读取门槛：${READ_ROLE_LABEL[record.read_role ?? ''] ?? record.read_role ?? '自定义'}及以上；普通成员不可见`}
            >
              <Tag
                color="orange"
                data-testid={`table-restricted-${record.id}`}
                className="cn-table-list-name-tag"
              >
                受限
              </Tag>
            </Tooltip>
          )}
        </span>
      ),
    },
    {
      title: '描述',
      dataIndex: 'description',
      key: 'description',
      // 描述是可长出的文本：给个基准宽但让它吃掉剩余宽度（不加死 260 撑出横滚）
      width: 200,
      ellipsis: { showTitle: true },
      render: (d?: string) => d ? <Text type="secondary">{d}</Text> : <Text type="secondary" italic>—</Text>,
    },
    {
      // 需求 0228 C8：拥有者与「我的访问」（我的角色）合为一列，
      // 一个格子回答「这张表属于谁、我能对它做什么」，少占 92px 且不需要扫两列。
      title: '拥有者 / 我的角色',
      key: 'owner',
      // 需求 0235：改单行横排后同一格要塞「头像 + 名字 + 分隔 + 色点 + 角色」，
      // 176 会在中等宽度下把角色读数挤成省略号，这里加 20px；纵向堆叠省下的
      // 行高（每行 44 → 24px）远大于这点列宽代价。
      width: 196,
      render: (_: unknown, record: TableSummary) => {
        const owner = record.owner
        const access = accessOf(record)
        const isMe = owner && user && String(owner.id) === String(user.id)
        return (
          <span className="cn-table-owner-cell">
            {owner ? (
              <span className="cn-table-list-owner">
                {/* 需求 0235：行高基准 20px，antd 的 size="small" 是 24px 会顶高整行，显式给 16 */}
                <Avatar size={16} icon={<UserOutlined />} />
                <span className="cn-table-list-owner-name" title={owner.username}>
                  {owner.username}
                  {isMe && <span className="cn-table-owner-me">我</span>}
                </span>
              </span>
            ) : (
              <Text type="secondary">未指定</Text>
            )}
            <span className="cn-table-access" data-testid={`table-access-${record.id}`}>
              <span className="cn-table-access-dot" style={{ background: access.dot }} />
              {access.label}
            </span>
          </span>
        )
      },
    },
    {
      // 需求 0228 C8：记录 / 字段 / 成员合成一列「结构」。
      // 原先三个独立数字列占 214px，且字段数用 Tag、记录数用纯文本、成员数用徽标 ——
      // 同一类读数三种画法；现在统一成一行等宽数字，扫一眼就能比大小。
      title: '结构',
      key: 'structure',
      width: 196,
      render: (_: unknown, record: TableSummary) => (
        <Tooltip title="记录数 · 字段数 · 显式授权成员数（未显式授权时遵循工作区角色）">
          <Text className="cn-table-structure" style={{ fontSize: 'var(--cn-text-xs)' }}>
            {structureText(record)}
          </Text>
        </Tooltip>
      ),
    },
    {
      title: '更新时间',
      dataIndex: 'updated_at',
      key: 'updated_at',
      // 固定 nowrap + 短格式：宽 170 时 toLocaleString() 带秒会折成两行，行高翻倍
      width: 148,
      render: (t?: string) => t ? (
        <Tooltip title={formatFullTime(t)}>
          <Text
            type="secondary"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              whiteSpace: 'nowrap',
              fontSize: 'var(--cn-text-xs)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <ClockCircleOutlined />
            {formatListTime(t)}
          </Text>
        </Tooltip>
      ) : <Text type="secondary">—</Text>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 96,
      render: (_: unknown, record: TableSummary) => (
        <Space size="small">
          <Tooltip title="打开这张表，进入数据表格页">
            <Button
              type="text"
              size="small"
              icon={<LoginOutlined />}
              onClick={(e) => { e.stopPropagation(); navigate(`/w/${wid}/tables/${record.id}`) }}
              data-testid={`open-table-${record.id}`}
            />
          </Tooltip>
          <Dropdown menu={{ items: buildTableMenu(record) }}>
            <Tooltip title="更多操作：重命名、复制表、查看关联、删除表">
              <Button
                type="text"
                size="small"
                icon={<MoreOutlined />}
                onClick={(e) => e.stopPropagation()}
                data-testid={`more-table-${record.id}`}
              />
            </Tooltip>
          </Dropdown>
        </Space>
      ),
    },
  ]

  // 移动端裁剪次要列：仅保留 表名 / 拥有者与角色 / 结构 / 操作（需求 0228 C8 合并列后同步 key），
  // 减少横向滚动成本；桌面端保持全列（含拖拽把手、描述、更新时间等）。
  const visibleColumns = isMobile
    ? columns.filter(c => ['name', 'owner', 'structure', 'actions'].includes(String(c.key)))
    : columns

  return (
    <div className="cn-page" data-testid="tables-page">
      {/* 页头（需求 0228 C2）：只留身份信息 + 唯一主操作「新建表」，
          其余动作全部下沉到下方的面板工具行，页头不再平铺 5 个按钮。 */}
      <PageHead
        icon={<DatabaseOutlined />}
        title={workspace?.name ? `${workspace.name} · 数据表` : '数据表目录'}
        subtitle={workspace?.description || '管理当前工作区的所有数据表'}
        actions={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateOpen(true)}
            data-testid="table-create-entry"
          >
            新建表
          </Button>
        }
        actionsTestId="tables-page-actions"
      />

      {/* 单面板（需求 0228 C1）：与「全部工作区 / 全部团队」共用 .cn-list-panel，
          切页时左右边界与留白不跳。 */}
      <div className="cn-list-panel" data-testid="tables-list-panel">
        {/* 工具行（需求 0228 C3）：标题之外的动作收在这里，桌面一行、移动端纵向堆叠 */}
        <div
          className="cn-tables-toolbar"
          data-testid="tables-toolbar"
        >
          <Space size={8} wrap>
            {/* 导入：文件导入先触发隐藏的 Upload input，再交给既有预览弹窗 */}
            <Upload
              accept=".csv,.tsv,.json,.xlsx"
              showUploadList={false}
              beforeUpload={async (file) => {
                setAnalyzingFile(true)
                try {
                  const result = await importApi.analyzeFile(wid!, file as File)
                  setPreviewFile(file as File)
                  setPreviewAnalyze(result)
                  setPreviewOpen(true)
                } catch (err) {
                  message.error(err instanceof Error ? err.message : '文件解析失败')
                } finally {
                  setAnalyzingFile(false)
                }
                return false  // 阻止 Upload 自动上传，由我们手动控制
              }}
            >
              <button
                ref={importFileBtnRef}
                type="button"
                aria-hidden
                tabIndex={-1}
                style={{ display: 'none' }}
              />
            </Upload>
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  {
                    key: 'file',
                    icon: <UploadOutlined />,
                    label: '从文件导入（CSV / Excel / JSON）',
                    disabled: analyzingFile,
                    onClick: () => importFileBtnRef.current?.click(),
                  },
                  {
                    key: 'api',
                    icon: <ApiOutlined />,
                    label: 'API 抓取 · 自动建表',
                    onClick: () => setApiImportOpen(true),
                  },
                ],
              }}
            >
              <Button icon={<UploadOutlined />} loading={analyzingFile} data-testid="tables-import-entry">
                导入
              </Button>
            </Dropdown>
            <Tooltip title="用 API 抓取数据并自动建表">
              <Button
                icon={<ApiOutlined />}
                aria-label="API 建表"
                onClick={() => setApiImportOpen(true)}
                data-testid="api-import-entry"
              />
            </Tooltip>
            <Badge count={linkBadge} size="small" offset={[-2, 2]}>
              <Tooltip title="外部链接（只读引用）：查看已链接的表、申请或审批">
                <Button
                  icon={<LinkOutlined />}
                  aria-label="外部链接"
                  onClick={() => setLinksOpen(true)}
                  data-testid="workspace-links-entry"
                />
              </Tooltip>
            </Badge>
            <span className="cn-tables-group-toggle">
              <Switch
                size="small"
                checked={groupedView}
                onChange={setGrouped}
                disabled={!hasRealGroups}
                data-testid="tables-group-toggle"
              />
              <Text type="secondary" style={{ fontSize: 'var(--cn-text-sm)' }}>分组显示</Text>
              <Tooltip title={canReorder ? '分组管理：新建 / 重命名 / 排序 / 删除' : '只有编辑者及以上可以管理分组'}>
                <Button
                  type="text"
                  size="small"
                  icon={<FolderOutlined />}
                  aria-label="分组管理"
                  onClick={() => setGroupMgrOpen(true)}
                  disabled={!canReorder}
                  data-testid="table-groups-manage-btn"
                />
              </Tooltip>
            </span>
          </Space>
          <Text type="secondary" style={{ whiteSpace: 'nowrap' }} data-testid="tables-count">
            共 {filteredTables.length} / {tables.length} 张表
          </Text>
        </div>

        {/* 搜索 + 访问级别 chips（需求 0228 C4 / C5）：与「全部工作区 / 全部团队」
            同一套 chips（`.cn-ws-team-chip`），带上计数、单选互斥、`aria-pressed`。 */}
        <div className="cn-tables-filter">
          <SearchInput
            size="middle"
            placeholder="搜索表名 / 描述…"
            style={{ width: isMobile ? '100%' : 240 }}
            value={keyword}
            onChange={e => { setKeyword(e.target.value); setPage(1) }}
            data-testid="tables-search"
          />
          <div className="cn-ws-team-chips" role="group" aria-label="按我的访问级别筛选">
            {ACCESS_CHIPS.map(chip => {
              const active = filter === chip.value
              return (
                <button
                  key={chip.value}
                  type="button"
                  className={active ? 'cn-ws-team-chip cn-ws-team-chip-active' : 'cn-ws-team-chip'}
                  aria-pressed={active}
                  data-testid={`tables-access-chip-${chip.value}`}
                  onClick={() => { setFilter(chip.value); setPage(1) }}
                >
                  {chip.label}
                  <span className="cn-ws-team-chip-count">{accessCounts[chip.value]}</span>
                </button>
              )
            })}
          </div>
        </div>

      {groupedView ? (
        <div className="cn-table-groups" data-testid="tables-grouped-list">
          {groupedSections.map(section => (
            <section className="cn-table-group" key={section.key} data-testid={`table-group-${section.key}`}>
              <div className="cn-table-group-header">
                <Space size={8}>
                  <FolderOutlined style={{ color: 'var(--cn-text-secondary)' }} />
                  <Text strong>{section.name}</Text>
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>{section.rows.length} 张表</Text>
                </Space>
                {section.group && canReorder && (
                  <Tooltip title="重命名 / 删除分组">
                    <Button
                      type="text"
                      size="small"
                      icon={<MoreOutlined />}
                      data-testid={`table-group-menu-${section.key}`}
                      onClick={() => {
                        setEditingGroupId(section.group!.id)
                        setEditingGroupName(section.group!.name)
                        setGroupMgrOpen(true)
                      }}
                    />
                  </Tooltip>
                )}
              </div>
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleGroupDragEnd(section.rows)}>
                <SortableContext items={section.rows.map(t => String(t.id))} strategy={verticalListSortingStrategy}>
                  {isMobile ? (
                    <div className="cn-table-list-cards">
                      {section.rows.length === 0 ? (
                        <Empty description="该分组暂无表" style={{ padding: 24 }} />
                      ) : section.rows.map(record => (
                        <SortableTableCard
                          key={record.id}
                          record={record}
                          canReorder={canReorder}
                          menu={buildTableMenu(record)}
                          onOpen={() => navigate(`/w/${wid}/tables/${record.id}`)}
                          onPrefetch={() => prefetchTable.onEnter(record.id)}
                          onPrefetchEnd={() => prefetchTable.onLeave(record.id)}
                          highlighted={String(record.id) === highlightId}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="cn-table-surface">
                      <Table
                        size="small"
                        className="cn-table-list"
                        loading={isLoading}
                        rowKey="id"
                        columns={visibleColumns}
                        dataSource={section.rows}
                        pagination={false}
                        tableLayout="fixed"
                        scroll={{ x: TABLE_SCROLL_X }}
                        components={{ body: { row: DraggableRow } }}
                        onRow={(record) => ({
                          onClick: () => navigate(`/w/${wid}/tables/${record.id}`),
                          onMouseEnter: () => prefetchTable.onEnter(record.id),
                          onMouseLeave: () => prefetchTable.onLeave(record.id),
                          'data-testid': `table-row-${record.id}`,
                        })}
                        locale={{ emptyText: <Empty description="该分组暂无表" /> }}
                      />
                    </div>
                  )}
                </SortableContext>
              </DndContext>
            </section>
          ))}
        </div>
      ) : (
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext
          items={filteredTables.map(t => String(t.id))}
          strategy={verticalListSortingStrategy}
        >
          {isMobile ? (
            /* 窄屏卡片列表：一屏一表，表名/描述/记录·字段·成员/更新时间/操作同卡片可见；
               排序入口为卡片头右侧把手（长按拖动），卡身点击仍是进表 */
            <div className="cn-table-list-cards" data-testid="tables-mobile-list">
              {filteredTables.length === 0 ? (
                <Empty
                  data-testid="tables-list-empty"
                  description={isNarrowed ? '当前筛选条件下没有表' : '还没有表 —— 点击「新建表」或「导入数据表」开始'}
                  style={{ padding: 32 }}
                >
                  {isNarrowed && (
                    <Button
                      data-testid="tables-clear-filters"
                      onClick={() => { setFilter('all'); setKeyword(''); setPage(1) }}
                    >
                      清除筛选
                    </Button>
                  )}
                </Empty>
              ) : filteredTables.slice((safePage - 1) * pageSize, safePage * pageSize).map(record => (
                <SortableTableCard
                  key={record.id}
                  record={record}
                  canReorder={canReorder}
                  menu={buildTableMenu(record)}
                  onOpen={() => navigate(`/w/${wid}/tables/${record.id}`)}
                  onPrefetch={() => prefetchTable.onEnter(record.id)}
                  onPrefetchEnd={() => prefetchTable.onLeave(record.id)}
                  highlighted={String(record.id) === highlightId}
                />
              ))}
            </div>
          ) : (
          <div className="cn-table-surface">
            <Table
              size="small"
              className="cn-table-list"
              loading={isLoading}
              rowKey="id"
              columns={visibleColumns}
              dataSource={pagedTables}
              pagination={false}
              tableLayout="fixed"
              scroll={{ x: TABLE_SCROLL_X }}
              components={{ body: { row: DraggableRow } }}
              onRow={(record) => ({
                onClick: () => navigate(`/w/${wid}/tables/${record.id}`),
                onMouseEnter: () => prefetchTable.onEnter(record.id),
                onMouseLeave: () => prefetchTable.onLeave(record.id),
                'data-testid': `table-row-${record.id}`,
                // 深链高亮（需求 0228 C17）
                className: String(record.id) === highlightId ? 'cn-table-row-targeted' : undefined,
              })}
              locale={{
                emptyText: (
                  <Empty
                    description={
                      <span>
                        {isNarrowed ? '当前筛选条件下没有表' : (
                          <>
                            还没有表 —— 点击右侧 <Text strong>&quot;新建表&quot;</Text> 或 <Text strong>&quot;导入数据表&quot;</Text> 开始
                          </>
                        )}
                      </span>
                    }
                    data-testid="tables-list-empty"
                  >
                    {isNarrowed && (
                      <Button
                        data-testid="tables-clear-filters"
                        onClick={() => { setFilter('all'); setKeyword(''); setPage(1) }}
                      >
                        清除筛选
                      </Button>
                    )}
                  </Empty>
                ),
              }}
            />
          </div>
          )}
        </SortableContext>
      </DndContext>
      )}

      {/* 分页器（需求 0082 C1/C2）：桌面表格与窄屏卡片共用；空列表或不足一页时不渲染 */}
      {!groupedView && filteredTables.length > pageSize && (
        <Pagination
          style={{ display: 'flex', justifyContent: 'flex-end' }}
          current={safePage}
          pageSize={pageSize}
          total={filteredTables.length}
          showSizeChanger
          pageSizeOptions={[10, 20, 50, 100]}
          showTotal={(t) => `共 ${t} 张表`}
          data-testid="tables-list-pagination"
          onChange={(p, l) => { setPage(p); setPageSize(l) }}
        />
      )}
      </div>
      {/* /cn-list-panel */}

      {/* 创建 Modal */}
      <Modal
        title="新建表"
        open={createOpen}
        onCancel={() => { setCreateOpen(false); form.resetFields() }}
        onOk={() => form.submit()}
        confirmLoading={create.isPending}
        okText="创建"
        cancelText="取消"
      >
        <Form
          form={form}
          layout="vertical"
          preserve={false}
          onFinish={(v) => create.mutate(v)}
        >
          <Form.Item
            name="name"
            label="表名"
            rules={[
              { required: true, message: '请输入表名' },
              { max: 64, message: '表名不超过 64 字符' },
            ]}
          >
            <Input autoFocus placeholder="例如：客户信息、订单记录" maxLength={64} showCount />
          </Form.Item>
          <Form.Item name="description" label="描述（可选）">
            <Input.TextArea rows={2} placeholder="简要说明这张表的用途" maxLength={255} showCount />
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑表 Modal */}
      <Modal
        title="编辑表"
        open={!!editOpen}
        onCancel={() => { setEditOpen(null); editForm.resetFields() }}
        onOk={() => editForm.submit()}
        confirmLoading={update.isPending}
        okText="保存"
        cancelText="取消"
      >
        <Form
          form={editForm}
          layout="vertical"
          preserve={false}
          onFinish={(v) => {
            if (editOpen) {
              update.mutate({ tid: editOpen.id, data: v })
            }
          }}
        >
          <Form.Item
            name="name"
            label="表名"
            rules={[
              { required: true, message: '请输入表名' },
              { max: 64, message: '表名不超过 64 字符' },
            ]}
          >
            <Input maxLength={64} showCount />
          </Form.Item>
          <Form.Item name="description" label="描述（可选）">
            <Input.TextArea rows={2} maxLength={255} showCount />
          </Form.Item>
        </Form>
      </Modal>

      {/* 分组管理 Modal（需求 0137）：建组 / 改名 / 排序 / 删除 */}
      <Modal
        title="分组管理"
        open={groupMgrOpen}
        onCancel={() => { setGroupMgrOpen(false); setEditingGroupId(null); setEditingGroupName('') }}
        footer={null}
        width={560}
        destroyOnHidden
      >
        <div className="cn-dialog-hint">
          分组只影响侧栏与列表的展示顺序，不改变表本身；删除分组后组内表回到「未分组」。
        </div>
        <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
          <Input
            placeholder="新分组名称"
            value={newGroupName}
            maxLength={80}
            onChange={(e) => setNewGroupName(e.target.value)}
            onPressEnter={submitCreateGroup}
            data-testid="table-group-name-input"
          />
          <Button type="primary" onClick={submitCreateGroup} loading={createGroup.isPending}>
            新建分组
          </Button>
        </Space.Compact>
        {!hasRealGroups ? (
          <Empty description="还没有分组 —— 先在上方创建一个" />
        ) : (
          <div className="cn-table-group-mgr" data-testid="table-group-mgr-list">
            {groups.map((g, idx) => (
              <div className="cn-table-group-mgr-row" key={g.id} data-testid={`table-group-mgr-${g.id}`}>
                {g.is_ungrouped ? (
                  <span className="cn-table-group-mgr-name">未分组（系统占位）</span>
                ) : String(editingGroupId) === String(g.id) ? (
                  <Input
                    size="small"
                    value={editingGroupName}
                    maxLength={80}
                    autoFocus
                    onChange={(e) => setEditingGroupName(e.target.value)}
                    onPressEnter={() => editingGroupName.trim() && renameGroup.mutate({ gid: g.id, name: editingGroupName.trim() })}
                  />
                ) : (
                  <span className="cn-table-group-mgr-name">{g.name}</span>
                )}
                <Space size={2}>
                  {g.is_ungrouped ? null : String(editingGroupId) === String(g.id) ? (
                    <>
                      <Button
                        size="small"
                        type="link"
                        loading={renameGroup.isPending}
                        onClick={() => editingGroupName.trim() && renameGroup.mutate({ gid: g.id, name: editingGroupName.trim() })}
                      >保存</Button>
                      <Button size="small" type="link" onClick={() => setEditingGroupId(null)}>取消</Button>
                    </>
                  ) : (
                    <Button
                      size="small"
                      type="link"
                      onClick={() => { setEditingGroupId(g.id); setEditingGroupName(g.name) }}
                    >重命名</Button>
                  )}
                  <Tooltip title="上移">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowUpOutlined />}
                      disabled={idx === 0 || reorderGroups.isPending}
                      onClick={() => {
                        const next = [...groups]
                        const j = idx - 1
                        ;[next[idx], next[j]] = [next[j], next[idx]]
                        reorderGroups.mutate(next.map(x => x.id))
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="下移">
                    <Button
                      size="small"
                      type="text"
                      icon={<ArrowDownOutlined />}
                      disabled={idx === groups.length - 1 || reorderGroups.isPending}
                      onClick={() => {
                        const next = [...groups]
                        const j = idx + 1
                        ;[next[idx], next[j]] = [next[j], next[idx]]
                        reorderGroups.mutate(next.map(x => x.id))
                      }}
                    />
                  </Tooltip>
                  {!g.is_ungrouped && (
                  <Tooltip title="删除分组（组内表回到未分组）">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => modal.confirm({
                        title: `删除分组「${g.name}」？`,
                        content: '组内表不会被删除，会回到「未分组」。',
                        okText: '删除',
                        okType: 'danger',
                        cancelText: '取消',
                        onOk: () => removeGroup.mutate(g.id),
                      })}
                    />
                  </Tooltip>
                  )}
                </Space>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* API 建表 Dialog（建表模式） */}
      <Suspense fallback={null}>
        <ApiImportDialog
          open={apiImportOpen}
          wid={wid!}
          onClose={() => setApiImportOpen(false)}
          onSuccess={(res) => {
            if (res.table_id) {
              navigate(`/w/${wid}/tables/${res.table_id}`)
            }
          }}
        />
      </Suspense>

      {/* 文件导入预览 Modal */}
      <Suspense fallback={null}>
        <FileImportPreview
          open={previewOpen}
          wid={wid!}
          file={previewFile}
          analyzeResult={previewAnalyze}
          onClose={() => {
            setPreviewOpen(false)
            setPreviewFile(null)
            setPreviewAnalyze(null)
          }}
          onSuccess={(res) => {
            queryClient.invalidateQueries({ queryKey: ['workspaces', wid, 'tables'] })
            queryClient.invalidateQueries({ queryKey: ['workspaces', wid] })
            if (res.table_id) {
              navigate(`/w/${wid}/tables/${res.table_id}`)
            }
          }}
        />
      </Suspense>

      {wid && (
        <Drawer
          title={<Space><LinkOutlined /> 外部链接（只读）</Space>}
          placement="right"
          open={linksOpen}
          onClose={() => setLinksOpen(false)}
          size={isMobile ? 'large' : 720}
          styles={{ body: { padding: 16 } }}
        >
          <WorkspaceLinksPanel wid={wid} embedded />
        </Drawer>
      )}
    </div>
  )
}
