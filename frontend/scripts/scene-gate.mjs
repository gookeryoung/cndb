#!/usr/bin/env node
/**
 * 白板子应用门禁入口（ADR 0203 D7 / I5）。
 *
 * 主站两道门禁都只看 `dist/assets`：子应用落在 `dist/scene/` 对它们完全不可见。
 * 本脚本把子应用的自建门禁接进主站构建链（`pnpm build` 与 `make check-frontend`），
 * 让「沙箱」不等于「门禁盲区」。
 *
 * 检查内容（委托给 `scene-app/scripts/check-compat.mjs`，口径只写一份）：
 *  - 子应用产物存在（否则说明 scene:build 没跑）；
 *  - CSS 无 Chromium 81 越界写法（复用 `FORBIDDEN_IN_CSS`）；
 *  - 入口体积不超 `scene-app/scripts/scene-budget.json` 的上限。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '..')
const gate = path.join(root, 'scene-app', 'scripts', 'check-compat.mjs')
const outDir = path.join(root, 'public', 'scene')

if (!existsSync(outDir)) {
  console.error(
    '[scene-gate] 缺少 frontend/public/scene（子应用产物）。`pnpm build` 会自动先跑 `pnpm scene:build`；\n' +
      '            单独跑门禁前请先执行 `pnpm scene:build`。',
  )
  process.exit(1)
}

const result = spawnSync(process.execPath, [gate], { stdio: 'inherit' })
process.exit(result.status ?? 1)
