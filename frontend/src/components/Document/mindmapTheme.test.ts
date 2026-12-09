/**
 * 思维导图渲染样式（ADR 0258 P0 / I1–I6 / H123–H124）.
 *
 * 四组断言：
 * 1. **色板单源（I4 / H124）**：`mindmapTheme.ts` 的 7 套固定色板与
 *    `__fixtures__/mindmapTheme/palettes.json` 逐档相等 —— 同一份文件被
 *    `tests/test_documents_mindmap_theme.py` 读取，两侧镜像对拍。
 * 2. **可读性门槛（I6）**：8 套 × 根档 + 6 分支档，文字 / 填充 ≥ 4.5:1、
 *    节点 / 纸底（填充比与描边比取大）≥ 1.35:1、连线 / 纸底 ≥ 1.35:1。
 * 3. **解析单一入口（I3）**：合法值命中、未知值回落 `auto`、重复行取第一条合法行。
 * 4. **分支档位（I2）**：`branchIndexOf` 与 `paintLevel` 与 Mermaid `.section-N` 同构。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  MINDMAP_THEMES,
  MINDMAP_THEME_LABELS,
  PRINT_FALLBACK_THEME,
  branchIndexOf,
  mindmapPaint,
  paintLevel,
  resolveMindmapTheme,
  type MindmapThemeId,
} from './mindmapTheme'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE = JSON.parse(
  readFileSync(join(HERE, '__fixtures__', 'mindmapTheme', 'palettes.json'), 'utf8'),
) as {
  themes: Record<
    string,
    {
      paper: string
      root: { fill: string; ink: string; stroke: string }
      levels: Array<{ fill: string; ink: string; stroke: string }>
      edge: string
      radius: number
      rootEmphasis: boolean
    }
  >
}

/** WCAG 相对亮度（sRGB，与 Python 侧 `_luminance` 逐值一致） */
function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16)
  const channels = [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff].map(channel => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** 固定色板（`auto` 取 CSS 变量，不参与 hex 对拍） */
const FIXED = MINDMAP_THEMES.filter((id): id is Exclude<MindmapThemeId, 'auto'> => id !== 'auto')

describe('样式色板单源（I4 / H124）', () => {
  it('fixture 的样式 id 集合与实现完全相等（不多不少）', () => {
    expect(Object.keys(FIXTURE.themes).sort()).toEqual([...FIXED].sort())
  })

  it('每套样式的纸底 / 根档 / 分支档 / 连线 / 圆角 / 根强调与 fixture 逐值相等', () => {
    for (const id of FIXED) {
      const actual = mindmapPaint(id)
      const want = FIXTURE.themes[id]
      expect(want, `fixture 缺少样式 ${id}`).toBeDefined()
      expect(actual.paper, `${id}.paper`).toBe(want.paper)
      expect(actual.root, `${id}.root`).toEqual(want.root)
      expect(actual.levels, `${id}.levels`).toEqual(want.levels)
      expect(actual.edge, `${id}.edge`).toBe(want.edge)
      expect(actual.radius, `${id}.radius`).toBe(want.radius)
      expect(actual.rootEmphasis, `${id}.rootEmphasis`).toBe(want.rootEmphasis)
    }
  })

  it('每套样式都有 6 个分支档（与 Mermaid cScale0..5 对齐）', () => {
    for (const id of FIXED) expect(mindmapPaint(id).levels, id).toHaveLength(6)
  })

  it('样式枚举顺序以 auto 开头、中文名覆盖全部 id', () => {
    expect(MINDMAP_THEMES[0]).toBe('auto')
    expect(Object.keys(MINDMAP_THEME_LABELS).sort()).toEqual([...MINDMAP_THEMES].sort())
  })
})

describe('可读性门槛（I6 / H24 / H25 / H102）', () => {
  it('固定色板：文字 / 填充 ≥ 4.5:1，节点 / 纸底 ≥ 1.35:1，连线 / 纸底 ≥ 1.35:1', () => {
    const failures: string[] = []
    for (const id of FIXED) {
      const paint = mindmapPaint(id)
      const levels: Array<[string, { fill: string; ink: string; stroke: string }]> = [
        ['root', paint.root],
        ...paint.levels.map((level, index) => [`level${index}`, level] as [string, typeof level]),
      ]
      for (const [name, level] of levels) {
        const inkOnFill = contrast(level.ink, level.fill)
        // 节点可见性由「填充」或「描边」承担（H25：静态边界可由 1px 线承担）
        const visibility = Math.max(contrast(level.fill, paint.paper), contrast(level.stroke, paint.paper))
        if (inkOnFill < 4.5) failures.push(`${id}.${name} ink/fill ${inkOnFill.toFixed(2)}`)
        if (visibility < 1.35) failures.push(`${id}.${name} visible ${visibility.toFixed(2)}`)
      }
      const edgeOnPaper = contrast(paint.edge, paint.paper)
      if (edgeOnPaper < 1.35) failures.push(`${id}.edge ${edgeOnPaper.toFixed(2)}`)
    }
    expect(failures, '对比度不达标：只能调色，不得放宽门槛').toEqual([])
  })

  it('实测最低值不劣于 ADR §4.3 记录的基线（回归护栏）', () => {
    const inks: number[] = []
    const visibilities: number[] = []
    const edges: number[] = []
    for (const id of FIXED) {
      const paint = mindmapPaint(id)
      for (const level of [paint.root, ...paint.levels]) {
        inks.push(contrast(level.ink, level.fill))
        visibilities.push(Math.max(contrast(level.fill, paint.paper), contrast(level.stroke, paint.paper)))
      }
      edges.push(contrast(paint.edge, paint.paper))
    }
    expect(Math.min(...inks)).toBeGreaterThanOrEqual(4.74)
    expect(Math.min(...visibilities)).toBeGreaterThanOrEqual(1.09)
    expect(Math.min(...edges)).toBeGreaterThanOrEqual(3.1)
  })

  it('auto 只引用已存在的 --cn-* 变量（不新增界面 token，H106）', () => {
    const paint = mindmapPaint('auto')
    const tokens = [
      paint.paper,
      paint.edge,
      paint.root.fill,
      paint.root.ink,
      paint.root.stroke,
      ...paint.levels.flatMap(level => [level.fill, level.ink, level.stroke]),
    ]
    for (const token of tokens) expect(token).toMatch(/^var\(--cn-[a-z0-9-]+\)$/)
    // 白名单：只允许这几类界面 token，新增需要先登记进 tokens.ts / :root
    const allowed = new Set([
      'var(--cn-bg-container)',
      'var(--cn-bg-subtle)',
      'var(--cn-border)',
      'var(--cn-text-primary)',
      'var(--cn-text-secondary)',
      'var(--cn-text-muted)',
    ])
    for (const token of tokens) expect(allowed.has(token), `未登记变量 ${token}`).toBe(true)
  })
})

describe('样式解析单一入口（I3）', () => {
  it('缺指令行 = auto（存量零迁移）', () => {
    expect(resolveMindmapTheme('mindmap\n  root((x))')).toBe('auto')
    expect(resolveMindmapTheme('')).toBe('auto')
    expect(resolveMindmapTheme(null)).toBe('auto')
    expect(resolveMindmapTheme(undefined)).toBe('auto')
  })

  it('7 个固定样式与 auto 都能被识别', () => {
    for (const id of MINDMAP_THEMES) {
      expect(resolveMindmapTheme(`mindmap\n%% cndb:theme=${id}\n  root`), id).toBe(id)
    }
  })

  it('与结构类型指令行共存时互不干扰', () => {
    const code = 'mindmap\n%% cndb:type=orgchart\n%% cndb:theme=ocean\n  root((x))\n    客户'
    expect(resolveMindmapTheme(code)).toBe('ocean')
  })

  it('未知 / 畸形取值静默回落 auto，不报错', () => {
    expect(resolveMindmapTheme('mindmap\n%% cndb:theme=neon\n  root')).toBe('auto')
    expect(resolveMindmapTheme('mindmap\n%% cndb:theme=\n  root')).toBe('auto')
    expect(resolveMindmapTheme('mindmap\n%% cndb:theme=OCEAN\n  root')).toBe('ocean')
    // 普通注释行不参与
    expect(resolveMindmapTheme('mindmap\n%% 只是注释\n  root')).toBe('auto')
  })

  it('重复指令行取第一条合法行', () => {
    const code = 'mindmap\n%% cndb:theme=neon\n%% cndb:theme=forest\n%% cndb:theme=ocean\n  root'
    expect(resolveMindmapTheme(code)).toBe('forest')
  })
})

describe('分支档位（I2，与 Mermaid .section-N 同构）', () => {
  it('branchIndexOf：根为 -1，一级第 i 个为 i', () => {
    expect(branchIndexOf('0')).toBe(-1)
    expect(branchIndexOf('0.0')).toBe(0)
    expect(branchIndexOf('0.1')).toBe(1)
    expect(branchIndexOf('0.2.3')).toBe(2)
    expect(branchIndexOf('')).toBe(-1)
  })

  it('paintLevel：根取 root 档，分支按 i mod 6 回绕', () => {
    const paint = mindmapPaint('classic')
    expect(paintLevel(paint, -1)).toEqual(paint.root)
    expect(paintLevel(paint, 0)).toEqual(paint.levels[0])
    expect(paintLevel(paint, 5)).toEqual(paint.levels[5])
    // 第 7 个一级分支（下标 6）回绕到档 0
    expect(paintLevel(paint, 6)).toEqual(paint.levels[0])
    expect(paintLevel(paint, 7)).toEqual(paint.levels[1])
  })

  it('同一分支的整棵子树取同一档（子树继承）', () => {
    const paint = mindmapPaint('ocean')
    const branch = branchIndexOf('0.3.0.2')
    expect(paintLevel(paint, branch)).toEqual(paintLevel(paint, branchIndexOf('0.3')))
  })

  it('导出兜底预设是 classic（I7 / D8）', () => {
    expect(PRINT_FALLBACK_THEME).toBe('classic')
  })
})
