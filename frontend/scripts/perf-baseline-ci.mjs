/** perf-baseline-ci.mjs — 在 CI runner 上连续采集性能旅程并写入 `ci` 基线（ADR 0116 C1）.
 *
 * `perf-baseline.mjs` 只负责「合并已有读数」；CI 一次 job 只产出一份
 * `test-results/perf/journeys.json`，凑不出中位数。本脚本负责补齐采集环节：
 *
 *   1. 连续运行 N 轮 `tests/e2e/perf`（默认 10 轮，ADR 0116 下一步口径）；
 *   2. 每轮结束后把 `journeys.json` 快照到 `test-results/perf-baseline-runs/`；
 *   3. 全部成功后调用 `perf-baseline.mjs`，按同环境 N 轮中位数写入 `baselines.json`。
 *
 * 任一轮失败立即中止且不写基线，避免用残缺样本抬高/压低门槛。
 *
 * 用法（CI job 内）：
 *   pnpm perf:baseline:ci
 *   pnpm perf:baseline:ci --runs 10 --reason "CI 首轮基线"
 *   pnpm perf:baseline:ci --runs 1 --dry-run      # 只验证采集链路，不写文件
 *   pnpm perf:baseline:ci --runs 2 --out perf-runs/shard-1   # 只采集，导出读数供合并
 *
 * 约束：
 *  - 默认只允许在 CI 环境执行（`CI=true`）：本机/沙箱读数与 runner 差异大，
 *    混写会让基线失真；本地调试可显式加 `--allow-non-ci`。
 *  - 写基线至少 3 轮（`perf-baseline.mjs` 也会再校验一次）。
 *
 * ## 为什么支持「多 runner 采样」（--out）
 *
 * 2026-12-01 实测：同一份代码、同一天，普通 E2E job 的 `journeys` 读到 coldGrid 772ms，
 * 而本 job（**另一台 runner**）采到 996ms（3 轮 988/996/996，很稳，说明那台机器整体偏慢）。
 * 差 224ms 不是抖动、也不是回归，而是 ADR 0116 D13 记录的跨机器方差——`--runs N` 只在
 * **一台**机器上重复，中位数天生是单机读数，重复多少轮都盖不住机器间差异。
 *
 * 所以采集拆成两段：矩阵里每台 runner 用 `--out <dir>` 只采集并导出读数（artifact），
 * 再由一个汇总 job 把所有分片合并后跑 `perf-baseline.mjs` 取中位数。样本同时覆盖
 * 多台机器，中位数才代表「门禁实际会落在什么机器上」。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(scriptDir, '..')
// 每轮快照不能放 test-results 下：Playwright 启动时会清空该目录，跨轮快照会丢
const runsDir = path.join(tmpdir(), 'cndb-perf-baseline-runs')
const journeysPath = path.resolve(frontendDir, 'test-results/perf/journeys.json')
const baselineWriter = path.resolve(scriptDir, 'perf-baseline.mjs')

const argv = process.argv.slice(2)
const argValue = (flag) => {
  const index = argv.indexOf(flag)
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : null
}
const runs = Number(argValue('--runs') ?? '10')
/** 只采集并导出读数到该目录（多 runner 采样模式：由汇总 job 合并），不写 baselines.json */
const outDir = argValue('--out')
const dryRun = argv.includes('--dry-run')
const allowNonCi = argv.includes('--allow-non-ci')
const reason = argValue('--reason') ?? `CI 连续 ${runs} 轮中位数`

const fail = (message) => {
  console.error(`[perf-baseline-ci] ${message}`)
  process.exit(1)
}

if (!Number.isInteger(runs) || runs < 1) fail(`--runs 必须是正整数（收到 ${String(runs)}）`)
// 「至少 3 轮」只约束**直接写基线**的场景。`--out` 是多机采样：样本数由矩阵决定
// （4 台 × N 轮），单台跑 1 轮完全合法，样本量由合并端的 perf-baseline-merge 把关。
if (!dryRun && !outDir && runs < 3) {
  fail(`写基线至少需要 3 轮（收到 ${runs} 轮）——单次读数会把抖动固化进门槛`)
}

const isCi = Boolean(process.env.CI) && process.env.CI !== 'false' && process.env.CI !== '0'
if (!isCi && !allowNonCi) {
  fail('当前不在 CI 环境（CI 未置位）。本机读数请用 perf-baseline.mjs 手动合并，或加 --allow-non-ci 明确承担风险')
}

/** 运行子进程并继承输出；非 0 退出码直接拒绝 */
function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: frontendDir, env, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} ${args.join(' ')} 退出码 ${String(code)}`))
    })
  })
}

/** 等待读数文件落盘：pnpm 退出与 Playwright 最后一次同步写之间有极短窗口 */
async function waitForFile(file, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(file)) {
    if (Date.now() > deadline) return false
    await delay(100)
  }
  return true
}

/** 读取一轮读数，打印关键指标便于在 CI 日志里观察抖动 */
async function summarize(file, round) {
  const data = JSON.parse(await readFile(file, 'utf8'))
  const cold = data.coldGrid ?? {}
  console.log(
    `[perf-baseline-ci] 第 ${round}/${runs} 轮完成 · environment=${String(data.environment)}` +
      ` · coldGrid.lcp=${String(cold.lcp ?? '-')}ms` +
      ` · coldGrid.longTaskMax=${String(cold.longTaskMax ?? '-')}ms`,
  )
  return data
}

async function main() {
  await rm(runsDir, { recursive: true, force: true })
  await mkdir(runsDir, { recursive: true })

  // 不能 spawn 裸命令 `pnpm` / `pnpm.cmd`：Windows 上 Node 25 对 .cmd 直接 spawn
  // 会抛 EINVAL（需要 shell:true，但那会引入参数拼接风险），仓库已有约定是
  // 用 process.execPath 直接跑 CLI 入口（同 scripts/e2e-affected.mjs）。
  const playwrightCli = createRequire(import.meta.url).resolve('@playwright/test/cli')

  const runFiles = []
  // 采集模式：让 spec 跳过与基线的比对（只写读数）。不置位的话本脚本会自指：
  // 基线偏紧 => 断言失败 => 中止 => 新基线永远采不出来（2026-11-29 卡死点）。
  const captureEnv = { ...process.env, PERF_BASELINE_CAPTURE: '1' }
  for (let round = 1; round <= runs; round += 1) {
    await run(
      process.execPath,
      [playwrightCli, 'test', '--project=chromium-authed', 'tests/e2e/perf', '--workers=1'],
      captureEnv,
    )
    if (!(await waitForFile(journeysPath))) {
      fail(`第 ${round} 轮未产出 ${journeysPath}（检查 perf 用例是否被跳过）`)
    }
    const snapshot = path.join(runsDir, `run-${round}.json`)
    await copyFile(journeysPath, snapshot)
    await summarize(snapshot, round)
    runFiles.push(snapshot)
  }

  if (dryRun) {
    console.log(`[perf-baseline-ci] --dry-run：${runFiles.length} 轮采集完成，未写入 baselines.json`)
    console.log(`[perf-baseline-ci] 快照目录：${runsDir}`)
    return
  }

  // 多 runner 采样模式：只把读数导出到指定目录，由汇总 job 统一合并。
  // 每轮一个文件（而不是合成一份），让合并端仍按「N 份读数取中位数」的老口径工作。
  if (outDir) {
    const target = path.resolve(frontendDir, outDir)
    await rm(target, { recursive: true, force: true })
    await mkdir(target, { recursive: true })
    for (const [index, file] of runFiles.entries()) {
      await copyFile(file, path.join(target, `run-${index + 1}.json`))
    }
    console.log(
      `[perf-baseline-ci] --out：${runFiles.length} 轮读数已导出到 ${target}（未写 baselines.json，交由汇总 job 合并）`,
    )
    return
  }

  await run(process.execPath, [baselineWriter, ...runFiles, '--reason', reason])
  console.log(`[perf-baseline-ci] 已写入 ci 基线（${runFiles.length} 轮中位数）；快照保留在 ${runsDir}`)
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)))
