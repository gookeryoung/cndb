/** 预览偏好 store 单测（需求 0194 C1 / C3）：默认开、可关、持久化、订阅生效 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPreviewPrefs,
  JITTER_KEY,
  LOD_KEY,
  resetPreviewPrefsForTest,
  setPreviewPrefs,
} from './designPreviewPrefs'

describe('designPreviewPrefs', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPreviewPrefsForTest()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetPreviewPrefsForTest()
  })

  it('缺省两项都开（快速档 + 微偏移）', () => {
    expect(getPreviewPrefs()).toEqual({ lod: true, jitter: true })
  })

  it('关闭 LOD 后写入 localStorage，重读仍为关', () => {
    setPreviewPrefs({ lod: false })
    expect(window.localStorage.getItem(LOD_KEY)).toBe('0')
    resetPreviewPrefsForTest()
    expect(getPreviewPrefs().lod).toBe(false)
  })

  it('关闭微偏移独立生效（互不影响）', () => {
    setPreviewPrefs({ jitter: false })
    expect(getPreviewPrefs()).toEqual({ lod: true, jitter: false })
    expect(window.localStorage.getItem(JITTER_KEY)).toBe('0')
  })

  it('值未变化时不写存储（避免无意义 IO）', () => {
    const spy = vi.spyOn(window.localStorage, 'setItem')
    setPreviewPrefs({ lod: true, jitter: true })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('快照引用稳定：未变更时返回同一对象（useSyncExternalStore 要求）', () => {
    const first = getPreviewPrefs()
    expect(getPreviewPrefs()).toBe(first)
    setPreviewPrefs({ lod: false })
    expect(getPreviewPrefs()).not.toBe(first)
  })

  it('存储写失败（隐私模式）时本次会话仍生效', () => {
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded')
    })
    expect(() => setPreviewPrefs({ jitter: false })).not.toThrow()
    expect(getPreviewPrefs().jitter).toBe(false)
    spy.mockRestore()
  })
})
