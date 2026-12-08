/**
 * bpmn-js 画布缩放原语（ADR 0230 D2 / D5 / I1）——编辑态与只读态共用。
 *
 * 缩放真相只有一处：引擎的 `canvas` 服务（I1）。本模块不另存倍率，只补引擎自己
 * 不做、或做了会打到宿主的两件事：
 *
 * 1. **居中**：`canvas.zoom('fit-viewport')` 不传参考点时，diagram-js 的
 *    `_fitViewport` 走「整图可见」分支，直接把 `viewbox` 归零 —— 图形被钉在画布
 *    原点，也就是**左上角**；只有在传参考点时才走居中分支（按图形中心对齐视口中心）。
 *    参考点的数值不参与计算（引擎只判真假），但传真实视口中心比传一个占位对象更能
 *    表达意图，也不依赖那个实现细节。
 * 2. **兜底**：空画布 / 零包围盒时引擎算出的倍率是 `NaN` / `Infinity`，
 *    `SVGMatrix.scale` 会直接抛「The provided float value is non-finite」。
 *    适配只是锦上添花，失败退回 100%，绝不把异常抛给调用方（否则整篇文档会被
 *    误判成「无法渲染」）。
 *
 * 为什么单列一个模块：编辑器（`Modeler`，170 KiB gzip）与查看器
 * （`NavigatedViewer`，58 KiB gzip）分属两个 lazy chunk（H31），任一方 export
 * 这些原语都会把另一个引擎拖进同一 chunk。
 */

/** 引擎 `canvas` 服务的最小面（缩放真相的唯一来源，ADR 0230 D5 / I1） */
export interface EngineCanvas {
  /** `'fit-viewport'` + 参考点 = 适配并居中；第二参缺省时引擎把图形钉在左上角 */
  zoom: (level?: number | 'fit-viewport', center?: { x: number; y: number }) => number
  viewbox: () => { scale: number; outer?: { width: number; height: number } }
  /**
   * 让引擎丢掉**缓存的视口尺寸**（diagram-js 的 `viewbox()` 会缓存 `outer`，
   * 只有 `canvas.resized()` 才失效）。容器尺寸变了却不调用它，读到的 outer 仍是旧宽度，
   * 适配算出的「中心」就是旧视口中心 —— 查看态图形偏左 110px 的真因。
   */
  resized?: () => void
}

/** 引擎 `zoomScroll` 服务：±1 是相对步进，只能用 `stepZoom(delta)` 表达 */
export interface EngineZoomScroll {
  stepZoom: (delta: number) => void
}

/**
 * 适配视图并**居中**（`zoom('fit-viewport', 视口中心)`）。
 *
 * 调用时机必须是画布可见之后：宿主在引擎 ready 前给容器带 `hidden`，此时容器是
 * 0×0，引擎算出的倍率是 0 / NaN，图形只能停在左上角且读数是 0%。因此两个宿主都在
 * 「ready 之后」的 effect 里调用（DOM 已可见、布局尺寸可读）。
 */
export function fitViewport(canvas: EngineCanvas | undefined): void {
  if (!canvas) return
  try {
    // 先失效引擎缓存的视口尺寸：容器刚变宽 / 变窄（右栏展开、页签切换）时，
    // `viewbox()` 仍会返回上一次的 outer，居中就会算到旧中心上。
    canvas.resized?.()
    const outer = canvas.viewbox().outer
    // 容器仍不可测量（隐藏 / 尚未布局）时不传参考点，避免 0 尺寸算出的倍率把
    // viewbox 推到无穷远；可见后由宿主的 ready effect 再适配一次即可。
    const center = outer && outer.width > 0 && outer.height > 0
      ? { x: outer.width / 2, y: outer.height / 2 }
      : undefined
    const scale = canvas.zoom('fit-viewport', center)
    if (!Number.isFinite(scale) || scale <= 0) {
      // 非有限值说明图形包围盒为空（空画布 / 刚导入还没算布局）：退回 100%，视图仍可用
      canvas.zoom(1)
    }
  } catch {
    // 空画布 / 引擎未就绪 / SVGMatrix 拒绝非有限值：保持现状，绝不抛出
  }
}

/** 绝对倍率缩放；`'fit-viewport'` 转交 `fitViewport`（居中口径只有一处） */
export function safeZoom(canvas: EngineCanvas | undefined, level: number | 'fit-viewport'): void {
  if (!canvas) return
  if (level === 'fit-viewport') {
    fitViewport(canvas)
    return
  }
  try {
    const scale = canvas.zoom(level)
    if (!Number.isFinite(scale) || scale <= 0) {
      canvas.zoom(1)
    }
  } catch {
    // 空画布 / 引擎未就绪 / SVGMatrix 拒绝非有限值：保持现状，绝不抛出
  }
}

/**
 * 相对步进缩放（放大 / 缩小按钮）。
 *
 * `canvas.zoom(n)` 的 n 是**绝对倍率**：传 ±1 会把画布设成 -100% / 100%，
 * 只有 `zoomScroll.stepZoom(±1)` 才是「在当前倍率上前进 / 后退一档」。
 */
export function safeStepZoom(zoomScroll: EngineZoomScroll | undefined, delta: number): void {
  if (!zoomScroll) return
  try {
    zoomScroll.stepZoom(delta)
  } catch {
    // 引擎未就绪 / 画布已销毁：保持现状，缩放失败不得打断阅读
  }
}

/**
 * 视口尺寸变化的自动跟随（查看态「图形贴在左上角 / 偏左」的根因修复）。
 *
 * 为什么 ready 之后还要再适配：ready 那一刻容器的尺寸**不等于**最终尺寸——
 * 查看态常见两种时序：
 * 1. 容器在 ready 时还是 0×0（页签 / 面板刚显示，或布局尚未算完），`fitViewport`
 *    算不出参考点，引擎把 viewbox 归零 → 图形贴左上角；
 * 2. ready 之后布局才收窄画布（右侧大纲栏展开、工具栏换行），此时按旧宽度居中的
 *    结果就偏了（实测查看态偏 110px）。
 * 两种都不是「适配逻辑错」，而是「适配发生在一个还没定型的视口上」。
 *
 * 策略：容器尺寸一变就重新适配，**直到用户自己缩放 / 平移过**——之后尊重用户的
 * 视角，只由「适应画布」按钮显式恢复。
 *
 * 适配函数由宿主传入（`fitViewport` 需要引擎 `canvas`，本模块不持有引擎实例）；
 * `fitViewport` 内部会先 `canvas.resized()` 失效引擎缓存的视口尺寸，否则重新适配
 * 也会按旧尺寸算中心。
 * 老环境 / jsdom 没有 `ResizeObserver` 时退化为「下一帧补一次」，不做持续跟随。
 */
export function watchViewport(container: HTMLElement | null, fit: () => void): () => void {
  if (!container) return () => {}
  let userAdjusted = false
  const markAdjusted = () => {
    userAdjusted = true
  }
  // 用户一旦缩放（滚轮）或按下（拖画布 / 拖元素 / 点调色板），后续尺寸变化不再抢视角
  container.addEventListener('wheel', markAdjusted, { passive: true })
  container.addEventListener('pointerdown', markAdjusted)

  let disconnect: () => void
  if (typeof ResizeObserver === 'undefined') {
    const timer = setTimeout(fit, 0)
    disconnect = () => clearTimeout(timer)
  } else {
    const observer = new ResizeObserver(() => {
      if (userAdjusted) return
      fit()
    })
    observer.observe(container)
    disconnect = () => observer.disconnect()
  }

  return () => {
    disconnect()
    container.removeEventListener('wheel', markAdjusted)
    container.removeEventListener('pointerdown', markAdjusted)
  }
}
