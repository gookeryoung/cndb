/** Markdown 高亮标记 `==文本==` 解析（需求 0247 / ADR 0247 I1）—— 纯逻辑层.
 *
 * 覆盖：基本区间 / 多段 / 边界 `===` / 空白与空内容 / 未闭合 / 行内代码 / 围栏代码块 /
 * 整篇偏移 / 片段切分。三端（查看态 / 编辑器 / 导出）共用同一解析，这里就是它的口径。
 */

import { describe, expect, it } from 'vitest'

import { parseMarks, parseMarksInLine, splitMarksInLine } from './markSyntax'

/** 用可见内容表示区间，便于断言 */
const inners = (line: string) => parseMarksInLine(line).map(r => line.slice(r.innerFrom, r.innerTo))

describe('parseMarksInLine', () => {
  it('基本高亮：吃掉定界符只留内容', () => {
    expect(inners('前 ==重点== 后')).toEqual(['重点'])
  })

  it('同一行多段互不重叠', () => {
    expect(inners('==甲== 与 ==乙==')).toEqual(['甲', '乙'])
  })

  it('区间位置正确（from/to 含定界符，inner 在内）', () => {
    const [range] = parseMarksInLine('ab==cd==ef')
    expect(range).toEqual({ from: 2, to: 8, innerFrom: 4, innerTo: 6 })
  })

  it('`===` 不当高亮（避免把 a===b 误判）', () => {
    expect(inners('a===b')).toEqual([])
  })

  it('内容首尾为空白 / 空内容不匹配', () => {
    expect(inners('== 前后空格 ==')).toEqual([])
    expect(inners('====')).toEqual([])
  })

  it('未闭合保持原文，不吞字符', () => {
    expect(inners('==未闭合')).toEqual([])
    expect(inners('a ==b')).toEqual([])
  })

  it('行内代码内的 `==` 视为字面量', () => {
    expect(inners('`==码==`')).toEqual([])
    expect(inners('正文 `==码==` 与 ==真==')).toEqual(['真'])
  })

  it('双反引号行内代码同样跳过', () => {
    expect(inners('``==码==``')).toEqual([])
  })

  it('中文优先的常见写法', () => {
    expect(inners('==注意：不要重复==提交')).toEqual(['注意：不要重复'])
  })
})

describe('parseMarks（整篇）', () => {
  it('区间按正文偏移，跨行各自统计', () => {
    const text = 'a ==一== b\nc ==二== d'
    const ranges = parseMarks(text)
    expect(ranges.map(r => text.slice(r.innerFrom, r.innerTo))).toEqual(['一', '二'])
    expect(ranges[0]!.from).toBe(2)
    expect(ranges[1]!.from).toBe(text.indexOf('==二=='))
  })

  it('围栏代码块内整体跳过（含未闭合围栏吃到文末）', () => {
    const fenced = '==外==\n\n```ts\nconst x = "==内=="\n```\n\n==外二=='
    expect(parseMarks(fenced).map(r => fenced.slice(r.innerFrom, r.innerTo))).toEqual(['外', '外二'])

    const unclosed = '==外==\n\n```\n==内=='
    expect(parseMarks(unclosed).map(r => unclosed.slice(r.innerFrom, r.innerTo))).toEqual(['外'])
  })

  it('~~~ 围栏与 ``` 同口径', () => {
    const text = '~~~\n==内==\n~~~\n==外=='
    expect(parseMarks(text).map(r => text.slice(r.innerFrom, r.innerTo))).toEqual(['外'])
  })

  it('空正文 / 无标记时返回空数组（快速路径）', () => {
    expect(parseMarks('')).toEqual([])
    expect(parseMarks('没有标记的正文')).toEqual([])
  })
})

describe('splitMarksInLine', () => {
  it('切成文本 / 高亮交替片段', () => {
    expect(splitMarksInLine('前 ==重点== 后')).toEqual([
      { text: '前 ', marked: false },
      { text: '重点', marked: true },
      { text: ' 后', marked: false },
    ])
  })

  it('无标记时原样返回一段', () => {
    expect(splitMarksInLine('正文')).toEqual([{ text: '正文', marked: false }])
  })

  it('首尾就是高亮时不产出空文本片段', () => {
    expect(splitMarksInLine('==整段==')).toEqual([{ text: '整段', marked: true }])
  })

  it('未闭合时原样返回（不丢字符）', () => {
    expect(splitMarksInLine('==未闭合')).toEqual([{ text: '==未闭合', marked: false }])
  })
})
