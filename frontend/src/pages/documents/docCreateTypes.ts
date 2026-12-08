/** 新建文档的体裁清单（需求 0241 C1）—— 新建弹窗类别选择器的**唯一来源**.
 *
 * 为什么单独成文件：`DocumentsPage`（列表页新建弹窗）与 `DocumentTree`（左栏新建弹窗）
 * 两处都要让用户选体裁，若各自写一份清单，第三处出现时必然漂移。这里只放
 * 「取值 → 文案」这一层，不放初始正文工厂（那个依赖各页自己的空白文档生成器）。
 *
 * 取值必须与后端 `kinds.WRITABLE_CONTENT_TYPES` 对齐（ADR 0203 I2），
 * 新增体裁时两边同改；后端不在白名单内会直接 400，前端提前用不到的类型没有意义。
 */

export type DocCreateType = 'markdown' | 'scene' | 'bpmn'

export interface DocCreateTypeOption {
  value: DocCreateType
  label: string
  /** 类别选择器里的一行说明：写清体裁差异，避免用户选完才发现不能导出 */
  desc: string
}

/** 顺序即弹窗里的展示顺序：Markdown 第一位 = 默认（C2） */
export const DOC_CREATE_TYPES: readonly DocCreateTypeOption[] = [
  {
    value: 'markdown',
    label: 'Markdown 文档',
    desc: '正文可写，进双链与知识图谱，可导出 md / docx / pdf',
  },
  {
    value: 'scene',
    label: '白板',
    desc: '场景 JSON 正文，不进双链与图谱，不导出为文档格式',
  },
  {
    value: 'bpmn',
    label: '流程图（BPMN）',
    desc: 'BPMN 2.0 XML 正文，可在浏览器里建模，可导出 .bpmn',
  },
]

/** 默认类别（需求 0241 C2：每次打开弹窗都复位到这里，不复用上次选择） */
export const DEFAULT_DOC_CREATE_TYPE: DocCreateType = 'markdown'

/** 该类别是否走 Markdown 正文输入框（C5：非 Markdown 隐藏正文框，改显示说明） */
export function hasMarkdownBody(type: DocCreateType): boolean {
  return type === 'markdown'
}
