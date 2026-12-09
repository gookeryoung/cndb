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

/** 两档线色（ADR 0236 D1 / D3 / H25）。
 *
 * 单档线色无法同时表达「卡片分界要弱」与「输入框边界要清」—— 之前把控件级深灰
 * 用到了所有静态边界上，整页读起来像线框稿。拆成两档后：
 *
 * - **结构档**（`--cn-border` = `--cn-border-soft`）：卡片 / 列表 / 表格 / 方盒 / 分割线。
 *   浅色 `#d1d9e0`（`minimal` 保留自己的 `#d4d4d4`）、深色 `#30363d`。
 *   相对容器对比度 1.42–1.43:1，落在 I3 要求的 1.35–1.6:1 区间。
 * - **控件档**（`--cn-border-control`）：按钮 / 输入 / 选择 / 日期 / 数字 / 搜索。
 *   浅色 `#6e7781`、深色 `#8b949e`（即原来的单档取值）。
 *
 * 不再按主题色相派生边框，避免 10 套主题的边界线深浅 / 冷暖不一致。
 */
export function lineColors(mode: ThemeMode): { structural: string; control: string } {
  const dark = THEME_META[mode].isDark
  // 两套浅色主题保留自身结构档（D3）：
  // - minimal 整体灰度更浅，用 #d1d9e0 会偏重
  // - sepia 容器底偏暖（#fbf6ea），冷灰 #d1d9e0 实测仅 1.32:1 低于 I3 下限
  const structural = dark
    ? mode === 'oled'
      ? '#2d333b' // oled 容器是纯黑 #0a0a0a，#30363d 会到 1.62:1 越过 I3 上限
      : '#30363d'
    : mode === 'minimal'
      ? '#d4d4d4'
      : mode === 'sepia'
        ? '#d6cfc0'
        : '#d1d9e0'
  return { structural, control: dark ? '#8b949e' : '#6e7781' }
}

/** 控件档线色（保留旧名给调用方与单测：H25 之前这里返回的就是「唯一档」）。 */
export function lineColor(mode: ThemeMode): string {
  return lineColors(mode).control
}

export function getThemeConfig(mode: ThemeMode): ThemeConfig {
  const config = THEMES[mode]
  const rawToken = config.token ?? {}
  const lines = lineColors(mode)
  return {
    ...config,
    // 顺序：全局标尺 → 主题配色 → 线型归一化（1px + 两档中性线，ADR 0236 D1）
    // colorBorder 是 antd 的「控件边界」语义（输入 / 按钮），取控件档；
    // colorBorderSecondary / colorSplit 是「分隔 / 卡片」语义，取结构档。
    token: {
      ...baseTokens,
      ...rawToken,
      colorBorder: lines.control,
      colorBorderSecondary: lines.structural,
      colorSplit: lines.structural,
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

/* ─────────────── 主题表面色（H104 / ADR 0246 I1） ───────────────
 *
 * `--cn-bg-page` / `--cn-bg-container` 的字面值仍由 `index.css` 主题块声明（首帧无 JS 也要有底色），
 * 这里存一份同值的 TS 镜像，仅供派生计算；`theme.test.ts` 逐主题双向比对，漂移即失败。
 *
 * 为什么需要镜像：表面色 / 填充色要从「品牌色 × 页面底色」「文字色 × 容器底色」算出字面量，
 * 而纯 TS 派发不能读 CSS 变量（ThemeProvider 跑在 layout effect 里，读计算样式会强迫全文档重算）。
 */
export const THEME_SURFACES: Record<ThemeMode, { page: string; container: string }> = {
  modern: { page: '#f5f7fa', container: '#ffffff' },
  'github-light': { page: '#f6f8fa', container: '#ffffff' },
  minimal: { page: '#f4f4f4', container: '#ffffff' },
  ocean: { page: '#f0f8fa', container: '#ffffff' },
  forest: { page: '#f4f8f7', container: '#ffffff' },
  sepia: { page: '#efe7d2', container: '#fbf6ea' },
  sakura: { page: '#fdf5f9', container: '#ffffff' },
  'github-dark': { page: '#0d1117', container: '#161b22' },
  midnight: { page: '#100d1a', container: '#1d1830' },
  oled: { page: '#000000', container: '#0a0a0a' },
}

/** 逐通道线性插值（与 CSS `color-mix(in srgb, a p%, b)` 同口径，不含 alpha）。
 *
 * 不用运行时 `color-mix()` 表达式：① Chrome 81 不支持（ADR 0026）；
 * ② 字面量可在 TS 里直接算，`theme.test.ts` 能对对比度做断言。 */
function mixHex(a: string, pct: number, b: string): string {
  const hex = (v: string) => {
    const s = v.trim().replace('#', '')
    const full = s.length === 3 ? s.split('').map(c => c + c).join('') : s
    return [0, 2, 4].map(i => Number.parseInt(full.slice(i, i + 2), 16))
  }
  const [ra, ga, ba] = hex(a)
  const [rb, gb, bb] = hex(b)
  const w = Math.min(100, Math.max(0, pct)) / 100
  const ch = (x: number, y: number) => Math.min(255, Math.max(0, Math.round(x * w + y * (1 - w))))
  const to2 = (n: number) => n.toString(16).padStart(2, '0')
  return `#${to2(ch(ra, rb))}${to2(ch(ga, gb))}${to2(ch(ba, bb))}`
}

/** 派生的表面 / 填充色（ADR 0246 D1 / D2 的公式，唯一入口）。
 *
 * | 变量 | 公式 | 门槛 |
 * |---|---|---|
 * | `--cn-surface-sider` | 容器底（container） | 相对页面 ≥1.06（H104，ADR 0265 D6） |
 * | `--cn-fill-hover`    | 文本主色 6%% + 容器底 | 相对容器 ≥1.08（H105） |
 * | `--cn-fill-active`   | 品牌色 24%% + 容器底 | 相对容器 ≥1.35（H105） |
 *
 * 外壳不再按品牌色 + page 派生 tint（ADR 0265 D6）：那套值只有单测读，
 * 实际 `Layout.siderBg` 是 presets 手写的，10 套主题全部低于 H104。
 * hover 6% 时落在 1.11–1.16；24% 时激活落在 1.37–1.61（22% 时 sepia 仅 1.33 不达标）。
 */
export function surfaceColors(mode: ThemeMode): {
  sider: string
  hover: string
  active: string
} {
  const { container } = THEME_SURFACES[mode]
  const brand = THEMES[mode].token?.colorPrimary ?? '#1677ff'
  const ink = THEMES[mode].token?.colorTextBase ?? (THEME_META[mode].isDark ? '#e6edf3' : '#1f2937')
  return {
    sider: container,
    hover: mixHex(ink, 6, container),
    active: mixHex(brand, 24, container),
  }
}

/** 主题圆角以 CSS 变量下发，供 index.css 里手写的卡片/浮层复用。
 *  否则 10 套主题的 antd 组件圆角在变、CSS 里的卡片永远 8/10px 写死，同一页面出现两种圆角语言。 */
export function themeCssVars(mode: ThemeMode): Record<string, string> {
  const base = THEMES[mode].token?.borderRadius ?? RADIUS.base
  const { sm, lg } = radiusFamily(base)
  const lines = lineColors(mode)
  const siderBg = THEMES[mode].components?.Layout?.siderBg
  const surfaces = surfaceColors(mode)
  return {
    '--cn-radius-base': `${base}px`,
    '--cn-radius-sm': `${sm}px`,
    '--cn-radius-lg': `${lg}px`,
    // 结构档两变量同值（H25 保留），控件档独立成第三变量（ADR 0236 D1）
    '--cn-border': lines.structural,
    '--cn-border-soft': lines.structural,
    '--cn-border-control': lines.control,
    // H106：品牌色 / 表面色 / 填充色由本函数一处派生下发，index.css 主题块不再手写
    '--cn-brand-color': THEMES[mode].token?.colorPrimary ?? '#1677ff',
    '--cn-surface-sider': surfaces.sider,
    '--cn-fill-hover': surfaces.hover,
    '--cn-fill-active': surfaces.active,
    // H103：侧栏底色只有一个来源（`Layout.siderBg`），CSS 里的 `.cn-app-sider` 必须用它，
    // 不能再写 `--cn-bg-subtle` —— 两套取值在 oled 上就分家了（#050505 vs #000000），
    // 折叠条取 siderBg 而侧栏取 bg-subtle，同一条侧栏出现两个底色。
    ...(siderBg ? { '--cn-sider-bg': siderBg } : {}),
  }
}
