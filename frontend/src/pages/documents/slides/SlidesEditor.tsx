/**
 * 演示文稿编辑器（ADR 0254 C1 / P0）.
 *
 * 结构：左页列表 / 中画布 / 右内容与讲稿。三条硬约束：
 *
 * 1. **deck 是唯一真相**（C2 / I1）：编辑器不持有第二份内容状态，任何操作都回调
 *    `onChange(serializeDeck(deck))`，由宿主写回受控 `content`；
 * 2. **几何只由求解器给**（H119）：本组件从不写坐标，预览与导出共用同一份
 *    `SlideLayoutTree`；导出时把它 POST 给服务端（D8）；
 * 3. **独立 lazy chunk**（H31 / H96）：编辑器整体按需加载，不进文档页主 chunk。
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { Alert, Button, Input, Select, Space, Tooltip, Typography } from 'antd'
import {
  DeleteOutlined,
  DownloadOutlined,
  PlayCircleOutlined,
  PlusOutlined,
} from '@ant-design/icons'

import SlideRenderer from './SlideRenderer'
import {
  BLOCK_TYPES,
  DEFAULT_THEME,
  LAYOUT_TYPES,
  MASTER_TYPES,
  createEmptyDeck,
  checkDeck,
  nextId,
  normalizeDeck,
  parseDeck,
  serializeDeck,
  type BlockType,
  type LayoutType,
  type MasterType,
  type SlideBlock,
  type SlideDeck,
  type SlidePage,
} from './deckSchema'
import { layoutDeck } from './slidesLayout'
import { THEMES, THEME_IDS } from './theme'
import Slideshow from '../Slideshow'
import './SlidesEditor.css'

const { Text } = Typography

/** block 类型 → 面板里的中文名 */
const BLOCK_LABELS: Record<BlockType, string> = {
  text: '正文',
  bullets: '要点',
  image: '图片',
  tableRef: '数据表',
  chartRef: '图表',
  quote: '引用',
  code: '代码',
  kpi: '关键数字',
}

const LAYOUT_LABELS: Record<LayoutType, string> = {
  title: '标题页',
  'split-left': '左文右图',
  'bullets-only': '要点页',
}

const MASTER_LABELS: Record<MasterType, string> = {
  cover: '封面',
  section: '章节',
  content: '内容',
  end: '结尾',
}

export interface SlidesEditorProps {
  /** 当前正文（deck JSON） */
  content: string
  /** 写回新正文 */
  onChange: (next: string) => void
  /** 只读（查看模式） */
  readOnly?: boolean
  title?: string
  /**
   * 导出（由宿主注入：负责 POST LayoutTree / 逐页 PNG 并保存文件）。
   *
   * `png` 时额外传 `pages`：浏览器侧逐页快照（D6），因为服务端没有 DOM。
   */
  onExport?: (
    format: 'pptx' | 'pdf' | 'slides' | 'md' | 'png',
    tree: ReturnType<typeof layoutDeck>,
    pages?: Array<{ name: string; blob: Blob }>,
  ) => void
  /**
   * 另存为工作区模板（ADR 0254 P2）：不传则不显示入口（如分享 / 只读场景）。
   * 传的是**当前 deck 正文**——模板只存正文，主题与版式都在里面。
   */
  onSaveAsTemplate?: (deckJson: string) => Promise<void> | void
}

/** 新建一个空 block（只填语义字段，不含几何） */
function emptyBlock(type: BlockType, slot: string): SlideBlock {
  const base: SlideBlock = { id: nextId('b'), slot, type }
  if (type === 'bullets') return { ...base, items: ['新要点'] }
  if (type === 'kpi') return { ...base, label: '指标', value: '0' }
  if (type === 'quote') return { ...base, quote: '引用内容' }
  if (type === 'code') return { ...base, code: '// code' }
  if (type === 'image') return { ...base, assetKey: '', alt: '图片' }
  if (type === 'tableRef') return { ...base, tableId: undefined }
  if (type === 'chartRef') return { ...base, chart: undefined }
  return { ...base, text: '新正文' }
}

export default function SlidesEditor({
  content,
  onChange,
  readOnly,
  title,
  onExport,
  onSaveAsTemplate,
}: SlidesEditorProps) {
  const deck = useMemo(() => parseDeck(content, title), [content, title])
  const [activeIndex, setActiveIndex] = useState(0)
  const [presenting, setPresenting] = useState(false)
  const [pngExporting, setPngExporting] = useState(false)
  /** 逐页快照的宿主容器（导出时把当前页切到每一页，再快照这个 ref） */
  const canvasRef = useRef<HTMLDivElement | null>(null)

  const safeDeck = deck ?? createEmptyDeck(title ?? '演示文稿')
  const tree = useMemo(() => layoutDeck(safeDeck), [safeDeck])
  const check = useMemo(() => checkDeck(safeDeck), [safeDeck])

  const commit = useCallback(
    (next: SlideDeck) => {
      onChange(serializeDeck(next))
    },
    [onChange],
  )

  const current: SlidePage | undefined = safeDeck.slides[activeIndex]
  const safeIndex = Math.min(activeIndex, safeDeck.slides.length - 1)

  const updatePage = useCallback(
    (patch: Partial<SlidePage>) => {
      const next = normalizeDeck({
        ...safeDeck,
        slides: safeDeck.slides.map((slide, index) =>
          index === safeIndex ? { ...slide, ...patch } : slide,
        ),
      })
      commit(next)
    },
    [commit, safeDeck, safeIndex],
  )

  const updateBlocks = useCallback(
    (blocks: SlideBlock[]) => updatePage({ blocks }),
    [updatePage],
  )

  /**
   * PNG 逐页导出（D6）：把「当前页」依次切到每一页，等 React 提交 + 一帧绘制后再快照。
   *
   * 为什么必须切页而不是一次截全部：`SlideRenderer` 一次只渲染一页（设计如此，
   * 几何与导出同源），所以逐页切换是唯一的「所见即所得」路径。
   */
  const exportPng = useCallback(async () => {
    if (!onExport || !canvasRef.current) return
    setPngExporting(true)
    const previous = safeIndex
    try {
      const shots: Array<{ name: string; blob: Blob }> = []
      for (let index = 0; index < safeDeck.slides.length; index += 1) {
        setActiveIndex(index)
        // 等一帧：让 React 提交新的 activeIndex 并完成 SVG 绘制
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        const target = canvasRef.current?.querySelector('svg') as SVGElement | null
        if (!target) throw new Error(`第 ${index + 1} 页没有渲染结果`)
        const { renderElementPng, pageFileName } = await import('./exportPng')
        const blob = await renderElementPng({
          element: target.parentElement ?? (target as unknown as HTMLElement),
          background: tree.slides[index]?.background,
        })
        shots.push({ name: pageFileName(index), blob })
      }
      onExport('png', tree, shots)
    } finally {
      setActiveIndex(previous)
      setPngExporting(false)
    }
  }, [onExport, safeDeck.slides.length, safeIndex, tree])

  const addSlide = useCallback(() => {
    const next = normalizeDeck({
      ...safeDeck,
      slides: [
        ...safeDeck.slides,
        {
          id: nextId('s'),
          master: 'content',
          layout: 'bullets-only',
          blocks: [
            { id: nextId('b'), slot: 'title', type: 'text', text: '新页标题' },
            { id: nextId('b'), slot: 'body', type: 'bullets', items: ['要点一'] },
          ],
        },
      ],
    })
    commit(next)
    setActiveIndex(next.slides.length - 1)
  }, [commit, safeDeck])

  const removeSlide = useCallback(
    (index: number) => {
      if (safeDeck.slides.length <= 1) return
      const slides = safeDeck.slides.filter((_, i) => i !== index)
      commit(normalizeDeck({ ...safeDeck, slides }))
      setActiveIndex(Math.max(0, Math.min(index, slides.length - 1)))
    },
    [commit, safeDeck],
  )

  if (!deck) {
    return (
      <Alert
        type="warning"
        showIcon
        data-testid="slides-invalid"
        title="演示文稿正文无法解析"
        description="正文不是合法的 deck JSON（可能是早期数据或被外部工具改坏）。为避免覆盖你的内容，这里只读展示原文。"
      />
    )
  }

  return (
    <div className="cn-slides" data-testid="slides-editor">
      {check.problems.length > 0 && (
        <Alert
          type="warning"
          showIcon
          data-testid="slides-problems"
          title="演示文稿有内容需要修正"
          description={check.problems.slice(0, 4).join('；')}
          style={{ marginBottom: 12 }}
        />
      )}

      <div className="cn-slides-bar">
        <Space size={8} wrap>
          <Text strong>演示文稿</Text>
          <Select
            size="small"
            value={safeDeck.theme || DEFAULT_THEME}
            disabled={readOnly}
            data-testid="slides-theme-select"
            style={{ width: 148 }}
            onChange={value => commit(normalizeDeck({ ...safeDeck, theme: value }))}
            options={THEME_IDS.map(id => ({ value: id, label: THEMES[id].label }))}
          />
        </Space>
        <Space size={8}>
          <Tooltip title="放映（全屏翻页）">
            <Button
              size="small"
              icon={<PlayCircleOutlined />}
              data-testid="slides-present"
              onClick={() => setPresenting(true)}
            >
              放映
            </Button>
          </Tooltip>
          {onSaveAsTemplate && !readOnly && (
            <Tooltip title="把当前演示文稿另存为工作区模板（随备份往返）">
              <Button
                size="small"
                data-testid="slides-save-as-template"
                onClick={() => void onSaveAsTemplate(serializeDeck(safeDeck))}
              >
                存为模板
              </Button>
            </Tooltip>
          )}
          {onExport && (
            <Space.Compact size="small">
              <Tooltip title="导出可编辑 PPTX">
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  data-testid="slides-export-pptx"
                  onClick={() => onExport('pptx', tree)}
                >
                  PPTX
                </Button>
              </Tooltip>
              <Tooltip title="导出 PDF">
                <Button size="small" data-testid="slides-export-pdf" onClick={() => onExport('pdf', tree)}>
                  PDF
                </Button>
              </Tooltip>
              <Tooltip title="导出逐页 PNG（zip）">
                <Button
                  size="small"
                  data-testid="slides-export-png"
                  loading={pngExporting}
                  onClick={() => void exportPng()}
                >
                  PNG
                </Button>
              </Tooltip>
              <Tooltip title="导出源 JSON（可再导入）">
                <Button size="small" data-testid="slides-export-json" onClick={() => onExport('slides', tree)}>
                  JSON
                </Button>
              </Tooltip>
            </Space.Compact>
          )}
        </Space>
      </div>

      <div className="cn-slides-body">
        {/* 左：页列表 */}
        <div className="cn-slides-pages" data-testid="slides-pages">
          {safeDeck.slides.map((slide, index) => (
            <button
              key={slide.id}
              type="button"
              className={`cn-slides-page-thumb${index === safeIndex ? ' is-active' : ''}`}
              data-testid={`slides-page-${index}`}
              onClick={() => setActiveIndex(index)}
            >
              <span className="cn-slides-page-no">{index + 1}</span>
              <span className="cn-slides-page-meta">
                {MASTER_LABELS[slide.master]} · {LAYOUT_LABELS[slide.layout]}
              </span>
            </button>
          ))}
          {!readOnly && (
            <Button
              size="small"
              icon={<PlusOutlined />}
              data-testid="slides-add-page"
              onClick={addSlide}
              style={{ marginTop: 8 }}
            >
              新增页
            </Button>
          )}
        </div>

        {/* 中：画布（唯一渲染入口） */}
        <div className="cn-slides-canvas" data-testid="slides-canvas" ref={canvasRef}>
          <SlideRenderer tree={tree} index={safeIndex} testId="slides-preview" />
        </div>

        {/* 右：页属性 + 内容块 + 讲稿 */}
        <div className="cn-slides-inspector" data-testid="slides-inspector">
          {current && (
            <>
              <Space size={6} wrap>
                <Select
                  size="small"
                  value={current.master}
                  disabled={readOnly}
                  data-testid="slides-master-select"
                  style={{ width: 96 }}
                  onChange={value => updatePage({ master: value })}
                  options={MASTER_TYPES.map(value => ({ value, label: MASTER_LABELS[value] }))}
                />
                <Select
                  size="small"
                  value={current.layout}
                  disabled={readOnly}
                  data-testid="slides-layout-select"
                  style={{ width: 120 }}
                  onChange={value => updatePage({ layout: value })}
                  options={LAYOUT_TYPES.map(value => ({ value, label: LAYOUT_LABELS[value] }))}
                />
                {!readOnly && (
                  <Tooltip title="删除本页">
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      data-testid="slides-remove-page"
                      onClick={() => removeSlide(safeIndex)}
                    />
                  </Tooltip>
                )}
              </Space>

              <div className="cn-slides-blocks" data-testid="slides-blocks">
                {current.blocks.map(block => (
                  <BlockEditor
                    key={block.id}
                    block={block}
                    readOnly={readOnly}
                    onChange={next =>
                      updateBlocks(
                        current.blocks.map(item => (item.id === block.id ? { ...item, ...next } : item)),
                      )
                    }
                    onRemove={() =>
                      updateBlocks(current.blocks.filter(item => item.id !== block.id))
                    }
                  />
                ))}
              </div>

              {!readOnly && (
                <div className="cn-slides-add-block">
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    添加内容块
                  </Text>
                  <Space size={4} wrap>
                    {BLOCK_TYPES.map(type => (
                      <Button
                        key={type}
                        size="small"
                        data-testid={`slides-add-block-${type}`}
                        onClick={() =>
                          updateBlocks([...current.blocks, emptyBlock(type, defaultSlot(type, current))])
                        }
                      >
                        {BLOCK_LABELS[type]}
                      </Button>
                    ))}
                  </Space>
                </div>
              )}

              <div className="cn-slides-notes">
                <Text type="secondary" style={{ fontSize: 12 }}>
                  讲稿（进全文检索）
                </Text>
                <Input.TextArea
                  value={current.notes ?? ''}
                  disabled={readOnly}
                  data-testid="slides-notes"
                  autoSize={{ minRows: 3, maxRows: 8 }}
                  onChange={event => updatePage({ notes: event.target.value })}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {presenting && (
        <Slideshow
          title={title ?? '演示文稿'}
          count={safeDeck.slides.length}
          index={safeIndex}
          onPageChange={setActiveIndex}
          onClose={() => setPresenting(false)}
          storageKey={`cndb_slides_page:${title ?? 'untitled'}`}
          testIdPrefix="slides-show"
          renderPage={pageIndex => <SlideRenderer tree={tree} index={pageIndex} testId="slides-show-page" />}
        />
      )}
    </div>
  )
}

/** 新块默认进哪个 slot（按 layout 的常见骨架给一个合理默认，用户可改） */
function defaultSlot(type: BlockType, page: SlidePage): string {
  if (type === 'text' || type === 'kpi') return page.blocks.some(b => b.slot === 'title') ? 'body' : 'title'
  return 'body'
}

function BlockEditor({
  block,
  readOnly,
  onChange,
  onRemove,
}: {
  block: SlideBlock
  readOnly?: boolean
  onChange: (patch: Partial<SlideBlock>) => void
  onRemove: () => void
}) {
  return (
    <div className="cn-slides-block" data-testid={`slides-block-${block.id}`}>
      <Space size={4} style={{ width: '100%', justifyContent: 'space-between' }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {BLOCK_LABELS[block.type]} · {block.slot}
        </Text>
        {!readOnly && (
          <Button
            size="small"
            type="text"
            danger
            icon={<DeleteOutlined />}
            aria-label={`删除${BLOCK_LABELS[block.type]}`}
            data-testid={`slides-remove-block-${block.id}`}
            onClick={onRemove}
          />
        )}
      </Space>
      {block.type === 'bullets' ? (
        <Input.TextArea
          value={(block.items ?? []).join('\n')}
          disabled={readOnly}
          autoSize={{ minRows: 2, maxRows: 8 }}
          data-testid={`slides-items-${block.id}`}
          onChange={event => onChange({ items: event.target.value.split('\n') })}
        />
      ) : block.type === 'kpi' ? (
        <Space.Compact style={{ width: '100%' }}>
          <Input
            value={block.value ?? ''}
            disabled={readOnly}
            placeholder="数值"
            data-testid={`slides-kpi-value-${block.id}`}
            onChange={event => onChange({ value: event.target.value })}
          />
          <Input
            value={block.label ?? ''}
            disabled={readOnly}
            placeholder="标签"
            onChange={event => onChange({ label: event.target.value })}
          />
        </Space.Compact>
      ) : block.type === 'quote' ? (
        <Input.TextArea
          value={block.quote ?? ''}
          disabled={readOnly}
          autoSize={{ minRows: 2, maxRows: 6 }}
          onChange={event => onChange({ quote: event.target.value })}
        />
      ) : block.type === 'code' ? (
        <Input.TextArea
          value={block.code ?? ''}
          disabled={readOnly}
          autoSize={{ minRows: 3, maxRows: 10 }}
          onChange={event => onChange({ code: event.target.value })}
        />
      ) : block.type === 'image' || block.type === 'tableRef' || block.type === 'chartRef' ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          引用型内容：导出 PDF / PPTX 时按导出者权限冻结为静态快照（无权则落占位说明）
        </Text>
      ) : (
        <Input.TextArea
          value={block.text ?? ''}
          disabled={readOnly}
          autoSize={{ minRows: 2, maxRows: 8 }}
          data-testid={`slides-text-${block.id}`}
          onChange={event => onChange({ text: event.target.value })}
        />
      )}
    </div>
  )
}
