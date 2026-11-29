/** postcss 插件类型声明（工厂函数返回 postcss Plugin，遵循其插件约定） */
import type { Plugin } from 'postcss'

declare const sceneChrome81: {
  (): Plugin
  postcss: true
}
export default sceneChrome81
