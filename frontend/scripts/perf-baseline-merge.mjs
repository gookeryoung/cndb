/** perf-baseline-merge.mjs — 把多台 runner 的读数分片合并为 `ci` 基线（ADR 0116 C1 / D13）.
 *
 * 背景（2026-12-01 实测）：同一份代码、同一天，普通 E2E job 的 `journeys` 读到
 * coldGrid 772ms，而单机采集 job 采到 996ms（3 轮 988/996/996，很稳）。差 224ms 不是
 * 抖动、也不是回归，而是 ADR 0116 D13 记录的跨机器方差 —— `perf-baseline-ci.mjs`
 * 的 `--runs N` 只在**一台**机器上重复，中位数天生是单机读数，重复多少轮都盖不住
 * 机器间差异。
 *
 * 所以采集拆两段：CI 矩阵里每台 runner 用 `perf-baseline-ci.mjs --out <dir>` 只采集
 * 并导出读数（artifact），本脚本负责把各分片合并后交给 `perf-baseline.mjs` 取中位数。
 * 样本同时覆盖多台机器，中位数才代表「门禁实际会落在什么机器上」。
 *
 * 用法：
 *   node scripts/perf-baseline-merge.mjs perf-runs --reason "4 台 runner × 2 轮中位数"
 *
 * 目录约定：`<runsDir>` 下每个子目录是一台 runner 的分片，里面是 `run-*.json`；
 * 也允许把分片文件直接平铺在 `<runsDir>` 里。所有读数必须是 `environment: "ci"`。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const baselineWriter = path.resolve(scriptDir, 'perf-baseline.mjs')
const REQUIRED_RUNS = 3

const argv = process.argv.slice(2)
const argValue = (flag) => {
  const index = argv.indexOf(flag)
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[index + 1] : null
}
const runsDir = argv.find((item) => !item.startsWith('--') && item !== argValue('--reason'))
const reason = argValue('--reason')

const fail = (message) => {
  console.error(`[perf-baseline-merge] ${message}`)
  process.exit(1)
}

if (!runsDir) fail('必须给出读数目录，例如：node scripts/perf-baseline-merge.mjs perf-runs --reason "..."')
if (!reason) fail('必须用 --reason "..." 说明基线来源（如「4 台 runner × 2 轮中位数」）')
if (!existsSync(runsDir)) fail(`读数目录不存在：${runsDir}`)

/** 递归收集所有 run-*.json（兼容「每个 runner 一个子目录」与「平铺」两种布局） */
function collect(dir) {
  const found = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) found.push(...collect(full))
    else if (/^run-.*\.json$/.test(entry)) found.push(full)
  }
  return found.sort()
}

const files = collect(runsDir)
if (files.length === 0) fail(`${runsDir} 下没有任何 run-*.json —— 检查各 runner 是否都成功导出读数`)

// 环境校验：混入 local 读数会让基线失真（与 perf-baseline.mjs 同口径，这里先给出可读的报错）
const shards = new Set()
for (const file of files) {
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail(`${file} 不是合法 JSON（${String(error)}）`)
  }
  if (data.environment !== 'ci') {
    fail(`${file} 的 environment 是 ${String(data.environment)}，多 runner 合并只接受 ci 读数`)
  }
  shards.add(path.dirname(file))
}
if (files.length < REQUIRED_RUNS) {
  fail(`合并后只有 ${files.length} 份读数，少于 ${REQUIRED_RUNS} 份 —— 样本不足会把抖动固化进门槛`)
}

console.log(
  `[perf-baseline-merge] 收集到 ${files.length} 份读数，来自 ${shards.size} 个分片目录`,
)

// 复用 perf-baseline.mjs：它已实现「同环境 N 份取中位数 + GATED_METRICS 白名单」，
// 这里不再重复一份取中位数的逻辑（同一规则只维护一处）。
const { spawnSync } = await import('node:child_process')
const result = spawnSync(
  process.execPath,
  [baselineWriter, ...files, '--reason', reason],
  { stdio: 'inherit' },
)
if (result.status !== 0) fail(`perf-baseline.mjs 退出码 ${String(result.status)}`)
console.log(`[perf-baseline-merge] 已合并 ${files.length} 份读数（${shards.size} 台 runner）写入 ci 基线`)
