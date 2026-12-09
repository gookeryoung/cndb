/**
 * theme 主题常量与持久化单元测试.
 *
 * 覆盖：THEME_MODES 完整性 / THEME_META 结构约束 / THEMES 全量覆盖 /
 * loadThemeMode（默认/legacy/合法/非法/异常）/ saveThemeMode / getThemeConfig。
 */

import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  THEMES,
  THEME_META,
  THEME_MODES,
  THEME_PREFERENCES,
  AUTO_LIGHT,
  AUTO_DARK,
  getThemeConfig,
  themeCssVars,
  THEME_SURFACES,
  loadThemeMode,
  saveThemeMode,
  FONT_SCALES,
  FONT_SCALE_META,
  DEFAULT_FONT_SETTINGS,
  DEFAULT_THEME_MODE,
  SEGMENTED_ON_PRIMARY,
  lineColors,
  loadFontSettings,
  saveFontSettings,
} from './theme'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('THEME_MODES / THEME_META / THEMES 结构约束', () => {
  it('THEME_MODES 含 10 个主题且无重复', () => {
    expect(THEME_MODES).toHaveLength(10)
    expect(new Set(THEME_MODES).size).toBe(10)
  })

  it('每个主题都有完整元信息，id 与 key 一致，bodyClass 全局唯一', () => {
    const bodyClasses = THEME_MODES.map(m => THEME_META[m].bodyClass)
    for (const m of THEME_MODES) {
      const meta = THEME_META[m]
      expect(meta.id).toBe(m)
      expect(meta.label.length).toBeGreaterThan(0)
      expect(meta.description.length).toBeGreaterThan(0)
      expect(typeof meta.isDark).toBe('boolean')
    }
    expect(new Set(bodyClasses).size).toBe(10)
  })

  it('THEMES 覆盖全部主题且每个都非空对象', () => {
    for (const m of THEME_MODES) {
      expect(THEMES[m]).toBeTruthy()
      expect(Object.keys(THEMES[m]).length).toBeGreaterThan(0)
    }
  })

  it('深色主题标识正确（github-dark / midnight / oled 为深色）', () => {
    expect(THEME_META['github-dark'].isDark).toBe(true)
    expect(THEME_META.midnight.isDark).toBe(true)
    expect(THEME_META.oled.isDark).toBe(true)
    expect(THEME_META.modern.isDark).toBe(false)
  })
})

describe('THEME_PREFERENCES / auto 虚拟档（0066）', () => {
  it('偏好集合 = auto + 全部实际主题，且不含重复', () => {
    expect(THEME_PREFERENCES).toHaveLength(11)
    expect(THEME_PREFERENCES[0]).toBe('auto')
    expect(new Set(THEME_PREFERENCES).size).toBe(11)
    for (const m of THEME_MODES) expect(THEME_PREFERENCES).toContain(m)
  })

  it('auto 不进 THEME_META / THEMES：虚拟档无 bodyClass 与 ThemeConfig（C2）', () => {
    expect('auto' in THEME_META).toBe(false)
    expect('auto' in THEMES).toBe(false)
  })

  it('auto 落点：浅色企业蓝、深色石墨（0265 C6）', () => {
    expect(AUTO_LIGHT).toBe('modern')
    expect(AUTO_DARK).toBe('github-dark')
    expect(THEME_META[AUTO_LIGHT].isDark).toBe(false)
    expect(THEME_META[AUTO_DARK].isDark).toBe(true)
  })

  it('默认主题偏好为 auto（C5）', () => {
    expect(DEFAULT_THEME_MODE).toBe('auto')
  })
})

describe('loadThemeMode', () => {
  it('无存储值时返回默认 auto（C5）', () => {
    expect(loadThemeMode()).toBe('auto')
  })

  it('兼容 legacy 值：light → modern，dark → github-dark', () => {
    localStorage.setItem('cndb_theme', 'light')
    expect(loadThemeMode()).toBe('modern')
    localStorage.setItem('cndb_theme', 'dark')
    expect(loadThemeMode()).toBe('github-dark')
  })

  it('合法主题值原样返回', () => {
    localStorage.setItem('cndb_theme', 'sakura')
    expect(loadThemeMode()).toBe('sakura')
  })

  it('auto 偏好值原样返回（C1：localStorage 存 auto 本身）', () => {
    localStorage.setItem('cndb_theme', 'auto')
    expect(loadThemeMode()).toBe('auto')
  })

  it('非法值回退默认 auto', () => {
    localStorage.setItem('cndb_theme', 'not-a-theme')
    expect(loadThemeMode()).toBe('auto')
  })

  it('localStorage 抛异常时回退默认 auto', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    expect(loadThemeMode()).toBe('auto')
  })
})

describe('saveThemeMode / getThemeConfig', () => {
  it('saveThemeMode 写入 localStorage', () => {
    saveThemeMode('forest')
    expect(localStorage.getItem('cndb_theme')).toBe('forest')
  })

  it('saveThemeMode 可写入 auto 并往返一致（C1）', () => {
    saveThemeMode('auto')
    expect(localStorage.getItem('cndb_theme')).toBe('auto')
    expect(loadThemeMode()).toBe('auto')
  })

  it('所有主题线色统一为 1px 两档中性线（ADR 0236 D1）', () => {
    for (const mode of THEME_MODES) {
      const { structural, control } = lineColors(mode)
      const config = getThemeConfig(mode)
      // 控件档：输入 / 按钮
      expect(config.token?.colorBorder, mode).toBe(control)
      // 结构档：卡片 / 列表 / 分割线
      expect(config.token?.colorBorderSecondary, mode).toBe(structural)
      expect(config.token?.colorSplit, mode).toBe(structural)
      expect(config.token?.lineWidth, mode).toBe(1)
    }
  })

  it('getThemeConfig 返回对应主题配置并注入 Segmented 强对比 token', () => {
    // 保留原主题 token / components，且 Segmented 激活滑块=主题色、文字=反色
    const modern = getThemeConfig('modern')
    const { colorBorder: _b, colorBorderSecondary: _bs, colorSplit: _cs, ...modernRaw } = THEMES.modern.token ?? {}
    expect(modern.token).toMatchObject(modernRaw)
    // ADR 0265 D8：企业蓝加深到 #1d4ed8（白字 6.70:1）
    expect(modern.components?.Segmented).toEqual({
      itemSelectedBg: '#1d4ed8',
      itemSelectedColor: '#ffffff',
    })
    // 高亮度主题色（极夜黑青色）激活文字用深色保证可读
    const oled = getThemeConfig('oled')
    expect(oled.components?.Segmented).toEqual({
      itemSelectedBg: '#22d3ee',
      itemSelectedColor: '#0a0a0a',
    })
    expect(oled.components?.Switch).toEqual(THEMES.oled.components?.Switch)
  })
})

describe('选中态底色可辨识性（H24 硬约束）', () => {
  const SELECTED_MIN_CONTRAST = 1.35
  const SELECTED_STRONG_MIN_CONTRAST = 1.5

  function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '')
  }

  /** 取某个主题最后一条包含容器底色的声明块（深色主题前面有共享组，后面才是个体覆盖） */
  function themeDeclarations(css: string, mode: (typeof THEME_MODES)[number]): string {
    const target = `body.${THEME_META[mode].bodyClass}`
    let block: string | null = null
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = match[1].split(',').map(selector => selector.trim())
      if (selectors.includes(target) && match[2].includes('--cn-bg-container')) {
        block = match[2]
      }
    }
    expect(block, `${mode} 缺少主题变量块`).not.toBeNull()
    return block as string
  }

  function readHex(block: string, name: string): string {
    const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    expect(match, `缺少 ${name}`).not.toBeNull()
    return match![1]
  }

  function relativeLuminance(hex: string): number {
    const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    const linear = channels.map(channel =>
      channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }

  function contrastRatio(a: string, b: string): number {
    const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
    return (high + 0.05) / (low + 0.05)
  }

  it('10 套主题都声明 --cn-bg-selected / -strong，文字选区与列表行使用语义变量', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
    for (const mode of THEME_MODES) {
      const block = themeDeclarations(stripComments(css), mode)
      expect(block, mode).toContain('--cn-bg-selected:')
      expect(block, mode).toContain('--cn-bg-selected-strong:')
    }
    expect(css).toContain('background-color: var(--cn-bg-selected-strong);')
    // 旧代码的 --cn-primary-bg 语义别名必须存在，否则内联选中背景会失效
    expect(css).toContain('--cn-primary-bg: var(--cn-bg-selected);')
    // 质量检查的列表行使用语义选中底色，而不是低对比度的浅混合
    const qcActive = css.match(/\.cn-qc-row--active\s*\{([^}]*)\}/)
    expect(qcActive?.[1]).toContain('background: var(--cn-bg-selected);')
  })

  it('CONSTRAINTS H24：普通选中 ≥1.35:1', () => {
    const css = stripComments(fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8'))
    for (const mode of THEME_MODES) {
      const block = themeDeclarations(css, mode)
      const container = readHex(block, '--cn-bg-container')
      const selected = readHex(block, '--cn-bg-selected')
      const strong = readHex(block, '--cn-bg-selected-strong')
      const selectedRatio = contrastRatio(container, selected)
      const strongRatio = contrastRatio(container, strong)
      expect(selectedRatio, `${mode} 普通选中行对比度 ${selectedRatio.toFixed(2)}`).toBeGreaterThanOrEqual(SELECTED_MIN_CONTRAST)
      expect(strongRatio, `${mode} 一级流程对比度 ${strongRatio.toFixed(2)}`).toBeGreaterThanOrEqual(SELECTED_STRONG_MIN_CONTRAST)
      expect(strongRatio, `${mode} 一级流程必须比普通选中更强`).toBeGreaterThanOrEqual(selectedRatio)
    }
  })
})

describe('主色可达性（H102 / ADR 0236 I2）', () => {
  /** WCAG 相对亮度（与 H24 用例同口径，不引第三方库） */
  function luminance(hex: string): number {
    const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    const linear = channels.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }
  function ratio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  it('10 套主题「主色底 + 规定前景色」≥ 4.5:1（13px 正文口径）', () => {
    for (const mode of THEME_MODES) {
      const primary = THEMES[mode].token?.colorPrimary
      expect(primary, `${mode} 缺 colorPrimary`).toBeTruthy()
      const r = ratio(primary as string, SEGMENTED_ON_PRIMARY[mode])
      // 主按钮与 Segmented 激活项都是「主色底 + 白/深字」，不达标就是不可读
      expect(r, `${mode} 主色 ${primary} 配前景 ${SEGMENTED_ON_PRIMARY[mode]} 仅 ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('ADR 0265 D8：企业蓝 / 青瓷换档，石墨深色主色 #3b82f6', () => {
    // 换档前的值（3.68 / 3.68 / 3.30）与换档后的值成对钉住：改错或回退都会红
    expect(THEMES.modern.token?.colorPrimary).toBe('#1d4ed8')
    expect(THEMES.ocean.token?.colorPrimary).toBe('#0e7490')
    expect(THEMES.forest.token?.colorPrimary).toBe('#0f766e')
    expect(THEMES['github-dark'].token?.colorPrimary).toBe('#3b82f6')
    expect(THEMES['github-dark'].token?.colorTextLightSolid).toBe('#0d1117')
    // 达标主题一律不动（改它们等于无收益的视觉扰动）
    expect(THEMES['github-light'].token?.colorPrimary).toBe('#0969da')
    expect(THEMES.minimal.token?.colorPrimary).toBe('#525252')
    expect(THEMES.sepia.token?.colorPrimary).toBe('#a16207')
    expect(THEMES.sakura.token?.colorPrimary).toBe('#db2777')
  })
})

describe('折叠条取主题色板（H103 / ADR 0236 I5）', () => {
  it('10 套主题的 Layout.triggerBg === siderBg，triggerColor 非空且不等于 antd 默认', () => {
    for (const mode of THEME_MODES) {
      const layout = THEMES[mode].components?.Layout as Record<string, string> | undefined
      expect(layout, `${mode} 缺 Layout 配置`).toBeTruthy()
      // 不声明就会落回 antd 默认 #002140，在 10 套主题上都是一条与主题无关的深蓝带
      expect(layout?.triggerBg, `${mode} 未声明 triggerBg`).toBe(layout?.siderBg)
      expect(layout?.triggerColor, `${mode} 未声明 triggerColor`).toBeTruthy()
      expect(layout?.triggerBg?.toLowerCase()).not.toBe('#002140')
    }
  })

  it('H103：侧栏底色只有一个来源 —— CSS 的 .cn-app-sider 取 --cn-sider-bg，不再写 --cn-bg-subtle', () => {
    // triggerBg 取 siderBg、而 .cn-app-sider 自己写 --cn-bg-subtle 时，两者在 oled 上就分家
    // （侧栏 #050505 / 折叠条 #000000）—— 同一条侧栏两个底色。e2e 能抳到，单测先抳。
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
    const rule = /\.cn-app-sider\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule, '未找到 .cn-app-sider 规则').toBeTruthy()
    // 只认主值：fallback 里留 --cn-bg-subtle 是给未下发变量的旧快照兜底，不算「各写一套」
    const background = /background\s*:\s*([^;]+);/.exec(rule)?.[1] ?? ''
    expect(background, '.cn-app-sider 主色值应取 --cn-sider-bg').toMatch(/var\(--cn-sider-bg\b/)

    for (const mode of THEME_MODES) {
      const siderBg = THEMES[mode].components?.Layout?.siderBg
      expect(siderBg, `${mode} 缺 siderBg`).toBeTruthy()
      // 变量必须与 Layout.siderBg 同值，否则 CSS 侧栏与 antd 折叠条仍然不同色
      expect(themeCssVars(mode)['--cn-sider-bg'], `${mode} --cn-sider-bg 未与 siderBg 对齐`).toBe(siderBg)
    }
  })
})

describe('界面线条硬约束（H25 / ADR 0236 I1 / I4）', () => {
  it('三变量两档：结构档两变量同值、控件档独立；lineWidth=1；CSS 不含 1.5px 静态描边', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
    for (const mode of THEME_MODES) {
      const vars = themeCssVars(mode)
      // 结构档：--cn-border 与 --cn-border-soft 同值（H25 保留的子句）
      expect(vars['--cn-border'], mode).toBe(vars['--cn-border-soft'])
      // 控件档：必须存在且与结构档不同（否则退回单档，D1 白做）
      expect(vars['--cn-border-control'], mode).toBeTruthy()
      expect(vars['--cn-border-control'], `${mode} 控件档不能等于结构档`).not.toBe(vars['--cn-border'])
      expect(getThemeConfig(mode).token?.lineWidth, mode).toBe(1)
    }
    expect(css).not.toMatch(/border[^:;{}]*:\s*1\.5px/)
  })

  it('ADR 0236 D3：结构档取值浅 #d1d9e0 / 深 #30363d，minimal·sepia·oled 保留自身取值', () => {
    // 三套例外都由 I3 的 1.35–1.6:1 区间倒逼出来（容器底特殊），不是随手放宽：
    // - minimal 灰度更浅（#ffffff 底，冷灰会偏重）
    // - sepia 容器底偏暖（#fbf6ea），冷灰仅 1.32:1
    // - oled 容器纯黑（#0a0a0a），#30363d 会到 1.62:1 越上限
    const EXCEPTION: Record<string, string> = {
      minimal: '#d4d4d4',
      sepia: '#d6cfc0',
      oled: '#2d333b',
    }
    for (const mode of THEME_MODES) {
      const { structural, control } = lineColors(mode)
      expect(structural, mode).toBe(EXCEPTION[mode] ?? (THEME_META[mode].isDark ? '#30363d' : '#d1d9e0'))
      expect(control, mode).toBe(THEME_META[mode].isDark ? '#8b949e' : '#6e7781')
    }
  })

  it('ADR 0236 I3：结构档相对容器对比度落在 1.35–1.6:1', () => {
    function luminance(hex: string): number {
      const ch = [1, 3, 5].map(s => parseInt(hex.slice(s, s + 2), 16) / 255)
      const lin = ch.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    }
    function ratio(a: string, b: string): number {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    // 容器底取各主题的实测值（与 index.css 主题块一致）；结构档取 lineColors 的派生结果
    const CONTAINER: Record<string, string> = {
      modern: '#ffffff',
      'github-light': '#ffffff',
      minimal: '#ffffff',
      ocean: '#ffffff',
      forest: '#ffffff',
      sepia: '#fbf6ea',
      sakura: '#ffffff',
      'github-dark': '#161b22',
      midnight: '#1d1830',
      oled: '#0a0a0a',
    }
    for (const mode of THEME_MODES) {
      const container = CONTAINER[mode]
      const { structural } = lineColors(mode)
      const r = ratio(container, structural)
      // 下限：表格行仍要读得清；上限：不能回到线框感
      expect(r, `${mode} 结构档对比度 ${r.toFixed(2)}`).toBeGreaterThanOrEqual(1.35)
      expect(r, `${mode} 结构档对比度 ${r.toFixed(2)}`).toBeLessThanOrEqual(1.6)
    }
  })

  it('ADR 0236 I4：getThemeConfig 的 colorBorder 取控件档，colorBorderSecondary/colorSplit 取结构档', () => {
    for (const mode of THEME_MODES) {
      const { structural, control } = lineColors(mode)
      const token = getThemeConfig(mode).token
      expect(token?.colorBorder, mode).toBe(control)
      expect(token?.colorBorderSecondary, mode).toBe(structural)
      expect(token?.colorSplit, mode).toBe(structural)
    }
  })

  it('ADR 0236 I3：页面底相对容器 ≥1.02:1，表面三级可分', () => {
    function luminance(hex: string): number {
      const ch = [1, 3, 5].map(s => parseInt(hex.slice(s, s + 2), 16) / 255)
      const lin = ch.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    }
    function ratio(a: string, b: string): number {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    // 三级底色（页面 / 容器 / 次底）实测值，与 index.css 主题块一一对应
    const SURFACES: Record<string, [string, string, string]> = {
      modern: ['#f5f7fa', '#ffffff', '#fafafa'],
      'github-light': ['#f6f8fa', '#ffffff', '#f6f8fa'],
      minimal: ['#f4f4f4', '#ffffff', '#f4f4f4'],
      ocean: ['#f0f8fa', '#ffffff', '#eef7f9'],
      forest: ['#f4f8f7', '#ffffff', '#eef6ef'],
      sepia: ['#efe7d2', '#fbf6ea', '#f3ecd9'],
      sakura: ['#fdf5f9', '#ffffff', '#fceff6'],
      'github-dark': ['#0d1117', '#161b22', '#0d1117'],
      midnight: ['#100d1a', '#1d1830', '#15121f'],
      oled: ['#000000', '#0a0a0a', '#000000'],
    }
    for (const mode of THEME_MODES) {
      const [page, container] = SURFACES[mode]
      const r = ratio(page, container)
      // 下限：页面底与容器必须能分开；不设上限（深色主题本来差距就更明显）
      expect(r, `${mode} 页面底/容器 ${r.toFixed(3)}`).toBeGreaterThanOrEqual(1.02)
    }
  })

  it('ADR 0236 D5：presets 不再手写线色（I4 单一派生入口）', () => {
    for (const file of ['presets/light.ts', 'presets/dark.ts']) {
      const src = fs.readFileSync(path.resolve(process.cwd(), `src/theme/${file}`), 'utf-8')
      // 被 theme.ts 覆盖的死值一律删净，否则下一个人会以为改它就能改视觉
      expect(src, `${file} 仍有 colorBorder 死值`).not.toMatch(/^\s*colorBorder:/m)
      expect(src, `${file} 仍有 colorSplit 死值`).not.toMatch(/^\s*colorSplit:/m)
    }
  })
})

describe('深色主题 Segmented 激活项可读性', () => {
  it('标签文字色兜底不得命中激活项，避免灰字压主题色滑块', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
    const offenders = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .flatMap(([, selector, body]) => {
        if (!/color\s*:\s*var\(--cn-text-secondary\)/.test(body)) return []
        return selector.split(',')
          .map(s => s.trim())
          .filter(s => s.includes('.ant-segmented-item-label') && !s.includes(':not(.ant-segmented-item-selected)'))
      })
    expect(offenders).toEqual([])
  })
})

describe('字体设置常量结构', () => {
  it('FONT_SCALES 含 4 个档位且 FONT_SCALE_META 全量覆盖、px 递增', () => {
    expect(FONT_SCALES).toHaveLength(4)
    expect(new Set(FONT_SCALES).size).toBe(4)
    for (const s of FONT_SCALES) {
      expect(FONT_SCALE_META[s].id).toBe(s)
      expect(FONT_SCALE_META[s].label.length).toBeGreaterThan(0)
      expect(FONT_SCALE_META[s].px).toBeGreaterThan(0)
    }
    const pxList = FONT_SCALES.map(s => FONT_SCALE_META[s].px)
    expect([...pxList].sort((a, b) => a - b)).toEqual(pxList)
  })

  it('默认字体设置为标准字号且不加粗', () => {
    expect(DEFAULT_FONT_SETTINGS).toEqual({ scale: 'standard', bold: false })
  })
})

describe('loadFontSettings', () => {
  it('无存储值时返回默认设置', () => {
    expect(loadFontSettings()).toEqual({ scale: 'standard', bold: false })
  })

  it('合法持久化值原样返回', () => {
    localStorage.setItem('cndb_font', JSON.stringify({ scale: 'large', bold: true }))
    expect(loadFontSettings()).toEqual({ scale: 'large', bold: true })
  })

  it('非法字号档位回退标准，bold 非布尔值回退默认', () => {
    localStorage.setItem('cndb_font', JSON.stringify({ scale: 'giant', bold: 'yes' }))
    expect(loadFontSettings()).toEqual({ scale: 'standard', bold: false })
  })

  it('JSON 损坏时回退默认设置', () => {
    localStorage.setItem('cndb_font', '{broken')
    expect(loadFontSettings()).toEqual({ scale: 'standard', bold: false })
  })

  it('localStorage 抛异常时回退默认设置', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    expect(loadFontSettings()).toEqual({ scale: 'standard', bold: false })
  })
})

describe('saveFontSettings', () => {
  it('写入 localStorage 且与 loadFontSettings 往返一致', () => {
    saveFontSettings({ scale: 'huge', bold: true })
    expect(JSON.parse(localStorage.getItem('cndb_font') ?? '')).toEqual({ scale: 'huge', bold: true })
    expect(loadFontSettings()).toEqual({ scale: 'huge', bold: true })
  })
})

describe('表面 / 交互 / 激活三级层次（H104 / H105 / ADR 0246 I1 / I2）', () => {
  function luminance(hex: string): number {
    const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    const linear = channels.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }
  function ratio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  it('H104：实际 siderBg 相对页面底 ≥1.06:1（10/10 观测，ADR 0265 D6）', () => {
    for (const mode of THEME_MODES) {
      const { page } = THEME_SURFACES[mode]
      const sider = THEMES[mode].components?.Layout?.siderBg
      expect(sider, `${mode} 缺 Layout.siderBg`).toBeTruthy()
      const cssSider = themeCssVars(mode)['--cn-surface-sider']
      expect(cssSider, `${mode} --cn-surface-sider 与实际 siderBg 分叉`).toBe(sider)
      const r = ratio(sider as string, page)
      expect(r, `${mode} 侧栏相对页面 ${r.toFixed(3)}`).toBeGreaterThanOrEqual(1.06)
    }
  })

  it('10 套主题顶栏 52px（0265 C1）', () => {
    for (const mode of THEME_MODES) {
      const layout = THEMES[mode].components?.Layout as Record<string, unknown> | undefined
      expect(layout?.headerHeight, `${mode} 顶栏高度分叉`).toBe(52)
    }
  })

  it('H105：hover 填充 ≥1.08:1、激活填充 ≥1.35:1（相对容器底）', () => {
    for (const mode of THEME_MODES) {
      const { container } = THEME_SURFACES[mode]
      const vars = themeCssVars(mode)
      const hover = ratio(vars['--cn-fill-hover'], container)
      const active = ratio(vars['--cn-fill-active'], container)
      expect(hover, `${mode} hover 填充 ${hover.toFixed(3)}`).toBeGreaterThanOrEqual(1.08)
      expect(active, `${mode} 激活填充 ${active.toFixed(3)}`).toBeGreaterThanOrEqual(1.35)
    }
  })

  it('H106：品牌色只有一处来源 —— themeCssVars 与 presets 的 colorPrimary 逐主题同值', () => {
    for (const mode of THEME_MODES) {
      const primary = THEMES[mode].token?.colorPrimary
      expect(primary, `${mode} 缺 colorPrimary`).toBeTruthy()
      expect(themeCssVars(mode)['--cn-brand-color'], `${mode} 品牌色与 presets 分叉`).toBe(primary)
    }
  })

  it('THEME_SURFACES 与 index.css 主题块逐主题同值（TS 镜像不得漂移）', () => {
    const css = fs
      .readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
    for (const mode of THEME_MODES) {
      const target = `body.${THEME_META[mode].bodyClass}`
      let block: string | null = null
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = match[1].split(',').map(s => s.trim())
        // `:root` 与 modern 共用一个块（首个主题块写作 `:root, body.theme-modern`）
        if ((selectors.includes(target) || (mode === 'modern' && selectors.includes(':root')))
          && match[2].includes('--cn-bg-container')) {
          block = match[2]
        }
      }
      expect(block, `${mode} 缺少主题变量块`).not.toBeNull()
      const read = (name: string) => block!.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1]
      expect(read('--cn-bg-page'), `${mode} --cn-bg-page 漂移`).toBe(THEME_SURFACES[mode].page)
      expect(read('--cn-bg-container'), `${mode} --cn-bg-container 漂移`).toBe(THEME_SURFACES[mode].container)
    }
  })

  it('H102 延伸：次要文字相对容器 ≥4.5:1（ocean / sakura 曾为 4.48 / 4.28）', () => {
    const css = fs
      .readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
    for (const mode of THEME_MODES) {
      const target = `body.${THEME_META[mode].bodyClass}`
      let block: string | null = null
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = match[1].split(',').map(s => s.trim())
        if ((selectors.includes(target) || (mode === 'modern' && selectors.includes(':root')))
          && match[2].includes('--cn-text-secondary')) {
          block = match[2]
        }
      }
      expect(block, `${mode} 缺少次要文字声明`).not.toBeNull()
      const read = (name: string) => block!.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))![1]
      const r = ratio(read('--cn-text-secondary'), read('--cn-bg-container'))
      expect(r, `${mode} 次要文字对比度 ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('H106：index.css 主题块不再手写派生色（品牌色 / 填充色已由 themeCssVars 下发）', () => {
    const css = fs
      .readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
    // `:root` 的那条是首帧兜底（ThemeProvider 尚未下发时的唯一来源），其余主题块不允许重复声明。
    // 首个主题块写作 `:root, body.theme-modern` —— 它与 :root 共享，属兜底块，跳过。
    const themeBlocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) => /body\.theme-[a-z-]+/.test(selector) && !/:root/.test(selector))
      .map(([, , body]) => body)
    for (const block of themeBlocks) {
      expect(block, '主题块不得再手写 --cn-brand-color').not.toContain('--cn-brand-color:')
    }
    // 兜底值必须存在（否则首帧无色）。`:root` 有两个块（标尺块 + 主题兜底块
    // `:root, body.theme-modern`），这里合并所有含 :root 的块再判定。
    const rootBlock = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) => selector.includes(':root'))
      .map(([, , body]) => body)
      .join('\n')
    expect(rootBlock).toContain('--cn-brand-color:')
    expect(rootBlock).toContain('--cn-fill-hover:')
    expect(rootBlock).toContain('--cn-fill-active:')
    expect(rootBlock).toContain('--cn-surface-sider:')
  })
})
