/** 帮助文档 · 教程「roles」正文（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 为什么单独成文件：`tutorials` 曾是一个整段 chunk（gzip 33.7 KiB，触达上限），
 * 而打开任意一篇教程都要下载全部 14 篇。按 L2 主题拆开后，单个主题只加载自己
 * 那一份；正文逐字未改，仅做了文件切分（见 `docs/BUNDLE_BUDGET.md` 的处置口径）。
 */

import { Table } from 'antd'
import HelpFigure from '../../HelpFigure'
import type { HelpTopic } from '../../helpNav'
import { Bullets, HelpLink, P } from '../primitives'

const roleColumns = [
    { title: '角色', dataIndex: 'role', key: 'role', width: 90 },
    { title: '工作区级权限', dataIndex: 'ws', key: 'ws' },
    { title: '表级权限', dataIndex: 'tbl', key: 'tbl' },
]

const roleData = [
    { key: 'owner', role: '所有者', ws: '全部权限，可删除工作区、转让所有权、管理成员', tbl: '全部权限' },
    { key: 'editor', role: '编辑者', ws: '编辑数据、创建视图', tbl: '可录入与编辑数据' },
    { key: 'viewer', role: '查看者', ws: '只读查看（编辑自动生成修改申请）', tbl: '只读查看' },
]

const topic: HelpTopic = {
    key: 'roles',
    label: '权限与角色',
    intro: (
        <P>
            本页你能学到什么：工作区角色、表级授权与视图可见性如何叠加，以及为什么有时编辑会变成修改申请。
            适合谁：要邀请协作者、排查「为什么他改不了」的所有者与编辑者。
            判定顺序与口径以本页为准，其它主题只引用。
        </P>
    ),
    subsections: [
        {
            key: 'model',
            label: '角色模型',
            summary: '角色从高到低：所有者 > 编辑者 > 查看者。',
            body: (
                <>
                    <P>
                        成员角色在工作区设置的「成员管理」中分配；单张表可在「表设置 → 权限」中对成员 / 角色做显式授权，
                        未显式授权时遵循工作区角色。
                    </P>
                    <Table size="small" columns={roleColumns} dataSource={roleData} pagination={false} />
                    <HelpFigure id="permission-model" />
                </>
            ),
        },
        {
            key: 'visibility',
            label: '工作区可见性',
            body: (
                <Bullets
                    items={[
                        '公开：登录用户均可查看。',
                        '仅成员：只有工作区成员可以访问。',
                        '私有：仅拥有者与管理员可见。',
                        '修改后立即生效；可见性只影响「能不能进」，不改变成员角色。',
                    ]}
                />
            ),
        },
        {
            key: 'table-level',
            label: '表级授权',
            body: (
                <P>
                    「表设置 → 权限」包含三件事：我在本表的权限（只读 / 编辑 / 管理数据等动作清单）、
                    数据治理权限的最低角色阈值（合并 / 清洗这类高风险动作）、按角色隐藏字段。
                    隐藏字段对查看者不可见，也不出现在导出与搜索里。
                </P>
            ),
        },
        {
            key: 'row-level',
            label: '行级权限规则',
            body: (
                <P>
                    行级权限决定「同一张表里能看到哪些行」：读范围 = 默认档 + 命中规则的并集，
                    可写规则命中的行一定可读。规则按主体（用户 / 角色档位）与过滤条件表达，
                    由服务端统一合成，读、导出、分析与修改申请都走同一份范围，不会出现「列表看不到、导出拿得到」。
                </P>
            ),
        },
        {
            key: 'view',
            label: '视图可见性',
            body: (
                <Bullets
                    items={[
                        '继承表权限：表内所有能看这张表的人都能看到该视图。',
                        '指定成员可见：仅共享名单内的成员可见，名单可随时调整。',
                        '仅自己可见：默认档，对一切非创建者视同不存在。',
                        '看不到的视图一律按「不存在」处理（不暴露存在性）；能看不能改时才是权限不足。',
                    ]}
                />
            ),
        },
        {
            key: 'approval',
            label: '修改申请兜底',
            body: (
                <P>
                    查看者，或工作区关闭「允许编辑」时的编辑者，保存会转成修改申请：正文 / 数据不直接落库，
                    由所有者 / 编辑者审批后生效。审批口径见
                    <HelpLink section="tutorials" topic="documents" anchor="change-request"> 文档 · 修改申请 </HelpLink>
                    与工作区设置里的「允许编辑」开关。
                </P>
            ),
        },
    ],
}

export default topic
