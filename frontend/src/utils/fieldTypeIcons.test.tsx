/** 字段类型图标的单一来源测试（ADR 0209 C8 / D9）.
 *
 * 图标签名要把两份映射钉在一起：`FIELD_TYPE_META`（标签 / 类别 / 颜色）与
 * `FIELD_TYPE_ICONS`（图标节点）。漏配图标不会报错，只会让图里某个类型显示兜底图标 ——
 * 那是最难被发现的一类漂移，因此键集必须由测试守住。
 */

import { describe, expect, it } from 'vitest'
import { isValidElement } from 'react'

import { FIELD_TYPE_META } from './fieldTypeMeta'
import {
  FIELD_TYPE_CATEGORY_COLORS,
  FIELD_TYPE_ICON_KEYS,
  FIELD_TYPE_ICONS,
  getFieldTypeIcon,
  getFieldTypeIconColor,
} from './fieldTypeIcons'

/** 历史别名：后端归一化后共用主类型，不必单独配图标 */
const ALIASES = ['long_text', 'decimal', 'multi_select', 'json']

describe('fieldTypeIcons 字段类型图标', () => {
  it('每个主类型都有图标（历史别名除外）', () => {
    for (const type of Object.keys(FIELD_TYPE_META)) {
      if (ALIASES.includes(type)) continue
      const icon = FIELD_TYPE_ICONS[type]
      expect(icon, `缺少 ${type} 的图标`).toBeDefined()
      expect(isValidElement(icon), `${type} 的图标不是 React 元素`).toBe(true)
    }
  })

  it('主类型键集与 FIELD_TYPE_META 一致（不多不少）', () => {
    const expected = Object.keys(FIELD_TYPE_META).filter(key => !ALIASES.includes(key))
    expect([...FIELD_TYPE_ICON_KEYS].sort()).toEqual([...expected].sort())
  })

  it('没有为历史别名单独配图标（避免同一类型两套图标）', () => {
    for (const alias of ALIASES) {
      expect(FIELD_TYPE_ICONS[alias]).toBeUndefined()
    }
  })

  it('getFieldTypeIcon：未知类型返回 fallback', () => {
    expect(getFieldTypeIcon('nope')).toBeNull()
    expect(getFieldTypeIcon('nope', 'X')).toBe('X')
    expect(getFieldTypeIcon('link')).not.toBeNull()
  })

  it('每个类别都有固定颜色（不依赖 CSS 变量）', () => {
    const categories = new Set(Object.values(FIELD_TYPE_META).map(meta => meta.category))
    for (const category of categories) {
      const color = FIELD_TYPE_CATEGORY_COLORS[category]
      expect(color, `缺少类别 ${category} 的颜色`).toBeDefined()
      // SVG / 行内色读不到未声明的 CSS 变量会整批回落成主色（ADR 0187 缺陷轮 ③）
      expect(color?.startsWith('#'), `${category} 的颜色必须是实际色值`).toBe(true)
    }
  })

  it('getFieldTypeIconColor：按类别取色，未知回落中性灰', () => {
    expect(getFieldTypeIconColor('link')).toBe(FIELD_TYPE_CATEGORY_COLORS['关联'])
    expect(getFieldTypeIconColor('nope')).toBe('#6b7280')
    expect(getFieldTypeIconColor('nope', '#000000')).toBe('#000000')
  })
})
