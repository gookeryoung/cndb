/** 设计版本分组与元数据测试（ADR 0103 C4；0195 后版本抽屉拆为按需 chunk）.
 *
 * `groupVersions` 是纯函数：把版本列表按「连续 auto 段」折叠成分组，
 * 段内仍可逐条展开。折叠规则一旦错，版本历史会出现「自动小版本把手动版本吞掉」。
 */

import { describe, expect, it } from 'vitest'
import { groupVersions, VERSION_TYPE_COLOR, VERSION_TYPE_LABEL } from './designVersionMeta'
import type { DesignVersionItem } from '@/api'

/** 构造版本项（只填分组会用到的字段） */
function version(versionNumber: number, changeType: string): DesignVersionItem {
  return {
    id: versionNumber,
    version_number: versionNumber,
    change_type: changeType,
    comment: '',
    created_at: '2026-01-01T00:00:00Z',
  } as unknown as DesignVersionItem
}

describe('groupVersions：连续 auto 段折叠', () => {
  it('空列表返回空分组', () => {
    expect(groupVersions([])).toEqual([])
  })

  it('全部手动版本各成一组', () => {
    const groups = groupVersions([version(3, 'manual'), version(2, 'manual'), version(1, 'manual')])
    expect(groups.map(g => g.items.length)).toEqual([1, 1, 1])
    expect(groups.map(g => g.key)).toEqual(['v-3', 'v-2', 'v-1'])
  })

  it('连续 auto 版本折叠为一组，组键取段首版本号', () => {
    const groups = groupVersions([
      version(5, 'auto'),
      version(4, 'auto'),
      version(3, 'auto'),
      version(2, 'manual'),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0].key).toBe('v-5')
    expect(groups[0].items.map(v => v.version_number)).toEqual([5, 4, 3])
    expect(groups[1].items.map(v => v.version_number)).toEqual([2])
  })

  it('被手动 / 刷新版本隔断的 auto 段不合并', () => {
    const groups = groupVersions([
      version(6, 'auto'),
      version(5, 'refresh'),
      version(4, 'auto'),
    ])
    expect(groups.map(g => g.items.length)).toEqual([1, 1, 1])
  })

  it('rollback 与 auto 相邻时不合并（只有 auto 才折叠）', () => {
    const groups = groupVersions([version(3, 'auto'), version(2, 'rollback')])
    expect(groups.map(g => g.items.length)).toEqual([1, 1])
  })
})

describe('版本来源文案与颜色', () => {
  it('四种来源都有文案与颜色（新增类型漏配会被这里拦住）', () => {
    for (const key of ['manual', 'auto', 'refresh', 'rollback']) {
      expect(VERSION_TYPE_LABEL[key]).toBeTruthy()
      expect(VERSION_TYPE_COLOR[key]).toBeTruthy()
    }
  })
})
