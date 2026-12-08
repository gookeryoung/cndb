/** 思维导图的 Markdown 骨架（需求 0241 延伸，方案 A）.
 *
 * 取舍：思维导图**不新增文档体裁**。正文就是一篇普通 Markdown，里面放一个
 * ```` ```mermaid ```` 围栏，用 Mermaid 的 `mindmap` 语法描述层级。
 *
 * 为什么不做独立体裁（对比 ADR 0203 白板）：
 * - 思维导图的产物本来就是一棵可读的层级列表，Markdown 缩进列表 + mindmap 围栏
 *   同时满足「机器可渲染」与「人可 diff / 可检索 / 可导出 md·docx·pdf」；
 * - 独立体裁要配编辑引擎（现有依赖里没有）、新的导出门禁、备份往返与 e2e，
 *   按白板先例是 4 期工程；而这里零新增依赖、零后端改动（Mermaid 已随文档 chunk 懒加载，
 *   mindmap 定义块仅 10.3 KiB gzip）。
 *
 * 代价（已知且接受）：编辑靠改缩进文本，没有拖拽。真需要拖拽编辑时另立 ADR 评估自研树编辑器。
 */

/** 新建「思维导图」文档时的初始正文：一个最小可渲染的 mindmap + 缩进列表说明 */
export function createMindmapDoc(title: string): string {
  // 标题进 mindmap 根节点：`root((文本))` 是 Mermaid 的圆形节点语法，需转义括号与引号
  const safe = (title || '思维导图').replace(/[()"]/g, '').trim() || '思维导图'
  return `# ${title || '思维导图'}

\`\`\`mermaid
mindmap
  root((${safe}))
    分支一
      子项
      子项
    分支二
      子项
\`\`\`

## 怎么改

- 缩进就是层级：每多两个空格深一层，改缩进即改结构。
- 节点文本直接写在缩进后面，支持中文与标点。
- 节点形状：\`root((圆形))\` / \`方形\` / \`圆角(圆角)\`，按需替换。
- 图形随正文实时渲染（只读预览即可看到），不进知识图谱、不参与双链解析。
`
}

/** 判断一篇 Markdown 正文里是否含 mindmap 围栏（供文档列表/编辑器提示用） */
export function hasMindmapFence(content: string | null | undefined): boolean {
  if (!content) return false
  return /```(?:mermaid|mmd)\s*\n\s*mindmap\b/i.test(content)
}
