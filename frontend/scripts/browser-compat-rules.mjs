/**
 * Chromium 81 CSS 基线规则（单一来源，ADR 0026 D7）。
 *
 * 为什么要单独一个文件：主站 `check-browser-compat.mjs` 与白板沙箱子应用的
 * `scene-app/scripts/check-compat.mjs` 必须用**同一份**口径。子应用落在 `dist/scene/`，
 * 主站门禁扫不到它——如果各写一份列表，两处会漂移，门禁就失去判别力
 * （ADR 0203 D7「不得另写一份口径」）。
 *
 * 同样被 `scene-app/postcss.config.mjs` 的**降级插件**复用：它按这份规则找出引擎
 * CSS 里的越界写法，再生成 Chrome 81 可用的等价物（而不是删规则/关掉门禁）。
 */
export const FORBIDDEN_IN_CSS = [
  { re: /:where\(/g, label: ':where()（Chrome 88+，整条选择器会被丢弃）' },
  { re: /:focus-visible/g, label: ':focus-visible（Chrome 86+）' },
  {
    re: /(?<![\w-])(?:padding|margin|border)-(?:inline|block)(?:-(?:start|end|width|style|color))?\s*:/g,
    label: '逻辑属性（Chrome 87+）',
  },
  {
    re: /(?<![\w-])(?:min-|max-)?(?:inline|block)-size\s*:/g,
    label: '逻辑尺寸属性（Chrome 87+）',
  },
  { re: /(?<![\w-])inset\s*:/g, label: 'inset 简写（Chrome 87+）' },
]
