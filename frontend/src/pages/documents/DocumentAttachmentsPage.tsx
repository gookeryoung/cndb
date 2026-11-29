/** 工作区附件管理页（需求 0174）.
 *
 * 列出 `data/uploads/{workspace_id}` 下的附件与归属文档；「体检」扫描正文与原件字段的
 * 引用次数并标出孤儿（无归属且未被引用）；「回收孤儿」仅 owner 可用，默认二次确认。
 * 列表与体检均为 editor+，viewer 不可见（附件键近似 capability URL）。
 */

import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Input,
  Popconfirm,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd'
import {
  CopyOutlined,
  DeleteOutlined,
  PaperClipOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons'
import type { ColumnsType } from 'antd/es/table'

import { documentsApi } from '@/api/documents'
import type { AttachmentItem, AttachmentScanResult } from '@/api/documents'
import { workspaceApi } from '@/api/workspaces'
import { SPACE } from '@/theme/tokens'
import { formatDateTime } from '@/utils/datetime'
import { formatSize } from '@/utils/formatSize'

const { Text } = Typography

export default function DocumentAttachmentsPage() {
  const { wid } = useParams<{ wid: string }>()
  const workspaceId = wid ?? ''
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [scan, setScan] = useState<AttachmentScanResult | null>(null)
  const qc = useQueryClient()

  /** 单条补算内容指纹（ADR 0201 C8 懒回填） */
  const hashMut = useMutation({
    mutationFn: (fileKey: string) => documentsApi.computeAttachmentHash(workspaceId, fileKey),
    onSuccess: result => {
      message.success(`已计算内容指纹 ${result.content_hash.slice(0, 12)}…`)
      void qc.invalidateQueries({ queryKey: ['document-attachments', workspaceId] })
    },
    onError: () => message.error('补算内容指纹失败'),
  })

  const listQuery = useQuery({
    queryKey: ['document-attachments', workspaceId, keyword, page, pageSize],
    queryFn: () =>
      documentsApi.listAttachments(workspaceId, {
        q: keyword.trim() || undefined,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
  })

  const capabilitiesQuery = useQuery({
    queryKey: ['workspace-capabilities', workspaceId],
    queryFn: () => workspaceApi.capabilities(workspaceId),
  })
  const isOwner = capabilitiesQuery.data?.data_role === 'owner'

  const scanMut = useMutation({
    mutationFn: () => documentsApi.scanAttachments(workspaceId),
    onSuccess: result => setScan(result),
    onError: () => message.error('附件体检失败'),
  })

  const purgeMut = useMutation({
    mutationFn: () => documentsApi.purgeAttachments(workspaceId, false),
    onSuccess: result => {
      // 删除集 = 孤儿 ∪ 冗余副本（需求 0200 C5），提示里区分两类便于核对
      const parts = [`孤儿 ${result.orphan_count}`, `冗余副本 ${result.redundant_count}`]
      message.success(
        `已回收 ${result.removed_files} 个附件（${parts.join(' / ')}，共 ${formatSize(result.removed_bytes)}）`,
      )
      setScan(null)
      void listQuery.refetch()
    },
    onError: () => message.error('回收失败'),
  })

  /** 体检结果按 file_key 索引，列表行据此展示引用数 / 孤儿 / 冗余副本 */
  const scanMap = useMemo(() => {
    const map = new Map<string, { refCount: number; orphan: boolean; redundant: boolean }>()
    for (const item of scan?.items ?? []) {
      map.set(item.file_key, {
        refCount: item.ref_count,
        orphan: item.orphan,
        redundant: item.redundant ?? false,
      })
    }
    return map
  }, [scan])

  /** 可回收总数（孤儿 + 冗余副本，需求 0200 C3/C6） */
  const reclaimableCount = (scan?.orphan_count ?? 0) + (scan?.redundant_count ?? 0)

  const columns: ColumnsType<AttachmentItem> = [
    {
      title: '文件名',
      dataIndex: 'name',
      ellipsis: true,
      render: (name: string) => <Text title={name}>{name}</Text>,
    },
    {
      title: '大小',
      dataIndex: 'size',
      width: 100,
      align: 'right',
      render: (size: number) => formatSize(size),
    },
    {
      title: '归属文档',
      dataIndex: 'document_title',
      width: 220,
      ellipsis: true,
      render: (_value, row) =>
        row.document_title ? (
          <Text>{row.document_title}</Text>
        ) : (
          <Text type="secondary">未登记归属</Text>
        ),
    },
    {
      title: '唯一标识',
      dataIndex: 'content_hash',
      width: 190,
      render: (hash: string | null, row) => {
        if (!hash) {
          return (
            <Space size={4}>
              <Text type="secondary">未计算</Text>
              <Button
                size="small"
                type="link"
                data-testid={`attachment-hash-compute-${row.file_key}`}
                loading={hashMut.isPending && hashMut.variables === row.file_key}
                onClick={() => hashMut.mutate(row.file_key)}
              >
                计算
              </Button>
            </Space>
          )
        }
        // 短形 12 位（完整 64 位不可读），悬停见全长，点击复制（ADR 0201 D5）
        const short = `sha256:${hash.slice(0, 12)}…`
        return (
          <Tooltip title={`${hash}（点击复制完整指纹）`}>
            <Text
              className="cn-attachment-hash"
              data-testid={`attachment-hash-${row.file_key}`}
              role="button"
              tabIndex={0}
              onClick={() => {
                void navigator.clipboard?.writeText(hash).then(
                  () => message.success('已复制完整指纹'),
                  () => message.error('复制失败'),
                )
              }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  void navigator.clipboard?.writeText(hash)
                }
              }}
            >
              {short} <CopyOutlined />
            </Text>
          </Tooltip>
        )
      },
    },
    {
      title: '状态',
      key: 'status',
      width: 160,
      render: (_value, row) => {
        const meta = scanMap.get(row.file_key)
        if (!meta) return <Text type="secondary">未体检</Text>
        if (meta.orphan) return <Tag color="red" data-testid={`attachment-orphan-${row.file_key}`}>孤儿</Tag>
        // 冗余副本：同内容已有一份在用，这份可回收（需求 0200 C3）
        if (meta.redundant) {
          return <Tag color="orange" data-testid={`attachment-redundant-${row.file_key}`}>冗余副本</Tag>
        }
        return <Tag color="green">引用 {meta.refCount}</Tag>
      },
    },
    {
      title: '上传时间',
      dataIndex: 'uploaded_at',
      width: 160,
      render: (value: number) => formatDateTime(new Date(value * 1000).toISOString()),
    },
  ]

  return (
    <div className="cn-page" data-testid="document-attachments-page">
      <header className="cn-page-head">
        <div className="cn-page-head-main">
          <span className="cn-page-head-icon" aria-hidden><PaperClipOutlined /></span>
          <div className="cn-page-head-text">
            <h1 className="cn-page-head-title">附件</h1>
            <div className="cn-page-head-sub">
              工作区上传的图片与原件文件；体检会扫描正文引用，孤儿可回收
            </div>
          </div>
        </div>
        <div className="cn-page-head-actions">
          <Space size={SPACE.sm}>
            <Button
              size="small"
              icon={<SafetyCertificateOutlined />}
              loading={scanMut.isPending}
              data-testid="attachment-scan"
              onClick={() => scanMut.mutate()}
            >
              体检
            </Button>
            {isOwner && (
              <Popconfirm
                title={`回收 ${reclaimableCount} 个附件？`}
                description={`孤儿 ${scan?.orphan_count ?? 0} 个 + 冗余副本 ${scan?.redundant_count ?? 0} 个（同内容已有一份在用），操作不可撤销`}
                okText="回收"
                okButtonProps={{ danger: true }}
                cancelText="取消"
                disabled={!scan || reclaimableCount === 0}
                onConfirm={() => purgeMut.mutate()}
              >
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={!scan || reclaimableCount === 0}
                  loading={purgeMut.isPending}
                  data-testid="attachment-purge"
                >
                  回收冗余与孤儿
                </Button>
              </Popconfirm>
            )}
          </Space>
        </div>
      </header>

      {scan && (
        <Alert
          type={reclaimableCount > 0 ? 'warning' : 'success'}
          showIcon
          style={{ marginBottom: SPACE.lg }}
          data-testid="attachment-scan-summary"
          title={
            reclaimableCount > 0
              ? `体检完成：孤儿 ${scan.orphan_count} 个（${formatSize(scan.orphan_bytes)}）+ 冗余副本 ${scan.redundant_count} 个（${formatSize(scan.redundant_bytes)}），共可回收 ${formatSize(scan.orphan_bytes + scan.redundant_bytes)}`
              : '体检完成：未发现孤儿或冗余副本'
          }
        />
      )}

      <Space orientation="vertical" size={SPACE.md} style={{ width: '100%' }}>
        <Input.Search
          allowClear
          placeholder="按文件名搜索"
          style={{ maxWidth: 320 }}
          data-testid="attachment-search"
          onSearch={value => {
            setKeyword(value)
            setPage(1)
          }}
        />
        <Table<AttachmentItem>
          size="small"
          rowKey="file_key"
          columns={columns}
          dataSource={listQuery.data?.items ?? []}
          loading={listQuery.isLoading}
          pagination={{
            current: page,
            pageSize,
            total: listQuery.data?.total ?? 0,
            showSizeChanger: true,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage)
              setPageSize(nextSize)
            },
          }}
        />
      </Space>
    </div>
  )
}
