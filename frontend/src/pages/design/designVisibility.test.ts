/** 显隐状态 store 单测（需求 0193 C1 / C3 / C4）：单一来源、按设计隔离、清空恢复 */

import { afterEach, describe, expect, it } from 'vitest'
import {
  ancestorKeys, applyVisibilityChange, clearHiddenKeys, getHiddenKeys, isDescendantKey,
  minimizeHiddenKeys, setHiddenKeys, setKeysHidden, subscribeHiddenKeys, toggleHiddenKey,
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

describe('applyVisibilityChange：最小 key 集与勾选切换（需求 0193 修复）', () => {
  it('取消勾选父级：只记父级，并丢掉已被覆盖的后代 key', () => {
    // 先有子件隐藏，再取消父级 → 后代被祖先覆盖，集合收敛为单个父级 key
    applyVisibilityChange(30, 'design-30-0-0', true)
    applyVisibilityChange(30, 'design-30-0', true)
    expect([...getHiddenKeys(30)]).toEqual(['design-30-0'])
    clearHiddenKeys(30)
  })

  it('单独勾回子件：撤销其祖先的隐藏（否则「子件可见 + 父级隐藏」自相矛盾）', () => {
    applyVisibilityChange(31, 'design-31-0', true)
    // 勾上 chassis：父级 rover 的隐藏必须一起撤销
    applyVisibilityChange(31, 'design-31-0-0', false)
    expect(getHiddenKeys(31).size).toBe(0)
    clearHiddenKeys(31)
  })

  it('取消再勾选同一节点：往返后回到全显示', () => {
    applyVisibilityChange(32, 'design-32-0-0-0', true)
    expect(getHiddenKeys(32).has('design-32-0-0-0')).toBe(true)
    applyVisibilityChange(32, 'design-32-0-0-0', false)
    expect(getHiddenKeys(32).size).toBe(0)
  })

  // 需求 0193 P4：checkStrictly 下 antd 对**半选**节点回送的永远是 checked=true
  // （不会送 false），所以「勾选」必须能一次把整棵子树的隐藏清掉，否则
  // 「取消勾选子件 → 再勾父节点」= 空操作，视口里那部分零件永远回不来。
  it('半选父节点勾选：清掉子树里被单独取消勾选的后代 key', () => {
    applyVisibilityChange(35, 'design-35-0-1', true) // 先隐藏一个子件 → 父级半选
    applyVisibilityChange(35, 'design-35-0', false) // 再点父级（antd 送 checked=true）
    expect(getHiddenKeys(35).size).toBe(0)
    clearHiddenKeys(35)
  })

  it('半选父节点勾选：只清自己子树，兄弟子树不受影响', () => {
    applyVisibilityChange(36, 'design-36-0-1', true)
    applyVisibilityChange(36, 'design-36-1-0', true)
    applyVisibilityChange(36, 'design-36-0', false)
    expect([...getHiddenKeys(36)]).toEqual(['design-36-1-0'])
    clearHiddenKeys(36)
  })

  it('半选父节点勾选：同时撤销祖先隐藏（勾父级 = 整条链可见）', () => {
    applyVisibilityChange(37, 'design-37-0-0-1', true)
    applyVisibilityChange(37, 'design-37-0', true) // 取消更上层 → 收敛为 design-37-0
    expect([...getHiddenKeys(37)]).toEqual(['design-37-0'])
    applyVisibilityChange(37, 'design-37-0-0', false)
    expect(getHiddenKeys(37).size).toBe(0)
    clearHiddenKeys(37)
  })

  // 需求 0193 P5：勾选**只作用于被点的那个节点及其子树**，不得波及兄弟。
  // 旧实现勾选时直接删掉祖先 key，而祖先 key 的语义是「整棵子树隐藏」，
  // 一删就等于把目标项的**所有兄弟**也一并点亮——用户看到的是「勾选某一项，
  // 它后面所有项都跟着变了」。修法：撤销祖先时把它换成其余子节点（兄弟下沉）。
  describe('兄弟下沉：勾选不波及兄弟（P5）', () => {
    /** rover → [chassis, sphere]，chassis → [box, cyl] */
    const CHILDREN: Record<string, string[]> = {
      'design-40': ['design-40-0'],
      'design-40-0': ['design-40-0-0', 'design-40-0-1'],
      'design-40-0-0': ['design-40-0-0-0', 'design-40-0-0-1'],
    }
    const childKeysOf = (key: string) => CHILDREN[key] ?? []

    it('取消父级后勾回子件：兄弟仍然隐藏（不再被一并点亮）', () => {
      applyVisibilityChange(40, 'design-40-0', true, childKeysOf) // 取消 rover
      applyVisibilityChange(40, 'design-40-0-0', false, childKeysOf) // 只勾 chassis
      // chassis 可见；rover 的另一个子项 sphere 必须仍然隐藏
      expect([...getHiddenKeys(40)]).toEqual(['design-40-0-1'])
      clearHiddenKeys(40)
    })

    it('多层祖先逐级下沉：只点亮目标这一支', () => {
      // design-40 取消 → 只留 design-40（整份设计）
      applyVisibilityChange(40, 'design-40', true, childKeysOf)
      expect([...getHiddenKeys(40)]).toEqual(['design-40'])
      // 勾回 box（rover → chassis → box）：沿路径的兄弟（sphere、cyl）必须保持隐藏
      applyVisibilityChange(40, 'design-40-0-0-0', false, childKeysOf)
      expect([...getHiddenKeys(40)].sort()).toEqual(['design-40-0-0-1', 'design-40-0-1'])
      clearHiddenKeys(40)
    })

    it('没有兄弟时下沉不产生多余 key（勾回后祖先被完全撤销）', () => {
      // design-41-0 是 design-41 的唯一子项
      const only: Record<string, string[]> = {
        'design-41': ['design-41-0'],
        'design-41-0': ['design-41-0-0'],
      }
      applyVisibilityChange(41, 'design-41-0', true, key => only[key] ?? [])
      applyVisibilityChange(41, 'design-41-0-0', false, key => only[key] ?? [])
      expect(getHiddenKeys(41).size).toBe(0)
      clearHiddenKeys(41)
    })

    it('缺 childKeysOf 时退化为整体撤销祖先（不抛错）', () => {
      applyVisibilityChange(42, 'design-42-0', true)
      applyVisibilityChange(42, 'design-42-0-0', false)
      expect(getHiddenKeys(42).size).toBe(0)
      clearHiddenKeys(42)
    })
  })

  it('设计根节点可取消勾选（隐藏整份设计）', () => {
    applyVisibilityChange(33, 'design-33', true)
    expect([...getHiddenKeys(33)]).toEqual(['design-33'])
    applyVisibilityChange(33, 'design-33', false)
    expect(getHiddenKeys(33).size).toBe(0)
  })

  it('无实际变化时不 emit（避免无谓的视口重建）', () => {
    applyVisibilityChange(34, 'design-34-0', true)
    let emits = 0
    const unsubscribe = subscribeHiddenKeys(34, () => { emits += 1 })
    applyVisibilityChange(34, 'design-34-0', true)
    applyVisibilityChange(34, 'design-34-9', false)
    expect(emits).toBe(0)
    unsubscribe()
    clearHiddenKeys(34)
  })

  it('祖先 / 后代判定按 - 分段：同级编号不被当成父子（1 与 10）', () => {
    // design-1-10 与 design-1-1 是同一父下的第 1 / 第 10 个兄弟，不是父子
    expect(isDescendantKey('design-1-10', 'design-1-1')).toBe(false)
    expect(isDescendantKey('design-1-1', 'design-1-10')).toBe(false)
    // 真后代：编号段确实多一段
    expect(isDescendantKey('design-1-1-2', 'design-1-1')).toBe(true)
    expect(ancestorKeys('design-1-2-3')).toEqual(['design-1-2', 'design-1'])
    // 两段即设计根，无更高祖先
    expect(ancestorKeys('design-1')).toEqual([])
  })
})

describe('minimizeHiddenKeys：读侧归约（历史冗余 key 防御）', () => {
  it('祖先与后代同时存在时只保留祖先', () => {
    expect([...minimizeHiddenKeys(
      new Set(['design-2-0', 'design-2-0-0', 'design-2-0-0-0', 'design-2-1']),
    )].sort()).toEqual(['design-2-0', 'design-2-1'])
  })

  it('无祖先-后代关系时原样保留', () => {
    expect([...minimizeHiddenKeys(new Set(['design-2-0-0', 'design-2-1']))].sort())
      .toEqual(['design-2-0-0', 'design-2-1'])
  })

  it('空集合 / 单元素', () => {
    expect(minimizeHiddenKeys(new Set()).size).toBe(0)
    expect([...minimizeHiddenKeys(new Set(['design-2']))]).toEqual(['design-2'])
  })
})
