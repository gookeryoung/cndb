/**
 * 兼容层再导出（ADR 0203 D7「不得另写一份口径」）。
 *
 * 插件本体搬到 `frontend/scripts/postcss-chrome81.mjs`：主站也要用它（ADR 0212 P1
 * 的 bpmn-js 官方样式含 4 处 `:focus-visible`），规则若留在白板子应用目录下，
 * 主站引用它就成了「子应用反向依赖主站构建链」的怪方向。保留本文件只是
 * 让 `scene-app/vite.config.ts` 的 import 路径继续成立，内容为零逻辑。
 */
export { default } from '../scripts/postcss-chrome81.mjs'
