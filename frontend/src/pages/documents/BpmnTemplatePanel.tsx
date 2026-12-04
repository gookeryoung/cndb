/**
 * 流程图模板面板（ADR 0215 P1）：只读内置库 + 「用它新建流程图」。
 *
 * 与白板模板面板（`SceneTemplatePanel`）同构，差别只在体裁：
 * - 正文是 BPMN 2.0 XML（后端代码常量，已带 `BPMNDiagram`，可直接进引擎）；
 * - 新建得到 `content_type=bpmn` 的文档，不是白板；
 * - 预览直接复用正式查看器（按需懒加载，列表期不加载引擎，H31）；
 * - 服务端不渲染 BPMN，因此没有缩略图字段（ADR 0215 D5）。
 *
 * 页头 / 双栏 / 分组头 / 行统一走公共原语（ADR 0213 P2）。
 */
import { lazy, Suspense, useMemo, useState } from 'react'
import { Button, Empty, Input, Space, Spin, Tag, message } from 'antd'
import {
  DownloadOutlined,
  FileTextOutlined,
  PartitionOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { bpmnTemplateApi, type BuiltinBpmnTemplate } from '@/api/bpmnTemplates'
import { documentsApi } from '@/api/documents'
import PageHead from '@/components/PageHead'
import SectionBox from '@/components/SectionBox'
import TemplateGroupHeader from '@/components/Template/TemplateGroupHeader'
import TemplateListBox from '@/components/Template/TemplateListBox'
import TemplateRow from '@/components/Template/TemplateRow'
import TemplateSplit from '@/components/Template/TemplateSplit'
import { SPACE } from '@/theme/tokens'
// 查看器与引擎同属 bpmn chunk：只在选中模板时加载
import './BpmnTemplatePanel.css'

const BpmnViewer = lazy(() => import('./bpmn/BpmnViewer'))

export default function BpmnTemplatePanel() {
  const { wid } = useParams()
  const workspaceId = Number(wid)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [selectedRef, setSelectedRef] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const libraryQuery = useQuery({
    queryKey: ['bpmn-templates-builtin', workspaceId],
    queryFn: () => bpmnTemplateApi.listBuiltin(workspaceId),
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

  const selected: BuiltinBpmnTemplate | null = useMemo(
    () => allTemplates.find(t => t.ref === selectedRef) ?? allTemplates[0] ?? null,
    [allTemplates, selectedRef],
  )

  const createMut = useMutation({
    mutationFn: (template: BuiltinBpmnTemplate) =>
      documentsApi.create(workspaceId, {
        title: template.name,
        content: template.bpmn_xml,
        // ADR 0215 C3：走既有创建契约，只换体裁；模板正文已带 BPMNDiagram
        content_type: 'bpmn',
      }),
    onSuccess: doc => {
      message.success('流程图已创建')
      void qc.invalidateQueries({ queryKey: ['documents', workspaceId] })
      navigate(`/w/${workspaceId}/documents/${doc.id}`)
    },
    onError: () => message.error('创建失败'),
  })

  function exportXml(template: BuiltinBpmnTemplate) {
    const blob = new Blob([template.bpmn_xml], { type: 'application/xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${template.name}.bpmn`
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const listBox = (
    <TemplateListBox
      icon={<UnorderedListOutlined />}
      count={allTemplates.length}
      testId="bpmn-template-list"
      empty={<Empty description="还没有内置模板" />}
      toolbar={(
        <Input.Search
          placeholder="过滤模板…"
          allowClear
          value={keyword}
          onChange={e => setKeyword(e.target.value)}
          // testid 落在内层 input：Search 的外层是 div，fireEvent.change 无法设置值
          data-testid="bpmn-template-search"
        />
      )}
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
            <div key={category.key} data-testid={`bpmn-tpl-group-${category.key}`}>
              <TemplateGroupHeader
                label={category.name}
                count={category.templates.length}
                collapsed={isCollapsed}
                onToggle={() =>
                  setCollapsed(prev => ({ ...prev, [category.key]: !prev[category.key] }))
                }
                testId={`bpmn-tpl-group-toggle-${category.key}`}
              />
              {!isCollapsed &&
                category.templates.map(template => (
                  <TemplateRow
                    key={template.ref}
                    active={selected?.ref === template.ref}
                    icon={<PartitionOutlined />}
                    title={template.name}
                    tags={<Tag>内置</Tag>}
                    description={template.description}
                    testId={`bpmn-tpl-item-${template.key}`}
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
      title={selected ? <span data-testid="bpmn-tpl-name">{selected.name}</span> : '模板预览'}
      icon={<PartitionOutlined />}
      testId="bpmn-template-detail"
      extra={
        selected ? (
          <Space size={SPACE.sm}>
            <Tag data-testid="bpmn-tpl-summary">内置 · {selected.summary || '流程图'}</Tag>
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              loading={createMut.isPending}
              onClick={() => createMut.mutate(selected)}
              data-testid="bpmn-tpl-create"
            >
              用它新建流程图
            </Button>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={() => exportXml(selected)}
              data-testid="bpmn-tpl-export"
            >
              导出 XML
            </Button>
          </Space>
        ) : null
      }
    >
      {!selected ? (
        <Empty description="选择一个模板查看详情" />
      ) : (
        <div className="cn-bpmn-tpl-detail-body">
          <div className="cn-bpmn-tpl-detail-meta" data-testid="bpmn-tpl-meta">
            {selected.summary || '流程图'} · {selected.description}
          </div>
          <div className="cn-bpmn-tpl-preview" data-testid="bpmn-tpl-preview">
            <Suspense fallback={<Spin />}>
              <BpmnViewer
                content={selected.bpmn_xml}
                title={selected.name}
                allowDownload={false}
                testIdPrefix="bpmn-tpl-preview"
              />
            </Suspense>
          </div>
        </div>
      )}
    </SectionBox>
  )

  return (
    <div className="cn-page" data-testid="bpmn-template-page">
      <PageHead
        icon={<FileTextOutlined />}
        title="流程图模板"
        subtitle="内置正式流程图（BPMN 2.0）模板；选中后可新建流程图或导出标准 XML"
        actions={<Tag>内置</Tag>}
      />
      <TemplateSplit sidebar={listBox} detail={detailBox} />
    </div>
  )
}
