/** 待办收件箱（ADR 0229 P0 / P3）—— 跨工作区的「待我处理」**明细**入口.
 *
 * 为什么需要这一页：主页徽标只给数字（ADR 0160 I3 明确不返回条目），用户看到「13 项待办」
 * 却要逐个工作区翻。本页把条目摊开，按类型分组，每条给出「为什么派到我」与等待时长，
 * 点击直达处理位置。
 *
 * 三条硬口径（与后端同源，不在这里重算）：
 * - **同权**：本页条目集合 == 徽标数字代表的集合（`inbox.collect_pending` 单一入口）；
 * - **不外泄**：后端载荷本身不含字段名与行值，前端也不额外请求；
 * - **分页不改计数**：`limit` 只截断列表，类型 chip 上的数字始终是全量。
 *
 * 布局（需求 0233）：页头 / 方盒 / 行态全部复用既有原语（`PageHead` / `SectionBox` /
 * `SelectableListRow` + `CnListMeta`），本页只留自己的样式；类型筛选用自绘 chip 行
 * 替换 antd Segmented，窄屏才收得进两档断点（H30）。
 */

import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { Alert, Button, Empty, Skeleton, Typography } from 'antd'
import { InboxOutlined, ReloadOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'

import CnListMeta from '@/components/CnListMeta'
import PageHead from '@/components/PageHead'
import SectionBox from '@/components/SectionBox'
import SelectableListRow from '@/components/SelectableListRow'
import { workspaceApi } from '@/api'
import {
  INBOX_KINDS,
  INBOX_KIND_LABELS,
  inboxApi,
  type InboxItem,
  type InboxKind,
  type InboxPayload,
} from '@/api/inbox'

import './InboxPage.css'

const { Text } = Typography

/** 等待时长：小时 → 人话（超过 2 天给天，超过 2 月给月） */
export function formatAge(hours: number): string {
  if (hours < 1) return '刚刚'
  if (hours < 48) return `${Math.floor(hours)} 小时`
  const days = Math.floor(hours / 24)
  if (days < 60) return `${days} 天`
  return `${Math.floor(days / 30)} 个月`
}

/** 期限紧急度：已超期 / 48 小时内 / 正常（`now` 可注入，便于单测不依赖真实时钟） */
export type DueState = 'overdue' | 'soon' | 'normal'

export function dueState(dueAt: string | null, now: number = Date.now()): DueState {
  if (!dueAt) return 'normal'
  const ts = Date.parse(dueAt)
  if (Number.isNaN(ts)) return 'normal'
  if (ts < now) return 'overdue'
  if (ts - now <= 48 * 3600 * 1000) return 'soon'
  return 'normal'
}

/** 归属理由 → 中文（后端只发机器标签，文案在前端维护） */
export const REASON_LABELS: Record<string, string> = {
  table_owner: '我是表所有者',
  field_owner: '我是字段责任人',
  ws_owner: '我是工作区所有者',
  editor: '我是编辑者',
  doc_editor: '我是文档编辑者',
  doc_maintainer_or_editor: '我是维护人或编辑者',
  table_readable: '我可读该表',
  manage_links: '我可管理链接',
}

/** 条目 → 处理跳转地址.
 *
 * 路由以 `App.tsx` 为准（0233 C10）：表 / 问题的明细页在 `tables/` 段下，
 * 文档修改申请只有工作区级列表（没有按文档收窄的路由）。
 */
export function itemHref(item: InboxItem): string {
  const base = `/w/${item.workspace_id}`
  switch (item.kind) {
    case 'table_change_request':
      return item.table_id
        ? `${base}/tables/${item.table_id}/change-requests`
        : `${base}/tables/change-requests`
    case 'document_change_request':
      return `${base}/documents/change-requests`
    case 'issue':
      return item.table_id
        ? `${base}/tables/${item.table_id}/issues`
        : `${base}/tables/issues`
    case 'link_request':
      return `${base}/settings?section=links`
    case 'doc_review_due':
      return item.target_id ? `${base}/documents/${item.target_id}` : `${base}/documents`
    default:
      return base
  }
}

/** 紧急度 / 优先级标记（语义底来自主题变量，不跟随 antd 预设色） */
function Marks({ item, now }: { item: InboxItem; now: number }) {
  const due = dueState(item.due_at, now)
  const dueText = due === 'overdue' ? '已超期' : due === 'soon' ? '即将到期' : '期限'
  return (
    <>
      {item.priority === 'high' && <span className="cn-inbox-mark cn-inbox-mark--alert">高</span>}
      {item.priority === 'low' && <span className="cn-inbox-mark">低</span>}
      {item.due_at && (
        <span className={`cn-inbox-mark${due === 'overdue' ? ' cn-inbox-mark--alert' : due === 'soon' ? ' cn-inbox-mark--warn' : ''}`}>
          {dueText} {item.due_at.slice(0, 10)}
        </span>
      )}
      {item.stale && <span className="cn-inbox-mark">基准过期</span>}
    </>
  )
}

/** 单条待办行：整行可点（键盘可达），尾部按钮是窄屏下的显式出口 */
function InboxRow({
  item,
  workspaceName,
  now,
  onGo,
}: {
  item: InboxItem
  workspaceName?: string
  now: number
  onGo: (item: InboxItem) => void
}) {
  // 归属理由保持单个文本节点：拆成多个 span / Tag 会让「我是表所有者 · 我是工作区所有者」
  // 变成碎片，读屏与单测都按整串识别（0233 C7）
  const reasons = item.reasons.map(reason => REASON_LABELS[reason] ?? reason).join(' · ')
  return (
    <SelectableListRow
      className="cn-inbox-row"
      testId={`inbox-item-${item.kind}-${item.target_id ?? 'x'}`}
      onClick={() => onGo(item)}
    >
      <CnListMeta
        title={(
          <span className="cn-inbox-row-title">
            {workspaceName && (
              <span className="cn-inbox-row-ws" title={workspaceName}>{workspaceName}</span>
            )}
            <span className="cn-inbox-row-name" title={item.title}>{item.title}</span>
          </span>
        )}
        description={(
          <span className="cn-inbox-row-meta">
            {reasons && <Text type="secondary">{reasons}</Text>}
            <Marks item={item} now={now} />
          </span>
        )}
      />
      <span className="cn-inbox-row-tail">
        <span className="cn-inbox-row-age">等待 {formatAge(item.age_hours)}</span>
        <Button
          size="small"
          type="link"
          data-testid={`inbox-go-${item.kind}`}
          // 整行已经可点：按钮只负责「显式动作」，不能顺带上抛成第二次跳转
          onClick={event => {
            event.stopPropagation()
            onGo(item)
          }}
        >
          去处理
        </Button>
      </span>
    </SelectableListRow>
  )
}

/** 一个类型分组的方盒（空分组不渲染，避免「0 条」占位刷屏） */
function InboxGroup({
  kind,
  title,
  items,
  nameById,
  now,
  onGo,
  footer,
}: {
  kind: InboxKind
  /** 盒头标题：默认是类型名；筛到单一类型时由调用方给「筛选结果」避免与 chip 重名 */
  title?: ReactNode
  items: InboxItem[]
  nameById: Map<number | string, string>
  now: number
  onGo: (item: InboxItem) => void
  footer?: ReactNode
}) {
  if (items.length === 0) return null
  return (
    <SectionBox
      title={title ?? INBOX_KIND_LABELS[kind]}
      extra={<span className="cn-ws-tab-count" title={`共 ${items.length} 条`}>{items.length}</span>}
      footer={footer}
      flush
      testId={`inbox-group-${kind}`}
    >
      {items.map(item => (
        <InboxRow
          key={`${item.kind}-${item.target_id ?? item.title}`}
          item={item}
          workspaceName={nameById.get(item.workspace_id)}
          now={now}
          onGo={onGo}
        />
      ))}
    </SectionBox>
  )
}

/** 筛选 chip 的当前选中项 → URL 参数.
 *
 * 选中态以 URL 为唯一来源（ADR 0237 D4）：刷新 / 后退 / 分享链接都回到同一视图。
 * 同时接受逗号分隔（`?kind=a,b`，首页「修改申请」chip 的写法）与重复参数
 * （`?kind=a&kind=b`）；未知 / 已下线的 kind 直接忽略，不报错也不空白（C4）。
 */
export function parseKinds(raw: string[] | null): InboxKind[] {
  const values = (raw ?? []).flatMap(value => value.split(','))
  const picked: InboxKind[] = []
  for (const candidate of values) {
    const kind = candidate.trim() as InboxKind
    if (!INBOX_KINDS.includes(kind) || picked.includes(kind)) continue
    picked.push(kind)
  }
  return picked
}

export default function InboxPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  /** 类型筛选：空集合 = 全部；集合内容来自 `?kind=`（chip 上的数字来自 counts，不受筛选影响） */
  const selected = useMemo(() => parseKinds(searchParams.getAll('kind')), [searchParams])
  const selectedKey = selected.join(',')

  const { data, isFetching, isError, refetch } = useQuery<InboxPayload>({
    queryKey: ['inbox', selectedKey],
    queryFn: () => inboxApi.list(selected.length === 0 ? {} : { kind: selected }),
    // 切 chip 时沿用上一份载荷：chip 上的数字是全量计数（后端不随 kind 收窄），
    // 否则加载窗口里整行 chip 会瞬时回落成 0——看上去像「筛选把计数改了」。
    placeholderData: previousData => previousData,
  })

  // 行内工作区名：与首页 / 作用域切换器共用 ['workspaces'] 缓存，零新增请求（0233 C5）。
  // 失败静默降级为「不显示工作区名」，不阻断列表本身。
  const { data: workspaces = [] } = useQuery({
    queryKey: ['workspaces'],
    queryFn: () => workspaceApi.list(),
    staleTime: 5 * 60_000,
    retry: false,
  })
  const nameById = useMemo(
    () => new Map(workspaces.map(workspace => [workspace.id, workspace.name] as const)),
    [workspaces],
  )

  const groups = useMemo(() => {
    const byKind = new Map<InboxKind, InboxItem[]>()
    for (const item of data?.items ?? []) {
      const bucket = byKind.get(item.kind)
      if (bucket) bucket.push(item)
      else byKind.set(item.kind, [item])
    }
    return byKind
  }, [data])

  const onGo = (item: InboxItem) => navigate(itemHref(item))

  const counts = data?.counts
  const items = data?.items ?? []
  // 渲染期取一次时钟：同一次渲染里所有行用同一个 now，避免同批条目出现两种紧急度
  const now = Date.now()
  const oldest = items.length > 0 ? Math.max(...items.map(item => item.age_hours)) : 0

  const chips: Array<{ value: 'all' | InboxKind; label: string; count: number }> = [
    { value: 'all' as const, label: '全部', count: counts?.total ?? 0 },
    ...INBOX_KINDS.map(kind => ({
      value: kind,
      label: INBOX_KIND_LABELS[kind],
      count: counts?.[kind] ?? 0,
    })),
  ]

  /** 分页截断提示（counts 是全量，可见条数小于总数时必须说明，否则像「丢条」） */
  const truncated = data && counts && items.length < counts.total
  const truncationNote = truncated ? (
    <Text type="secondary" data-testid="inbox-truncated">
      仅显示等待最久的 {items.length} 条（共 {counts.total} 条）。
    </Text>
  ) : undefined

  // 「全部」视图逐个类型成盒；筛选后不再摆与 chip 同名的盒头（单一类型给「筛选结果」），
  // 避免同一信息（类型名 + 计数）在同一屏出现两遍（需求 0233 P1-1）。
  const visibleKinds = selected.length === 0 ? INBOX_KINDS : INBOX_KINDS.filter(kind => selected.includes(kind))
  const sections = visibleKinds
    .map(kind => ({ kind, items: groups.get(kind) ?? [] }))
    .filter(section => section.items.length > 0)
  const lastKind = sections.length > 0 ? sections[sections.length - 1].kind : null
  const sectionTitle = selected.length === 1 ? '筛选结果' : undefined

  /** 改写筛选（`replace`：筛选不属于「导航历史」，否则后退要连按几次才能离开本页） */
  const applyKinds = (kinds: InboxKind[]) => {
    const next = new URLSearchParams(searchParams)
    next.delete('kind')
    if (kinds.length > 0) next.set('kind', kinds.join(','))
    setSearchParams(next, { replace: true })
  }

  /** chip 单选：点已选中的类型回到「全部」 */
  const toggleKind = (value: 'all' | InboxKind) => {
    if (value === 'all') return applyKinds([])
    if (selected.length === 1 && selected[0] === value) return applyKinds([])
    applyKinds([value])
  }

  return (
    <div className="cn-page cn-inbox-page" data-testid="inbox-page">
      <PageHead
        icon={<InboxOutlined />}
        title="待我处理"
        subtitle={counts
          ? `共 ${counts.total} 条${oldest > 0 ? ` · 最久等待 ${formatAge(oldest)}` : ''}`
          : undefined}
        meta="汇总所有工作区里需要我处理的事项；数字与首页徽标同源，点开即可处理。"
        actions={(
          <Button
            icon={<ReloadOutlined />}
            loading={isFetching}
            onClick={() => void refetch()}
            data-testid="inbox-refresh"
          >
            刷新
          </Button>
        )}
        testId="inbox-page-head"
      />

      {/* 类型筛选（自绘 chip 行）：数字恒为全量计数（ADR 0229 边界 6），0 值仍可见但禁用 */}
      <div className="cn-inbox-chips" role="group" aria-label="按类型筛选" data-testid="inbox-filter">
        {chips.map(chip => {
          const isActive = chip.value === 'all'
            ? selected.length === 0
            : selected.includes(chip.value)
          return (
            <button
              key={chip.value}
              type="button"
              className={`cn-inbox-chip${isActive ? ' cn-inbox-chip--active' : ''}`}
              aria-pressed={isActive}
              disabled={chip.value !== 'all' && chip.count === 0}
              onClick={() => toggleKind(chip.value)}
              data-testid={`inbox-chip-${chip.value}`}
            >
              <span className="cn-inbox-chip-label">
                {chip.label}
                <span className="cn-ws-tab-count">{chip.count}</span>
              </span>
            </button>
          )
        })}
      </div>

      {data?.partial && (
        <Alert
          type="warning"
          showIcon
          data-testid="inbox-partial"
          title="部分工作区统计失败，列表可能不完整；稍后刷新重试。"
        />
      )}

      {isError && (
        <Empty className="cn-state" description="加载失败，请刷新重试" data-testid="inbox-error">
          <Button onClick={() => void refetch()}>重试</Button>
        </Empty>
      )}

      {!isError && isFetching && !data && (
        <div className="cn-box cn-box--flush" data-testid="inbox-loading">
          <div className="cn-box-body">
            {[0, 1, 2].map(row => (
              <div className="cn-inbox-skeleton" key={row}>
                <Skeleton active title={false} paragraph={{ rows: 1, width: '100%' }} />
              </div>
            ))}
          </div>
        </div>
      )}

      {!isError && data && items.length === 0 && (
        <Empty
          className="cn-state"
          description={selected.length === 0 ? '没有待你处理的事项' : '该类型下没有待你处理的事项'}
          data-testid="inbox-empty"
        />
      )}

      {!isError && sections.map(section => (
        <InboxGroup
          key={section.kind}
          kind={section.kind}
          title={sectionTitle}
          items={section.items}
          nameById={nameById}
          now={now}
          onGo={onGo}
          footer={section.kind === lastKind ? truncationNote : undefined}
        />
      ))}
    </div>
  )
}
