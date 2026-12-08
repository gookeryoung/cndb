/**
 * 流程图引擎中文词表：可拖拽元素的中文说明 tooltip.
 *
 * 三件事必须钉住：
 * 1. 18.33 调色板的每条 `title` 都有中文——引擎升级新增条目时这里先红，不会静默留英文；
 * 2. 未命中的字符串原样返回（部分翻译不能变成空白按钮）；
 * 3. `{name}` 占位符按引擎契约替换。
 */
import { describe, expect, it } from 'vitest'

import { BPMN_PALETTE_TITLES, BPMN_ZH, bpmnTranslateModule, customTranslate } from './bpmnI18n'

/** 至少含一个汉字，避免「翻译成英文还叫翻译」 */
const HAS_HAN = /[\u4e00-\u9fa5]/

describe('流程图调色板词表', () => {
  it('18.33 调色板的每条 title 都有中文说明', () => {
    for (const title of BPMN_PALETTE_TITLES) {
      const zh = BPMN_ZH[title]
      expect(zh, `缺少中文说明：${title}`).toBeTruthy()
      expect(zh, `中文说明不含汉字：${title}`).toMatch(HAS_HAN)
    }
  })

  it('每条中文说明都写清「能做什么」，而不是只翻译名词', () => {
    // 可拖拽元素统一以「拖到画布」说明动作；工具类给出使用方式
    for (const title of BPMN_PALETTE_TITLES) {
      const zh = BPMN_ZH[title] ?? ''
      expect(zh.length, `说明过短：${title}`).toBeGreaterThan(6)
      expect(zh, `说明未写清用法：${title}`).toMatch(/拖|按住|框选|点|拖出|圈/)
    }
  })

  it('customTranslate 命中词表返回中文，未命中原样返回英文', () => {
    expect(customTranslate('Create task')).toBe('任务：拖到画布创建活动节点')
    expect(customTranslate('Something new from a future engine')).toBe(
      'Something new from a future engine',
    )
  })

  it('customTranslate 按引擎契约替换 {name} 占位符', () => {
    expect(customTranslate('Create {type} task', { type: 'user' })).toBe('Create user task')
    expect(customTranslate('Create task', { type: 'user' })).toBe('任务：拖到画布创建活动节点')
  })

  it('模块声明可直接挂进 additionalModules（translate 用 value 覆盖引擎自带实现）', () => {
    expect(bpmnTranslateModule.translate[0]).toBe('value')
    expect(bpmnTranslateModule.translate[1]).toBe(customTranslate)
  })
})
