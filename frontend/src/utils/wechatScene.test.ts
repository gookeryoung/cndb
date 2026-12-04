/** 微信回跳场景标记单测（需求 0217 C4）. */

import { beforeEach, describe, expect, it } from 'vitest'
import { setWechatScene, takeWechatScene } from './wechatScene'

describe('wechatScene', () => {
  beforeEach(() => sessionStorage.clear())

  it('bind 写入后可读出 bind', () => {
    setWechatScene('bind')
    expect(takeWechatScene()).toBe('bind')
  })

  it('读取后立即清除，不影响下一次扫码', () => {
    setWechatScene('bind')
    expect(takeWechatScene()).toBe('bind')
    expect(takeWechatScene()).toBe('login')
  })

  it('缺失或非法值回落 login（默认主流程）', () => {
    expect(takeWechatScene()).toBe('login')
    sessionStorage.setItem('cndb_wechat_scene', 'garbage')
    expect(takeWechatScene()).toBe('login')
  })
})
