/** Mermaid 代码块的判定与白名单（ADR 0212 P3 D3）.
 *
 * 文档正文里的 ```` ```mermaid ```` 围栏由 `MermaidBlock` 懒渲染；这一段是**纯逻辑**
 * （零依赖），供渲染组件、编辑器提示与单测共用。
 *
 * 为什么要有白名单：Mermaid 支持二十多种图类型，但其中一部分（cynefin、architecture、
 * sankey…）依赖体量很大的可选包，且语义与「文档内轻量图」的定位不符。ADR 0212
 * 边界 4 只承诺 flowchart / sequence / class / state / er / gantt / journey 七类，
 * 需求 0241 追加思维导图（mindmap，8 类）；其余类型给可读占位，**不动态执行任意 JS**。
 *
 * mindmap 的引擎定义块（`mermaid.core/mindmap-definition-*.mjs`）实测 42.5 KiB 原始 /
 * 10.3 KiB gzip，随 Mermaid 主包懒加载，不新增依赖、不进首屏。
 */

/** Mermaid 的围栏语言标识（大小写不敏感；`mmd` 是 Mermaid 官方 CLI 的扩展名） */
const MERMAID_LANGUAGES = /^(mermaid|mmd)$/i

/** ADR 0212 边界 4 承诺支持的图类型 → 中文名（需求 0241 追加 思维导图） */
const SUPPORTED_DIAGRAM_TYPES: Record<string, string> = {
  flowchart: '流程图',
  sequence: '时序图',
  class: '类图',
  state: '状态图',
  er: 'ER 图',
  gantt: '甘特图',
  journey: '用户旅程图',
  mindmap: '思维导图',
}

/** 图类型首行关键字 → 规范类型（Mermaid 里 `graph` 是 `flowchart` 的旧写法，
 *  `stateDiagram-v2` / `classDiagram` 等带后缀） */
const TYPE_ALIASES: Record<string, string> = {
  // 关键字统一按「小写 + 去掉连字符」比对（sequenceDiagram → sequencediagram）
  graph: 'flowchart',
  flowcharts: 'flowchart',
  sequencediagram: 'sequence',
  classdiagram: 'class',
  classdiagramv2: 'class',
  statediagram: 'state',
  statediagramv2: 'state',
  erdiagram: 'er',
  gantt: 'gantt',
  journey: 'journey',
}

/** 该围栏语言标识是否要交给 Mermaid 渲染 */
export function isMermaidLanguage(language?: string | null): boolean {
  if (!language) return false
  // 预览侧的 language 可能带 `language-` 前缀（rehype 的原样输出）
  return MERMAID_LANGUAGES.test(language.replace(/^language-/, '').trim())
}

/** 源码首行的图类型关键字（原样小写，如 `statediagram-v2` / `pie`）；无则 null */
export function diagramKeyword(code: string): string | null {
  const first = firstMeaningfulLine(code)
  if (!first) return null
  return /^([A-Za-z][\w-]*)/.exec(first)?.[1]?.toLowerCase() ?? null
}

/** 从源码首行识别图类型（返回规范名，如 `flowchart`）；白名单外或无法识别返回 null */
export function detectDiagramType(code: string): string | null {
  const keyword = diagramKeyword(code)
  if (!keyword) return null
  // `stateDiagram-v2` / `classDiagram-v2` 去掉连字符后再查别名表
  return TYPE_ALIASES[keyword.replace(/-/g, '')] ?? (keyword in SUPPORTED_DIAGRAM_TYPES ? keyword : null)
}

/** 是否是白名单内的图类型（ADR 0212 边界 4） */
export function isSupportedDiagramType(code: string): boolean {
  const type = detectDiagramType(code)
  return type != null && type in SUPPORTED_DIAGRAM_TYPES
}

/** 图类型的中文名（未识别返回 null） */
export function diagramTypeLabel(code: string): string | null {
  const type = detectDiagramType(code)
  return type ? (SUPPORTED_DIAGRAM_TYPES[type] ?? null) : null
}

/** 白色名单里的全部图类型（供提示文案使用） */
export function supportedDiagramTypes(): string[] {
  return Object.values(SUPPORTED_DIAGRAM_TYPES)
}

/** 白名单外的占位文案：说清「没渲染什么」与「怎样才能渲染」 */
export function unsupportedDiagramText(code: string): string {
  const keyword = diagramKeyword(code)
  const head = keyword ? `暂不支持 ${keyword} 图` : '未识别出图类型'
  const count = Object.keys(SUPPORTED_DIAGRAM_TYPES).length
  return `${head}：文档内轻量图只渲染 ${supportedDiagramTypes().join(' / ')} 共 ${count} 类，其余类型保留源码、不执行渲染。`
}

/** 首个非空、非注释行（Mermaid 允许在类型行前写 `%%` 注释与 `---` front-matter） */
function firstMeaningfulLine(code: string): string | null {
  for (const raw of (code ?? '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('%%')) continue
    // front-matter / 指令块（`---` 包起来的 config）跳过，交给下一个有效行
    if (line === '---') continue
    if (line.startsWith('title:')) continue
    return line
  }
  return null
}
