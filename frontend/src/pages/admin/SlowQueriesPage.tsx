/** 慢查询面板（2026-12-05 观测批次）—— 管理台「慢查询」分项.
 *
 * 数据来自 `/api/v1/admin/slow-queries`（进程内聚合，重启清零）：
 * 单机部署没有日志聚合，以前定位慢接口只能按 request_id 人肉 grep 文本日志，
 * 「哪个语句形态最慢、慢了几次、是不是同一条反复慢」根本看不出来。
 *
 * 三个刻意的设计：
 * 1. **只在超阈值时累加**（`SLOW_QUERY_MS`），所以这里为空是**好事**，空态文案要说清；
 * 2. 语句已归一化（字面量抹成 `?`），同类语句聚成一格，不会每行数据一条；
 * 3. 明细表形态（语句形态被淘汰后总量仍在），所以顶部保留「累计/总耗时/形态数」三项；
 * 4. **写锁冲突单独一列**（ADR 0218 D6）：`database is locked` 与「语句本身慢」是两码事，
 *    混在一张表里会让人把短 UPDATE 当成 SQL 写法问题，实际是写锁排队。
 */
import { useState } from 'react'
import { Alert, Button, Card, Empty, Space, Statistic, Table, Tag, Tooltip, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'

import { adminApi } from '@/api'
import type { SlowQueryRow } from '@/api'

const { Text } = Typography

const fmtMs = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value.toFixed(1)} ms`)

export default function SlowQueriesPage() {
  const [limit, setLimit] = useState(10)
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['admin-slow-queries', limit],
    queryFn: () => adminApi.slowQueries(limit),
    // 统计是「进程内、按需看」的诊断数据，不做后台轮询：打开面板时拉一次即可
    refetchOnWindowFocus: false,
  })

  const columns = [
    {
      title: '语句形态（字面量已抹平）',
      dataIndex: 'statement',
      render: (text: string) => (
        <Tooltip title={text}>
          <Text code style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>{text}</Text>
        </Tooltip>
      ),
    },
    {
      title: '次数',
      dataIndex: 'count',
      width: 80,
      sorter: (a: SlowQueryRow, b: SlowQueryRow) => a.count - b.count,
      render: (value: number) => <Tag color={value > 10 ? 'red' : 'default'}>{value}</Tag>,
    },
    { title: '总耗时', dataIndex: 'total_ms', width: 100, render: fmtMs },
    { title: '平均', dataIndex: 'avg_ms', width: 100, render: fmtMs },
    { title: '最大', dataIndex: 'max_ms', width: 100, render: fmtMs },
    { title: '最近一次', dataIndex: 'last_ms', width: 110, render: fmtMs },
    {
      title: (
        <Tooltip title="命中 SQLite 写锁冲突（database is locked）的次数；与「慢」独立，多 worker / 多进程部署时升高">
          <span>锁冲突</span>
        </Tooltip>
      ),
      dataIndex: 'lock_errors',
      width: 90,
      render: (value: number) => (value > 0
        ? <Tag color="orange" data-testid="slow-query-lock-errors">{value}</Tag>
        : <Text type="secondary">0</Text>),
    },
  ]

  return (
    <Card
      title="慢查询"
      data-testid="admin-slow-queries"
      extra={(
        <Space>
          <Text type="secondary" style={{ fontSize: 12 }}>
            仅统计超过阈值的语句，进程重启清零
          </Text>
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={isFetching}
            onClick={() => void refetch()}
            data-testid="admin-slow-queries-refresh"
          >
            刷新
          </Button>
        </Space>
      )}
    >
      <Space size={40} wrap data-testid="admin-slow-queries-summary">
        <Statistic title="累计慢查询" value={data?.total_slow_queries ?? 0} suffix="次" />
        <Statistic title="累计耗时" value={fmtMs(data?.total_slow_ms ?? 0)} />
        <Statistic title="跟踪的语句形态" value={data?.tracked_statements ?? 0} suffix="条" />
        {(data?.total_lock_errors ?? 0) > 0 && (
          <Tooltip title="SQLite 写锁排队次数。持续 >0 说明写并发超过单进程能承受的量：先看是否开了多 worker，再看写事务是否过长">
            <Statistic
              title={<span style={{ color: '#d46b08' }}>写锁冲突</span>}
              value={data?.total_lock_errors ?? 0}
              suffix="次"
              valueStyle={{ color: '#d46b08' }}
              data-testid="slow-query-total-lock-errors"
            />
          </Tooltip>
        )}
        {(data?.evictions ?? 0) > 0 && (
          <Tooltip title="语句形态超过上限时按 LRU 淘汰；明细消失但总量统计仍保留">
            <Statistic title="已淘汰形态" value={data?.evictions ?? 0} suffix="次" />
          </Tooltip>
        )}
      </Space>

      <div style={{ marginTop: 16 }}>
        {data && data.top.length === 0 && !isLoading ? (
          <Empty
            description="暂无慢查询（没有语句超过阈值，属正常现象）"
            data-testid="admin-slow-queries-empty"
          />
        ) : (
          <Table
            size="small"
            rowKey="statement"
            loading={isLoading}
            dataSource={data?.top ?? []}
            columns={columns}
            pagination={false}
            data-testid="admin-slow-queries-table"
          />
        )}
      </div>

      {(data?.top?.length ?? 0) >= limit && (
        <Alert
          type="info"
          showIcon
          style={{ marginTop: 12 }}
          description={(
            <Space>
              只显示前 {limit} 条，
              <Button
                size="small"
                type="link"
                onClick={() => setLimit(limit >= 50 ? 50 : Math.min(50, limit * 2))}
                data-testid="admin-slow-queries-more"
              >
                再看更多（上限 50）
              </Button>
            </Space>
          )}
        />
      )}
    </Card>
  )
}
