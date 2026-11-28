/** 设计编辑器页 —— DSL 源码（CodeMirror）+ 3D 实时预览（three.js）+ 参数｜约束常驻面板.
 *
 * 数据流（ADR 0079 I1/D3/D4）：
 * - 编辑防抖 300ms → POST /designs/preview（无落库）→ 结构化诊断回显错误行；
 * - 渲染只消费后端编译的 IR（前端零解析零求值），three 相关全部在 lazy chunk；
 * - 保存：编译在后端通过才落库并落新版本，失败保留草稿（边界 #2）；
 * - 版本历史（回看 / 恢复）与导出为工具栏独立图标按钮（ADR 0103 D6 修订），功能不变。
 *
 * 布局（ADR 0103）：
 * - 工具栏恒单行：标题 / 版本 / 编译状态 / 分栏预设 / 版本历史 / 导出 / 保存（C6 D6）；
 * - 左右可拖分栏 + 三档预设，比例存 localStorage（C2 D3 D10，窄屏纵向堆叠）；
 * - 视口右上悬浮工具条（七向定向 / 布满 / 网格）+ 左下状态条（单位 / 节点 / 三角）（C3 C4）；
 * - 预览栏底部「参数｜约束」常驻可折叠面板替代参数抽屉（C5 D2）；
 * - 树↔视口联动：`?line=` 变化 → 大纲归属 → 顶层 nodes 下标 → 视口高亮 3s 渐隐（C7 D8/D9）。
 */

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert, App as AntApp, Button, Drawer, Dropdown, Empty, Popconfirm, Segmented, Select, Skeleton, Space, Spin, Tag, Tooltip,
  Typography,
} from 'antd'
import type { InputNumberProps } from 'antd'
import {
  ArrowUpOutlined, BookOutlined, BorderOutlined, CheckCircleFilled, CloseCircleFilled, CompassOutlined,
  DownloadOutlined, ExperimentOutlined, ExpandOutlined, HistoryOutlined, LoadingOutlined, RollbackOutlined,
  SaveOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { designLibraryApi, designsApi, workspaceApi } from '@/api'
import type {
  DesignDiagnostic, DesignDraftPayload, DesignIR, DesignLibraryDependencyItem, DesignVersionItem,
} from '@/api'
import DocumentDiffView from '@/components/DiffView/DocumentDiffView'
import { useDebouncedCallback } from '@/hooks/useDebouncedCallback'
import { formatDateTime } from '@/utils/datetime'
import DslEditor from './DslEditor'
import DesignParamsPanel from './DesignParamsPanel'
import type { DslLibraryOption, DslPartOption } from './designCompletion'
import { collectHiddenNodeIndices, collectNodeIndices, resolveOutlinePath } from './designOutline'
import { clearHiddenKeys, useDesignHiddenKeys } from './designVisibility'
import { setPreviewPrefs, usePreviewPrefs } from './designPreviewPrefs'
import { EyeInvisibleOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { useDesignPreview } from './useDesignPreview'
import type { PreviewStats, ViewportApi } from './PreviewCanvas'
import { VIEW_PRESETS, type ViewOrientation } from './viewOrient'
import { LIBRARY_VISIBILITY_META } from './libraryVisibility'

// three 渲染整块 lazy：three + three-bvh-csg 只进设计编辑器 chunk（D4 体积预算）
const PreviewCanvas = lazy(() => import('./PreviewCanvas'))
// 工具栏动作（版本历史 / 导出）同样落在 three lazy 边界（exporters 引 three，ADR 0079 D5）
const DesignMoreMenu = lazy(() => import('./DesignMoreMenu'))
// 发布模块弹窗「点了才出现」：lazy 掉，避免占用编辑器首屏 chunk（ADR 0116 体积预算）
const PublishModuleModal = lazy(() => import('./PublishModuleModal'))

const { Text } = Typography

/** UI 偏好键（I5：只存本地，不进后端 / 备份） */
export const SPLIT_KEY = 'cn-design-editor-split'
export const PARAMS_COLLAPSED_KEY = 'cn-design-params-collapsed'
export const DEFAULT_SPLIT = 50
/** 分栏比例上下限（D3）：任一侧不窄于 25% */
export const SPLIT_MIN = 25
export const SPLIT_MAX = 75
/** 窄屏断点：与 index.css 的 1023.98px 媒体查询口径一致（C2 降级路径） */
const NARROW_QUERY = '(max-width: 1023.98px)'
/** 草稿自动保存防抖（ADR 0125 D1）：停止输入 3s 写个人草稿，不落版本 */
export const AUTO_SAVE_DELAY = 3000
/** 版本来源徽标文案 / 颜色（C4 / D9） */
export const VERSION_TYPE_LABEL: Record<string, string> = {
  manual: '主动保存',
  auto: '检查点',
  refresh: '依赖刷新',
  rollback: '版本恢复',
}
const VERSION_TYPE_COLOR: Record<string, string> = {
  manual: 'blue',
  auto: 'default',
  refresh: 'cyan',
  rollback: 'orange',
}
/** 连续自动版本分组（C4）：段内仍可逐条展开 */
interface VersionGroup {
  key: string
  items: DesignVersionItem[]
}

function readSplit(): number {
  try {
    const raw = window.localStorage.getItem(SPLIT_KEY)
    const value = raw == null ? NaN : Number(raw)
    if (!Number.isFinite(value)) return DEFAULT_SPLIT
    return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value))
  } catch {
    return DEFAULT_SPLIT
  }
}

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(PARAMS_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

/** 窄屏判定（splitter 不渲染、比例不生效，§4#7） */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => (
    typeof window.matchMedia === 'function' ? window.matchMedia(NARROW_QUERY).matches : false
  ))
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(NARROW_QUERY)
    const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches)
    setNarrow(query.matches)
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [])
  return narrow
}

export default function DesignEditorPage() {
  const { wid = '', designId = '' } = useParams<{ wid: string; designId: string }>()
  const navigate = useNavigate()
  const { message } = AntApp.useApp()
  const queryClient = useQueryClient()
  // 结构树节点带 ?line= 打开编辑器并定位源行（ADR 0083 D7）
  const [searchParams, setSearchParams] = useSearchParams()
  const revealLine = Number(searchParams.get('line')) || undefined

  const { data: detail, isLoading, isError: detailError } = useQuery({
    queryKey: ['designs', wid, designId],
    queryFn: () => designsApi.get(wid, designId),
    enabled: !!wid && !!designId,
  })

  // 产品不存在 / 已被删除：回根页由默认选中回落（ADR 0109 边界 #3）
  useEffect(() => {
    if (detailError) navigate(`/w/${wid}/design`, { replace: true })
  }, [detailError, wid, navigate])

  // IR 快照（ADR 0086 D7 / I6）：首屏直用持久化 IR，干净状态不发 preview
  const { data: irResp } = useQuery({
    queryKey: ['designs', wid, designId, 'ir'],
    queryFn: () => designsApi.getIR(wid, designId),
    enabled: !!wid && !!designId,
  })

  const { data: wsDetail } = useQuery({
    queryKey: ['workspace-detail', wid],
    queryFn: () => workspaceApi.get(wid),
    enabled: !!wid,
  })
  const isViewer = wsDetail?.current_user_role === 'viewer'

  // 个人草稿（ADR 0125 C5）：打开时与最新版不同则提示恢复 / 丢弃；只取一次，不因保存重复弹窗
  const { data: draftData, isFetched: draftFetched } = useQuery({
    queryKey: ['designs', wid, designId, 'draft'],
    queryFn: () => designsApi.getDraft(wid, designId),
    enabled: !!wid && !!designId && !!detail && !isViewer,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const [draftPrompt, setDraftPrompt] = useState<DesignDraftPayload | null>(null)
  const [draftResolved, setDraftResolved] = useState(false)
  /** 开始编辑所基于的版本（草稿 stale 提示，不拦截保存，ADR 0125 D6） */
  const baseVersionRef = useRef<number | null>(null)

  const [content, setContent] = useState('')
  const [contentReady, setContentReady] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, number>>({})
  const [saveError, setSaveError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [libraryPanelOpen, setLibraryPanelOpen] = useState(false)
  // 布局偏好：分栏比例 / 参数面板折叠态（I5）
  const [split, setSplit] = useState<number>(readSplit)
  const [paramsCollapsed, setParamsCollapsed] = useState<boolean>(readCollapsed)
  const narrow = useNarrow()
  const [stats, setStats] = useState<PreviewStats>({ nodes: 0, triangles: 0 })
  // ── 载入态（需求 0192 C4–C8）────────────────────────────────────
  // firstFrameReady：视口已铺出可看几何（骨架完成即置真，不等 Worker 精确替换，D3）
  const [firstFrameReady, setFirstFrameReady] = useState(false)
  // 已用时长（秒）：从「进入等待」起算，用于超时文案分级（C8）
  const [waitSeconds, setWaitSeconds] = useState(0)
  // 等待起点：compiling 或 IR 变更时重置
  const waitStartedAt = useRef<number | null>(null)
  const [gridVisible, setGridVisible] = useState(true)
  // 预览求值偏好（需求 0194 C1 / C3）：LOD 封顶与共面微偏移，缺省都开、存本地
  const previewPrefs = usePreviewPrefs()
  const viewportApiRef = useRef<ViewportApi | null>(null)
  /** 待高亮的源行（api 未就绪或 IR 未到达时暂存，就绪后补一次） */
  const pendingHighlightLine = useRef<number | null>(null)
  const workbenchRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  // 详情到达只回填一次（此后编辑权归用户；保存成功后 dirty 归零再回填最新态）
  const [loadedId, setLoadedId] = useState('')
  useEffect(() => {
    if (detail && loadedId !== String(detail.id)) {
      setContent(detail.content)
      setLoadedId(String(detail.id))
      setContentReady(true)
      baseVersionRef.current = detail.version_number
    }
  }, [detail, loadedId])

  // 切换设计：重置草稿提示（组件可能复用，不随路由卸载）
  useEffect(() => {
    setDraftPrompt(null)
    setDraftResolved(false)
  }, [designId])

  useEffect(() => {
    if (!draftFetched || draftResolved) return
    if (draftData) setDraftPrompt(draftData)
    setDraftResolved(true)
  }, [draftFetched, draftData, draftResolved])

  const dirty = contentReady && detail != null && content !== detail.content
  // 干净打开（内容未改且无参数覆盖）：直接消费 IR 快照，不发 preview（I6）
  const clean = !dirty && Object.keys(overrides).length === 0
  const preview = useDesignPreview(wid, content, overrides, {
    enabled: contentReady && !clean,
    designId: detail ? detail.id : null,
    initialIr: irResp?.ir ?? null,
  })

  /** 持久缓存分区（需求 0194 C4）：`GET /ir` 带回的 content_hash 是唯一失效依据 */
  const cacheScope = useMemo(() => (
    irResp && designId
      ? { workspaceId: wid, designId, contentHash: irResp.content_hash }
      : null
  ), [irResp, wid, designId])

  // 依赖陈旧（ADR 0086 D6）：被引用零件更新后提示刷新，refresh 落新版本并清 stale
  const refresh = useMutation({
    mutationFn: () => designsApi.refresh(wid, designId),
    onSuccess: (updated) => {
      message.success(`依赖已刷新，保存为第 ${updated.version_number} 版`)
      setContent(updated.content)
      setOverrides({})
      baseVersionRef.current = updated.version_number
      setDraftPrompt(null)
      setDraftResolved(true)
      invalidate()
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '依赖刷新失败'),
  })

  const invalidate = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['designs', wid] })
  }, [queryClient, wid])

  // 跨文件零件名补全（C10）：首次触发懒加载 + 会话内缓存；请求失败静默降级为空候选
  const partsCache = useRef<DslPartOption[] | null>(null)
  const partsPending = useRef<Promise<DslPartOption[]> | null>(null)
  const fetchParts = useCallback(async () => {
    if (partsCache.current) return partsCache.current
    if (!partsPending.current) {
      partsPending.current = designsApi.list(wid)
        .then(items => items.map(item => ({
          label: item.file_key,
          detail: `${item.title}（${item.kind === 'assembly' ? '装配' : '零件'}）`,
        })))
        .catch(() => [])
        .then(options => {
          partsCache.current = options
          partsPending.current = null
          return options
        })
    }
    return partsPending.current
  }, [wid])

  // 复用模块补全（ADR 0118 P1）：公开 + 本工作区发布，会话内缓存；失败降级空候选
  const libraryCache = useRef<DslLibraryOption[] | null>(null)
  const libraryPending = useRef<Promise<DslLibraryOption[]> | null>(null)
  const fetchLibrary = useCallback(async () => {
    if (libraryCache.current) return libraryCache.current
    if (!libraryPending.current) {
      libraryPending.current = designLibraryApi.list(wid)
        .then(items => items.map(item => ({
          moduleKey: item.module_key,
          name: item.name,
          latestVersion: item.latest_version,
        })))
        .catch(() => [])
        .then(options => {
          libraryCache.current = options
          libraryPending.current = null
          return options
        })
    }
    return libraryPending.current
  }, [wid])

  const save = useMutation({
    mutationFn: (nextContent?: string) => designsApi.saveContent(wid, designId, {
      content: nextContent ?? content,
    }),
    onMutate: () => {
      // 手动保存前取消 pending 草稿保存，保证同一时刻只有一个保存在途（§4.1）
      cancelAutoSave()
      autoInFlight.current = false
    },
    onSuccess: (saved) => {
      message.success(`已保存为第 ${saved.version_number} 版`)
      setSaveError('')
      setAutoSaveState('idle')
      setContent(saved.content)
      baseVersionRef.current = saved.version_number
      setDraftPrompt(null)
      setDraftResolved(true)
      invalidate()
    },
    onError: (err) => {
      // 保存被拒但内容不丢（边界 #2）：草稿保留在编辑器，错误详情在页头回显
      setSaveError(err instanceof Error ? err.message : '保存失败')
    },
  })

  // 辅助：依赖面板（ADR 0118 P1）——按需拉取当前直接引用的库模块
  const { data: libraryRefs = [], isLoading: libraryRefsLoading } = useQuery({
    queryKey: ['designs', wid, designId, 'dependencies'],
    queryFn: () => designsApi.dependencies(wid, designId),
    enabled: !!wid && !!designId && libraryPanelOpen,
    select: data => data.library_items,
  })

  /** 一键升级：把正文中锁定的 `lib:key@old` 改写为最新版本并立即保存（ADR 0118 P1） */
  const upgradeLibraryRef = (item: DesignLibraryDependencyItem) => {
    const from = `lib:${item.module_key}@${item.version_number}`
    const to = `lib:${item.module_key}@${item.latest_version}`
    const next = content.split(from).join(to)
    if (next === content) {
      message.warning('正文中未找到该库引用，请手动修改')
      return
    }
    setContent(next)
    save.mutate(next)
  }

  const { data: versions = [] } = useQuery({
    queryKey: ['designs', wid, designId, 'versions'],
    queryFn: () => designsApi.listVersions(wid, designId),
    enabled: !!wid && !!designId,
  })

  // 版本回看（P2）：历史侧栏内点选版本，看该版原文
  const [viewingVersion, setViewingVersion] = useState<DesignVersionItem | null>(null)
  const { data: viewingDetail, isLoading: viewingLoading } = useQuery({
    queryKey: ['designs', wid, designId, 'versions', viewingVersion?.version_number],
    queryFn: () => designsApi.getVersion(wid, designId, viewingVersion!.version_number),
    enabled: viewingVersion != null,
  })

  // 版本恢复（P2）：以历史版原文重编译保存为新版本（viewer 不可用）
  const restore = useMutation({
    mutationFn: () => designsApi.restoreVersion(wid, designId, viewingVersion!.version_number),
    onMutate: () => {
      cancelAutoSave()
    },
    onSuccess: (restored) => {
      message.success(`已恢复 v${viewingVersion?.version_number} 为第 ${restored.version_number} 版`)
      setViewingVersion(null)
      setHistoryOpen(false)
      setContent(restored.content)
      setOverrides({})
      setSaveError('')
      baseVersionRef.current = restored.version_number
      setDraftPrompt(null)
      setDraftResolved(true)
      invalidate()
    },
    onError: (err) => {
      message.error(err instanceof Error ? err.message : '恢复失败')
    },
  })

  // 草稿自动保存（ADR 0125 D1/D3）：停止输入 3s 且编译无诊断时静默写个人草稿，不落版本；
  // 服务端到期（10 分钟）会顺带落 auto 检查点并返回 null，此时才需要刷新版本列表。
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const autoInFlight = useRef(false)
  const autoSave = useMutation({
    mutationFn: (text: string) => designsApi.saveDraft(wid, designId, {
      content: text,
      base_version_number: baseVersionRef.current ?? undefined,
    }),
    onSuccess: (draft) => {
      // 成功不回写编辑器 content（用户可能已继续输入）；仅检查点落版时才失效版本查询
      setAutoSaveState('saved')
      if (draft === null) invalidate()
    },
    onError: () => setAutoSaveState('error'),
    onSettled: () => {
      autoInFlight.current = false
    },
  })

  // 草稿恢复 / 丢弃（ADR 0125 C5）：恢复只改编辑器内存，不自动落版
  const discardDraft = useMutation({
    mutationFn: () => designsApi.discardDraft(wid, designId),
    onSuccess: () => {
      setDraftPrompt(null)
      setDraftResolved(true)
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '丢弃草稿失败'),
  })
  const restoreDraft = () => {
    if (!draftPrompt) return
    setContent(draftPrompt.content)
    baseVersionRef.current = draftPrompt.base_version_number
    setDraftPrompt(null)
    setDraftResolved(true)
  }
  // 防抖执行时读取最新状态，避免闭包过期（I3：失败 / 编译失败 / 无变化不落版）
  const autoGuard = useRef({
    content: '', contentReady: false, dirty: false, isViewer: false,
    compiling: false, errors: 0, busy: false,
  })
  autoGuard.current = {
    content,
    contentReady,
    dirty,
    isViewer,
    compiling: preview.compiling,
    errors: preview.diagnostics.length,
    busy: save.isPending || refresh.isPending || restore.isPending || autoInFlight.current,
  }
  const [runAutoSave, cancelAutoSave] = useDebouncedCallback(() => {
    const guard = autoGuard.current
    if (!guard.contentReady || !guard.dirty || guard.isViewer) return
    if (guard.compiling || guard.errors > 0 || guard.busy) return
    autoInFlight.current = true
    setAutoSaveState('saving')
    autoSave.mutate(guard.content)
  }, AUTO_SAVE_DELAY)
  useEffect(() => {
    if (!contentReady || !dirty || isViewer || preview.compiling || preview.diagnostics.length > 0) {
      cancelAutoSave()
      return
    }
    runAutoSave()
    return cancelAutoSave
  }, [content, contentReady, dirty, isViewer, preview.compiling, preview.diagnostics.length, runAutoSave, cancelAutoSave])

  // Ctrl+S 保存（编辑器与全局快捷键都走到这里）
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        // §4.1 单飞：自动保存在途时不并发发起手动保存，避免旧快照后落覆盖新内容
        if (dirty && !isViewer && !save.isPending && !autoSave.isPending) save.mutate()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /** 参数面板：当前 IR 的参数（改参即重编译，D3 —— 前端不做任何求值） */
  const params = preview.ir?.params ?? []
  const onParamChange = (name: string, value: InputNumberProps['value']) => {
    setOverrides(prev => {
      const next = { ...prev }
      if (value == null || Number.isNaN(value)) delete next[name]
      else next[name] = Number(value)
      return next
    })
  }

  /** 树↔视口联动（C7）：按大纲归属把源行映射到顶层 nodes 下标并高亮 */
  const irRef = useRef(preview.ir)
  irRef.current = preview.ir

  // ── 载入态派生（需求 0192 C4 / C5 / C7 / C8）──────────────────────
  /** 需要展示载入层：正在编译，或 IR 已到但视口还没铺出可看几何 */
  const previewLoading = preview.compiling || !firstFrameReady

  // IR 变化（含首次到达）→ 重新进入等待：旧骨架已清空，新几何尚未就绪。
  // 必须在渲期同步重置而非 useEffect：子组件 PreviewCanvas 的首帧回调先于父级
  // effect 运行（React 子先父后），effect 版会在「ir 到达 → 小模型骨架同步完成 →
  // onFirstFrame 置真 → 父 effect 又置假」的竞态里把信号吃掍，载入层永久卡住。
  const firstFrameIrRef = useRef<DesignIR | null>(null)
  if (firstFrameIrRef.current !== preview.ir) {
    firstFrameIrRef.current = preview.ir
    if (firstFrameReady) setFirstFrameReady(false)
  }

  // 等待计时：previewLoading 为真时每 500ms 刷新一次已用秒数，供超时文案分级（C8）
  useEffect(() => {
    if (!previewLoading) {
      waitStartedAt.current = null
      setWaitSeconds(0)
      return
    }
    waitStartedAt.current ??= performance.now()
    const started = waitStartedAt.current
    const timer = window.setInterval(() => {
      setWaitSeconds(Math.floor((performance.now() - started) / 1000))
    }, 500)
    return () => window.clearInterval(timer)
  }, [previewLoading])

  // 结构树勾选显隐（需求 0193 C1/C3）：单一来源在 designVisibility store（侧栏树与
  // 编辑器视口共用），这里派生隐藏下标并下发视口；无 outline / v4 旧快照为空集合
  const hiddenKeys = useDesignHiddenKeys(designId)
  const hiddenIndices = useMemo(() => {
    const outline = preview.ir?.outline?.children
    if (!outline || hiddenKeys.size === 0) return []
    return collectHiddenNodeIndices(outline, Number(designId), hiddenKeys).indices
  }, [preview.ir, designId, hiddenKeys])

  // 视口就绪或隐藏集合变化：整集合替换语义下发（IR 重编译后也由 onViewportApi / 本 effect 补发）
  const hiddenIndicesRef = useRef(hiddenIndices)
  hiddenIndicesRef.current = hiddenIndices
  useEffect(() => {
    viewportApiRef.current?.setVisible(hiddenIndices)
  }, [hiddenIndices])
  const runHighlight = useCallback((line: number | undefined) => {
    const outline = irRef.current?.outline?.children
    const api = viewportApiRef.current
    if (line == null || !outline || !api) {
      pendingHighlightLine.current = line ?? null
      return
    }
    const path = resolveOutlinePath(outline, line, Number(designId))
    const target = path[path.length - 1]
    if (!target) return
    const indices = collectNodeIndices(target)
    pendingHighlightLine.current = null
    // v4 旧快照无 node_index → 空集合 = 静默不高亮（I2）
    if (indices.length > 0) api.highlight(indices)
  }, [designId])

  useEffect(() => {
    runHighlight(revealLine)
  }, [revealLine, runHighlight])

  // 首屏竞态：IR / 视口 API 比 ?line= 晚到时补一次（pending 只在未成功时保留，
  // 已高亮的场景不会因重编译重复触发，§4#5）
  useEffect(() => {
    if (pendingHighlightLine.current != null) runHighlight(pendingHighlightLine.current)
  }, [preview.ir, runHighlight])

  /** 视口能力就绪：补一次待处理高亮（编译完成前点击也不丢） */
  const onViewportApi = useCallback((api: ViewportApi | null) => {
    viewportApiRef.current = api
    if (!api) return
    api.setGridVisible(gridVisible)
    // 视口刚就绪（含 IR 重编译后组件重建）：补发当前显隐集合（0193 C3）
    api.setVisible(hiddenIndicesRef.current)
    if (pendingHighlightLine.current != null) runHighlight(pendingHighlightLine.current)
  }, [gridVisible, runHighlight])

  const toggleGrid = () => {
    const next = !gridVisible
    setGridVisible(next)
    viewportApiRef.current?.setGridVisible(next)
  }

  /** 分栏：预设 / 拖拽 / 持久化（D3 D10） */
  const applySplit = (value: number, persist = true) => {
    const clamped = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(value)))
    setSplit(clamped)
    if (persist) {
      try {
        window.localStorage.setItem(SPLIT_KEY, String(clamped))
      } catch {
        // localStorage 不可用（隐私模式）时仅本次会话生效
      }
    }
  }

  const splitPreset = split >= 55 ? 'editor' : split <= 45 ? 'viewport' : 'even'
  const onPreset = (value: string | number) => {
    applySplit(value === 'editor' ? 60 : value === 'viewport' ? 40 : DEFAULT_SPLIT)
  }

  const onSplitterDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    draggingRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const onSplitterMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    const host = workbenchRef.current
    const rect = host?.getBoundingClientRect()
    if (!rect || rect.width === 0) return
    // 每侧至少 320px：按容器宽度换算成百分比下限，再夹到 25%–75%
    const minRatio = (320 / rect.width) * 100
    const floor = Math.max(SPLIT_MIN, minRatio)
    const ceil = Math.min(SPLIT_MAX, 100 - minRatio)
    const ratio = ((event.clientX - rect.left) / rect.width) * 100
    applySplit(Math.min(ceil, Math.max(floor, ratio)))
  }
  const onSplitterUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    applySplit(split)
  }

  const toggleParamsCollapsed = () => {
    setParamsCollapsed(prev => {
      const next = !prev
      try {
        window.localStorage.setItem(PARAMS_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // 忽略存储失败（隐私模式）
      }
      return next
    })
  }

  const diagnostics: DesignDiagnostic[] = useMemo(() => preview.diagnostics, [preview.diagnostics])
  const errorCount = diagnostics.length
  // 最新版为自动小版本时，主动保存用于「标记为重要版本」（D7：同内容提升类型，不新增版本）
  const latestIsAuto = versions.length > 0 && versions[0].change_type === 'auto'
  const canSave = (dirty || latestIsAuto) && !isViewer && !preview.compiling && !autoSave.isPending

  // 连续自动版本折叠为「N 个自动小版本」，段内仍可逐条展开（C4）
  const versionGroups = useMemo<VersionGroup[]>(() => {
    const groups: VersionGroup[] = []
    for (const version of versions) {
      const last = groups[groups.length - 1]
      if (version.change_type === 'auto' && last && last.items[0].change_type === 'auto') {
        last.items.push(version)
      } else {
        groups.push({ key: `v-${version.version_number}`, items: [version] })
      }
    }
    return groups
  }, [versions])
  const [expandedAutoGroups, setExpandedAutoGroups] = useState<Record<string, boolean>>({})
  const toggleAutoGroup = (key: string) => {
    setExpandedAutoGroups(prev => ({ ...prev, [key]: !prev[key] }))
  }

  // 版本 DIFF（C5 / C6）：默认本版 vs 上一版，任选两版重新对比
  const [diffBase, setDiffBase] = useState(1)
  const [diffHead, setDiffHead] = useState(1)
  const { data: versionDiff, isLoading: diffLoading } = useQuery({
    queryKey: ['designs', wid, designId, 'diff', diffBase, diffHead],
    queryFn: () => designsApi.getDiff(wid, designId, diffBase, diffHead),
    enabled: historyOpen && viewingVersion != null,
  })
  const versionOptions = versions.map(version => ({
    value: version.version_number,
    label: `v${version.version_number}（${VERSION_TYPE_LABEL[version.change_type] ?? version.change_type}）`,
  }))
  const openVersion = (version: DesignVersionItem) => {
    setViewingVersion(version)
    setDiffHead(version.version_number)
    setDiffBase(Math.max(1, version.version_number - 1))
  }

  const closeHistory = () => {
    setHistoryOpen(false)
    setViewingVersion(null)
  }

  /** 版本行：类型徽标 + 备注 + 时间（C4） */
  const renderVersionRow = (version: DesignVersionItem) => (
    <Button
      key={version.id}
      type="text"
      block
      className="cn-dsl-version-row"
      aria-label={`回看版本 ${version.version_number}`}
      onClick={() => openVersion(version)}
    >
      <Tag style={{ marginInlineEnd: 8 }}>v{version.version_number}</Tag>
      <Tag
        color={VERSION_TYPE_COLOR[version.change_type] ?? 'default'}
        className={`cn-dsl-version-type cn-dsl-version-type--${version.change_type}`}
      >
        {VERSION_TYPE_LABEL[version.change_type] ?? version.change_type}
      </Tag>
      <span className="cn-dsl-version-text">
        {version.comment ? version.comment : '未填写变更说明'}
      </span>
      <Text type="secondary" className="cn-dsl-version-time">
        {formatDateTime(version.created_at)}
      </Text>
    </Button>
  )

  const revealSourceLine = (line: number) => setSearchParams(
    prev => {
      const next = new URLSearchParams(prev)
      next.set('line', String(line))
      return next
    },
    { replace: true },
  )

  return (
    <div className="cn-dsl-page">
      {/* 顶部工具栏：身份 / 状态标签在左，动作按钮在右；恒单行（C6 D6） */}
      <div className="cn-dsl-toolbar">
        <div className="cn-dsl-toolbar-main">
          <Text strong className="cn-dsl-title">{detail?.title ?? '设计'}</Text>
          <Space size={4} className="cn-dsl-toolbar-tags">
            {detail && (
              <Tag className="cn-dsl-status-tag" data-testid="design-version-tag">
                v{detail.version_number}
              </Tag>
            )}
            {preview.compiling ? (
              <Tag color="processing" className="cn-dsl-status-tag" data-testid="design-compile-status">
                <LoadingOutlined /> 编译中
              </Tag>
            ) : errorCount > 0 ? (
              <Tag color="error" className="cn-dsl-status-tag" data-testid="design-compile-status">
                <CloseCircleFilled /> {errorCount} 处错误
              </Tag>
            ) : (
              <Tag color="success" className="cn-dsl-status-tag" data-testid="design-compile-ok">
                <CheckCircleFilled /> 编译通过
                {preview.ir && preview.ir.nodes.length === 0 && '（顶层尚无实例）'}
              </Tag>
            )}
            {dirty && <Tag color="warning" className="cn-dsl-status-tag">未保存</Tag>}
            {!isViewer && autoSaveState !== 'idle' && (
              <Tag
                className="cn-dsl-status-tag"
                color={autoSaveState === 'error' ? 'error' : undefined}
                data-testid="design-autosave-status"
              >
                {autoSaveState === 'saving' ? '草稿保存中' : autoSaveState === 'error' ? '草稿保存失败' : '草稿已保存'}
              </Tag>
            )}
            {isViewer && <Tag className="cn-dsl-status-tag">只读</Tag>}
          </Space>
        </div>
        <Space size={8} className="cn-dsl-toolbar-actions">
          {!narrow && (
            <Segmented
              size="small"
              value={splitPreset}
              onChange={onPreset}
              data-testid="design-split-preset"
              options={[
                { value: 'editor', label: '编辑' },
                { value: 'even', label: '均分' },
                { value: 'viewport', label: '视口' },
              ]}
            />
          )}
          <Suspense
            fallback={(
              <Space size={8}>
                <Button icon={<HistoryOutlined />} aria-label="版本历史" disabled />
                <Button icon={<DownloadOutlined />} aria-label="导出" disabled />
              </Space>
            )}
          >
            <DesignMoreMenu
              ir={preview.ir}
              title={detail?.title ?? '设计'}
              versionCount={versions.length}
              onHistory={() => setHistoryOpen(true)}
              canPublish={!isViewer && detail?.kind === 'part'}
              onPublish={() => setPublishOpen(true)}
            />
          </Suspense>
          <Tooltip title="复用模块引用">
            <Button
              icon={<BookOutlined />}
              aria-label="复用模块引用"
              data-testid="design-library-refs-btn"
              onClick={() => setLibraryPanelOpen(true)}
            />
          </Tooltip>
          <Button
            icon={<SaveOutlined />}
            type="primary"
            disabled={!canSave}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {dirty ? '保存' : latestIsAuto ? '标记为重要版本' : '保存（无变更）'}
          </Button>
        </Space>
      </div>

      {/* 移动端只读兜底（ADR 0123 D4 / C8）：three.js + Worker CSG 在手机上不可用，
          不承诺移动编辑 —— 明确提示并引导到桌面，而不是让用户在卡顿的画布上猜。 */}
      {narrow && (
        <Alert
          type="info"
          showIcon
          data-testid="design-mobile-readonly-hint"
          message="手机上仅支持查看设计，编辑请在桌面端进行"
          description="3D 预览与参数编辑在移动端不可靠，需要改动源码 / 参数时请在桌面浏览器打开本页。"
        />
      )}

      {draftPrompt && (
        <Alert
          type="info"
          showIcon
          data-testid="design-draft-recovery"
          message="检测到未保存的编辑"
          description={
            `上次编辑基于 v${draftPrompt.base_version_number}`
            + `（当前 v${draftPrompt.current_version_number}），自动保存只写草稿、未生成版本。`
          }
          action={(
            <Space>
              <Button
                size="small"
                loading={discardDraft.isPending}
                onClick={() => discardDraft.mutate()}
              >
                丢弃
              </Button>
              <Button size="small" type="primary" onClick={restoreDraft}>
                恢复上次编辑
              </Button>
            </Space>
          )}
        />
      )}

      {saveError && (
        <Alert
          type="error"
          showIcon
          message="保存被拒绝（草稿已保留）"
          description={saveError}
          closable
          onClose={() => setSaveError('')}
        />
      )}

      {detail?.dependencies_stale && (
        <Alert
          type="warning"
          showIcon
          data-testid="design-stale-banner"
          message="依赖的零件文件已更新，当前打开的是旧快照"
          description="历史版本按依赖快照复现（不取最新）；点击刷新将以最新依赖重新编译并保存新版本。"
          action={(
            <Button
              size="small"
              type="primary"
              loading={refresh.isPending}
              disabled={isViewer || dirty}
              onClick={() => {
                cancelAutoSave()
                refresh.mutate()
              }}
            >
              刷新依赖
            </Button>
          )}
        />
      )}

      {/* 诊断条：编译状态用标签表达，具体错误在标签下方单行横向滚动展开 */}
      {errorCount > 0 && (
        <div className="cn-dsl-diag-bar" role="status">
          <ExperimentOutlined />
          {diagnostics.map((item, index) => (
            <div key={`${item.line}-${item.col}-${index}`} className="cn-dsl-diag-item">
              <Tag color="error" style={{ marginInlineEnd: 4 }}>第{item.line}行</Tag>
              <Text type="danger">{item.message}</Text>
            </div>
          ))}
        </div>
      )}

      {/* 左右两栏（可拖分栏）：编辑器 / 预览各自内置滚动，页面不整体滚动 */}
      <div
        ref={workbenchRef}
        className="cn-dsl-workbench"
        data-testid="design-workbench"
        style={narrow
          ? undefined
          : { gridTemplateColumns: `minmax(0, ${split}fr) 6px minmax(0, ${100 - split}fr)` }}
      >
        <div className="cn-dsl-pane cn-dsl-pane--editor">
          <div className="cn-dsl-editor-host">
            {isLoading ? <Skeleton active /> : (
              <DslEditor
                value={content}
                onChange={(next) => { setContent(next); setSaveError(''); setAutoSaveState('idle') }}
                diagnostics={diagnostics}
                placeholder="param width = 80&#10;box(size = [width, 40, 12])"
                readOnly={isViewer || narrow}
                fetchParts={fetchParts}
                fetchLibrary={fetchLibrary}
                // 原文回填完成后才定位，避免首帧空文档把行号钳到第 1 行
                revealLine={contentReady ? revealLine : undefined}
              />
            )}
          </div>
        </div>

        {!narrow && (
          <div
            className="cn-dsl-splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整编辑器与预览宽度"
            data-testid="design-splitter"
            onPointerDown={onSplitterDown}
            onPointerMove={onSplitterMove}
            onPointerUp={onSplitterUp}
            onPointerCancel={onSplitterUp}
          />
        )}

        <div className="cn-dsl-pane cn-dsl-pane--preview">
          <div className="cn-dsl-viewport">
            <div className="cn-dsl-preview-host">
              <Suspense fallback={<Skeleton active style={{ height: '100%' }} />}>
                <PreviewCanvas
                  ir={preview.ir}
                  onStats={setStats}
                  onViewportApi={onViewportApi}
                  onFirstFrame={() => setFirstFrameReady(true)}
                  evalOptions={previewPrefs}
                  cacheScope={cacheScope}
                />
              </Suspense>
              {/* 求值载入层（需求 0192 C4–C8）：CSG 求值期间给明确反馈，避免黑底空画布被误认为出错。
                  三态：无 IR（实心）/ 骨架中（半透明，几何已在后台逐帧出现）/ 完成（卸载）。
                  pointer-events: none —— 骨架可见时用户仍能拖拽旋转（D4），「能操作」比进度条更能消解疑虑。 */}
              {previewLoading && (
                <div
                  className={`cn-dsl-preview-loading${preview.ir ? ' is-partial' : ' is-empty'}`}
                  data-testid="design-preview-loading"
                  role="status"
                  aria-live="polite"
                >
                  <Spin size="small" />
                  <span className="cn-dsl-preview-loading-text" data-testid="design-preview-loading-text">
                    {preview.ir ? '正在计算几何…' : '正在编译…'}
                  </span>
                  <span className="cn-dsl-preview-loading-elapsed" data-testid="design-preview-loading-elapsed">
                    {waitSeconds} s
                  </span>
                  {/* 超时文案分级（C8）：不做假进度条（D5），只给「为什么慢 + 能做什么」 */}
                  {waitSeconds >= 5 && (
                    <span className="cn-dsl-preview-loading-hint" data-testid="design-preview-loading-hint">
                      复杂模型首次计算较慢，可先查看结构树
                    </span>
                  )}
                  {waitSeconds >= 15 && (
                    <span className="cn-dsl-preview-loading-hint" data-testid="design-preview-loading-hint-slow">
                      可降低布尔运算中图元的 fn 分段数或简化布尔层级
                    </span>
                  )}
                </div>
              )}
            </div>
            {/* 视口悬浮工具条（C3）：七向定向 / 布满 / 网格 */}
            <div className="cn-dsl-viewport-toolbar" data-testid="design-viewport-toolbar">
              <Dropdown
                trigger={['click']}
                menu={{
                  items: VIEW_PRESETS.map(preset => ({ key: preset.key, label: preset.label })),
                  onClick: ({ key }) => viewportApiRef.current?.orientTo(key as ViewOrientation),
                }}
              >
                <Button size="small" type="text" icon={<CompassOutlined />} aria-label="视图定向">
                  定向
                </Button>
              </Dropdown>
              <Tooltip title="布满视图">
                <Button
                  size="small"
                  type="text"
                  icon={<ExpandOutlined />}
                  aria-label="布满视图"
                  onClick={() => viewportApiRef.current?.fit()}
                />
              </Tooltip>
              <Tooltip title={gridVisible ? '隐藏网格' : '显示网格'}>
                <Button
                  size="small"
                  type={gridVisible ? 'text' : 'default'}
                  icon={<BorderOutlined />}
                  aria-label="网格显示开关"
                  aria-pressed={gridVisible}
                  data-testid="design-grid-toggle"
                  onClick={toggleGrid}
                />
              </Tooltip>
              {/* 预览精度（需求 0194 C1 / C3）：两个开关都只影响预览，导出始终全精度 */}
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    {
                      key: 'lod',
                      label: `预览精度：${previewPrefs.lod ? '快速（fn ≤ 24）' : '完整（跟随 fn）'}`,
                    },
                    {
                      key: 'jitter',
                      label: `共面自愈微偏移：${previewPrefs.jitter ? '开' : '关'}`,
                    },
                  ],
                  selectable: true,
                  selectedKeys: [
                    ...(previewPrefs.lod ? ['lod'] : []),
                    ...(previewPrefs.jitter ? ['jitter'] : []),
                  ],
                  onClick: ({ key }) => {
                    if (key === 'lod') setPreviewPrefs({ lod: !previewPrefs.lod })
                    else setPreviewPrefs({ jitter: !previewPrefs.jitter })
                  },
                }}
              >
                <Button
                  size="small"
                  type={previewPrefs.lod ? 'text' : 'default'}
                  icon={<ThunderboltOutlined />}
                  aria-label="预览精度"
                  data-testid="design-preview-precision"
                >
                  {previewPrefs.lod ? '快速' : '完整'}
                </Button>
              </Dropdown>
            </div>
            {/* 视口状态条（C4）：单位取 IR 显式声明（D5），统计来自 onStats；
                隐藏非空时追加「隐藏 N · 全部显示」入口（0193 C4） */}
            <div className="cn-dsl-statusbar" data-testid="design-statusbar">
              {/* 求值中显示「计算中…」而非「节点 0 · 三角 0」（0192 C7）：后者会被读成「模型是空的」 */}
              {previewLoading
                ? `${preview.ir?.units.length ?? '—'} · 计算中…`
                : `${preview.ir?.units.length ?? '—'} · 节点 ${stats.nodes} · 三角 ${stats.triangles}`}
              {/* 预览精度读数（需求 0194 C7）：只在快速档显示，避免被读成「模型就这么糙」 */}
              {!previewLoading && previewPrefs.lod && (
                <>
                  {' · '}
                  <span data-testid="design-preview-lod-badge">预览快速档</span>
                </>
              )}
              {hiddenIndices.length > 0 && (
                <>
                  {' · '}
                  <span className="cn-dsl-statusbar-hidden" data-testid="design-hidden-count">隐藏 {hiddenIndices.length}</span>
                  <Button
                    type="link"
                    size="small"
                    className="cn-dsl-statusbar-showall"
                    icon={<EyeInvisibleOutlined />}
                    data-testid="design-show-all"
                    onClick={() => clearHiddenKeys(designId)}
                  >
                    全部显示
                  </Button>
                </>
              )}
            </div>
          </div>
          <DesignParamsPanel
            params={params}
            constraints={preview.ir?.constraints ?? []}
            overrides={overrides}
            collapsed={paramsCollapsed}
            onToggleCollapsed={toggleParamsCollapsed}
            onParamChange={onParamChange}
            onReset={() => setOverrides({})}
            onReveal={revealSourceLine}
          />
        </div>
      </div>

      {/* 版本历史侧栏：列表 → 选中版本回看原文 + 恢复入口（viewer 只读） */}
      <Drawer
        title={viewingVersion
          ? `版本回看：v${viewingVersion.version_number}`
          : `版本历史（${versions.length}）`}
        open={historyOpen}
        size={460}
        onClose={closeHistory}
        footer={viewingVersion != null && !isViewer ? (
          <Space>
            <Popconfirm
              title={`以 v${viewingVersion.version_number} 原文重新编译并保存为新版本？`}
              onConfirm={() => restore.mutate()}
            >
              <Button
                type="primary"
                danger
                icon={<RollbackOutlined />}
                loading={restore.isPending}
                disabled={autoSave.isPending || save.isPending || refresh.isPending}
              >
                恢复此版本
              </Button>
            </Popconfirm>
            <Button onClick={() => setViewingVersion(null)}>返回列表</Button>
          </Space>
        ) : null}
      >
        {viewingVersion == null ? (
          versions.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无版本" />
          ) : (
            <div className="cn-dsl-version-list">
              {versionGroups.map(group => {
                const first = group.items[0]
                if (first.change_type !== 'auto') return renderVersionRow(first)
                const expanded = !!expandedAutoGroups[group.key]
                const numbers = group.items.map(item => item.version_number)
                return (
                  <div key={group.key} className="cn-dsl-version-group">
                    <Button
                      type="text"
                      block
                      className="cn-dsl-version-row cn-dsl-version-row--auto"
                      aria-expanded={expanded}
                      data-testid={`design-auto-group-${group.key}`}
                      onClick={() => toggleAutoGroup(group.key)}
                    >
                      <Tag color="default" style={{ marginInlineEnd: 8 }}>
                        {group.items.length} 个检查点
                      </Tag>
                      <span className="cn-dsl-version-text">
                        v{Math.min(...numbers)} – v{Math.max(...numbers)}
                      </span>
                      <Text type="secondary" className="cn-dsl-version-time">
                        {expanded ? '收起' : '展开'}
                      </Text>
                    </Button>
                    {expanded && group.items.map(renderVersionRow)}
                  </div>
                )
              })}
            </div>
          )
        ) : (
          <>
            <Space size={8} wrap style={{ marginBottom: 8 }}>
              <Tag>第 {viewingVersion.version_number} 版</Tag>
              <Tag
                color={VERSION_TYPE_COLOR[viewingVersion.change_type] ?? 'default'}
                className={`cn-dsl-version-type cn-dsl-version-type--${viewingVersion.change_type}`}
              >
                {VERSION_TYPE_LABEL[viewingVersion.change_type] ?? viewingVersion.change_type}
              </Tag>
              <Text type="secondary">
                {formatDateTime(viewingDetail?.created_at ?? viewingVersion.created_at)}
              </Text>
            </Space>
            {viewingDetail?.comment && <Text type="secondary">备注：{viewingDetail.comment}</Text>}
            {viewingDetail && viewingDetail.dependencies.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <Text type="secondary">依赖快照：</Text>
                <Space size={4} wrap>
                  {viewingDetail.dependencies.map(dep => (
                    <Tag key={dep.file_key}>{dep.file_key}@v{dep.version_number}</Tag>
                  ))}
                </Space>
              </div>
            )}
            {/* 版本 DIFF（C6）：默认本版 vs 上一版，可任选两版；摘要先于文本差异 */}
            <div className="cn-dsl-diff-controls">
              <Select
                size="small"
                value={diffBase}
                options={versionOptions}
                aria-label="对比基准版本"
                data-testid="design-diff-base"
                onChange={setDiffBase}
              />
              <Text type="secondary">→</Text>
              <Select
                size="small"
                value={diffHead}
                options={versionOptions}
                aria-label="对比目标版本"
                data-testid="design-diff-head"
                onChange={setDiffHead}
              />
            </div>
            {versionDiff && (
              <div className="cn-dsl-diff-summary" data-testid="design-version-diff-summary">
                {versionDiff.summary.available ? (
                  <Space direction="vertical" size={2}>
                    <Text data-testid="design-diff-params">
                      参数 +{versionDiff.summary.params.added.length}
                      {' / -'}{versionDiff.summary.params.removed.length}
                      {' / ~'}{versionDiff.summary.params.changed.length}
                      {versionDiff.summary.params.changed.length > 0
                        && `（${versionDiff.summary.params.changed.map(item => item.name).join('、')}）`}
                    </Text>
                    <Text>
                      节点 {versionDiff.summary.nodes.base} → {versionDiff.summary.nodes.head}
                    </Text>
                    <Text>
                      顶层装配 +{versionDiff.summary.assemblies.added.length}
                      {' / -'}{versionDiff.summary.assemblies.removed.length}
                    </Text>
                  </Space>
                ) : (
                  <Text type="secondary">该版本缺少结构快照，仅显示文本差异</Text>
                )}
              </div>
            )}
            {diffLoading ? (
              <Skeleton active paragraph={{ rows: 4 }} />
            ) : (
              <DocumentDiffView
                diff={versionDiff?.diff ?? ''}
                baseLabel={`v${diffBase}`}
                headLabel={`v${diffHead}`}
              />
            )}
            {viewingLoading ? (
              <Skeleton active />
            ) : (
              <pre data-testid="design-version-content" className="cn-dsl-version-pre">
                {viewingDetail?.content ?? ''}
              </pre>
            )}
          </>
        )}
      </Drawer>

      {/* 依赖面板：库引用锁定版本 / 可见性 / 升级（ADR 0118 P1） */}
      <Drawer
        title="复用模块引用"
        open={libraryPanelOpen}
        size={420}
        onClose={() => setLibraryPanelOpen(false)}
      >
        {libraryRefsLoading ? (
          <Skeleton active />
        ) : libraryRefs.length === 0 ? (
          <Empty description="当前设计未引用复用模块" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            {libraryRefs.map(item => (
              <div
                key={item.module_id}
                data-testid={`design-library-ref-${item.module_id}`}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
                  border: '1px solid var(--cn-border-color, #f0f0f0)', borderRadius: 8,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>
                    <Text strong>{item.name}</Text>
                    <Tag variant="filled" style={{ marginLeft: 6 }}>v{item.version_number}</Tag>
                    <Tag variant="filled" color={LIBRARY_VISIBILITY_META[item.visibility]?.color ?? 'default'}>
                      {LIBRARY_VISIBILITY_META[item.visibility]?.text ?? '私有'}
                    </Tag>
                    {item.is_archived && <Tag variant="filled" color="red">已归档</Tag>}
                  </div>
                  <Text type="secondary" code>{item.module_key}</Text>
                  {item.has_update && (
                    <Text type="secondary"> · 最新 v{item.latest_version}</Text>
                  )}
                </div>
                {!isViewer && item.has_update && (
                  <Button
                    size="small"
                    icon={<ArrowUpOutlined />}
                    data-testid={`design-library-upgrade-${item.module_id}`}
                    loading={save.isPending}
                    onClick={() => upgradeLibraryRef(item)}
                  >
                    升级
                  </Button>
                )}
              </div>
            ))}
          </Space>
        )}
      </Drawer>

      <Suspense fallback={null}>
        <PublishModuleModal
          open={publishOpen}
          wid={wid}
          designId={detail?.id ?? 0}
          defaultName={detail?.title ?? ''}
          defaultDescription={detail?.description ?? ''}
          onClose={() => setPublishOpen(false)}
          onPublished={() => {
            libraryCache.current = null
            void queryClient.invalidateQueries({ queryKey: ['design-library'] })
          }}
        />
      </Suspense>
    </div>
  )
}
