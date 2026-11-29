/** 批量重命名弹窗（需求 0197）—— 勾选 ≥2 项后按规则改标题，先预览再提交.
 *
 * 三档规则与后端 `POST /documents/batch?action=rename` 一一对应：
 *  - `prefix` 加前缀 / `suffix` 加后缀 / `replace` 全文替换（区分大小写、全部命中替换）；
 *  - 预览逐项给出「原名 → 新名」，新标题为空（替换后清空）的项标为跳过；
 *  - 标题允许重名（双链侧以 `ambiguous` 呈现），因此不做唯一性校验，只做预览确认。
 */

import { useMemo, useState } from 'react'
import { Alert, Input, Modal, Segmented, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'

const { Text } = Typography

export type RenameMode = 'prefix' | 'suffix' | 'replace'

export interface BatchRenameItem {
  id: number
  title: string
}

export interface BatchRenamePreviewRow {
  key: number
  id: number
  before: string
  after: string
  /** 非空 = 不提交该项（原因展示在预览表） */
  skipReason: string | null
}

/** 纯函数：按规则算新标题（与后端 `_batch_rename` 同一口径） */
export function applyRenameRule(
  title: string,
  mode: RenameMode,
  value: string,
  find = '',
): string {
  if (mode === 'prefix') return `${value}${title}`
  if (mode === 'suffix') return `${title}${value}`
  if (!find) return title
  return title.split(find).join(value)
}

/** 纯函数：生成预览行（跳过原因与后端 skipped 文案对齐） */
export function buildRenamePreview(
  items: BatchRenameItem[],
  mode: RenameMode,
  value: string,
  find: string,
): BatchRenamePreviewRow[] {
  return items.map(item => {
    const after = applyRenameRule(item.title, mode, value, find).trim()
    let skipReason: string | null = null
    if (!after) skipReason = '新标题为空'
    else if (after.length > 500) skipReason = '新标题超长（最多 500 字）'
    else if (after === item.title) skipReason = '标题未变化'
    return { key: item.id, id: item.id, before: item.title, after, skipReason }
  })
}

export interface BatchRenameModalProps {
  open: boolean
  items: BatchRenameItem[]
  onClose: () => void
  /** 提交中（由调用方的 mutation 驱动） */
  pending: boolean
  /** 提交动作由调用方注入，便于复用同一条 mutation 与 toast 口径 */
  onSubmit: (payload: {
    ids: number[]
    rename_mode: RenameMode
    rename_value: string
    rename_find?: string
  }) => void
}

export default function BatchRenameModal({
  open,
  items,
  onClose,
  pending,
  onSubmit,
}: BatchRenameModalProps) {
  const [mode, setMode] = useState<RenameMode>('prefix')
  const [value, setValue] = useState('')
  const [find, setFind] = useState('')

  const preview = useMemo(
    () => buildRenamePreview(items, mode, value, find),
    [items, mode, value, find],
  )
  const effective = preview.filter(row => row.skipReason === null)
  const skipCount = preview.length - effective.length
  const ruleFilled = mode === 'replace' ? find !== '' : value.trim() !== ''

  const columns: ColumnsType<BatchRenamePreviewRow> = [
    {
      title: '原名',
      dataIndex: 'before',
      render: (text: string) => <Text type="secondary">{text}</Text>,
    },
    {
      title: '新名',
      dataIndex: 'after',
      render: (text: string, row) =>
        row.skipReason ? <Text type="secondary">{row.skipReason}</Text> : <Text strong>{text}</Text>,
    },
  ]

  const reset = () => {
    setMode('prefix')
    setValue('')
    setFind('')
  }

  return (
    <Modal
      title={`批量重命名 ${items.length} 项`}
      open={open}
      onCancel={() => {
        reset()
        onClose()
      }}
      onOk={() => {
        onSubmit({
          ids: effective.map(row => row.id),
          rename_mode: mode,
          rename_value: value,
          ...(mode === 'replace' ? { rename_find: find } : {}),
        })
        reset()
      }}
      okText="重命名"
      cancelText="取消"
      okButtonProps={{ disabled: effective.length === 0 || !ruleFilled, loading: pending }}
      width={560}
      destroyOnHidden
      data-testid="doc-batch-rename-modal"
    >
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <Segmented
          size="small"
          value={mode}
          onChange={next => setMode(next as RenameMode)}
          data-testid="doc-batch-rename-mode"
          options={[
            { value: 'prefix', label: '加前缀' },
            { value: 'suffix', label: '加后缀' },
            { value: 'replace', label: '查找替换' },
          ]}
        />
        {mode === 'replace' ? (
          <Space.Compact style={{ width: '100%' }}>
            <Input
              placeholder="查找内容"
              value={find}
              aria-label="查找内容"
              data-testid="doc-batch-rename-find"
              onChange={event => setFind(event.target.value)}
            />
            <Input
              placeholder="替换为（留空 = 删除）"
              value={value}
              aria-label="替换为"
              data-testid="doc-batch-rename-value"
              onChange={event => setValue(event.target.value)}
            />
          </Space.Compact>
        ) : (
          <Input
            placeholder={mode === 'prefix' ? '前缀，例如「Q4-」' : '后缀，例如「-已归档」'}
            value={value}
            aria-label={mode === 'prefix' ? '前缀' : '后缀'}
            data-testid="doc-batch-rename-value"
            onChange={event => setValue(event.target.value)}
          />
        )}
        <Table
          size="small"
          rowKey="key"
          columns={columns}
          dataSource={preview}
          pagination={false}
          scroll={{ y: 240 }}
          data-testid="doc-batch-rename-preview"
        />
        {skipCount > 0 && (
          <Alert
            type="info"
            showIcon
            title={`${skipCount} 项将被跳过（标题未变化 / 为空 / 超长）`}
            data-testid="doc-batch-rename-skip"
          />
        )}
      </Space>
    </Modal>
  )
}
