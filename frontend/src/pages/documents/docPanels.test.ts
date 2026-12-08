/**
 * 文档面板门控纯函数矩阵（需求 0255 C1–C5）.
 *
 * 口径：
 * - C1 体裁硬门控：只有 `kind === 'text'` 才有大纲入口；
 * - C2 思维导图不单独判定体裁（它仍是 `text`），只在正文可解析时多给一个面板；
 * - C3 内容门控是软门控：空正文的 markdown **仍有**大纲入口（走空态）；
 * - C5 单一入口：页面不再散写 `!isAssetDoc && !isSceneDoc && !isBpmnDoc`。
 */
import { describe, expect, it } from 'vitest'

import { availableDocPanels, docPanelsFor } from './docPanels'

const DESKTOP = { isDesktop: true }
const MOBILE = { isDesktop: false }

const MINDMAP_DOC = [
  '# 背景',
  '',
  '正文',
  '',
  '```mermaid',
  'mindmap',
  '  root((中心))',
  '    分支',
  '```',
  '',
].join('\n')

const BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d1">
  <bpmn:process id="p1" />
</bpmn:definitions>`

const SCENE_JSON = '{"type":"excalidraw","elements":[],"appState":{}}'

describe('availableDocPanels：体裁矩阵（C1）', () => {
  it('text 体裁：三个面板按内容与设备判定', () => {
    expect(availableDocPanels('text', '# 标题\n\n正文', DESKTOP)).toEqual({
      outline: true,
      mindmap: false,
      split: true,
    })
    // 窄屏没有并排查看
    expect(availableDocPanels('text', '# 标题', MOBILE)).toEqual({
      outline: true,
      mindmap: false,
      split: false,
    })
  })

  it('scene / bpmn / asset / unknown / folder：三个面板全不给', () => {
    for (const kind of ['scene', 'bpmn', 'asset', 'unknown', 'folder'] as const) {
      expect(availableDocPanels(kind, SCENE_JSON, DESKTOP)).toEqual({
        outline: false,
        mindmap: false,
        split: false,
      })
    }
  })

  it('bpmn 正文即使含有 `#` 起首行也不给大纲（避免假标题）', () => {
    const withHash = `${BPMN_XML}\n<!-- # 看起来像标题 -->`
    expect(availableDocPanels('bpmn', withHash, DESKTOP).outline).toBe(false)
  })
})

describe('availableDocPanels：思维导图（C2）', () => {
  it('text 体裁 + 可解析围栏：额外给思维导图面板，大纲同时保留', () => {
    const panels = availableDocPanels('text', MINDMAP_DOC, DESKTOP)
    expect(panels).toEqual({ outline: true, mindmap: true, split: true })
  })

  it('仅有围栏、无标题：大纲仍给入口（软门控 C3），思维导图面板也在', () => {
    const onlyFence = '```mermaid\nmindmap\n  root((中心))\n    分支\n```\n'
    const panels = availableDocPanels('text', onlyFence, DESKTOP)
    expect(panels.outline).toBe(true)
    expect(panels.mindmap).toBe(true)
  })

  it('结构非法的围栏：不给思维导图面板（ADR 0243 I3）', () => {
    const broken = '```mermaid\nmindmap\n  a\n  b\n```\n'
    expect(availableDocPanels('text', broken, DESKTOP).mindmap).toBe(false)
  })
})

describe('availableDocPanels：内容软门控（C3）', () => {
  it('空正文的 markdown 仍有大纲入口', () => {
    expect(availableDocPanels('text', '', DESKTOP).outline).toBe(true)
    expect(availableDocPanels('text', null, DESKTOP).outline).toBe(true)
    expect(availableDocPanels('text', '只有正文没有标题', DESKTOP).outline).toBe(true)
  })
})

describe('docPanelsFor：只经 docKindOf 判定（C1 / C5）', () => {
  it('content_type 映射到体裁后与 availableDocPanels 一致', () => {
    expect(docPanelsFor('markdown', '# 标题', DESKTOP)).toEqual(
      availableDocPanels('text', '# 标题', DESKTOP),
    )
    expect(docPanelsFor('bpmn', BPMN_XML, DESKTOP)).toEqual({
      outline: false,
      mindmap: false,
      split: false,
    })
    expect(docPanelsFor('scene', SCENE_JSON, DESKTOP)).toEqual({
      outline: false,
      mindmap: false,
      split: false,
    })
  })

  it('文件夹不算 text：面板全不给', () => {
    expect(docPanelsFor('markdown', '# 标题', { ...DESKTOP, isFolder: true }).outline).toBe(false)
  })

  it('未知 / 空 content_type 走 unknown：面板全不给（C1 顺带修 unknown）', () => {
    expect(docPanelsFor(undefined, '# 标题', DESKTOP).outline).toBe(false)
    expect(docPanelsFor('application/pdf', '# 标题', DESKTOP).outline).toBe(false)
  })
})
