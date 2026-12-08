/** markdownEdit 纯函数测试 —— 编辑器 Markdown 快捷操作. */

import { describe, expect, it } from 'vitest'

import {
  INDENT_UNIT,
  buildTableSkeleton,
  indentLines,
  insertHorizontalRule,
  insertLink,
  setHeadingLevel,
  toggleHeading,
  toggleLinePrefix,
  toggleOrderedList,
  toggleStrikethrough,
  toggleTaskCheckedInLine,
  toggleTaskList,
  wrapCodeBlock,
  wrapSelection,
} from './markdownEdit'

describe('wrapSelection', () => {
  it('选中文本两侧加粗，选区仍在文字上', () => {
    const r = wrapSelection('前半 后半', 3, 5, '**')
    expect(r.value).toBe('前半 **后半**')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('后半')
  })

  it('无选中时插入占位并选中占位文本', () => {
    const r = wrapSelection('abc', 1, 1, '*')
    expect(r.value).toBe('a*文本*bc')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('文本')
  })

  it('选区内已含标记时再次点击取消', () => {
    const r = wrapSelection('a **b** c', 2, 7, '**')
    expect(r.value).toBe('a b c')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('b')
  })

  it('选区紧贴外侧标记时取消（光标只选中文字的情形）', () => {
    const r = wrapSelection('a **b** c', 4, 5, '**')
    expect(r.value).toBe('a b c')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('b')
  })

  it('行内代码用同一标记作为前后缀', () => {
    const r = wrapSelection('let x = 1', 0, 9, '`')
    expect(r.value).toBe('`let x = 1`')
  })

  it('越界/倒置选区被归一化，不抛错', () => {
    expect(() => wrapSelection('abc', 99, -5, '**')).not.toThrow()
    expect(wrapSelection('abc', 99, -5, '**').value).toBe('abc**文本**')
  })
})

describe('toggleLinePrefix（无序列表 / 引用）', () => {
  it('单行加前缀，并选中整行', () => {
    const r = toggleLinePrefix('第一行\n第二行', 0, 0, '- ')
    expect(r.value).toBe('- 第一行\n第二行')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('- 第一行')
  })

  it('多行补齐缺失前缀（部分已有时不重复加）', () => {
    const r = toggleLinePrefix('- a\nb', 0, 5, '- ')
    expect(r.value).toBe('- a\n- b')
  })

  it('所选行全部已带前缀时再点一次移除（幂等切换）', () => {
    const r = toggleLinePrefix('- a\n- b', 0, 7, '- ')
    expect(r.value).toBe('a\nb')
  })

  it('引用前缀同样支持切换', () => {
    const once = toggleLinePrefix('正文', 0, 2, '> ')
    expect(once.value).toBe('> 正文')
    const twice = toggleLinePrefix(once.value, once.selectionStart, once.selectionEnd, '> ')
    expect(twice.value).toBe('正文')
  })

  it('跨多行的选区整体处理', () => {
    // 选区覆盖 b、c 两行（偏移 2..4）
    const r = toggleLinePrefix('a\nb\nc', 2, 4, '- ')
    expect(r.value).toBe('a\n- b\n- c')
  })
})

describe('toggleOrderedList', () => {
  it('按行重新编号', () => {
    const r = toggleOrderedList('甲\n乙\n丙', 0, 5)
    expect(r.value).toBe('1. 甲\n2. 乙\n3. 丙')
  })

  it('全部已编号时移除编号', () => {
    const r = toggleOrderedList('1. 甲\n2. 乙', 0, 8)
    expect(r.value).toBe('甲\n乙')
  })

  it('混合状态时统一重排编号', () => {
    const r = toggleOrderedList('1. 甲\n乙', 0, 5)
    expect(r.value).toBe('1. 甲\n2. 乙')
  })
})

describe('toggleHeading', () => {
  it('设为二级标题', () => {
    const r = toggleHeading('标题', 0, 2, 2)
    expect(r.value).toBe('## 标题')
  })

  it('同级再点取消为普通段落', () => {
    const r = toggleHeading('## 标题', 0, 6, 2)
    expect(r.value).toBe('标题')
  })

  it('换级别时替换既有级别', () => {
    const r = toggleHeading('# 标题', 0, 5, 3)
    expect(r.value).toBe('### 标题')
  })

  it('多行统一处理', () => {
    const r = toggleHeading('a\nb', 0, 3, 1)
    expect(r.value).toBe('# a\n# b')
  })
})

describe('wrapCodeBlock', () => {
  it('选中内容包裹为围栏代码块并保留语言标记', () => {
    const r = wrapCodeBlock('前\ncode\n后', 2, 6, 'ts')
    expect(r.value).toBe('前\n```ts\ncode\n```\n后')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('code')
  })

  it('无选中时插入空代码块，光标在正文行', () => {
    const r = wrapCodeBlock('', 0, 0)
    expect(r.value).toBe('```\n\n```')
    expect(r.selectionStart).toBe(4)
    expect(r.selectionEnd).toBe(4)
  })

  it('紧贴文本插入时自动补换行，保证围栏独占行', () => {
    const r = wrapCodeBlock('abc', 3, 3)
    expect(r.value).toBe('abc\n```\n\n```')
  })
})

describe('insertLink', () => {
  it('选中文本作为链接文字，光标选中 URL 便于粘贴', () => {
    const r = insertLink('见 文档', 2, 4)
    expect(r.value).toBe('见 [文档](https://)')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('https://')
  })

  it('无选中时使用占位文字', () => {
    const r = insertLink('', 0, 0, '标题', 'https://example.com')
    expect(r.value).toBe('[标题](https://example.com)')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('https://example.com')
  })

describe('setHeadingLevel', () => {
  it('设为指定级别（H1/H3）', () => {
    expect(setHeadingLevel('标题', 0, 2, 1).value).toBe('# 标题')
    expect(setHeadingLevel('## 标题', 0, 7, 3).value).toBe('### 标题')
  })

  it('level=0 取消标题变回普通段落', () => {
    expect(setHeadingLevel('#### 深层标题', 0, 9, 0).value).toBe('深层标题')
  })

  it('多行统一设置，选中整块', () => {
    const r = setHeadingLevel('a\nb', 0, 3, 2)
    expect(r.value).toBe('## a\n## b')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('## a\n## b')
  })
})

describe('buildTableSkeleton', () => {
  it('生成表头 + 分隔行 + 指定行数', () => {
    const table = buildTableSkeleton(3, 2)
    const lines = table.split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toBe('| 列 1 | 列 2 | 列 3 |')
    expect(lines[1]).toBe('| --- | --- | --- |')
    expect(lines[2]).toBe('| \u00a0\u00a0 | \u00a0\u00a0 | \u00a0\u00a0 |')
  })

  it('列数/行数越界被夹取（最少 1 列、0 行合法）', () => {
    expect(buildTableSkeleton(0, -1).split('\n')).toHaveLength(2)
    expect(buildTableSkeleton(99, 3).split('\n')[0].split('|').filter(Boolean)).toHaveLength(10)
  })

  it('仅表头也能被 GFM 解析为表格（含分隔行）', () => {
    const lines = buildTableSkeleton(2, 0).split('\n')
    expect(lines).toEqual(['| 列 1 | 列 2 |', '| --- | --- |'])
  })
})
})

describe('删除线（需求 0242 C1）', () => {
  it('选中文字加 ~~ 包裹，再点一次取消（幂等）', () => {
    const on = toggleStrikethrough('废弃的写法', 0, 5)
    expect(on.value).toBe('~~废弃的写法~~')
    expect(on.value.slice(on.selectionStart, on.selectionEnd)).toBe('废弃的写法')

    const off = toggleStrikethrough(on.value, on.selectionStart, on.selectionEnd)
    expect(off.value).toBe('废弃的写法')
  })

  it('无选中时插入占位文字并选中', () => {
    const r = toggleStrikethrough('abc', 1, 1)
    expect(r.value).toBe('a~~文本~~bc')
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('文本')
  })
})

describe('任务列表（需求 0242 C2）', () => {
  it('纯文本行 → 加 - [ ] 前缀', () => {
    const r = toggleTaskList('第一项', 0, 0)
    expect(r.value).toBe('- [ ] 第一项')
  })

  it('已有无序列表项被升级为任务项（不重复加 -）', () => {
    // 单行：' - 第一项' → '- [ ] 第一项'
    expect(toggleTaskList('- 第一项', 0, 0).value).toBe('- [ ] 第一项')
    // 多行选区覆盖两行 → 两行都升级
    expect(toggleTaskList('- 第一项\n- 第二项', 0, 11).value).toBe('- [ ] 第一项\n- [ ] 第二项')
  })

  it('多行选中：整块切换；再次点击取消回普通列表', () => {
    const on = toggleTaskList('a\nb', 0, 3)
    expect(on.value).toBe('- [ ] a\n- [ ] b')
    const off = toggleTaskList(on.value, on.selectionStart, on.selectionEnd)
    expect(off.value).toBe('- a\n- b')
  })

  it('整块全是任务项 → 取消回普通列表（勾选态不影响判定）', () => {
    // 单行已是任务项 → 「全部已有」，取消任务标记
    expect(toggleTaskList('- [x] a', 0, 0).value).toBe('- a')
    // 两行都是任务项（一行勾选一行未勾选）→ 同样「全部已有」→ 整块取消
    expect(toggleTaskList('- [x] a\n- [ ] b', 0, 15).value).toBe('- a\n- b')
    // 混合（一行任务项 + 一行普通列表）→ 不是「全部已有」→ 逐行补齐 / 升级
    expect(toggleTaskList('- [x] a\n- b', 0, 11).value).toBe('- [ ] a\n- [ ] b')
  })

  it('翻转单行勾选状态（供预览区点击复选框回写）', () => {
    expect(toggleTaskCheckedInLine('- [ ] 待办')).toBe('- [x] 待办')
    expect(toggleTaskCheckedInLine('- [x] 已完成')).toBe('- [ ] 已完成')
    expect(toggleTaskCheckedInLine('- [X] 大写')).toBe('- [ ] 大写')
    expect(toggleTaskCheckedInLine('普通文本')).toBe('普通文本')
    expect(toggleTaskCheckedInLine('')).toBe('')
  })
})

describe('分隔线（需求 0242 C3）', () => {
  it('行首插入 --- 并留空行，光标落到下一段', () => {
    const r = insertHorizontalRule('正文', 0, 0)
    expect(r.value).toBe('---\n\n正文')
    expect(r.selectionStart).toBe(5)
  })

  it('行中插入时先断行，避免与上一行粘成 setext 标题', () => {
    // s=1 落在「标题」行内：先补换行断开，再插 ---，最后补一个换行
    const r = insertHorizontalRule('标题\n正文末尾', 1, 1)
    expect(r.value).toBe('标\n---\n\n题\n正文末尾')
  })

  it('替换选中内容', () => {
    const r = insertHorizontalRule('abcXYZdef', 3, 6)
    expect(r.value).toBe('abc\n---\n\ndef')
  })
})

describe('缩进（需求 0242 C4）', () => {
  it('单行进一层（两个空格），与列表 / 思维导图口径一致', () => {
    expect(INDENT_UNIT).toBe('  ')
    const r = indentLines('节点', 0, 0)
    expect(r.value).toBe('  节点')
  })

  it('多行整体进一层，选区起点仍落在行首（便于连续缩进）', () => {
    const r = indentLines('a\nb', 0, 3)
    expect(r.value).toBe('  a\n  b')
    // 起点在行首时保持在行首，终点随内容后推 → 选区覆盖整块
    expect(r.value.slice(r.selectionStart, r.selectionEnd)).toBe('  a\n  b')
    // 连续缩进两次不会把选区越缩越窄
    const twice = indentLines(r.value, r.selectionStart, r.selectionEnd)
    expect(twice.value).toBe('    a\n    b')
    expect(twice.value.slice(twice.selectionStart, twice.selectionEnd)).toBe('    a\n    b')
  })

  it('反缩进去掉至多两个空格；制表符按一个处理', () => {
    expect(indentLines('    a', 0, 0, true).value).toBe('  a')
    expect(indentLines('  a', 0, 0, true).value).toBe('a')
    expect(indentLines('\ta', 1, 1, true).value).toBe('a')
  })

  it('空行不进缩进（避免产生带空格的空行）', () => {
    const r = indentLines('a\n\nb', 0, 4)
    expect(r.value).toBe('  a\n\n  b')
  })

  it('思维导图骨架可整体缩进 / 反缩进', () => {
    const map = 'mindmap\n  root\n    分支'
    const deeper = indentLines(map, 0, map.length)
    expect(deeper.value).toBe('  mindmap\n    root\n      分支')
    const back = indentLines(deeper.value, 0, deeper.value.length, true)
    expect(back.value).toBe(map)
  })
})
