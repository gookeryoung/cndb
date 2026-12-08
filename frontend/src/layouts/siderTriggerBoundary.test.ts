/** 侧栏折叠条边界契约（需求 0246 C1–C4）。
 *
 * 折叠条此前**没有任何本仓样式**，只剩 antd 的 `background: triggerBg` 与
 * `color: triggerColor`，而 10 套主题都把 `triggerBg` 设成 `siderBg`（H103）——
 * 于是它在每套主题下都与侧栏同色且无边框，用户报的「收起按钮看不到边界」即由此产生。
 *
 * 这些用例直接读 `index.css` 文本：改样式时把 border-top 拿掉 / 高度改回 antd 派生值 /
 * 让拖拽把手重新盖住折叠条，都会在这里失败。
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { CSS_VARS, CONTROL } from '@/theme/tokens'

const INDEX_CSS = [
  path.resolve(process.cwd(), 'src/index.css'),
  path.resolve(process.cwd(), 'frontend/src/index.css'),
].find(p => existsSync(p)) ?? ''

/** 去掉注释，避免注释里举例的声明被当成真声明 */
const css = readFileSync(INDEX_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** 取某条选择器的声明块（支持逗号分组跳行；选择器与花括号之间允许换行 / 空白） */
function ruleBody(selector: string): string {
  const pattern = selector
    .split(',')
    .map(part => part.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s*,\\s*')
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${pattern}\\s*\\{([^}]*)\\}`))
  if (!match) throw new Error(`index.css 未找到规则：${selector}`)
  return match[1]!.replace(/\s+/g, ' ').trim()
}

describe('侧栏折叠条边界（需求 0246）', () => {
  it('折叠条高度取设计标尺，不再由 antd triggerHeight 派生', () => {
    // 标尺侧：tokens.ts 与 :root 双写必须一致（tokens.test.ts 也校验，这里断言语义存在）
    expect(CONTROL.trigger).toBe(32)
    expect(CSS_VARS['--cn-control-trigger']).toBe('32px')
    expect(css).toContain('--cn-control-trigger: 32px;')

    const body = ruleBody('.ant-layout-sider-trigger')
    expect(body).toContain('height: var(--cn-control-trigger)')
    expect(body).toContain('line-height: var(--cn-control-trigger)')
  })

  it('折叠条有可见上边界：1px 结构线（与侧栏右边框同档，形成 L 形收口）', () => {
    const body = ruleBody('.ant-layout-sider-trigger')
    // ADR 0246 D8：底色保持不变（H103 的 triggerBg === siderBg 不破），区分靠边界
    expect(body).toContain('border-top: 1px solid var(--cn-border)')
    // H103 单一来源不变：仍取 --cn-sider-bg（= 主题 Layout.siderBg），
    // 中间层 --cn-surface-sider 只在变量缺失时兜底（H104）
    expect(body).toContain('background: var(--cn-sider-bg, var(--cn-surface-sider, var(--cn-bg-subtle)))')
    expect(body).toContain('color: var(--cn-text-secondary)')
    // 不引入第三档线色（H25 只允许结构档 / 控件档）
    expect(body).not.toContain('--cn-border-control')
  })

  it('hover / focus 有正反馈：填充走统一的交互中性色，前景转品牌色', () => {
    const hover = ruleBody('.ant-layout-sider-trigger:hover, .ant-layout-sider-trigger:focus')
    // H105 / H106：--cn-fill-hover（文本主色 6% + 容器底，相对容器 1.11–1.16）
    expect(hover).toContain('background: var(--cn-fill-hover)')
    expect(hover).toContain('color: var(--cn-brand-color)')
  })

  it('拖拽把手让出折叠条高度，不再盖住折叠条右端', () => {
    const body = ruleBody('.cn-sider-resizer')
    expect(body).toContain('bottom: var(--cn-control-trigger)')
    expect(body).not.toContain('bottom: 0')
  })

  it('折叠条补右边框：与侧栏 border-right 同档同色，收口不断口', () => {
    const body = ruleBody('.ant-layout-sider-trigger')
    // 折叠条是 fixed 且宽度 = 侧栏宽度，横向盖住侧栏右缘那条线；缺 border-right
    // 时侧栏竖线在这 32px 里整段消失（用户报的「右侧边框与上方衔接有问题」）。
    expect(body).toContain('border-right: 1px solid var(--cn-border)')
    // 与上边界同档同色，不引入第三档线色（H25）
    expect(body).toContain('border-top: 1px solid var(--cn-border)')
    expect(body).not.toContain('--cn-border-control')
  })

  it('拖拽把手的 1px 线与侧栏右边框同列，不右移一格形成双线', () => {
    const body = ruleBody('.cn-sider-resizer::after')
    // 把手 left = 侧栏宽度 + translateX(-50%)：50% 处是边框外侧那一像素，
    // 画在那里就比 .cn-app-sider 的 border-right 右移 1px，折叠条上方双线、下方单线。
    expect(body).toContain('left: calc(50% - 1px)')
    expect(body).not.toContain('left: 50%')
  })
})
