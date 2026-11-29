/** 设计版本历史抽屉（按需 chunk）.
 *
 * 为什么是独立文件 + `React.lazy`：版本历史是「点了才出现」的抽屉，按 H31 必须 lazy 到
 * 按需 chunk；它同时带着差异视图 / 版本对比选择器等只在抽屉里用到的代码，留在
 * `DesignEditorPage` 会让编辑器首屏 chunk 超预算（实测占该 chunk gzip 约 1.26 KiB）。
 *
 * 数据边界：列表与「回看详情 / 差异」查询都在本组件内，只有「恢复此版本」要回写编辑器
 * （内容 + 基准版本），因此以 `onRestored` 回调交回页面处理。
 */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Button, Drawer, Empty, Popconfirm, Select, Skeleton, Space, Tag, Typography,
} from 'antd'
import { RollbackOutlined } from '@ant-design/icons'
import { designsApi } from '@/api'
import type { DesignDetail, DesignVersionItem } from '@/api'
import { formatDateTime } from '@/utils/datetime'
import DocumentDiffView from '@/components/DiffView/DocumentDiffView'
import {
  groupVersions, VERSION_TYPE_COLOR, VERSION_TYPE_LABEL, type VersionGroup,
} from './designVersionMeta'

const { Text } = Typography

export interface DesignVersionDrawerProps {
  wid: string
  designId: string
  open: boolean
  isViewer: boolean
  versions: DesignVersionItem[]
  onClose: () => void
  /** 恢复成功：把内容与新的基准版本号交回编辑器 */
  onRestored: (detail: DesignDetail) => void
  /** 恢复失败 / 成功提示由页面统一处理（保持 message 单点） */
  onRestoreError: (error: unknown) => void
  onRestoreSuccess: (versionNumber: number, newVersion: number) => void
}

export default function DesignVersionDrawer({
  wid, designId, open, isViewer, versions, onClose,
  onRestored, onRestoreError, onRestoreSuccess,
}: DesignVersionDrawerProps) {
  const [viewingVersion, setViewingVersion] = useState<DesignVersionItem | null>(null)
  const [expandedAutoGroups, setExpandedAutoGroups] = useState<Record<string, boolean>>({})
  const [diffBase, setDiffBase] = useState(1)
  const [diffHead, setDiffHead] = useState(1)

  const { data: viewingDetail, isLoading: viewingLoading } = useQuery({
    queryKey: ['designs', wid, designId, 'versions', viewingVersion?.version_number],
    queryFn: () => designsApi.getVersion(wid, designId, viewingVersion!.version_number),
    enabled: viewingVersion != null,
  })
  const { data: versionDiff, isLoading: diffLoading } = useQuery({
    queryKey: ['designs', wid, designId, 'diff', diffBase, diffHead],
    queryFn: () => designsApi.getDiff(wid, designId, diffBase, diffHead),
    enabled: open && viewingVersion != null,
  })

  const versionGroups = useMemo<VersionGroup[]>(() => groupVersions(versions), [versions])
  const versionOptions = versions.map(version => ({
    value: version.version_number,
    label: `v${version.version_number}（${VERSION_TYPE_LABEL[version.change_type] ?? version.change_type}）`,
  }))

  const toggleAutoGroup = (key: string) => {
    setExpandedAutoGroups(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const openVersion = (version: DesignVersionItem) => {
    setViewingVersion(version)
    setDiffHead(version.version_number)
    setDiffBase(Math.max(1, version.version_number - 1))
  }

  const close = () => {
    setViewingVersion(null)
    onClose()
  }

  /** 恢复：确认后以该版原文重编译保存为新版本（viewer 不可用） */
  const restore = async () => {
    if (viewingVersion == null) return
    const from = viewingVersion.version_number
    try {
      const restored = await designsApi.restoreVersion(wid, designId, from)
      onRestoreSuccess(from, restored.version_number)
      setViewingVersion(null)
      onRestored(restored)
      onClose()
    } catch (error) {
      onRestoreError(error)
    }
  }

  /** 版本行：类型徽标 + 备注 + 时间（C4） */
  const renderVersionRow = (version: DesignVersionItem) => (
    <Button
      key={version.id}
      type="text"
      block
      className="cn-dsl-version-row"
      aria-label={`回看版本 ${version.version_number}`}
      onClick={() => openVersion(version)}
    >
      <Tag style={{ marginInlineEnd: 8 }}>v{version.version_number}</Tag>
      <Tag
        color={VERSION_TYPE_COLOR[version.change_type] ?? 'default'}
        className={`cn-dsl-version-type cn-dsl-version-type--${version.change_type}`}
      >
        {VERSION_TYPE_LABEL[version.change_type] ?? version.change_type}
      </Tag>
      <span className="cn-dsl-version-text">
        {version.comment ? version.comment : '未填写变更说明'}
      </span>
      <Text type="secondary" className="cn-dsl-version-time">
        {formatDateTime(version.created_at)}
      </Text>
    </Button>
  )

  return (
    <Drawer
      title={viewingVersion
        ? `版本回看：v${viewingVersion.version_number}`
        : `版本历史（${versions.length}）`}
      open={open}
      size={460}
      onClose={close}
      footer={viewingVersion != null && !isViewer ? (
        <Space>
          <Popconfirm
            title={`以 v${viewingVersion.version_number} 原文重新编译并保存为新版本？`}
            onConfirm={restore}
          >
            <Button type="primary" danger icon={<RollbackOutlined />}>
              恢复此版本
            </Button>
          </Popconfirm>
          <Button onClick={() => setViewingVersion(null)}>返回列表</Button>
        </Space>
      ) : null}
    >
      {viewingVersion == null ? (
        versions.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无版本" />
        ) : (
          <div className="cn-dsl-version-list">
            {versionGroups.map(group => {
              const first = group.items[0]
              if (first.change_type !== 'auto') return renderVersionRow(first)
              const expanded = !!expandedAutoGroups[group.key]
              const numbers = group.items.map(item => item.version_number)
              return (
                <div key={group.key} className="cn-dsl-version-group">
                  <Button
                    type="text"
                    block
                    className="cn-dsl-version-row cn-dsl-version-row--auto"
                    aria-expanded={expanded}
                    data-testid={`design-auto-group-${group.key}`}
                    onClick={() => toggleAutoGroup(group.key)}
                  >
                    <Tag color="default" style={{ marginInlineEnd: 8 }}>
                      {group.items.length} 个检查点
                    </Tag>
                    <span className="cn-dsl-version-text">
                      v{Math.min(...numbers)} – v{Math.max(...numbers)}
                    </span>
                    <Text type="secondary" className="cn-dsl-version-time">
                      {expanded ? '收起' : '展开'}
                    </Text>
                  </Button>
                  {expanded && group.items.map(renderVersionRow)}
                </div>
              )
            })}
          </div>
        )
      ) : (
        <>
          <Space size={8} wrap style={{ marginBottom: 8 }}>
            <Tag>第 {viewingVersion.version_number} 版</Tag>
            <Tag
              color={VERSION_TYPE_COLOR[viewingVersion.change_type] ?? 'default'}
              className={`cn-dsl-version-type cn-dsl-version-type--${viewingVersion.change_type}`}
            >
              {VERSION_TYPE_LABEL[viewingVersion.change_type] ?? viewingVersion.change_type}
            </Tag>
            <Text type="secondary">
              {formatDateTime(viewingDetail?.created_at ?? viewingVersion.created_at)}
            </Text>
          </Space>
          {viewingDetail?.comment && <Text type="secondary">备注：{viewingDetail.comment}</Text>}
          {viewingDetail && viewingDetail.dependencies.length > 0 && (
            <div style={{ marginBottom: 8 }}>
              <Text type="secondary">依赖快照：</Text>
              <Space size={4} wrap>
                {viewingDetail.dependencies.map(dep => (
                  <Tag key={dep.file_key}>{dep.file_key}@v{dep.version_number}</Tag>
                ))}
              </Space>
            </div>
          )}
          {/* 版本 DIFF（C6）：默认本版 vs 上一版，可任选两版；摘要先于文本差异 */}
          <div className="cn-dsl-diff-controls">
            <Select
              size="small"
              value={diffBase}
              options={versionOptions}
              aria-label="对比基准版本"
              data-testid="design-diff-base"
              onChange={setDiffBase}
            />
            <Text type="secondary">→</Text>
            <Select
              size="small"
              value={diffHead}
              options={versionOptions}
              aria-label="对比目标版本"
              data-testid="design-diff-head"
              onChange={setDiffHead}
            />
          </div>
          {versionDiff && (
            <div className="cn-dsl-diff-summary" data-testid="design-version-diff-summary">
              {versionDiff.summary.available ? (
                <Space direction="vertical" size={2}>
                  <Text data-testid="design-diff-params">
                    参数 +{versionDiff.summary.params.added.length}
                    {' / -'}{versionDiff.summary.params.removed.length}
                    {' / ~'}{versionDiff.summary.params.changed.length}
                    {versionDiff.summary.params.changed.length > 0
                      && `（${versionDiff.summary.params.changed.map(item => item.name).join('、')}）`}
                  </Text>
                  <Text>
                    节点 {versionDiff.summary.nodes.base} → {versionDiff.summary.nodes.head}
                  </Text>
                  <Text>
                    顶层装配 +{versionDiff.summary.assemblies.added.length}
                    {' / -'}{versionDiff.summary.assemblies.removed.length}
                  </Text>
                </Space>
              ) : (
                <Text type="secondary">该版本缺少结构快照，仅显示文本差异</Text>
              )}
            </div>
          )}
          {diffLoading ? (
            <Skeleton active paragraph={{ rows: 4 }} />
          ) : (
            <DocumentDiffView
              diff={versionDiff?.diff ?? ''}
              baseLabel={`v${diffBase}`}
              headLabel={`v${diffHead}`}
            />
          )}
          {viewingLoading ? (
            <Skeleton active />
          ) : (
            <pre data-testid="design-version-content" className="cn-dsl-version-pre">
              {viewingDetail?.content ?? ''}
            </pre>
          )}
        </>
      )}
    </Drawer>
  )
}
