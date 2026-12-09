/** 文档标题就地编辑（需求 0197）—— 列表行 / 左栏树 / 系列卡片共用一套实现.
 *
 * 口径：
 *  - 改名发生在**节点位置**（内联输入框），不再弹 Modal：Enter 提交 / Esc 取消 / 失焦提交；
 *  - trim 后为空或与原标题相同 → 不发请求、静默退出（不产生空操作）；
 *  - 失败保留编辑态并 toast 后端文案（403 / 409 不自行改写，ADR 0047）；
 *  - 成功后只失效 `['documents', wid]`，树与列表由 React Query 统一刷新。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { App as AntApp, Button, Input } from 'antd'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { documentsApi } from '@/api/documents'

/** 撤销 toast 的固定 key：连续改名时后一条替换前一条，避免堆叠 */
const RENAME_MESSAGE_KEY = 'doc-rename-undo'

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
  /** 提交前的标题（需求 0199 C3）：成功后用它做「撤销」的反向 PATCH */
  const previousTitleRef = useRef<string | null>(null)

  const undoMutation = useMutation({
    mutationFn: (vars: { id: number; title: string }) =>
      documentsApi.updateMeta(workspaceId, vars.id, { title: vars.title }),
    onSuccess: () => {
      message.destroy(RENAME_MESSAGE_KEY)
      message.success('已撤销')
      void qc.invalidateQueries({ queryKey: ['documents', workspaceId] })
    },
    onError: (err: unknown) => message.error(err instanceof Error && err.message ? err.message : '撤销失败'),
  })

  /** 成功提示兼撤销入口：6s 内点「撤销」按原标题改回（需求 0199 C3） */
  const offerUndo = useCallback(
    (id: number, previous: string) => {
      message.open({
        key: RENAME_MESSAGE_KEY,
        type: 'success',
        duration: 6,
        content: (
          <span className="cn-doc-rename-toast">
            已重命名
            <Button
              type="link"
              size="small"
              data-testid="doc-rename-undo"
              onClick={() => undoMutation.mutate({ id, title: previous })}
            >
              撤销
            </Button>
          </span>
        ),
      })
    },
    [message, undoMutation],
  )

  const mutation = useMutation({
    mutationFn: (vars: { id: number; title: string }) =>
      documentsApi.updateMeta(workspaceId, vars.id, { title: vars.title }),
    onSuccess: (_data, vars) => {
      setEditing(null)
      setValue('')
      const previous = previousTitleRef.current
      previousTitleRef.current = null
      if (previous != null) offerUndo(vars.id, previous)
      else message.success('已重命名')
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
    previousTitleRef.current = editing.original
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

/** 内联标题输入框：阻止冒泡，避免触发整行点击（打开 / 下钻）
 *
 * 结束态只结算一次（需求 0197 回归）：Enter / Escape 之后组件会卸载，卸载同时触发
 * `onBlur`，若三个入口都无条件调回调就会出现「Enter 已提交、blur 又提交一次」或
 * 「Escape 已取消、blur 却把原值提交」的竞态——表现是输入框消失但行标题没变。
 * 这里用 ref 把「已有结局」钉住，blur 只在用户真的点走（未按 Enter/Escape）时提交。
 */
export function DocumentTitleEdit({
  value,
  onChange,
  onCommit,
  onCancel,
  pending = false,
  testId = 'doc-rename-input',
  ariaLabel = '文档标题',
}: DocumentTitleEditProps) {
  /** 已由 Enter / Escape 结算过；此时到达的 blur 是卸载副作用，必须忽略 */
  const settledRef = useRef(false)

  // 换一个编辑对象就重置结算标记（同一组件实例可能被连续复用）
  useEffect(() => {
    settledRef.current = false
  }, [testId])

  const settle = (action: () => void) => {
    if (settledRef.current) return
    settledRef.current = true
    action()
  }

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
        onPressEnter={() => settle(onCommit)}
        onBlur={() => settle(onCommit)}
        onKeyDown={event => {
          if (event.key === 'Escape') settle(onCancel)
        }}
      />
    </span>
  )
}

export default DocumentTitleEdit
