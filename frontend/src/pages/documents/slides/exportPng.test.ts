/**
 * PNG 逐页快照编排（ADR 0254 C6 / D6）.
 *
 * 只断言**编排契约**：html2canvas-pro 与垫片都是点击导出时才动态加载（H31 / H96），
 * 页文件名与页序稳定，任一页失败要抛出而不是静默少页。真实像素由 e2e 覆盖。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

type CanvasStub = { toBlob: (cb: (blob: Blob | null) => void) => void }
const html2canvasMock = vi.hoisted(() =>
  vi.fn(async (_element?: unknown, _options?: Record<string, unknown>): Promise<CanvasStub> => ({
    toBlob: (cb: (blob: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' })),
  })),
)

vi.mock('html2canvas-pro', () => ({ default: html2canvasMock }))

import {
  MAX_CANVAS_SIDE,
  PAGE_RENDER_WIDTH,
  pageFileName,
  renderElementPng,
  snapshotPages,
} from './exportPng'

function fakeElement(width = 1280, height = 720): HTMLElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }),
  })
  return el
}

describe('pageFileName（与后端 slides_page_filename 同口径）', () => {
  it('1 基、两位序号', () => {
    expect(pageFileName(0)).toBe('slides-01.png')
    expect(pageFileName(9)).toBe('slides-10.png')
  })
})

describe('renderElementPng', () => {
  beforeEach(() => {
    html2canvasMock.mockClear()
  })

  it('按设定宽度等比放大，并受单边上限约束', async () => {
    const blob = await renderElementPng({ element: fakeElement(1280, 720) })
    expect(blob.type).toBe('image/png')
    const options = html2canvasMock.mock.calls[0]![1] as unknown as { scale: number }
    // 1280 → PAGE_RENDER_WIDTH（2560）即 2 倍
    expect(options.scale).toBeCloseTo(PAGE_RENDER_WIDTH / 1280, 2)
    expect(options.scale).toBeLessThanOrEqual(MAX_CANVAS_SIDE / 1280)
  })

  it('背景色透传给快照（页底色不会被截成透明）', async () => {
    await renderElementPng({ element: fakeElement(), background: '#131A24' })
    const options = html2canvasMock.mock.calls[0]![1] as unknown as { backgroundColor: string }
    expect(options.backgroundColor).toBe('#131A24')
  })

  it('toBlob 失败时抛错（不静默返回空图）', async () => {
    html2canvasMock.mockImplementationOnce(async () => ({
      toBlob: (cb: (blob: Blob | null) => void) => cb(null),
    }))
    await expect(renderElementPng({ element: fakeElement() })).rejects.toThrow('页面快照生成失败')
  })
})

describe('snapshotPages', () => {
  beforeEach(() => {
    html2canvasMock.mockClear()
  })

  it('按页序产出，文件名连续', async () => {
    const shots = await snapshotPages([
      { element: fakeElement(), background: '#FFFFFF' },
      { element: fakeElement(), background: '#FFFFFF' },
      { element: fakeElement(), background: '#FFFFFF' },
    ])
    expect(shots.map(shot => shot.name)).toEqual([
      'slides-01.png',
      'slides-02.png',
      'slides-03.png',
    ])
    expect(html2canvasMock).toHaveBeenCalledTimes(3)
  })

  it('任一页失败即抛出（不产出缺页的 zip）', async () => {
    html2canvasMock
      .mockImplementationOnce(async () => ({
        toBlob: (cb: (blob: Blob | null) => void) => cb(new Blob(['a'], { type: 'image/png' })),
      }))
      .mockImplementationOnce(async () => {
        throw new Error('canvas 超限')
      })
    await expect(
      snapshotPages([{ element: fakeElement() }, { element: fakeElement() }]),
    ).rejects.toThrow('canvas 超限')
  })
})
