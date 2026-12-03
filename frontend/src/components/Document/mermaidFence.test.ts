import { describe, expect, it } from 'vitest'
import {
  detectDiagramType,
  diagramTypeLabel,
  isMermaidLanguage,
  isSupportedDiagramType,
  supportedDiagramTypes,
  unsupportedDiagramText,
} from './mermaidFence'

describe('Mermaid 围栏识别', () => {
  it('只认 mermaid / mmd，大小写不敏感，可带 language- 前缀', () => {
    expect(isMermaidLanguage('mermaid')).toBe(true)
    expect(isMermaidLanguage('Mermaid')).toBe(true)
    expect(isMermaidLanguage('mmd')).toBe(true)
    expect(isMermaidLanguage('language-mermaid')).toBe(true)
  })

  it('其它围栏语言不交给 Mermaid', () => {
    for (const lang of ['ts', 'python', 'mermaidx', 'java', '', null, undefined]) {
      expect(isMermaidLanguage(lang as string | null | undefined)).toBe(false)
    }
  })
})

describe('图类型识别', () => {
  it('识别七类白名单图型与它们的别名写法', () => {
    const cases: Array<[string, string]> = [
      ['flowchart TD\n  A --> B', 'flowchart'],
      ['graph LR\n  A --> B', 'flowchart'],
      ['sequenceDiagram\n  A->>B: hi', 'sequence'],
      ['classDiagram\n  class A', 'class'],
      ['stateDiagram-v2\n  [*] --> A', 'state'],
      ['erDiagram\n  A ||--o{ B : has', 'er'],
      ['gantt\n  title 排期', 'gantt'],
      ['journey\n  title 旅程', 'journey'],
    ]
    for (const [code, expected] of cases) {
      expect(detectDiagramType(code), code).toBe(expected)
    }
  })

  it('跳过前导空行、%% 注释与 front-matter', () => {
    expect(detectDiagramType('\n\n%% 注释\nflowchart TD\n A-->B')).toBe('flowchart')
    expect(detectDiagramType('---\ntitle: 标题\n---\nsequenceDiagram\n A->>B: x')).toBe('sequence')
  })

  it('白名单外与无法识别的类型不算支持', () => {
    expect(isSupportedDiagramType('pie\n  "a": 1')).toBe(false)
    expect(isSupportedDiagramType('mindmap\n  root')).toBe(false)
    expect(isSupportedDiagramType('')).toBe(false)
    expect(detectDiagramType('pie title x')).toBeNull()
  })

  it('中文名与占位文案可读', () => {
    expect(diagramTypeLabel('erDiagram\n A ||--o{ B : has')).toBe('ER 图')
    expect(diagramTypeLabel('pie\n "a": 1')).toBeNull()
    expect(supportedDiagramTypes()).toHaveLength(7)
    expect(unsupportedDiagramText('pie\n "a": 1')).toContain('暂不支持 pie 图')
    expect(unsupportedDiagramText('pie\n "a": 1')).toContain('七类')
    expect(unsupportedDiagramText('')).toContain('未识别出图类型')
  })
})
