/** 关联图「结构」视图：表卡片 + 字段行 + 关系线（ADR 0209 P1）.
 *
 * 与概览视图（echarts 力导向）的分工见 `schemaLayout.ts` 文件头。本组件只负责把
 * 一份**已算好**的布局画出来：几何全在纯函数里，这里不参与布局决策，便于单测与复用。
 *
 * 之所以不用 echarts 画卡片：节点的 symbol 只能是图形，放不下「字段清单 + 徽标」这种
 * 内容块；卡片用 DOM（可访问性 / 选择 / 滚动都是白送的），线用一层 SVG overlay 覆盖，
 * 两者共用同一个 pan/zoom 变换（否则缩放后线与字段行必然错位）。
 */
import { useMemo, useRef } from 'react'
import { Tooltip, Typography } from 'antd'
import {
  ApartmentOutlined,
  DownOutlined,
  LockOutlined,
  NumberOutlined,
  RightOutlined,
  StarOutlined,
} from '@ant-design/icons'

import type { LinkGraphEdge, LinkSchemaField, LinkSchemaTable } from '@/api'
import { getFieldTypeLabel } from '@/utils/fieldTypeMeta'
import { getFieldTypeIcon, getFieldTypeIconColor } from '@/utils/fieldTypeIcons'

import {
  SCHEMA_CARD_HEADER_HEIGHT,
  SCHEMA_CARD_WIDTH,
  SCHEMA_FIELD_ROW_HEIGHT,
  schemaLinkLabelPosition,
  schemaLinkPath,
  type SchemaCardBox,
  type SchemaLayout,
  type SchemaLinkLine,
} from './schemaLayout'

const { Text } = Typography

/** 虚拟聚合目标（卡片形态，与概览视图的 -1 / -2 负 id 同口径） */
export const VIRTUAL_SCHEMA_TABLES: LinkSchemaTable[] = [
  {
    id: -1,
    name: '其他工作区的表',
    description: '关联目标位于其他工作区，不展示表名',
    group_id: null,
    group_name: '',
    can_edit: false,
    field_total: 0,
    truncated: false,
    fields: [],
    virtual: true,
  },
  {
    id: -2,
    name: '已删除 / 不可访问的表',
    description: '关联目标已进回收站、已删除或当前无权读取',
    group_id: null,
    group_name: '',
    can_edit: false,
    field_total: 0,
    truncated: false,
    fields: [],
    virtual: true,
  },
]

/** 把只读网格的表集合补上「被引用但不可见」的虚拟卡片：否则虚线无处可落 */
export function withVirtualTables(tables: LinkSchemaTable[], edges: LinkGraphEdge[]): LinkSchemaTable[] {
  const present = new Set(tables.map(t => t.id))
  const extras = VIRTUAL_SCHEMA_TABLES.filter(
    virtual => !present.has(virtual.id) && edges.some(edge => edge.target === virtual.id),
  )
  return extras.length > 0 ? [...tables, ...extras] : tables
}

export interface SchemaBadge {
  key: string
  label: string
  color: string
}

/** 字段的状态徽标（必填 / 唯一 / 隐藏 / 关联 / 引用 / 派生）：顺序固定，便于断言与扫读 */
export function fieldBadges(field: LinkSchemaField): SchemaBadge[] {
  const badges: SchemaBadge[] = []
  if (field.required) badges.push({ key: 'required', label: '必填', color: 'red' })
  if (field.is_unique) badges.push({ key: 'unique', label: '唯一', color: 'blue' })
  if (field.hidden) badges.push({ key: 'hidden', label: '隐藏', color: 'default' })
  if (field.field_type === 'link') badges.push({ key: 'link', label: '关联', color: 'magenta' })
  if (field.field_type === 'lookup') badges.push({ key: 'lookup', label: '引用', color: 'magenta' })
  if (field.field_type === 'formula') badges.push({ key: 'formula', label: '派生', color: 'purple' })
  return badges
}

/** 字段行右侧的补充读数：关联目标 / 引用来源 / 小数位 */
export function fieldHint(field: LinkSchemaField, tableNameById: Map<number, string>): string {
  if (field.link) {
    const target = field.link.target_table_id
    const name = target != null && field.link.target_visible ? tableNameById.get(target) : ''
    const targetText = field.link.target_visible
      ? `→ ${name || (target != null ? `#${target}` : '未设置')}`
      : '→ 目标不可见'
    return field.link.reference_field_count > 0
      ? `${targetText} · 引用 ${field.link.reference_field_count}`
      : targetText
  }
  if (field.lookup) {
    if (field.lookup.broken) return '来源已失效'
    return field.lookup.source_field_id != null ? `来源字段 #${field.lookup.source_field_id}` : '来源未设置'
  }
  if (field.formula) {
    return field.formula.decimals == null ? '实时计算' : `实时计算 · ${field.formula.decimals} 位小数`
  }
  return ''
}

interface FieldRowProps {
  field: LinkSchemaField
  index: number
  hint: string
  active: boolean
  onPick: (field: LinkSchemaField) => void
}

function FieldRow({ field, index, hint, active, onPick }: FieldRowProps) {
  const label = getFieldTypeLabel(field.field_type)
  const badges = fieldBadges(field)
  return (
    <button
      type="button"
      className={`cn-tgraph-schema-row${active ? ' cn-tgraph-schema-row-active' : ''}`}
      style={{ height: SCHEMA_FIELD_ROW_HEIGHT }}
      data-testid={`table-graph-schema-field-${field.id}`}
      data-field-name={field.name}
      data-field-type={field.field_type}
      data-field-index={index}
      onClick={() => onPick(field)}
      title={`${field.name} · ${label}${hint ? ` ${hint}` : ''}`}
    >
      <span
        className="cn-tgraph-schema-row-icon"
        aria-hidden
        style={{ color: getFieldTypeIconColor(field.field_type) }}
      >
        {getFieldTypeIcon(field.field_type, <ApartmentOutlined />)}
      </span>
      <span className="cn-tgraph-schema-row-name">{field.name}</span>
      <span className="cn-tgraph-schema-row-type">{label}</span>
      {badges.map(badge => (
        <span key={badge.key} className="cn-tgraph-schema-row-badge">
          {badge.key === 'required' ? <StarOutlined /> : null}
          {badge.key === 'hidden' ? <LockOutlined /> : null}
          {badge.key === 'formula' ? <NumberOutlined /> : null}
          {badge.label}
        </span>
      ))}
      {hint ? <span className="cn-tgraph-schema-row-hint">{hint}</span> : null}
    </button>
  )
}

interface SchemaCanvasProps {
  layout: SchemaLayout
  tableNameById: Map<number, string>
  selectedTableId: number | null
  activeFieldName: string | null
  onPickField: (table: LinkSchemaTable, field: LinkSchemaField) => void
  onOpenTable: (table: LinkSchemaTable) => void
  onSelectTable: (table: LinkSchemaTable) => void
  /** 拖动卡片结束后的位移（会话内生效，不持久化，ADR 0209 D11） */
  onMoveCard: (tableId: number, dx: number, dy: number) => void
  /** 展开 / 收起单张卡片（收起后线端点退化为表头，见 schemaLayout 文件头） */
  onToggleCollapse: (table: LinkSchemaTable) => void
}

/** 结构画布：卡片层 + 线层（同一变换） */
export function TableSchemaCanvas({
  layout,
  tableNameById,
  selectedTableId,
  activeFieldName,
  onPickField,
  onOpenTable,
  onSelectTable,
  onMoveCard,
  onToggleCollapse,
}: SchemaCanvasProps) {
  const stageStyle = useMemo(
    () => ({ width: Math.max(layout.width, SCHEMA_CARD_WIDTH), height: Math.max(layout.height, 120) }),
    [layout.width, layout.height],
  )

  return (
    <div className="cn-tgraph-schema-stage" style={stageStyle} data-testid="table-graph-schema-stage">
      <svg
        className="cn-tgraph-schema-lines"
        width={stageStyle.width}
        height={stageStyle.height}
        aria-hidden
        data-testid="table-graph-schema-lines"
      >
        {layout.lines.map(line => {
          const label = schemaLinkLabelPosition(line)
          return (
            <g key={line.id} data-testid={`table-graph-schema-line-${line.id}`} data-target-state={line.targetState}>
              <path
                d={schemaLinkPath(line)}
                className={`cn-tgraph-schema-line${line.targetState === 'ok' ? '' : ' cn-tgraph-schema-line-virtual'}`}
                markerEnd="url(#cn-tgraph-schema-arrow)"
              />
              <text className="cn-tgraph-schema-line-label" x={label.x} y={label.y} textAnchor="middle">
                {line.cardinality ? `${line.fieldName} · ${line.cardinality}` : line.fieldName}
              </text>
            </g>
          )
        })}
        <defs>
          <marker
            id="cn-tgraph-schema-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" className="cn-tgraph-schema-arrowhead" />
          </marker>
        </defs>
      </svg>

      {layout.cards.map(card => (
        <SchemaCard
          key={card.table.id}
          card={card}
          tableNameById={tableNameById}
          selected={card.table.id === selectedTableId}
          activeFieldName={activeFieldName}
          onPickField={onPickField}
          onOpenTable={onOpenTable}
          onSelectTable={onSelectTable}
          onMoveCard={onMoveCard}
          onToggleCollapse={onToggleCollapse}
        />
      ))}
    </div>
  )
}

interface SchemaCardProps {
  card: SchemaCardBox
  tableNameById: Map<number, string>
  selected: boolean
  activeFieldName: string | null
  onPickField: (table: LinkSchemaTable, field: LinkSchemaField) => void
  onOpenTable: (table: LinkSchemaTable) => void
  onSelectTable: (table: LinkSchemaTable) => void
  onMoveCard: (tableId: number, dx: number, dy: number) => void
  onToggleCollapse: (table: LinkSchemaTable) => void
}

function SchemaCard({
  card,
  tableNameById,
  selected,
  activeFieldName,
  onPickField,
  onOpenTable,
  onSelectTable,
  onMoveCard,
  onToggleCollapse,
}: SchemaCardProps) {
  const { table } = card
  /** 拖动起点：只记在 ref 里，不触发重渲染（拖动中保持卡片跟手是浏览器的天然行为） */
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  const endDrag = (event: React.PointerEvent) => {
    const start = dragRef.current
    dragRef.current = null
    if (!start || table.virtual) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved || (Math.abs(dx) < 2 && Math.abs(dy) < 2)) return
    onMoveCard(table.id, dx, dy)
  }

  return (
    <section
      className={`cn-tgraph-schema-card${selected ? ' cn-tgraph-schema-card-selected' : ''}${
        table.virtual ? ' cn-tgraph-schema-card-virtual' : ''
      }`}
      style={{ left: card.x, top: card.y, width: card.width, height: card.height }}
      data-testid={`table-graph-schema-card-${table.id}`}
      data-layer={card.layer}
      data-collapsed={card.collapsed ? 'true' : 'false'}
      data-field-rows={card.rows.length}
      aria-label={table.name}
      onMouseDown={() => onSelectTable(table)}
    >
      <header
        className="cn-tgraph-schema-card-head"
        style={{ height: SCHEMA_CARD_HEADER_HEIGHT }}
        onPointerDown={event => {
          dragRef.current = { x: event.clientX, y: event.clientY, moved: false }
        }}
        onPointerMove={() => {
          if (dragRef.current) dragRef.current.moved = true
        }}
        onPointerUp={endDrag}
        onPointerCancel={() => {
          dragRef.current = null
        }}
      >
        <button
          type="button"
          className="cn-tgraph-schema-card-title"
          data-testid={`table-graph-schema-open-${table.id}`}
          disabled={Boolean(table.virtual)}
          onClick={() => onOpenTable(table)}
          title={table.virtual ? table.description : `打开「${table.name}」`}
        >
          {table.name}
        </button>
        <Tooltip title={`${table.field_total} 个可见字段`}>
          <Text type="secondary" className="cn-tgraph-schema-card-count">
            {table.field_total}
          </Text>
        </Tooltip>
        {table.virtual ? null : (
          <button
            type="button"
            className="cn-tgraph-schema-card-toggle"
            data-testid={`table-graph-schema-toggle-${table.id}`}
            aria-expanded={!card.collapsed}
            aria-label={card.collapsed ? `展开「${table.name}」的字段` : `收起「${table.name}」的字段`}
            title={card.collapsed ? '展开字段' : '收起字段'}
            onClick={event => {
              // 收起按钮不触发「打开表」与卡片拖动
              event.stopPropagation()
              onToggleCollapse(table)
            }}
          >
            {card.collapsed ? <RightOutlined /> : <DownOutlined />}
          </button>
        )}
      </header>
      {card.collapsed ? null : (
        <div className="cn-tgraph-schema-card-body">
          {card.rows.length === 0 ? (
            <Text type="secondary" className="cn-tgraph-schema-card-empty">
              {table.virtual ? table.description : '暂无可见字段'}
            </Text>
          ) : (
            card.rows.map(row => (
              <FieldRow
                key={row.field.id}
                field={row.field}
                index={row.index}
                hint={fieldHint(row.field, tableNameById)}
                active={activeFieldName != null && row.field.name === activeFieldName}
                onPick={field => onPickField(table, field)}
              />
            ))
          )}
          {card.hiddenRowCount > 0 && (
            <Text type="secondary" className="cn-tgraph-schema-card-more">
              还有 {card.hiddenRowCount} 个字段
            </Text>
          )}
        </div>
      )}
    </section>
  )
}

/** 线层单独导出，便于单测只验 path / 标签（不渲染卡片也能断言几何） */
export function schemaLinesOf(layout: SchemaLayout): SchemaLinkLine[] {
  return layout.lines
}
