/** 文档结构树 — 思源笔记式左栏导航：组树 + 右键就地管理（新建/重命名/移动/删除）.

数据源为后端扁平 tree 列表，前端按 parent_id 组装层级；
选中态由路由驱动（/w/:wid/documents/:docId），编辑文档时自动展开其祖先链。
*/

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Tooltip, App as AntApp, Button, Dropdown, Empty, Input, Modal, Space, Tree, TreeSelect, Typography } from 'antd'
import type { DataNode } from 'antd/es/tree'
import type { ChangeEvent } from 'react'
import {
  LockOutlined,
  ApartmentOutlined,
  DeleteOutlined,
  EditOutlined,
  FileAddOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  MoreOutlined,
  PushpinFilled,
  PushpinOutlined,
  ReloadOutlined,
  SortAscendingOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { documentsApi } from '@/api/documents'
import { useCapabilities } from '@/hooks/useCapabilities'
import { DocumentTitleEdit, useDocumentTitleEdit } from './documentTitleEdit'
import type { DocumentItem } from '@/api/documents'
import TooltipDropdown from '@/components/TooltipDropdown'
import ContextMenuAnchor from '@/components/ContextMenuAnchor'
import SearchInput from '@/components/SearchInput'
import { formatMeta } from '@/components/Document/docFormat'
import { createEmptyScene } from './scene/sceneValidate'
import { createEmptyBpmn } from './bpmn/bpmnDocument'
import { createMindmapDoc } from './docMindmap'
import { contentTypeForCreate } from './docCreateTypes'
import {
  DOC_SORT_OPTIONS,
  describeSort,
  readDocSort,
  sortDocTree,
  sortToValue,
  valueToSort,
  writeDocSort,
} from './docTreeSort'
import type { DocSort } from './docTreeSort'
import { DOC_STATUS_META as STATUS_META } from './documentDisplay'
import DocCreateTypePicker from './DocCreateTypePicker'
import { DEFAULT_DOC_CREATE_TYPE, type DocCreateType } from './docCreateTypes'

/** 树节点：文档/文件夹 + 子节点 */
export interface DocTreeNode extends DocumentItem {
  children: DocTreeNode[]
}

/** 扁平文档列表组装为层级树（孤儿节点挂到根，避免数据异常时整树丢失） */
export function buildDocTree(items: DocumentItem[]): DocTreeNode[] {
  const byId = new Map<number, DocTreeNode>()
  for (const it of items) byId.set(it.id, { ...it, children: [] })
  const roots: DocTreeNode[] = []
  for (const node of byId.values()) {
    const parent = node.parent_id != null ? byId.get(node.parent_id) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

/** 从扁平列表解析节点祖先链（含自身） */
export function ancestorChain(items: DocumentItem[], id: number): DocumentItem[] {
  const byId = new Map(items.map(d => [d.id, d]))
  const chain: DocumentItem[] = []
  let cur = byId.get(id)
  while (cur) {
    chain.unshift(cur)
    cur = cur.parent_id != null ? byId.get(cur.parent_id) : undefined
  }
  return chain
}

/** 收集节点自身及全部子孙 id（移动/拖拽时用于环检测与目标排除） */
export function descendantIds(node: DocTreeNode): number[] {
  const ids: number[] = [node.id]
  for (const child of node.children) ids.push(...descendantIds(child))
  return ids
}

/** 按 id 递归查找树节点（用于系列详情定位当前文件夹等） */
export function findNodeById(nodes: DocTreeNode[], id: number): DocTreeNode | null {
  for (const n of nodes) {
    if (n.id === id) return n
    const hit = findNodeById(n.children, id)
    if (hit) return hit
  }
  return null
}

/** 拖拽落点相对语义：-1 放目标之前 / 1 放目标之后 / 0 成为目标的最后子节点 */
export type DropRel = -1 | 0 | 1

/** 拖拽产生的元数据更新操作（PATCH 逐项提交） */
export interface DropOp {
  id: number
  parent_id?: number
  sort_order?: number
}

/**
 * 多选拖拽规划（需求 0199 C6）：把勾选集合里的每一项都移到目标父级。
 *
 * 返回 null 表示整体被拦截（目标不存在 / 目标非文件夹 / 全部项都在目标子树内）；
 * 逐项跳过自身与「目标在其子树内」的项（防环），其余照常移动——与单节点拖拽同一口径。
 */
export function planMultiDrag(
  roots: DocTreeNode[],
  ids: number[],
  targetId: number,
  rel: DropRel,
): DropOp[] | null {
  const targetNode = findByKey(roots, targetId)
  if (!targetNode) return null
  if (rel === 0 && !targetNode.is_folder) return null
  const newParentId = rel === 0 ? targetId : (targetNode.parent_id ?? null)
  const movable = ids.filter(id => {
    const node = findByKey(roots, id)
    if (!node || id === targetId) return false
    return newParentId == null || !new Set(descendantIds(node)).has(newParentId)
  })
  if (movable.length === 0) return null
  return movable.map(id => ({ id, parent_id: newParentId ?? undefined }))
}

/** 展开态下的可见顺序（需求 0199 C4）：Shift 区间勾选按这份顺序取区间 */
export function flattenVisibleIds(nodes: DataNode[], expanded: Set<string>): number[] {
  const out: number[] = []
  const walk = (list: DataNode[]) => {
    for (const node of list) {
      out.push(Number(node.key))
      if (node.children && expanded.has(String(node.key))) walk(node.children as DataNode[])
    }
  }
  walk(nodes)
  return out
}

/**
 * 规划拖拽移动：返回需逐项 PATCH 的操作序列；返回 null 表示被拦截。
 *
 * 拦截条件：目标为拖拽节点自身或其子孙（防环）、或目标非文件夹却要求成为其子节点。
 * 排序语义：重排后的同级列表按索引赋 sort_order，仅对发生变化的项生成操作。
 */
export function planDropMove(
  roots: DocTreeNode[],
  dragId: number,
  targetId: number,
  rel: DropRel,
): DropOp[] | null {
  const dragNode = findByKey(roots, dragId)
  const targetNode = findByKey(roots, targetId)
  if (!dragNode || !targetNode) return null
  if (dragId === targetId) return null
  // 环检测：目标在自身子树内（含自身）即拦截（rel=0 时新父为目标，rel=±1 时新父为目标的父——均为子树内）
  if (new Set(descendantIds(dragNode)).has(targetId)) return null
  // 成为子节点要求目标是文件夹
  if (rel === 0 && !targetNode.is_folder) return null

  const newParentId = rel === 0 ? targetId : (targetNode.parent_id ?? null)
  const parentChildren =
    newParentId == null ? roots : (findByKey(roots, newParentId)?.children ?? [])
  const siblings = parentChildren.filter(n => n.id !== dragId)

  const ordered = [...siblings]
  if (rel === 0) {
    ordered.push(dragNode)
  } else {
    const targetIdx = siblings.findIndex(n => n.id === targetId)
    if (targetIdx < 0) ordered.push(dragNode)
    else ordered.splice(rel === -1 ? targetIdx : targetIdx + 1, 0, dragNode)
  }

  const ops: DropOp[] = []
  if ((dragNode.parent_id ?? null) !== newParentId) {
    ops.push({ id: dragId, parent_id: newParentId ?? 0 }) // 0 = 根目录约定
  }
  ordered.forEach((n, idx) => {
    if (n.sort_order !== idx) ops.push({ id: n.id, sort_order: idx })
  })
  return ops
}

/** 右键菜单触达的节点上下文 */
interface MenuState {
  open: boolean
  x: number
  y: number
  node: DocTreeNode | null
}

/** 就地操作弹窗状态 */
type DialogState =
  | { kind: 'create'; type: 'doc' | 'folder'; parent: DocTreeNode | null; contentType: DocCreateType }
  | { kind: 'move'; node: DocTreeNode }
  | null

const { Text } = Typography

export default function DocumentTree({ onNavigate }: { onNavigate?: () => void }) {
  const { wid, docId } = useParams<{ wid: string; docId?: string }>()
  const navigate = useNavigate()
  const { modal, message } = AntApp.useApp()
  const qc = useQueryClient()
  const workspaceId = Number(wid)
  const selectedId = docId != null ? Number(docId) : null
  // 写入口径（H64）：改名走后端 require_editor，viewer 不显示铅笔 / F2
  const { dataRole } = useCapabilities(Number.isFinite(workspaceId) ? workspaceId : null)
  const canEdit = dataRole === 'owner' || dataRole === 'editor'
  // 就地重命名（需求 0197）：与文档列表页共用同一套 hook / 输入框
  const titleEdit = useDocumentTitleEdit(workspaceId)
  // F2 的落点：最近一次点击 / 右键的节点，缺省回落到路由选中的文档
  const [focusedId, setFocusedId] = useState<number | null>(null)
  // 树内多选（需求 0199 C4）：勾选框不级联，与「点击导航」互不影响
  const [checkedIds, setCheckedIds] = useState<number[]>([])
  const checkAnchorRef = useRef<number | null>(null)
  const [batchMoveOpen, setBatchMoveOpen] = useState(false)
  const [batchMoveTarget, setBatchMoveTarget] = useState<number>(0)

  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([])
  const [keyword, setKeyword] = useState('')
  const [menu, setMenu] = useState<MenuState>({ open: false, x: 0, y: 0, node: null })
  const [dialog, setDialog] = useState<DialogState>(null)
  const [inputValue, setInputValue] = useState('')
  const [moveTarget, setMoveTarget] = useState<number | null>(null)

  const treeQuery = useQuery({
    queryKey: ['documents', workspaceId, 'tree'],
    queryFn: () => documentsApi.tree(workspaceId),
    enabled: Number.isFinite(workspaceId),
  })

  const items = useMemo(() => treeQuery.data ?? [], [treeQuery.data])
  // 排序偏好是本地偏好（localStorage），不进后端：与 Obsidian 的「排序方式」一致
  const [sort, setSort] = useState<DocSort>(() => readDocSort())
  useEffect(() => {
    writeDocSort(sort)
  }, [sort])
  // 「手动」档保持后端顺序（置顶 + sort_order）；其余档在每个层级内按所选字段重排
  const treeData = useMemo(() => sortDocTree(buildDocTree(items), sort), [items, sort])
  // 非手动排序下拖拽只用于改父级（同级换位只改 sort_order，按名称/时间排时看不出效果）
  const manualSort = sort.key === 'manual'

  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['documents', workspaceId] })
  }, [qc, workspaceId])

  // 选中文档变化时展开其祖先链（仅追加，不折叠用户已展开的节点）
  useEffect(() => {
    if (selectedId == null || items.length === 0) return
    const chain = ancestorChain(items, selectedId)
    if (chain.length <= 1) return
    setExpandedKeys(prev => {
      const set = new Set(prev)
      for (const n of chain.slice(0, -1)) set.add(n.id)
      return [...set]
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, items.length, treeQuery.dataUpdatedAt])

  const createMut = useMutation({
    // 需求 0241 C4：树里也能建白板 / 流程图，体裁来自弹窗内的选择（默认 Markdown）
    mutationFn: (vars: {
      title: string
      isFolder: boolean
      parentId: number | null
      contentType: DocCreateType
    }) =>
      documentsApi.create(workspaceId, {
        title: vars.title,
        content: vars.isFolder
          ? ''
          : vars.contentType === 'scene'
            ? createEmptyScene()
            : vars.contentType === 'bpmn'
              ? createEmptyBpmn(vars.title)
              : // markdown 与思维导图共用：思维导图正文就是带 mindmap 围栏的 Markdown
                vars.contentType === 'mindmap'
                ? createMindmapDoc(vars.title)
                : '',
        is_folder: vars.isFolder,
        // 体裁白名单与后端 kinds.WRITABLE_CONTENT_TYPES 对齐（ADR 0203 I2）；
        // 思维导图落库为 markdown（不是独立体裁）
        content_type: vars.isFolder ? 'markdown' : contentTypeForCreate(vars.contentType),
        parent_id: vars.parentId,
      }),
    onSuccess: doc => {
      message.success(
        doc.is_folder
          ? '文件夹已创建'
          : doc.content_type === 'scene'
            ? '白板已创建'
            : doc.content_type === 'bpmn'
              ? '流程图已创建'
              : '文档已创建',
      )
      setDialog(null)
      setInputValue('')
      invalidate()
      // 新建后：展开父级并选中新节点（文件夹仅展开，文档直接进入编辑）
      setExpandedKeys(prev => {
        const set = new Set(prev)
        if (doc.parent_id != null) set.add(doc.parent_id)
        return [...set]
      })
      if (!doc.is_folder) {
        navigate(`/w/${workspaceId}/documents/${doc.id}`)
        onNavigate?.()
      }
    },
    onError: () => message.error('创建失败'),
  })

  const moveMut = useMutation({
    mutationFn: (vars: { id: number; parentId: number | null }) =>
      documentsApi.updateMeta(workspaceId, vars.id, {
        parent_id: vars.parentId ?? 0,
      }),
    onSuccess: () => {
      message.success('已移动')
      setDialog(null)
      setMoveTarget(null)
      invalidate()
    },
    onError: () => message.error('移动失败'),
  })

  /** 树内批量移动 / 删除（需求 0199 C5）：复用文档批量端点，逐项 skipped 不中断整批 */
  const batchMut = useMutation({
    mutationFn: (payload: { action: 'move' | 'delete'; ids: number[]; parent_id?: number | null }) =>
      documentsApi.batch(workspaceId, payload),
    onSuccess: res => {
      const label = res.action === 'move' ? '移动' : '删除'
      if (res.skipped.length > 0) {
        message.warning(`已${label} ${res.updated} 项，跳过 ${res.skipped.length} 项（${res.skipped[0].reason}）`)
      } else {
        message.success(`已${label} ${res.updated} 项`)
      }
      setCheckedIds([])
      checkAnchorRef.current = null
      setBatchMoveOpen(false)
      invalidate()
    },
    onError: () => message.error('批量操作失败'),
  })

  const deleteMut = useMutation({
    mutationFn: (id: number) => documentsApi.remove(workspaceId, id),
    onSuccess: () => {
      message.success('已删除')
      setMenu({ open: false, x: 0, y: 0, node: null })
      invalidate()
    },
    onError: () => message.error('删除失败'),
  })

  /** 置顶 / 取消置顶（个人偏好）：成功后整树刷新，置顶项由后端排到最前 */
  const pinMut = useMutation({
    mutationFn: (id: number) => documentsApi.pinDocument(workspaceId, id),
    onSuccess: () => {
      message.success('已置顶')
      invalidate()
    },
    onError: () => message.error('置顶失败'),
  })

  const unpinMut = useMutation({
    mutationFn: (id: number) => documentsApi.unpinDocument(workspaceId, id),
    onSuccess: () => {
      message.success('已取消置顶')
      invalidate()
    },
    onError: () => message.error('取消置顶失败'),
  })


  // 拖拽整理：逐项 PATCH（移动 parent_id + 同级排序 sort_order），完成后整树刷新
  const dropMut = useMutation({
    mutationFn: async (ops: DropOp[]) => {
      for (const op of ops) {
        await documentsApi.updateMeta(workspaceId, op.id, {
          parent_id: op.parent_id,
          sort_order: op.sort_order,
        })
      }
    },
    onSuccess: () => {
      message.success('已移动')
      invalidate()
    },
    onError: () => message.error('移动失败'),
  })

  /** 打开节点操作菜单（右键与「更多」按钮共用；位置取自触发元素） */
  const openNodeMenu = useCallback((node: DocTreeNode, x: number, y: number) => {
    setMenu({ open: true, x, y, node })
  }, [])

  /** 勾选切换（需求 0199 C4）：不级联（checkStrictly），勾选也不影响点击导航 */
  const toggleChecked = useCallback((id: number) => {
    checkAnchorRef.current = id
    setCheckedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }, [])

  /** Shift+勾选：按展开后的可见顺序取区间（并集，锚点缺失时退化为单点切换） */
  const checkRange = useCallback((id: number, order: number[]) => {
    const anchor = checkAnchorRef.current
    const from = anchor == null ? -1 : order.indexOf(anchor)
    const to = order.indexOf(id)
    if (from < 0 || to < 0) {
      toggleChecked(id)
      return
    }
    const [lo, hi] = from <= to ? [from, to] : [to, from]
    const range = order.slice(lo, hi + 1)
    setCheckedIds(prev => Array.from(new Set([...prev, ...range])))
    checkAnchorRef.current = id
  }, [toggleChecked])

  /** 节点「更多」按钮：桌面悬停显现、触摸端常显；右键菜单在触摸设备不可达，必须有可点入口 */
  const moreButton = useCallback((node: DocTreeNode) => (
    <Button
      type="text"
      size="small"
      className="cn-doc-tree-more"
      icon={<MoreOutlined />}
      aria-label={`更多操作：${node.title}`}
      data-testid={`doc-tree-more-${node.id}`}
      onClick={(e) => {
        e.stopPropagation()
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
        openNodeMenu(node, rect.left, rect.bottom)
      }}
    />
  ), [openNodeMenu])

  /** 节点悬停铅笔（需求 0197 C2）：改名不必先进「更多」或右键菜单 */
  const renameButton = useCallback((node: DocTreeNode) => (
    canEdit ? (
      <Button
        type="text"
        size="small"
        className="cn-doc-tree-rename"
        icon={<EditOutlined />}
        aria-label={`重命名：${node.title}`}
        data-testid={`doc-tree-rename-btn-${node.id}`}
        onClick={(event) => {
          event.stopPropagation()
          titleEdit.start(node)
        }}
      />
    ) : null
  ), [canEdit, titleEdit])

  /** 展开态集合（titleRender 里决定文件夹图标开/合） */
  const expandedSet = useMemo(() => new Set(expandedKeys.map(String)), [expandedKeys])

  /** 树节点渲染：图标 + 标题 + 状态图标 + 置顶标记 + 「更多」按钮（触摸端可达）
   *  文件夹图标随展开态切换（开/合），这样静态状态下无需展开箭头也能看出层级状态，
   *  箭头只在悬停该行时出现（见 index.css `.cn-doc-tree .ant-tree-switcher`）。 */
  const titleRender = useCallback((node: DocTreeNode) => {
    const pinMark = node.pinned ? (
      <PushpinFilled
        aria-label="已置顶"
        data-testid={`doc-tree-pinned-${node.id}`}
        style={{ marginLeft: 6, fontSize: 'var(--cn-text-2xs)', color: 'var(--cn-brand-color)' }}
      />
    ) : null
    if (titleEdit.editingId === node.id) {
      return (
        <span data-testid={`doc-tree-editing-${node.id}`}>
          <DocumentTitleEdit
            value={titleEdit.value}
            onChange={titleEdit.setValue}
            onCommit={titleEdit.commit}
            onCancel={titleEdit.cancel}
            pending={titleEdit.isPending}
            testId="doc-tree-rename-input"
            ariaLabel={`重命名 ${node.title}`}
          />
        </span>
      )
    }
    if (node.is_folder) {
      const FolderIcon = expandedSet.has(String(node.id)) ? FolderOpenOutlined : FolderOutlined
      return (
        <span data-testid={`doc-tree-folder-${node.id}`}>
          <FolderIcon style={{ marginRight: 6, color: 'var(--cn-warning, #faad14)' }} />
          {node.title}
          {pinMark}
          {renameButton(node)}
          {moreButton(node)}
        </span>
      )
    }
    // 状态图标：图标形态区分草稿 / 已发布 / 归档，颜色沿用状态色，避免只靠色点导致色弱用户难以分辨
    const status = STATUS_META[node.status] ?? STATUS_META.draft
    const StatusIcon = status.Icon
    // 格式图标：PDF / 图片 / Excel / PPT 与 Markdown 形状 + 配色都不同（ADR 0025）
    const fmt = formatMeta(node.content_type, node.is_folder)
    const FormatIcon = fmt.Icon
    return (
      <span data-testid={`doc-tree-doc-${node.id}`}>
        <FormatIcon
          aria-label={`格式：${fmt.label}`}
          data-testid={`doc-tree-format-${node.id}`}
          style={{ marginRight: 6, color: fmt.color }}
        />
        {node.title}
        {pinMark}
        {renameButton(node)}
        {moreButton(node)}
        <Tooltip title={`状态：${status.label}`}>
          <StatusIcon
            aria-label={`文档状态：${status.label}`}
            data-testid={`doc-status-${node.id}`}
            style={{ marginLeft: 6, fontSize: 'var(--cn-text-2xs)', color: status.color }}
          />
        </Tooltip>
        {/* 可见性提示：未发布的文档同事看不到，明确告知以免误以为"文档丢了" */}
        {node.visibility === 'private' && (
          <Tooltip title="未发布：仅你与工作区所有者可见">
            <LockOutlined
              aria-label="仅自己可见"
              data-testid={`doc-visibility-${node.id}`}
              style={{ marginLeft: 6, fontSize: 'var(--cn-text-2xs)', color: 'var(--cn-text-secondary, #8c8c8c)' }}
            />
          </Tooltip>
        )}
      </span>
    )
  }, [moreButton, renameButton, expandedSet, titleEdit])

  const treeNodes: DataNode[] = useMemo(() => {
    const toData = (node: DocTreeNode): DataNode => ({
      key: node.id,
      title: titleRender(node),
      children: node.children.length > 0 ? node.children.map(toData) : undefined,
      isLeaf: !node.is_folder,
    })
    const kw = keyword.trim().toLowerCase()
    if (!kw) return treeData.map(toData)
    // 关键词过滤：自身或任一子孙命中则保留该分支
    const filter = (node: DocTreeNode): DocTreeNode | null => {
      const children = node.children.map(filter).filter((c): c is DocTreeNode => c !== null)
      const hit = node.title.toLowerCase().includes(kw)
      if (!hit && children.length === 0) return null
      return { ...node, children }
    }
    return treeData.map(filter).filter((n): n is DocTreeNode => n !== null).map(toData)
  }, [treeData, keyword, titleRender])

  /** 树内批量移动目标（需求 0199 C5）：全部文件夹，排除所选节点及其子孙（防环） */
  const batchMoveTreeData = useMemo(() => {
    if (!batchMoveOpen) return []
    const excluded = new Set<number>()
    for (const id of checkedIds) {
      const node = findNodeById(treeData, id)
      if (node) for (const cid of descendantIds(node)) excluded.add(cid)
    }
    const toOption = (node: DocTreeNode): DataNode & { value: number } => ({
      key: node.id,
      value: node.id,
      title: node.title,
      disabled: excluded.has(node.id),
      children: node.children.filter(c => c.is_folder).map(toOption),
    })
    return [{ value: 0, title: '（根目录）', children: treeData.filter(n => n.is_folder).map(toOption) }]
  }, [batchMoveOpen, checkedIds, treeData])

  /** 移动目标下拉数据：全部文件夹，排除自身及其子孙 */
  const moveTreeData = useMemo(() => {
    if (!dialog || dialog.kind !== 'move') return []
    const excluded = new Set(descendantIds(dialog.node))
    const toOption = (node: DocTreeNode): DataNode & { value: number } => ({
      key: node.id,
      value: node.id,
      title: node.title,
      disabled: excluded.has(node.id),
      children: node.children.filter(c => c.is_folder).map(toOption),
    })
    return [
      { value: 0, title: '（根目录）', children: treeData.filter(n => n.is_folder).map(toOption) },
    ]
  }, [dialog, treeData])

  const confirmDelete = (node: DocTreeNode) => {
    modal.confirm({
      title: node.is_folder ? `删除文件夹「${node.title}」？` : `删除文档「${node.title}」？`,
      content: node.is_folder ? '文件夹内的全部文档与子文件夹将一并删除。' : '文档将移入回收（软删除）。',
      okType: 'danger',
      okText: '删除',
      onOk: () => deleteMut.mutate(node.id),
    })
    setMenu({ open: false, x: 0, y: 0, node: null })
  }

  const menuItems = [
    {
      key: 'create-doc',
      label: '新建子文档',
      icon: <FileAddOutlined />,
      onClick: () => {
        setDialog({ kind: 'create', type: 'doc', parent: menu.node, contentType: DEFAULT_DOC_CREATE_TYPE })
        setInputValue('')
        setMenu({ open: false, x: 0, y: 0, node: null })
      },
    },
    {
      key: 'create-folder',
      label: '新建子文件夹',
      icon: <FolderAddOutlined />,
      onClick: () => {
        setDialog({ kind: 'create', type: 'folder', parent: menu.node, contentType: DEFAULT_DOC_CREATE_TYPE })
        setInputValue('')
        setMenu({ open: false, x: 0, y: 0, node: null })
      },
    },
    { type: 'divider' as const },
    {
      key: menu.node?.pinned ? 'unpin' : 'pin',
      label: menu.node?.pinned ? '取消置顶' : '置顶',
      icon: menu.node?.pinned ? <PushpinFilled /> : <PushpinOutlined rotate={90} />,
      onClick: () => {
        if (menu.node) {
          const mutation = menu.node.pinned ? unpinMut : pinMut
          mutation.mutate(menu.node.id)
        }
        setMenu({ open: false, x: 0, y: 0, node: null })
      },
    },
    {
      key: 'rename',
      label: '重命名',
      icon: <EditOutlined />,
      // 需求 0197：改名改为就地编辑（不再弹窗）；viewer 无写权限时置灰
      disabled: !canEdit,
      onClick: () => {
        if (menu.node) titleEdit.start(menu.node)
        setMenu({ open: false, x: 0, y: 0, node: null })
      },
    },
    {
      key: 'move',
      label: '移动到…',
      icon: <ApartmentOutlined />,
      onClick: () => {
        if (menu.node) {
          setDialog({ kind: 'move', node: menu.node })
          setMoveTarget(menu.node.parent_id)
        }
        setMenu({ open: false, x: 0, y: 0, node: null })
      },
    },
    { type: 'divider' as const },
    {
      key: 'delete',
      label: '删除',
      icon: <DeleteOutlined />,
      danger: true,
      onClick: () => {
        if (menu.node) confirmDelete(menu.node)
      },
    },
  ]

  if (!Number.isFinite(workspaceId)) return null

  return (
    <div
      data-testid="document-tree"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      onKeyDown={event => {
        // F2 就地重命名（需求 0197 C3）：落到最近点击的节点，缺省用当前路由文档
        if (event.key !== 'F2' || !canEdit) return
        const target = focusedId ?? selectedId
        if (target == null) return
        const node = findNodeById(treeData, target)
        if (!node) return
        event.preventDefault()
        titleEdit.start(node)
      }}
    >
      {/* 工具栏：新建 + 过滤 */}
      <div style={{ padding: '6px 8px 4px', display: 'flex', gap: 4 }}>
        <Button
          size="small"
          type="primary"
          icon={<FileAddOutlined />}
          data-testid="doc-tree-new-doc"
          onClick={() => {
            setDialog({ kind: 'create', type: 'doc', parent: null, contentType: DEFAULT_DOC_CREATE_TYPE })
            setInputValue('')
          }}
        >
          文档
        </Button>
        <Button
          size="small"
          icon={<FolderAddOutlined />}
          data-testid="doc-tree-new-folder"
          onClick={() => {
            setDialog({ kind: 'create', type: 'folder', parent: null, contentType: DEFAULT_DOC_CREATE_TYPE })
            setInputValue('')
          }}
        >
          文件夹
        </Button>
        {/* 排序方式（参考 Obsidian）：文件夹恒在前，同级内按所选字段升降序 */}
        <TooltipDropdown
          title={`排序：${describeSort(sort)}`}
          placement="bottomRight"
          menu={{
            selectable: true,
            selectedKeys: [sortToValue(sort)],
            items: DOC_SORT_OPTIONS.map(o => ({ key: o.value, label: o.label })),
            onClick: ({ key }) => setSort(valueToSort(key)),
          }}
        >
          <Button
            size="small"
            type="text"
            icon={<SortAscendingOutlined />}
            aria-label={`排序方式：${describeSort(sort)}`}
            data-testid="doc-tree-sort"
          />
        </TooltipDropdown>
        <Button
          size="small"
          type="text"
          icon={<ReloadOutlined />}
          aria-label="刷新文档树"
          onClick={() => void treeQuery.refetch()}
        />
      </div>
      <div style={{ padding: '0 8px 6px' }}>
        <SearchInput
          placeholder="过滤文档树…"
          value={keyword}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setKeyword(e.target.value)}
          data-testid="doc-tree-filter"
          style={{ width: '100%' }}
        />
      </div>

      {/* 树主体 */}
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 4px' }}>
        {treeQuery.isLoading ? (
          <div style={{ padding: 16, color: 'var(--cn-text-muted)', fontSize: 'var(--cn-text-sm)' }}>加载中…</div>
        ) : items.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="暂无文档"
            style={{ marginTop: 32 }}
          />
        ) : (
          <Tree
            className="cn-doc-tree"
            blockNode
            expandAction="click"
            /* 整行可拖即足够：关掉 antd 默认在每行行首渲染的「六点」拖拽手柄，
               否则行首会多一列装饰性图标，与右侧「更多」按钮形成两侧各有一个按钮的观感 */
            draggable={{ icon: false }}
            onDrop={info => {
              const dragId = Number(info.dragNode.key)
              const targetId = Number(info.node.key)
              // antd dropPosition 为展开列表绝对索引，换算为相对目标的 -1/0/1
              const posParts = String(info.node.pos).split('-')
              const rel = (info.dropPosition - Number(posParts[posParts.length - 1])) as DropRel
              // 多选拖拽（需求 0199 C6）：拖动的是已勾选节点且勾选数 > 1 → 整批移入目标父级
              if (checkedIds.length > 1 && checkedIds.includes(dragId)) {
                const batchOps = planMultiDrag(treeData, checkedIds, targetId, rel)
                if (!batchOps) {
                  message.warning('不能移动到自身或其子孙节点内')
                  return
                }
                dropMut.mutate(batchOps)
                return
              }
              const ops = planDropMove(treeData, dragId, targetId, rel)
              if (!ops || ops.length === 0) {
                if (!ops) message.warning('不能移动到自身或其子孙节点内')
                return
              }
              if (!manualSort) {
                // 非手动排序：只接受「拖进文件夹」这类改父级的意图；
                // 同级换位只改 sort_order，当前按名称/时间排，改了也看不出效果（Obsidian 同此口径）
                const moveOps = ops.filter(op => op.parent_id != null)
                if (moveOps.length === 0) {
                  message.info(`当前按「${describeSort(sort)}」排序，同级顺序不可拖动调整`)
                  return
                }
                dropMut.mutate(moveOps)
                return
              }
              dropMut.mutate(ops)
            }}
            treeData={treeNodes}
            /* 勾选框不级联（需求 0199 C4）：只表达「选中了哪几项」，不下发父子联动 */
            checkable
            checkStrictly
            checkedKeys={{ checked: checkedIds, halfChecked: [] }}
            onCheck={(_keys, info) => {
              const id = Number(info.node.key)
              const shiftKey = Boolean((info.nativeEvent as MouseEvent | undefined)?.shiftKey)
              if (shiftKey) checkRange(id, flattenVisibleIds(treeNodes, expandedSet))
              else toggleChecked(id)
            }}
            expandedKeys={expandedKeys}
            selectedKeys={selectedId != null ? [selectedId] : []}
            onExpand={keys => setExpandedKeys(keys)}
            onSelect={(_keys, info) => {
              const node = info.node as unknown as { key: React.Key; isLeaf?: boolean }
              // F2 的落点（需求 0197 C3）：点过的节点即使是文件夹也记下来
              setFocusedId(Number(node.key))
              // 文件夹由树自身展开/收起；文档导航到编辑页
              if (!node.isLeaf) return
              navigate(`/w/${workspaceId}/documents/${node.key}`)
              onNavigate?.()
            }}
            onRightClick={info => {
              const raw = info.node as unknown as { key: React.Key }
              const node = findNodeById(treeData, Number(raw.key))
              setFocusedId(Number(raw.key))
              setMenu({ open: true, x: info.event.clientX, y: info.event.clientY, node })
            }}
          />
        )}
      </div>

      {/* 树内批量条（需求 0199 C5）：勾选任意节点后出现，移动 / 删除 / 取消 */}
      {checkedIds.length > 0 && (
        <div className="cn-doc-tree-batch" data-testid="doc-tree-batch-bar">
          <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>已选 {checkedIds.length} 项</Text>
          <Space size={4}>
            <Tooltip title="移动所选到…">
              <Button
                size="small"
                icon={<ApartmentOutlined />}
                aria-label="移动所选到…"
                data-testid="doc-tree-batch-move"
                onClick={() => {
                  setBatchMoveTarget(0)
                  setBatchMoveOpen(true)
                }}
              />
            </Tooltip>
            <Tooltip title="删除所选">
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                aria-label="删除所选"
                data-testid="doc-tree-batch-delete"
                loading={batchMut.isPending}
                onClick={() => {
                  modal.confirm({
                    title: `删除选中的 ${checkedIds.length} 项？`,
                    content: '文件夹将连同其中所有文档一起移入回收站。',
                    okText: '删除',
                    okType: 'danger',
                    cancelText: '取消',
                    onOk: () => batchMut.mutate({ action: 'delete', ids: checkedIds }),
                  })
                }}
              />
            </Tooltip>
            <Button
              size="small"
              type="text"
              data-testid="doc-tree-batch-clear"
              onClick={() => {
                setCheckedIds([])
                checkAnchorRef.current = null
              }}
            >
              取消
            </Button>
          </Space>
        </div>
      )}

      {/* 右键菜单：固定定位到点击位置 */}
      {menu.open && (
        <Dropdown
          open
          trigger={[]}
          onOpenChange={o => {
            if (!o) setMenu({ open: false, x: 0, y: 0, node: null })
          }}
          menu={{ items: menuItems }}
        >
          <ContextMenuAnchor x={menu.x} y={menu.y} />
        </Dropdown>
      )}

      {/* 新建弹窗（重命名已改为就地编辑，需求 0197） */}
      <Modal
        title={
          dialog?.kind === 'create' && dialog.type === 'folder'
            ? `在「${dialog.parent?.title ?? '根目录'}」下新建文件夹`
            : `在「${dialog?.kind === 'create' ? dialog.parent?.title ?? '根目录' : '根目录'}」下新建${
              dialog?.kind === 'create' && dialog.contentType === 'scene'
                ? '白板'
                : dialog?.kind === 'create' && dialog.contentType === 'bpmn'
                  ? '流程图'
                  : '文档'
            }`
        }
        open={dialog?.kind === 'create'}
        onCancel={() => {
          setDialog(null)
          setInputValue('')
        }}
        onOk={() => {
          const title = inputValue.trim()
          if (!title || dialog?.kind !== 'create') return
          createMut.mutate({
            title,
            isFolder: dialog.type === 'folder',
            parentId: dialog.parent?.id ?? null,
            contentType: dialog.contentType,
          })
        }}
        okButtonProps={{ disabled: !inputValue.trim(), loading: createMut.isPending }}
        okText="创建"
        cancelText="取消"
        destroyOnHidden
      >
        {dialog?.kind === 'create' && dialog.type !== 'folder' && (
          <div style={{ marginBottom: 12 }}>
            <DocCreateTypePicker
              value={dialog.contentType}
              onChange={next => setDialog({ ...dialog, contentType: next })}
              disabled={createMut.isPending}
            />
          </div>
        )}
        <Input
          placeholder={dialog?.kind === 'create' && dialog.contentType === 'scene'
            ? '白板名称'
            : dialog?.kind === 'create' && dialog.contentType === 'bpmn'
              ? '流程图名称'
              : '标题'}
          value={inputValue}
          onChange={e => setInputValue(e.target.value)}
          onPressEnter={() => {
            const title = inputValue.trim()
            if (!title || dialog?.kind !== 'create') return
            createMut.mutate({
              title,
              isFolder: dialog.type === 'folder',
              parentId: dialog.parent?.id ?? null,
              contentType: dialog.contentType,
            })
          }}
          autoFocus
          data-testid="doc-tree-dialog-input"
        />
      </Modal>

      {/* 树内批量移动弹窗（需求 0199 C5）：目标排除所选节点及其子孙 */}
      <Modal
        title={`移动选中的 ${checkedIds.length} 项到…`}
        open={batchMoveOpen}
        onCancel={() => setBatchMoveOpen(false)}
        onOk={() => batchMut.mutate({ action: 'move', ids: checkedIds, parent_id: batchMoveTarget })}
        confirmLoading={batchMut.isPending}
        okText="移动"
        cancelText="取消"
        destroyOnHidden
      >
        <TreeSelect
          style={{ width: '100%' }}
          treeDefaultExpandAll
          value={batchMoveTarget}
          onChange={(v: number) => setBatchMoveTarget(v)}
          treeData={batchMoveTreeData}
          data-testid="doc-tree-batch-move-target"
        />
      </Modal>

      {/* 移动弹窗：TreeSelect 选目标文件夹（排除自身及子孙） */}
      <Modal
        title={`移动「${dialog?.kind === 'move' ? dialog.node.title : ''}」到…`}
        open={dialog?.kind === 'move'}
        onCancel={() => setDialog(null)}
        onOk={() => {
          if (dialog?.kind === 'move') {
            moveMut.mutate({ id: dialog.node.id, parentId: moveTarget })
          }
        }}
        confirmLoading={moveMut.isPending}
        okText="移动"
        cancelText="取消"
        destroyOnHidden
      >
        <TreeSelect
          style={{ width: '100%' }}
          treeDefaultExpandAll
          value={moveTarget ?? 0}
          onChange={(v: number) => setMoveTarget(v)}
          treeData={moveTreeData}
          data-testid="doc-tree-move-target"
        />
      </Modal>
    </div>
  )
}

/** 按 key 递归查找树节点（planDropMove 内部使用） */
function findByKey(nodes: DocTreeNode[], key: number): DocTreeNode | null {
  return findNodeById(nodes, key)
}
