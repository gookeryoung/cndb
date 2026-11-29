/** 显隐状态 store 单测（需求 0193 C1 / C3 / C4）：单一来源、按设计隔离、清空恢复 */

import { afterEach, describe, expect, it } from 'vitest'
import {
  clearHiddenKeys, getHiddenKeys, setHiddenKeys, setKeysHidden, subscribeHiddenKeys,
  toggleHiddenKey,
} from './designVisibility'

/** 测试期建立的订阅，用例结束统一退订（store 是模块级单例） */
const cleanup: Array<() => void> = []
afterEach(() => {
  while (cleanup.length > 0) cleanup.pop()!()
})

describe('designVisibility store', () => {
  it('无记录 = 全勾（空集合）', () => {
    expect(getHiddenKeys(99).size).toBe(0)
  })

  it('toggleHiddenKey：取消勾选加入、重新勾选移出', () => {
    toggleHiddenKey(1, 'design-1-0', true)
    expect(getHiddenKeys(1).has('design-1-0')).toBe(true)
    toggleHiddenKey(1, 'design-1-0', false)
    expect(getHiddenKeys(1).has('design-1-0')).toBe(false)
    clearHiddenKeys(1)
  })

  it('按设计 id 隔离（C3：侧栏树与视口共用同一 store，不串产品）', () => {
    toggleHiddenKey(2, 'design-2-0', true)
    expect(getHiddenKeys(2).has('design-2-0')).toBe(true)
    expect(getHiddenKeys(3).size).toBe(0)
    clearHiddenKeys(2)
  })

  it('setHiddenKeys 传空集合 = 全部显示（C4），记录整体删除', () => {
    toggleHiddenKey(4, 'a', true)
    setHiddenKeys(4, new Set(['b']))
    expect(getHiddenKeys(4).has('b')).toBe(true)
    setHiddenKeys(4, new Set())
    expect(getHiddenKeys(4).size).toBe(0)
  })

  it('clearHiddenKeys 清空指定设计（C4「全部显示」）', () => {
    toggleHiddenKey(5, 'a', true)
    toggleHiddenKey(5, 'b', true)
    clearHiddenKeys(5)
    expect(getHiddenKeys(5).size).toBe(0)
  })

  describe('setKeysHidden：批量只 emit 一次（需求 0193 卡死修复）', () => {
    /** 监听某设计的变更次数 */
    function countEmits(designId: number): () => number {
      let count = 0
      const unsubscribe = subscribeHiddenKeys(designId, () => { count += 1 })
      cleanup.push(unsubscribe)
      return () => count
    }

    it('级联 100 个 key 只通知一次（旧实现会通知 100 次触发 100 次场景重建）', () => {
      const keys = Array.from({ length: 100 }, (_, i) => `design-7-${i}`)
      const emits = countEmits(7)
      setKeysHidden(7, keys, true)
      expect(emits()).toBe(1)
      expect(getHiddenKeys(7).size).toBe(100)
      // 再全部恢复：同样只通知一次
      setKeysHidden(7, keys, false)
      expect(emits()).toBe(2)
      expect(getHiddenKeys(7).size).toBe(0)
      clearHiddenKeys(7)
    })

    it('幂等：目标态已达成时不通知（避免无谓重建）', () => {
      setKeysHidden(8, ['a', 'b'], true)
      const emits = countEmits(8)
      setKeysHidden(8, ['a', 'b'], true)
      expect(emits()).toBe(0)
      setKeysHidden(8, ['未隐藏的'], false)
      expect(emits()).toBe(0)
      clearHiddenKeys(8)
    })

    it('部分重复 / 部分新增混合：按最终集合提交', () => {
      setKeysHidden(9, ['a'], true)
      setKeysHidden(9, ['a', 'b', 'c'], true)
      expect([...getHiddenKeys(9)].sort()).toEqual(['a', 'b', 'c'])
      clearHiddenKeys(9)
    })
  })
})
