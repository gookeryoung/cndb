/**
 * 场景（白板）正文的类型与解析（ADR 0203 P2a）。
 *
 * 与后端 `documents/services/scene/{limits,validate}.py` **同口径镜像**：
 * 常量值、错误码、遍历顺序全部对齐，前端校验只做即时提示（权威在服务端，D4）。
 *
 * 本模块是纯逻辑（不碰 DOM / 不引引擎），因此可进 `pure-tests` 清单。
 */

/** 场景 schema 版本白名单（与后端 SUPPORTED_SCENE_VERSIONS 对齐） */
export const SUPPORTED_SCENE_VERSIONS = [1] as const
export const SCENE_VERSION = 1

/** 上限（与后端 limits.py 逐条对齐） */
export const MAX_SCENE_BYTES = 2 * 1024 * 1024
export const MAX_SCENE_ELEMENTS = 2000
export const MAX_TEXT_ELEMENT_CHARS = 20_000
export const MAX_PREVIEW_SVG_BYTES = 256 * 1024

/** 错误码（与后端 validate.py 的 ERROR_* 同名） */
export type SceneErrorCode =
  | 'json_invalid'
  | 'version_unsupported'
  | 'elements_invalid'
  | 'too_many_elements'
  | 'text_too_long'
  | 'too_large'

const ERROR_TEXT: Record<SceneErrorCode, string> = {
  json_invalid: '场景正文不是合法的 JSON 对象',
  version_unsupported: `场景版本不受支持（仅支持 ${SUPPORTED_SCENE_VERSIONS.join(', ')}）`,
  elements_invalid: '场景 elements 必须是对象数组',
  too_many_elements: `场景元素数超过上限（${MAX_SCENE_ELEMENTS}）`,
  text_too_long: `单个文本卡片超过 ${MAX_TEXT_ELEMENT_CHARS} 字符`,
  too_large: `场景体积超过上限（${MAX_SCENE_BYTES} 字节）`,
}

export function sceneErrorText(code: SceneErrorCode): string {
  return ERROR_TEXT[code] ?? code
}

/** 场景元素：只声明本模块实际用到的字段，其余原样保留 */
export interface SceneElement {
  id?: string
  type?: string
  x?: number
  y?: number
  width?: number
  height?: number
  angle?: number
  text?: string
  strokeColor?: string
  backgroundColor?: string
  strokeWidth?: number
  opacity?: number
  points?: number[][]
  startBinding?: { elementId?: string } | null
  endBinding?: { elementId?: string } | null
  children?: SceneElement[]
  fileId?: string
  [key: string]: unknown
}

/** 场景应用状态：只取渲染需要的视口字段 */
export interface SceneAppState {
  viewBackgroundColor?: string
  scrollX?: number
  scrollY?: number
  zoom?: { value: number } | number
  [key: string]: unknown
}

/** 白板内嵌图片（`files[fileId]`，图片元素只带 fileId） */
export interface SceneFile {
  id?: string
  mimeType?: string
  dataURL?: string
  created?: number
}

export interface ScenePayload {
  type?: string
  version?: number
  elements?: SceneElement[]
  appState?: SceneAppState
  files?: Record<string, SceneFile>
  [key: string]: unknown
}

export type SceneParseResult =
  | { ok: true; payload: ScenePayload; elements: SceneElement[] }
  | { ok: false; code: SceneErrorCode }

/** 递归展开元素（容器的 children 可能嵌套，与后端 iter_elements 同序） */
export function* iterSceneElements(elements: unknown): Generator<SceneElement> {
  if (!Array.isArray(elements)) return
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    yield element as SceneElement
    yield* iterSceneElements((element as SceneElement).children)
  }
}

/** 字节长度（UTF-8）：与后端 `len(raw.encode("utf-8"))` 同口径 */
export function sceneUtf8Size(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  // 兜底：逐码点估算（Chrome 81 有 TextEncoder，这里只为极端环境不抛错）
  let bytes = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

/** 校验顺序与后端一致：体积 → JSON → version → elements → 单元素 */
export function parseScene(content: string): SceneParseResult {
  const raw = content ?? ''
  if (sceneUtf8Size(raw) > MAX_SCENE_BYTES) return { ok: false, code: 'too_large' }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, code: 'json_invalid' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'json_invalid' }
  }

  const payload = parsed as ScenePayload
  const version = payload.version
  if (typeof version !== 'number' || !SUPPORTED_SCENE_VERSIONS.includes(version as 1)) {
    return { ok: false, code: 'version_unsupported' }
  }

  const rawElements = payload.elements
  if (rawElements !== undefined && rawElements !== null && !Array.isArray(rawElements)) {
    return { ok: false, code: 'elements_invalid' }
  }

  const elements = [...iterSceneElements(rawElements ?? [])]
  if (elements.length > MAX_SCENE_ELEMENTS) return { ok: false, code: 'too_many_elements' }

  for (const element of elements) {
    if (element.type !== 'text') continue
    if (String(element.text ?? '').length > MAX_TEXT_ELEMENT_CHARS) return { ok: false, code: 'text_too_long' }
  }

  return { ok: true, payload, elements }
}

/** 场景里的文本卡片（检索 / 摘要用；与后端 scene_index_text 同口径） */
export function sceneIndexText(content: string): string {
  const result = parseScene(content)
  if (!result.ok) return ''
  return result.elements
    .filter(element => element.type === 'text')
    .map(element => String(element.text ?? '').trim())
    .filter(Boolean)
    .join('\n')
}
