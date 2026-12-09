/** mindmapTree 纯函数测试（ADR 0243 P0）.
 *
 * 这是本方案唯一可能毁数据的地方，测试要钉死四条不变量：
 * - **I1 幂等**：无操作 / 非法操作的 `value` 必须与入参逐字节相同；
 * - **I2 围栏边界**：围栏前的标题、围栏后的正文、其它 mermaid 围栏一律不变；
 * - **I3 解析失败不回写**：非法内容 → `changed:false`，绝不覆盖正文；
 * - **I4 层级口径**：缩进恒为两个空格，与 INDENT_UNIT 一致。
 */

import { describe, expect, it } from 'vitest'

import {
  MINDMAP_INDENT_UNIT,
  applyMindmapEdit,
  applyMindmapKind,
  applyMindmapKindContent,
  applyMindmapTheme,
  applyMindmapThemeContent,
  readMindmapDirective,
  readMindmapDirectives,
  canEditMindmap,
  findNode,
  findParent,
  isDescendant,
  locateMindmapFence,
  parseMindmapTree,
  serializeMindmapTree,
  splitShape,
  applyShape,
} from './mindmapTree'
import type { MindNode } from './mindmapTree'

const DOC = `# 季度规划

正文前的话。

\`\`\`mermaid
mindmap
  root((季度规划))
    分支一
      子项 A
      子项 B
    分支二
\`\`\`

正文后的话。
`

describe('围栏定位（I2）', () => {
  it('切出 mindmap 围栏的行区间与内容', () => {
    const fence = locateMindmapFence(DOC)
    expect(fence).not.toBeNull()
    expect(fence!.code).toContain('mindmap')
    expect(fence!.code).toContain('root((季度规划))')
    // 区间不含围栏行本身
    const lines = DOC.split('\n')
    expect(lines[fence!.codeStartLine]).toBe('mindmap')
    expect(lines[fence!.codeEndLine]).toBe('```')
  })

  it('无围栏 / 空正文返回 null', () => {
    expect(locateMindmapFence('# 普通文档')).toBeNull()
    expect(locateMindmapFence('')).toBeNull()
    expect(locateMindmapFence(null)).toBeNull()
    expect(locateMindmapFence(undefined)).toBeNull()
  })

  it('跳过非 mindmap 的 mermaid 围栏，继续找真正的思维导图（关键：不能误伤 flowchart）', () => {
    const mixed = [
      '```mermaid',
      'flowchart TD',
      '  A --> B',
      '```',
      '',
      '```mermaid',
      'mindmap',
      '  root((根))',
      '    叶子',
      '```',
    ].join('\n')
    const fence = locateMindmapFence(mixed)
    expect(fence).not.toBeNull()
    expect(fence!.code).toContain('root((根))')
    expect(fence!.code).not.toContain('flowchart')
  })

  it('支持 mmd 语言标识与 ~ 围栏', () => {
    expect(locateMindmapFence('```mmd\nmindmap\n  r\n```')?.code).toBe('mindmap\n  r')
    expect(locateMindmapFence('~~~mermaid\nmindmap\n  r\n~~~')?.code).toBe('mindmap\n  r')
  })

  it('未闭合围栏返回 null（不猜结尾）', () => {
    expect(locateMindmapFence('```mermaid\nmindmap\n  r')).toBeNull()
  })
})

describe('形状标记', () => {
  it('剥离 / 还原四种形状，并保留前导节点 id（Mermaid 的 `root((x))` 写法）', () => {
    // Mermaid 允许 `id((label))`：id 是节点标识，写回时必须保留，否则用户原文被改写
    expect(splitShape('root((x))')).toEqual({ text: 'x', shape: 'circle', id: 'root' })
    expect(splitShape('(圆角)')).toEqual({ text: '圆角', shape: 'rounded', id: undefined })
    expect(splitShape('[方形]')).toEqual({ text: '方形', shape: 'square', id: undefined })
    expect(splitShape('{{六边形}}')).toEqual({ text: '六边形', shape: 'hexagon', id: undefined })
    expect(splitShape('普通文本')).toEqual({ text: '普通文本', shape: 'plain', id: undefined })
  })

  it('applyShape 与 splitShape 互逆（含前导 id）', () => {
    for (const [raw, shape] of [
      ['x', 'circle'],
      ['y', 'rounded'],
      ['z', 'square'],
      ['w', 'hexagon'],
    ] as const) {
      const back = splitShape(applyShape(raw, shape))
      expect({ text: back.text, shape: back.shape }).toEqual({ text: raw, shape })
    }
    // 带 id 的写法往返后 id 仍在
    expect(applyShape('x', 'circle', 'root')).toBe('root((x))')
    expect(splitShape(applyShape('x', 'circle', 'root'))).toEqual({ text: 'x', shape: 'circle', id: 'root' })
  })
})

describe('解析（I3：非法一律 null）', () => {
  it('解析骨架为树，层级正确', () => {
    const tree = parseMindmapTree(locateMindmapFence(DOC)!.code)
    expect(tree).not.toBeNull()
    expect(tree!.text).toBe('季度规划')
    expect(tree!.shape).toBe('circle')
    expect(tree!.children.map(c => c.text)).toEqual(['分支一', '分支二'])
    expect(tree!.children[0].children.map(c => c.text)).toEqual(['子项 A', '子项 B'])
    expect(tree!.children[1].children).toEqual([])
  })

  it('忽略排版空行与 %% 注释行', () => {
    // 注释行不参与层级计算：root(depth1) → 子(depth2)
    const tree = parseMindmapTree('mindmap\n  root\n\n  %% 注释\n    子')!
    expect(tree.text).toBe('root')
    expect(tree.children.map(c => c.text)).toEqual(['子'])
  })

  it('只有缩进的空行视为该层级的空节点（保住空节点不丢）', () => {
    const tree = parseMindmapTree('mindmap\n  root\n\n    \n    子')!
    expect(tree.children.map(c => c.text)).toEqual(['', '子'])
  })

  it('多根返回 null（Mermaid 只允许一个根）', () => {
    expect(parseMindmapTree('mindmap\n  a\n  b')).toBeNull()
  })

  it('深度跳级返回 null（0 → 2 非法）', () => {
    expect(parseMindmapTree('mindmap\n  a\n      b')).toBeNull()
  })

  it('缩进不是两空格倍数返回 null', () => {
    expect(parseMindmapTree('mindmap\n  a\n   b')).toBeNull()
  })

  it('缺 mindmap 首行 / 空内容返回 null', () => {
    expect(parseMindmapTree('  root')).toBeNull()
    expect(parseMindmapTree('mindmap')).toBeNull()
    expect(parseMindmapTree('')).toBeNull()
    expect(parseMindmapTree(null)).toBeNull()
  })
})

describe('序列化与往返', () => {
  it('序列化用两个空格缩进（I4）', () => {
    expect(MINDMAP_INDENT_UNIT).toBe('  ')
    const code = 'mindmap\n  root((x))\n    子\n      孙'
    expect(serializeMindmapTree(parseMindmapTree(code)!)).toBe(code)
  })

  it('往返幂等：解析 → 序列化 → 解析 结构与文本一致', () => {
    const code = locateMindmapFence(DOC)!.code
    const once = serializeMindmapTree(parseMindmapTree(code)!)
    const twice = serializeMindmapTree(parseMindmapTree(once)!)
    expect(twice).toBe(once)
  })
})

describe('树遍历辅助', () => {
  const tree = parseMindmapTree('mindmap\n  r\n    a\n      a1\n    b')!

  it('findNode / findParent', () => {
    expect(findNode(tree, '0.0')!.text).toBe('a')
    expect(findNode(tree, '0.0.0')!.text).toBe('a1')
    expect(findNode(tree, '9.9')).toBeNull()
    expect(findParent(tree, '0.0.0')!.text).toBe('a')
    expect(findParent(tree, '0')).toBeNull()
  })

  it('isDescendant 判定子孙（拖拽挡环用）', () => {
    expect(isDescendant(tree, '0.0', '0.0.0')).toBe(true)
    expect(isDescendant(tree, '0.1', '0.0.0')).toBe(false)
    expect(isDescendant(tree, '0.0', '0.1')).toBe(false)
  })
})

describe('编辑操作', () => {
  const edit = (e: Parameters<typeof applyMindmapEdit>[1]) => applyMindmapEdit(DOC, e)

  it('set-text 改节点文本', () => {
    const r = edit({ kind: 'set-text', id: '0.0', text: '改过的分支' })
    expect(r.changed).toBe(true)
    expect(r.value).toContain('改过的分支')
    expect(r.value).not.toContain('分支一')
  })

  it('set-text 把换行折成空格（单节点单行）', () => {
    const r = edit({ kind: 'set-text', id: '0.0', text: '第一行\n第二行' })
    expect(r.value).toContain('第一行 第二行')
  })

  it('add-child 在指定节点下加子节点', () => {
    const r = edit({ kind: 'add-child', id: '0.1' })
    expect(r.changed).toBe(true)
    const tree = parseMindmapTree(locateMindmapFence(r.value)!.code)!
    expect(tree.children[1].children.map(c => c.text)).toEqual(['新节点'])
  })

  it('add-sibling 在同级后面插入；根节点无同级（不变）', () => {
    const ok = edit({ kind: 'add-sibling', id: '0.0' })
    const tree = parseMindmapTree(locateMindmapFence(ok.value)!.code)!
    expect(tree.children.map(c => c.text)).toEqual(['分支一', '新节点', '分支二'])

    const rootEdit = edit({ kind: 'add-sibling', id: '0' })
    expect(rootEdit.changed).toBe(false)
    expect(rootEdit.value).toBe(DOC)
  })

  it('remove 删除节点及其子树；根节点不可删', () => {
    const r = edit({ kind: 'remove', id: '0.0' })
    const tree = parseMindmapTree(locateMindmapFence(r.value)!.code)!
    expect(tree.children.map(c => c.text)).toEqual(['分支二'])

    const rootEdit = edit({ kind: 'remove', id: '0' })
    expect(rootEdit.changed).toBe(false)
    expect(rootEdit.value).toBe(DOC)
  })

  it('move 改成目标节点的子节点', () => {
    const r = edit({ kind: 'move', id: '0.1', targetId: '0.0' })
    const tree = parseMindmapTree(locateMindmapFence(r.value)!.code)!
    expect(tree.children.map(c => c.text)).toEqual(['分支一'])
    expect(tree.children[0].children.map(c => c.text)).toEqual(['子项 A', '子项 B', '分支二'])
  })

  it('move 拖到自己的子孙 / 自己身上被拒绝（挡环）', () => {
    for (const target of ['0.0.0', '0.0']) {
      const r = edit({ kind: 'move', id: '0.0', targetId: target })
      expect(r.changed).toBe(false)
      expect(r.value).toBe(DOC)
    }
  })

  it('indent 成为上一个兄弟的子节点；首个子节点无法缩进', () => {
    const r = edit({ kind: 'indent', id: '0.1' })
    const tree = parseMindmapTree(locateMindmapFence(r.value)!.code)!
    expect(tree.children.map(c => c.text)).toEqual(['分支一'])
    expect(tree.children[0].children.map(c => c.text)).toEqual(['子项 A', '子项 B', '分支二'])

    const first = edit({ kind: 'indent', id: '0.0' })
    expect(first.changed).toBe(false)
  })

  it('outdent 提升到父节点的同级；根的直系子节点无法反缩进', () => {
    const r = edit({ kind: 'outdent', id: '0.0.0' })
    const tree = parseMindmapTree(locateMindmapFence(r.value)!.code)!
    expect(tree.children.map(c => c.text)).toEqual(['分支一', '子项 A', '分支二'])

    const top = edit({ kind: 'outdent', id: '0.0' })
    expect(top.changed).toBe(false)
  })

  it('set-shape 改节点形状', () => {
    const r = edit({ kind: 'set-shape', id: '0.0', shape: 'square' })
    expect(r.value).toContain('[分支一]')
  })
})

describe('幂等与边界（I1 / I2 / I3）', () => {
  it('不存在的节点 id → 原样返回', () => {
    const r = applyMindmapEdit(DOC, { kind: 'set-text', id: '不存在', text: 'x' })
    expect(r.changed).toBe(false)
    expect(r.value).toBe(DOC)
  })

  it('无围栏的正文 → 原样返回', () => {
    const plain = '# 只有正文\n\n没有围栏'
    const r = applyMindmapEdit(plain, { kind: 'set-text', id: '0', text: 'x' })
    expect(r.changed).toBe(false)
    expect(r.value).toBe(plain)
  })

  it('围栏内容非法（多根）→ 不回写（I3）', () => {
    const broken = '```mermaid\nmindmap\n  a\n  b\n```'
    const r = applyMindmapEdit(broken, { kind: 'set-text', id: '0', text: 'x' })
    expect(r.changed).toBe(false)
    expect(r.value).toBe(broken)
  })

  it('围栏前 / 后内容逐字节不变（I2）', () => {
    const r = applyMindmapEdit(DOC, { kind: 'set-text', id: '0.0', text: '新名' })
    expect(r.value.startsWith('# 季度规划\n\n正文前的话。\n\n')).toBe(true)
    expect(r.value.endsWith('```\n\n正文后的话。\n')).toBe(true)
  })

  it('正文里另有 flowchart 围栏时不被误伤（I2 关键）', () => {
    const withFlow = [
      '# 文档',
      '',
      '```mermaid',
      'flowchart TD',
      '  A --> B',
      '```',
      '',
      '```mermaid',
      'mindmap',
      '  root((根))',
      '    子',
      '```',
    ].join('\n')
    const r = applyMindmapEdit(withFlow, { kind: 'set-text', id: '0.0', text: '改后' })
    expect(r.value).toContain('flowchart TD')
    expect(r.value).toContain('  A --> B')
    expect(r.value).toContain('改后')
  })

  it('已是最新值 → changed:false（不产生无意义版本）', () => {
    const r = applyMindmapEdit(DOC, { kind: 'set-text', id: '0.0', text: '分支一' })
    expect(r.changed).toBe(false)
    expect(r.value).toBe(DOC)
  })
})

describe('canEditMindmap 门控', () => {
  it('可解析为 true；缺围栏或非法为 false', () => {
    expect(canEditMindmap(DOC)).toBe(true)
    expect(canEditMindmap('# 普通')).toBe(false)
    expect(canEditMindmap('```mermaid\nmindmap\n  a\n  b\n```')).toBe(false)
  })
})

describe('空节点占位', () => {
  it('空文本节点序列化后保留占位，层级不塌陷', () => {
    const tree: MindNode = {
      id: '0',
      text: '根',
      shape: 'plain',
      depth: 0,
      children: [{ id: '0.0', text: '', shape: 'plain', depth: 1, children: [] }],
    }
    const code = serializeMindmapTree(tree)
    expect(parseMindmapTree(code)!.children).toHaveLength(1)
  })
})

// ── 类别指令行（ADR 0256 D2 / I3 / C8） ──────────────────

const WITH_KIND = `# 结构

\`\`\`mermaid
mindmap
%% cndb:type=orgchart
  root((中心))
    分支
\`\`\`

尾注。
`

describe('类别指令行（I3：面板写路径不得丢指令行）', () => {
  it('读出第一条合法指令行', () => {
    expect(readMindmapDirective('mindmap\n%% cndb:type=orgchart\n  root')).toBe(
      '%% cndb:type=orgchart',
    )
    expect(readMindmapDirective('mindmap\n%% cndb:type=logic dir=td\n  root')).toBe(
      '%% cndb:type=logic dir=td',
    )
    // 无指令行 / 普通注释行都不算
    expect(readMindmapDirective('mindmap\n%% 只是注释\n  root')).toBeNull()
    expect(readMindmapDirective(null)).toBeNull()
  })

  it('改节点文本后指令行逐字节保留（现状 #4 的唯一数据丢失风险）', () => {
    const result = applyMindmapEdit(WITH_KIND, { kind: 'set-text', id: '0.0', text: '新分支' })
    expect(result.changed).toBe(true)
    expect(result.value).toContain('%% cndb:type=orgchart')
    expect(result.value).toContain('新分支')
    // 围栏外逐字节不变（I2）
    expect(result.value.startsWith('# 结构\n\n```mermaid\nmindmap\n%% cndb:type=orgchart\n')).toBe(true)
    expect(result.value.endsWith('\n```\n\n尾注。\n')).toBe(true)
  })

  it('增删节点同样保留指令行', () => {
    const added = applyMindmapEdit(WITH_KIND, { kind: 'add-child', id: '0' })
    expect(added.value).toContain('%% cndb:type=orgchart')
    const removed = applyMindmapEdit(WITH_KIND, { kind: 'remove', id: '0.0' })
    expect(removed.value).toContain('%% cndb:type=orgchart')
  })

  it('切类别：插入 / 替换 / 删除指令行', () => {
    // 无指令行 → 插入
    const inserted = applyMindmapKindContent(DOC, 'orgchart')
    expect(inserted.changed).toBe(true)
    expect(inserted.value).toContain('mindmap\n%% cndb:type=orgchart\n')
    // 已有 → 替换
    const replaced = applyMindmapKindContent(WITH_KIND, 'logic', 'td')
    expect(replaced.value).toContain('%% cndb:type=logic dir=td')
    expect(replaced.value).not.toContain('orgchart')
    // 切回默认 → 删除（不留空壳）
    const cleared = applyMindmapKindContent(WITH_KIND, 'mindmap')
    expect(cleared.value).not.toContain('%% cndb:type=')
    // 围栏外一致
    expect(cleared.value.startsWith('# 结构')).toBe(true)
    expect(cleared.value.endsWith('尾注。\n')).toBe(true)
  })

  it('切到同一类别是无操作（不产生空版本）', () => {
    expect(applyMindmapKindContent(WITH_KIND, 'orgchart').changed).toBe(false)
    expect(applyMindmapKindContent(DOC, 'mindmap').changed).toBe(false)
  })

  it('无围栏时原样返回', () => {
    expect(applyMindmapKindContent('# 纯文本', 'tree')).toEqual({
      value: '# 纯文本',
      changed: false,
    })
  })

  it('applyMindmapKind 只动指令行，注释与节点逐字节不变', () => {
    const code = 'mindmap\n%% 备注\n  root\n    分支'
    const next = applyMindmapKind(code, '%% cndb:type=tree')
    expect(next).toBe('mindmap\n%% cndb:type=tree\n%% 备注\n  root\n    分支')
  })
})

describe('样式指令行（ADR 0258 I5：两条指令行互不覆盖）', () => {
  const BOTH = `# 双指令行

\`\`\`mermaid
mindmap
%% cndb:type=orgchart
%% cndb:theme=ocean
  root((中心))
    分支
\`\`\`

尾注。
`

  it('readMindmapDirectives 同时取出两条，且各自取第一条合法行', () => {
    expect(readMindmapDirectives('mindmap\n%% cndb:type=orgchart\n%% cndb:theme=ocean\n  root')).toEqual({
      kind: '%% cndb:type=orgchart',
      theme: '%% cndb:theme=ocean',
    })
    // 只有一条时另一条为 null
    expect(readMindmapDirectives('mindmap\n%% cndb:theme=ocean\n  root')).toEqual({
      kind: null,
      theme: '%% cndb:theme=ocean',
    })
    expect(readMindmapDirectives(null)).toEqual({ kind: null, theme: null })
  })

  it('改节点文本后两条指令行都逐字节保留', () => {
    const result = applyMindmapEdit(BOTH, { kind: 'set-text', id: '0.0', text: '新分支' })
    expect(result.changed).toBe(true)
    expect(result.value).toContain('%% cndb:type=orgchart')
    expect(result.value).toContain('%% cndb:theme=ocean')
    expect(result.value.startsWith('# 双指令行')).toBe(true)
    expect(result.value.endsWith('尾注。\n')).toBe(true)
  })

  it('切结构不改样式行（反向亦然）', () => {
    const kindChanged = applyMindmapKindContent(BOTH, 'fishbone')
    expect(kindChanged.value).toContain('%% cndb:type=fishbone')
    expect(kindChanged.value).toContain('%% cndb:theme=ocean')

    const themeChanged = applyMindmapThemeContent(BOTH, 'sunset')
    expect(themeChanged.value).toContain('%% cndb:type=orgchart')
    expect(themeChanged.value).toContain('%% cndb:theme=sunset')
  })

  it('切样式：插入 / 替换 / 回到 auto 删除', () => {
    const inserted = applyMindmapThemeContent(DOC, 'forest')
    expect(inserted.changed).toBe(true)
    expect(inserted.value).toContain('mindmap\n%% cndb:theme=forest\n')

    const replaced = applyMindmapThemeContent(BOTH, 'berry')
    expect(replaced.value).toContain('%% cndb:theme=berry')
    expect(replaced.value).not.toContain('ocean')
    // 结构行仍在原位
    expect(replaced.value).toContain('%% cndb:type=orgchart')

    const cleared = applyMindmapThemeContent(BOTH, 'auto')
    expect(cleared.value).not.toContain('%% cndb:theme=')
    expect(cleared.value).toContain('%% cndb:type=orgchart')
  })

  it('切到同一取值是无操作', () => {
    expect(applyMindmapThemeContent(BOTH, 'ocean').changed).toBe(false)
    expect(applyMindmapThemeContent(DOC, 'auto').changed).toBe(false)
  })

  it('无围栏时原样返回', () => {
    expect(applyMindmapThemeContent('# 纯文本', 'ocean')).toEqual({ value: '# 纯文本', changed: false })
  })

  it('applyMindmapTheme 只动样式行，结构行与节点逐字节不变', () => {
    const code = 'mindmap\n%% cndb:type=tree\n  root\n    分支'
    expect(applyMindmapTheme(code, '%% cndb:theme=mono')).toBe(
      'mindmap\n%% cndb:type=tree\n%% cndb:theme=mono\n  root\n    分支',
    )
  })

  it('serializeMindmapTree 接受 {kind, theme} 并保持结构行在前', () => {
    // 围栏正文（不含围栏行与围栏外正文）才能直接喂给 parseMindmapTree
    const tree = parseMindmapTree(locateMindmapFence(BOTH)!.code)!
    const text = serializeMindmapTree(tree, { kind: '%% cndb:type=tree', theme: '%% cndb:theme=mono' })
    expect(text.startsWith('mindmap\n%% cndb:type=tree\n%% cndb:theme=mono\n')).toBe(true)
    // 兼容旧签名：单条字符串按结构行处理
    expect(serializeMindmapTree(tree, '%% cndb:type=tree')).toContain('mindmap\n%% cndb:type=tree\n')
  })
})
