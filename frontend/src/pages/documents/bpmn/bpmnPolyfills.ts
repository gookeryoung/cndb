/**
 * 流程图引擎（bpmn-js）需要的 Chromium 81 垫片（ADR 0212 P1）。
 *
 * 为什么不并进 `src/compat/polyfills.ts`：那是**所有**文档页消费方共用的集合
 * （`MarkdownPreview` / `DocumentEditorPage` / 导出 PDF），加进去会把两个包
 * （structuredClone 尤其会拖进整套结构化克隆的实现）算到首屏与编辑器 chunk 上。
 * 这两个 API 只有 bpmn-js 用得到，因此跟着它的懒加载 chunk 走（ADR 0026 D3 同一口径）。
 *
 * - `structuredClone`：`diagram-js/lib/core/Canvas.js` 的 `Canvas.prototype.viewbox()`
 *   在命中缓存时**无 typeof 守卫**直接调用，Chrome 81 一加载查看器就抛 TypeError；
 * - `Object.hasOwn`：`domify` 在解析 SVG 时调用（Chrome 93+）。
 *
 * 注意 core-js 的模块路径在 ESM 下必须带 `.js`，否则 Node 解析不到扩展名
 * （`ERR_MODULE_NOT_FOUND`，构建期就会炸）。
 */
import 'core-js/actual/structured-clone.js'
import 'core-js/actual/object/has-own'
