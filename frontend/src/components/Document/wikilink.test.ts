import { describe, expect, it } from 'vitest'
import { buildWikilinkOptions } from './wikilink'

const targets = [
  { id: 1, title: '销售管理总览' },
  { id: 2, title: '销售运营手册', is_folder: true },
  { id: 3, title: '销售团队季度复盘' },
  { id: 4, title: '客户流失预警与召回' },
  { id: 5, title: '销售管理总览' },
  { id: 6, title: '' },
]

describe('buildWikilinkOptions', () => {
  it('排除文件夹与空标题，并按标题去重', () => {
    const options = buildWikilinkOptions(targets, '')
    expect(options.map(o => o.label)).not.toContain('销售运营手册')
    expect(options.filter(o => o.label === '销售管理总览')).toHaveLength(1)
    expect(options.every(o => o.apply === `[[${o.label}]]`)).toBe(true)
  })

  it('前缀匹配优先，其余按中文标题排序', () => {
    const options = buildWikilinkOptions(targets, '销售')
    expect(options[0].label).toBe('销售管理总览')
    expect(options[1].label).toBe('销售团队季度复盘')
    expect(options[2].label).toBe('客户流失预警与召回')
  })

  it('大小写 / 前后空格不影响前缀优先', () => {
    const options = buildWikilinkOptions([{ id: 1, title: 'Alpha' }, { id: 2, title: 'beta' }], ' AL ')
    expect(options[0].label).toBe('Alpha')
  })
})
