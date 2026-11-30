/** 右键菜单的定位锚点（需求 0197 C4 / 0201）.
 *
 * 场景：把 antd `Dropdown` 定位到鼠标点击处，用一个绝对定位的空 div 当 anchor。
 *
 * 为什么不能是 `width: 0, height: 0`：`@rc-component/trigger` 的 `useAlign` 会先量
 * 弹层自身尺寸算缩放比，`scaleX === 0 || scaleY === 0` 时**直接 return 不定位**，
 * 弹层就停在初始的 `inset: -1000vh auto auto -1000vw` —— 也就是视口外
 * （E2E 表现为「element is outside of the viewport」，人工表现为右键没反应）。
 * 锚点自身尺寸为 0 时会连带量出 0 尺寸，所以这里必须留 1×1。
 *
 * 为什么必须转发 `ref`：`Dropdown` 会用 `cloneElement` 把 `ref` 塞给 children，
 * trigger 再靠这个 ref 拿到 `targetEle` 去量位置。自定义组件不转发 ref 时
 * `targetEle` 永远是 null，`useAlign` 里的 `if (popupEle && target && open)` 不成立，
 * 对齐同样被跳过 —— 表现与 0×0 完全一样（弹层停在 -1000vw/-1000vh）。
 * 只修尺寸不修 ref 是治不好的，两者缺一不可。
 *
 * `pointerEvents: none`：1px 的锚点不应该吃掉落在它上面的点击。
 */
import type { Ref } from 'react'

export default function ContextMenuAnchor({ x, y, ref }: { x: number; y: number; ref?: Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      data-testid="ctx-menu-anchor"
      style={{
        position: 'fixed',
        left: x,
        top: y,
        width: 1,
        height: 1,
        pointerEvents: 'none',
      }}
    />
  )
}
