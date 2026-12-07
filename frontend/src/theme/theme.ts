/** 主题配置聚合入口 — 10 种风格：
 * 浅色：modern / github-light / minimal / ocean / forest / sepia / sakura
 * 深色：github-dark / midnight / oled
 *
 * 具体 ThemeConfig 在 presets/{light,dark}.ts，元信息在 meta.ts，字体设置在 fonts.ts；
 * 本模块保留全部历史导出（含 loader / getThemeConfig），使既有导入路径不变。
 */

import type { ThemeConfig } from 'antd'

import { THEME_META, THEME_PREFERENCES } from './meta'
import type { ThemeMode, ThemePreference } from './meta'
import { RADIUS, radiusFamily } from './tokens'
import { baseTokens, compactComponents } from './presets/common'
import {
  modernTheme,
  githubLightTheme,
  minimalTheme,
  oceanTheme,
  forestTheme,
  sepiaTheme,
  sakuraTheme,
} from './presets/light'
import {
  githubDarkTheme,
  midnightTheme,
  oledTheme,
} from './presets/dark'

export { THEME_META, THEME_MODES, THEME_PREFERENCES, AUTO_LIGHT, AUTO_DARK } from './meta'
export type { ThemeMeta, ThemeMode, ThemePreference } from './meta'
export {
  DEFAULT_FONT_SETTINGS,
  FONT_SCALE_META,
  FONT_SCALES,
  loadFontSettings,
  resolveTextVars,
  saveFontSettings,
} from './fonts'
export type { FontScale, FontScaleMeta, FontSettings } from './fonts'
export {
  DEFAULT_EDITOR_SETTINGS,
  EDITOR_FONT_FAMILIES,
  EDITOR_FONT_META,
  EDITOR_FONT_SIZES,
  EDITOR_FONT_SIZE_LABEL,
  loadEditorSettings,
  saveEditorSettings,
} from './editorSettings'
export type {
  EditorFontFamily,
  EditorFontFamilyMeta,
  EditorFontSettings,
  EditorFontSize,
  EditorSettings,
  EditorSettingsPatch,
} from './editorSettings'
export {
  EDITOR_THEME_IDS,
  EDITOR_THEME_META,
  getEditorPalette,
  resolveEditorTheme,
} from './editorThemes'
export type {
  EditorPalette,
  EditorThemeId,
  EditorThemeMeta,
  ResolvedEditorThemeId,
} from './editorThemes'

/* ─────────────── Ant Design ThemeConfig ─────────────── */

export const THEMES: Record<ThemeMode, ThemeConfig> = {
  modern: modernTheme,
  'github-dark': githubDarkTheme,
  'github-light': githubLightTheme,
  minimal: minimalTheme,
  ocean: oceanTheme,
  forest: forestTheme,
  sepia: sepiaTheme,
  sakura: sakuraTheme,
  midnight: midnightTheme,
  oled: oledTheme,
}

/* ─────────────── 持久化 helpers ─────────────── */

/** 默认主题偏好 — loadThemeMode 兜底与主题页「恢复默认」共用单一来源.
 * 0066 C5：默认「跟随系统」，首次访问按系统明暗解析；用户显式选择后覆盖。 */
export const DEFAULT_THEME_MODE: ThemePreference = 'auto'

const THEME_KEY = 'cndb_theme'

/** 兼容老版本的 'light' / 'dark' 值 */
const LEGACY_MAP: Record<string, ThemeMode> = {
  light: 'modern',
  dark: 'github-dark',
}

export function loadThemeMode(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_KEY)
    if (!raw) return DEFAULT_THEME_MODE
    if (raw in LEGACY_MAP) return LEGACY_MAP[raw]
    if ((THEME_PREFERENCES as readonly string[]).includes(raw)) return raw as ThemePreference
  } catch { /* noop */ }
  return DEFAULT_THEME_MODE
}

export function saveThemeMode(mode: ThemePreference) {
  try { localStorage.setItem(THEME_KEY, mode) } catch { /* noop */ }
}

/** 各主题 Segmented 激活滑块（主题色底）上的可读前景色 — 亮度较高的主题色用深字保证对比.
 *  导出供 H102 单测遍历断言（ADR 0236 I2）：主色底 + 该前景色必须 ≥ 4.5:1。 */
export const SEGMENTED_ON_PRIMARY: Record<ThemeMode, string> = {
  modern: '#ffffff',
  'github-dark': '#0d1117',
  'github-light': '#ffffff',
  minimal: '#ffffff',
  ocean: '#ffffff',
  forest: '#ffffff',
  sepia: '#ffffff',
  sakura: '#ffffff',
  midnight: '#1d1830',
  oled: '#0a0a0a',
}

type ThemeComponents = NonNullable<ThemeConfig['components']>

/** 逐组件合并 token：`overrides` 中显式声明的键覆盖基础值，未声明的继承基础值。
 *  必须逐组件深合并——整体浅合并会让「主题里只写了 Table 配色」把 Table 的尺寸 token 全丢掉。 */
function mergeComponents(base: ThemeComponents, overrides?: ThemeComponents): ThemeComponents {
  const out: Record<string, Record<string, unknown>> = {}
  for (const [name, tokens] of Object.entries(base)) {
    out[name] = { ...(tokens as unknown as Record<string, unknown>) }
  }
  for (const [name, tokens] of Object.entries(overrides ?? {})) {
    out[name] = { ...(out[name] ?? {}), ...(tokens as unknown as Record<string, unknown>) }
  }
  return out as ThemeComponents
}

/** GitHub 线型统一色：浅色主题取 Primer muted 线色，深色主题取 GitHub Dark 的次级文字线色。
 *  不再按主题色相派生边框，避免 10 套主题的边界线深浅 / 冷暖不一致。 */
export function lineColor(mode: ThemeMode): string {
  return THEME_META[mode].isDark ? '#8b949e' : '#6e7781'
}

export function getThemeConfig(mode: ThemeMode): ThemeConfig {
  const config = THEMES[mode]
  const rawToken = config.token ?? {}
  const line = lineColor(mode)
  return {
    ...config,
    // 顺序：全局标尺 → 主题配色 → 线型归一化（所有主题统一 1px 中性线）
    token: {
      ...baseTokens,
      ...rawToken,
      colorBorder: line,
      colorBorderSecondary: line,
      colorSplit: line,
      lineWidth: 1,
    },
    components: mergeComponents(
      {
        ...compactComponents,
        // Segmented 激活滑块填充主题色 + 反色文字，强化激活项与未激活项的对比
        Segmented: {
          itemSelectedBg: config.token?.colorPrimary ?? '#1677ff',
          itemSelectedColor: SEGMENTED_ON_PRIMARY[mode],
        },
      },
      config.components,
    ),
  }
}

/** 主题圆角以 CSS 变量下发，供 index.css 里手写的卡片/浮层复用。
 *  否则 10 套主题的 antd 组件圆角在变、CSS 里的卡片永远 8/10px 写死，同一页面出现两种圆角语言。 */
export function themeCssVars(mode: ThemeMode): Record<string, string> {
  const base = THEMES[mode].token?.borderRadius ?? RADIUS.base
  const { sm, lg } = radiusFamily(base)
  const line = lineColor(mode)
  return {
    '--cn-radius-base': `${base}px`,
    '--cn-radius-sm': `${sm}px`,
    '--cn-radius-lg': `${lg}px`,
    '--cn-border': line,
    '--cn-border-soft': line,
  }
}
