/** 导航路径（面包屑）样式契约（需求 0202 C3 / C9）.
 *
 * jsdom 不加载样式表，只能像 `mobileCaliber.test.ts` 那样直接读 `index.css` 字面文本，
 * 把「路径必须醒目」这条需求钉成可校验的 token 口径 —— 防止后续改样式时
 * 悄悄退回 12px / 次要文字色（那正是改造前的现场）。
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

describe('导航路径样式契约（需求 0202）', () => {
  it('C3：路径字号提到 --cn-text-sm（不再是最小档 12px）', () => {
    expect(ruleBody(css, '.cn-path-crumb-list')).toContain('font-size: var(--cn-text-sm)')
  })

  it('C3：路径链接用主文字色，hover / focus 才转品牌色', () => {
    const link = ruleBody(css, '.cn-path-crumb-link')
    expect(link).toContain('color: var(--cn-text-primary)')
    expect(ruleBody(css, '.cn-path-crumb-link:hover')).toContain('color: var(--cn-brand-color)')
    expect(ruleBody(css, '.cn-path-crumb-link:focus')).toContain('outline: 2px solid var(--cn-brand-color)')
  })

  it('C3：当前项加粗，与可点层级形成层级差', () => {
    expect(ruleBody(css, '.cn-path-crumb-current')).toContain('font-weight: var(--cn-weight-medium)')
  })

  // Chrome 81 基线（ADR 0026 D6）：选择器统一用 :focus，不用 :focus-visible
  it('C2：可聚焦元素必须带 focus 视觉反馈，「…」按钮同口径', () => {
    expect(ruleBody(css, '.cn-path-crumb-ellipsis:hover')).toContain('var(--cn-brand-color)')
    expect(ruleBody(css, '.cn-path-crumb-ellipsis:focus')).toContain('outline')
  })

  it('C4：下钻层级的文件夹名是页面标题级字号 / 字重', () => {
    const name = ruleBody(css, '.cn-doc-series-name')
    expect(name).toContain('font-size: var(--cn-text-lg)')
    expect(name).toContain('font-weight: var(--cn-weight-semibold)')
    // h1 默认 margin 必须清掉，否则标题条与统计行错位
    expect(name).toContain('margin: 0')
  })

  it('C9：不新增静态粗描边 / 重投影（H25），只用 token 颜色', () => {
    // 路径相关规则块里不得出现 box-shadow 或非 1px 的静态 border
    const blocks = css.match(/\.cn-path-crumb[^{]*\{[^}]*\}/g) ?? []
    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      expect(block).not.toContain('box-shadow')
      expect(block).not.toMatch(/border:\s*(?!0\b)[2-9]px/)
    }
  })

  it('C7：侧栏联动高亮类已定义（供路径 → 树联动）', () => {
    const hover = ruleBody(css, '.cn-doc-sider-tree .cn-doc-sider-title-path-hover')
    // H106 / ADR 0246：中性的交互填充统一走 --cn-fill-hover（原 --cn-bg-text-hover 从未定义）
    expect(hover).toContain('background: var(--cn-fill-hover')
  })
})
