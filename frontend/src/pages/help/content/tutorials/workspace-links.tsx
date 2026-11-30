/** 帮助文档 · 教程「workspace-links」正文（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 为什么单独成文件：`tutorials` 曾是一个整段 chunk（gzip 33.7 KiB，触达上限），
 * 而打开任意一篇教程都要下载全部 14 篇。按 L2 主题拆开后，单个主题只加载自己
 * 那一份；正文逐字未改，仅做了文件切分（见 `docs/BUNDLE_BUDGET.md` 的处置口径）。
 */

import type { HelpTopic } from '../../helpNav'
import { HelpLink, P } from '../primitives'

const topic: HelpTopic = {
    key: 'workspace-links',
    label: '工作区链接与跨工作区分析',
    intro: (
        <P>
            本页你能学到什么：怎么把另一个工作区的数据以只读方式接进来，链接从申请到到期怎么走，以及怎么用它做跨工作区汇总与关联。
            适合谁：需要汇总多个工作区数据、又不希望复制数据造成漂移的成员。
        </P>
    ),
    subsections: [
        {
            key: 'link-lifecycle',
            label: '链接的生命周期',
            items: [
                {
                    key: 'request',
                    label: '发起链接',
                    body: (
                        <P>
                            在目标工作区发起链接申请：选择源工作区与授权方式（批量只读成员，或来源团队的数据授权）。
                            链接本身不复制数据，只建立受权限约束的只读通路。
                        </P>
                    ),
                },
                {
                    key: 'approve',
                    label: '源拥有者批准',
                    body: (
                        <P>
                            链接必须由源工作区拥有者批准后才生效。批准不会把来源成员提权，也不会绕开行级权限；
                            后续所有读操作仍按来源工作区的可见范围判定。
                        </P>
                    ),
                },
                {
                    key: 'expiry',
                    label: '到期与撤销',
                    body: (
                        <P>
                            链接有有效期，到期自动失效；拥有者也可以随时撤销。失效后链接表与分析数据源都不可再读，
                            已保存的分析模板配置保留，重新授权后可直接使用。
                        </P>
                    ),
                },
            ],
        },
        {
            key: 'readonly-grid',
            label: '链接表只读网格',
            body: (
                <P>
                    批准后在目标工作区出现链接表：打开方式与普通表一致，但只能查看，不能新增、编辑或导出超出来源权限的行。
                    导出、筛选与统计沿用来源表的行级权限与视图口径，见
                    <HelpLink section="tutorials" topic="roles" anchor="model"> 权限与角色 · 角色模型 </HelpLink>。
                </P>
            ),
        },
        {
            key: 'cross-workspace-analytics',
            label: '跨工作区分析',
            items: [
                {
                    key: 'union',
                    label: '多链接汇总（union all）',
                    body: (
                        <P>
                            分析数据源可同时选多个链接表做纵向汇总（union all）。各输入的字段按名称对齐，
                            每条输入仍按自己的权限读数；只汇总有权限的行。
                        </P>
                    ),
                },
                {
                    key: 'join',
                    label: '关联查询（left / inner join）',
                    body: (
                        <P>
                            多个链接表可按关联字段做 left / inner join，用于跨工作区对照。不支持右外连接与全外连接，
                            也不支持嵌套关联；复杂汇总建议先在工作区内整理成视图。
                        </P>
                    ),
                },
            ],
        },
        {
            key: 'broken-links',
            label: '链接失效与修复',
            body: (
                <P>
                    源表被删除、链接被撤销或到期时，链接表与分析数据源会显示失效原因并停止读数。
                    到源工作区重新授权或重建链接即可恢复；文档里的表引用可到
                    <HelpLink section="tutorials" topic="documents" anchor="tree"> 文档 · 文档结构树 </HelpLink> 检查断链。
                </P>
            ),
        },
    ],
}

export default topic
