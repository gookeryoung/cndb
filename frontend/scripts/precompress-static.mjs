#!/usr/bin/env node
/**
 * 为前端构建产物生成 Brotli 预压缩副本（ADR 0220 P1）.
 *
 * 为什么用 Node 而不是 Python：预压缩发生在 `vite build` 的收尾（`sync-static` 插件），
 * 而 CI 的 Frontend Build job 是**纯 Node 环境**（没有 uv / Python）。最初用 Python
 * 实现，CI 直接 `spawnSync uv ENOENT` —— 构建挂掉（好在失败得明显，没有静默退化）。
 * Node 内置 `zlib.brotliCompressSync` 能力等价，零额外依赖。
 *
 * 为什么 q11：静态资源内容哈希命名、内容永不变化，压一次就够。实测 618 KiB 的文件
 * q11 需要 ~617 ms —— 放在请求路径上会打死单 worker（ADR 0218），放在构建里只付一次。
 *
 * 用法：
 *   node scripts/precompress-static.mjs <dir> [<dir> ...]
 *   node scripts/precompress-static.mjs dist --quality 11 --quiet
 *
 * 退出码：0 = 成功（含无可处理文件），1 = 有文件压缩失败（构建应中断）。
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/** 值得预压缩的扩展名（文本类；已压缩格式不在此列） */
const TARGET_EXTENSIONS = new Set(['.js', '.css', '.svg', '.json', '.html', '.xml', '.txt', '.map'])

/** 不处理的目录 */
const SKIP_DIRS = new Set(['node_modules', '.git'])

const DEFAULT_QUALITY = 11

/** 列出需要预压缩的文件（跳过 `.br` 自身与不支持的类型） */
function iterTargets(root) {
  const targets = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      const ext = path.extname(entry.name).toLowerCase()
      if (!TARGET_EXTENSIONS.has(ext)) continue
      targets.push(full)
    }
  }
  walk(root)
  return targets.sort()
}

/** 为单个文件生成 `<name>.br`；返回 [原始字节, 压缩后字节] */
function compressFile(file, quality) {
  const target = `${file}.br`
  const raw = readFileSync(file)
  // 增量构建：已有且不比源文件旧的 .br 直接复用
  if (existsSync(target) && statSync(target).mtimeMs >= statSync(file).mtimeMs) {
    return [raw.length, statSync(target).size]
  }
  const compressed = zlib.brotliCompressSync(raw, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  })
  writeFileSync(target, compressed)
  return [raw.length, compressed.length]
}

function precompress(root, { quality = DEFAULT_QUALITY } = {}) {
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`目录不存在: ${root}`)
  }
  const targets = iterTargets(root)
  let rawTotal = 0
  let compressedTotal = 0
  let failed = 0
  for (const file of targets) {
    try {
      const [raw, compressed] = compressFile(file, quality)
      rawTotal += raw
      compressedTotal += compressed
    } catch (error) {
      failed += 1
      console.error(`[precompress] 压缩失败 ${file}: ${error.message}`)
    }
  }
  return { files: targets.length, rawBytes: rawTotal, brotliBytes: compressedTotal, failed }
}

function main(argv) {
  const dirs = []
  let quality = DEFAULT_QUALITY
  let quiet = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--quality') {
      quality = Number(argv[++i])
      if (!Number.isInteger(quality) || quality < 0 || quality > 11) {
        console.error(`[precompress] --quality 必须在 0..11（收到 ${argv[i]}）`)
        return 1
      }
    } else if (arg === '--quiet') {
      quiet = true
    } else {
      dirs.push(arg)
    }
  }
  if (dirs.length === 0) {
    console.error('[precompress] 至少需要一个目录')
    return 1
  }

  let exitCode = 0
  for (const dir of dirs) {
    let stats
    try {
      stats = precompress(dir, { quality })
    } catch (error) {
      console.error(`[precompress] ${error.message}`)
      return 1
    }
    if (stats.files === 0) {
      if (!quiet) console.log(`[precompress] ${dir}: 无可处理文件`)
      continue
    }
    const ratio = stats.rawBytes ? (stats.brotliBytes / stats.rawBytes) * 100 : 0
    console.log(
      `[precompress] ${dir}: ${stats.files} 个文件 `
      + `${(stats.rawBytes / 1024).toFixed(1)} KiB → ${(stats.brotliBytes / 1024).toFixed(1)} KiB `
      + `(${ratio.toFixed(1)}%)`
      + (stats.failed ? `，失败 ${stats.failed} 个` : ''),
    )
    if (stats.failed) exitCode = 1
  }
  return exitCode
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('precompress-static.mjs')) {
  process.exit(main(process.argv.slice(2)))
}

export { DEFAULT_QUALITY, TARGET_EXTENSIONS, compressFile, iterTargets, precompress }
