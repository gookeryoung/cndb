/**
 * 文档内轻量图的 Mermaid 渲染块（ADR 0212 P3 D3）.
 *
 * 正文里的 ```` ```mermaid ```` 围栏换成只读的 SVG 图，而不是代码块。三条约束：
 *
 * 1. **懒加载**：Mermaid 11 的静态闭包实测 952.5 KiB gzip（全部 57 个 chunk 互相
 *    静态引用，按图类型拆不出更小的闭包，见 ADR 0212 第 9 节）。它绝不能进文档页
 *    主 chunk，这里是 `MermaidBlock` 独立 chunk 内的动态 import。
 * 2. **白名单**：只渲染 ADR 0212 边界 4 承诺的七类图，其余类型保留源码并给可读
 *    占位——不动态执行任意 JS。
 * 3. **单块降级**：渲染失败只影响本块（提示 + 保留源码），不阻断整篇正文（I5）。
 */
import { useEffect, useRef, useState } from 'react'
import { Alert, Skeleton } from 'antd'
import { sanitizeSvg } from '@/components/Document/svgSanitize'
import {
  diagramTypeLabel,
  isMermaidLanguage,
  isSupportedDiagramType,
  unsupportedDiagramText,
} from '@/components/Document/mermaidFence'

/** Mermaid 实例的最小接口（渲染用，不引 mermaid 的类型到主 chunk） */
interface MermaidInstance {
  initialize: (config: Record<string, unknown>) => void
  render: (id: string, text: string) => Promise<{ svg: string }>
}

/** 渲染序号：Mermaid 用它生成 SVG 内部 id，全局唯一即可 */
let renderSeq = 0

export interface MermaidBlockProps {
  /** 围栏内的源码（含换行，Mermaid 对首尾空白不敏感） */
  code: string
  /** 围栏 info 语言标识；非 mermaid 时本组件不该被用到，这里只做兜底 */
  language?: string | null
}

export default function MermaidBlock({ code, language }: MermaidBlockProps) {
  /** 源码末尾换行与 Mermaid 的 parser 无关，但去掉能少一次无效 diff */
  const source = code.replace(/\n$/, '')
  const supported = isSupportedDiagramType(source)
  const label = diagramTypeLabel(source)

  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [svg, setSvg] = useState('')
  const [reason, setReason] = useState('')
  const seqRef = useRef(0)

  useEffect(() => {
    // 白名单外的类型不加载引擎：连 Mermaid 都不必拉下来
    if (!supported || !isMermaidLanguage(language ?? 'mermaid')) return
    const seq = ++seqRef.current
    let alive = true
    setState('loading')
    setSvg('')
    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default as unknown as MermaidInstance
        if (!alive || seq !== seqRef.current)
          return
        mermaid.initialize({
          // ADR 0212 边界 4 / 已知坑 ⑤：绝不允许 loose（那会执行标签里的 HTML）
          securityLevel: 'strict',
          startOnLoad: false,
          // 主题跟随页面正文：图在浅色/深色下都要可读
          theme: 'base',
          fontFamily: 'inherit',
        })
        const id = `cn-mermaid-${++renderSeq}`
        try {
          const { svg: rendered } = await mermaid.render(id, source)
          if (!alive || seq !== seqRef.current)
            return
          setSvg(sanitizeSvg(rendered))
          setState('ready')
        } finally {
          // 渲染失败时 mermaid 会把它临时插在 body 上的容器留下来，自己收尾
          document.getElementById(id)?.remove()
          document.getElementById(`d${id}`)?.remove()
        }
      } catch (error) {
        if (!alive || seq !== seqRef.current)
          return
        setReason(trimReason(error))
        setState('failed')
      }
    })()
    return () => {
      alive = false
    }
  }, [source, supported, language])

  if (!supported) {
    return (
      <div className="cn-mermaid-block" data-testid="cn-mermaid-block">
        <Alert
          type="info"
          showIcon
          data-testid="cn-mermaid-unsupported"
          message={unsupportedDiagramText(source)}
          description={<pre className="cn-mermaid-source">{source}</pre>}
        />
      </div>
    )
  }

  return (
    <div className="cn-mermaid-block" data-testid="cn-mermaid-block">
      <div className="cn-mermaid-head">
        <span className="cn-mermaid-badge" data-testid="cn-mermaid-badge">Mermaid · {label}</span>
      </div>
      {state === 'loading' && (
        <div data-testid="cn-mermaid-loading" className="cn-mermaid-body">
          <Skeleton active paragraph={{ rows: 3 }} title={false} />
        </div>
      )}
      {state === 'failed' && (
        <Alert
          type="warning"
          showIcon
          data-testid="cn-mermaid-failed"
          message="这张图没能渲染出来"
          description={
            <>
              <div className="cn-mermaid-failed-reason">{reason || '语法无法解析'}</div>
              <pre className="cn-mermaid-source">{source}</pre>
            </>
          }
        />
      )}
      {state === 'ready' && (
        // svg 已经过 sanitizeSvg 清洗（与图表块同一实现），无脚本无行内事件
        <div
          className="cn-mermaid-body"
          data-testid="cn-mermaid-svg"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
    </div>
  )
}

/** 把 Mermaid 的报错收敛成一行可读原因（它常把整段带栈的文案抛出来） */
function trimReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  const firstLine = text.split('\n').map(line => line.trim()).find(Boolean) ?? ''
  return firstLine.slice(0, 200)
}
