/**
 * MarkdownPreview 数据表动态引用测试 — 覆盖：
 * 无工作区上下文按原文渲染 / 合法引用渲染只读表格 / view 引用走视图行端点 /
 * 无效表 ID 显示占位提示 / 标题锚点 id（大纲定位用）。
 */

import { describe, expect, it, beforeEach, vi } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw'
import { renderProviders } from '@/test/render-providers'
import MarkdownPreview from './MarkdownPreview'

const WID = 10

describe('MarkdownPreview 数据表动态引用', () => {
  beforeEach(() => {
    server.resetHandlers()
  })

  it('无 workspaceId：占位符按原文渲染，不请求数据', () => {
    renderProviders(
      <MarkdownPreview content={'# 标题\n\n{{table:100}}\n\n正文。\n'} />,
    )
    expect(screen.getByRole('heading', { name: '标题' })).toBeInTheDocument()
    // 占位符作为普通文本呈现（react-markdown 输出在段落内）
    expect(screen.getByText(/\{\{table:100\}\}/)).toBeInTheDocument()
  })

  it('合法引用：渲染表名与行数据（records 端点）', async () => {
    renderProviders(
      <MarkdownPreview content={'前文\n\n{{table:100|limit=5}}\n\n后文'} workspaceId={WID} />,
    )
    // 表名 + 行数据出现即视为动态表格渲染成功
    expect(await screen.findByText(/客户表/)).toBeInTheDocument()
    expect(await screen.findByText('张三')).toBeInTheDocument()
    expect(screen.getByText('李四')).toBeInTheDocument()
    // 前后 Markdown 片段保留
    expect(screen.getByText('前文')).toBeInTheDocument()
    expect(screen.getByText('后文')).toBeInTheDocument()
  })

  it('带 view 参数：走视图行端点并渲染', async () => {
    const urls: string[] = []
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/:tid/views/:vid/rows', ({ request }) => {
        urls.push(new URL(request.url).pathname)
        return HttpResponse.json({ rows: [{ id: 1, 姓名: '王五' }], total: 1, view_id: 200 })
      }),
    )
    renderProviders(
      <MarkdownPreview content={'{{table:100|view=200}}'} workspaceId={WID} />,
    )
    expect(await screen.findByText('王五')).toBeInTheDocument()
    expect(urls[0]).toContain('/tables/100/views/200/rows')
  })

  it('无效表 ID：显示占位提示', async () => {
    server.use(
      http.get('/api/v1/workspaces/:wid/tables/:tid', () =>
        new HttpResponse(null, { status: 404 })),
    )
    renderProviders(
      <MarkdownPreview content={'{{table:999}}'} workspaceId={WID} />,
    )
    expect(await screen.findByText('数据表引用无效')).toBeInTheDocument()
    expect(screen.getByText(/表 #999/)).toBeInTheDocument()
  })

  it('标题渲染锚点 id（与大纲解析同算法）', () => {
    renderProviders(
      <MarkdownPreview content={'# 安装指南\n\n## 子节 A\n\n### 深层'} />,
    )
    expect(screen.getByRole('heading', { name: '安装指南' })).toHaveAttribute('id', 'doc-h-安装指南')
    expect(screen.getByRole('heading', { name: '子节 A' })).toHaveAttribute('id', 'doc-h-子节-a')
    expect(screen.getByRole('heading', { name: '深层' })).toHaveAttribute('id', 'doc-h-深层')
  })
})

describe('MarkdownPreview 双向链接', () => {
  beforeEach(() => {
    server.resetHandlers()
  })

  it('[[标题]] 渲染为双链元素，点击触发 onWikilink 回调', () => {
    const onWikilink = vi.fn()
    renderProviders(
      <MarkdownPreview content={'参考 [[会议纪要]] 的结论。'} onWikilink={onWikilink} />,
    )
    const link = screen.getByTestId('doc-wikilink')
    expect(link).toHaveTextContent('会议纪要')
    expect(link).toHaveAttribute('href', `#wikilink:${encodeURIComponent('会议纪要')}`)
    fireEvent.click(link)
    expect(onWikilink).toHaveBeenCalledWith('会议纪要')
  })

  it('代码围栏内的 [[…]] 不转换，普通链接不走双链回调', () => {
    const onWikilink = vi.fn()
    renderProviders(
      <MarkdownPreview
        content={'```md\n[[围栏内]]\n```\n\n[外部链接](https://example.com)'}
        onWikilink={onWikilink}
      />,
    )
    expect(screen.getByText(/\[\[围栏内\]\]/)).toBeInTheDocument()
    expect(screen.queryByTestId('doc-wikilink')).toBeNull()
    const normal = screen.getByRole('link', { name: '外部链接' })
    expect(normal).toHaveAttribute('href', 'https://example.com')
  })
})

/** 目录 / 文内锚点：点击预览里的 # 链接滚动到对应标题（不再走浏览器 hash 跳转） */
describe('MarkdownPreview 文内锚点跳转', () => {
  /** jsdom 没有 scrollIntoView：给目标标题挂 spy 并断言被调用 */
  function spyScroll(el: HTMLElement) {
    const spy = vi.fn()
    el.scrollIntoView = spy
    return spy
  }

  it('目录链接按标题原文跳转', () => {
    renderProviders(
      <MarkdownPreview content={'## 安装指南\n\n- [去安装](#安装指南)\n'} />,
    )
    const spy = spyScroll(screen.getByRole('heading', { name: '安装指南' }))
    fireEvent.click(screen.getByTestId('doc-anchor-link'))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('目录链接省略标点 / 用已生成的锚点 id 也能命中', () => {
    renderProviders(
      <MarkdownPreview content={'## 一、概述\n\n[去概述](#一概述)\n\n[按 id](#doc-h-一、概述)'} />,
    )
    const spy = spyScroll(screen.getByRole('heading', { name: '一、概述' }))
    const [byText, byId] = screen.getAllByTestId('doc-anchor-link')
    fireEvent.click(byText)
    fireEvent.click(byId)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('[[#标题]] 渲染为锚点链接并跳转', () => {
    renderProviders(
      <MarkdownPreview content={'## 小节标题\n\n见 [[#小节标题]]'} />,
    )
    const spy = spyScroll(screen.getByRole('heading', { name: '小节标题' }))
    fireEvent.click(screen.getByTestId('doc-anchor-link'))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('锚点未命中：点击不报错，不滚动', () => {
    renderProviders(
      <MarkdownPreview content={'[不存在](#没有这节)'} />,
    )
    expect(() => fireEvent.click(screen.getByTestId('doc-anchor-link'))).not.toThrow()
  })
})

describe('MarkdownPreview 代码块', () => {
  it('围栏代码块交给 CodeBlock：语言标签 + 高亮，且不产生 pre>div 嵌套', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'```ts\nconst n = 1\n```'} />,
    )
    expect(container.querySelector('.cn-codeblock')).not.toBeNull()
    expect(screen.getByText('TypeScript')).toBeInTheDocument()
    expect(container.querySelector('.cn-tok-keyword')?.textContent).toBe('const')
    expect(container.querySelector('pre > div')).toBeNull()
  })

  it('行内代码仍渲染为行内 <code>，不套代码块容器', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'在 `documents` 目录下'} />,
    )
    expect(container.querySelector('.cn-codeblock')).toBeNull()
    expect(container.querySelector('p code')?.textContent).toBe('documents')
  })

  it('未标注语言的围栏代码块按纯文本渲染，含语言占位为「代码」', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'```\nplain text\n```'} />,
    )
    expect(screen.getByText('代码')).toBeInTheDocument()
    expect(container.querySelector('[class*="cn-tok-"]')).toBeNull()
  })
})

describe('Markdown 图片段落嵌套', () => {
  beforeEach(() => {
    server.resetHandlers()
    // 站内图片走鉴权取 blob，这里给出一个 1x1 PNG 的最小响应
    server.use(
      http.get('/api/v1/workspaces/:wid/files/:key', () =>
        HttpResponse.arrayBuffer(
          Uint8Array.from([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
          ]).buffer,
          { headers: { 'Content-Type': 'image/png' } },
        ),
      ),
    )
  })

  it('仅含图片的段落渲染为 div（避免 <div> 嵌在 <p> 内的非法嵌套）', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'![图](file:abc.png)'} workspaceId={WID} />,
    )
    const root = container.querySelector('.doc-md-preview')
    // 关键结构断言：图片段落不能渲染成 <p>（antd Image 根元素是 div，会非法嵌套）
    expect(root?.querySelector('p')).toBeNull()
  })

  it('文本段落仍然渲染为 p', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'普通段落文本'} workspaceId={WID} />,
    )
    expect(container.querySelector('.doc-md-preview p')).not.toBeNull()
  })

  it('公开分享模式：站内图片走免登录基地址，不触发工作区鉴权请求', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'![图](file:abc.png)'} publicFileBase="/api/v1/documents/share/tok/files" />,
    )
    const img = container.querySelector('[data-testid="doc-image-public"] img') as HTMLImageElement
    expect(img?.getAttribute('src')).toBe('/api/v1/documents/share/tok/files/abc.png')
  })
})

/** 查看模式（react-markdown + GFM）对 GFM 语法的渲染：与实时预览口径一致 */
describe('MarkdownPreview GFM 元素', () => {
  it('表格渲染为 table / th / td', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'| 名称 | 数量 |\n| --- | --: |\n| 苹果 | 3 |'} workspaceId={WID} />,
    )
    expect(container.querySelector('.doc-md-preview table')).not.toBeNull()
    expect(
      Array.from(container.querySelectorAll('.doc-md-preview th')).map(th => th.textContent),
    ).toEqual(['名称', '数量'])
    expect(container.querySelector('.doc-md-preview td')?.textContent).toBe('苹果')
  })

  it('原生表格带显式类名，排版不再写在行内（需求 0245 P2）', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'| 名称 |\n| --- |\n| 苹果 |'} />,
    )
    const table = container.querySelector('.doc-md-preview table') as HTMLTableElement
    // 显式类名是「不波及 TableEmbed 的 antd Table」的隔离手段（样式见 index.css）
    expect(table.className).toContain('cn-md-table')
    expect(table.getAttribute('style')).toBeNull()
    expect(container.querySelector('.doc-md-preview table th')?.getAttribute('style')).toBeNull()
  })

  it('无序 / 有序列表渲染为 ul / ol', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'- 一\n- 二\n\n1. 甲\n2. 乙'} workspaceId={WID} />,
    )
    expect(container.querySelectorAll('.doc-md-preview ul li').length).toBe(2)
    expect(container.querySelectorAll('.doc-md-preview ol li').length).toBe(2)
  })

  it('待办项渲染为禁用的复选框', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'- [ ] 待办\n- [x] 完成'} workspaceId={WID} />,
    )
    const boxes = Array.from(
      container.querySelectorAll<HTMLInputElement>('.doc-md-preview input[type="checkbox"]'),
    )
    expect(boxes.map(box => box.checked)).toEqual([false, true])
    expect(boxes.every(box => box.disabled)).toBe(true)
  })
})

/** 查看态查找命中高亮（需求 0245 C2）：react-markdown 里挂 rehype 插件包 mark */
describe('MarkdownPreview 查找命中高亮', () => {
  const content = '# 需求说明\n\n正文段落，正文再出现一次。\n\n```ts\nconst 正文 = 1\n```\n'

  it('查询串命中处包 mark，正文文本不变', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={content} workspaceId={WID} highlightQuery="正文" highlightActive={-1} />,
    )
    const hits = Array.from(container.querySelectorAll('.doc-md-preview mark.cn-md-hit'))
    // 段落内 2 处；代码块内 `const 正文 = 1` 不参与（pre / code 子树跳过）
    expect(hits.map(h => h.textContent)).toEqual(['正文', '正文'])
    expect(container.querySelector('.doc-md-preview')?.textContent).toContain('正文段落')
  })

  it('代码块内不包裹（与 codeHighlight 的词法着色不叠加底色）', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'```ts\nconst 正文 = 1\n```'} workspaceId={WID} highlightQuery="正文" />,
    )
    expect(container.querySelectorAll('.doc-md-preview mark.cn-md-hit').length).toBe(0)
    expect(container.querySelector('.cn-codeblock')).not.toBeNull()
  })

  it('当前命中项带 data-current，切换序号时只保留一处', () => {
    const { container, rerender } = renderProviders(
      <MarkdownPreview content={content} workspaceId={WID} highlightQuery="正文" highlightActive={0} />,
    )
    expect(container.querySelectorAll('.doc-md-preview mark[data-current="true"]').length).toBe(1)

    rerender(
      <MarkdownPreview content={content} workspaceId={WID} highlightQuery="正文" highlightActive={1} />,
    )
    const current = Array.from(container.querySelectorAll('.doc-md-preview mark[data-current="true"]'))
    expect(current.length).toBe(1)
    expect(current[0]?.textContent).toBe('正文')
  })

  it('大小写开关影响命中数（与编辑态同一纯函数）', () => {
    const mixed = 'Alpha alpha ALPHA'
    const { container, rerender } = renderProviders(
      <MarkdownPreview content={mixed} highlightQuery="alpha" highlightCaseSensitive={false} />,
    )
    expect(container.querySelectorAll('.doc-md-preview mark.cn-md-hit').length).toBe(3)

    rerender(<MarkdownPreview content={mixed} highlightQuery="alpha" highlightCaseSensitive />)
    expect(container.querySelectorAll('.doc-md-preview mark.cn-md-hit').length).toBe(1)
  })

  it('不传查询串时零行为变化（既有调用方 / 分享页 / 内容模板）', () => {
    const { container } = renderProviders(<MarkdownPreview content={content} workspaceId={WID} />)
    expect(container.querySelector('.doc-md-preview mark.cn-md-hit')).toBeNull()
    expect(container.querySelector('.doc-md-preview')?.textContent).toContain('需求说明')
  })

  it('数据表引用分片渲染时，Markdown 片段同样高亮', async () => {
    const { container } = renderProviders(
      <MarkdownPreview
        content={'正文前\n\n{{table:100|limit=5}}\n\n正文后'}
        workspaceId={WID}
        highlightQuery="正文"
      />,
    )
    expect(await screen.findByText(/客户表/)).toBeInTheDocument()
    const hits = Array.from(container.querySelectorAll('.doc-md-preview mark.cn-md-hit'))
    expect(hits.map(h => h.textContent)).toEqual(['正文', '正文'])
  })
})

/** `==高亮==` 标记（需求 0247 C1）：rehype 插件产出 mark，代码内视为字面量 */
describe('MarkdownPreview 高亮标记', () => {
  const content = '# 标题\n\n前 ==重点== 后\n\n`==码==` 保持字面量\n\n```ts\nconst x = "==内=="\n```\n'

  it('渲染为 mark.cn-md-mark，定界符被吃掉', () => {
    const { container } = renderProviders(<MarkdownPreview content={content} workspaceId={WID} />)
    const marks = Array.from(container.querySelectorAll('.doc-md-preview mark.cn-md-mark'))
    expect(marks.map(m => m.textContent)).toEqual(['重点'])
    expect(container.querySelector('.doc-md-preview')?.textContent).toContain('前 重点 后')
  })

  it('行内代码与围栏代码块内的 `==` 视为字面量', () => {
    const { container } = renderProviders(<MarkdownPreview content={content} workspaceId={WID} />)
    expect(container.querySelector('.doc-md-preview')?.textContent).toContain('==码==')
    expect(container.querySelector('.cn-codeblock')?.textContent).toContain('==内==')
  })

  it('未闭合 / 空内容 / `===` 不渲染', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'==未闭合\n\n====\n\na===b'} workspaceId={WID} />,
    )
    expect(container.querySelectorAll('.doc-md-preview mark.cn-md-mark').length).toBe(0)
  })

  it('与查找命中同时存在时：标记 mark 在外层、查找 mark 在内层（D6）', () => {
    const { container } = renderProviders(
      <MarkdownPreview content={'==重点内容=='} workspaceId={WID} highlightQuery="重点" />,
    )
    // 插件顺序：标记先切文本节点，查找再在切分后的节点内包 —— 于是内层（查找）绘在上层，
    // 「查找优先」由绘制顺序天然成立，不需要额外的透明规则。
    const outer = container.querySelector('.doc-md-preview mark.cn-md-mark')
    expect(outer).not.toBeNull()
    expect(outer?.querySelector('mark.cn-md-hit')?.textContent).toBe('重点')
    expect(outer?.textContent).toBe('重点内容')
  })

  it('标题 / 列表 / 表格单元格内同样生效', () => {
    const { container } = renderProviders(
      <MarkdownPreview
        content={'## 标题==重点==\n\n- 列表==重点==\n\n| 列 ==重点== |\n| --- |\n| 值 |'}
        workspaceId={WID}
      />,
    )
    expect(container.querySelectorAll('.doc-md-preview mark.cn-md-mark').length).toBe(3)
  })

  // ── 思维导图分派（ADR 0256 C1 / D8） ──────────────────
  it('非 mindmap 类别走自研 SVG，不加载 Mermaid', () => {
    const content = '```mermaid\nmindmap\n%% cndb:type=orgchart\n  root((中心))\n    分支\n```\n'
    const { container } = renderProviders(<MarkdownPreview content={content} />)
    expect(container.querySelector('[data-testid="cn-mindmap-block"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="cn-mermaid-block"]')).toBeNull()
  })

  it('mindmap 类别仍走 MermaidBlock（D8：不回归既有视觉）', () => {
    const content = '```mermaid\nmindmap\n  root((中心))\n    分支\n```\n'
    const { container } = renderProviders(<MarkdownPreview content={content} />)
    expect(container.querySelector('[data-testid="cn-mermaid-block"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="cn-mindmap-block"]')).toBeNull()
  })
})
