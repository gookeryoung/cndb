/** 字段类型图标单一真相源（ADR 0209 C8 / D9）.
 *
 * 与 `fieldTypeMeta.ts` 的分工：那边是**纯数据**（中文标签 / 类别 / 颜色，跑 node 环境），
 * 这里是**图标节点**（依赖 React + @ant-design/icons，只能跑 DOM 环境）。两者键集必须一致，
 * 由 `fieldTypeMeta.test.ts` 钉住，避免「加了一个字段类型但忘了配图标」。
 *
 * 字段面板（FieldList）与关联图结构视图都从这里取，禁止各自再建一份映射（H28）。
 */
import type { ReactNode } from 'react'
import {
  AlignLeftOutlined,
  ApartmentOutlined,
  CalendarOutlined,
  CheckSquareOutlined,
  ClockCircleOutlined,
  FieldNumberOutlined,
  FieldTimeOutlined,
  FontSizeOutlined,
  LinkOutlined,
  MailOutlined,
  PaperClipOutlined,
  PercentageOutlined,
  PhoneOutlined,
  PictureOutlined,
  TagsOutlined,
  TagOutlined,
} from '@ant-design/icons'

import { FIELD_TYPE_META } from './fieldTypeMeta'

/** 字段类型 → 图标（未配置的类型由调用方用 `TagOutlined` 兜底） */
export const FIELD_TYPE_ICONS: Partial<Record<string, ReactNode>> = {
  text: <FontSizeOutlined />,
  longtext: <AlignLeftOutlined />,
  boolean: <CheckSquareOutlined />,
  number: <FieldNumberOutlined />,
  float: <FieldNumberOutlined />,
  percentage: <PercentageOutlined />,
  date: <CalendarOutlined />,
  datetime: <ClockCircleOutlined />,
  timestamp: <FieldTimeOutlined />,
  select: <TagOutlined />,
  multiselect: <TagsOutlined />,
  email: <MailOutlined />,
  url: <LinkOutlined />,
  phone: <PhoneOutlined />,
  link: <ApartmentOutlined />,
  attachment: <PaperClipOutlined />,
  image: <PictureOutlined />,
  lookup: <LinkOutlined />,
  formula: <FieldNumberOutlined />,
}

/** 取字段类型图标；未知类型返回 `fallback`（默认 `null`，由调用方决定兜底） */
export function getFieldTypeIcon(type: string, fallback: ReactNode = null): ReactNode {
  return FIELD_TYPE_ICONS[type] ?? fallback
}

/** 与 `FIELD_TYPE_META` 对齐后的主类型键集（不含历史别名：别名归一化后共用主类型图标） */
export const FIELD_TYPE_ICON_KEYS: readonly string[] = Object.keys(FIELD_TYPE_META).filter(
  key => !['long_text', 'decimal', 'multi_select', 'json'].includes(key),
)

/** 字段类别的图标色（fallback 固定八色，与关联图 `GROUP_PALETTE` 同口径）。
 *
 * **不能用 `var(--cn-xxx)`**：SVG / 行内色读不到主题里根本没声明的变量会整批回落成主色
 * （ADR 0187 缺陷轮 ③ 的坑）。这里给实际颜色值，主题无关但稳定可辨。
 */
export const FIELD_TYPE_CATEGORY_COLORS: Record<string, string> = {
  基础: '#56728f',
  数字: '#2f54eb',
  日期: '#d46b08',
  选择: '#d4a017',
  关联: '#c41d7f',
  计算: '#722ed1',
  高级: '#389e0d',
}

/** 取字段类型的图标色；未知类别回落中性灰（不读 CSS 变量） */
export function getFieldTypeIconColor(type: string, fallback = '#6b7280'): string {
  const category = FIELD_TYPE_META[type]?.category
  return (category && FIELD_TYPE_CATEGORY_COLORS[category]) || fallback
}
