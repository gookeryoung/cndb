/** ContextMenuAnchor —— 右键菜单定位锚点（需求 0197 C4）.
 *
 * 钉住两件事：
 *  1) 非零尺寸：0×0 会让 `@rc-component/trigger` 的 `useAlign` 量出 0 缩放比后
 *     直接 return，弹层停在视口外（`inset: -1000vh auto auto -1000vw`）；
 *  2) 不吃点击：`pointerEvents: none`，锚点压在列表行上时不拦截行点击。
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import ContextMenuAnchor from './ContextMenuAnchor'

describe('ContextMenuAnchor 右键菜单锚点', () => {
  it('定位到点击处且保留非零尺寸', () => {
    render(<ContextMenuAnchor x={320} y={180} />)

    const anchor = screen.getByTestId('ctx-menu-anchor')
    // 0×0 会让 trigger 跳过对齐计算（见文件头注释），必须至少 1px
    expect(anchor.style.width).not.toBe('0px')
    expect(anchor.style.height).not.toBe('0px')
    expect(anchor.style.position).toBe('fixed')
    expect(anchor.style.left).toBe('320px')
    expect(anchor.style.top).toBe('180px')
    expect(anchor.style.pointerEvents).toBe('none')
  })
})
