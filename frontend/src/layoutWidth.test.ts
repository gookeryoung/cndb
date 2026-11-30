/** 无工作区上下文三页的宽度 / 侧栏计数徽标样式契约.
 *
 * jsdom 不加载样式表，只能像 `mobileCaliber.test.ts` / `pathCrumbStyle.test.ts` 那样
 * 直接读 `index.css` 字面文本，把两条已修好的现场问题钉成可校验口径：
 *
 *  1. **宽度布局**：概览首页（`/home`）/ 全部工作区（`/w`）/ 全部团队（`/teams`）
 *     三者同一层级，必须共用同一个居中宽度上限（`.cn-page-width`）。此前只有前两页
 *     有 `max-width`（1360 / 1100 两套值），`/teams` 满幅 —— 切页面左右边界会跳。
 *  2. **侧栏数字外框异常**：计数胶囊（`cn-ws-group-count` 等）都渲染在 flex 容器里
 *     （rail 的菜单项 / 分组头 / 面板标题头），flex 子项被 blockify 后会继承祖先行高
 *     （侧栏菜单项 34px），胶囊于是被撑成一个竖直的大方框。必须显式钉 18px 行高。
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const INDEX_CSS = [
  path.resolve(process.cwd(), 'src/index.css'),
  path.resolve(process.cwd(), 'frontend/src/index.css'),
].find(p => existsSync(p)) ?? ''

/** 去注释后压平空白：选择器跨行 / 逗号分组统一成单空格，便于字面匹配 */
const css = readFileSync(INDEX_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')

/** 取某选择器的声明块（选择器 → { 声明 }） */
function ruleBody(source: string, selector: string): string {
  const pattern = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`${pattern}\\s*\\{([^}]*)\\}`))
  if (!match) throw new Error(`未找到规则：${selector}`)
  return match[1]!.replace(/\s+/g, ' ').trim()
}

describe('无工作区上下文三页的宽度口径', () => {
  it('概览首页与页宽容器共用同一个居中宽度上限', () => {
    // 两个选择器共用一条声明块：改宽度只需改一处，不会出现 1360 / 1100 两套值
    const body = ruleBody(css, '.cn-page-width, .cn-home-page')
    expect(body).toContain('width: 100%')
    expect(body).toContain('max-width: 1360px')
    expect(body).toContain('margin-inline: auto')
  })

  it('工作区列表面板不再叠第二道上限（宽度由外层容器统一收口）', () => {
    const body = ruleBody(css, '.cn-ws-list-page')
    expect(body).not.toContain('max-width')
  })

  it('全部工作区 / 全部团队共用同一面板外壳（`.cn-list-panel`，不得各写一份）', () => {
    const body = ruleBody(css, '.cn-list-panel')
    expect(body).toContain('border: 1px solid var(--cn-border)')
    expect(body).toContain('border-radius: var(--cn-radius-lg)')
    expect(body).toContain('padding: var(--cn-space-lg)')
    // 旧名 `.cn-home-main` 已被复用成两页共用的外壳，不得再出现（否则会出现第二份声明）
    expect(css).not.toContain('.cn-home-main')
  })

  it('概览双列与摘要行共用同一把列尺（4 等分 + 同一 gap，内部边界不错位）', () => {
    // 曾经：摘要行 auto-fit 4 等分（gap 8）、下方 `1fr + minmax(280,360)`（gap 16），
    // 1360 容器上两套列宽把边界错开 34–42px，顶部小面板与「最近访问」始终对不齐。
    const grid = ruleBody(css, '.cn-home-landing-grid')
    expect(grid).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))')
    expect(grid).toContain('gap: var(--cn-space-xl)')
    expect(ruleBody(css, '.cn-home-landing-main')).toContain('grid-column: 1 / span 3')
    expect(ruleBody(css, '.cn-home-landing-aside')).toContain('grid-column: 4')

    // 摘要行在同一个断点（BREAKPOINT.wide = 1600）换成同一组列定义与 gap
    const wide = css.match(/@media \(min-width: 1600px\) \{ \.cn-home-summary \{([^}]*)\}/)
    expect(wide?.[1] ?? '').toContain('repeat(4, minmax(0, 1fr))')
    expect(wide?.[1] ?? '').toContain('gap: var(--cn-space-xl)')
  })

  it('窄于 1600 时双列堆叠且复位跨列，摘要行自动折行', () => {
    const narrow = css.match(/@media \(max-width: 1599\.98px\) \{([^@]*)\}/)
    expect(narrow?.[1] ?? '').toContain('grid-template-columns: minmax(0, 1fr)')
    expect(narrow?.[1] ?? '').toContain('grid-column: auto')
    expect(ruleBody(css, '.cn-home-summary')).toContain('repeat(auto-fit, minmax(170px, 1fr))')
  })

  it('摘要行移动端两列（末项跨整行）', () => {
    const mobile = css.match(/@media \(max-width: 767\.98px\) \{ [^@]*\.cn-home-summary \{([^}]*)\}/)
    expect(mobile?.[1] ?? '').toContain('repeat(2, minmax(0, 1fr))')
    expect(css).toContain('.cn-home-summary-item:last-child { grid-column: 1 / -1; }')
  })

  it('摘要 KPI 数字用标尺内已声明的字号（曾误引用不存在的 --cn-text-2xl）', () => {
    expect(ruleBody(css, '.cn-home-summary-value')).toContain('font-size: var(--cn-text-xl)')
    expect(css).not.toContain('--cn-text-2xl')
  })
})

describe('计数胶囊不继承祖先行高（侧栏数字外框异常回归）', () => {
  const PILLS = [
    '.cn-ws-group-count',
    '.cn-home-nav-pending',
    '.cn-myviews-count',
    '.cn-scope-count',
  ]

  for (const selector of PILLS) {
    it(`${selector} 钉死行高且不参与 flex 收缩`, () => {
      const body = ruleBody(css, selector)
      expect(body, `${selector} 缺少显式 line-height`).toContain('line-height: 18px')
      expect(body, `${selector} 需 inline-flex + 居中`).toContain('display: inline-flex')
      expect(body, `${selector} 需 flex: none`).toContain('flex: none')
    })
  }
})

describe('折叠态侧栏模块标签（需求 0190 C7 续修）', () => {
  it('.cn-sider-caption 是三条侧栏共用的一把尺，单行省略不换行', () => {
    const body = ruleBody(css, '.cn-sider-caption')
    // 60px 里长标签必须省略而不是折成两行（文字被压坏的直接原因）
    expect(body).toContain('white-space: nowrap')
    expect(body).toContain('text-overflow: ellipsis')
    expect(body).toContain('overflow: hidden')
    // 字号 / 字重 / 颜色只走 token（H29）
    expect(body).toContain('font-size: var(--cn-text-xs)')
    expect(body).toContain('font-weight: var(--cn-weight-semibold)')
    expect(body).toContain('color: var(--cn-text-secondary)')
  })

  it('折叠态（60px）左右留白收窄且居中，不再沿用展开态的 space-lg', () => {
    const collapsed = ruleBody(css, '.cn-app-sider.ant-layout-sider-collapsed .cn-sider-caption')
    expect(collapsed).toContain('padding: var(--cn-space-sm) var(--cn-space-xs)')
    expect(collapsed).toContain('text-align: center')
    expect(collapsed).not.toContain('--cn-space-lg')
  })
})
