/**
 * `scripts/vitest_quiet.mjs` 的行为契约（对应后端 `scripts/pytest_quiet.py` 的同一思路）。
 *
 * 为什么值得测：这个脚本是 `pnpm test:coverage` 的唯一入口，它一旦把失败吞掉，
 * 前端覆盖率门禁就变成永真的橡皮图章——比「输出太长」严重得多。所以断言集中在两点：
 *   · 成功时输出必须**只有汇总**（否则 43 KB 的覆盖率明细表又回来了）；
 *   · 失败时退出码必须非 0 且保留断言差异（否则 CI 会绿着放行）。
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(here, '../..')
const script = path.join(frontendDir, 'scripts', 'vitest_quiet.mjs')

let tmpDirs: string[] = []

afterEach(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true })
  tmpDirs = []
})

/** 在 frontend 目录下写一个临时 spec，跑完即删。 */
function runWithSpec(source: string) {
  const dir = mkdtempSync(path.join(frontendDir, 'src', '__quiet_probe_'))
  tmpDirs.push(dir)
  const spec = path.join(dir, 'probe.test.ts')
  writeFileSync(spec, source, 'utf-8')

  const rel = path.relative(frontendDir, spec).split(String.fromCharCode(92)).join('/')
  const r = spawnSync(process.execPath, [script, 'run', rel], {
    cwd: frontendDir,
    encoding: 'utf8',
    timeout: 180_000,
  })
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

describe('vitest_quiet：成功路径', () => {
  it('只输出汇总行，不打印覆盖率明细表', () => {
    const { status, out } = runWithSpec(
      "import { describe, expect, it } from 'vitest'\ndescribe('ok', () => { it('passes', () => { expect(1).toBe(1) }) })\n",
    )

    expect(status).toBe(0)
    const lines = out.split('\n').filter((line) => line.trim())
    // 单行汇总：Test Files / Tests / Duration 挤在同一行
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('[vitest]')
    expect(lines[0]).toContain('passed')
    // 覆盖率明细表的特征是表头 `% Stmts` 与文件名行，成功时一条都不该出现
    expect(out).not.toContain('% Stmts')
    expect(out).not.toContain('Coverage report')
  })
})

describe('vitest_quiet：失败路径', () => {
  it('退出码非 0，且保留断言差异', () => {
    const { status, out } = runWithSpec(
      "import { describe, expect, it } from 'vitest'\ndescribe('bad', () => { it('fails', () => { expect(1).toBe(2) }) })\n",
    )

    // 最关键的断言：吞掉失败会让前端覆盖率门禁变成永真
    expect(status).not.toBe(0)
    expect(out).toContain('probe.test.ts')
    expect(out).toContain('toBe')
  })
})
