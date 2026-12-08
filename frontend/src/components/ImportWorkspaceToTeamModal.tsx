/** 「迁入工作区」弹窗（ADR 0239 P1）—— 团队侧把**既有工作区**收进本团队.
 *
 * 口径（与后端 `services/team_import.py` 一致，前端只展示、不推导判定）：
 * - 候选只回「本人为 owner 且不属于本团队」的工作区（C3）；
 * - 选中后调 `importPreview` 预检：模块是否被团队策略拦住（I4，非空即禁止执行）、
 *   迁入后团队成员（非工作区成员）能看到什么（C7 / I2，**必须展示**，不能让人以为只是归档）；
 * - 迁入只改归属，不动成员 / 可见性 / 数据（I1）——文案要写清这一点。
 *
 * 入口可以多处（团队页头部 / 工作区分区页头 / 分区空态），实现只有这一份（C2）。
 */

import { useEffect, useState } from 'react'
import { Alert, Empty, Input, Modal, Space, Spin, Tag, Typography } from 'antd'
import { SwapOutlined } from '@ant-design/icons'

import { teamApi } from '@/api'
import type { TeamImportCandidate, TeamImportPreview } from '@/api'

const { Text } = Typography

const MODULE_LABEL: Record<string, string> = {
  tables: '数据表',
  documents: '文档',
}

export interface ImportWorkspaceToTeamModalProps {
  open: boolean
  teamId: number | string
  teamName: string
  onCancel: () => void
  /** 迁入成功（父级负责失效 query 与 toast） */
  onImported: (name: string) => void
  onError: (err: unknown) => void
}

export default function ImportWorkspaceToTeamModal({
  open, teamId, teamName, onCancel, onImported, onError,
}: ImportWorkspaceToTeamModalProps) {
  const [keyword, setKeyword] = useState('')
  const [candidates, setCandidates] = useState<TeamImportCandidate[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<number | string | null>(null)
  const [preview, setPreview] = useState<TeamImportPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const reset = () => {
    setKeyword('')
    setCandidates([])
    setSelectedId(null)
    setPreview(null)
    setLoading(false)
    setPreviewLoading(false)
    setSubmitting(false)
  }

  // 打开即拉候选（每次打开都重新取：避免展示已被迁走 / 已改归属的旧列表）
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    teamApi.importCandidates(teamId)
      .then(rows => { if (!cancelled) setCandidates(rows) })
      .catch(err => { if (!cancelled) onError(err) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, teamId, onError])

  const search = async (q: string) => {
    setKeyword(q)
    setLoading(true)
    try {
      setCandidates(await teamApi.importCandidates(teamId, q.trim()))
    } catch (err) {
      onError(err)
    } finally {
      setLoading(false)
    }
  }

  const select = async (candidate: TeamImportCandidate) => {
    setSelectedId(candidate.id)
    setPreview(null)
    setPreviewLoading(true)
    try {
      setPreview(await teamApi.importPreview(teamId, candidate.id))
    } catch (err) {
      onError(err)
      setSelectedId(null)
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleSubmit = async () => {
    if (!preview || preview.modules_blocked.length > 0) return
    setSubmitting(true)
    try {
      const result = await teamApi.importWorkspace(teamId, preview.workspace.id)
      reset()
      onImported(result.workspace.name)
    } catch (err) {
      onError(err)
    } finally {
      setSubmitting(false)
    }
  }

  const blocked = preview?.modules_blocked ?? []

  return (
    <Modal
      title={`迁入工作区到「${teamName}」`}
      open={open}
      onCancel={() => { reset(); onCancel() }}
      onOk={handleSubmit}
      confirmLoading={submitting}
      okText="迁入"
      okButtonProps={{ disabled: !preview || blocked.length > 0, icon: <SwapOutlined />, "data-testid": "team-import-submit" } as never}
      cancelText="取消"
      destroyOnHidden
      width={640}
      data-testid="team-import-workspace-modal"
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        title="迁入只改变工作区的团队归属"
        description="工作区的数据表、文档、版本、附件、成员与可见性都不变；只要求你既是该工作区的所有者，又是本团队的所有者或管理员。"
      />

      <Input.Search
        allowClear
        placeholder="按名称搜索我的工作区"
        value={keyword}
        onChange={e => setKeyword(e.target.value)}
        onSearch={v => { void search(v) }}
        style={{ marginBottom: 12 }}
        data-testid="team-import-search"
      />

      {loading ? (
        <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
      ) : candidates.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={keyword ? '没有匹配的工作区' : '没有可迁入的工作区（需是你拥有的、且不在本团队）'}
          data-testid="team-import-empty"
        />
      ) : (
        <div className="cn-team-import-list" role="listbox" data-testid="team-import-candidates">
          {candidates.map(item => (
            <div
              key={item.id}
              role="option"
              aria-selected={selectedId === item.id}
              tabIndex={0}
              className={`cn-team-import-row${selectedId === item.id ? ' is-selected' : ''}`}
              onClick={() => { void select(item) }}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void select(item) } }}
              data-testid={`team-import-candidate-${item.id}`}
            >
              <Space orientation="vertical" size={2} style={{ minWidth: 0 }}>
                <Text strong>{item.name}</Text>
                <Space size={6} wrap>
                  {item.team
                    ? <Tag color="blue">来自团队「{item.team.name}」</Tag>
                    : <Tag>个人工作区</Tag>}
                  {item.modules.map(m => <Tag key={m}>{MODULE_LABEL[m] ?? m}</Tag>)}
                  <Text type="secondary" style={{ fontSize: 'var(--cn-text-xs)' }}>{item.member_count} 名成员</Text>
                </Space>
              </Space>
            </div>
          ))}
        </div>
      )}

      {previewLoading && (
        <div style={{ padding: 12, textAlign: 'center' }} data-testid="team-import-preview-loading">
          <Spin size="small" /> <Text type="secondary">正在检查迁入影响…</Text>
        </div>
      )}

      {preview && !previewLoading && (
        <div className="cn-team-import-preview" data-testid="team-import-preview">
          <Text strong>迁入影响</Text>
          {blocked.length > 0 && (
            <Alert
              type="error"
              showIcon
              style={{ marginTop: 8 }}
              title="该工作区启用了本团队策略不允许的模块"
              description={`被拦模块：${blocked.map(m => MODULE_LABEL[m] ?? m).join('、')}。请先在「团队设置 → 策略」放开这些模块，或关闭该工作区的对应模块后再试（迁入不会自动裁剪模块）。`}
              data-testid="team-import-blocked"
            />
          )}
          {preview.warnings.length > 0 && (
            <div className="cn-team-import-warnings" data-testid="team-import-warnings" style={{ marginTop: 8 }}>
              {preview.warnings.map(w => (
                <div key={w} style={{ fontSize: 'var(--cn-text-sm)', color: 'var(--cn-text-secondary)' }}>• {w}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
