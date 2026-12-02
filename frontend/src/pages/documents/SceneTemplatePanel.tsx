/**
 * 白板模板面板（ADR 0203 P3 / D8）：只读内置库 + 「用它新建白板」。
 *
 * 本期**没有**自定义模板：模板是后端代码常量（`services/scene_builtins.py`），
 * 不入库、无写端点、不进备份。因此本面板刻意只有三类动作：
 * 选中预览、用它新建白板、导出场景 JSON（便于离线备份 / 迁移）。
 *
 * 缩略图用前端静态 SVG 渲染器现算（`sceneSvg.ts`），服务端不存 SVG——
 * 既避免用户可控 SVG 面（D15），也避免模板列表加载引擎（I5）。
 */
import { useMemo, useState } from 'react'
import { Button, Empty, Input, Space, Spin, Tag, Typography, message } from 'antd'
import {
  DownloadOutlined,
  DownOutlined,
  FileTextOutlined,
  HighlightOutlined,
  PlusOutlined,
  RightOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { sceneTemplateApi, type BuiltinSceneTemplate } from '@/api/sceneTemplates'
import { documentsApi } from '@/api/documents'
import CnListMeta from '@/components/CnListMeta'
import SectionBox from '@/components/SectionBox'
import TemplateListBox from '@/components/Template/TemplateListBox'
import { SPACE } from '@/theme/tokens'
import { sceneSvgDataUrl } from './scene/sceneSvg'
import { sceneSummary } from './scene/sceneSvg'
import { parseScene } from './scene/sceneModel'
// 面板样式随本页 chunk 加载（docs/DESIGN_SYSTEM.md §1.1），不占首屏 CSS
import './SceneTemplatePanel.css'

const { Text } = Typography

export default function SceneTemplatePanel() {
  const { wid } = useParams()
  const workspaceId = Number(wid)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [selectedRef, setSelectedRef] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const libraryQuery = useQuery({
    queryKey: ['scene-templates-builtin', workspaceId],
    queryFn: () => sceneTemplateApi.listBuiltin(workspaceId),
    enabled: Number.isFinite(workspaceId),
  })

  const categories = useMemo(() => libraryQuery.data?.categories ?? [], [libraryQuery.data])
  const allTemplates = useMemo(() => categories.flatMap(c => c.templates), [categories])

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return categories
    return categories
      .map(category => ({
        ...category,
        templates: category.templates.filter(
          t =>
            t.name.toLowerCase().includes(kw) ||
            t.description.toLowerCase().includes(kw) ||
            t.key.toLowerCase().includes(kw),
        ),
      }))
      .filter(category => category.templates.length > 0)
  }, [categories, keyword])

  const selected: BuiltinSceneTemplate | null = useMemo(
    () => allTemplates.find(t => t.ref === selectedRef) ?? allTemplates[0] ?? null,
    [allTemplates, selectedRef],
  )

  const createMut = useMutation({
    mutationFn: (template: BuiltinSceneTemplate) =>
      documentsApi.create(workspaceId, {
        title: template.name,
        content: template.scene_json,
        content_type: 'scene',
      }),
    onSuccess: doc => {
      message.success('白板已创建')
      void qc.invalidateQueries({ queryKey: ['documents', workspaceId] })
      navigate(`/w/${workspaceId}/documents/${doc.id}`)
    },
    onError: () => message.error('创建失败'),
  })

  function exportJson(template: BuiltinSceneTemplate) {
    const blob = new Blob([template.scene_json], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${template.name}.excalidraw`
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const preview = useMemo(() => {
    if (!selected) return null
    const summary = sceneSummary(selected.scene_json)
    const parsed = parseScene(selected.scene_json)
    // 一律走 data URL + <img>：img 上下文不执行脚本（D15），禁 dangerouslySetInnerHTML
    return { summary, valid: parsed.ok, url: sceneSvgDataUrl(selected.scene_json, { width: 960, background: 'transparent' }) }
  }, [selected])

  return (
    <div className="cn-page" data-testid="scene-template-page">
      <header className="cn-page-head">
        <div className="cn-page-head-main">
          <span className="cn-page-head-icon" aria-hidden><HighlightOutlined /></span>
          <div className="cn-page-head-text">
            <h1 className="cn-page-head-title">白板模板</h1>
            <div className="cn-page-head-sub">内置模板随应用发布、只读；选中后可新建白板或导出 JSON 备份</div>
          </div>
        </div>
        <div className="cn-page-head-actions">
          <Tag>内置</Tag>
        </div>
      </header>

      <div className="cn-doc-tpl-split">
        <div style={{ minWidth: 0 }}>
          <TemplateListBox
            icon={<UnorderedListOutlined />}
            count={allTemplates.length}
            testId="scene-template-list"
            empty={<Empty description="还没有内置模板" />}
          >
            <div className="cn-scene-tpl-search">
              <Input.Search
                placeholder="过滤模板…"
                allowClear
                value={keyword}
                onChange={e => setKeyword(e.target.value)}
                // testid 落在内层 input：Search 的外层是 div，fireEvent.change 无法设置值
                data-testid="scene-template-search"
              />
            </div>
            {libraryQuery.isLoading ? (
              <div className="cn-state">
                <Spin />
              </div>
            ) : filtered.length === 0 ? (
              <Empty description="没有匹配的模板" />
            ) : (
              filtered.map(category => {
                const isCollapsed = !!collapsed[category.key]
                return (
                  <div key={category.key} data-testid={`scene-tpl-group-${category.key}`}>
                    <button
                      type="button"
                      className="cn-doc-tpl-group"
                      aria-expanded={!isCollapsed}
                      data-testid={`scene-tpl-group-toggle-${category.key}`}
                      onClick={() =>
                        setCollapsed(prev => ({ ...prev, [category.key]: !prev[category.key] }))
                      }
                    >
                      <span className="cn-doc-tpl-group-title">
                        {isCollapsed ? <RightOutlined /> : <DownOutlined />}
                        {category.name}
                      </span>
                      <span>{category.templates.length}</span>
                    </button>
                    {!isCollapsed &&
                      category.templates.map(template => {
                        const active = selected?.ref === template.ref
                        return (
                          <div
                            key={template.ref}
                            role="button"
                            tabIndex={0}
                            className={[
                              'cn-qc-row',
                              'cn-qc-row--selectable',
                              active ? 'cn-qc-row--active' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            onClick={() => setSelectedRef(template.ref)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                setSelectedRef(template.ref)
                              }
                            }}
                            data-testid={`scene-tpl-item-${template.key}`}
                          >
                            <CnListMeta
                              avatar={<FileTextOutlined />}
                              title={
                                <span className="cn-doc-tpl-row-title">
                                  <Text strong={active}>{template.name}</Text>
                                  <Tag>内置</Tag>
                                </span>
                              }
                              description={template.description}
                            />
                          </div>
                        )
                      })}
                  </div>
                )
              })
            )}
          </TemplateListBox>
        </div>

        <div style={{ minWidth: 0 }}>
          <SectionBox
            title={
              selected ? <span data-testid="scene-tpl-name">{selected.name}</span> : '模板预览'
            }
            icon={<HighlightOutlined />}
            testId="scene-template-detail"
            extra={
              selected ? (
                <Space size={SPACE.sm}>
                  <Tag data-testid="scene-tpl-ref">内置 · {selected.name}</Tag>
                  <Button
                    size="small"
                    type="primary"
                    icon={<PlusOutlined />}
                    loading={createMut.isPending}
                    onClick={() => createMut.mutate(selected)}
                    data-testid="scene-tpl-create"
                  >
                    用它新建白板
                  </Button>
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    onClick={() => exportJson(selected)}
                    data-testid="scene-tpl-export"
                  >
                    导出 JSON
                  </Button>
                </Space>
              ) : null
            }
          >
            {!selected ? (
              <Empty description="选择一个模板查看详情" />
            ) : (
              <div className="cn-scene-tpl-detail-body">
                <div className="cn-scene-tpl-detail-meta" data-testid="scene-tpl-meta">
                  {preview?.valid
                    ? `${preview.summary.elements} 个元素 · ${preview.summary.texts} 个文本卡片`
                    : '模板正文无法解析'}
                </div>
                <div className="cn-scene-tpl-preview" data-testid="scene-tpl-preview">
                  {preview?.url ? <img src={preview.url} alt={`${selected.name} 预览`} /> : <Empty description="无预览" />}
                </div>
              </div>
            )}
          </SectionBox>
        </div>
      </div>
    </div>
  )
}
