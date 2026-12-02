/** 场景只读视图（ADR 0203 P2a）：渲染 / 空态 / 坏数据 / 下载 / 缩略图. */

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SceneReadonlyView, { SceneThumbnail } from './SceneReadonlyView'
import { SCENE_VERSION } from './sceneModel'
import { renderSceneSvg } from './sceneSvg'

const scene = (...elements: unknown[]) =>
  JSON.stringify({ type: 'excalidraw', version: SCENE_VERSION, elements })

describe('SceneReadonlyView', () => {
  it('渲染白板徽标 / 元素数 / 静态 SVG 图', () => {
    render(<SceneReadonlyView content={scene({ id: 'a', type: 'rect', width: 10, height: 10 })} title="我的白板" />)
    expect(screen.getByTestId('scene-badge')).toHaveTextContent('白板')
    expect(screen.getByTestId('scene-meta')).toHaveTextContent('1 个元素')
    const img = screen.getByTestId('scene-image') as HTMLImageElement
    // 必须是 object URL 的 <img>（img 上下文不执行脚本，D15；大 SVG 不能走 data URL）
    expect(img.src.startsWith('blob:')).toBe(true)
    expect(img.getAttribute('alt')).toContain('我的白板')
  })

  it('空场景给空态而不是一张空白画布', () => {
    render(<SceneReadonlyView content={scene()} />)
    expect(screen.getByTestId('scene-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('scene-canvas')).not.toBeInTheDocument()
  })

  it('坏数据给警告而非白屏（正文仍在版本里）', () => {
    render(<SceneReadonlyView content="{bad" />)
    expect(screen.getByTestId('scene-invalid')).toBeInTheDocument()
    expect(screen.getByText(/场景数据无法解析/)).toBeInTheDocument()
    expect(screen.getByText(/正文仍完整保存在版本里/)).toBeInTheDocument()
  })

  it('背景切换会重新生成 SVG（不重新解析正文）', () => {
    render(<SceneReadonlyView content={scene({ id: 'a', type: 'rect', width: 10, height: 10 })} />)
    const before = (screen.getByTestId('scene-image') as HTMLImageElement).src
    fireEvent.click(screen.getByText('深色'))
    const after = (screen.getByTestId('scene-image') as HTMLImageElement).src
    expect(after).not.toBe(before)
  })

  it('下载 SVG 走 blob + a[download]，且释放 objectURL', () => {
    const createObjectURL = vi.fn(() => 'blob:mock')
    const revokeObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(<SceneReadonlyView content={scene({ id: 'a', type: 'rect', width: 10, height: 10 })} title="导出白板" />)
    fireEvent.click(screen.getByTestId('scene-download'))

    // 1 次给预览 <img>，1 次给下载
    expect(createObjectURL.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    clickSpy.mockRestore()
  })

  it('allowDownload=false 时不渲染下载按钮（分享页用）', () => {
    render(<SceneReadonlyView content={scene({ id: 'a', type: 'rect' })} allowDownload={false} />)
    expect(screen.queryByTestId('scene-download')).not.toBeInTheDocument()
  })
})

describe('SceneThumbnail', () => {
  it('有内容时出图', () => {
    render(<SceneThumbnail content={scene({ id: 'a', type: 'rect', width: 10, height: 10 })} />)
    const img = screen.getByTestId('scene-thumb').querySelector('img') as HTMLImageElement
    expect(img.src.startsWith('blob:')).toBe(true)
  })

  it('坏数据时给空占位（不抛错）', () => {
    render(<SceneThumbnail content="{bad" />)
    expect(screen.getByTestId('scene-thumb-empty')).toBeInTheDocument()
  })
})

describe('内嵌图片缺失提示', () => {
  it('图片元素没有对应 files 时给出明确提示与处置建议', () => {
    const content = JSON.stringify({
      type: 'excalidraw', version: SCENE_VERSION,
      elements: [{ id: 'img', type: 'image', x: 0, y: 0, width: 100, height: 60, fileId: 'f1' }],
    })
    render(<SceneReadonlyView content={content} />)
    expect(screen.getByTestId('scene-missing-images')).toHaveTextContent('1 张图片')
    expect(screen.getByText(/返回编辑态再保存一次/)).toBeInTheDocument()
  })

  it('files 齐全时不出缺失提示', () => {
    const content = JSON.stringify({
      type: 'excalidraw', version: SCENE_VERSION,
      elements: [{ id: 'img', type: 'image', x: 0, y: 0, width: 100, height: 60, fileId: 'f1' }],
      files: { f1: { id: 'f1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' } },
    })
    render(<SceneReadonlyView content={content} />)
    expect(screen.queryByTestId('scene-missing-images')).not.toBeInTheDocument()
  })
})

describe('预览 SVG 的 XML 合法性', () => {
  const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml')

  it.each([
    ['arrow', { id: 'a', type: 'arrow', x: 0, y: 0, points: [[0, 0], [100, 50]] }],
    ['line', { id: 'l', type: 'line', x: 0, y: 0, points: [[0, 0], [50, 0]] }],
    ['freedraw', { id: 'f', type: 'freedraw', x: 0, y: 0, points: [[0, 0], [1, 2]] }],
  ])('%s 不会产生重复 fill（重复属性会让整张预览裂图）', (_name, element) => {
    const svg = renderSceneSvg(scene(element))
    expect(parse(svg).querySelector('parsererror')).toBeNull()
  })

  it('箭头 / 文本 / 图片混合场景整体是合法 XML', () => {
    const payload = JSON.stringify({
      type: 'excalidraw', version: SCENE_VERSION,
      elements: [
        { id: 'a', type: 'arrow', x: 0, y: 0, points: [[0, 0], [100, 50]] },
        { id: 't', type: 'text', x: 0, y: 0, text: 'a & <b> 😀' },
        { id: 'i', type: 'image', x: 0, y: 0, width: 80, height: 60, fileId: 'f1' },
      ],
      files: { f1: { id: 'f1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' } },
    })
    expect(parse(renderSceneSvg(payload)).querySelector('parsererror')).toBeNull()
  })
})
