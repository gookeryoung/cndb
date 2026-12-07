/** 文档模板页（ADR 0152 / 需求 0169 / ADR 0177 C3 / ADR 0203 P3 / ADR 0215 P1 / 需求 0234）.
 *
 * 一个入口，四个分区。`kind` 仍是**唯一分区来源**（`?kind=export|content|bpmn|scene`），
 * 深链与 e2e 全保留（需求 0234 C6）。
 *
 * ## 需求 0234 C4：反转 ADR 0177 D4
 *
 * ADR 0177 D4 原话是「分区开关就是文档区页签本身，页内不再放 Segmented（避免两套开关）」。
 * 当时只有 2 个分区（导出 / 内容），页签当开关是合理的。但 ADR 0203（白板）与 0215（BPMN）
 * 之后各追加了一个页签，从 2 个涨到 4 个 —— 文档区 9 个页签里模板占了 4 个（44%），
 * 而用户找「改我自己的模板」得在 4 个平级入口里试。**入口过多的成因是「页签即开关」
 * 这个决策在分区数增长后没有重新评估**，不是某一次改动写错了。
 *
 * 反转后的口径：**导航层只留 1 个页签，分区开关下沉到页内**（本文件的 Segmented）。
 *
 * 「两套开关」的代价如何消解 —— 这是 D4 当初唯一的反对理由：
 * - 页签只有「选中 / 未选中」两态（`MainLayout` 的模板页签不再按 kind 拆 key，见 0234 C2），
 *   不再暗示「这里是 4 个不同页面」；
 * - 页内 Segmented 是**唯一**能切换分区的控件，页签只负责「进入模板模块」；
 * - 两者语义不重叠：页签回答「我在哪个模块」，Segmented 回答「我在看哪类模板」。
 *
 * ## 分区与 Panel 的关系
 *
 * 4 个 Panel **各自带 `PageHead`**（含各自的导入 / 导出 / 新建按钮），本页不重复渲染页头 ——
 * 分区器在上、Panel 的页头在下，不构成「双重页头」。这样也避免了把 4 套互不相同的页头
 * 操作区硬合并成一个（C7：不删任何 Panel 组件）。
 */

import { Segmented, Tag } from 'antd'
import {
  FileTextOutlined,
  HighlightOutlined,
  PartitionOutlined,
  SnippetsOutlined,
} from '@ant-design/icons'
import { useSearchParams } from 'react-router-dom'

import BpmnTemplatePanel from '@/pages/documents/BpmnTemplatePanel'
import ContentTemplatePanel from '@/pages/documents/ContentTemplatePanel'
import ExportTemplatePanel from '@/pages/documents/ExportTemplatePanel'
import SceneTemplatePanel from '@/pages/documents/SceneTemplatePanel'

import './DocumentTemplatesPage.css'

export type TemplateKind = 'export' | 'content' | 'bpmn' | 'scene'

/** 从查询串解析分区：只认 `content` / `bpmn` / `scene`，其余（含缺省 / 脏值）一律按导出模板。 */
export function resolveTemplateKind(kind: string | null): TemplateKind {
  if (kind === 'content') return 'content'
  if (kind === 'bpmn') return 'bpmn'
  if (kind === 'scene') return 'scene'
  return 'export'
}

/** 分区定义（顺序：可维护的在前，只读内置库在后）。
 *
 * `readonly` 为 true 的分区标签后挂「内置」徽标：这两类模板随应用发布、不可编辑
 * （ADR 0215 D6 / ADR 0203 D8 都明确不做自定义），徽标是为了让用户在点进去之前就知道。
 */
const KINDS: Array<{ value: TemplateKind; label: string; icon: React.ReactNode; readonly?: boolean }> = [
  { value: 'content', label: '内容模板', icon: <FileTextOutlined /> },
  { value: 'export', label: '导出模板', icon: <SnippetsOutlined /> },
  { value: 'bpmn', label: '流程图模板', icon: <PartitionOutlined />, readonly: true },
  { value: 'scene', label: '白板模板', icon: <HighlightOutlined />, readonly: true },
]

export default function DocumentTemplatesPage() {
  const [params, setParams] = useSearchParams()
  const kind = resolveTemplateKind(params.get('kind'))

  /** 切换分区：写回 `?kind=`（深链可分享、可刷新保持），`export` 作为缺省值省掉参数。 */
  const switchKind = (next: TemplateKind) => {
    const nextParams = new URLSearchParams(params)
    if (next === 'export') nextParams.delete('kind')
    else nextParams.set('kind', next)
    setParams(nextParams, { replace: true })
  }

  return (
    <div className="cn-doc-tpl-page" data-testid="document-templates-page" data-kind={kind}>
      <div className="cn-doc-tpl-kinds-bar">
        <Segmented<TemplateKind>
          className="cn-doc-tpl-kinds"
          data-testid="template-kind-switch"
          value={kind}
          onChange={switchKind}
          options={KINDS.map(k => ({
            value: k.value,
            label: (
              <span className="cn-doc-tpl-kind-label">
                {k.icon}
                {k.label}
                {k.readonly && (
                  <Tag className="cn-doc-tpl-kind-tag" data-testid={`template-kind-readonly-${k.value}`}>
                    内置
                  </Tag>
                )}
              </span>
            ),
          }))}
        />
      </div>
      {kind === 'content' && <ContentTemplatePanel />}
      {kind === 'export' && <ExportTemplatePanel />}
      {kind === 'bpmn' && <BpmnTemplatePanel />}
      {kind === 'scene' && <SceneTemplatePanel />}
    </div>
  )
}
