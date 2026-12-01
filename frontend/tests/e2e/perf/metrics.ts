/** 性能用例共用的 LCP / 资源指标采集（ADR 0116 C1 / C10）.
 *
 * 为什么必须只有这一份实现：`journeys.spec.ts` 与 `grid-lcp.spec.ts` 测的是**同一个**
 * 「冷启动进表」旅程。此前各写一套，两套的观测窗口不一致——
 * `journeys` 在 document 起点用 `addInitScript` 注册观察器、收集到「双 rAF + 200ms」；
 * `grid-lcp` 在页面就绪后**才**建观察器、再多等 200ms。由于全程无用户输入，
 * LCP 窗口始终开着，晚到的更大元素会持续进入候选，于是同一页面
 * `journeys` 读到 668~680ms、`grid-lcp` 读到 1108~1260ms（2026-12-01 实测），
 * 两条用例对同一份基线得出相反结论。
 *
 * 口径：**在 document 起点注册、在「就绪信号 + 双 rAF + 200ms」这一个固定时刻读一次**。
 * 不要在不同用例里各调一次等待时长——LCP 在无输入时不会自行收敛，任何
 * 「再多等一会儿」都会把更晚的候选算进来，让读数变成等待时长的函数。
 */

import type { Page } from "@playwright/test"

/** 采集到的指标（`journeys.spec.ts` 的 JourneyMetrics 是其超集） */
export interface CoreMetrics {
  lcp: number
  fcp: number
  ttfb: number
  longTaskMax: number
  longTaskCount: number
  eventMax: number
  eventCount: number
  jsBytes: number
  cssBytes: number
  fontBytes: number
  totalBytes: number
}

/** 页面初始化时注册观测器：LCP / longtask / event timing（buffered 覆盖早期条目） */
export async function installObservers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __perfLcp: number
      __perfLongTasks: Array<{ d: number; t: number }>
      __perfEvents: Array<{ d: number; t: number }>
    }
    w.__perfLcp = 0
    w.__perfLongTasks = []
    w.__perfEvents = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.startTime > w.__perfLcp) w.__perfLcp = entry.startTime
      }
    }).observe({ type: "largest-contentful-paint", buffered: true })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        w.__perfLongTasks.push({ d: entry.duration, t: entry.startTime })
      }
    }).observe({ type: "longtask", buffered: true })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        w.__perfEvents.push({ d: entry.duration, t: entry.startTime })
      }
    }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit)
  })
}

/**
 * 等异步数据驱动的绘制落定后收集指标（双 rAF + 200ms）。
 *
 * 这个等待时长是**测量口径的一部分**，改它必须同时重采基线；
 * 且所有用例必须走同一个函数（见文件头）。
 */
export async function collectMetrics(page: Page): Promise<CoreMetrics> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200))),
      ),
  )
  return page.evaluate(() => {
    const w = window as unknown as {
      __perfLcp: number
      __perfLongTasks: Array<{ d: number }>
      __perfEvents: Array<{ d: number }>
    }
    const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[]
    const fcpEntry = performance.getEntriesByName("first-contentful-paint").at(-1)
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[]
    const sum = (pattern: RegExp) =>
      resources
        .filter((entry) => pattern.test(entry.name))
        .reduce((total, entry) => total + (entry.transferSize || 0), 0)
    return {
      lcp: Math.round(w.__perfLcp || 0),
      fcp: fcpEntry ? Math.round(fcpEntry.startTime) : 0,
      ttfb: nav ? Math.round(nav.responseStart) : 0,
      longTaskMax: Math.round(Math.max(0, ...w.__perfLongTasks.map((item) => item.d))),
      longTaskCount: w.__perfLongTasks.length,
      eventMax: Math.round(Math.max(0, ...w.__perfEvents.map((item) => item.d))),
      eventCount: w.__perfEvents.length,
      jsBytes: sum(/\.js(\?|$)/),
      cssBytes: sum(/\.css(\?|$)/),
      fontBytes: sum(/\.woff2(\?|$)/),
      totalBytes: resources.reduce((total, entry) => total + (entry.transferSize || 0), 0),
    }
  })
}

/** 进表页的导航计时摘要，仅用于失败信息（区分「后端慢」与「前端渲染慢」） */
export async function navigationTiming(page: Page): Promise<string> {
  const detail = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[]
    const fcpEntry = performance.getEntriesByName("first-contentful-paint").at(-1)
    return JSON.stringify({
      ttfb: Math.round(nav.responseStart),
      fcp: fcpEntry ? Math.round(fcpEntry.startTime) : null,
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
    })
  })
  return detail
}
