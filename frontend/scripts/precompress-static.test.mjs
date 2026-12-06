/**
 * 静态资源预压缩脚本的测试（ADR 0220 P1）.
 *
 * 用 Node 原生 `node:test`：本脚本跑在**纯 Node 环境**（CI 的 Frontend Build job
 * 没有 uv / Python），所以它的测试也不该依赖 Python 或 vitest 的 jsdom 环境。
 *
 *   node --test frontend/scripts/precompress-static.test.mjs
 *
 * 为什么要给构建脚本写测试：它是「`.br` 产物存在」的唯一保证。脚本静默失败时，
 * 线上表现为「Brotli 没生效」而不是报错 —— 这种无声退化只能靠测试挡住。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import zlib from 'node:zlib'

import { compressFile, iterTargets, precompress } from './precompress-static.mjs'

function withTmp(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'precompress-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('iterTargets 只挑文本类扩展名', () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, 'a.js'), 'x')
    writeFileSync(path.join(dir, 'b.css'), 'x')
    writeFileSync(path.join(dir, 'c.svg'), '<svg/>')
    writeFileSync(path.join(dir, 'd.png'), new Uint8Array([0x89, 0x50]))
    writeFileSync(path.join(dir, 'e.woff2'), 'wOF2')
    writeFileSync(path.join(dir, 'f.pdf'), '%PDF')

    const names = iterTargets(dir).map((p) => path.basename(p))
    assert.deepEqual(names, ['a.js', 'b.css', 'c.svg'])
  })
})

test('iterTargets 跳过已有的 .br 文件（否则会产生 .br.br）', () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, 'a.js'), 'x')
    writeFileSync(path.join(dir, 'a.js.br'), new Uint8Array([0x1b]))
    assert.deepEqual(iterTargets(dir).map((p) => path.basename(p)), ['a.js'])
  })
})

test('iterTargets 扩展名大小写不敏感', () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, 'a.JS'), 'x')
    assert.deepEqual(iterTargets(dir).map((p) => path.basename(p)), ['a.JS'])
  })
})

test('iterTargets 递归子目录', () => {
  withTmp((dir) => {
    const nested = path.join(dir, 'assets', 'chunks')
    mkdirSync(nested, { recursive: true })
    writeFileSync(path.join(nested, 'x.js'), 'x')
    assert.deepEqual(iterTargets(dir).map((p) => path.basename(p)), ['x.js'])
  })
})

test('precompress 生成可解压的 .br', () => {
  withTmp((dir) => {
    const body = "console.log('x');".repeat(200)
    writeFileSync(path.join(dir, 'a.js'), body)
    const stats = precompress(dir)

    const compressed = readFileSync(path.join(dir, 'a.js.br'))
    assert.equal(zlib.brotliDecompressSync(compressed).toString(), body)
    assert.equal(stats.files, 1)
    assert.ok(stats.brotliBytes < stats.rawBytes, '压缩后应更小')
  })
})

test('precompress 空目录返回零', () => {
  withTmp((dir) => {
    assert.deepEqual(precompress(dir), { files: 0, rawBytes: 0, brotliBytes: 0, failed: 0 })
  })
})

test('precompress 目录不存在时抛错（不能静默跳过）', () => {
  withTmp((dir) => {
    assert.throws(() => precompress(path.join(dir, 'missing')), /目录不存在/)
  })
})

test('增量：已有且更新的 .br 不重新压缩', () => {
  withTmp((dir) => {
    const file = path.join(dir, 'a.js')
    writeFileSync(file, 'x'.repeat(100))
    precompress(dir)
    const firstMtime = statSync(`${file}.br`).mtimeMs

    // 源文件未变 → 第二次不应重写
    precompress(dir)
    assert.equal(statSync(`${file}.br`).mtimeMs, firstMtime)
  })
})

test('压缩质量真的传下去了（q1 与 q11 字节不同）', () => {
  withTmp((dir) => {
    const file = path.join(dir, 'a.js')
    writeFileSync(file, 'var a = 1;\n'.repeat(500))
    const [, low] = compressFile(file, 1)
    rmSync(`${file}.br`)
    const [, high] = compressFile(file, 11)
    assert.ok(high < low, `q11 (${high}) 应小于 q1 (${low})`)
  })
})
