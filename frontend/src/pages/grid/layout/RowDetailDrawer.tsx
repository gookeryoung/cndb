/** 行详情抽屉 — 编辑字段值 / 历史 / 反向引用. */

import React from 'react'
import { Drawer, Form, Input, Button, Typography, Timeline, Tag, App as AntApp, Select, DatePicker, InputNumber, Switch, Upload, Tooltip, Space, Popconfirm } from 'antd'
import { SaveOutlined, PlusOutlined, HistoryOutlined, LinkOutlined, DeleteOutlined, InboxOutlined, LockOutlined, EditOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { recordApi, fileApi, fieldApi, isChangeRequestResponse } from '@/api'
import { useRowAudit, useRowReferences, useUpdateRowOptimistic } from '@/api/hooks'
import type { RowResponse, Field, AttachmentFile, RowValues } from '@/api'
import { extractSelectOptions, defaultValueForNewRow } from '../cells/fieldOps'
import { pickLinkLabelFieldName, buildLinkRowLabel } from '../cells/fieldValueFormat'
import { ImageFieldEditor } from '../cells/ImageFieldEditor'
import { isAutoIncrementField } from '@/utils/fieldIncrement'
import { useTableSettingsStore } from '@/store'
import { AuthedFileLink, AuthedImage } from '@/components/AuthedFile'

const { Title, Text } = Typography

/**
 * 无物理列的只读虚拟字段类型：值由后端实时解析，不参与写入。
 * 整行表单提交时必须剔除，否则后端写入会因缺少物理列报错。
 */
/** 版本操作的中文文案（ADR 0144 的 op 取值） */
export function revisionOpLabel(op: string): string {
  const map: Record<string, string> = {
    create: '新建',
    update: '修改',
    trash: '删除到回收站',
    restore: '从回收站恢复',
    revert: '撤销',
  }
  return map[op] ?? op
}

/** 把 diff 折成「字段：旧 → 新」的可读行（最多 5 行，其余折叠） */
export function diffSummary(diff: Record<string, { old?: unknown; new?: unknown }>, limit = 5): string[] {
  const entries = Object.entries(diff ?? {})
  const fmt = (value: unknown) => (value === null || value === undefined || value === '' ? '空' : String(value))
  const lines = entries
    .slice(0, limit)
    .map(([field, change]) => `${field}：${fmt(change?.old)} → ${fmt(change?.new)}`)
  if (entries.length > limit) lines.push(`…另有 ${entries.length - limit} 个字段变更`)
  return lines
}

const READONLY_VIRTUAL_FIELD_TYPES = new Set(['lookup', 'formula'])

/**
 * 提取 link 字段值中的目标行 id 列表.
 * 兼容后端读取返回的 [{id, value}] 摘要、纯 id 数组、单个 id 标量与字符串数字.
 */
function extractLinkTargetIds(value: unknown): number[] {
  if (value === null || value === undefined) return []
  const items = Array.isArray(value) ? value : [value]
  return items
    .map((item: unknown) => {
      if (item && typeof item === 'object') return (item as { id?: unknown }).id
      return item
    })
    .map(Number)
    .filter(n => Number.isInteger(n) && n > 0)
}

interface Props {
  open: boolean
  row: RowResponse | null
  fields: Field[]
  wid: string
  tid: string
  onClose: () => void
  /** 新建行模式下的预填值（例如看板某列的分组字段） */
  initialValues?: RowValues
  /** 只读模式：无编辑权限或行处于编辑中时打开详情，字段禁用、保存按钮禁用 */
  readOnly?: boolean
  /** 创建成功后回调 */
  onCreated?: () => void
}

export default function RowDetailDrawer({ open, row, fields: fieldsProp, wid, tid, onClose, initialValues, onCreated, readOnly }: Props) {
  const { message } = AntApp.useApp()
  const queryClient = useQueryClient()
  const [form] = Form.useForm()
  const autoFillLocked = useTableSettingsStore(s => s.autoFillLocked)
  // 新建模式下用户手动改过的自动编号：键存在即视为手动值（空串表示清空）
  const [autoIncrementEdits, setAutoIncrementEdits] = React.useState<Record<string, string>>({})

  // 表详情默认只带前 500 项 options（ADR 0046 D6）。抽屉里要新建/编辑行、渲染 select 标签，
  // 必须拿全量；只在有截断字段时才额外请求一次（react-query 缓存，抽屉关闭不拉取）。
  const hasTruncatedOptions = React.useMemo(
    () => fieldsProp.some(f => (f.config as Record<string, unknown> | undefined)?.options_truncated === true),
    [fieldsProp],
  )
  const { data: fullFields } = useQuery({
    queryKey: ['fields-full', String(wid), String(tid)],
    queryFn: () => fieldApi.list(wid, tid, false, true),
    enabled: open && hasTruncatedOptions,
    staleTime: 60_000,
  })
  const fields = React.useMemo(() => {
    if (!fullFields?.length) return fieldsProp
    return fieldsProp.map(f => {
      const truncated = (f.config as Record<string, unknown> | undefined)?.options_truncated === true
      if (!truncated) return f
      return fullFields.find(x => String(x.id) === String(f.id)) ?? f
    })
  }, [fieldsProp, fullFields])

  // 模式：row 存在 → 编辑；否则 → 新建
  const isCreate = !row

  // 新建模式下计算锁定字段集合（自动填充锁定开启时，预填字段不允许修改）
  const lockedFieldNames = React.useMemo(() => {
    if (!isCreate || !autoFillLocked) return new Set<string>()
    const locked = new Set<string>()
    for (const f of fields) {
      if (defaultValueForNewRow(f) !== undefined) locked.add(f.name)
    }
    return locked
  }, [isCreate, autoFillLocked, fields])

  // 行特定的审计日志 / 反向引用 —— 新建模式下不请求
  const { data: audit = [] } = useRowAudit(wid, tid, row?.id, open && !!row)
  // 字段级历史（需求 0144）：与审计互补——审计是「谁做了什么」，这里是「哪个字段从什么变成什么」
  const { data: revisions = [] } = useQuery({
    queryKey: ['row-history', wid, tid, row?.id],
    queryFn: () => recordApi.history(wid, tid, row!.id, 30),
    enabled: open && !!row?.id && !isCreate,
  })
  const revertMutation = useMutation({
    mutationFn: (version: number) => recordApi.revert(wid, tid, row!.id, version),
    onSuccess: (data) => {
      if (isChangeRequestResponse(data)) {
        message.success('已提交修改申请，处理后生效')
        queryClient.invalidateQueries({ queryKey: ['pending-changes', `${wid}/${tid}`] })
      } else {
        message.success('已恢复到该版本之前的值')
      }
      queryClient.invalidateQueries({ queryKey: ['table-records', `${wid}/${tid}`] })
      queryClient.invalidateQueries({ queryKey: ['row-audit', wid, tid, row?.id] })
      queryClient.invalidateQueries({ queryKey: ['row-history', wid, tid, row?.id] })
    },
    onError: (err: Error) => message.error(err.message || '恢复失败'),
  })
  const { data: references = [] } = useRowReferences(wid, tid, row?.id, open && !!row)

  /** 自动编号预览 —— 新建模式下只读展示「即将生成的编号」（与网格新增行同源） */
  const hasAutoIncrement = React.useMemo(() => fields.some(isAutoIncrementField), [fields])
  const { data: incrementPreview } = useQuery({
    queryKey: ['auto-increment-preview', wid, tid],
    queryFn: () => recordApi.nextIncrementPreview(wid, tid),
    enabled: open && isCreate && hasAutoIncrement,
    staleTime: 0,
  })

  // 编辑模式 —— 乐观更新
  const updateRow = useUpdateRowOptimistic(wid, tid)

  // 新建模式 —— create mutation
  const createRow = useMutation({
    mutationFn: (values: RowValues) => recordApi.create(wid, tid, { values }),
    onSuccess: (data) => {
      if (isChangeRequestResponse(data)) {
        // 查看者/关闭直编：行未落库，提交 create 修改申请，处理通过后出现
        message.success('已提交修改申请，处理后生效')
        queryClient.invalidateQueries({ queryKey: ['pending-changes', `${wid}/${tid}`] })
      } else {
        message.success('已新增 1 行')
      }
      queryClient.invalidateQueries({ queryKey: ['table-records', `${wid}/${tid}`] })
      queryClient.invalidateQueries({ queryKey: ['table', `${wid}/${tid}`] })
      queryClient.invalidateQueries({ queryKey: ['auto-increment-preview', wid, tid] })
      onClose()
      onCreated?.()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '新增行失败'),
  })

  React.useEffect(() => {
    if (row) {
      form.setFieldsValue(row)
    } else {
      form.resetFields()
      setAutoIncrementEdits({})
      // 先按 fields 生成所有字段的自动预填值（default_value + auto_fill=on_create/on_update）
      const prefilled: RowValues = {}
      for (const f of fields) {
        const v = defaultValueForNewRow(f)
        if (v !== undefined) prefilled[f.name] = v
      }
      // 再应用外部传入的 initialValues（如看板某列的分组字段）—— 同名字段由 initialValues 覆盖
      if (initialValues) Object.assign(prefilled, initialValues)
      if (Object.keys(prefilled).length > 0) form.setFieldsValue(prefilled)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, initialValues, open])

  if (!open) return null

  const handleSubmit = () => {
    const raw = form.getFieldsValue()
    // link 字段归一化：[{id,value}] 摘要 / 单个 id / 标量统一转为目标行 id 列表（后端校验要求）
    const values: RowValues = { ...raw }
    for (const f of fields) {
      if (f.field_type === 'link' && f.name in values) {
        values[f.name] = extractLinkTargetIds(values[f.name]) as RowValues[string]
      }
      if (READONLY_VIRTUAL_FIELD_TYPES.has(f.field_type) && f.name in values) {
        // lookup 等只读字段无物理列，提交值一律剔除（值由后端按关联实时解析）
        delete values[f.name]
      }
    }
    if (isCreate) {
      // 自动编号：仅当用户手动修改且值非空时提交；未编辑 / 清空一律剔除，
      // 否则后端会把它当作用户显式传值而跳过编号生成
      for (const f of fields) {
        if (!isAutoIncrementField(f)) continue
        const manual = autoIncrementEdits[f.name]
        if (manual !== undefined && manual.trim() !== '') values[f.name] = manual
        else delete values[f.name]
      }
      createRow.mutate(values)
    } else if (row) {
      updateRow.mutate(
        { rowId: row.id, values },
        { onSuccess: (data) => message.success(isChangeRequestResponse(data) ? '已提交修改申请，处理后生效' : '已保存') },
      )
    }
  }

  return (
    <Drawer
      title={isCreate ? '新建行' : `行详情 #${row!.id}`}
      size={600}
      open={open}
      onClose={onClose}
      extra={
        <Button
          type="primary"
          icon={isCreate ? <PlusOutlined /> : <SaveOutlined />}
          onClick={handleSubmit}
          loading={isCreate ? createRow.isPending : updateRow.isPending}
          disabled={readOnly}
          data-testid="drawer-submit-btn"
        >{isCreate ? '创建' : '保存'}</Button>
      }
    >
      {/* 字段值编辑 */}
      <Title level={5}>字段值</Title>
      <Form form={form} layout="vertical">
        {fields.map(f => {
          const locked = lockedFieldNames.has(f.name)
          // 新建行里自动编号由后端生成：只读展示即将生成的编号，无输入框
          const autoIncrement = isCreate && isAutoIncrementField(f)
          if (autoIncrement) {
            // 默认只读展示即将生成的编号；点编辑图标后解除禁用，手动值随创建提交
            const edited = Object.prototype.hasOwnProperty.call(autoIncrementEdits, f.name)
            return (
              <Form.Item key={String(f.id)} label={f.name} style={{ marginBottom: 12 }}>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <Input
                    disabled={!edited || !!readOnly}
                    value={edited ? autoIncrementEdits[f.name] : (incrementPreview?.values[f.name] ?? '自动')}
                    onChange={e => setAutoIncrementEdits(prev => ({ ...prev, [f.name]: e.target.value }))}
                    data-testid={`drawer-auto-increment-${f.id}`}
                  />
                  {!edited && (
                    <Button
                      type="text"
                      size="small"
                      icon={<EditOutlined />}
                      aria-label="手动修改编号"
                      data-testid={`drawer-auto-increment-edit-${f.id}`}
                      disabled={!!readOnly}
                      onClick={() => setAutoIncrementEdits(prev => ({
                        ...prev,
                        [f.name]: incrementPreview?.values[f.name] ?? '',
                      }))}
                    />
                  )}
                </div>
              </Form.Item>
            )
          }
          return (
            <Form.Item
              key={String(f.id)}
              label={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {f.name}
                  {locked && (
                    <Tooltip title="此字段为自动预填，已锁定（可在个人设置 > 表格 > 操作风格中关闭）">
                      <LockOutlined style={{ fontSize: 'var(--cn-text-2xs)', color: '#bfbfbf' }} />
                    </Tooltip>
                  )}
                </span>
              }
              name={f.name}
              style={{ marginBottom: 12 }}
            >
              <FieldEditor field={f} wid={wid} tableId={tid} rowId={row?.id} disabled={locked || !!readOnly} />
            </Form.Item>
          )
        })}
      </Form>

      {!isCreate && (
        <>
          {/* 反向引用 */}
          {references.length > 0 && (
            <>
              <hr style={{ border: 'none', borderTop: '1px solid var(--cn-border-soft)', margin: '16px 0' }} />
              <Title level={5}><LinkOutlined /> 被引用 ({references.length})</Title>
              <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                {references.map(ref => (
                  <div key={`${ref.table_id}-${ref.row_id}`} style={{ padding: '6px 0', borderBottom: '1px solid var(--cn-border-soft)' }}>
                    <Tag color="blue">{ref.table_name || `表 #${ref.table_id}`}</Tag>
                    <Text>{ref.row_summary || `行 #${ref.row_id}`}</Text>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* 字段级变更历史（需求 0144）：可逐版本恢复 */}
          <hr style={{ border: 'none', borderTop: '1px solid var(--cn-border-soft)', margin: '16px 0' }} />
          <Title level={5}><HistoryOutlined /> 字段变更历史</Title>
          {revisions.length === 0 ? (
            <Text type="secondary" italic>暂无字段级历史</Text>
          ) : (
            <div data-testid="row-history">
              <Timeline
                items={revisions.map((rev) => ({
                  color: rev.op === 'trash' ? 'red' : rev.op === 'create' ? 'green' : 'blue',
                  content: (
                    <div>
                      <Space size={6} wrap>
                        <Tag>{revisionOpLabel(rev.op)}</Tag>
                        <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>
                          v{rev.version} · {rev.actor_name || '系统'} · {rev.created_at || ''}
                        </Text>
                        {rev.version > 1 && !readOnly && (
                          <Popconfirm
                            title="把该字段恢复到这个版本之前的值？（生成新版本，不改历史）"
                            okText="恢复"
                            cancelText="取消"
                            onConfirm={() => revertMutation.mutate(rev.version)}
                          >
                            <Button size="small" type="link" data-testid={`row-history-revert-${rev.version}`}>
                              恢复到此版本前
                            </Button>
                          </Popconfirm>
                        )}
                      </Space>
                      <div style={{ marginTop: 2 }}>
                        {diffSummary(rev.diff).map(line => (
                          <div key={line} style={{ fontSize: 'var(--cn-text-xs)', color: 'var(--cn-text-secondary)' }}>
                            {line}
                          </div>
                        ))}
                      </div>
                    </div>
                  ),
                }))}
              />
            </div>
          )}

          {/* 操作历史 */}
          <hr style={{ border: 'none', borderTop: '1px solid var(--cn-border-soft)', margin: '16px 0' }} />
          <Title level={5}><HistoryOutlined /> 操作历史</Title>
          {audit.length === 0 ? (
            <Text type="secondary" italic>暂无历史记录</Text>
          ) : (
            <Timeline
              items={audit.map(a => ({
                color: a.action.includes('delete') ? 'red' : a.action.includes('create') ? 'green' : 'blue',
                // antd 6：Timeline items.children 改为 items.content
                content: (
                  <div>
                    <Tag>{a.action}</Tag>
                    <span style={{ color: '#94a3b8', fontSize: 'var(--cn-text-xs)' }}>{a.actor_name || '系统'} · {a.created_at || ''}</span>
                  </div>
                ),
              }))}
            />
          )}
        </>
      )}
    </Drawer>
  )
}

/** 根据字段类型渲染合适的编辑控件. */
export function FieldEditor({
  field,
  value,
  onChange = () => { },
  wid,
  disabled,
  tableId,
  rowId,
}: {
  field: Field
  value?: unknown
  onChange?: (v: unknown) => void
  wid: string
  disabled?: boolean
  /** 附件上传登记归属用（表 + 行） */
  tableId?: string | number
  rowId?: string | number
}) {
  const ft = field.field_type

  // link 字段 hook — 必须在条件 return 之前调用，保持 hooks 顺序稳定
  const targetTableId = (field.config?.target_table_id as number | undefined)
  const multiple = Boolean(field.config?.multiple ?? true)
  const { data: targetRowsData, isLoading: linkLoading } = useQuery({
    queryKey: ['link-target-rows', targetTableId],
    queryFn: () => recordApi.list(wid, targetTableId!, { limit: 500 }),
    enabled: ft === 'link' && !!wid && !!targetTableId,
  })
  const targetRows: RowResponse[] = (targetRowsData as any)?.items || []
  // 目标表字段列表 —— 找主字段做下拉选项标签，避免纯 #id 数字标签
  const { data: targetFields } = useQuery({
    queryKey: ['link-target-fields', targetTableId],
    queryFn: () => fieldApi.list(wid, targetTableId!),
    enabled: ft === 'link' && !!wid && !!targetTableId,
  })
  const labelField = ft === 'link' ? pickLinkLabelFieldName(targetFields ?? []) : null

  if (ft === 'link') {
    // 回显值可能是 [{id,value}] 摘要，统一转成 id 供 Select 消费
    const ids = extractLinkTargetIds(value)
    const options = targetRows.map((r: any) => ({
      value: r.id,
      label: buildLinkRowLabel(r, labelField),
    }))
    return (
      <Select
        mode={multiple ? 'multiple' : undefined}
        style={{ width: '100%' }}
        placeholder={linkLoading ? '加载中...' : '选择关联行'}
        loading={linkLoading}
        allowClear
        showSearch
        options={options}
        value={multiple ? (ids.length ? ids : undefined) : (ids[0] ?? undefined)}
        onChange={v => onChange(v)}
        disabled={disabled}
      />
    )
  }

  if (ft === 'lookup' || ft === 'formula') {
    // lookup / formula 为只读虚拟字段：值由后端按关联 / 公式实时解析，不允许编辑也不参与提交
    const text = Array.isArray(value)
      ? value.map(v => (v === null || v === undefined ? '' : String(v))).join(', ')
      : (value === null || value === undefined ? '' : String(value))
    return (
      <Input
        style={{ width: '100%' }}
        value={text}
        placeholder="无关联值"
        readOnly
        disabled
      />
    )
  }

  switch (ft) {
    case 'number':
    case 'decimal':
      return <InputNumber style={{ width: '100%' }} value={value as number | undefined} onChange={onChange} placeholder="数字" disabled={disabled} />
    case 'boolean':
      return <Switch checked={!!value} onChange={onChange} disabled={disabled} />
    case 'date':
      return (
        <DatePicker
          style={{ width: '100%' }}
          value={value != null && value !== '' ? dayjs(String(value)) : null}
          onChange={(_d, dateStr) => onChange(dateStr)}
          placeholder="日期"
          disabled={disabled}
        />
      )
    case 'datetime':
      return (
        <DatePicker
          showTime
          style={{ width: '100%' }}
          value={value != null && value !== '' ? dayjs(String(value)) : null}
          onChange={(_d, dateStr) => onChange(dateStr)}
          placeholder="日期时间"
          disabled={disabled}
        />
      )
    case 'select':
    case 'multi_select': {
      const options = extractSelectOptions(field.config)
      return (
        <Select
          mode={ft === 'multi_select' ? 'multiple' : undefined}
          style={{ width: '100%' }}
          options={options}
          value={value as any}
          onChange={onChange}
          placeholder="请选择"
          allowClear
          disabled={disabled}
        />
      )
    }
    case 'long_text':
      return <Input.TextArea rows={3} value={value as string} onChange={e => onChange(e.target.value)} placeholder="请输入..." disabled={disabled} />
    case 'email':
      return <Input type="email" value={value as string} onChange={e => onChange(e.target.value)} placeholder="email@example.com" disabled={disabled} />
    case 'url':
      return <Input type="url" value={value as string} onChange={e => onChange(e.target.value)} placeholder="https://..." disabled={disabled} />
    case 'phone':
      return <Input value={value as string} onChange={e => onChange(e.target.value)} placeholder="手机号" disabled={disabled} />
    case 'json':
      return <Input.TextArea rows={3} value={typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2)} onChange={e => onChange(e.target.value)} placeholder={'{"key": "value"}（原样保存）'} disabled={disabled} />
    case 'attachment': {
      const files: AttachmentFile[] = Array.isArray(value)
        ? (value as AttachmentFile[])
        : (() => { try { return JSON.parse(String(value || '[]')) } catch { return [] } })()
      const upload = async (file: File) => {
        const meta = await fileApi.upload(wid, file, { tableId, rowId })
        onChange([...files, meta])
        return meta
      }
      return (
        <div>
          <Upload.Dragger
            multiple={Boolean(field.config?.multiple ?? true)}
            showUploadList={false}
            accept={(field.config?.allowed_mime_types as string[])?.join(',') || undefined}
            beforeUpload={f => { upload(f); return false }}
            style={{ padding: '4px 8px', marginBottom: 8 }}
            disabled={disabled}
          >
            <div style={{ fontSize: 'var(--cn-text-xs)', color: '#94a3b8', margin: '2px 0' }}>
              <InboxOutlined /> 点击或拖拽上传
            </div>
          </Upload.Dragger>
          {files.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {files.map((f, i) => {
                const isImg = (f.mime_type || f.filename).match(/image\/|\.(png|jpe?g|gif|webp|svg)$/i)
                if (isImg) {
                  return (
                    <div key={f.file_key} style={{ position: 'relative', width: 56, height: 56 }}>
                      <AuthedImage wid={wid} fileKey={f.file_key} width={56} height={56}
                        alt={f.filename} style={{ objectFit: 'cover', borderRadius: 4 }} />
                      {!disabled && (
                        <Tooltip title="删除该附件">
                          <Button type="text" size="small" danger icon={<DeleteOutlined />}
                            style={{ position: 'absolute', top: -4, right: -4, background: 'var(--cn-bg-container)', padding: 0 }}
                            onClick={() => {
                              fileApi.remove(wid, f.file_key).catch(() => { })
                              onChange(files.filter((_, j) => j !== i))
                            }} />
                        </Tooltip>
                      )}
                    </div>
                  )
                }
                return (
                  <span key={f.file_key} style={{ fontSize: 'var(--cn-text-xs)', padding: '4px 8px', border: '1px solid #e2e8f0', borderRadius: 4 }}>
                    📎 <AuthedFileLink wid={wid} fileKey={f.file_key} filename={f.filename} />
                    {!disabled && (
                      <Tooltip title="删除该附件">
                        <Button type="text" size="small" danger icon={<DeleteOutlined />}
                          onClick={() => {
                            fileApi.remove(wid, f.file_key).catch(() => { })
                            onChange(files.filter((_, j) => j !== i))
                          }} />
                      </Tooltip>
                    )}
                  </span>
                )
              })}
            </div>
          )}
        </div>
      )
    }
    case 'image': {
      // 图片字段：点击 / 拖拽 / 剪贴板粘贴均收图片，缩略图展示（点击预览大图）
      return (
        <ImageFieldEditor
          wid={wid}
          tableId={tableId}
          rowId={rowId}
          field={field}
          value={value}
          onChange={v => onChange(v)}
          disabled={disabled}
          thumbSize={56}
        />
      )
    }
    default:
      return <Input value={value as string} onChange={e => onChange(e.target.value)} placeholder="请输入..." disabled={disabled} />
  }
}
