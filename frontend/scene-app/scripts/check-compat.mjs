#!/usr/bin/env node
/**
 * 子应用自建兼容 + 体积门禁（ADR 0203 D7 / I5）。
 *
 * 为什么必须自建：主站 `check-browser-compat.mjs` 与 `bundle-budget.mjs` 都只扫
 * `dist/assets`，子应用产物落在 `dist/scene/` 对它们是**完全不可见**的。不自建门禁
 * 就不是「解决了体积 / 兼容风险」，只是把它藏起来了（ADR Context #15）。
 *
 * 两件事：
 *  1. **CSS 兼容**：复用主站 `scripts/check-browser-compat.mjs` 导出的
 *     `FORBIDDEN_IN_CSS` 常量——同一份口径，不写第二份（否则两处漂移，门禁失去判别力）。
 *     引擎 CSS 面向现代内核（实测命中 `:focus-visible` / `inset`）：命中即**失败**，
 *     因为白板是可选功能，绝不允许它把 Chrome 81 白屏带进主站。
 *  2. **体积上限**：入口 JS + 全部 CSS 的 gzip 合计不得超过 `SIZE_BUDGET_BYTES`。
 *     超限必须显式带 `--reason` 上调，与服务端 `--set-budget` 的「涨体积要留证」同口径。
 *
 * 用法：
 *   node scripts/check-compat.mjs                 # 校验（CI / make check-frontend）
 *   node scripts/check-compat.mjs --update --reason "..."   # 上调体积上限并落盘理由
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { FORBIDDEN_IN_CSS } from '../../scripts/browser-compat-rules.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(scriptDir, '..')
const outDir = path.resolve(appDir, '../public/scene')
const budgetPath = path.join(scriptDir, 'scene-budget.json')

const argv = process.argv.slice(2)
const argValue = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null
}
const doUpdate = argv.includes('--update')
const reason = argValue('--reason')

/** 入口脚本路径：**从 index.html 解析**（ADR 0224 起入口也带 hash，不再固定 index.js）。
 *
 *  写死 `index.js` 会让门禁在「入口带 hash」后直接失效（找不到文件就退出），
 *  而它正是只跑在 CI 尾部的体积门禁 —— 失效会静默放过体积回归。 */
function resolveEntryScript() {
  const htmlPath = path.join(outDir, 'index.html')
  if (!existsSync(htmlPath)) return null
  const html = readFileSync(htmlPath, 'utf8')
  const m = /<script[^>]+src="\.?\/?([^"]+\.js)"/.exec(html)
  if (!m) return null
  const candidate = path.join(outDir, m[1].replace(/^\.\//, ''))
  return existsSync(candidate) ? candidate : null
}

const entryScript = resolveEntryScript()
if (!entryScript) {
  console.error(
    '[scene-compat] 未找到子应用入口产物（frontend/public/scene/index.html + 其引用的 JS），请先执行 pnpm scene:build',
  )
  process.exit(1)
}

// ── 1. CSS 兼容（与主站同一份口径）────────────────────────────────
const cssFiles = []
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (entry.name.endsWith('.css')) cssFiles.push(full)
  }
}
walk(outDir)

if (cssFiles.length === 0) {
  console.error('[scene-compat] 子应用没有 CSS 产物，构建是否完整？')
  process.exit(1)
}

const cssErrors = []
for (const file of cssFiles) {
  const css = readFileSync(file, 'utf8')
  for (const { re, label } of FORBIDDEN_IN_CSS) {
    // 常量里的正则带 /g，复用前重置 lastIndex，避免跨文件漏检
    re.lastIndex = 0
    const hits = css.match(re)
    if (hits) cssErrors.push(`${path.relative(outDir, file)} 含 ${label}：${hits.length} 处`)
  }
}

if (cssErrors.length) {
  console.error('[scene-compat] 子应用 CSS 未通过 Chromium 81 基线（ADR 0026 / 0203 D7）：')
  for (const line of cssErrors) console.error(`  - ${line}`)
  console.error(
    '\n处置顺序：① 先确认引擎是否提供基线降级构建；② 若不可降级，则白板在 Chrome 81 上' +
      '必须显式降级为只读静态 SVG（ADR 0203 D7 的 C 路线），并回写 ADR；③ 不得放宽本门禁。',
  )
  process.exit(1)
}

// ── 2. 体积上限 ──────────────────────────────────────────────────
/** 只统计**入口闭包必须下载**的部分：入口 JS + 全部 CSS。
 *  按需 chunk（引擎的 mermaid 方言 / 语言包 / 字体）不计入——它们只在用到时才请求。 */
const gz = (file) => gzipSync(readFileSync(file)).length
const entryBytes = gz(entryScript)
const cssBytes = cssFiles.reduce((sum, file) => sum + gz(file), 0)
const actual = entryBytes + cssBytes

const budget = existsSync(budgetPath)
  ? JSON.parse(readFileSync(budgetPath, 'utf8'))
  : { limitBytes: 0, reason: '（未初始化）', updatedAt: '', entryBytes: 0, cssBytes: 0 }

if (doUpdate) {
  if (!reason) {
    console.error('[scene-compat] 上调体积上限必须说明原因：--reason "为什么必须增长"')
    process.exit(1)
  }
  // 上限留 10% 余量，避免每次小改都要改数字
  const limitBytes = Math.ceil((actual * 1.1) / 1024) * 1024
  writeFileSync(
    budgetPath,
    `${JSON.stringify(
      {
        _readme:
          '白板沙箱子应用的入口体积上限（gzip 字节 = 入口 JS + 全部 CSS）。只由 scripts/check-compat.mjs --update --reason 修改。' +
          '按需 chunk（mermaid 方言 / 语言包 / 字体）不计入。',
        limitBytes,
        entryBytes,
        cssBytes,
        reason,
        updatedAt: new Date().toISOString().slice(0, 10),
      },
      null,
      2,
    )}\n`,
  )
  console.log(`[scene-compat] 上限已更新：${limitBytes} B（实测 ${actual} B）`)
  process.exit(0)
}

const kib = (n) => `${(n / 1024).toFixed(1)} KiB`
if (budget.limitBytes > 0 && actual > budget.limitBytes) {
  console.error(
    `[scene-compat] 子应用入口体积超上限：实测 ${kib(actual)} / 上限 ${kib(budget.limitBytes)}` +
      `（入口 JS ${kib(entryBytes)} + CSS ${kib(cssBytes)}）`,
  )
  console.error('处置顺序：① 先检查是否把按需 chunk 静态引进了入口；② 再谈上调上限（--update --reason）。')
  process.exit(1)
}

console.log(
  `[scene-compat] ok：CSS ${cssFiles.length} 个文件无基线违规；入口体积 ${kib(actual)}` +
    (budget.limitBytes ? ` / 上限 ${kib(budget.limitBytes)}` : '（未设上限）'),
)
