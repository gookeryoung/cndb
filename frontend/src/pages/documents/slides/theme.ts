/**
 * 演示文稿主题 token（ADR 0254 C4）——首期 6 套.
 *
 * **键集是契约**：`slides/theme.ts`（TS）与 `services/slides/validate.py`（Python 的
 * `THEMES`）必须一致，两侧测试各自锁死；主题只改视觉，不改页序与文案。
 *
 * 主题**自持**一套 token（不进全局 `--cn-*`）：演示文稿有自己的纸张与配色体系，
 * 与产品 UI 的语义色是两件事（ADR 0254「与既有 ADR 的关系」）。渲染面仍遵守
 * 「品牌色不写死」的精神——这里写的都是演示文稿的纸面色，不是品牌色。
 */

export interface SlideThemeColors {
  /** 页面底色 */
  surface: string
  /** 次级面（卡片 / 引用块底） */
  surfaceAlt: string
  /** 主文字 */
  text: string
  /** 次要文字 */
  muted: string
  /** 强调色（页标记 / KPI 数值） */
  brand: string
  /** 装饰色 2–6（图表 / 要点符号） */
  accent2: string
  accent3: string
  accent4: string
  accent5: string
  accent6: string
  /** 分隔线 / 描边 */
  border: string
}

export interface SlideTheme {
  id: string
  /** 展示名（面板里给人看） */
  label: string
  /** 是否深色纸面（导出端据此决定默认文字色兜底） */
  dark: boolean
  colors: SlideThemeColors
  /** 字体对（标题 / 正文） */
  headingFont: string
  bodyFont: string
  /** 字号阶（8 档，px）：页标题 / 副标题 / 标题 / 小标题 / 正文 / 要点 / 注脚 / 页码 */
  fontSizes: readonly [number, number, number, number, number, number, number, number]
  /** 圆角（px） */
  radius: number
  /** 密度：影响块间距倍率 */
  density: 'compact' | 'normal' | 'airy'
}

/** 字号阶的具名下标（唯一出处：不要在组件里写魔数） */
export const FONT_ROLE = {
  pageTitle: 0,
  subtitle: 1,
  heading: 2,
  subheading: 3,
  body: 4,
  bullet: 5,
  caption: 6,
  footer: 7,
} as const

const SANS = "'Inter Variable', 'Inter', system-ui, sans-serif"
const SERIF = "'Source Serif 4', Georgia, serif"

export const THEMES: Record<string, SlideTheme> = {
  graphite: {
    id: 'graphite',
    label: '石墨（默认）',
    dark: false,
    colors: {
      surface: '#FFFFFF',
      surfaceAlt: '#F4F5F7',
      text: '#17181A',
      muted: '#6E7276',
      brand: '#2F6FEB',
      accent2: '#E48B3C',
      accent3: '#3DA57A',
      accent4: '#B455A0',
      accent5: '#4AA8C8',
      accent6: '#C9A227',
      border: '#DDE1E7',
    },
    headingFont: SANS,
    bodyFont: SANS,
    fontSizes: [54, 28, 36, 24, 20, 18, 14, 12],
    radius: 8,
    density: 'normal',
  },
  paper: {
    id: 'paper',
    label: '纸张',
    dark: false,
    colors: {
      surface: '#FBFAF5',
      surfaceAlt: '#F2EFE6',
      text: '#26221C',
      muted: '#6E6659',
      brand: '#8E2318',
      accent2: '#B4682A',
      accent3: '#4C7A4A',
      accent4: '#6B5B95',
      accent5: '#3E7C8C',
      accent6: '#A8842C',
      border: '#D8D2C1',
    },
    headingFont: SERIF,
    bodyFont: SERIF,
    fontSizes: [52, 26, 34, 22, 19, 17, 14, 12],
    radius: 2,
    density: 'airy',
  },
  ocean: {
    id: 'ocean',
    label: '海洋',
    dark: false,
    colors: {
      surface: '#F3FAFD',
      surfaceAlt: '#E3F2F8',
      text: '#10262E',
      muted: '#4E6B75',
      brand: '#0E7490',
      accent2: '#1E9E8A',
      accent3: '#3B82C4',
      accent4: '#7C6FC4',
      accent5: '#D97706',
      accent6: '#0F766E',
      border: '#C9E2EA',
    },
    headingFont: SANS,
    bodyFont: SANS,
    fontSizes: [56, 28, 36, 24, 20, 18, 14, 12],
    radius: 12,
    density: 'normal',
  },
  sunrise: {
    id: 'sunrise',
    label: '日出',
    dark: false,
    colors: {
      surface: '#FFFBF5',
      surfaceAlt: '#FEEDD8',
      text: '#2A1F17',
      muted: '#7A6250',
      brand: '#C2410C',
      accent2: '#E48B3C',
      accent3: '#9A6700',
      accent4: '#9D4E7C',
      accent5: '#4E7C6B',
      accent6: '#B45309',
      border: '#F0DCC2',
    },
    headingFont: SANS,
    bodyFont: SANS,
    fontSizes: [58, 28, 36, 24, 20, 18, 14, 12],
    radius: 16,
    density: 'airy',
  },
  forest: {
    id: 'forest',
    label: '森林',
    dark: false,
    colors: {
      surface: '#F6FAF6',
      surfaceAlt: '#E6F1E6',
      text: '#16241A',
      muted: '#4F6B52',
      brand: '#2F7D46',
      accent2: '#7C9A2F',
      accent3: '#3E7C8C',
      accent4: '#9A6B2F',
      accent5: '#6B5B95',
      accent6: '#2F7D6B',
      border: '#CFE3CF',
    },
    headingFont: SANS,
    bodyFont: SANS,
    fontSizes: [54, 28, 36, 24, 20, 18, 14, 12],
    radius: 10,
    density: 'normal',
  },
  midnight: {
    id: 'midnight',
    label: '午夜',
    dark: true,
    colors: {
      surface: '#131A24',
      surfaceAlt: '#1C2531',
      text: '#F2F5F9',
      muted: '#9AA7B6',
      brand: '#5B9CFF',
      accent2: '#F0A45C',
      accent3: '#4FD1A5',
      accent4: '#D48AD4',
      accent5: '#5EC8E0',
      accent6: '#E8C468',
      border: '#2B3644',
    },
    headingFont: SANS,
    bodyFont: SANS,
    fontSizes: [56, 28, 36, 24, 20, 18, 14, 12],
    radius: 12,
    density: 'compact',
  },
}

/** 主题 id 全集（与后端 `THEMES` 一致） */
export const THEME_IDS = Object.keys(THEMES)

/** 取主题；未知 id 回落默认（容错口径 §4 边界 3，不报错） */
export function resolveTheme(themeId: string | null | undefined): SlideTheme {
  if (themeId && THEMES[themeId]) return THEMES[themeId]
  return THEMES.graphite
}

/** 密度 → 间距倍率（块间距的唯一来源） */
export function densityScale(theme: SlideTheme): number {
  if (theme.density === 'compact') return 0.85
  if (theme.density === 'airy') return 1.25
  return 1
}
