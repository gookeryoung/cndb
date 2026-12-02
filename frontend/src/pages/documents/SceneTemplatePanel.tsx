/**
 * 白板模板面板（ADR 0203 P3 / D8）：只读内置库 + 「用它新建白板」。
 *
 * 本期**没有**自定义模板：模板是后端代码常量（`services/scene_builtins.py`），
 * 不入库、无写端点、不进备份。因此本面板刻意只有三类动作：
 * 选中预览、用它新建白板、导出场景 JSON（便于离线备份 / 迁移）。
 *
 * 缩略图用前端静态 SVG 渲染器现算（`sceneSvg.ts`），服务端不存 SVG——
 * 既避免用户可控 SVG 面（D15），也避免模板列表加载引擎（I5）。
 *
 * 页头 / 双栏 / 分组头 / 行统一走公共原语（ADR 0213 P2 试点）。
 */
import { useMemo, useState } from 'react'
import { Button, Empty, Input, Space, Spin, Tag, message } from 'antd'
import {
  DownloadOutlined,
  FileTextOutlined,
  HighlightOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { sceneTemplateApi, type BuiltinSceneTemplate } from '@/api/sceneTemplates'
import { documentsApi } from '@/api/documents'
import PageHead from '@/components/PageHead'
import SectionBox from '@/components/SectionBox'
import TemplateGroupHeader from '@/components/Template/TemplateGroupHeader'
import TemplateListBox from '@/components/Template/TemplateListBox'
import TemplateRow from '@/components/Template/TemplateRow'
import TemplateSplit from '@/components/Template/TemplateSplit'
import { SPACE } from '@/theme/tokens'
import { sceneSvgDataUrl } from './scene/sceneSvg'
import { sceneSummary } from './scene/sceneSvg'
import { parseScene } from './scene/sceneModel'
// 面板样式随本页 chunk 加载（docs/DESIGN_SYSTEM.md §1.1），不占首屏 CSS
import './SceneTemplatePanel.css'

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

  const listBox = (
    <TemplateListBox
      icon={<UnorderedListOutlined />}
      count={allTemplates.length}
      testId="scene-template-list"
      empty={<Empty description="还没有内置模板" />}
      toolbar={
        <Input.Search
          placeholder="过滤模板…"
          allowClear
          value={keyword}
          onChange={e => setKeyword(e.target.value)}
          // testid 落在内层 input：Search 的外层是 div，fireEvent.change 无法设置值
          data-testid="scene-template-search"
        />
      }
    >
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
              <TemplateGroupHeader
                label={category.name}
                count={category.templates.length}
                collapsed={isCollapsed}
                onToggle={() =>
                  setCollapsed(prev => ({ ...prev, [category.key]: !prev[category.key] }))
                }
                testId={`scene-tpl-group-toggle-${category.key}`}
              />
              {!isCollapsed &&
                category.templates.map(template => (
                  <TemplateRow
                    key={template.ref}
                    active={selected?.ref === template.ref}
                    icon={<FileTextOutlined />}
                    title={template.name}
                    tags={<Tag>内置</Tag>}
                    description={template.description}
                    testId={`scene-tpl-item-${template.key}`}
                    onClick={() => setSelectedRef(template.ref)}
                  />
                ))}
            </div>
          )
        })
      )}
    </TemplateListBox>
  )

  const detailBox = (
    <SectionBox
      title={selected ? <span data-testid="scene-tpl-name">{selected.name}</span> : '模板预览'}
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
  )

  return (
    <div className="cn-page" data-testid="scene-template-page">
      <PageHead
        icon={<HighlightOutlined />}
        title="白板模板"
        subtitle="内置模板随应用发布、只读；选中后可新建白板或导出 JSON 备份"
        actions={<Tag>内置</Tag>}
      />
      <TemplateSplit sidebar={listBox} detail={detailBox} />
    </div>
  )
}
