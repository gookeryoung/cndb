/** 帮助文档 · 教程「record-lifecycle」正文（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 为什么单独成文件：`tutorials` 曾是一个整段 chunk（gzip 33.7 KiB，触达上限），
 * 而打开任意一篇教程都要下载全部 14 篇。按 L2 主题拆开后，单个主题只加载自己
 * 那一份；正文逐字未改，仅做了文件切分（见 `docs/BUNDLE_BUDGET.md` 的处置口径）。
 */

import type { HelpTopic } from '../../helpNav'
import { P } from '../primitives'

const topic: HelpTopic = {
    key: 'record-lifecycle',
    label: '记录生命周期与回滚',
    intro: (
        <P>
            本页你能学到什么：误删的行怎么找回、历史版本怎么对比并回滚、多人同时保存冲突时该怎么处理。
            适合谁：经常录入和修正业务数据、担心「改错回不去」的成员。
        </P>
    ),
    subsections: [
        {
            key: 'row-recycle-bin',
            label: '行回收站',
            items: [
                {
                    key: 'restore',
                    label: '恢复误删行',
                    body: (
                        <P>
                            删除的行先进入行回收站，不会立刻消失。在表的回收站里按删除时间找到该行，
                            确认原表字段仍匹配后点「恢复」，行会回到原表；恢复需要表的编辑权限。
                        </P>
                    ),
                },
                {
                    key: 'purge',
                    label: '清空与不可恢复',
                    body: (
                        <P>
                            从回收站彻底删除后不可恢复。清空前会列出影响行数与所在表，
                            管理员或拥有者确认后才执行；导出与统计都不包含回收站里的行。
                        </P>
                    ),
                },
            ],
        },
        {
            key: 'row-history',
            label: '行历史与回滚',
            body: (
                <P>
                    每次行变更都有历史记录：可查看谁在何时把哪几个字段改成什么值，并选择某个版本回滚。
                    回滚会生成一条新的变更记录，不会抹掉历史；回滚后行级权限与审计口径不变。
                </P>
            ),
        },
        {
            key: 'concurrency',
            label: '并发冲突与写入幂等',
            items: [
                {
                    key: 'conflict',
                    label: '多人同时改同一行',
                    body: (
                        <P>
                            保存时若发现你看到的是旧版本，会提示「数据已被其他人更新」并展示最新值。
                            先刷新查看最新行，再决定覆盖还是放弃本地修改；不会静默覆盖同事的改动。
                        </P>
                    ),
                },
                {
                    key: 'idempotency',
                    label: '重复提交不会重复建行',
                    body: (
                        <P>
                            导入与批量写入按幂等键去重：同一批数据重复提交不会产生重复行。
                            网络超时后先查导入报告，不要立刻再点一次提交。
                        </P>
                    ),
                },
            ],
        },
    ],
}

export default topic
