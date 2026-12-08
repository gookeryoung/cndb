/**
 * 文档右侧面板的可用性**单一入口**（需求 0255 C5 / C1）.
 *
 * 为什么要有这个模块：三个入口（桌面工具栏 / 移动端按钮 / 右侧常驻面板）各自写一套
 * `!isAssetDoc && !isSceneDoc && !isBpmnDoc` 的 JSX 条件，是「新增体裁漏改一处」的
 * 温床（与硬约束 H76 同型缺陷）。这里把判定收成**零 React 依赖、零 IO** 的纯函数，
 * 页面只读结果，不再自己比较 `content_type`。
 *
 * 三条口径：
 *
 * 1. **体裁判定只经 `docKindOf`**（C1）：`scene` / `bpmn` / `asset` / `unknown` 一律不给
 *    大纲入口 —— 大纲的数据源是 Markdown ATX 标题，喂 XML / JSON 只会产生「假标题」或
 *    空面板。这是 `docFormat.ts` 的体裁镜像，不在页面里重写。
 * 2. **思维导图不是独立体裁**（C2）：它 `kind === 'text'`，继续吃大纲；只有「正文含可解析
 *    `mindmap` 围栏」时**额外**给思维导图面板。绝不为导图单加体裁判定，否则把 Markdown
 *    体裁劈成两半。
 * 3. **内容门控是软门控**（C3）：`text` 体裁即使一个标题都没有，大纲**入口仍保留**（走
 *    既有空态文案）。用户在敲第一个 `#` 之前按钮就闪出，比空态更打扰。
 */
import { canEditMindmap } from '@/components/Document/mindmapTree'
import { docKindOf, type DocKind } from '@/components/Document/docFormat'

/** 三个面板各自是否可用（页面只读这个结果） */
export interface DocPanels {
  /** 大纲（ATX 标题导航）：仅 `kind === 'text'` */
  outline: boolean
  /** 思维导图结构化编辑：`text` 体裁 + 正文含可解析 mindmap 围栏 */
  mindmap: boolean
  /** 并排查看（编辑 / 预览两栏）：仅 `text` 体裁，且只在桌面编辑态生效 */
  split: boolean
}

export interface DocPanelsOptions {
  /** 是否桌面端（并排查看只在桌面编辑态出现） */
  isDesktop: boolean
}

const NONE: DocPanels = { outline: false, mindmap: false, split: false }

/**
 * 计算面板可用性。
 *
 * `kind` 由调用方经 `docKindOf(content_type, is_folder)` 得到 —— 本函数不再接收
 * `content_type`，避免又出现一处体裁判定（C1）。
 */
export function availableDocPanels(
  kind: DocKind,
  content: string | null | undefined,
  options: DocPanelsOptions,
): DocPanels {
  // 非 Markdown 体裁（白板 / 流程图 / 原件族 / 未知）没有任何一个右侧面板
  if (kind !== 'text') return NONE
  return {
    // 软门控：空正文也给入口（C3）
    outline: true,
    // 硬门控：必须能解析出 mindmap 围栏（ADR 0243 C8）
    mindmap: canEditMindmap(content),
    // 只承诺「体裁 + 设备」这一层；`viewMode === 'edit'` 由页面叠加（它不属于体裁口径）
    split: options.isDesktop,
  }
}

/** 便捷封装：给页面用的「从 content_type 直接算」入口（内部只走 `docKindOf`） */
export function docPanelsFor(
  contentType: string | null | undefined,
  content: string | null | undefined,
  options: DocPanelsOptions & { isFolder?: boolean },
): DocPanels {
  return availableDocPanels(docKindOf(contentType, options.isFolder ?? false), content, options)
}
