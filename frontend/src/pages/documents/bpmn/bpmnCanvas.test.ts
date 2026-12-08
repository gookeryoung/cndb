/**
 * 画布缩放原语单测（ADR 0230 D2 / D5 / I1）。
 *
 * 三条被钉死的口径：
 * 1. 适配必须带**视口中心**做参考点——不带参考点时 diagram-js 把 viewbox 归零，
 *    图形贴在左上角（用户报的「编辑 / 自适应后图跑左上角」就是这个分支）；
 * 2. 容器不可测量（0×0）时不传参考点，避免算出 0 / NaN 的倍率；
 * 3. 引擎抛错或返回非有限倍率时只回落视图，绝不把异常抛给宿主。
 */
import { describe, expect, it, vi } from 'vitest'

import { fitViewport, safeStepZoom, safeZoom, type EngineCanvas } from './bpmnCanvas'

/** 造一个只记录调用的引擎 `canvas` 桩 */
function stubCanvas(options: {
  scale?: number
  outer?: { width: number; height: number }
  throwOn?: number | 'fit-viewport'
} = {}) {
  const calls: Array<{ level?: number | 'fit-viewport'; center?: { x: number; y: number } }> = []
  const canvas: EngineCanvas = {
    zoom: (level, center) => {
      calls.push({ level, center })
      if (options.throwOn !== undefined && options.throwOn === level) {
        throw new TypeError(
          "Failed to execute 'scale' on 'SVGMatrix': The provided float value is non-finite.",
        )
      }
      return options.scale ?? 1
    },
    viewbox: () => ({ scale: 1, outer: options.outer }),
  }
  return { canvas, calls }
}

describe('fitViewport', () => {
  it('按视口中心居中适配（1200×800 → 参考点 600,400）', () => {
    const { canvas, calls } = stubCanvas({ outer: { width: 1200, height: 800 } })
    fitViewport(canvas)
    expect(calls).toEqual([{ level: 'fit-viewport', center: { x: 600, y: 400 } }])
  })

  it('容器 0×0 / 无 outer 时不传参考点（0 尺寸算出的倍率会把 viewbox 推到无穷远）', () => {
    const zero = stubCanvas({ outer: { width: 0, height: 0 } })
    fitViewport(zero.canvas)
    expect(zero.calls).toEqual([{ level: 'fit-viewport', center: undefined }])

    const missing = stubCanvas()
    fitViewport(missing.canvas)
    expect(missing.calls).toEqual([{ level: 'fit-viewport', center: undefined }])
  })

  it('倍率非有限 / 非正时回落到 100%（空画布实测现象）', () => {
    const nan = stubCanvas({ outer: { width: 1200, height: 800 }, scale: Number.NaN })
    fitViewport(nan.canvas)
    expect(nan.calls.map(c => c.level)).toEqual(['fit-viewport', 1])

    const zero = stubCanvas({ outer: { width: 1200, height: 800 }, scale: 0 })
    fitViewport(zero.canvas)
    expect(zero.calls.map(c => c.level)).toEqual(['fit-viewport', 1])
  })

  it('引擎抛错（SVGMatrix 拒绝非有限值）只吞掉，不改变宿主状态', () => {
    const { canvas } = stubCanvas({ outer: { width: 1200, height: 800 }, throwOn: 'fit-viewport' })
    expect(() => fitViewport(canvas)).not.toThrow()
  })

  it('没有画布时静默返回（引擎未就绪 / 已销毁）', () => {
    expect(() => fitViewport(undefined)).not.toThrow()
  })
})

describe('safeZoom / safeStepZoom', () => {
  it('`fit-viewport` 转交 fitViewport，居中口径只有一处', () => {
    const { canvas, calls } = stubCanvas({ outer: { width: 600, height: 400 } })
    safeZoom(canvas, 'fit-viewport')
    expect(calls).toEqual([{ level: 'fit-viewport', center: { x: 300, y: 200 } }])
  })

  it('绝对倍率直接下发，非正 / 非有限时回落 100%', () => {
    const ok = stubCanvas({ scale: 1.5 })
    safeZoom(ok.canvas, 1.5)
    expect(ok.calls.map(c => c.level)).toEqual([1.5])

    const broken = stubCanvas({ scale: 0 })
    safeZoom(broken.canvas, 2)
    expect(broken.calls.map(c => c.level)).toEqual([2, 1])
  })

  it('引擎抛错时不冒泡（缩放失败不得打断阅读）', () => {
    const { canvas } = stubCanvas({ throwOn: 2 })
    expect(() => safeZoom(canvas, 2)).not.toThrow()
    expect(() => safeZoom(undefined, 2)).not.toThrow()
  })

  it('步进缩放只走引擎 `zoomScroll.stepZoom`，缺失或抛错都静默', () => {
    const stepZoom = vi.fn()
    safeStepZoom({ stepZoom }, -1)
    expect(stepZoom).toHaveBeenCalledWith(-1)

    expect(() => safeStepZoom(undefined, 1)).not.toThrow()
    expect(() =>
      safeStepZoom({
        stepZoom: () => {
          throw new Error('destroyed')
        },
      }, 1),
    ).not.toThrow()
  })
})
