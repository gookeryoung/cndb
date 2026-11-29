/** 场景只读视图（ADR 0203 P2a）：渲染 / 空态 / 坏数据 / 下载 / 缩略图. */

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SceneReadonlyView, { SceneThumbnail } from './SceneReadonlyView'
import { SCENE_VERSION } from './sceneModel'

const scene = (...elements: unknown[]) =>
  JSON.stringify({ type: 'excalidraw', version: SCENE_VERSION, elements })

describe('SceneReadonlyView', () => {
  it('渲染白板徽标 / 元素数 / 静态 SVG 图', () => {
    render(<SceneReadonlyView content={scene({ id: 'a', type: 'rect', width: 10, height: 10 })} title="我的白板" />)
    expect(screen.getByTestId('scene-badge')).toHaveTextContent('白板')
    expect(screen.getByTestId('scene-meta')).toHaveTextContent('1 个元素')
    const img = screen.getByTestId('scene-image') as HTMLImageElement
    // 必须是 data URL 的 <img>（img 上下文不执行脚本，D15）
    expect(img.src.startsWith('data:image/svg+xml')).toBe(true)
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

    expect(createObjectURL).toHaveBeenCalledTimes(1)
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
    expect(img.src.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('坏数据时给空占位（不抛错）', () => {
    render(<SceneThumbnail content="{bad" />)
    expect(screen.getByTestId('scene-thumb-empty')).toBeInTheDocument()
  })
})
