/** 帮助文档 · 教程「analytics」正文（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 为什么单独成文件：`tutorials` 曾是一个整段 chunk（gzip 33.7 KiB，触达上限），
 * 而打开任意一篇教程都要下载全部 14 篇。按 L2 主题拆开后，单个主题只加载自己
 * 那一份；正文逐字未改，仅做了文件切分（见 `docs/BUNDLE_BUDGET.md` 的处置口径）。
 */

import type { HelpTopic } from '../../helpNav'
import { Bullets, HelpLink, P } from '../primitives'

const topic: HelpTopic = {
    key: 'analytics',
    label: '数据分析与图表',
    intro: <P>本页你能学到什么：把公式、分组汇总、图表与描述统计拼成一份分析结果，并保存为模板复用。适合谁：需要从数据表里做汇总、对比与图表汇报的成员。</P>,
    subsections: [
        {
            key: 'entry',
            label: '入口与数据范围',
            body: (
                <Bullets
                    items={[
                        '工作区页签「数据分析」进入；同一工作区可保存多个分析模板。',
                        '先选数据表，再选字段；只统计你有权读取的行（行级权限与分析共用同一范围）。',
                        '「分析范围」是运行时参数，只影响本次扫描，不写入模板。',
                    ]}
                />
            ),
        },
        {
            key: 'formula',
            label: '公式与指标',
            body: (
                <P>
                    公式用字段名与函数表达（如金额 / 数量、四舍五入、条件判断），支持多行与实时校验；
                    计算出错会指出具体字段或语法位置。公式结果既可以进图表，也可以作为分组汇总的指标。
                </P>
            ),
        },
        {
            key: 'summary',
            label: '分组汇总与统计',
            body: (
                <P>
                    选分组字段 + 指标（字段或公式 × 聚合方式），可排序、取 Top N；
                    另有描述统计（方差、极差、非空率）用于快速判断数据质量与分布。
                </P>
            ),
        },
        {
            key: 'chart',
            label: '图表可视化',
            body: (
                <P>
                    选图表类型与维度 / 指标 / 系列，结果图可导出 PNG。趋势看折线、构成看饼图 / 柱状、
                    分布看直方图 / 箱线图。只做「看一张表」时用表格的图表视图更轻，见
                    <HelpLink section="tutorials" topic="view-types" anchor="stats"> 视图类型 · 交叉与统计 </HelpLink>。
                </P>
            ),
        },
        {
            key: 'ai',
            label: '大模型辅助',
            body: (
                <P>
                    可以用一句话生成分析配置，或让模型解读当前结论。生成结果只填进编辑态，不会自动保存；
                    模型读到的仍是你的权限范围内的数据。使用前需先完成
                    <HelpLink section="configuration" topic="personal" anchor="llm"> 个人设置 · 大模型连接 </HelpLink>。
                </P>
            ),
        },
        {
            key: 'reuse',
            label: '保存与复用',
            body: (
                <P>
                    分析可保存为模板，支持另存为副本、重命名与删除；`?template=&lt;id&gt;` 深链可直接打开某个模板。
                    模板只保存配置，不保存结果，数据更新后重新运行即可。
                </P>
            ),
        },
    ],
}

export default topic
