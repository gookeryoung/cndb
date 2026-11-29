/** 预览偏好 store 单测（需求 0194 C1 / 0195 C2）：默认全精度、可开兜底、持久化 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPreviewPrefs,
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

  it('缺省为全精度（0195 D3：换内核后不再靠 LOD 换速度）', () => {
    expect(getPreviewPrefs()).toEqual({ lod: false })
  })

  it('打开兜底档后写入 localStorage，重读仍为开', () => {
    setPreviewPrefs({ lod: true })
    expect(window.localStorage.getItem(LOD_KEY)).toBe('1')
    resetPreviewPrefsForTest()
    expect(getPreviewPrefs().lod).toBe(true)
  })

  it('关闭后写回 0（可逆）', () => {
    setPreviewPrefs({ lod: true })
    setPreviewPrefs({ lod: false })
    expect(window.localStorage.getItem(LOD_KEY)).toBe('0')
    expect(getPreviewPrefs().lod).toBe(false)
  })

  it('值未变化时不写存储（避免无意义 IO）', () => {
    const spy = vi.spyOn(window.localStorage, 'setItem')
    setPreviewPrefs({ lod: false })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('快照引用稳定：未变更时返回同一对象（useSyncExternalStore 要求）', () => {
    const first = getPreviewPrefs()
    expect(getPreviewPrefs()).toBe(first)
    setPreviewPrefs({ lod: true })
    expect(getPreviewPrefs()).not.toBe(first)
  })

  it('存储写失败（隐私模式）时本次会话仍生效', () => {
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded')
    })
    expect(() => setPreviewPrefs({ lod: true })).not.toThrow()
    expect(getPreviewPrefs().lod).toBe(true)
    spy.mockRestore()
  })
})
