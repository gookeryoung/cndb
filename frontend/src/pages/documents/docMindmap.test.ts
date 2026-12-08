/** 思维导图骨架（需求 0241 延伸，方案 A）.
 *
 * 思维导图不是独立体裁：正文是一篇普通 Markdown，里面放 mindmap 围栏。
 * 这里只测「生成的骨架能被 Mermaid 白名单识别」与「围栏检测」两件事——
 * 渲染本身由 `MermaidBlock` 负责（其单测已覆盖）。
 */

import { describe, expect, it } from 'vitest'

import { createMindmapDoc, hasMindmapFence } from './docMindmap'
import { diagramTypeLabel, isSupportedDiagramType } from '@/components/Document/mermaidFence'

describe('createMindmapDoc', () => {
  it('生成的正文含 mermaid 围栏且能被白名单识别为思维导图', () => {
    const content = createMindmapDoc('技术选型')
    expect(content).toContain('```mermaid')
    expect(content).toContain('mindmap')
    // 从围栏体内抽出 mindmap 源码，交给白名单判定
    const body = content.split('```mermaid')[1].split('```')[0]
    expect(isSupportedDiagramType(body)).toBe(true)
    expect(diagramTypeLabel(body)).toBe('思维导图')
  })

  it('标题进根节点；括号与引号被剔除，避免破坏 Mermaid 语法', () => {
    const content = createMindmapDoc('架构(草案)"v2"')
    expect(content).toContain('root((架构草案v2))')
    expect(content).toContain('# 架构(草案)"v2"')
  })

  it('标题为空时回落为「思维导图」，不产出空节点', () => {
    const content = createMindmapDoc('')
    expect(content).toContain('root((思维导图))')
    expect(content).toContain('# 思维导图')
  })

  it('骨架自带「怎么改」说明，缩进即层级', () => {
    const content = createMindmapDoc('规划')
    expect(content).toContain('缩进就是层级')
    expect(content).toMatch(/^ {4}分支一$/m)
    expect(content).toMatch(/^ {6}子项$/m)
  })
})

describe('hasMindmapFence', () => {
  it('识别含 mindmap 围栏的正文', () => {
    expect(hasMindmapFence(createMindmapDoc('x'))).toBe(true)
    expect(hasMindmapFence('```mermaid\nmindmap\n  root((a))\n```')).toBe(true)
    expect(hasMindmapFence('```mmd\nmindmap\n  root\n```')).toBe(true)
  })

  it('非 mindmap 围栏与空正文返回 false', () => {
    expect(hasMindmapFence('```mermaid\nflowchart TD\n A-->B\n```')).toBe(false)
    expect(hasMindmapFence('# 普通文档\n\n正文')).toBe(false)
    expect(hasMindmapFence('')).toBe(false)
    expect(hasMindmapFence(null)).toBe(false)
    expect(hasMindmapFence(undefined)).toBe(false)
  })
})
