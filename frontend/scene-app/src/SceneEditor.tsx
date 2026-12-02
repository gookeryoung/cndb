/**
 * 引擎宿主组件（ADR 0203 P2b / D7）：把 Excalidraw 包在 `postMessage` 协议里。
 *
 * 职责只有三件，其余交给引擎与宿主：
 * 1. 收 `init` / `reload` → 把场景塞进引擎（只读时 `viewModeEnabled`）；
 * 2. 用户改动 → 回报 `dirty`（**不**每次都把整份 JSON 过信道，避免大场景抖动）；
 * 3. 收 `flush` → 此刻才 `serializeAsJSON` 取正文回给宿主。
 *
 * 刻意**不**在子应用做校验 / 权限 / 文案：服务端才是权威（D4），宿主负责提示。
 *
 * **`dirty` 必须是「相对最近一次载入 / 已落库正文」的净变化**：引擎挂载与程序化
 * `updateScene` 都会触发 `onChange`，直接上报会让宿主一打开白板就显示「未保存」
 * （2026-11-30 缺陷：保存按钮的可用性反过来又依赖这个脏标记）。因此用
 * `getSceneVersion` 记基线，只有版本真的变了才算脏。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Excalidraw, getSceneVersion, restoreElements, serializeAsJSON } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import '@excalidraw/excalidraw/index.css'
import './index.css'
import { isFromParent, isHostToSceneMessage, type SceneToHostMessage } from './protocol'
import { normalizeScene } from './normalize'

/** 背景色预设：白 / 浅灰 / 蓝灰 / 深色 / 透明（透明与场景底色同义） */
const BACKGROUND_PRESETS = [
  { value: '#ffffff', label: '白色' },
  { value: '#f8f9fa', label: '浅灰' },
  { value: '#f1f5f9', label: '蓝灰' },
  { value: '#1e1e1e', label: '深色' },
  { value: 'transparent', label: '透明' },
] as const

/** 场景 JSON 的最小可读形态；解析失败按空场景处理（宿主已负责提示坏正文） */
interface ParsedScene {
  elements: ExcalidrawElement[]
  background: string
  files: BinaryFiles
}

function parseScene(scene: string): ParsedScene {
  try {
    const parsed = JSON.parse(scene) as {
      elements?: ExcalidrawElement[]
      appState?: { viewBackgroundColor?: unknown }
      files?: BinaryFiles
    }
    const background = parsed.appState?.viewBackgroundColor
    const files = parsed.files
    // 模板 / 导入的正文可能缺 versionNonce / seed / isDeleted 等引擎字段：
    // 直接 updateScene 会出现「画布空白、元素不可拖动 / 命中」。用引擎的
    // restoreElements 补齐并修复绑定关系，再交给画布。
    const elements = Array.isArray(parsed.elements)
      ? restoreElements(parsed.elements as Parameters<typeof restoreElements>[0], null, {
          repairBindings: true,
          refreshDimensions: true,
        })
      : []
    return {
      elements,
      background: typeof background === 'string' ? background : '#ffffff',
      files: files && typeof files === 'object' && !Array.isArray(files) ? files : {},
    }
  } catch {
    return { elements: [], background: '#ffffff', files: {} }
  }
}

export default function SceneEditor() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const [readOnly, setReadOnly] = useState(false)
  const [hostTheme, setHostTheme] = useState<'light' | 'dark'>('light')
  const [themeMode, setThemeMode] = useState<'auto' | 'light' | 'dark'>('auto')
  const theme = themeMode === 'auto' ? hostTheme : themeMode
  const [background, setBackground] = useState('#ffffff')
  const [openMenu, setOpenMenu] = useState<'bg' | 'theme' | 'help' | null>(null)
  const [footerHost, setFooterHost] = useState<HTMLElement | null>(null)
  const colorInputRef = useRef<HTMLInputElement>(null)

  // 拦截 ? 快捷键：引擎原生帮助弹窗含未汉化条目 / 不可用操作，改为打开我们的精简中文帮助
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '?') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      setOpenMenu(current => (current === 'help' ? null : 'help'))
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  // 把自定义控制条挂进引擎右下角 footer（与自带帮助按钮同一 flex 行，天然对齐位置与基线）
  useEffect(() => {
    let raf = 0
    const find = () => {
      const host = document.querySelector('.layer-ui__wrapper__footer-right')
      if (host instanceof HTMLElement) setFooterHost(host)
      else raf = requestAnimationFrame(find)
    }
    find()
    return () => cancelAnimationFrame(raf)
  }, [])
  const [initialData, setInitialData] = useState<{ elements: ExcalidrawElement[]; appState: { viewBackgroundColor: string } } | null>(
    null,
  )
  /** 待应用的正文：`init` 可能早于引擎挂载（apiRef 为空），挂载后再补一次 */
  const pendingSceneRef = useRef<string | null>(null)
  const dirtyRef = useRef(false)
  /** 最近一次「已同步」的场景版本：用来区分用户改动与程序化载入（见文件头注释） */
  const syncedVersionRef = useRef(0)
  /** onChange 里要读只读态，用 ref 避免闭包读到挂载时的旧值 */
  const readOnlyRef = useRef(false)
  /** 收到 init 前引擎就绪时，用它暂存首帧正文 */
  const readySentRef = useRef(false)

  const post = useCallback((message: SceneToHostMessage) => {
    // 沙箱内目标 origin 不可知（自身是 "null"），故用 '*'；安全性由宿主侧 source 校验保证
    window.parent.postMessage(message, '*')
  }, [])

  const applyScene = useCallback((scene: string) => {
    const api = apiRef.current
    if (!api) {
      pendingSceneRef.current = scene
      return
    }
    const parsed = parseScene(scene)
    // 载入即视为已同步：**必须先上基线再 updateScene**。
    // updateScene 会触发 onChange，先更新就会把「刚打开白板」误报成用户改动。
    syncedVersionRef.current = getSceneVersion(parsed.elements)
    // 图片元素只有 fileId，必须先把 files 交给引擎，否则渲染成「裂图」
    const files = Object.values(parsed.files)
    if (files.length > 0) api.addFiles(files)
    setBackground(parsed.background)
    api.updateScene({ elements: parsed.elements, appState: { viewBackgroundColor: parsed.background } })
    pendingSceneRef.current = null
  }, [])

  const currentScene = useCallback((): string => {
    const api = apiRef.current
    if (!api) return pendingSceneRef.current ?? ''
    const elements = api.getSceneElements() as readonly ExcalidrawElement[]
    const appState = api.getAppState() as AppState
    const files = api.getFiles() as BinaryFiles
    // 引擎的文件格式 version（0.18 为 2）不能直接进我们的版本链：必须归一化，
    // 否则服务端校验会拒绝保存（用户表现为「改完存不上」，见 normalize.ts 注释）
    return normalizeScene(serializeAsJSON(elements, appState, files, 'local'))
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFromParent(event, window.parent)) return
      const data: unknown = event.data
      if (!isHostToSceneMessage(data)) return
      if (data.type === 'init') {
        dirtyRef.current = false
        readOnlyRef.current = data.readOnly
        setReadOnly(data.readOnly)
        setHostTheme(data.theme === 'dark' ? 'dark' : 'light')
        applyScene(data.scene)
        post({ type: 'dirty', dirty: false })
        return
      }
      if (data.type === 'reload') {
        dirtyRef.current = false
        applyScene(data.scene)
        post({ type: 'dirty', dirty: false })
        return
      }
      if (data.type === 'theme') {
        setHostTheme(data.theme)
        return
      }
      if (data.type === 'synced') {
        // 宿主已落库：以当前画布为新基线，不再算脏（否则保存完仍显示「未保存」）
        const api = apiRef.current
        if (api) syncedVersionRef.current = getSceneVersion(api.getSceneElements())
        dirtyRef.current = false
        post({ type: 'dirty', dirty: false })
        return
      }
      // flush：宿主保存前索取最新正文
      post({ type: 'flush-result', requestId: data.requestId, scene: currentScene() })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [applyScene, currentScene, post])

  const applyBackground = useCallback((color: string) => {
    setBackground(color)
    apiRef.current?.updateScene({ appState: { viewBackgroundColor: color } })
    // 背景色属于场景数据（currentScene 从 appState 读取）：没有元素变化，需手动标脏
    if (!readOnlyRef.current) {
      dirtyRef.current = true
      post({ type: 'dirty', dirty: true })
    }
  }, [post])

  return (
    <div className="cn-scene-engine" data-scene-theme={theme}>
      {footerHost &&
        createPortal(
          <div className="cn-scene-footer-actions" data-testid="scene-controls">
            <div className="cn-scene-fbtn-wrap">
              <button
                type="button"
                className="help-icon cn-scene-fbtn"
                title="背景"
                aria-label="背景"
                aria-expanded={openMenu === 'bg'}
                onClick={() => setOpenMenu(current => (current === 'bg' ? null : 'bg'))}
                data-testid="scene-bg-trigger"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-0.9 2-1.8 0-0.6-0.3-1-0.3-1.6 0-0.8 0.7-1.4 1.5-1.4H17a4 4 0 0 0 4-4c0-4.4-4-9.2-9-9.2Z" fill="currentColor" opacity="0.9" />
                  <circle cx="8" cy="10" r="1.4" fill="var(--island-bg-color)" />
                  <circle cx="12" cy="7.5" r="1.4" fill="var(--island-bg-color)" />
                  <circle cx="16" cy="10" r="1.4" fill="var(--island-bg-color)" />
                </svg>
              </button>
              {openMenu === 'bg' && (
                <div className="cn-scene-popover" role="dialog" aria-label="背景" data-testid="scene-bg-menu">
                  <div className="cn-scene-popover-title">背景</div>
                  <div className="cn-scene-swatches">
                    {BACKGROUND_PRESETS.map(preset => (
                      <button
                        key={preset.value}
                        type="button"
                        className={`cn-scene-swatch${background === preset.value ? ' is-active' : ''}`}
                        title={preset.label}
                        aria-label={preset.label}
                        style={{
                          background:
                            preset.value === 'transparent'
                              ? 'repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0/8px 8px'
                              : preset.value,
                        }}
                        onClick={() => {
                          applyBackground(preset.value)
                          setOpenMenu(null)
                        }}
                        data-testid={`scene-bg-${preset.value.replace('#', '')}`}
                      />
                    ))}
                    <label className="cn-scene-swatch cn-scene-swatch-custom" title="自定义">
                      自定义
                      <input
                        ref={colorInputRef}
                        type="color"
                        value={/^#[0-9a-f]{6}$/i.test(background) ? background : '#ffffff'}
                        onChange={e => applyBackground(e.target.value)}
                        data-testid="scene-bg-color"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
            <div className="cn-scene-fbtn-wrap">
              <button
                type="button"
                className="help-icon cn-scene-fbtn"
                title="主题"
                aria-label="主题"
                aria-expanded={openMenu === 'theme'}
                onClick={() => setOpenMenu(current => (current === 'theme' ? null : 'theme'))}
                data-testid="scene-theme-trigger"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <circle cx="12" cy="12" r="7" fill="currentColor" opacity="0.9" />
                  <path d="M12 5a7 7 0 0 1 0 14Z" fill="var(--island-bg-color)" />
                </svg>
              </button>
              {openMenu === 'theme' && (
                <div className="cn-scene-popover" role="dialog" aria-label="主题" data-testid="scene-theme-menu">
                  <div className="cn-scene-popover-title">主题</div>
                  {(['auto', 'light', 'dark'] as const).map(mode => (
                    <button
                      key={mode}
                      type="button"
                      className={`cn-scene-option${themeMode === mode ? ' is-active' : ''}`}
                      onClick={() => {
                        setThemeMode(mode)
                        setOpenMenu(null)
                      }}
                      data-testid={`scene-theme-${mode}`}
                    >
                      {mode === 'auto' ? '跟随页面' : mode === 'light' ? '浅色' : '深色'}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="cn-scene-fbtn-wrap">
              <button
                type="button"
                className="help-icon cn-scene-fbtn"
                title="帮助"
                aria-label="帮助"
                aria-expanded={openMenu === 'help'}
                onClick={() => setOpenMenu(current => (current === 'help' ? null : 'help'))}
                data-testid="scene-help-trigger"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
                  <path d="M9.6 9.2a2.6 2.6 0 1 1 3.6 2.4c-.8.5-1.2 1-1.2 1.9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <circle cx="12" cy="16.6" r="1.2" fill="currentColor" />
                </svg>
              </button>
              {openMenu === 'help' && (
                <div className="cn-scene-popover cn-scene-help-popover" role="dialog" aria-label="白板操作帮助" data-testid="scene-help-menu">
                  <div className="cn-scene-help-grid">
                    <section className="HelpDialog__island">
                      <h4>常用操作</h4>
                      <div className="HelpDialog__island-content">
                        {[
                          { label: '撤销', keys: ['Ctrl/⌘', 'Z'] },
                          { label: '重做', keys: ['Ctrl/⌘', 'Shift', 'Z'] },
                          { label: '删除选中元素', keys: ['Delete'] },
                          { label: '多选', keys: ['Shift', '点击 / 拖框'] },
                          { label: '全选', keys: ['Ctrl/⌘', 'A'] },
                          { label: '复制 / 粘贴', keys: ['Ctrl/⌘', 'C / V'] },
                        ].map(item => (
                          <div key={item.label} className="HelpDialog__shortcut">
                            <span>{item.label}</span>
                            <span className="HelpDialog__key-container">
                              {item.keys.map(key => <span key={key} className="HelpDialog__key">{key}</span>)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                    <section className="HelpDialog__island">
                      <h4>工具</h4>
                      <div className="HelpDialog__island-content">
                        {[
                          { label: '选择', keys: ['V'] },
                          { label: '矩形', keys: ['R'] },
                          { label: '椭圆', keys: ['O'] },
                          { label: '菱形', keys: ['D'] },
                          { label: '箭头', keys: ['A'] },
                          { label: '线条', keys: ['L'] },
                          { label: '自由绘制', keys: ['P'] },
                          { label: '文本', keys: ['T'] },
                          { label: '橡皮擦', keys: ['E'] },
                        ].map(item => (
                          <div key={item.label} className="HelpDialog__shortcut">
                            <span>{item.label}</span>
                            <span className="HelpDialog__key-container">
                              {item.keys.map(key => <span key={key} className="HelpDialog__key">{key}</span>)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                    <section className="HelpDialog__island">
                      <h4>操作</h4>
                      <div className="HelpDialog__island-content">
                        {[
                          { label: '编辑文字', keys: ['双击元素'] },
                          { label: '连接图形', keys: ['拖边缘连接点'] },
                          { label: '缩放画布', keys: ['Ctrl/⌘', '滚轮'] },
                          { label: '平移画布', keys: ['空格', '拖拽'] },
                          { label: '插入图片', keys: ['粘贴 / 拖入'] },
                          { label: '背景 / 主题', keys: ['右下角'] },
                          { label: '打开 / 关闭帮助', keys: ['?'] },
                        ].map(item => (
                          <div key={item.label} className="HelpDialog__shortcut">
                            <span>{item.label}</span>
                            <span className="HelpDialog__key-container">
                              {item.keys.map(key => <span key={key} className="HelpDialog__key">{key}</span>)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                  <button type="button" className="cn-scene-help-close" onClick={() => setOpenMenu(null)}>关闭</button>
                </div>
              )}
            </div>
          </div>,
          footerHost,
        )}
      <Excalidraw
        langCode="zh-CN"
        theme={theme}
        initialData={initialData ?? undefined}
        viewModeEnabled={readOnly}
        /* 窄屏工具栏会挤成两行，交给引擎自适应；宿主只保证容器占满 iframe */
        excalidrawAPI={api => {
          apiRef.current = api
          setInitialData(current => current ?? { elements: [], appState: { viewBackgroundColor: '#ffffff' } })
          if (!readySentRef.current) {
            readySentRef.current = true
            post({ type: 'ready' })
          }
          if (pendingSceneRef.current !== null) applyScene(pendingSceneRef.current)
        }}
        onChange={() => {
          const api = apiRef.current
          if (!api || readOnlyRef.current) return
          // 版本没变 = 程序化载入 / 纯视图态变化，不算用户改动
          const version = getSceneVersion(api.getSceneElements())
          if (version === syncedVersionRef.current) return
          syncedVersionRef.current = version
          if (dirtyRef.current) return
          dirtyRef.current = true
          post({ type: 'dirty', dirty: true })
        }}
      />
    </div>
  )
}
