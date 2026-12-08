/**
 * 画布缩放原语单测（ADR 0230 D2 / D5 / I1）。
 *
 * 三条被钉死的口径：
 * 1. 适配必须带**视口中心**做参考点——不带参考点时 diagram-js 把 viewbox 归零，
 *    图形贴在左上角（用户报的「编辑 / 自适应后图跑左上角」就是这个分支）；
 * 2. 容器不可测量（0×0）时不传参考点，避免算出 0 / NaN 的倍率；
 * 3. 引擎抛错或返回非有限倍率时只回落视图，绝不把异常抛给宿主；
 * 4. 视口在 ready 之后才定型（0×0 → 有尺寸、右栏展开收窄）时必须继续适配，
 *    直到用户自己缩放 / 平移——否则图形偏左 / 贴左上角。
 */
import { describe, expect, it, vi } from 'vitest'

import { fitViewport, safeStepZoom, safeZoom, watchViewport, type EngineCanvas } from './bpmnCanvas'

/** 造一个只记录调用的引擎 `canvas` 桩 */
function stubCanvas(options: {
  scale?: number
  outer?: { width: number; height: number }
  throwOn?: number | 'fit-viewport'
} = {}) {
  const calls: Array<{ level?: number | 'fit-viewport'; center?: { x: number; y: number } }> = []
  /** `resized()` 调用次数（必须先失效缓存再读 outer，否则中心是旧视口的） */
  let resizedCalls = 0
  const canvas: EngineCanvas = {
    resized: () => {
      resizedCalls += 1
    },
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
  return { canvas, calls, resizedCalls: () => resizedCalls }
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

  it('适配前先让引擎失效缓存的视口尺寸（容器变宽 / 变窄后仍按新尺寸居中）', () => {
    const { canvas, resizedCalls } = stubCanvas({ outer: { width: 780, height: 520 } })
    fitViewport(canvas)
    // 不调用 resized() 时，diagram-js 的 viewbox() 直接返回缓存（旧 outer），
    // 适配会把图形居中到旧视口中心（实测查看态偏左 110px = 大纲栏宽度的一半）
    expect(resizedCalls()).toBe(1)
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

describe('watchViewport（视口定型后继续适配）', () => {
  /** 鸭子类型的容器：本函数只用 add/removeEventListener（纯逻辑测试不引入 jsdom） */
  function fakeContainer() {
    const listeners = new Map<string, Set<() => void>>()
    const container = {
      addEventListener: (type: string, cb: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(cb)
      },
      removeEventListener: (type: string, cb: () => void) => {
        listeners.get(type)?.delete(cb)
      },
      dispatch: (type: string) => {
        for (const cb of listeners.get(type) ?? []) cb()
      },
      listenerCount: () => Array.from(listeners.values()).reduce((n, set) => n + set.size, 0),
    }
    // 只用到 add/removeEventListener：鸭子类型即可，不必引入 jsdom
    return container as unknown as Omit<typeof container, 'asElement'>
  }

  /** 受控 ResizeObserver：手动触发回调，模拟布局变化；返回已 observe 的回调集合 */
  function installFakeResizeObserver() {
    const callbacks: Array<() => void> = []
    class FakeRO {
      constructor(private cb: () => void) {}
      observe() {
        callbacks.push(this.cb)
      }
      disconnect() {
        const index = callbacks.indexOf(this.cb)
        if (index >= 0) callbacks.splice(index, 1)
      }
    }
    const original = globalThis.ResizeObserver
    // @ts-expect-error 测试内替换为受控桩
    globalThis.ResizeObserver = FakeRO
    return {
      trigger: () => callbacks.slice().forEach(cb => cb()),
      count: () => callbacks.length,
      restore: () => {
        if (original) globalThis.ResizeObserver = original
        else delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
      },
    }
  }

  it('容器尺寸变化时重新适配（查看态 ready 后布局收窄的回归场景）', () => {
    const ro = installFakeResizeObserver()
    const container = fakeContainer()
    try {
      let fits = 0
      const cleanup = watchViewport(container as unknown as HTMLElement, () => {
        fits += 1
      })
      expect(ro.count()).toBe(1)
      ro.trigger()
      ro.trigger()
      expect(fits).toBe(2)
      cleanup()
      expect(ro.count()).toBe(0)
    } finally {
      ro.restore()
    }
  })

  it('用户自己缩放 / 平移后不再抢视角', () => {
    const ro = installFakeResizeObserver()
    const container = fakeContainer()
    try {
      let fits = 0
      const cleanup = watchViewport(container as unknown as HTMLElement, () => {
        fits += 1
      })
      container.dispatch('wheel')
      ro.trigger()
      container.dispatch('pointerdown')
      ro.trigger()
      expect(fits).toBe(0)
      cleanup()
    } finally {
      ro.restore()
    }
  })

  it('停止监听后尺寸变化不再适配，且解除手势监听', () => {
    const ro = installFakeResizeObserver()
    const container = fakeContainer()
    try {
      let fits = 0
      const cleanup = watchViewport(container as unknown as HTMLElement, () => {
        fits += 1
      })
      expect(container.listenerCount()).toBe(2)
      cleanup()
      ro.trigger()
      expect(fits).toBe(0)
      expect(container.listenerCount()).toBe(0)
    } finally {
      ro.restore()
    }
  })

  it('没有 ResizeObserver（老环境）时退化为下一帧补一次', async () => {
    const container = fakeContainer()
    const original = globalThis.ResizeObserver
    // @ts-expect-error 模拟老环境
    delete globalThis.ResizeObserver
    try {
      let fits = 0
      const cleanup = watchViewport(container as unknown as HTMLElement, () => {
        fits += 1
      })
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(fits).toBe(1)
      cleanup()
    } finally {
      globalThis.ResizeObserver = original
    }
  })

  it('容器为 null 时安全返回空清理函数', () => {
    const cleanup = watchViewport(null, () => {})
    expect(() => cleanup()).not.toThrow()
  })
})
