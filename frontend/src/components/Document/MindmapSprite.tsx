/**
 * 思维导图多类别渲染器（ADR 0256 P0 / C1）——把 `LayoutResult` 画成 SVG.
 *
 * 三条口径：
 *
 * 1. **不加载 Mermaid**（D8）：只有 `mindmap` 类别继续走 `MermaidBlock`；
 *    其余 6 类走本组件，零额外依赖、零脚本注入面（分享页同样安全）。
 * 2. **布局不在本文件**：几何全部来自 `mindmapLayout.ts`（I4 唯一口径），
 *    本组件只做「坐标 → SVG 元素」的翻译，不做任何测量或避让。
 * 3. **降级保留源码**（I6）：布局给出 `degraded` 或解析失败时，渲染提示 + 源码块，
 *    绝不假装出图成功、也不丢内容。
 *
 * 配色只出类名 + `--cn-*` 变量（H25 / H29 / H30），不在组件里写死颜色。
 */
import { useMemo } from 'react'
import { Alert } from 'antd'

import { layoutMindmap, resolveMindmapKind, MINDMAP_KIND_LABELS } from './mindmapLayout'
import { branchIndexOf, mindmapPaint, paintLevel, resolveMindmapTheme } from './mindmapTheme'
import {
  clampLineWidth,
  pathData,
  polygonPoints,
  resolveLineShape,
  shapeEdges,
} from './edgeShape'
import { parseMindmapTree } from './mindmapTree'
import type { MindmapStyle } from './mindmapLayout'

/** 节点描边宽度（纯几何常量；配色来自 `mindmapTheme`，ADR 0258 D1） */
const STROKE_W = 1.4
/** 层级字号：根 14 / 一级 13 / 更深 12 */
const FONT_SIZES = [14, 13, 12]
/** 单行行高（与布局 `NODE_LINE_H` 同源） */
const LINE_H = 18

export interface MindmapSpriteProps {
  /** `mermaid` 围栏的源码（含 `mindmap` 首行与可选类别指令行） */
  code: string
}

export default function MindmapSprite({ code }: MindmapSpriteProps) {
  const style: MindmapStyle = useMemo(() => resolveMindmapKind(code), [code])
  const tree = useMemo(() => parseMindmapTree(code), [code])
  // 涂装（ADR 0258 I1）：只读 `%% cndb:theme=`，不参与任何几何计算
  const paint = useMemo(() => mindmapPaint(resolveMindmapTheme(code)), [code])
  // `mindmap` 类别由 `MarkdownPreview` 分流给 `MermaidBlock`（D8）；这里兜底返回空
  const result = useMemo(
    () => (tree && style.kind !== 'mindmap' ? layoutMindmap(tree, style) : null),
    [tree, style],
  )
  const label = MINDMAP_KIND_LABELS[style.kind]
  /**
   * 线形重塑（ADR 0259 D1）：**渲染期**把布局折线换成主题线形。
   *
   * 布局一行不改（I1）——这里只换「怎么画」，不换「画在哪」。线宽也在这里取主题值，
   * 顺带修掉预览 1.4 / 导出 1.2 的分叉（C7 / D7）。
   */
  const shaped = useMemo(() => {
    if (!result) return []
    return shapeEdges(result.nodes, result.edges, resolveLineShape(style.kind, paint), {
      kind: style.kind,
      dir: style.dir,
      lineWidth: clampLineWidth(paint.lineWidth),
      arrow: paint.arrow,
      cornerRadius: paint.cornerRadius,
    })
  }, [result, style, paint])
  const edgeWidth = clampLineWidth(paint.lineWidth)

  if (style.kind === 'mindmap') return null

  // 解析失败：保留源码（I3 / I6），不静默丢内容
  if (!tree) {
    return (
      <div className="cn-mindmap-block" data-testid="cn-mindmap-failed">
        <Alert
          type="warning"
          showIcon
          message={`${label}：结构无法解析`}
          description={
            <>
              <div className="cn-mindmap-failed-reason">
                思维导图要求「首行 mindmap + 单根 + 两空格缩进」，请检查后重试
              </div>
              <pre className="cn-mermaid-source">{code.replace(/\n$/, '')}</pre>
            </>
          }
        />
      </div>
    )
  }

  // 降级（超限）：提示 + 源码块（D9）
  if (!result || result.degraded.length > 0) {
    return (
      <div className="cn-mindmap-block" data-testid="cn-mindmap-degraded">
        <Alert
          type="warning"
          showIcon
          message={`${label}：规模超出上限，已退回源码`}
          description={
            <>
              <div className="cn-mindmap-failed-reason">
                节点最多 300 个、层级最多 6 层；可拆成多张导图
              </div>
              <pre className="cn-mermaid-source">{code.replace(/\n$/, '')}</pre>
            </>
          }
        />
      </div>
    )
  }

  return (
    <div className="cn-mindmap-block" data-testid="cn-mindmap-block">
      <div className="cn-mermaid-head">
        <span className="cn-mermaid-badge" data-testid="cn-mindmap-badge">
          {label}
        </span>
      </div>
      <div className="cn-mindmap-body" data-testid="cn-mindmap-svg">
        <svg
          viewBox={`0 0 ${result.width} ${result.height}`}
          width="100%"
          role="img"
          aria-label={`${label}（${result.nodes.length} 个节点）`}
          // 高度按 viewBox 比例自适应，避免窄屏拉伸
          preserveAspectRatio="xMidYMid meet"
        >
          <g className="cn-mindmap-edges">
            {shaped.map((edge, index) => (
              <path
                key={`${edge.from}->${edge.to}-${index}`}
                d={pathData(edge.path)}
                fill="none"
                stroke={paint.edge}
                strokeWidth={edgeWidth}
                strokeLinejoin="round"
                strokeLinecap="round"
                data-shape-testid="mindmap-edge"
              />
            ))}
            {/* 箭头（D8）：SVG `<polygon>`，导出侧用同坐标的填充 path，两侧同源 */}
            {shaped.map((edge, index) =>
              edge.arrowHead ? (
                <polygon
                  key={`${edge.from}->${edge.to}-arrow-${index}`}
                  points={polygonPoints(edge.arrowHead)}
                  fill={paint.edge}
                  data-testid="mindmap-arrow"
                />
              ) : null,
            )}
          </g>
          <g className="cn-mindmap-nodes">
            {result.nodes.map(node => {
              // 档位由「所属一级分支」决定（ADR 0258 I2），与 Mermaid `.section-N` 同构
              const level = paintLevel(paint, branchIndexOf(node.id))
              return (
              <g
                key={node.id}
                data-testid="cn-mindmap-node"
                data-depth={node.depth}
                data-branch={branchIndexOf(node.id)}
              >
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.w}
                  height={node.h}
                  rx={paint.radius}
                  fill={level.fill}
                  stroke={level.stroke}
                  strokeWidth={node.depth === 0 && paint.rootEmphasis ? STROKE_W * 1.6 : STROKE_W}
                  className={node.depth === 0 ? 'cn-mindmap-node-root' : 'cn-mindmap-node-box'}
                />
                {node.brace && (
                  // 括号图装饰：左侧竖线（只到第 2 层，ADR 0256 §4 边界 5）
                  <line
                    x1={node.x - 6}
                    y1={node.y}
                    x2={node.x - 6}
                    y2={node.y + node.h}
                    stroke={paint.edge}
                    strokeWidth={STROKE_W}
                    className="cn-mindmap-brace"
                  />
                )}
                {node.lines.map((line, lineIndex) => {
                  if (!line) return null
                  const total = node.lines.length * LINE_H
                  const y = node.y + (node.h - total) / 2 + LINE_H * (lineIndex + 0.5) + LINE_H * 0.35
                  return (
                    <text
                      key={lineIndex}
                      x={node.x + node.w / 2}
                      y={y}
                      textAnchor="middle"
                      fontSize={FONT_SIZES[Math.min(node.depth, FONT_SIZES.length - 1)]}
                      fill={level.ink}
                      className={node.depth === 0 ? 'cn-mindmap-text-root' : 'cn-mindmap-text'}
                    >
                      {line}
                    </text>
                  )
                })}
              </g>
              )
            })}
          </g>
        </svg>
      </div>
    </div>
  )
}
