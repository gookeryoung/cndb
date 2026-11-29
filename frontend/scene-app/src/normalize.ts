/**
 * 把引擎输出**归一化为本项目的场景 schema**（ADR 0203 D1 / C4）。
 *
 * 为什么必须在子应用这一侧做：`serializeAsJSON` 输出的 `version` 是**引擎的文件格式版本**
 * （Excalidraw 0.18 为 `VERSIONS.excalidraw = 2`），而我们内部的 `document_versions.content`
 * schema 只认 `version: 1`。若原样回传，服务端 `validate_scene` 会以
 * `scene_version_unsupported` 拒绝保存 —— 用户看到的是「改了半天存不上」。
 *
 * 归一化口径与后端导入转换器 `services/scene/importers.py::normalize_scene_payload` 一致：
 * - `version` 固定为内部 schema 版本 1，来源版本另存 `source_version`（校验不读取）；
 * - `appState` 只保留查看态需要的 `viewBackgroundColor`：引擎私有状态（选中项、
 *   当前工具、滚动位置…）随引擎版本变化，不该成为我们的数据契约；
 * - `files` 暂不落库（图片嵌入属独立需求，见 ADR 0203 不做清单），显式丢弃而不是
 *   让它在下次加载时变成"半张图"。
 */
import { SCENE_SCHEMA_VERSION } from './protocol'

/** 内部 schema 只保留这些 appState 字段（与后端 validate / 只读渲染器读取的字段一致） */
const APP_STATE_KEYS = ['viewBackgroundColor'] as const

export interface NormalizedScene {
  type: 'excalidraw'
  version: number
  source: string
  elements: unknown[]
  appState: Record<string, unknown>
  source_version?: number
}

/** 把引擎序列化结果归一化成内部 schema（纯函数，可单测） */
export function normalizeScene(serialized: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(serialized)
  } catch {
    // 引擎给出不可解析内容属异常态：原样回传，由服务端校验给出明确错误码
    return serialized
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return serialized

  const raw = parsed as {
    version?: unknown
    elements?: unknown
    appState?: Record<string, unknown>
    files?: unknown
  }
  const appState: Record<string, unknown> = {}
  for (const key of APP_STATE_KEYS) {
    const value = raw.appState?.[key]
    if (typeof value === 'string' && value.trim()) appState[key] = value
  }
  if (!appState.viewBackgroundColor) appState.viewBackgroundColor = '#ffffff'

  const normalized: NormalizedScene = {
    type: 'excalidraw',
    version: SCENE_SCHEMA_VERSION,
    source: 'cndb:scene-app',
    elements: Array.isArray(raw.elements) ? raw.elements : [],
    appState: appState as NormalizedScene['appState'],
  }
  if (typeof raw.version === 'number' && raw.version !== SCENE_SCHEMA_VERSION) {
    normalized.source_version = raw.version
  }
  return JSON.stringify(normalized)
}
