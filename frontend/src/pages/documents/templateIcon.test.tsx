/** 模板图标解析（需求 0252 C3）.
 *
 * 覆盖三条分支：Ant 图标名 → 图标组件；emoji / 短文本 → 原样；未知长字符串 → 回落。
 * 回归点是「AuditOutlined 显示成文字」，所以断言 DOM 里不出现该字面量。
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { templateIcon } from './templateIcon'

function renderIcon(icon: string | null | undefined, fallback?: React.ReactNode) {
  const { container } = render(<span data-testid="icon">{templateIcon(icon, fallback)}</span>)
  return container
}

describe('templateIcon', () => {
  it('Ant 图标名渲染成图标组件，不出现字面量', () => {
    const container = renderIcon('AuditOutlined')
    expect(screen.getByTestId('icon')).not.toHaveTextContent('AuditOutlined')
    expect(container.querySelector('.anticon')).not.toBeNull()
  })

  it('内置白板 / 流程图库的名字都有对应图标', () => {
    for (const name of ['ApartmentOutlined', 'FieldTimeOutlined', 'BranchesOutlined', 'RocketOutlined']) {
      const container = renderIcon(name)
      expect(container.querySelector('.anticon'), name).not.toBeNull()
    }
  })

  it('emoji / 短文本原样显示', () => {
    expect(renderIcon('📝')).toHaveTextContent('📝')
    expect(renderIcon('AI')).toHaveTextContent('AI')
  })

  it('空值与未知长字符串回落到默认图标', () => {
    for (const value of [null, undefined, '', 'NotAnAntIconOutlined']) {
      const container = renderIcon(value)
      expect(container.querySelector('.anticon'), String(value)).not.toBeNull()
    }
  })

  it('可显式指定回落节点', () => {
    const container = renderIcon('NotAnAntIconOutlined', <span data-testid="fallback" />)
    expect(container.querySelector('[data-testid="fallback"]')).not.toBeNull()
  })
})
