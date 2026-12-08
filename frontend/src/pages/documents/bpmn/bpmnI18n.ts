/** 流程图引擎的界面文案（维护项：调色板可拖拽元素要有中文说明 tooltip）.
 *
 * 为什么走引擎的 `translate` 模块而不是事后改 DOM：调色板（左侧一列可拖拽的
 * 元素按钮）由 bpmn-js 自己在容器里渲染，`title` 就是它调 `translate()` 得到的；
 * 覆盖这个服务等于在**渲染前**给出中文，不用再去猜 DOM 结构，引擎升级换类名也不会失效
 * （同文件里只读态隐藏调色板用的是 DOM 妥协，因为引擎没有提供「隐藏调色板」的开关）。
 *
 * 覆盖范围：**只覆盖调色板与画布手势工具的 title**（可拖拽元素 + 工具按钮）。
 * 未列入词表的字符串原样返回英文，因此引擎新增条目不会因为缺词而变成空白；
 * `bpmnI18n.test.ts` 钉住了 18.33 的全部调色板文案，升级时漏词会红。
 */

/** 英文原文 → 中文说明（键必须与 bpmn-js 调色板 `title` 逐字一致） */
export const BPMN_ZH: Readonly<Record<string, string>> = {
  // ── 工具（不可创建元素，但同为可拖拽 / 可点的画布手势） ──
  'Activate hand tool': '抓手工具：按住拖动画布',
  'Activate lasso tool': '套索工具：框选多个元素',
  'Activate create/remove space tool': '空间工具：拖出或收起画布空白',
  'Activate global connect tool': '全局连线工具：依次点两个元素生成连线',
  // ── 可拖拽元素 ──
  'Create start event': '开始事件：拖到画布创建流程起点',
  'Create intermediate/boundary event': '中间事件 / 边界事件：拖到画布或元素边框上创建',
  'Create end event': '结束事件：拖到画布创建流程终点',
  'Create gateway': '网关：拖到画布创建分支或合并',
  'Create task': '任务：拖到画布创建活动节点',
  'Create data object reference': '数据对象：拖到画布引用一份数据',
  'Create data store reference': '数据存储：拖到画布表示持久化存储',
  'Create expanded sub-process': '子流程（展开）：拖到画布创建可再展开的流程块',
  'Create pool/participant': '池 / 参与者：拖到画布创建带泳道的协作容器',
  'Create group': '分组框：拖到画布圈出一组元素',
}

/** 18.33 调色板全部 `title`（顺序无关）：升级引擎时作为「有没有漏词」的守卫 */
export const BPMN_PALETTE_TITLES: readonly string[] = [
  'Activate hand tool',
  'Activate lasso tool',
  'Activate create/remove space tool',
  'Activate global connect tool',
  'Create start event',
  'Create intermediate/boundary event',
  'Create end event',
  'Create gateway',
  'Create task',
  'Create data object reference',
  'Create data store reference',
  'Create expanded sub-process',
  'Create pool/participant',
  'Create group',
]

/**
 * 替换 bpmn-js 的 `translate` 服务（`additionalModules: [{ translate: ['value', fn] }]`）。
 *
 * 契约与引擎自带实现一致：`template` 是英文原文，`replacements` 是 `{name}` 占位符的值。
 * 未命中的条目原样返回，保证「部分翻译」不会把界面变成空白按钮。
 */
export function customTranslate(
  template: string,
  replacements?: Record<string, string | number>,
): string {
  let text = BPMN_ZH[template] ?? template
  if (replacements) {
    for (const [key, value] of Object.entries(replacements)) {
      text = text.split(`{${key}}`).join(String(value))
    }
  }
  return text
}

/** 引擎 `additionalModules` 里挂上本词表的最小模块声明 */
export const bpmnTranslateModule = { translate: ['value', customTranslate] as const }
