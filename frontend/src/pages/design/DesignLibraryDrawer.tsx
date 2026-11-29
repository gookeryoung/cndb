/** 设计「复用模块引用」抽屉（按需 chunk）.
 *
 * 与版本历史抽屉同理（H31 按需弹层必须 lazy）：只在点工具栏「复用模块引用」时渲染，
 * 列表数据也只在打开时才拉取（`enabled: open`），因此整块下沉到按需 chunk，
 * 不再计入编辑器首屏 chunk。
 */

import { useQuery } from '@tanstack/react-query'
import { Button, Drawer, Empty, Skeleton, Space, Tag, Typography } from 'antd'
import { ArrowUpOutlined } from '@ant-design/icons'
import { designsApi } from '@/api'
import { LIBRARY_VISIBILITY_META } from './libraryVisibility'

const { Text } = Typography

export interface DesignLibraryDrawerProps {
  wid: string
  designId: string
  open: boolean
  isViewer: boolean
  /** 升级按钮的 loading 态由页面的保存 mutation 决定 */
  saving: boolean
  onClose: () => void
  /** 点「升级」：把正文里锁定的旧版本改写到最新版本并保存（ADR 0118 P1） */
  onUpgrade: (moduleKey: string, versionNumber: number, latestVersion: number) => void
}

export default function DesignLibraryDrawer({
  wid, designId, open, isViewer, saving, onClose, onUpgrade,
}: DesignLibraryDrawerProps) {
  const { data: libraryRefs = [], isLoading } = useQuery({
    queryKey: ['designs', wid, designId, 'dependencies'],
    queryFn: () => designsApi.dependencies(wid, designId),
    enabled: !!wid && !!designId && open,
    select: data => data.library_items,
  })

  return (
    <Drawer title="复用模块引用" open={open} size={420} onClose={onClose}>
      {isLoading ? (
        <Skeleton active />
      ) : libraryRefs.length === 0 ? (
        <Empty description="当前设计未引用复用模块" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          {libraryRefs.map(item => (
            <div
              key={item.module_id}
              data-testid={`design-library-ref-${item.module_id}`}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
                border: '1px solid var(--cn-border-color, #f0f0f0)', borderRadius: 8,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>
                  <Text strong>{item.name}</Text>
                  <Tag variant="filled" style={{ marginLeft: 6 }}>v{item.version_number}</Tag>
                  <Tag variant="filled" color={LIBRARY_VISIBILITY_META[item.visibility]?.color ?? 'default'}>
                    {LIBRARY_VISIBILITY_META[item.visibility]?.text ?? '私有'}
                  </Tag>
                  {item.is_archived && <Tag variant="filled" color="red">已归档</Tag>}
                </div>
                <Text type="secondary" code>{item.module_key}</Text>
                {item.has_update && (
                  <Text type="secondary"> · 最新 v{item.latest_version}</Text>
                )}
              </div>
              {!isViewer && item.has_update && (
                <Button
                  size="small"
                  icon={<ArrowUpOutlined />}
                  data-testid={`design-library-upgrade-${item.module_id}`}
                  loading={saving}
                  onClick={() => onUpgrade(item.module_key, item.version_number, item.latest_version)}
                >
                  升级
                </Button>
              )}
            </div>
          ))}
        </Space>
      )}
    </Drawer>
  )
}
