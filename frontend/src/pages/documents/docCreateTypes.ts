/** 新建文档的体裁清单（需求 0241 C1 / 0250 / 0252）—— 新建弹窗类别选择器的**唯一来源**.
 *
 * 为什么单独成文件：`DocumentsPage`（列表页新建弹窗）与 `DocumentTree`（左栏新建弹窗）
 * 两处都要让用户选体裁，若各自写一份清单，第三处出现时必然漂移。这里只放
 * 「取值 → 文案」这一层，不放初始正文工厂（那个依赖各页自己的空白文档生成器）。
 *
 * 0252 C2：`desc` 只写**一行短提示**——之前的长句（场景 JSON / 不进双链 / 不导出…）
 * 在左栏重复出现，把类别列表压成了说明文档；差异说明交给模板预览与帮助文档。
 *
 * 取值必须与后端 `kinds.WRITABLE_CONTENT_TYPES` 对齐（ADR 0203 I2），
 * 新增体裁时两边同改；后端不在白名单内会直接 400，前端提前用不到的类型没有意义。
 */

export type DocCreateType = 'markdown' | 'scene' | 'bpmn' | 'slides' | 'mindmap'

export interface DocCreateTypeOption {
  value: DocCreateType
  label: string
  /** 类别选择器里的一行短提示（≤10 字，单行不换行） */
  desc: string
}

/** 顺序即弹窗里的展示顺序：Markdown 第一位 = 默认（C2） */
export const DOC_CREATE_TYPES: readonly DocCreateTypeOption[] = [
  {
    value: 'markdown',
    label: 'Markdown 文档',
    desc: '可双链 · 可导出',
  },
  {
    value: 'scene',
    label: '白板',
    desc: '自由画布',
  },
  {
    value: 'bpmn',
    label: '流程图（BPMN）',
    desc: '流程建模',
  },
  // 需求 0241 延伸：思维导图**不是**独立体裁——正文仍是 Markdown，里面放 mindmap 围栏。
  // 好处是可 diff / 可检索 / 能导出 md·docx·pdf；代价是没有拖拽编辑（改缩进即改结构）。
  // 演示文稿（ADR 0254）：正文是 deck JSON（结构化 block + 主题），导出 pptx / pdf。
  {
    value: 'slides',
    label: '演示文稿',
    desc: '幻灯片',
  },
  {
    value: 'mindmap',
    label: '思维导图',
    desc: '层级大纲',
  },
]

/** 默认类别（需求 0250：**白板**——需求方指定；每次打开弹窗都复位到这里，不复用上次选择，
 * 0250 之前 0241 C2 的默认值是 markdown，0250 反转该默认值，弹窗复位语义不变） */
export const DEFAULT_DOC_CREATE_TYPE: DocCreateType = 'scene'

/* 0252 C1 删除了 `hasMarkdownBody()`：弹窗不再收正文（「初始 Markdown 内容」框已移除），
 * 正文只在提交时按体裁生成（空白 Markdown 为空串，思维导图给 mindmap 骨架）。 */

/** 提交给后端的 ``content_type``：思维导图落库为 markdown（不新增体裁）；
 *  演示文稿是独立体裁（ADR 0254 C1），直通 ``slides``。 */
export function contentTypeForCreate(
  type: DocCreateType,
): 'markdown' | 'scene' | 'bpmn' | 'slides' {
  return type === 'mindmap' ? 'markdown' : type
}

/** 该类别是否有模板库可列（需求 0250 C2）.
 *
 * 内容模板 → Markdown；白板 / 流程图 → 各自只读内置库；思维导图没有模板库，只给空白骨架。
 * 弹窗据此决定是否渲染搜索框与模板区，避免「搜索一个永远为空的列表」。
 */
export function hasTemplateSource(type: DocCreateType): boolean {
  return type === 'markdown' || type === 'scene' || type === 'bpmn' || type === 'slides'
}
