/**
 * 正式流程图（BPMN 2.0）编辑态容器（ADR 0212 P2）。
 *
 * 与白板（`scene/SceneEditorView.tsx`）同构的宿主契约：引擎在 chunk 内动态加载，
 * 宿主持一个 ref 句柄，保存前向引擎索取**当前**正文，落库成功后告知引擎「已同步」。
 *
 * 三条硬约束：
 * 1. **lazy**：`Modeler`（P0 实测 170 KiB gzip）与查看器（58 KiB）分开打包，
 *    只读场景绝不加载编辑器（H31）。
 * 2. **Chromium 81**：`structuredClone` / `Object.hasOwn` 由 `bpmnPolyfills.ts`
 *    先于引擎加载——`Canvas.prototype.viewbox()` 在缓存命中时无 typeof 守卫。
 * 3. **不静默丢改动**：引擎不可用 / 单次取正文失败时回落到最近一次已知正文，
 *    并回报 `onEngineUnavailable`，由宿主降级到只读视图。
 *
 * 脏标记来自引擎的 `commandStack.changed` 事件：用户的编辑只存在于引擎内存，
 * 宿主的 `content` state 要等保存 / 提交才更新，不订阅这个事件「保存」按钮会永远禁用。
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Alert, Space, Tag, Tooltip, Button } from 'antd'
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons'

import { classifyBpmnFailure, ensureBpmnDiagram, type BpmnFailure } from './bpmnDocument'
import 'bpmn-js/dist/assets/diagram-js.css'
import 'bpmn-js/dist/assets/bpmn-js.css'
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css'
import './BpmnEditor.css'

/** 引擎最小接口（只声明用到的部分，避免把 bpmn-js 类型拖进宿主编译单元） */
interface BpmnModelerInstance {
  importXML: (xml: string) => Promise<{ warnings: unknown[] }>
  saveXML: (options?: { format?: boolean }) => Promise<{ xml: string | undefined }>
  saveSVG: () => Promise<{ svg: string | undefined }>
  on: (event: string, handler: (event?: unknown) => void) => void
  destroy: () => void
}

export interface BpmnEditorHandle {
  /** 向引擎索取**当前**正文（保存 / 提交前调用）；引擎不可用时回落最近已知正文 */
  getDiagram: () => Promise<string>
  /** 告知引擎「当前画布已落库」：清掉脏标记 */
  markSynced: () => void
}

export interface BpmnEditorProps {
  /** 已保存的 BPMN 2.0 XML */
  content: string
  title?: string
  /** 引擎层只读（归档 / 无编辑权由宿主另行判定） */
  readOnly?: boolean
  /** 引擎回报有改动（宿主「未保存」提示用） */
  onDirtyChange?: (dirty: boolean) => void
  /** 引擎不可用（加载失败 / 导入失败）：宿主可据此降级为只读视图 */
  onEngineUnavailable?: (reason: string) => void
  /** 下载 SVG（与只读视图同一引擎出图） */
  onDownloadSvg?: () => void
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

function safeName(title: string | undefined, fallback: string): string {
  return (title ?? '').replace(/[\\/:*?"<>|]/g, '_').trim() || fallback
}

const BpmnEditor = forwardRef<BpmnEditorHandle, BpmnEditorProps>(function BpmnEditor(
  { content, title, readOnly = false, onDirtyChange, onEngineUnavailable, onDownloadSvg },
  ref,
) {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const instanceRef = useRef<BpmnModelerInstance | null>(null)
  /** 最近一次从引擎拿到的正文：取正文失败时的兜底（不静默丢改动） */
  const latestXmlRef = useRef(content)
  const [engineReady, setEngineReady] = useState(false)
  const [engineFailed, setEngineFailed] = useState<BpmnFailure | null>(null)
  const [dirty, setDirty] = useState(false)
  /** 递增的挂载代次：reload 时用它让旧实例的异步回调失效 */
  const mountSeqRef = useRef(0)
  /**
   * 宿主回调放进 ref：`DocumentEditorPage` 每次渲染都会传新的箭头函数，
   * 若把它们写进 `mount` 的依赖，每次父组件重渲染都会重建引擎实例，
   * 刚拖出来的图形连同脏标记一起被抹掉（实测症状：标签一直停在「已同步」）。
   */
  const onDirtyChangeRef = useRef(onDirtyChange)
  const onEngineUnavailableRef = useRef(onEngineUnavailable)

  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange
    onEngineUnavailableRef.current = onEngineUnavailable
  })

  const reportDirty = useCallback((next: boolean) => {
    setDirty(prev => (prev === next ? prev : next))
    onDirtyChangeRef.current?.(next)
  }, [])

  const mount = useCallback(async () => {
    const container = canvasRef.current
    if (!container) return
    const seq = ++mountSeqRef.current

    // 卸载 / 重载：先销毁旧实例，避免两个画布叠在同一个容器里
    instanceRef.current?.destroy()
    instanceRef.current = null
    setEngineReady(false)
    setEngineFailed(null)
    reportDirty(false)

    try {
      // 垫片必须在引擎之前求值：见文件头约束 2
      await import('./bpmnPolyfills')
      const { default: Modeler } = await import('bpmn-js/lib/Modeler')
      if (seq !== mountSeqRef.current) return
      // 不再显式传 `keyboard.bindTo`：当前 diagram-js 已移除该配置（传了会打一条
      // 「unsupported configuration」错误），键盘绑定随容器隐式生效（需求 0214 C4）
      const modeler = new Modeler({ container }) as unknown as BpmnModelerInstance
      instanceRef.current = modeler

      modeler.on('commandStack.changed', () => {
        if (seq !== mountSeqRef.current) return
        reportDirty(true)
      })

      // 历史文档（早期空白模板）没有 BPMNDiagram：补空画布后再交给引擎，
      // 否则 bpmn-js 直接抛「no diagram to display」，页面显示「加载失败」
      await modeler.importXML(ensureBpmnDiagram(content))
      if (seq !== mountSeqRef.current) return
      latestXmlRef.current = content
      // 导入过程本身会触发一次 commandStack.changed（初始命令），落库基线要在此之后复位
      reportDirty(false)
      setEngineReady(true)
    } catch (err) {
      if (seq !== mountSeqRef.current) return
      const failure = classifyBpmnFailure(err)
      setEngineFailed(failure)
      onEngineUnavailableRef.current?.(failure.detail)
    }
  }, [content, reportDirty])

  useEffect(() => {
    void mount()
    return () => {
      mountSeqRef.current += 1
      instanceRef.current?.destroy()
      instanceRef.current = null
    }
    // 正文变化（版本切换 / 丢弃草稿后重载）时重建实例：引擎没有可靠的「原地替换」入口
  }, [mount])

  // 只读态切换：bpmn-js Modeler 没有 viewModeEnabled，改用禁用调色板与拖拽的模块开关
  useEffect(() => {
    const modeler = instanceRef.current as unknown as { get?: (name: string) => unknown } | null
    if (!modeler?.get) return
    const palette = modeler.get('palette') as { _container?: HTMLElement } | undefined
    const container = palette?._container
    if (!container) return
    container.style.display = readOnly ? 'none' : ''
  }, [readOnly, engineReady])

  useImperativeHandle(
    ref,
    () => ({
      getDiagram: async () => {
        const modeler = instanceRef.current
        if (!modeler || !engineReady || engineFailed) return latestXmlRef.current
        try {
          const { xml } = await modeler.saveXML({ format: true })
          if (typeof xml === 'string') latestXmlRef.current = xml
          return latestXmlRef.current
        } catch {
          // 导出失败不抛给保存链路：宁可保存「已知最新」也不要让用户以为保存成功
          return latestXmlRef.current
        }
      },
      markSynced: () => {
        reportDirty(false)
      },
    }),
    [engineReady, engineFailed, reportDirty],
  )

  const handleReload = useCallback(() => {
    void mount()
  }, [mount])

  const handleDownloadSvg = useCallback(async () => {
    const modeler = instanceRef.current
    if (!modeler) return
    const { svg } = await modeler.saveSVG()
    if (!svg) return
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${safeName(title, 'diagram')}.svg`)
  }, [title])

  return (
    <div className="cn-bpmn-edit" data-testid="bpmn-edit">
      <div className="cn-bpmn-edit-bar">
        <Space size={8} wrap>
          <Tag color="purple" data-testid="bpmn-edit-badge">
            流程图
          </Tag>
          <Tag
            color={readOnly ? 'default' : dirty ? 'warning' : 'default'}
            data-testid="bpmn-edit-dirty-tag"
          >
            {readOnly ? '只读' : dirty ? '未保存' : '已同步'}
          </Tag>
          <span className="cn-bpmn-edit-meta">从左侧拖入节点开始建模</span>
        </Space>
        <Space size={8}>
          <Tooltip title="重新载入编辑器（不改动已保存的正文）">
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={handleReload}
              data-testid="bpmn-edit-reload"
            />
          </Tooltip>
          <Tooltip title="下载 SVG（与当前画布一致）">
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={onDownloadSvg ? () => onDownloadSvg() : () => void handleDownloadSvg()}
              data-testid="bpmn-edit-download-svg"
            >
              SVG
            </Button>
          </Tooltip>
        </Space>
      </div>

      {engineFailed && (
        <Alert
          type="warning"
          showIcon
          data-testid="bpmn-edit-failed"
          title={engineFailed.kind === 'engine' ? '流程图编辑器加载失败' : '流程图缺少图形信息'}
          description={(
            <Space direction="vertical" size={4}>
              <span>
                {engineFailed.kind === 'engine'
                  ? '编辑器引擎没有加载成功（网络问题或页面版本已更新）；点「重新载入」重试。'
                  : `${engineFailed.detail || 'BPMN XML 无法解析'}；正文有节点 / 连线但缺少图形信息（BPMNDiagram），补空画布会把元素藏起来，因此不自动修复。`}
                正文仍完整保存在版本里，可切到查看模式或下载 XML 用外部工具打开。
              </span>
              {engineFailed.kind === 'engine' && (
                <Button size="small" icon={<ReloadOutlined />} data-testid="bpmn-edit-retry" onClick={handleReload}>
                  重新载入
                </Button>
              )}
            </Space>
          )}
        />
      )}

      {/* 画布容器始终存在：引擎需要真实 DOM 才能初始化（加载期隐藏而非卸载） */}
      <div
        ref={canvasRef}
        className="cn-bpmn-edit-canvas"
        data-testid="bpmn-edit-canvas"
        hidden={!engineReady && !engineFailed}
      />
    </div>
  )
})

export default BpmnEditor
