/** 帮助文档 · 教程&最佳实践（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 主题按「对象 / 任务族」切：视图类型、字段类型、导入导出、权限与角色、文档、
 * 数据分析、搜索与收藏、视图配置实践、质量检查与流水线、规则驱动的自动获取、
 * 结构设计（DSL）。事实与代码保持一致（视图 10 种模式、字段类型由
 * 注册表生成图示、workspace 三角色、视图可见性三档、检查动作注册表、采集四段规则）。
 *
 * **为什么一个主题一个文件**（0109）：本模块此前是单文件 123 KB 源码，构建成一个
 * 整段 chunk（gzip 33.7 KiB）——打开任意一篇教程都要下载全部 14 篇，且已连续多轮
 * 触达体积上限。拆为 `tutorials/<topic>.tsx` 后每个主题只加载自己那一份；正文逐字
 * 未改，只是文件切分（处置口径见 `docs/BUNDLE_BUDGET.md`）。
 *
 * 本文件只留**按主题懒加载的入口表**：**不得**静态 import 任何 `./tutorials/*`，
 * 否则所有主题会重新合并进同一个 chunk，拆分的意义立刻归零（单测会拦住这种回退）。
 */

import type { HelpTopic } from '../helpNav'

/** L2 主题 key → 正文模块（每个模块 default-export 单篇 `HelpTopic`）。 */
export type TutorialTopicKey =
    | 'view-types'
    | 'field-types'
    | 'import-export'
    | 'roles'
    | 'teams-and-access'
    | 'workspace-links'
    | 'documents'
    | 'analytics'
    | 'search'
    | 'view-config'
    | 'record-lifecycle'
    | 'table-organization'
    | 'quality-checks'
    | 'design-dsl'

export const TUTORIAL_TOPIC_LOADERS: Record<TutorialTopicKey, () => Promise<{ default: HelpTopic }>> = {
    'view-types': () => import('./tutorials/view-types'),
    'field-types': () => import('./tutorials/field-types'),
    'import-export': () => import('./tutorials/import-export'),
    roles: () => import('./tutorials/roles'),
    'teams-and-access': () => import('./tutorials/teams-and-access'),
    'workspace-links': () => import('./tutorials/workspace-links'),
    documents: () => import('./tutorials/documents'),
    analytics: () => import('./tutorials/analytics'),
    search: () => import('./tutorials/search'),
    'view-config': () => import('./tutorials/view-config'),
    'record-lifecycle': () => import('./tutorials/record-lifecycle'),
    'table-organization': () => import('./tutorials/table-organization'),
    'quality-checks': () => import('./tutorials/quality-checks'),
    'design-dsl': () => import('./tutorials/design-dsl'),
}

/** 侧栏顺序（与 `helpNav.tsx` 的 `HELP_SECTIONS` 中 tutorials 的 topics 顺序一致）。 */
export const TUTORIAL_TOPIC_KEYS: TutorialTopicKey[] = [
    'view-types',
    'field-types',
    'import-export',
    'roles',
    'teams-and-access',
    'workspace-links',
    'documents',
    'analytics',
    'search',
    'view-config',
    'record-lifecycle',
    'table-organization',
    'quality-checks',
    'design-dsl',
]

/** 单篇加载（`HelpDocsPage` 按当前主题取用；未知 key 由调用方回落到首个主题）。 */
export function loadTutorialTopic(key: string): Promise<{ default: HelpTopic }> | null {
    const loader = TUTORIAL_TOPIC_LOADERS[key as TutorialTopicKey]
    // 注意：返回 loader() 的**调用结果**而不是 loader 本身——返回函数会让调用方拿到
    // `Promise<module>` 之外的形状，tsc 会当场拦下（这里曾写错一次）。
    return loader ? loader() : null
}

/** 整段加载全部主题：只在需要「一次拿全」的调用方使用（`HELP_SECTION_LOADERS` 契约、
 *  单测层级校验）。正常阅读路径走 `loadTutorialTopic`，不要用它，否则又变成全量下载。 */
export async function loadAllTutorialTopics(): Promise<HelpTopic[]> {
    return Promise.all(TUTORIAL_TOPIC_KEYS.map(async (key) => (await TUTORIAL_TOPIC_LOADERS[key]()).default))
}
