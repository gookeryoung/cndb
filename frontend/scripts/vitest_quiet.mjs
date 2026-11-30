/**
 * Run vitest and print one line on success, the full report only on failure.
 * 
 * Why this exists
 * ---------------
 * ``vitest run --coverage`` with the ``text`` reporter prints a per-file coverage table for **every
 * file in the repo**, not just the ones under test. Measured on a single directory
 * (``src/pages/home``, 21 tests): **43 KB** of output. The coverage gate itself never reads that
 * table — ``scripts/check-coverage.mjs`` reads ``coverage/coverage-summary.json``. So the table is
 * pure context cost for an agent, and it is printed on every green run.
 * 
 * Split, same as ``scripts/pytest_quiet.py``: **success → one line; failure → everything**. The
 * coverage numbers that matter (the gate's own pass/fail and the failing metric) come from
 * ``check-coverage.mjs``, which is chained after vitest by ``pnpm test:coverage``.
 * 
 * Usage::
 * 
 *     node scripts/vitest_quiet.mjs run src/pages/home --coverage
 *     VITEST_VERBOSE=1 node scripts/vitest_quiet.mjs run          # stream instead of capture
 */


import { spawnSync } from 'node:child_process'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(here, '..')

/** vitest 的最终汇总：`Test Files  1 passed (1)` / `Tests  21 passed (21)` */
const SUMMARY = /^\s*(Test Files|Tests|Duration)\s+/
const NOISE = /^\s*(RUN\s+v|$)/

function main() {
  const verbose = process.env.VITEST_VERBOSE === '1'
  const args = ['exec', 'vitest', ...process.argv.slice(2)]

  if (verbose) {
    const r = spawnSync('pnpm', args, { cwd: frontendDir, stdio: 'inherit', shell: true })
    return r.status ?? 1
  }

  const r = spawnSync('pnpm', args, {
    cwd: frontendDir,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`

  if (r.status === 0) {
    // 成功只打汇总三行（Test Files / Tests / Duration），其余全是进度与覆盖率明细表
    const lines = out
      .split('\n')
      .filter((line) => SUMMARY.test(line) && !NOISE.test(line))
      .map((line) => line.trim())
    const summary = lines.length ? lines.join(' | ') : 'passed (no summary; VITEST_VERBOSE=1 for detail)'
    console.log(`[vitest] ${summary}`)
    return 0
  }

  // 失败：原样输出（vitest 的失败块包含文件、用例名与断言差异，一条都不能少）
  process.stdout.write(out)
  return r.status ?? 1
}

process.exit(main())
