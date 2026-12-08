/** 图谱三层视觉权重契约（需求 0248 / ADR 0187 E4′ / ADR 0184 C2 修订）。
 *
 * 用户报「选中后其余非相关的不应隐藏，而是透明度有差异」。旧口径是两态，
 * 压暗值 node 0.12 / edge 0.06 —— 实测品牌色节点相对白底只有 1.18:1、
 * 深底 1.11:1，低于人眼可辨阈值（≈1.3:1），观感就是「消失了」。
 *
 * 这些用例守住三件事：
 *   1. 三层 opacity 严格递减（选中 > 邻居 > 其余），且 L3 不低于可辨门槛；
 *   2. L3 的相对画布底对比度 ≥1.35:1（与 H24 的选中门槛同一量级）；
 *   3. 两个图谱页用同一组数值（同一套视觉语言，不再各自漂移）。
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/** frontend/ 根目录：vitest 的 cwd 是 frontend/，兼容从仓库根跑的情况 */
const ROOT = [
  path.resolve(process.cwd()),
  path.resolve(process.cwd(), 'frontend'),
].find(p => existsSync(path.join(p, 'src/pages/tables/TableLinkGraphPage.tsx')))!

function readConst(file: string, name: string): number {
  const src = readFileSync(path.join(ROOT, file), 'utf8')
  const m = src.match(new RegExp(`const ${name}\\s*=\\s*([0-9.]+)`))
  expect(m, `${file} 缺常量 ${name}`).not.toBeNull()
  return Number.parseFloat(m![1])
}

/** WCAG 相对亮度（与 H24 / H102 用例同口径） */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
  const linear = channels.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
/** alpha 混合：L3 节点落在画布底上的实际观感色 */
function blend(fg: string, bg: string, alpha: number): string {
  const ch = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
  const [fr, fg_, fb] = ch(fg)
  const [br, bg_, bb] = ch(bg)
  const mix = (f: number, b: number) => Math.round(f * alpha + b * (1 - alpha))
  const to2 = (n: number) => n.toString(16).padStart(2, '0')
  return `#${to2(mix(fr, br))}${to2(mix(fg_, bg_))}${to2(mix(fb, bb))}`
}

const FILES = [
  'src/pages/tables/TableLinkGraphPage.tsx',
  'src/pages/documents/DocumentGraphPage.tsx',
]

describe('图谱三层视觉权重（需求 0248）', () => {
  it('两个图谱页用同一组三层数值（同一套视觉语言）', () => {
    for (const name of ['DIM_NODE_NEIGHBOR', 'DIM_NODE_OTHER', 'DIM_EDGE_NEIGHBOR', 'DIM_EDGE_OTHER', 'DIM_LABEL_OTHER']) {
      const a = readConst(FILES[0], name)
      const b = readConst(FILES[1], name)
      expect(a, `${name} 两页不一致`).toBe(b)
    }
  })

  it('三层严格递减：选中 1.0 > 邻居 > 其余（C2）', () => {
    for (const file of FILES) {
      const neighbor = readConst(file, 'DIM_NODE_NEIGHBOR')
      const other = readConst(file, 'DIM_NODE_OTHER')
      expect(neighbor, `${file} 邻居必须比其余更显眼`).toBeLessThan(1)
      expect(other, `${file} L3 必须比 L2 更淡`).toBeLessThan(neighbor)
      // 边同理
      expect(readConst(file, 'DIM_EDGE_OTHER')).toBeLessThan(readConst(file, 'DIM_EDGE_NEIGHBOR'))
    }
  })

  it('C4：blur 与手写 L3 同档，不再出现两套阈值', () => {
    for (const file of FILES) {
      const src = readFileSync(path.join(ROOT, file), 'utf8')
      // blur 必须引用常量，不得再写裸字面量（历史值是 0.15）
      expect(src, `${file} 的 blur 必须引用 L3 常量`).toMatch(/blur:\s*\{\s*itemStyle:\s*\{\s*opacity:\s*DIM_NODE_OTHER/)
      expect(src, `${file} 还残留裸 0.15 的 blur`).not.toMatch(/blur:\s*\{\s*itemStyle:\s*\{\s*opacity:\s*0\.15/)
    }
  })

  it('C1 / C6：旧压暗常量与 suppressDim 特例已删除', () => {
    for (const file of FILES) {
      // 注释里提到旧名（历史说明）不算引用：先剥注释再判定
      const src = readFileSync(path.join(ROOT, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
      expect(src, `${file} 仍引用 DIMMED_NODE_OPACITY`).not.toContain('DIMMED_NODE_OPACITY')
      expect(src, `${file} 仍引用 DIMMED_EDGE_OPACITY`).not.toContain('DIMMED_EDGE_OPACITY')
    }
    const table = readFileSync(path.join(ROOT, FILES[0]), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
    expect(table, 'suppressDim 特例应已删除（L3=0.35 后可辨）').not.toContain('suppressDim')
  })

  it('C1：L3 节点相对画布底 ≥1.35:1（0.12 时只有 1.18，等于隐藏）', () => {
    // 取品牌蓝与两种画布底：浅色容器 / 深色容器
    const CANVASES = ['#ffffff', '#161b22']
    const BRAND = '#2563eb'
    for (const file of FILES) {
      const alpha = readConst(file, 'DIM_NODE_OTHER')
      for (const canvas of CANVASES) {
        const visible = blend(BRAND, canvas, alpha)
        const r = ratio(visible, canvas)
        expect(
          r,
          `${file} 在 ${canvas} 上 alpha=${alpha} 的对比度只有 ${r.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(1.35)
      }
    }
  })
})
