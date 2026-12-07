/** 主题切换 Provider — 维护多主题状态并注入 antd ConfigProvider. */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { App as AntApp, ConfigProvider, theme as antdTheme } from 'antd'
import { StyleProvider, legacyLogicalPropertiesTransformer } from '@ant-design/cssinjs'
import zhCN from 'antd/locale/zh_CN'
import { supportsColorMix } from '@/compat/capabilities'
import {
  getThemeConfig, themeCssVars, loadThemeMode, saveThemeMode,
  loadFontSettings, saveFontSettings,
  loadEditorSettings, saveEditorSettings,
  FONT_SCALE_META, THEME_META, AUTO_LIGHT, AUTO_DARK, DEFAULT_EDITOR_SETTINGS, resolveTextVars,
  type ThemeMode, type ThemePreference, type FontScale, type FontSettings,
  type EditorSettings, type EditorSettingsPatch,
} from '@/theme/theme'
import { applyThemeMixVars } from '@/theme/themeMix'
import { WEIGHT } from '@/theme/tokens'

interface ThemeContextValue {
  /** 当前生效的实际主题（pref=auto 时为系统解析结果） */
  mode: ThemeMode
  /** 持久化的主题偏好（auto / 具体主题）— 设置页与快捷菜单据此回显 */
  pref: ThemePreference
  setMode: (m: ThemePreference) => void
  /** 当前主题是否深色 — 方便组件内做针对性分支 */
  isDark: boolean
  /** 字体设置（字号档位 / 全局加粗） */
  font: FontSettings
  setFontScale: (s: FontScale) => void
  setFontBold: (b: boolean) => void
  /** 编辑器外观设置（配色主题 / 等宽字体 / 字号） */
  editor: EditorSettings
  /** 局部更新编辑器设置并持久化 */
  updateEditorSettings: (patch: EditorSettingsPatch) => void
}

/** 系统当前是否偏好深色 — jsdom / 老内核无 matchMedia 时按浅色兜底. */
function systemPrefersDark(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined)

/** 主题切换过渡：挂在 documentElement 上的临时类名与过渡时长（与 index.css .theme-switching 对应） */
const THEME_SWITCHING_CLASS = 'theme-switching'
const SWITCH_MS = 200

/** Chrome 81 逻辑属性兼容转换器 — 固定引用，避免每次渲染新建数组导致 StyleProvider 重复处理样式 */
const LEGACY_TRANSFORMERS = [legacyLogicalPropertiesTransformer]

/** 清理所有可能的主题 class，只保留当前的 */
function applyBodyClass(mode: ThemeMode) {
  const allClasses = Object.values(THEME_META).map(t => t.bodyClass)
  const body = document.body
  allClasses.forEach(cls => body.classList.remove(cls))
  body.classList.add(THEME_META[mode].bodyClass)

  // 向后兼容：保留 theme-dark class 给老 CSS 规则
  body.classList.toggle('theme-dark', THEME_META[mode].isDark)
}

/** 把主题派生的圆角档位下发到 :root，index.css 里手写的卡片/浮层据此跟随主题 */
function applyThemeVars(mode: ThemeMode) {
  const root = document.documentElement
  const body = document.body
  for (const [name, value] of Object.entries(themeCssVars(mode))) {
    root.style.setProperty(name, value)
    // 边框变量同时写到 body：body 主题 class 也声明了同名变量，仅写 root 会被 body 覆盖。
    // 线条颜色需在所有主题间保持统一，故用 body 内联值压过主题 class。
    if (name === '--cn-border' || name === '--cn-border-soft' || name === '--cn-border-control') {
      body.style.setProperty(name, value)
    }
  }
}

/** 递归缩放 antd token 中所有字号类键（fontSize / fontSizeSM / contentFontSize / cellFontSize ...）。
 *
 * 只覆盖 `fontSize` 键，不动 padding / controlHeight / lineHeight：
 * 字号档位是「文本可读性」偏好，容器尺寸仍由主题与密度控制，避免整页被等比放成另一种布局。
 */
function scaleFontTokens<T>(input: T, factor: number): T {
  const walk = (key: string, value: unknown): unknown => {
    if (typeof value === 'number' && /fontsize/i.test(key)) {
      return Math.round(value * factor)
    }
    if (Array.isArray(value)) return value.map(item => walk(key, item))
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [childKey, childValue] of Object.entries(value)) {
        out[childKey] = walk(childKey, childValue)
      }
      return out
    }
    return value
  }
  return walk('', input) as T
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // 持久化层：用户偏好（auto / 具体主题），localStorage 只存这一层（0066 C1）
  const [pref, setPrefState] = useState<ThemePreference>(() => {
    const m = loadThemeMode()
    // 首次进入时把默认值也持久化，保证 localStorage 始终有值
    try {
      const raw = localStorage.getItem('cndb_theme')
      if (!raw) saveThemeMode(m)
    } catch { /* noop */ }
    return m
  })

  // 系统层：pref=auto 时按系统明暗解析生效主题；change 事件实时跟随（0066 C3）
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  const setMode = useCallback((m: ThemePreference) => {
    setPrefState(m)
    saveThemeMode(m)
  }, [])

  // 生效主题：auto 按系统解析（C4），具体偏好原样生效（C6）
  const mode: ThemeMode = pref === 'auto' ? (systemDark ? AUTO_DARK : AUTO_LIGHT) : pref

  const [font, setFontState] = useState<FontSettings>(loadFontSettings)

  const setFontScale = useCallback((s: FontScale) => {
    setFontState(prev => {
      const next = { ...prev, scale: s }
      saveFontSettings(next)
      return next
    })
  }, [])

  const setFontBold = useCallback((b: boolean) => {
    setFontState(prev => {
      const next = { ...prev, bold: b }
      saveFontSettings(next)
      return next
    })
  }, [])

  const [editor, setEditorState] = useState<EditorSettings>(loadEditorSettings)

  const updateEditorSettings = useCallback((patch: EditorSettingsPatch) => {
    setEditorState(prev => {
      const next = { ...prev, ...patch, font: { ...prev.font, ...patch.font } }
      saveEditorSettings(next)
      return next
    })
  }, [])

  // 用 layout effect：Chrome 81 的首帧必须已挂好主题 class 与变量，避免闪一下默认主题
  const mountedRef = useRef(false)
  useLayoutEffect(() => {
    const root = document.documentElement
    const firstMount = !mountedRef.current
    mountedRef.current = true
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // 过渡仅在支持 color-mix() 的内核生效：index.css 的 .theme-switching 块同样被
    // @supports (color-mix) 包裹，旧内核（Chrome 81）根本不挂过渡，因此这里既不必加类，
    // 也不必为「记录旧样式」强制回流 —— 那次全文档 style recalc + layout 纯属浪费，
    // 实测占主题切换时延的 ~14%（ADR 0117 C3）。
    // 首次挂载不做过渡（避免首屏从默认色渐变）；prefers-reduced-motion 不做动画；
    // 平时不挂该类，避免拖慢日常交互。
    const animate = !firstMount && !reducedMotion && supportsColorMix()
    let timer: number | undefined
    if (animate) {
      root.classList.add(THEME_SWITCHING_CLASS)
      void root.offsetHeight
    }
    applyBodyClass(mode)
    applyThemeVars(mode)
    // Chrome 81 没有 color-mix()：按刚挂好的主题变量重算 --cn-mix-* 兜底（现代内核直接跳过）。
    // 传 mode 作缓存键：配色只由主题决定，切回已访问过的主题直接复用字面量，省掉一次
    // getComputedStyle 触发的全文档样式重算（ADR 0117 D9）。
    applyThemeMixVars(undefined, mode)
    if (animate) {
      timer = window.setTimeout(() => root.classList.remove(THEME_SWITCHING_CLASS), SWITCH_MS + 80)
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      root.classList.remove(THEME_SWITCHING_CLASS)
    }
  }, [mode])

  // 字体设置：注入 body 基础字号与字重（antd 组件字号经 ConfigProvider token 下发）
  // 未开启加粗时显式写 400，避免 body 继承其他样式抬到 600
  useEffect(() => {
    const root = document.documentElement
    const basePx = FONT_SCALE_META[font.scale].px
    document.body.style.fontSize = `${basePx}px`
    document.body.style.fontWeight = String(font.bold ? WEIGHT.semibold : WEIGHT.regular)
    // 同步全部 --cn-text-*：CSS / 行内 style 里显式写字号的地方也跟随档位（否则只有继承字号的文本变化）
    for (const [name, value] of Object.entries(resolveTextVars(font.scale))) {
      root.style.setProperty(name, value)
    }
    root.style.setProperty('--cn-font-scale', String(basePx / FONT_SCALE_META.standard.px))
  }, [font])

  // 主题配置按 mode 记忆：避免无关渲染重建对象，导致 cssinjs 误判主题变化而全量重算样式
  const baseConfig = useMemo(() => getThemeConfig(mode), [mode])
  const isDark = THEME_META[mode].isDark

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode, pref, setMode, isDark,
      font, setFontScale, setFontBold,
      editor, updateEditorSettings,
    }),
    [mode, pref, setMode, isDark, font, setFontScale, setFontBold, editor, updateEditorSettings],
  )

  // cssVar 模式：antd 6 默认开启 CSS variables（组件样式引用 --ant-* 变量，切主题只更新
  // 变量值，不再全量重建样式 —— 主题切换卡顿的主修复），无需显式声明；
  // hashed 关闭减少类名与样式冗余
  const themeConfig = useMemo(() => {
    // antd 除 token.fontSize 外还有 fontSizeSM / fontSizeLG / Heading* 以及组件级 contentFontSize /
    // cellFontSize 等独立字号 token，只改 fontSize 会让这些元素「看起来没变」；统一按档位缩放。
    const fontPx = FONT_SCALE_META[font.scale].px
    const fontFactor = fontPx / FONT_SCALE_META.standard.px
    const scaledBase = scaleFontTokens(baseConfig, fontFactor)
    return {
      ...scaledBase,
      hashed: false as const,
      algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      // 字体设置覆盖主题 token 的字号/字重，其余 token（配色等）保持主题原值
      token: {
        ...scaledBase.token,
        fontSize: fontPx,
        // 强调字重默认 600，开启全局加粗时抬升一档到 700
        fontWeightStrong: font.bold ? WEIGHT.bold : WEIGHT.semibold,
      },
    }
  }, [baseConfig, isDark, font])

  return (
    <ThemeContext.Provider value={value}>
      {/* Chrome 81 不支持 :where() / 逻辑属性 / inset：
          hashPriority="high" 去掉 :where() 包裹，transformer 把逻辑属性转物理属性（ADR 0026 D2） */}
      <StyleProvider
        hashPriority="high"
        transformers={LEGACY_TRANSFORMERS}
      >
        <ConfigProvider
          locale={zhCN}
          theme={themeConfig}
          // antd 6 移除了 Tag 末尾默认外边距；全站布局（工具栏 / 卡片头 / 表格内标签组）
          // 依赖 v5 的 8px 间距口径，经 tag.styles 全局补回，避免逐处加 style（ADR 0074 P2）
          tag={{ styles: { root: { marginInlineEnd: 8 } } }}
        >
          <AntApp>{children}</AntApp>
        </ConfigProvider>
      </StyleProvider>
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}

/** 编辑器外观（主题明暗 + 编辑器设置）—— 无 Provider 时回退默认值。
 *
 * 编辑器组件会被独立挂载在单测 / 预览中，不强制要求 ThemeProvider；
 * 有 Provider 时随主题与设置变化重新渲染，保证切换即时生效。 */
export function useEditorAppearance(): { isDark: boolean; editor: EditorSettings } {
  const ctx = useContext(ThemeContext)
  return ctx
    ? { isDark: ctx.isDark, editor: ctx.editor }
    : { isDark: false, editor: DEFAULT_EDITOR_SETTINGS }
}
