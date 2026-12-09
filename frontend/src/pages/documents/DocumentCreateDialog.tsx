/** 新建文档统一弹窗（需求 0250）—— 列表页与左栏结构树共用同一个组件.
 *
 * 为什么收成一个弹窗：0250 之前「模板」是并列入口（下拉里的「从模板新建 ▸」+ 独立模板弹层 +
 * 跳模板页再点「用它新建」），同一个动作有 5 条路径。本组件把入口收成「新建 → 弹窗」，弹窗内
 * 先选类别（左侧竖栏），右侧同屏列该类别下的模板卡片，首格恒为「空白」。
 *
 * 反转的既有决策（显式留档，见需求 0250）：
 * - 0234 C5「从模板新建 ▸ 子菜单」：删除，模板改为类别面板内的卡片；
 * - 0241 C2「弹窗默认 Markdown」：默认改为**白板**（0250 需求方指定）；
 * - 0241 C7「模板子菜单保持独立」：删除。
 *
 * 载荷映射仍走 `docCreateTypes.ts`（单一来源），后端与 `?kind=` 契约零改动（0250 C5 / C7）。
 *
 * 0252（表现层精简，反转 0250 Q4）：弹窗不再收「初始 Markdown 内容」；选中模板后
 * 就地给出**模板预览**（Markdown / 白板 SVG / 流程图只读查看器），预览模块整体懒加载（H31）。
 */

import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Button, Empty, Input, Modal, Segmented, Skeleton, Space, Spin, Typography, message,
} from 'antd'
import {
  AppstoreOutlined,
  BranchesOutlined as MindmapIcon,
  FileTextOutlined as MdIcon,
  HighlightOutlined as SceneIcon,
  PartitionOutlined as BpmnIcon,
  PlaySquareOutlined as SlideIcon,
  SnippetsOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { contentTemplateApi } from '@/api'
import { documentsApi } from '@/api/documents'
import { bpmnTemplateApi } from '@/api/bpmnTemplates'
import { slidesTemplateApi } from '@/api/slidesTemplates'
import { sceneTemplateApi } from '@/api/sceneTemplates'
import type { DocumentItem } from '@/api/documents'
import { useResponsive } from '@/hooks/useResponsive'
import { createEmptyBpmn } from './bpmn/bpmnDocument'
import { createEmptyScene } from './scene/sceneValidate'
import { createMindmapDoc } from './docMindmap'
import { createEmptyDeck, serializeDeck } from './slides/deckSchema'
import {
  DEFAULT_DOC_CREATE_TYPE,
  DOC_CREATE_TYPES,
  contentTypeForCreate,
  hasTemplateSource,
  type DocCreateType,
} from './docCreateTypes'
import { templateIcon } from './templateIcon'

const { Text } = Typography

/** 模板预览整体懒加载：Markdown 渲染链与 bpmn-js 都不能进常驻 chunk（H31） */
const TemplatePreview = lazy(() => import('./DocumentTemplatePreview'))

const TYPE_ICONS: Record<DocCreateType, React.ReactNode> = {
  markdown: <MdIcon />,
  scene: <SceneIcon />,
  bpmn: <BpmnIcon />,
  slides: <SlideIcon />,
  mindmap: <MindmapIcon />,
}

/** 类别短名（移动端分段器 / 「空白 X」/ 占位符用；左栏用 `DOC_CREATE_TYPES` 的 label） */
const SHORT_LABEL: Record<DocCreateType, string> = {
  markdown: '文档',
  scene: '白板',
  bpmn: '流程图',
  slides: '演示文稿',
  mindmap: '思维导图',
}

const TITLE_PLACEHOLDER: Record<DocCreateType, string> = {
  markdown: '文档标题',
  scene: '白板名称',
  bpmn: '流程图名称',
  slides: '演示文稿标题',
  mindmap: '思维导图标题',
}

/** 模板卡片归一化后的形状：三类模板库字段不同，只在「建库」这一层抹平 */
interface CreateTemplate {
  /** 稳定 key（`content-7` / `content-builtin:xxx` / `scene-builtin:xxx` / `bpmn-builtin:xxx`） */
  key: string
  name: string
  description: string
  icon: string
  /** 分组标题（内置分类名 / 「我的模板」） */
  group: string
  builtin: boolean
  content: string
  contentType: 'markdown' | 'scene' | 'bpmn' | 'slides'
  exportTemplateRef: string | null
  searchText: string
}

interface TemplateGroup {
  key: string
  name: string
  items: CreateTemplate[]
}

export interface DocumentCreateDialogProps {
  open: boolean
  workspaceId: number
  /** 新文档的父级（左树右键「新建子文档」传节点 id；列表页传当前层级） */
  parentId: number | null
  /** 父级标题：树内标题显示「在「X」下新建」 */
  parentTitle?: string | null
  /** 外部预填标题（命令面板 / 知识图谱 ?title=） */
  initialTitle?: string
  onClose: () => void
  onCreated: (doc: DocumentItem) => void
}

export default function DocumentCreateDialog({
  open, workspaceId, parentId, parentTitle, initialTitle, onClose, onCreated,
}: DocumentCreateDialogProps) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { isMobile } = useResponsive()

  const [type, setType] = useState<DocCreateType>(DEFAULT_DOC_CREATE_TYPE)
  const [title, setTitle] = useState('')
  // 用户手改过标题后，切换模板不再覆盖（否则「先填标题再挑模板」会被改名）
  const [titleDirty, setTitleDirty] = useState(false)
  const [templateKey, setTemplateKey] = useState<string | null>(null)
  const [keyword, setKeyword] = useState('')

  /** 每次打开复位：类别回默认（0250：白板）、清空模板 / 搜索，只保留外部预填标题 */
  useEffect(() => {
    if (!open) return
    setType(DEFAULT_DOC_CREATE_TYPE)
    setTitle(initialTitle ?? '')
    setTitleDirty(false)
    setTemplateKey(null)
    setKeyword('')
  }, [open, initialTitle])

  // 模板库按类别懒加载：只看当前类别的模板，打开 / 切换类别才请求，React Query 缓存去重
  const wantTemplates = open && hasTemplateSource(type)
  const contentQuery = useQuery({
    queryKey: ['content-templates', workspaceId],
    queryFn: () => contentTemplateApi.list(workspaceId),
    enabled: wantTemplates && type === 'markdown',
  })
  const contentBuiltinQuery = useQuery({
    queryKey: ['content-templates-builtin', workspaceId],
    queryFn: () => contentTemplateApi.listBuiltin(workspaceId),
    enabled: wantTemplates && type === 'markdown',
    staleTime: Infinity,
  })
  const sceneBuiltinQuery = useQuery({
    queryKey: ['scene-templates-builtin', workspaceId],
    queryFn: () => sceneTemplateApi.listBuiltin(workspaceId),
    enabled: wantTemplates && type === 'scene',
    staleTime: Infinity,
  })
  const bpmnBuiltinQuery = useQuery({
    queryKey: ['bpmn-templates-builtin', workspaceId],
    queryFn: () => bpmnTemplateApi.listBuiltin(workspaceId),
    enabled: wantTemplates && type === 'bpmn',
    staleTime: Infinity,
  })
  const slidesBuiltinQuery = useQuery({
    queryKey: ['slides-templates-builtin', workspaceId],
    queryFn: () => slidesTemplateApi.listBuiltin(workspaceId),
    enabled: wantTemplates && type === 'slides',
    staleTime: Infinity,
  })
  /** 自定义演示文稿模板（ADR 0254 P2）：与内置库分开取，底部并入「我的模板」分组 */
  const slidesCustomQuery = useQuery({
    queryKey: ['slides-templates', workspaceId],
    queryFn: () => slidesTemplateApi.list(workspaceId),
    enabled: wantTemplates && type === 'slides',
    staleTime: 0,
  })

  /** 当前类别的模板分组：内置分类在前，「我的模板」在后（与既有模板弹层顺序一致） */
  const groups = useMemo<TemplateGroup[]>(() => {
    if (type === 'markdown') {
      const builtin: TemplateGroup[] = (contentBuiltinQuery.data?.categories ?? []).map(category => ({
        key: `builtin-${category.key}`,
        name: category.name,
        items: category.templates.map(t => ({
          key: `content-${t.ref}`,
          name: t.name,
          description: t.description,
          icon: t.icon,
          group: category.name,
          builtin: true,
          content: t.content_markdown,
          contentType: 'markdown' as const,
          exportTemplateRef: t.export_template_ref,
          searchText: `${t.name} ${t.description} ${t.key}`.toLowerCase(),
        })),
      }))
      const custom = contentQuery.data?.items ?? []
      const customGroups: TemplateGroup[] = custom.length > 0
        ? [{
          key: 'custom',
          name: '我的模板',
          items: custom.map(t => ({
            key: `content-${t.id}`,
            name: t.name,
            description: t.description,
            icon: t.icon,
            group: '我的模板',
            builtin: false,
            content: t.content_markdown,
            contentType: 'markdown' as const,
            exportTemplateRef: t.export_template_ref,
            searchText: `${t.name} ${t.description}`.toLowerCase(),
          })),
        }]
        : []
      return [...builtin, ...customGroups]
    }
    if (type === 'scene') {
      return (sceneBuiltinQuery.data?.categories ?? []).map(category => ({
        key: `builtin-${category.key}`,
        name: category.name,
        items: category.templates.map(t => ({
          key: `scene-${t.ref}`,
          name: t.name,
          description: t.description,
          icon: t.icon,
          group: category.name,
          builtin: true,
          content: t.scene_json,
          contentType: 'scene' as const,
          exportTemplateRef: null,
          searchText: `${t.name} ${t.description} ${t.key}`.toLowerCase(),
        })),
      }))
    }
    if (type === 'slides') {
      const builtinGroups: TemplateGroup[] = (slidesBuiltinQuery.data?.categories ?? []).map(category => ({
        key: `builtin-${category.key}`,
        name: category.name,
        items: category.templates.map(t => ({
          key: `slides-${t.ref}`,
          name: t.name,
          description: t.description,
          icon: t.icon,
          group: category.name,
          builtin: true,
          content: t.deck_json,
          contentType: 'slides' as const,
          exportTemplateRef: null,
          searchText: `${t.name} ${t.description} ${t.key}`.toLowerCase(),
        })),
      }))
      const customSlides = slidesCustomQuery.data ?? []
      const customGroups: TemplateGroup[] =
        customSlides.length > 0
          ? [
              {
                key: 'custom-slides',
                name: '我的模板',
                items: customSlides.map(t => ({
                  key: `slides-custom-${t.id}`,
                  name: t.name,
                  description: t.description,
                  icon: t.icon,
                  group: '我的模板',
                  builtin: false,
                  content: t.deck_json,
                  contentType: 'slides' as const,
                  exportTemplateRef: null,
                  searchText: `${t.name} ${t.description}`.toLowerCase(),
                })),
              },
            ]
          : []
      return [...builtinGroups, ...customGroups]
    }
    if (type === 'bpmn') {
      return (bpmnBuiltinQuery.data?.categories ?? []).map(category => ({
        key: `builtin-${category.key}`,
        name: category.name,
        items: category.templates.map(t => ({
          key: `bpmn-${t.ref}`,
          name: t.name,
          description: t.description,
          icon: t.icon,
          group: category.name,
          builtin: true,
          content: t.bpmn_xml,
          contentType: 'bpmn' as const,
          exportTemplateRef: null,
          searchText: `${t.name} ${t.description} ${t.key}`.toLowerCase(),
        })),
      }))
    }
    // 思维导图没有模板库：只有「空白思维导图」骨架
    return []
  }, [
    type,
    contentQuery.data,
    contentBuiltinQuery.data,
    sceneBuiltinQuery.data,
    bpmnBuiltinQuery.data,
    slidesBuiltinQuery.data,
    slidesCustomQuery.data,
  ])

  const filteredGroups = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return groups.filter(g => g.items.length > 0)
    return groups
      .map(g => ({ ...g, items: g.items.filter(t => t.searchText.includes(kw)) }))
      .filter(g => g.items.length > 0)
  }, [groups, keyword])

  const templateTotal = useMemo(() => groups.reduce((sum, g) => sum + g.items.length, 0), [groups])
  const selectedTemplate = useMemo(
    () => groups.flatMap(g => g.items).find(t => t.key === templateKey) ?? null,
    [groups, templateKey],
  )

  const loading = (type === 'markdown' && (contentQuery.isLoading || contentBuiltinQuery.isLoading))
    || (type === 'scene' && sceneBuiltinQuery.isLoading)
    || (type === 'bpmn' && bpmnBuiltinQuery.isLoading)
    || (type === 'slides' && slidesBuiltinQuery.isLoading)
  const failed = (type === 'markdown' && (contentQuery.isError || contentBuiltinQuery.isError))
    || (type === 'scene' && sceneBuiltinQuery.isError)
    || (type === 'bpmn' && bpmnBuiltinQuery.isError)
    || (type === 'slides' && slidesBuiltinQuery.isError)
  const retry = () => {
    if (type === 'markdown') {
      void contentQuery.refetch()
      void contentBuiltinQuery.refetch()
    } else if (type === 'scene') {
      void sceneBuiltinQuery.refetch()
    } else if (type === 'bpmn') {
      void bpmnBuiltinQuery.refetch()
    } else if (type === 'slides') {
      void slidesBuiltinQuery.refetch()
    }
  }

  const changeType = (next: DocCreateType) => {
    setType(next)
    setTemplateKey(null)
    setKeyword('')
  }

  const pickBlank = () => setTemplateKey(null)

  const pickTemplate = (t: CreateTemplate) => {
    setTemplateKey(t.key)
    if (!titleDirty) setTitle(t.name)
  }

  const createMut = useMutation({
    mutationFn: () => {
      const finalTitle = title.trim()
      const payload = selectedTemplate
        ? {
          title: finalTitle,
          content: selectedTemplate.content,
          content_type: selectedTemplate.contentType,
          export_template_ref: selectedTemplate.exportTemplateRef,
          is_folder: false,
          parent_id: parentId,
        }
        : {
          title: finalTitle,
          // 空白正文按体裁生成：白板 / 流程图用各自的空白工厂（ADR 0203 C2 / ADR 0212 P1），
          // Markdown 空正文，思维导图给 mindmap 骨架（0252 C1：弹窗不再收正文）
          content: type === 'scene'
            ? createEmptyScene()
            : type === 'bpmn'
              ? createEmptyBpmn(finalTitle)
              : type === 'slides'
                ? serializeDeck(createEmptyDeck(finalTitle))
                : type === 'mindmap'
                  ? createMindmapDoc(finalTitle)
                  : '',
          content_type: contentTypeForCreate(type),
          export_template_ref: null,
          is_folder: false,
          parent_id: parentId,
        }
      return documentsApi.create(workspaceId, payload as Partial<DocumentItem> & { content?: string })
    },
    onSuccess: doc => {
      const label = doc.content_type === 'scene'
        ? '白板'
        : doc.content_type === 'bpmn'
          ? '流程图'
          : doc.content_type === 'slides'
            ? '演示文稿'
            : type === 'mindmap'
              ? '思维导图'
            : '文档'
      message.success(`${label}已创建`)
      setTitle('')
      setTemplateKey(null)
      void qc.invalidateQueries({ queryKey: ['documents', workspaceId] })
      onCreated(doc)
    },
    onError: () => message.error('创建失败'),
  })

  const rail = (
    <nav className="cn-dcn-rail" role="tablist" aria-label="文档类别" data-testid="doc-create-types">
      {DOC_CREATE_TYPES.map(opt => {
        const active = opt.value === type
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`doc-create-type-${opt.value}`}
            className={`cn-dcn-rail-item${active ? ' is-active' : ''}`}
            onClick={() => changeType(opt.value)}
          >
            <span className="cn-dcn-rail-icon">{TYPE_ICONS[opt.value]}</span>
            <span className="cn-dcn-rail-text">
              <Text strong={active} className="cn-dcn-rail-name">{opt.label}</Text>
              <Text type="secondary" className="cn-dcn-rail-desc">{opt.desc}</Text>
            </span>
          </button>
        )
      })}
    </nav>
  )

  return (
    <Modal
      open={open}
      title={parentTitle ? `在「${parentTitle}」下新建` : '新建文档'}
      onCancel={onClose}
      footer={null}
      width={isMobile ? '94vw' : 820}
      destroyOnHidden
    >
      <div className="cn-dcn" data-testid="doc-create-modal">
        {/* 移动端把左侧栏目折成顶部横向分段器（同一份数据，不复制选项） */}
        {isMobile && (
          <Segmented
            block
            className="cn-dcn-mobile-types"
            value={type}
            onChange={value => changeType(value as DocCreateType)}
            data-testid="doc-create-types-mobile"
            options={DOC_CREATE_TYPES.map(opt => ({ value: opt.value, label: SHORT_LABEL[opt.value] }))}
          />
        )}
        <div className="cn-dcn-body">
          {!isMobile && rail}
          <section className="cn-dcn-panel">
            <div className="cn-dcn-panel-head">
              <Text strong>{DOC_CREATE_TYPES.find(o => o.value === type)?.label}</Text>
              {hasTemplateSource(type) && (
                <Input
                  allowClear
                  size="small"
                  className="cn-dcn-search"
                  placeholder="搜索模板"
                  aria-label="搜索模板"
                  value={keyword}
                  data-testid="doc-create-template-search"
                  onChange={e => setKeyword(e.target.value)}
                />
              )}
            </div>

            {/* 网格始终渲染：「空白」是默认动作，模板库失败 / 加载中也不能把它挡掉 */}
            <div className="cn-dcn-grid" data-testid="doc-create-template-grid">
              {/* 首格恒为「空白」：默认动作零点击可达（同类应用的通用做法） */}
              <button
                type="button"
                data-testid="doc-create-blank"
                aria-pressed={selectedTemplate === null}
                className={`cn-dcn-card cn-dcn-card--blank${selectedTemplate === null ? ' is-active' : ''}`}
                onClick={pickBlank}
              >
                <span className="cn-dcn-card-icon"><AppstoreOutlined /></span>
                <span className="cn-dcn-card-name">空白{SHORT_LABEL[type]}</span>
                <span className="cn-dcn-card-desc">
                  {type === 'scene'
                    ? '从一张白纸开始画'
                    : type === 'bpmn'
                      ? '从空白流程图开始建模'
                      : type === 'mindmap'
                        ? '自动生成 mindmap 骨架'
                        : '不套模板，正文自己写'}
                </span>
              </button>

              {!loading && !failed && filteredGroups.map(group => (
                <div className="cn-dcn-group" key={group.key} data-testid={`doc-create-group-${group.key}`}>
                  <div className="cn-dcn-group-title" role="presentation">
                    <Text type="secondary" className="cn-dcn-group-name">{group.name}</Text>
                    <Text type="secondary" className="cn-dcn-group-count">{group.items.length}</Text>
                  </div>
                  {group.items.map(t => {
                    const active = t.key === templateKey
                    return (
                      <button
                        key={t.key}
                        type="button"
                        data-testid={`doc-create-template-${t.key}`}
                        aria-pressed={active}
                        className={`cn-dcn-card${active ? ' is-active' : ''}`}
                        onClick={() => pickTemplate(t)}
                      >
                        <span className="cn-dcn-card-icon">{templateIcon(t.icon, <SnippetsOutlined />)}</span>
                        <span className="cn-dcn-card-name">
                          {t.name}
                          {/* 内置库只读、随应用发布：与模板页「内置」徽标同口径（0234 C3） */}
                          {t.builtin && <span className="cn-dcn-card-badge">内置</span>}
                        </span>
                        <span className="cn-dcn-card-desc">{t.description || `${t.content.length} 字符`}</span>
                      </button>
                    )
                  })}
                </div>
              ))}

              {!loading && !failed && hasTemplateSource(type) && templateTotal === 0 && !keyword.trim() && (
                <div className="cn-dcn-empty" data-testid="doc-create-templates-empty">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={type === 'markdown' ? '还没有内容模板' : '还没有内置模板'}
                  >
                    {type === 'markdown' && (
                      <Button
                        size="small"
                        onClick={() => {
                          onClose()
                          navigate(`/w/${workspaceId}/documents/templates?kind=content`)
                        }}
                      >
                        去创建模板
                      </Button>
                    )}
                  </Empty>
                </div>
              )}
              {!loading && !failed && hasTemplateSource(type) && templateTotal > 0 && filteredGroups.length === 0 && (
                <div className="cn-dcn-empty" data-testid="doc-create-templates-nomatch">
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的模板" />
                </div>
              )}

              {loading && (
                <div className="cn-dcn-empty" data-testid="doc-create-templates-loading">
                  <Skeleton active title={false} paragraph={{ rows: 2 }} />
                </div>
              )}
              {failed && (
                <div className="cn-dcn-empty">
                  <Alert
                    type="error"
                    showIcon
                    title="模板加载失败"
                    action={<Button size="small" onClick={retry}>重试</Button>}
                  />
                </div>
              )}
            </div>

            {/* 0252 C2：不再放体裁长说明；差异信息由类别短提示 + 模板预览承担 */}

            {/* 选中模板就地预览（0252 C4）：共享 testid 供既有单测 / e2e 定位 */}
            {selectedTemplate && (
              <section className="cn-dcn-preview" data-testid="doc-create-selected-template">
                <div className="cn-dcn-preview-head">
                  <span className="cn-dcn-preview-icon">
                    {templateIcon(selectedTemplate.icon, <SnippetsOutlined />)}
                  </span>
                  <Text strong className="cn-dcn-preview-name">{selectedTemplate.name}</Text>
                  {selectedTemplate.builtin && <span className="cn-dcn-card-badge">内置</span>}
                  {selectedTemplate.description && (
                    <Text type="secondary" className="cn-dcn-preview-desc">
                      {selectedTemplate.description}
                    </Text>
                  )}
                  <Button size="small" type="link" onClick={pickBlank}>
                    改用空白{SHORT_LABEL[type]}
                  </Button>
                </div>
                <div className="cn-dcn-preview-body" data-testid="doc-create-template-preview">
                  <Suspense fallback={<div className="cn-dcn-preview-loading"><Spin size="small" /></div>}>
                    <TemplatePreview
                      name={selectedTemplate.name}
                      contentType={selectedTemplate.contentType}
                      content={selectedTemplate.content}
                      workspaceId={workspaceId}
                    />
                  </Suspense>
                </div>
              </section>
            )}
          </section>
        </div>

        <div className="cn-dcn-foot">
          <Input
            placeholder={TITLE_PLACEHOLDER[type]}
            aria-label="文档标题"
            value={title}
            autoFocus
            data-testid="doc-create-title"
            onChange={e => { setTitle(e.target.value); setTitleDirty(true) }}
            onPressEnter={() => { if (title.trim() && !createMut.isPending) createMut.mutate() }}
          />
          <Space size={8}>
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              loading={createMut.isPending}
              disabled={!title.trim()}
              data-testid="doc-create-submit"
              onClick={() => createMut.mutate()}
            >
              创建
            </Button>
          </Space>
        </div>
      </div>
    </Modal>
  )
}
