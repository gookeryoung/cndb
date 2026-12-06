/**
 * 字体资产一致性测试.
 *
 * 正文字体（Inter）、展示字体（Outfit）与等宽字体（JetBrains Mono）全部走 npm 运行时依赖：
 *   1. package.json 必须声明三个 @fontsource 依赖（离线部署随依赖安装，不引 CDN）
 *   2. 实际安装的 latin 子集字重文件必须存在且非空（按实际使用字重裁剪，见 ENTRY_WEIGHTS）
 *   3. 入口 main.tsx 必须按字重导入对应 CSS，否则字体不会被构建进产物
 *   4. 入口字体传输总量 ≤150 KB（ADR 0116 C4）
 *   5. public/fonts 不再保留本地字体文件（中文由系统字体回退）
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = [
  path.resolve(process.cwd(), '.'),
  path.resolve(process.cwd(), 'frontend'),
].find(p => existsSync(path.join(p, 'package.json'))) ?? ''

const FONT_PACKAGES = {
  outfit: { pkg: '@fontsource/outfit', family: 'outfit' },
  'jetbrains-mono': { pkg: '@fontsource/jetbrains-mono', family: 'jetbrains-mono' },
} as const

/** 入口实际引入的字重 —— 与 main.tsx 的 import 必须逐项一致（ADR 0116 C4 裁剪口径） */
const ENTRY_WEIGHTS: Record<keyof typeof FONT_PACKAGES, readonly number[]> = {
  outfit: [600, 700],
  'jetbrains-mono': [400],
}

/**
 * Inter 走 variable 字体（ADR 0222）：一个 `wght` 文件覆盖 100-900 全部字重。
 *
 * 实测 4 个静态字重 94.5 KiB → variable 47.1 KiB（省 50%），且以后要用 800/900
 * 也不用再加文件。`ENTRY_WEIGHTS.inter` 仍保留 4 个字重，用于约束「界面实际用哪些」
 * （语义约束不变），但文件体积按 variable 的单个 wght 文件计算。
 */
const INTER_VARIABLE = {
  pkg: '@fontsource-variable/inter',
  dir: path.join('node_modules', '@fontsource-variable/inter', 'files'),
  file: 'inter-latin-wght-normal.woff2',
} as const

const FONT_BUDGET_BYTES = 150 * 1024

/** 编辑器可选等宽字体：只在设置面板 / 编辑器 chunk 中按需加载，不计入首屏入口预算 */
const LAZY_EDITOR_FONT_PACKAGES = {
  'cascadia-code': { pkg: '@fontsource/cascadia-code', family: 'cascadia-code' },
  'maple-mono': { pkg: '@fontsource/maple-mono', family: 'maple-mono' },
} as const

const EDITOR_FONT_BUDGET_BYTES = 150 * 1024

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
}

describe('字体依赖与资产', () => {
  it.each(Object.values(FONT_PACKAGES))('$pkg 已声明为运行时依赖', ({ pkg: name }) => {
    expect(pkg.dependencies?.[name]).toBeTruthy()
  })

  it('静态 @fontsource/inter 已移除（variable 包取代，避免两份字体同时进产物）', () => {
    expect(pkg.dependencies?.['@fontsource/inter']).toBeUndefined()
  })

  it('@fontsource-variable/inter 已声明为运行时依赖', () => {
    expect(pkg.dependencies?.[INTER_VARIABLE.pkg]).toBeTruthy()
  })

  it('@fontsource-variable/inter 的 latin wght 文件已安装', () => {
    const variableFile = path.join(ROOT, INTER_VARIABLE.dir, INTER_VARIABLE.file)
    expect(existsSync(variableFile), `缺少 ${variableFile}`).toBe(true)
    expect(statSync(variableFile).size).toBeGreaterThan(1000)
    // 单个 wght 文件必须覆盖 100-900（否则「省一半」的前提不成立）
    const css = readFileSync(
      path.join(ROOT, 'node_modules', '@fontsource-variable/inter', 'wght.css'),
      'utf8',
    )
    expect(css).toMatch(/font-weight:\s*100 900/)
  })

  it.each(Object.values(FONT_PACKAGES))('$pkg 的 latin 字重文件均已安装', ({ pkg: name, family }) => {
    const dir = path.join(ROOT, 'node_modules', name, 'files')
    for (const weight of ENTRY_WEIGHTS[family]) {
      const file = path.join(dir, `${family}-latin-${weight}-normal.woff2`)
      expect(existsSync(file), `缺少 ${file}`).toBe(true)
      expect(statSync(file).size).toBeGreaterThan(1000)
    }
  })

  it('入口按实际使用字重导入三套字体的 latin 子集 CSS', () => {
    const main = readFileSync(path.join(ROOT, 'src/main.tsx'), 'utf8')
    // Inter：单个 variable wght.css 覆盖全部字重（ADR 0222）
    expect(main).toContain('@fontsource-variable/inter/wght.css')
    // 不得退回「逐字重静态引入」——那会把 47.1 KiB 重新变回 94.5 KiB
    expect(main).not.toContain('@fontsource/inter/latin-400.css')
    expect(main).not.toContain('@fontsource/inter/latin-500.css')
    // Outfit / JetBrains Mono 仍是静态字重（只有 2 / 1 个字重，variable 反而更大）
    for (const family of ['outfit', 'jetbrains-mono']) {
      for (const weight of ENTRY_WEIGHTS[family as keyof typeof ENTRY_WEIGHTS]) {
        expect(main).toContain(`@fontsource/${family}/latin-${weight}.css`)
      }
    }
    // 未使用的字重不得重新引入（防止体积无声反弹）
    expect(main).not.toContain('@fontsource/outfit/latin-400.css')
    expect(main).not.toContain('@fontsource/outfit/latin-500.css')
    expect(main).not.toContain('@fontsource/jetbrains-mono/latin-500.css')
    expect(main).not.toContain('@fontsource/jetbrains-mono/latin-600.css')
    expect(main).not.toContain('@fontsource/jetbrains-mono/latin-700.css')
  })

  it('入口字体 woff2 传输总量 ≤150 KB', () => {
    let total = 0
    for (const [family, config] of Object.entries(FONT_PACKAGES)) {
      if (family === 'inter') {
        // variable：一个文件覆盖 100-900，体积只算一份（ADR 0222）
        total += statSync(path.join(ROOT, INTER_VARIABLE.dir, INTER_VARIABLE.file)).size
        continue
      }
      const dir = path.join(ROOT, 'node_modules', config.pkg, 'files')
      for (const weight of ENTRY_WEIGHTS[family as keyof typeof ENTRY_WEIGHTS]) {
        total += statSync(path.join(dir, `${config.family}-latin-${weight}-normal.woff2`)).size
      }
    }
    expect(total).toBeLessThanOrEqual(FONT_BUDGET_BYTES)
  })

  it.each(Object.values(LAZY_EDITOR_FONT_PACKAGES))('$pkg（编辑器字体）已声明为运行时依赖', ({ pkg: name }) => {
    expect(pkg.dependencies?.[name]).toBeTruthy()
  })

  it.each(Object.values(LAZY_EDITOR_FONT_PACKAGES))('$pkg 的 latin-400 字体文件已安装', ({ pkg: name, family }) => {
    const file = path.join(ROOT, 'node_modules', name, 'files', `${family}-latin-400-normal.woff2`)
    expect(existsSync(file), `缺少 ${file}`).toBe(true)
    expect(statSync(file).size).toBeGreaterThan(1000)
  })

  it('编辑器字体只在专用模块中引入，不进入 main.tsx 首屏入口', () => {
    const lazy = readFileSync(path.join(ROOT, 'src/theme/editorFontAssets.ts'), 'utf8')
    const main = readFileSync(path.join(ROOT, 'src/main.tsx'), 'utf8')
    for (const [family, config] of Object.entries(LAZY_EDITOR_FONT_PACKAGES)) {
      expect(lazy).toContain(`@fontsource/${family}/latin-400.css`)
      expect(main).not.toContain(config.pkg)
    }
    expect(main).not.toContain('editorFontAssets')
  })

  it('编辑器字体 woff2 传输总量 ≤150 KB', () => {
    let total = 0
    for (const [family, config] of Object.entries(LAZY_EDITOR_FONT_PACKAGES)) {
      total += statSync(
        path.join(ROOT, 'node_modules', config.pkg, 'files', `${family}-latin-400-normal.woff2`),
      ).size
    }
    expect(total).toBeLessThanOrEqual(EDITOR_FONT_BUDGET_BYTES)
  })

  it('public/fonts 不再保留本地字体文件', () => {
    expect(existsSync(path.join(ROOT, 'public/fonts'))).toBe(false)
  })
})
