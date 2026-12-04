/** 微信 OAuth 回跳场景标记（需求 0217 C3 / C4）.
 *
 * 微信授权是整页跳转，URL query 只保证回传 code/state，不保证保留业务参数；
 * `sessionStorage` 同源跨整页跳转必然保留，且关闭标签页即失效，适合记「这次扫码
 * 是登录还是绑定」。回调页读取后立即清除，避免影响下一次扫码。
 */

export type WechatScene = 'login' | 'bind'

const SCENE_KEY = 'cndb_wechat_scene'

/** 发起授权前记录场景。sessionStorage 不可用时静默降级为回调页默认 login。 */
export function setWechatScene(scene: WechatScene): void {
  try { sessionStorage.setItem(SCENE_KEY, scene) } catch { /* 隐私模式禁用存储：回调页默认 login */ }
}

/** 回调页读取并清除场景；缺失或非法值一律回落 login（主流程优先，C4）。 */
export function takeWechatScene(): WechatScene {
  try {
    const value = sessionStorage.getItem(SCENE_KEY)
    sessionStorage.removeItem(SCENE_KEY)
    return value === 'bind' ? 'bind' : 'login'
  } catch {
    return 'login'
  }
}
