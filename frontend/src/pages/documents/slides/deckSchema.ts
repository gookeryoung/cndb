/**
 * 演示文稿 deck schema（ADR 0254 C2 / I1）——**内容与版式解耦**的可执行形态.
 *
 * 三条口径：
 *
 * 1. **deck 是唯一真相**：正文存 `SlideDeck` JSON；block 只声明「内容 + 目标 slot」，
 *    **不含绝对坐标、不含 raw HTML、不含内联样式串**（禁项见 `FORBIDDEN_BLOCK_KEYS`）。
 *    一旦允许写坐标，换主题 / 换模板就会破版（I1）。
 * 2. **常量与后端同源**：`BLOCK_TYPES` / `MASTER_TYPES` / `LAYOUT_TYPES` / `THEMES` /
 *    上限值都必须与 `services/slides/validate.py` 一致；漂移由两侧测试各自锁住。
 * 3. **容错不报错**：主题缺失 / 未知 id 回落默认主题（§4 边界 3），不改正文。
 *
 * 与 `slidesLayout.ts` 的分工：本文件只定义**数据结构与校验**，不碰几何；
 * 几何一律由求解器产出（H119）。
 */

/** deck 格式标识（与后端 `DECK_KIND` 同值） */
export const DECK_KIND = 'cndb-slides'
/** 设计空间（16:9 CSS px）：1px = 9525 EMU 的换算只写一处（`slidesLayout.ts`） */
export const DESIGN_W = 1280
export const DESIGN_H = 720
/** 默认主题（缺失 / 未知 id 都回落到它） */
export const DEFAULT_THEME = 'graphite'

/** master（页级框架）P0 四种 */
export const MASTER_TYPES = ['cover', 'section', 'content', 'end'] as const
/** layout（slot 骨架）P0 三种 */
export const LAYOUT_TYPES = ['title', 'split-left', 'bullets-only'] as const
/** block P0 八种 */
export const BLOCK_TYPES = [
  'text',
  'bullets',
  'image',
  'tableRef',
  'chartRef',
  'quote',
  'code',
  'kpi',
] as const
/** `overrides` 允许的维度（不给 xywh） */
export const OVERRIDE_KEYS = ['gap', 'align', 'emphasis'] as const

/** 上限（与后端 `validate.py` 同值；超限 400 不截断） */
export const MAX_SLIDES = 100
export const MAX_BLOCKS_PER_SLIDE = 40
export const MAX_TEXT_LEN = 2000

/**
 * block 内禁止出现的键：几何与原始样式。
 *
 * 这是 I1 的守卫 —— 服务端同一份清单在 `validate.py` 里也会拒绝这些键。
 */
export const FORBIDDEN_BLOCK_KEYS = [
  'x',
  'y',
  'width',
  'height',
  'left',
  'top',
  'right',
  'bottom',
  'style',
  'className',
  'html',
  'raw',
  'dangerouslySetInnerHTML',
] as const

export type MasterType = (typeof MASTER_TYPES)[number]
export type LayoutType = (typeof LAYOUT_TYPES)[number]
export type BlockType = (typeof BLOCK_TYPES)[number]
export type OverrideKey = (typeof OVERRIDE_KEYS)[number]

/** 内容块：只声明内容 + slot（不含几何） */
export interface SlideBlock {
  id: string
  /** 目标 slot 名（由 layout 定义可用 slot） */
  slot: string
  type: BlockType
  /** text / quote / code / kpi 的文本字段（各类型字段见 `BLOCK_FIELDS`） */
  text?: string
  title?: string
  caption?: string
  quote?: string
  code?: string
  label?: string
  value?: string
  items?: string[]
  alt?: string
  /** 图片 / 表格 / 图表的引用键（导出瞬间按导出者权限冻结，C9） */
  assetKey?: string
  tableId?: number
  chart?: Record<string, unknown>
}

/** 一页 */
export interface SlidePage {
  id: string
  master: MasterType
  layout: LayoutType
  notes?: string
  blocks: SlideBlock[]
  overrides?: Partial<Record<OverrideKey, string>>
}

/** 整份 deck */
export interface SlideDeck {
  kind: typeof DECK_KIND
  version: 1
  size: { w: number; h: number }
  theme: string
  slides: SlidePage[]
}

/** 校验结果：`problems` 为空表示可用 */
export interface DeckCheck {
  deck: SlideDeck
  problems: string[]
}

let seq = 0
/** 稳定 id（仅本地新建用；已存文档的 id 来自正文） */
export function nextId(prefix: string): string {
  seq += 1
  return `${prefix}${seq}`
}

/**
 * 空白 deck：一页封面（新建演示文稿的初始正文）。
 *
 * 注意**不写 `%% ` 注释**之类的东西：deck 是 JSON，注释会破坏解析。
 */
export function createEmptyDeck(title = '演示文稿'): SlideDeck {
  return {
    kind: DECK_KIND,
    version: 1,
    size: { w: DESIGN_W, h: DESIGN_H },
    theme: DEFAULT_THEME,
    slides: [
      {
        id: nextId('s'),
        master: 'cover',
        layout: 'title',
        blocks: [
          { id: nextId('b'), slot: 'title', type: 'text', text: title },
          { id: nextId('b'), slot: 'subtitle', type: 'text', text: '' },
        ],
      },
    ],
  }
}

/** 是否 deck 正文（快速判定：不走 JSON.parse 全量） */
export function looksLikeDeck(content: string | null | undefined): boolean {
  if (!content) return false
  return content.trimStart().startsWith('{') && content.includes(DECK_KIND)
}

/**
 * 解析 deck（容错口径 §4 边界 3）。
 *
 * 解析失败返回 `null`（调用方降级为「正文无法解析」提示，**不**用默认 deck 覆盖用户数据）。
 */
export function parseDeck(
  content: string | null | undefined,
  title?: string,
): SlideDeck | null {
  if (!content) return createEmptyDeck(title)
  try {
    const payload = JSON.parse(content) as unknown
    if (!payload || typeof payload !== 'object') return null
    const deck = payload as SlideDeck
    if (deck.kind !== DECK_KIND) return null
    if (!Array.isArray(deck.slides)) return null
    return normalizeDeck(deck)
  } catch {
    return null
  }
}

/** 归一化：补缺失的可选字段、收敛主题与设计空间（不改用户内容） */
export function normalizeDeck(deck: SlideDeck): SlideDeck {
  const theme = typeof deck.theme === 'string' && deck.theme ? deck.theme : DEFAULT_THEME
  return {
    kind: DECK_KIND,
    version: 1,
    size: { w: DESIGN_W, h: DESIGN_H },
    theme,
    slides: (deck.slides ?? []).map((slide, index) => ({
      id: slide.id || `s${index + 1}`,
      master: MASTER_TYPES.includes(slide.master) ? slide.master : 'content',
      layout: LAYOUT_TYPES.includes(slide.layout) ? slide.layout : 'bullets-only',
      notes: slide.notes ?? '',
      blocks: (slide.blocks ?? []).map((block, blockIndex) => ({
        ...block,
        id: block.id || `b${index + 1}-${blockIndex + 1}`,
        type: BLOCK_TYPES.includes(block.type) ? block.type : 'text',
        slot: block.slot || 'body',
      })),
      overrides: slide.overrides ?? {},
    })),
  }
}

/**
 * 校验 deck（前端镜像；服务端 `validate.py` 是权威）。
 *
 * 返回问题清单而不是抛错：编辑器要**提示**用户哪里不对，而不是白屏。
 */
export function checkDeck(deck: SlideDeck): DeckCheck {
  const problems: string[] = []
  if (deck.kind !== DECK_KIND) problems.push(`deck 的 kind 必须是 ${DECK_KIND}`)
  if (deck.slides.length > MAX_SLIDES) {
    problems.push(`最多 ${MAX_SLIDES} 页，当前 ${deck.slides.length} 页`)
  }
  deck.slides.forEach((slide, index) => {
    const where = `第 ${index + 1} 页`
    if (!MASTER_TYPES.includes(slide.master)) problems.push(`${where}的 master 非法`)
    if (!LAYOUT_TYPES.includes(slide.layout)) problems.push(`${where}的 layout 非法`)
    if (slide.blocks.length > MAX_BLOCKS_PER_SLIDE) {
      problems.push(`${where}最多 ${MAX_BLOCKS_PER_SLIDE} 个内容块`)
    }
    for (const key of Object.keys(slide.overrides ?? {})) {
      if (!OVERRIDE_KEYS.includes(key as OverrideKey)) {
        problems.push(`${where}的 overrides 不支持 ${key}`)
      }
    }
    if ((slide.notes ?? '').length > MAX_TEXT_LEN) problems.push(`${where}的讲稿超长`)
    for (const block of slide.blocks) {
      const forbidden = FORBIDDEN_BLOCK_KEYS.filter(key => key in block)
      if (forbidden.length > 0) {
        // C2 的可执行形态：版式只能由求解器决定
        problems.push(`${where}的内容块不允许出现 ${forbidden.join(' / ')}`)
      }
      if (!BLOCK_TYPES.includes(block.type)) problems.push(`${where}的内容块类型非法`)
      if (!block.slot) problems.push(`${where}的内容块缺少 slot`)
    }
  })
  return { deck, problems }
}

/** 序列化（落库正文）：稳定字段顺序，便于 diff */
export function serializeDeck(deck: SlideDeck): string {
  return `${JSON.stringify(normalizeDeck(deck), null, 2)}\n`
}
