/**
 * 演示文稿布局求解器（ADR 0254 C3 / C8 / I2 / H119）——**几何的唯一来源**.
 *
 * 服务端**不做排版决策**：它只校验并机械翻译这里产出的 `SlideLayoutTree`。
 * 因此本文件必须满足三条：
 *
 * 1. **纯函数**：零 DOM、零依赖、零随机；同一 deck + 同一主题 → 逐字节同一结果；
 * 2. **确定性**：坐标为整数 px，取整一律 `Math.round`（不要 `toFixed` 之类的字符串路径）；
 * 3. **与字体无关**：字号来自主题字号阶，**不**测量文本宽度做自适应；超出框的部分
 *    由渲染端裁剪 / 省略，而不是改变布局（否则两端对拍必然漂移）。
 *
 * 三层组合（C3）：master（安全区 / 页码槽）→ layout（slot 骨架）→ block（内容）。
 * `overrides` 只允许 `gap` / `align` / `emphasis` 三个有限维度。
 */
import {
  DESIGN_H,
  DESIGN_W,
  type BlockType,
  type LayoutType,
  type MasterType,
  type SlideBlock,
  type SlideDeck,
  type SlidePage,
} from './deckSchema'
import { densityScale, FONT_ROLE, resolveTheme, type SlideTheme } from './theme'

/** 1 CSS px = 9525 EMU（PPTX 换算的唯一常量，H119） */
export const EMU_PER_PX = 9525

export interface Frame {
  x: number
  y: number
  w: number
  h: number
}

export type ElementKind = 'text' | 'image' | 'table' | 'chart' | 'code' | 'kpi' | 'quote' | 'bullets'

export interface LayoutElement {
  blockId: string
  kind: ElementKind
  frame: Frame
  /** 字号 / 行高 / 颜色 / 对齐都是**最终值**（导出端不再查主题） */
  fontSize: number
  lineHeight: number
  color: string
  align: 'left' | 'center' | 'right'
  /** 各 kind 的内容（导出端按 kind 取字段） */
  payload: unknown
}

export interface LayoutPage {
  id: string
  master: MasterType
  layout: LayoutType
  /** 页面底色（主题 surface） */
  background: string
  elements: LayoutElement[]
}

export interface SlideLayoutTree {
  size: { w: number; h: number }
  /** 主题快照：导出端据此生成 PPTX 主题色板（不重算布局） */
  theme: {
    id: string
    headingFont: string
    bodyFont: string
    colors: SlideTheme['colors']
  }
  slides: LayoutPage[]
}

/** 安全区（master 决定）：四周留白 + 页脚高度 */
interface Insets {
  top: number
  right: number
  bottom: number
  left: number
  footer: number
}

const INSETS: Record<MasterType, Insets> = {
  cover: { top: 96, right: 120, bottom: 120, left: 120, footer: 64 },
  section: { top: 120, right: 120, bottom: 120, left: 120, footer: 64 },
  content: { top: 72, right: 88, bottom: 96, left: 88, footer: 56 },
  end: { top: 120, right: 120, bottom: 120, left: 120, footer: 64 },
}

/** layout 的 slot 骨架：每个 slot 在安全区内的**相对权重**（不写绝对坐标） */
interface SlotSpec {
  name: string
  /** 在内容区高度中的权重 */
  weight: number
  accept: BlockType[]
}

const LAYOUTS: Record<LayoutType, SlotSpec[]> = {
  title: [
    { name: 'title', weight: 3, accept: ['text', 'kpi', 'quote'] },
    { name: 'subtitle', weight: 1.4, accept: ['text', 'quote', 'kpi'] },
  ],
  'split-left': [
    { name: 'title', weight: 1.2, accept: ['text', 'kpi'] },
    { name: 'body', weight: 3, accept: ['bullets', 'text', 'image', 'chartRef', 'tableRef'] },
    { name: 'aside', weight: 2, accept: ['image', 'chartRef', 'tableRef', 'quote', 'code'] },
  ],
  'bullets-only': [
    { name: 'title', weight: 1, accept: ['text', 'kpi'] },
    { name: 'body', weight: 4, accept: ['bullets', 'text', 'tableRef', 'chartRef'] },
  ],
}

/** 块间距基准（px） */
const BLOCK_GAP = 20

/** block 类型 → 元素类型 + 取哪个字号角色 */
const BLOCK_RENDER: Record<BlockType, { kind: ElementKind; role: keyof typeof FONT_ROLE }> = {
  text: { kind: 'text', role: 'body' },
  bullets: { kind: 'bullets', role: 'bullet' },
  image: { kind: 'image', role: 'caption' },
  tableRef: { kind: 'table', role: 'caption' },
  chartRef: { kind: 'chart', role: 'caption' },
  quote: { kind: 'quote', role: 'heading' },
  code: { kind: 'code', role: 'body' },
  kpi: { kind: 'kpi', role: 'pageTitle' },
}

/** 对齐解析：overrides.align 只接受三个值 */
function resolveAlign(page: SlidePage): 'left' | 'center' | 'right' {
  const value = page.overrides?.align
  return value === 'center' || value === 'right' ? value : 'left'
}

/** 强调级别 → 字号倍率（只影响标题类块，不动正文） */
function emphasisScale(page: SlidePage): number {
  const value = page.overrides?.emphasis
  if (value === 'high') return 1.12
  if (value === 'low') return 0.92
  return 1
}

/** gap override → 间距倍率 */
function gapScale(page: SlidePage): number {
  const value = page.overrides?.gap
  if (value === 'sm') return 0.7
  if (value === 'lg') return 1.5
  return 1
}

/** 把一批 block 按 slot 分组（保持原文顺序，确定性） */
function groupBySlot(blocks: SlideBlock[]): Map<string, SlideBlock[]> {
  const groups = new Map<string, SlideBlock[]>()
  for (const block of blocks) {
    const list = groups.get(block.slot)
    if (list) list.push(block)
    else groups.set(block.slot, [block])
  }
  return groups
}

/**
 * 求解一份 deck（唯一入口）。
 *
 * `pages` 输出顺序与 deck 一致；每页元素顺序 = 「slot 声明顺序 × slot 内 block 顺序」，
 * 保证 HTML / SVG 预览、PDF、PPTX 三个消费方拿到同序内容。
 */
export function layoutDeck(deck: SlideDeck, themeId?: string): SlideLayoutTree {
  const theme = resolveTheme(themeId ?? deck.theme)
  return {
    size: { w: DESIGN_W, h: DESIGN_H },
    theme: {
      id: theme.id,
      headingFont: theme.headingFont,
      bodyFont: theme.bodyFont,
      colors: theme.colors,
    },
    slides: deck.slides.map(page => layoutPage(page, theme)),
  }
}

function layoutPage(page: SlidePage, theme: SlideTheme): LayoutPage {
  const insets = INSETS[page.master] ?? INSETS.content
  const slots = LAYOUTS[page.layout] ?? LAYOUTS['bullets-only']
  const align = resolveAlign(page)
  const gaps = BLOCK_GAP * densityScale(theme) * gapScale(page)
  const emphasis = emphasisScale(page)

  // 内容区（不含页脚）
  const areaX = insets.left
  const areaY = insets.top
  const areaW = DESIGN_W - insets.left - insets.right
  const areaH = DESIGN_H - insets.top - insets.bottom - insets.footer

  const groups = groupBySlot(page.blocks)
  const elements: LayoutElement[] = []

  // 只排「本 layout 声明过的 slot」，顺序即声明顺序；未知 slot 的块并入 body（不丢内容）
  const orderedSlots = slots.map(slot => slot.name)
  const orphan = page.blocks.filter(block => !orderedSlots.includes(block.slot))
  if (orphan.length > 0) {
    const bodySlot = slots.find(slot => slot.name === 'body')?.name ?? slots[slots.length - 1].name
    const existing = groups.get(bodySlot) ?? []
    groups.set(bodySlot, [...existing, ...orphan])
  }

  const totalWeight = slots.reduce((sum, slot) => sum + slot.weight, 0)
  const totalGaps = gaps * Math.max(slots.length - 1, 0)
  const usableH = areaH - totalGaps

  let cursorY = areaY
  for (const slot of slots) {
    const slotH = (usableH * slot.weight) / totalWeight
    const blocks = groups.get(slot.name) ?? []
    layoutSlot({
      slot,
      blocks,
      frame: { x: areaX, y: cursorY, w: areaW, h: slotH },
      gap: gaps,
      theme,
      align,
      emphasis,
      elements,
    })
    cursorY += slotH + gaps
  }

  return {
    id: page.id,
    master: page.master,
    layout: page.layout,
    background: theme.colors.surface,
    elements,
  }
}

interface SlotLayoutInput {
  slot: SlotSpec
  blocks: SlideBlock[]
  frame: Frame
  gap: number
  theme: SlideTheme
  align: 'left' | 'center' | 'right'
  emphasis: number
  elements: LayoutElement[]
}

/** 在一个 slot 内按顺序堆叠块（高度均分；不做测量自适应） */
function layoutSlot(input: SlotLayoutInput): void {
  const { slot, blocks, frame, gap, theme, align, emphasis, elements } = input
  if (blocks.length === 0) return
  // P0 的 slot 一律整幅堆叠：`split-left` 的 body / aside 由 slot 骨架本身区分左右权重，
  // 不在块级再切栏（切栏需要二级网格，属 P1 的 `columns` block）。
  const twoColumn = false
  const usableH = frame.h - gap * Math.max(blocks.length - 1, 0)
  const blockH = usableH / blocks.length
  blocks.forEach((block, index) => {
    const elementFrame: Frame = {
      x: frame.x,
      y: Math.round(frame.y + index * (blockH + gap)),
      w: frame.w,
      h: Math.round(blockH),
    }
    elements.push(toElement(block, elementFrame, theme, align, emphasis, slot.name, twoColumn))
  })
}

/**
 * 块 → 元素。
 *
 * 字号角色由 **slot** 决定（`title` slot 用 pageTitle / subheading 档），
 * 而不是由 block 类型决定 —— 「同样一段 text 放在标题槽还是正文槽」观感完全不同，
 * 这才是版式该表达的东西（C3）。
 */
function toElement(
  block: SlideBlock,
  frame: Frame,
  theme: SlideTheme,
  align: 'left' | 'center' | 'right',
  emphasis: number,
  slotName: string,
  _twoColumn: boolean,
): LayoutElement {
  const render = BLOCK_RENDER[block.type] ?? BLOCK_RENDER.text
  const role = slotName === 'title' ? 'pageTitle' : slotName === 'subtitle' ? 'subheading' : render.role
  const baseSize = theme.fontSizes[FONT_ROLE[role]]
  // 强调只放大标题类（pageTitle / heading），正文不受影响
  const scale =
    role === 'pageTitle' || role === 'heading' || role === 'subheading' ? emphasis : 1
  const fontSize = Math.round(baseSize * scale)
  const color =
    render.kind === 'kpi' ? theme.colors.brand : block.type === 'quote' ? theme.colors.muted : theme.colors.text

  return {
    blockId: block.id,
    kind: render.kind,
    frame: { x: Math.round(frame.x), y: Math.round(frame.y), w: Math.round(frame.w), h: Math.round(frame.h) },
    fontSize,
    lineHeight: render.kind === 'bullets' ? 1.5 : 1.35,
    color,
    align,
    payload: payloadOf(block),
  }
}

/** 内容载荷：只搬运语义字段，不带任何几何 / 样式（I1） */
function payloadOf(block: SlideBlock): unknown {
  switch (block.type) {
    case 'bullets':
      return { items: block.items ?? [] }
    case 'quote':
      return { quote: block.quote ?? block.text ?? '' }
    case 'code':
      return { code: block.code ?? block.text ?? '' }
    case 'kpi':
      return { label: block.label ?? '', value: block.value ?? '' }
    case 'image':
      return { assetKey: block.assetKey ?? '', alt: block.alt ?? '' }
    case 'tableRef':
      return { tableId: block.tableId ?? null }
    case 'chartRef':
      return { chart: block.chart ?? null }
    default:
      return { text: block.text ?? '' }
  }
}

/** 布局树 → PPTX 用的 EMU 换算（唯一入口；`pptx.py` 里是同一个常量） */
export function pxToEmu(px: number): number {
  return Math.round(px * EMU_PER_PX)
}
