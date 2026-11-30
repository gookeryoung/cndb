/** ContextMenuAnchor —— 右键菜单定位锚点（需求 0197 C4）.
 *
 * 钉住三件事（任何一条破了菜单都会停在视口外 `inset: -1000vh auto auto -1000vw`）：
 *  1) 非零尺寸：0×0 会让 `@rc-component/trigger` 的 `useAlign` 量出 0 缩放比后直接 return；
 *  2) 转发 `ref`：trigger 靠 `cloneElement` 塞进来的 ref 取 `targetEle`，拿不到就整段对齐跳过；
 *  3) 不吃点击：`pointerEvents: none`，锚点压在列表行上时不拦截行点击。
 */
import { createRef } from 'react'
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

  it('把 ref 转发到锚点 div（trigger 靠它拿 targetEle）', () => {
    const ref = createRef<HTMLDivElement>()
    render(<ContextMenuAnchor x={0} y={0} ref={ref} />)

    // 不转发 ref 时 trigger 的 targetEle 为 null → useAlign 整段跳过 → 菜单落在视口外
    expect(ref.current).toBe(screen.getByTestId('ctx-menu-anchor'))
  })
})
