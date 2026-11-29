/**
 * 把现代 CSS 写法降级成 Chromium 81 可用的等价物（ADR 0203 D7 / ADR 0026）。
 *
 * 为什么需要它：Excalidraw 的 `index.css` 面向现代内核，实测命中 19 处
 * `:focus-visible`、10 处 `margin-inline` / 6 处 `padding-inline`、14 处 `inset:`。
 * 主站对这些是**硬失败**（`check-browser-compat`），白板也不例外：白板是可选功能，
 * 不能因为它在 Chrome 81 白屏 / 错版而拖垮整个文档页。
 *
 * 三条路里只有第三条是「解决问题」：
 *  ① 放宽门禁 —— 等于拿 H 级口径换功能（禁止）；
 *  ② 让白板在旧内核上白屏 —— 功能黑洞；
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

export default function sceneChrome81() {
  return {
    postcssPlugin: 'scene-chrome81',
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
sceneChrome81.postcss = true
