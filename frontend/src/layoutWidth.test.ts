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

  it('概览双列右栏可伸缩（280–360），不再写死 360 把主卡挤窄', () => {
    const body = ruleBody(css, '.cn-home-landing-grid')
    expect(body).toContain('minmax(0, 1fr) minmax(280px, 360px)')
  })

  it('摘要行窄屏折行：auto-fit 兜底 + 移动端两列（第三项跨整行）', () => {
    expect(ruleBody(css, '.cn-home-summary')).toContain('repeat(auto-fit, minmax(170px, 1fr))')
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
