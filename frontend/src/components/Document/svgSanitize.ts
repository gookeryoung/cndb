/** SVG 白名单清洗（唯一实现）。
 *
 * 后端产出与本生成的 SVG 都不含脚本，这里仍做一次防御性清洗：去掉
 * `<script>` 与行内事件属性，避免「渲染器被替换 / 数据被篡改」时把脚本
 * 直接注入到 `dangerouslySetInnerHTML`。
 *
 * 单独成文件是为了让**不需要**图表依赖的调用方（如 Mermaid 代码块）只引这一小段，
 * 而不是把整个 `ChartEmbed`（antd + react-query）拖进自己的懒加载 chunk。
 */

/** 防御性清洗：去掉 `<script>` 与行内事件属性（`on*="…"` / `on*='…'`） */
export function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
}
