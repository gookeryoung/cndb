/**
 * 子应用的 Chromium 81 垫片（ADR 0203 D7）。
 *
 * 与主站 `frontend/src/compat/polyfills.ts` 同口径，但**独立一份**：沙箱子应用是独立
 * 构建（iframe 内运行），主站的垫片不会随之加载。引擎产物实测用到：
 *
 * - `Array.prototype.at`（引擎内部大量 `.at(-1)`，Chrome 92+）
 * - `Object.hasOwn`（Chrome 93+）
 * - `String.prototype.replaceAll`（Chrome 85+）
 *
 * 只补这三个：它们在引擎 dist 里确有出现；其余现代 API（structuredClone /
 * randomUUID / Promise.any / toSorted）实测未出现，不引入以免白吃体积。
 */
import 'core-js/actual/array/at'
import 'core-js/actual/object/has-own'
import 'core-js/actual/string/replace-all'
