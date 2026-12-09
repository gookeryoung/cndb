/** 思维导图结构化编辑面板（ADR 0243 P1 / P2）—— 右侧树，改的是正文里的缩进文本.
 *
 * 设计口径（与 ADR 0243 一致）：
 * - **正文是唯一真相（I1）**：面板不持有树状态，每次都从 `content` 现算；
 *   任何操作都回调 `onChange(newContent)`，由编辑器写回受控 state。
 * - **单一入口（D7）**：面板不自己拼文本，所有操作经 `applyMindmapEdit`。
 * - **解析失败只读（I3）**：`parseMindmapTree` 返回 null 时展示提示，禁用全部操作。
 *
 * 操作入口：行内改名（双击 / Enter）、增子节点、增同级、删除、上移层级、下移层级、
 * 拖拽改父级（P2）。根节点不可删、不可增同级（Mermaid 只允许一个根）。
 */

import { useCallback, useMemo, useState } from 'react'
import { App as AntApp, Button, Empty, Input, Select, Space, Tooltip, Typography } from 'antd'
import {
  CloseOutlined,
  DragOutlined,
  NodeCollapseOutlined,
  NodeExpandOutlined,
  PlusOutlined,
  PlusSquareOutlined,
} from '@ant-design/icons'

import {
  applyMindmapEdit,
  applyMindmapKindContent,
  applyMindmapThemeContent,
  locateMindmapFence,
  parseMindmapTree,
} from './mindmapTree'
import { MINDMAP_KIND_LABELS, resolveMindmapKind, type MindmapDir, type MindmapKind } from './mindmapLayout'
import {
  MINDMAP_THEMES,
  MINDMAP_THEME_LABELS,
  resolveMindmapTheme,
  type MindmapThemeId,
} from './mindmapTheme'
import './MindmapPanel.css'
import type { MindNode, MindmapEdit } from './mindmapTree'

const { Text } = Typography

export interface MindmapPanelProps {
  /** 当前正文（唯一真相） */
  content: string
  /** 写回新正文；`changed=false` 时不会调用 */
  onChange: (next: string) => void
  /** 只读（查看模式 / 无编辑权限） */
  readOnly?: boolean
  /** 面板宽度（拖拽由编辑器侧控制，这里只消费） */
  width?: number
  className?: string
}

export default function MindmapPanel({ content, onChange, readOnly, width, className }: MindmapPanelProps) {
  const { message } = AntApp.useApp()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropId, setDropId] = useState<string | null>(null)

  const fence = useMemo(() => locateMindmapFence(content), [content])
  const tree = useMemo(() => (fence ? parseMindmapTree(fence.code) : null), [fence])

  /** 唯一写入口：面板不拼文本（D7）。no-op 时不触发 onChange，避免产生空版本 */
  const run = useCallback(
    (edit: MindmapEdit) => {
      const result = applyMindmapEdit(content, edit)
      if (!result.changed) {
        // 解析失败 / 操作非法：提示但不改正文（I3）
        message.warning('这一步没有产生改动（结构不支持或已是最新）')
        return
      }
      onChange(result.value)
    },
    [content, onChange, message],
  )

  /** 当前画法（指令行解析，I2 唯一入口） */
  const style = useMemo(() => resolveMindmapKind(fence?.code ?? ''), [fence])

  /** 切类别（D7）：独立入口，不走 `MindmapEdit`（那不是节点操作） */
  const changeKind = useCallback(
    (next: MindmapKind, dir: MindmapDir | null = null) => {
      const result = applyMindmapKindContent(content, next, dir)
      if (!result.changed) return
      onChange(result.value)
    },
    [content, onChange],
  )

  /** 当前样式（`%% cndb:theme=` 解析，ADR 0258 I3 唯一入口） */
  const theme = useMemo(() => resolveMindmapTheme(fence?.code ?? ''), [fence])

  /** 切样式（ADR 0258 D6）：独立入口，只改样式行，结构行逐字节不动（I5） */
  const changeTheme = useCallback(
    (next: MindmapThemeId) => {
      const result = applyMindmapThemeContent(content, next)
      if (!result.changed) return
      onChange(result.value)
    },
    [content, onChange],
  )

  const startEdit = (node: MindNode) => {
    if (readOnly) return
    setEditingId(node.id)
    setDraft(node.text)
  }

  const commitEdit = (node: MindNode) => {
    if (editingId !== node.id) return
    setEditingId(null)
    const next = draft.trim()
    if (next === node.text) return
    run({ kind: 'set-text', id: node.id, text: next })
  }

  if (!fence) return null

  if (!tree) {
    return (
      <div className="cn-mindmap-panel" style={width ? { width } : undefined} data-testid="mindmap-panel">
        <div className="cn-mindmap-head">
          <Text strong>思维导图</Text>
        </div>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="当前思维导图结构无法解析（例如存在多个根节点或缩进不规整），已切换为只读，避免误改正文。"
          data-testid="mindmap-panel-invalid"
        />
      </div>
    )
  }

  const renderRow = (node: MindNode, index: number) => {
    const isRoot = node.id === '0'
    const isEditing = editingId === node.id
    const isDropTarget = dropId === node.id && dragId !== node.id
    return (
      <div key={node.id} className="cn-mindmap-node-wrap">
        <div
          className={`cn-mindmap-row${isDropTarget ? ' is-drop' : ''}${dragId === node.id ? ' is-dragging' : ''}`}
          style={{ paddingLeft: `calc(var(--cn-space-md) * ${index + 1})` }}
          data-testid={`mindmap-node-${node.id}`}
          draggable={!readOnly}
          onDragStart={() => setDragId(node.id)}
          onDragEnd={() => { setDragId(null); setDropId(null) }}
          onDragOver={e => {
            if (readOnly || !dragId || dragId === node.id) return
            e.preventDefault()
            setDropId(node.id)
          }}
          onDragLeave={() => setDropId(cur => (cur === node.id ? null : cur))}
          onDrop={e => {
            e.preventDefault()
            const source = dragId
            setDragId(null)
            setDropId(null)
            if (source && source !== node.id) run({ kind: 'move', id: source, targetId: node.id })
          }}
        >
          <span className="cn-mindmap-drag" aria-hidden>{readOnly ? null : <DragOutlined />}</span>
          {isEditing ? (
            <Input
              size="small"
              value={draft}
              autoFocus
              data-testid={`mindmap-input-${node.id}`}
              onChange={e => setDraft(e.target.value)}
              onPressEnter={() => commitEdit(node)}
              onBlur={() => commitEdit(node)}
              onKeyDown={e => { if (e.key === 'Escape') setEditingId(null) }}
            />
          ) : (
            <span
              className="cn-mindmap-text"
              role="button"
              tabIndex={readOnly ? -1 : 0}
              data-testid={`mindmap-text-${node.id}`}
              onDoubleClick={() => startEdit(node)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === 'F2') startEdit(node)
                if (e.key === 'Tab' && !readOnly) {
                  e.preventDefault()
                  run({ kind: e.shiftKey ? 'outdent' : 'indent', id: node.id })
                }
              }}
            >
              {node.text || <Text type="secondary">（空节点）</Text>}
            </span>
          )}
          {!readOnly && (
            <Space size={0} className="cn-mindmap-actions">
              <Tooltip title="添加子节点">
                <Button
                  type="text"
                  size="small"
                  icon={<PlusSquareOutlined />}
                  aria-label="添加子节点"
                  data-testid={`mindmap-add-child-${node.id}`}
                  onClick={() => run({ kind: 'add-child', id: node.id })}
                />
              </Tooltip>
              {!isRoot && (
                <Tooltip title="添加同级节点">
                  <Button
                    type="text"
                    size="small"
                    icon={<PlusOutlined />}
                    aria-label="添加同级节点"
                    data-testid={`mindmap-add-sibling-${node.id}`}
                    onClick={() => run({ kind: 'add-sibling', id: node.id })}
                  />
                </Tooltip>
              )}
              <Tooltip title="升级（减少一层缩进）">
                <Button
                  type="text"
                  size="small"
                  icon={<NodeCollapseOutlined />}
                  aria-label="升级层级"
                  data-testid={`mindmap-outdent-${node.id}`}
                  onClick={() => run({ kind: 'outdent', id: node.id })}
                />
              </Tooltip>
              <Tooltip title="降级（成为上一个兄弟的子节点）">
                <Button
                  type="text"
                  size="small"
                  icon={<NodeExpandOutlined />}
                  aria-label="降级层级"
                  data-testid={`mindmap-indent-${node.id}`}
                  onClick={() => run({ kind: 'indent', id: node.id })}
                />
              </Tooltip>
              {!isRoot && (
                <Tooltip title="删除该节点及其子节点">
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<CloseOutlined />}
                    aria-label="删除节点"
                    data-testid={`mindmap-remove-${node.id}`}
                    onClick={() => run({ kind: 'remove', id: node.id })}
                  />
                </Tooltip>
              )}
            </Space>
          )}
        </div>
        {node.children.map((child, i) => renderRow(child, i))}
      </div>
    )
  }

  return (
    <div
      className={`cn-mindmap-panel${className ? ` ${className}` : ''}`}
      style={width ? { width } : undefined}
      data-testid="mindmap-panel"
    >
      <div className="cn-mindmap-head">
        <Text strong>思维导图</Text>
        <Space size={4} wrap>
          <Select<MindmapKind>
            size="small"
            value={style.kind}
            disabled={readOnly}
            data-testid="mindmap-kind-select"
            style={{ width: 128 }}
            onChange={value => changeKind(value, value === 'logic' ? 'lr' : null)}
            options={(Object.keys(MINDMAP_KIND_LABELS) as MindmapKind[]).map(kind => ({
              value: kind,
              label: MINDMAP_KIND_LABELS[kind],
            }))}
          />
          {style.kind === 'logic' && (
            <Select<MindmapDir>
              size="small"
              value={style.dir ?? 'lr'}
              disabled={readOnly}
              data-testid="mindmap-dir-select"
              style={{ width: 88 }}
              onChange={dir => changeKind('logic', dir)}
              options={[
                { value: 'lr', label: '从左到右' },
                { value: 'td', label: '从上到下' },
                { value: 'rl', label: '从右到左' },
                { value: 'bu', label: '从下到上' },
              ]}
            />
          )}
          {/* 样式与结构正交（ADR 0258 C1 / D1）：换样式只改涂装，不重排 */}
          <Select<MindmapThemeId>
            size="small"
            value={theme}
            disabled={readOnly}
            data-testid="mindmap-theme-select"
            style={{ width: 116 }}
            onChange={changeTheme}
            options={MINDMAP_THEMES.map(id => ({ value: id, label: MINDMAP_THEME_LABELS[id] }))}
          />
        </Space>
        <Text type="secondary" className="cn-mindmap-hint">
          双击改名 · 拖拽改父级 · Tab 调层级
        </Text>
      </div>
      <div className="cn-mindmap-body" data-testid="mindmap-tree">
        {renderRow(tree, 0)}
      </div>
      {readOnly && (
        <Text type="secondary" className="cn-mindmap-readonly" data-testid="mindmap-readonly">
          当前为只读（查看模式或无编辑权限）
        </Text>
      )}
    </div>
  )
}
