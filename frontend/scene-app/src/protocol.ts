/**
 * 宿主 ↔ 子应用的消息协议（ADR 0203 P2b / D7）。
 *
 * 单一来源：两端都 import 本文件的类型与常量，避免「改了一边忘了另一边」。
 * 因为子应用在 `sandbox="allow-scripts"`（无 `allow-same-origin`）下运行，
 * 其 `location.origin` 是字符串 `"null"`，**无法**用 origin 判定对端，
 * 所以校验一律落在 `event.source === window.parent` / `event.source === iframe.contentWindow`。
 */

/**
 * 内部场景 schema 版本（与后端 `services/scene/limits.py::SCENE_VERSION` 对齐）。
 *
 * 注意与**引擎文件格式版本**区分：`serializeAsJSON` 输出的是引擎自己的
 * `VERSIONS.excalidraw`（0.18 为 2），回传前必须归一化为本值，否则服务端
 * `validate_scene` 会以 `scene_version_unsupported` 拒绝保存（见 `normalize.ts`）。
 */
export const SCENE_SCHEMA_VERSION = 1

/** 子应用 → 宿主的消息 */
export type SceneToHostMessage =
  | { type: 'ready' }
  | { type: 'dirty'; dirty: boolean }
  /** 保存时宿主索取最新正文的应答 */
  | { type: 'flush-result'; requestId: string; scene: string }
  /** 引擎自身失败（渲染 / 加载）：宿主决定提示文案 */
  | { type: 'error'; message: string }

/** 宿主 → 子应用的消息 */
export type HostToSceneMessage =
  | { type: 'init'; scene: string; readOnly: boolean; theme?: 'light' | 'dark' }
  /** 宿主保存前索取最新正文（requestId 用于配对 flush-result） */
  | { type: 'flush'; requestId: string }
  /** 宿主撤销未保存改动：重新载入给定正文 */
  | { type: 'reload'; scene: string }
  /** 宿主切换明暗主题：子应用同步引擎与顶栏，不必重载画面 */
  | { type: 'theme'; theme: 'light' | 'dark' }
  /** 宿主已把当前画布落库：引擎据此把「脏」基线上移，后续改动才重新算脏 */
  | { type: 'synced' }

export function isHostToSceneMessage(value: unknown): value is HostToSceneMessage {
  if (!value || typeof value !== 'object') return false
  const type = (value as { type?: unknown }).type
  return type === 'init' || type === 'flush' || type === 'reload' || type === 'synced' || type === 'theme'
}

/** 消息来源是否为本窗口的父窗口（沙箱内唯一的可信对端判据） */
export function isFromParent(event: MessageEvent, parent: Window | null): boolean {
  return parent !== null && event.source === parent
}
