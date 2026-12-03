/** 帮助文档导航（ADR 0029 / ADR 0036 / 需求卡片 0090）单测 —— 四层层级、归属唯一性、锚点与 URL 解析。 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

import { beforeAll, describe, expect, it } from 'vitest'
import configurationTopics from './content/configuration'
import exampleTopics from './content/examples'
import quickStartTopics from './content/quickStart'
import troubleshootingTopics from './content/troubleshooting'
import { TUTORIAL_TOPIC_KEYS, TUTORIAL_TOPIC_LOADERS } from './content/tutorials'
import type { HelpTopic } from './helpNav'
import {
    HELP_DOCS_TITLE,
    HELP_SECTION_LOADERS,
    HELP_SECTIONS,
    HELP_TOPIC_LOADERS,
    findTopicMeta,
    helpLink,
    itemAnchor,
    subsectionAnchor,
    topicAnchors,
    topicPath,
} from './helpNav'

/** 各部分正文：单测静态引入 content 模块做层级完整性检查（测试不进构建产物，不影响 chunk 体积）。
 *  `tutorials` 已按 L2 主题细拆（需求 0109），这里在 `beforeAll` 里按侧栏顺序把各主题的
 *  默认导出拼回来——只影响单测，构建产物仍是一主题一 chunk。 */
let tutorialTopics: HelpTopic[] = []

beforeAll(async () => {
    tutorialTopics = await Promise.all(
        TUTORIAL_TOPIC_KEYS.map(async (key) => (await TUTORIAL_TOPIC_LOADERS[key]()).default),
    )
})

function sectionContent() {
    return {
        'quick-start': quickStartTopics,
        tutorials: tutorialTopics,
        examples: exampleTopics,
        configuration: configurationTopics,
        troubleshooting: troubleshootingTopics,
    } as const
}

/** 全站所有主题：层级检查逐个跑一遍，新增主题无需改测试。
 *  做成函数是因为 `tutorials` 的正文要在 `beforeAll` 里异步取（需求 0109 细拆）。 */
function allTopics() {
    const content = sectionContent()
    return HELP_SECTIONS.flatMap((section) =>
        content[section.key].map((topic) => ({ section, topic })),
    )
}

describe('helpNav 一级 / 二级结构', () => {
    it('一级固定 5 个部分且顺序符合需求', () => {
        expect(HELP_DOCS_TITLE).toBe('帮助文档')
        expect(HELP_SECTIONS.map((s) => s.label)).toEqual([
            '快速入门',
            '教程&最佳实践',
            '典型示例',
            '系统配置',
            '问题排查',
        ])
    })

    it('每个部分至少 1 个主题，且 section / topic key 唯一', () => {
        const sectionKeys = new Set<string>()
        for (const section of HELP_SECTIONS) {
            expect(section.topics.length).toBeGreaterThan(0)
            expect(sectionKeys.has(section.key)).toBe(false)
            sectionKeys.add(section.key)

            const topicKeys = new Set<string>()
            for (const topic of section.topics) {
                expect(topic.label.length).toBeGreaterThan(0)
                expect(topicKeys.has(topic.key)).toBe(false)
                topicKeys.add(topic.key)
            }
        }
        // 正文侧：每个主题必须有导语（元数据不含 intro，由 content 模块提供）
        for (const { topic } of allTopics()) {
            expect(topic.intro).toBeTruthy()
        }
    })
})

describe('helpNav 三级 / 四级层级规则（ADR 0036 §2）', () => {
    it('每个主题至少 2 个 L3 小节', () => {
        for (const { section, topic } of allTopics()) {
            expect(topic.subsections.length, `${section.key}/${topic.key}`).toBeGreaterThanOrEqual(2)
        }
    })

    it('L3 key 在主题内唯一，且必须有正文或至少 2 个 L4 条目（不留空层）', () => {
        for (const { topic } of allTopics()) {
            const keys = new Set<string>()
            for (const subsection of topic.subsections) {
                expect(subsection.label.length, `${topic.key}/${subsection.key}`).toBeGreaterThan(0)
                expect(keys.has(subsection.key), `重复小节 key: ${topic.key}/${subsection.key}`).toBe(false)
                keys.add(subsection.key)

                const itemCount = subsection.items?.length ?? 0
                const hasBody = Boolean(subsection.body)
                // 单个条目不足以构成一级：要么有自己的正文，要么 ≥2 条，避免「标题 + 一句话」的空壳小节
                expect(hasBody || itemCount >= 2, `空白小节: ${topic.key}/${subsection.key}`).toBe(true)
            }
        }
    })

    it('L4 key 在小节内唯一，且 label 不与同级重复', () => {
        for (const { topic } of allTopics()) {
            for (const subsection of topic.subsections) {
                const keys = new Set<string>()
                const labels = new Set<string>()
                for (const item of subsection.items ?? []) {
                    expect(keys.has(item.key), `重复条目 key: ${topic.key}/${subsection.key}/${item.key}`).toBe(false)
                    keys.add(item.key)
                    expect(labels.has(item.label), `重复条目名: ${topic.key}/${item.label}`).toBe(false)
                    labels.add(item.label)
                    expect(item.body).toBeTruthy()
                }
            }
        }
    })

    it('锚点在主题内全局唯一：同页不同小节、条目都不会撞 id', () => {
        for (const { topic } of allTopics()) {
            const anchors: string[] = []
            for (const group of topicAnchors(topic)) {
                anchors.push(group.subsection, ...group.items)
            }
            expect(new Set(anchors).size, `锚点冲突: ${topic.key}`).toBe(anchors.length)
        }
    })

    it('生成的锚点可直接作为 DOM id 使用', () => {
        expect(subsectionAnchor('quick-start')).toBe('help-quick-start')
        expect(itemAnchor('concepts', 'workspace')).toBe('help-concepts--workspace')
        expect(subsectionAnchor('quick-start')).toMatch(/^[a-z0-9-]+$/)
        expect(itemAnchor('concepts', 'workspace')).toMatch(/^[a-z0-9-]+$/)
    })
})

describe('topicPath / helpLink 生成地址', () => {
    it('topicPath 生成 /help/<section>/<topic>', () => {
        expect(topicPath('tutorials', 'roles')).toBe('/help/tutorials/roles')
    })

    it('helpLink 追加锚点', () => {
        expect(helpLink('tutorials', 'roles', 'model')).toBe('/help/tutorials/roles#model')
        expect(helpLink('tutorials', 'roles')).toBe('/help/tutorials/roles')
    })
})

describe('findTopicMeta 解析与回落', () => {
    it('命中已知 section / topic', () => {
        const { section, topic } = findTopicMeta('tutorials', 'roles')
        expect(section.key).toBe('tutorials')
        expect(topic.key).toBe('roles')
    })

    it('缺失或未知参数回落到首个部分的首个主题', () => {
        expect(findTopicMeta().topic.key).toBe(HELP_SECTIONS[0]!.topics[0]!.key)
        expect(findTopicMeta('nope', 'nope').section.key).toBe(HELP_SECTIONS[0]!.key)
        expect(findTopicMeta('tutorials', 'nope').topic.key).toBe(HELP_SECTIONS[1]!.topics[0]!.key)
    })
})

describe('0090 元数据与正文懒加载口径', () => {
    it('每个部分的元数据 topic 列表与 content 模块 default export 完全一致（防双份漂移）', () => {
        for (const section of HELP_SECTIONS) {
            const topics = sectionContent()[section.key]
            expect(topics.map((t) => ({ key: t.key, label: t.label })), section.key).toEqual(section.topics)
        }
    })

    it('教程按 L2 主题细拆：loader 表覆盖侧栏全部主题且一主题一份（需求 0109）', () => {
        const tutorialSection = HELP_SECTIONS.find((s) => s.key === 'tutorials')!
        expect([...TUTORIAL_TOPIC_KEYS]).toEqual(tutorialSection.topics.map((t) => t.key))
        expect(Object.keys(TUTORIAL_TOPIC_LOADERS).sort()).toEqual([...TUTORIAL_TOPIC_KEYS].sort())
        // 每个主题的 loader 必须是不同的动态 import（同一份会让拆分失效）
        const distinct = new Set(TUTORIAL_TOPIC_KEYS.map((key) => String(TUTORIAL_TOPIC_LOADERS[key])))
        expect(distinct.size).toBe(TUTORIAL_TOPIC_KEYS.length)
    })

    it('教程聚合文件不得静态 import 正文（否则所有主题会重新合并成一个 chunk）', () => {
        const source = readFileSync(
            path.resolve(process.cwd(), 'src/pages/help/content/tutorials.tsx'),
            'utf8',
        )
        // 只允许 `import('./tutorials/xxx')` 这种动态形式；静态 import 会让体积门禁失效
        const staticImports = [...source.matchAll(/^import\s+.+?from\s+'(\.\/tutorials\/[^']+)'/gm)]
        expect(staticImports.map((m) => m[1])).toEqual([])
    })

    it('HELP_TOPIC_LOADERS 只对细拆过的部分生效，且返回 Promise 而非 loader 本身', async () => {
        expect(Object.keys(HELP_TOPIC_LOADERS)).toEqual(['tutorials'])
        const loader = HELP_TOPIC_LOADERS.tutorials!
        const pending = loader('roles')
        // 曾经写成 `return loader`（返回函数而非调用结果），tsc 会当场拦下，这里再钉一次运行时形状
        expect(pending).toBeInstanceOf(Promise)
        expect((await pending!)!.default.key).toBe('roles')
        expect(loader('does-not-exist')).toBeNull()
    })

    it('HELP_SECTION_LOADERS 覆盖全部 5 个部分且可动态加载正文', async () => {
        expect(Object.keys(HELP_SECTION_LOADERS).sort()).toEqual([...HELP_SECTIONS.map((s) => s.key)].sort())
        for (const section of HELP_SECTIONS) {
            const mod = await HELP_SECTION_LOADERS[section.key]()
            expect(mod.default.map((t) => t.key), section.key).toEqual(section.topics.map((t) => t.key))
        }
    })
})
