/** 帮助文档 · 教程「table-organization」正文（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 为什么单独成文件：`tutorials` 曾是一个整段 chunk（gzip 33.7 KiB，触达上限），
 * 而打开任意一篇教程都要下载全部 14 篇。按 L2 主题拆开后，单个主题只加载自己
 * 那一份；正文逐字未改，仅做了文件切分（见 `docs/BUNDLE_BUDGET.md` 的处置口径）。
 */

import type { HelpTopic } from '../../helpNav'
import { HelpLink, P } from '../primitives'

const topic: HelpTopic = {
    key: 'table-organization',
    label: '表组织与批量操作',
    intro: (
        <P>
            本页你能学到什么：表多了怎么分组、批量改值与矩阵评分在哪里录、改字段前怎么预估影响。
            适合谁：负责整理大量数据表与周期性录入的成员。
        </P>
    ),
    subsections: [
        {
            key: 'table-groups',
            label: '表分组',
            body: (
                <P>
                    工作区左侧表清单支持按分组收纳数据表：把同类表放进一个分组，成员仍能按权限看到表，
                    分组只改变导航呈现，不改变表级权限与数据归属。
                    全局结构看页签「关联图」（结构视图列字段与连线，概览视图看引用）。
                </P>
            ),
        },
        {
            key: 'matrix-scoring',
            label: '矩阵评分录入',
            body: (
                <P>
                    固定对象按月 / 按周评分时，用矩阵视图配置评分字段与起止月份，直接在单元格录入。
                    完整配置步骤见
                    <HelpLink section="tutorials" topic="view-config" anchor="choose"> 视图配置实践 · 按用途选视图 </HelpLink>；
                    有行级权限的表矩阵只读。
                </P>
            ),
        },
        {
            key: 'bulk-edit',
            label: '批量编辑',
            body: (
                <P>
                    在表格视图中选中多行可批量修改同一字段（如统一状态、批量补录负责人）。
                    批量编辑逐行走表级与行级权限校验：无权限的行会跳过并在结果里列出，不会静默写入。
                </P>
            ),
        },
        {
            key: 'ddl-impact',
            label: 'DDL 变更影响预估',
            body: (
                <P>
                    新增必填字段、切换字段类型或建表前，系统会预估对现有数据的影响并给出提示；
                    高风险变更会被拦截或要求确认。字段 DDL 失败时按原子回退口径恢复原结构，不会留下半改状态。
                </P>
            ),
        },
    ],
}

export default topic
