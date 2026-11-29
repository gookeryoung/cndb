/** 文档标题就地编辑（需求 0197）—— 列表行 / 左栏树 / 系列卡片共用一套实现.
 *
 * 口径：
 *  - 改名发生在**节点位置**（内联输入框），不再弹 Modal：Enter 提交 / Esc 取消 / 失焦提交；
 *  - trim 后为空或与原标题相同 → 不发请求、静默退出（不产生空操作）；
 *  - 失败保留编辑态并 toast 后端文案（403 / 409 不自行改写，ADR 0047）；
 *  - 成功后只失效 `['documents', wid]`，树与列表由 React Query 统一刷新。
 */

import { useCallback, useState } from 'react'
import { App as AntApp, Input } from 'antd'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { documentsApi } from '@/api/documents'

/** 可编辑对象只需 id + title（列表行 / 树节点 / 文件夹卡片同构） */
export interface TitleEditable {
  id: number
  title: string
}

export interface DocumentTitleEditState {
  /** 正在编辑的节点 id（null = 无人编辑，同一时刻只允许一处） */
  editingId: number | null
  value: string
  setValue: (next: string) => void
  /** 进入编辑：预填原标题 */
  start: (doc: TitleEditable) => void
  /** 取消：丢弃改动、退出编辑 */
  cancel: () => void
  /** 提交：空值 / 未变化直接退出，否则 PATCH title */
  commit: () => void
  isPending: boolean
}

export function useDocumentTitleEdit(workspaceId: number): DocumentTitleEditState {
  const { message } = AntApp.useApp()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<{ id: number; original: string } | null>(null)
  const [value, setValue] = useState('')

  const mutation = useMutation({
    mutationFn: (vars: { id: number; title: string }) =>
      documentsApi.updateMeta(workspaceId, vars.id, { title: vars.title }),
    onSuccess: () => {
      message.success('已重命名')
      setEditing(null)
      setValue('')
      void qc.invalidateQueries({ queryKey: ['documents', workspaceId] })
    },
    onError: (err: unknown) => {
      // 保留编辑态：让用户改完再试，或按 Esc 放弃
      message.error(err instanceof Error && err.message ? err.message : '重命名失败')
    },
  })

  const start = useCallback((doc: TitleEditable) => {
    setEditing({ id: doc.id, original: doc.title })
    setValue(doc.title)
  }, [])

  const cancel = useCallback(() => {
    setEditing(null)
    setValue('')
  }, [])

  const commit = useCallback(() => {
    if (!editing || mutation.isPending) return
    const title = value.trim()
    if (!title || title === editing.original) {
      setEditing(null)
      setValue('')
      return
    }
    mutation.mutate({ id: editing.id, title })
  }, [editing, value, mutation])

  return {
    editingId: editing?.id ?? null,
    value,
    setValue,
    start,
    cancel,
    commit,
    isPending: mutation.isPending,
  }
}

export interface DocumentTitleEditProps {
  value: string
  onChange: (next: string) => void
  onCommit: () => void
  onCancel: () => void
  pending?: boolean
  testId?: string
  ariaLabel?: string
}

/** 内联标题输入框：阻止冒泡，避免触发整行点击（打开 / 下钻） */
export function DocumentTitleEdit({
  value,
  onChange,
  onCommit,
  onCancel,
  pending = false,
  testId = 'doc-rename-input',
  ariaLabel = '文档标题',
}: DocumentTitleEditProps) {
  return (
    // 外层 span 吞掉焦点 / 按键 / 鼠标事件：内联输入框嵌在 rc-tree 节点标题里，
    // 焦点与 Enter 冒泡上去会触发树的 activeKey 逻辑（rc-tree 会对已卸载的列表调 scrollTo）。
    <span
      className="cn-doc-title-edit-wrap"
      onFocus={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <Input
        className="cn-doc-title-edit"
        size="small"
        value={value}
        disabled={pending}
        autoFocus
        aria-label={ariaLabel}
        data-testid={testId}
        onChange={event => onChange(event.target.value)}
        onPressEnter={onCommit}
        onBlur={onCommit}
        onKeyDown={event => {
          if (event.key === 'Escape') onCancel()
        }}
      />
    </span>
  )
}

export default DocumentTitleEdit
