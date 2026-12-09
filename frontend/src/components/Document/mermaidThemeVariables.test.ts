/**
 * 思维导图样式 → Mermaid `themeVariables`（ADR 0258 P1 / D7 / I2）.
 *
 * 键名与下标不是自造的：Mermaid 的 `genSections()` 循环 `i` 从 0 起，但发出的是
 * `.section-${i - 1}` + `cScale${i}` —— 于是 **`.section-N` 读 `cScale{N+1}`**。
 * 这条 1-based 偏移是运行期验证出来的（playwright 真渲染后读 computed fill：
 * 按 0-based 注入时 `.section-0` 拿到 `cScale1` 的颜色，整条分支序列右移一档），
 * 不是从源码"看起来像"推断的。根节点走 `.section-root` 读 `git0` / `gitBranchLabel0`。
 * 这里逐键钉死，改键名或改回 0-based 就等于让预览与自研 SVG 分家。
 */
import { describe, expect, it } from 'vitest'

import { mindmapThemeVariables } from './MermaidBlock'
import { mindmapPaint } from './mindmapTheme'

const MINDMAP_OCEAN = `mindmap
%% cndb:type=orgchart
%% cndb:theme=ocean
  root((季度目标))
    客户
    收入`

describe('mindmapThemeVariables', () => {
  it('非思维导图围栏不注入（流程图 / 时序图行为零变化）', () => {
    expect(mindmapThemeVariables('flowchart LR\n  A --> B')).toBeNull()
  })

  it('auto 不注入（保持 theme: base 的派生色，避免与页面主题二次叠加）', () => {
    expect(mindmapThemeVariables('mindmap\n  root((x))\n    分支')).toBeNull()
    expect(mindmapThemeVariables('mindmap\n%% cndb:theme=auto\n  root((x))')).toBeNull()
  })

  it('显式样式注入 6 档 cScale / cScaleLabel / lineColor + 根档 git0（1-based）', () => {
    const vars = mindmapThemeVariables(MINDMAP_OCEAN)!
    const paint = mindmapPaint('ocean')

    // 根档：Mermaid 的 .section-root 读 git0 / gitBranchLabel0
    expect(vars.git0).toBe(paint.root.fill)
    expect(vars.gitBranchLabel0).toBe(paint.root.ink)

    // 分支档：**1-based** —— 第 index 个分支写进 cScale{index + 1}，
    // 因为 `.section-N` 读的是 `cScale{N+1}`（见文件头注释，运行期验证过）
    paint.levels.forEach((level, index) => {
      const key = index + 1
      expect(vars[`cScale${key}`], `cScale${key}`).toBe(level.fill)
      expect(vars[`cScaleLabel${key}`], `cScaleLabel${key}`).toBe(level.ink)
      expect(vars[`cScaleInv${key}`], `cScaleInv${key}`).toBe(level.stroke)
      expect(vars[`lineColor${key}`], `lineColor${key}`).toBe(paint.edge)
    })
    // 第 0 档不承载分支色（它对应 `.section--1`，最终被 `.section-root` 覆盖）
    expect(vars.cScale0).toBeUndefined()
    // 只注入 6 档：多注入会让第 7 个分支拿到与我们不一致的颜色
    expect(vars.cScale7).toBeUndefined()
  })

  it('不同样式给出不同色值（不是常量表）', () => {
    const ocean = mindmapThemeVariables(MINDMAP_OCEAN)!
    const sunset = mindmapThemeVariables(MINDMAP_OCEAN.replace('ocean', 'sunset'))!
    expect(ocean.cScale1).not.toBe(sunset.cScale1)
  })
})
