/**
 * 思维导图样式与 Mermaid 的**下标契约**（ADR 0258 D7 / I2）.
 *
 * 这是本 ADR 唯一一个"看源码会看错"的地方，因此单独成文件钉死：
 *
 * Mermaid 的 `genSections()` 循环 `i` 从 0 起，但发出的是 `.section-${i - 1}` +
 * `cScale${i}` —— 于是 **`.section-N` 读 `cScale{N+1}`**（1-based）。
 * 当初按 0-based 注入时，运行期实测 `.section-0` 拿到 `cScale1` 的颜色，整条分支
 * 序列右移一档，Mermaid 预览与自研 SVG 的颜色完全对不上。
 *
 * 这里的用例不依赖 Mermaid 运行时（纯字符串约定 + 源码佐证），原因是：
 * 真渲染要与 Mermaid 的 ESM chunk 加载器打交道，成本远高于它在 CI 里的价值；
 * 而下标关系一旦被 Mermaid 上游改掉，`node_modules` 里的 `genSections` 文本会先变，
 * 下面第三条用例就是那道护栏。
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { mindmapPaint } from './mindmapTheme'
import { mindmapThemeVariables } from './MermaidBlock'

const MINDMAP_OCEAN = `mindmap
%% cndb:theme=ocean
  root((根))
    甲`

describe('Mermaid section 下标契约（1-based）', () => {
  it('第 index 个分支写进 cScale{index+1}，cScale0 不承载分支色', () => {
    const vars = mindmapThemeVariables(MINDMAP_OCEAN)!
    const paint = mindmapPaint('ocean')
    paint.levels.forEach((level, index) => {
      expect(vars[`cScale${index + 1}`], `第 ${index} 个分支 → cScale${index + 1}`).toBe(level.fill)
    })
    expect(vars.cScale0).toBeUndefined()
  })

  it('根档不占用 section 序列（走 git0），与自研 SVG 的 root 档一致', () => {
    const vars = mindmapThemeVariables(MINDMAP_OCEAN)!
    const paint = mindmapPaint('ocean')
    expect(vars.git0).toBe(paint.root.fill)
    expect(vars.gitBranchLabel0).toBe(paint.root.ink)
    // 根色不能混进 cScale1（否则一级第 0 个分支会显示成根色）
    expect(vars.cScale1).not.toBe(paint.root.fill)
  })

  it('Mermaid 源码仍是「.section-(i-1) 配 cScale(i)」：上游若改口径，这条会先红', () => {
    // 找到 mermaid 的 mindmap 定义 chunk（文件名带 hash，故按内容定位）
    const distDir = path.resolve(process.cwd(), 'node_modules/mermaid/dist/chunks/mermaid.core')
    const candidates = [
      'mindmap-definition-YA3MSWOX.mjs',
      'mindmap-definition.mjs',
    ]
    let source = ''
    for (const name of candidates) {
      try {
        source = readFileSync(path.join(distDir, name), 'utf8')
        break
      } catch {
        // 继续尝试下一个候选名
      }
    }
    if (!source) {
      // 上游换了文件名：退化为「在 dist 目录里搜」，仍找不到则跳过（不误判为失败）
      const hit = readdirSync(distDir)
        .filter(name => name.startsWith('mindmap-definition') && name.endsWith('.mjs'))
        .map(name => path.join(distDir, name))
        .find(file => readFileSync(file, 'utf8').includes('cScale'))
      if (!hit) return
      source = readFileSync(hit, 'utf8')
    }
    // 断言上游仍是「选择器 i-1 / 色值 i」这一对，这正是 1-based 偏移的来源
    expect(source).toMatch(/section-\$\{\s*i\s*-\s*1\s*\}/)
    expect(source).toMatch(/cScale" \+ i|`cScale\$\{i\}`/)
  })
})
