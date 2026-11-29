/** 设计版本元数据（文案 / 颜色 / 分组类型）.
 *
 * 独立成模块而不是留在 `DesignEditorPage.tsx`：版本抽屉已拆成 lazy chunk
 * （H31 按需弹层必须 lazy），若抽屉反向 import 页面会形成 page ↔ drawer 循环。
 */

import type { DesignVersionItem } from '@/api'

/** 版本来源徽标文案（C4 / D9） */
export const VERSION_TYPE_LABEL: Record<string, string> = {
  manual: '主动保存',
  auto: '检查点',
  refresh: '依赖刷新',
  rollback: '版本恢复',
}

/** 版本来源徽标颜色（与文案同源，避免两处口径漂移） */
export const VERSION_TYPE_COLOR: Record<string, string> = {
  manual: 'blue',
  auto: 'default',
  refresh: 'cyan',
  rollback: 'orange',
}

/** 连续自动版本分组（C4）：段内仍可逐条展开 */
export interface VersionGroup {
  key: string
  items: DesignVersionItem[]
}

/** 把版本列表按「连续 auto 段」折叠为分组（纯函数，便于单测） */
export function groupVersions(versions: DesignVersionItem[]): VersionGroup[] {
  const groups: VersionGroup[] = []
  for (const version of versions) {
    const last = groups[groups.length - 1]
    if (version.change_type === 'auto' && last && last.items[0].change_type === 'auto') {
      last.items.push(version)
    } else {
      groups.push({ key: `v-${version.version_number}`, items: [version] })
    }
  }
  return groups
}
