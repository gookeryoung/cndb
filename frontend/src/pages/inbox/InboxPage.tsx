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
 */

import { useMemo, useState } from 'react'
import { Badge, Button, Empty, Segmented, Skeleton, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'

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

/** 条目 → 处理跳转地址（每类落点不同，集中在这里，避免行组件里散落路由字符串） */
export function itemHref(item: InboxItem): string {
  const base = `/w/${item.workspace_id}`
  switch (item.kind) {
    case 'table_change_request':
      return item.table_id ? `${base}/t/${item.table_id}/change-requests` : `${base}/change-requests`
    case 'document_change_request':
      return item.target_id
        ? `${base}/documents/${item.target_id}/change-requests`
        : `${base}/change-requests`
    case 'issue':
      return item.table_id ? `${base}/t/${item.table_id}/issues` : `${base}/issues`
    case 'link_request':
      return `${base}/settings?section=links`
    case 'doc_review_due':
      return item.target_id ? `${base}/documents/${item.target_id}` : `${base}/documents`
    default:
      return base
  }
}

/** 单条待办行：标题 + 归属理由 + 等待时长 + 优先级/期限 + 「去处理」 */
function InboxRow({ item, onGo }: { item: InboxItem; onGo: (item: InboxItem) => void }) {
  const reasons = item.reasons.map(reason => REASON_LABELS[reason] ?? reason)
  return (
    <li className="cn-inbox-row" data-testid={`inbox-item-${item.kind}-${item.target_id ?? 'x'}`}>
      <div className="cn-inbox-row-main">
        <span className="cn-inbox-row-title">{item.title}</span>
        <span className="cn-inbox-row-meta">
          {reasons.length > 0 && <Text type="secondary">{reasons.join(' · ')}</Text>}
          <Text type="secondary">等待 {formatAge(item.age_hours)}</Text>
          {item.priority === 'high' && <Tag color="red">高</Tag>}
          {item.priority === 'low' && <Tag>低</Tag>}
          {item.due_at && <Tag color="orange">期限 {item.due_at.slice(0, 10)}</Tag>}
          {item.stale && <Tag color="warning">基准过期</Tag>}
        </span>
      </div>
      <Button size="small" type="link" onClick={() => onGo(item)} data-testid={`inbox-go-${item.kind}`}>
        去处理
      </Button>
    </li>
  )
}

/** 一个类型分组的区块（空分组不渲染，避免「0 条」占位刷屏） */
function InboxGroup({
  kind,
  items,
  onGo,
}: {
  kind: InboxKind
  items: InboxItem[]
  onGo: (item: InboxItem) => void
}) {
  if (items.length === 0) return null
  return (
    <section className="cn-inbox-group" data-testid={`inbox-group-${kind}`}>
      <h3 className="cn-inbox-group-title">
        {INBOX_KIND_LABELS[kind]}
        <Badge count={items.length} showZero={false} className="cn-inbox-group-count" />
      </h3>
      <ul className="cn-inbox-list">
        {items.map(item => (
          <InboxRow key={`${item.kind}-${item.target_id ?? item.title}`} item={item} onGo={onGo} />
        ))}
      </ul>
    </section>
  )
}

export default function InboxPage() {
  const navigate = useNavigate()
  /** 类型筛选：'all' 或单个 kind（chip 上的数字来自 counts，不受筛选影响） */
  const [active, setActive] = useState<'all' | InboxKind>('all')

  const { data, isFetching, isError, refetch } = useQuery<InboxPayload>({
    queryKey: ['inbox', active],
    queryFn: () => inboxApi.list(active === 'all' ? {} : { kind: [active] }),
    // 切 chip 时沿用上一份载荷：chip 上的数字是全量计数（后端不随 kind 收窄），
    // 否则加载窗口里整行 chip 会瞬时回落成 0——看上去像「筛选把计数改了」。
    placeholderData: previousData => previousData,
  })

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
  const options = [
    { label: `全部 ${counts?.total ?? 0}`, value: 'all' as const },
    ...INBOX_KINDS.map(kind => ({
      label: `${INBOX_KIND_LABELS[kind]} ${counts?.[kind] ?? 0}`,
      value: kind,
    })),
  ]

  return (
    <div className="cn-page cn-inbox-page" data-testid="inbox-page">
      <header className="cn-page-header">
        <div>
          <h2 className="cn-page-title">待我处理</h2>
          <Text type="secondary">
            汇总所有工作区里需要我处理的事项；数字与首页徽标同源，点开即可处理。
          </Text>
        </div>
        <Button
          icon={<ReloadOutlined />}
          loading={isFetching}
          onClick={() => void refetch()}
          data-testid="inbox-refresh"
        >
          刷新
        </Button>
      </header>

      <Segmented
        options={options}
        value={active}
        onChange={value => setActive(value as 'all' | InboxKind)}
        data-testid="inbox-filter"
      />

      {data?.partial && (
        <Text type="warning" data-testid="inbox-partial">
          部分工作区统计失败，列表可能不完整；稍后刷新重试。
        </Text>
      )}

      {isError && (
        <Empty description="加载失败，请刷新重试" data-testid="inbox-error">
          <Button onClick={() => void refetch()}>重试</Button>
        </Empty>
      )}

      {!isError && isFetching && !data && <Skeleton active data-testid="inbox-loading" />}

      {!isError && data && data.items.length === 0 && (
        <Empty description="没有待你处理的事项" data-testid="inbox-empty" />
      )}

      {!isError && data && data.items.length > 0 && (
        <div className="cn-inbox-groups">
          {INBOX_KINDS.map(kind => (
            <InboxGroup key={kind} kind={kind} items={groups.get(kind) ?? []} onGo={onGo} />
          ))}
        </div>
      )}

      {/* 分页截断提示：counts 是全量，可见条数小于总数时必须说明，否则像「丢条」 */}
      {data && counts && data.items.length < counts.total && (
        <Text type="secondary" data-testid="inbox-truncated">
          仅显示等待最久的 {data.items.length} 条（共 {counts.total} 条）。
        </Text>
      )}
    </div>
  )
}
