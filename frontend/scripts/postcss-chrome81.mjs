/**
 * 把现代 CSS 写法降级成 Chromium 81 可用的等价物（ADR 0026 / ADR 0203 D7 / ADR 0212 P1）.
 *
 * 为什么需要它：外部引擎的样式面向现代内核。实测数据：
 *  - Excalidraw 的 `index.css` 命中 19 处 `:focus-visible`、16 处逻辑属性、14 处 `inset:`；
 *  - bpmn-js 的 `bpmn-js.css` 命中 4 处 `:focus-visible`（`.djs-popup-tab` /
 *    `.djs-popup-breadcrumbs-item`），另有 3 处 `color-mix()`（不在门禁规则内，
 *    Chrome 81 只是丢掉这几条装饰性声明）。
 * 主站对这些是**硬失败**（`check-browser-compat`）：可选功能不能因为它在 Chrome 81
 * 白屏 / 错版而拖垮整页。
 *
 * 三条路里只有第三条是「解决问题」：
 *  ① 放宽门禁 —— 等于拿 H 级口径换功能（禁止）；
 *  ② 让功能在旧内核上白屏 —— 功能黑洞；
 *  ③ **降级写法**（本插件）：语义等价、旧内核可解析，现代内核行为不变。
 *
 * 降级规则（与 `scripts/browser-compat-rules.mjs` 的 FORBIDDEN_IN_CSS 一一对应）：
 *  - `inset: a b c d`        → `top/right/bottom/left`
 *  - `padding-inline: a b`   → `padding-left` + `padding-right`（本项目固定 zh-CN、无 RTL）
 *  - `margin-inline-start`   → `margin-left`（block → top/bottom），含 border-*-width 等后缀
 *  - `inline-size` / `block-size`（含 min-/max-）→ `width` / `height`
 *  - `:where(...)`           → 内容原样展开（0 特异性在旧内核不可表达，取近似）
 *  - `:focus-visible`        → `:focus`
 *
 * 选择器降级会略微放宽适用范围（`:focus` 在鼠标点击时也命中），这是旧内核上可接受的
 * 取舍——只影响焦点样式，不涉及数据或权限。
 *
 * **单一来源**：主站 `vite.config.ts` 与白板沙箱 `scene-app/vite.config.ts` 用的是
 * 同一个文件（`scene-app/postcss.chrome81.mjs` 只是这里的一行再导出），避免两份规则
 * 各自漂移（ADR 0203 D7「不得另写一份口径」）。
 *
 * 关于与 `postcss-logical` 的关系：两者有交集（逻辑属性），但覆盖面不同——
 * `postcss-logical` 会处理 `inset-block-start` / `text-align: start` / `transition`
 * 里的逻辑关键字，本插件不碰；本插件处理 `:where()` / `:focus-visible`，它不碰。
 * 同时启用时本插件在前：先把交集部分转成物理属性，`postcss-logical` 随后看到的就是
 * 已经物理化的声明，属于无副作用的重叠。
 */

/** 逻辑侧 → 物理侧（固定 LTR） */
const LOGICAL_SIDE = {
  'inline-start': 'left',
  'inline-end': 'right',
  'block-start': 'top',
  'block-end': 'bottom',
}

/** `a` / `a b` / `a b c` / `a b c d` → [top, right, bottom, left] */
function expandBox(value) {
  const parts = value.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]]
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]]
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]]
  return [parts[0], parts[1], parts[2], parts[3]]
}

/** 展开最后一个 `:where(...)`；找不到返回 null */
function expandOneWhere(selector) {
  const start = selector.indexOf(':where(')
  if (start === -1) return null
  let depth = 0
  for (let i = start + ':where'.length; i < selector.length; i += 1) {
    if (selector[i] === '(') depth += 1
    else if (selector[i] === ')') {
      depth -= 1
      if (depth === 0) {
        const inner = selector.slice(start + ':where('.length, i)
        return selector.slice(0, start) + inner + selector.slice(i + 1)
      }
    }
  }
  return null
}

export default function chrome81() {
  return {
    postcssPlugin: 'cn-chrome81',
    Declaration(decl) {
      const prop = decl.prop.toLowerCase()
      const value = decl.value

      if (prop === 'inset') {
        const [top, right, bottom, left] = expandBox(value)
        const pairs = [['top', top], ['right', right], ['bottom', bottom], ['left', left]]
        for (const [side, val] of pairs) decl.cloneBefore({ prop: side, value: val })
        decl.remove()
        return
      }

      // padding-inline / margin-block / …
      const boxMatch = /^(padding|margin)-(inline|block)$/.exec(prop)
      if (boxMatch) {
        const [, base, axis] = boxMatch
        const box = expandBox(value)
        // inline 轴的取值顺序是 left/right；block 轴是 top/bottom
        const first = axis === 'inline' ? `${base}-left` : `${base}-top`
        const second = axis === 'inline' ? `${base}-right` : `${base}-bottom`
        decl.cloneBefore({ prop: first, value: box[0] })
        decl.cloneBefore({ prop: second, value: axis === 'inline' ? box[1] : box[2] })
        decl.remove()
        return
      }

      // padding-inline-start / margin-block-end / border-inline-start-width …
      const sideMatch = /^(padding|margin|border)-(inline|block)-(start|end)(-width|-style|-color)?$/.exec(prop)
      if (sideMatch) {
        const [, base, axis, edge, suffix = ''] = sideMatch
        const physical = LOGICAL_SIDE[`${axis}-${edge}`]
        decl.cloneBefore({ prop: `${base}-${physical}${suffix}`, value })
        decl.remove()
        return
      }

      // inline-size / block-size / min-inline-size / max-block-size
      const sizeMatch = /^(min-|max-)?(inline|block)-size$/.exec(prop)
      if (sizeMatch) {
        const [, prefix = '', axis] = sizeMatch
        decl.cloneBefore({ prop: `${prefix}${axis === 'inline' ? 'width' : 'height'}`, value })
        decl.remove()
      }
    },
    Rule(rule) {
      if (!rule.selectors.some(sel => /:where\(|:focus-visible/.test(sel))) return
      rule.selectors = rule.selectors.map(sel => {
        let out = sel.replace(/:focus-visible/g, ':focus')
        let expanded = expandOneWhere(out)
        while (expanded !== null) {
          out = expanded
          expanded = expandOneWhere(out)
        }
        return out
      })
    },
  }
}
chrome81.postcss = true
