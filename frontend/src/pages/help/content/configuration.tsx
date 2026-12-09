/** 帮助文档 · 系统配置（ADR 0036）.
 *
 * 四个主题按「配置对象的归属」切：工作区、个人、管理台（跨工作区）、
 * 存储与部署（实例级）。同一开关只在一个主题里写全，其余位置用链接指过去。
 */

import type { HelpTopic } from '../helpNav'
import { Bullets, HelpLink, Note, P } from './primitives'

const workspace: HelpTopic = {
    key: 'workspace',
    label: '工作区设置',
    intro: <P>本页你能学到什么：工作区的基本设置、成员邀请与角色分配、用量统计分别在哪里改。适合谁：工作区所有者与管理员。</P>,
    subsections: [
        {
            key: 'basic',
            label: '基本信息与功能模块',
            body: (
                <P>
                    在「工作区设置 → 常规设置」修改名称与描述。功能模块按需勾选决定开放的功能：
                    数据表（勾选后数据分析一并开放，且仅在数据表模块下显示）、文档；质量检查恒可用
                    （数据表段为数据表检查，文档段为文档检查）。
                    修改后顶栏一级导航、二级页签与侧栏随之调整，已有数据不会被删除。
                </P>
            ),
        },
        {
            key: 'visibility',
            label: '公开性',
            body: (
                <P>
                    公开：登录用户均可查看；成员可见：仅工作区成员可访问；私有：仅所有者与管理员可见。
                    修改后立即生效。三档的完整口径见
                    <HelpLink section="tutorials" topic="roles" anchor="visibility"> 权限与角色 · 工作区可见性 </HelpLink>。
                </P>
            ),
        },
        {
            key: 'member',
            label: '成员与角色',
            body: (
                <P>
                    「成员管理」按所有者 / 编辑者 / 查看者三区展示成员，可邀请、改角色、移除；仅所有者可管理成员。
                    单张表还可以在「表设置 → 权限」中做更细的显式授权。
                </P>
            ),
        },
        {
            key: 'backup',
            label: '备份与导入',
            body: (
                <>
                    <P>
                        工作区列表页展开工作区后的「备份」只提供全量归档（.tar.gz）：包含数据表结构与数据、视图与表权限、
                        文档（含版本历史 / 草稿 / 回收站）、议题与分享、数据源会话与同步游标、采集策略、附件与外存正文。
                        旧备份里若含已移除的「设计」数据，导入时会跳过并在结果里给出提示，其余内容照常导入。
                        可按需关闭「包含数据源密钥」。
                    </P>
                    <P>
                        恢复统一走列表页「导入工作区」：默认<b>导入为新工作区</b>（推荐，不覆盖任何现有数据），
                        新工作区名称默认在归档名称后追加导入时间（如「项目库（导入 2026-11-02 23:00）」），也可自行修改；
                        当归档内工作区名与当前用户为 owner 的同名工作区匹配时，才会出现「覆盖恢复到已有工作区」选项，
                        需勾选风险确认并输入工作区名称，覆盖后不可撤销。
                    </P>
                </>
            ),
        },
        {
            key: 'allow-edit',
            label: '编辑权限开关',
            body: (
                <>
                    <P>
                        关闭「编辑权限」后，编辑者的保存会转为修改申请，由所有者 / 编辑者审批后生效；
                        适合需要留痕或集中审核的阶段。所有者自身仍可直接修改。
                    </P>
                    <Note>关闭期间新建的数据与文档仍会保存，只是写入路径变成申请；恢复开关后未审批的申请不会自动生效。</Note>
                </>
            ),
        },
        {
            key: 'stats',
            label: '统计与配额',
            body: (
                <P>
                    「统计」页展示表数、文档数、成员数、存储用量，以及工作区只读信息；存储上限由管理员在
                    <HelpLink section="configuration" topic="admin" anchor="storage"> 管理台 · 空间分配 </HelpLink>
                    中设置，用超后上传会被拒绝。
                </P>
            ),
        },
        {
            key: 'danger',
            label: '危险操作',
            body: (
                <Note kind="warn">
                    「常规设置」底部的危险操作区集中提供「转让所有权」与「删除工作区」。删除工作区会永久删除其中的数据表、数据行、视图、文档与成员关系，无法恢复。删除前先用
                    <HelpLink section="configuration" topic="admin" anchor="backup"> 管理台 · 系统备份 </HelpLink>
                    做一次整库备份。所有权可转让给其他成员，转让后自己降为编辑者。
                </Note>
            ),
        },
    ],
}

const personal: HelpTopic = {
    key: 'personal',
    label: '个人设置',
    intro: <P>本页你能学到什么：账号资料、界面主题、表格偏好在哪里改，以及哪些设置只影响自己。适合谁：所有成员。</P>,
    subsections: [
        {
            key: 'account',
            label: '账号资料',
            body: <P>点击右上角头像 →「个人设置 → 资料」，可修改昵称与邮箱；用户名只读。密码修改在资料页下方，需要先验证当前密码。</P>,
        },
        {
            key: 'theme',
            label: '主题与显示',
            body: (
                <P>
                    「主题」页签切换配色与字号；选择按账号保存，登录后在任意设备一致。
                    默认字号与字重口径是全站统一的，界面里的表格密度可在「表格」页签单独调整。
                </P>
            ),
        },
        {
            key: 'preference',
            label: '收藏与排序偏好',
            body: (
                <P>
                    首页「我的视图」收藏与工作区排序都按用户保存，换设备后仍然是同一顺序；
                    怎么加收藏见 <HelpLink section="tutorials" topic="search" anchor="favorite"> 搜索与收藏 · 我的视图收藏 </HelpLink>。
                </P>
            ),
        },
        {
            key: 'landing',
            label: '进入工作区先看哪一页',
            body: (
                <P>
                    默认进工作区先打开「数据表」。想先看文档：「个人设置 → 默认页」把「文档」上移到第一位即可，
                    数据表 / 文档两者的先后顺序都能调，按账号保存、换设备一致。
                    该顺序只管「进入工作区时的默认页」，顶部一级导航顺序不变；
                    排在前面但当次工作区未勾选的模块会自动跳过，不会落到空白页。
                </P>
            ),
        },
    ],
}

const admin: HelpTopic = {
    key: 'admin',
    label: '管理台',
    intro: <P>本页你能学到什么：账号、事件、空间、备份恢复与运行信息这些实例级配置在哪里管。适合谁：系统管理员。</P>,
    subsections: [
        {
            key: 'users',
            label: '用户管理',
            body: (
                <P>
                    查看账号资料、角色与启停状态；停用后立即无法登录，已登录会话在下一次请求时失效。
                    所有变更写入操作日志，可在事件流里追溯。
                </P>
            ),
        },
        {
            key: 'storage',
            label: '空间分配',
            body: (
                <P>
                    按工作区设置存储上限（默认 100MB）并查看已用空间与使用率。统计来自后台定期同步的快照，
                    进入页面即展示已有结果，不阻塞等待实时统计；上传预判与工作区详情读同一份快照。
                </P>
            ),
        },
        {
            key: 'events',
            label: '事件流',
            body: (
                <P>
                    跨插件统一的事件视图，可按动作与关键词检索，用于追溯「谁在什么时候改了什么」。
                    排查页面异常时，可先按时间与动作定位一次请求。
                </P>
            ),
            items: [
                {
                    key: 'retention',
                    label: '审计留存与清理',
                    body: (
                        <P>
                            行审计与统一事件默认按 180 天留存（环境变量 <code>AUDIT_RETENTION_DAYS</code> 可改，0 为关闭清理）。
                            运维清理走 <code>cndb tables purge-audit</code>：默认只演练并报告过期条数，加 <code>--apply</code> 才真删，
                            分批执行、可重复运行。清理只按时间不按条数，删除后不可恢复，执行前先做系统备份。
                        </P>
                    ),
                },
            ],
        },
        {
            key: 'backup',
            label: '系统备份',
            body: (
                <P>
                    把整库打包为 .tar.gz（含 manifest 元信息与附件目录）。备份模式可选自动 / 完整（打包数据库文件，最快）/
                    兼容（逐表导出，适用面更广）。备份包可下载归档，建议升级前与大批量导入前各做一次。
                </P>
            ),
        },
        {
            key: 'restore',
            label: '系统恢复',
            body: (
                <Note kind="warn">
                    恢复会校验备份包后覆盖式还原，操作不可撤销，且会覆盖当前全部数据。恢复前先做一次当前状态的备份；
                    备份包版本与当前应用不兼容时会被拒绝，不会半途写入。
                </Note>
            ),
        },
        {
            key: 'info',
            label: '系统信息',
            body: <P>展示应用名称与版本、数据库类型与路径、数据 / 附件目录、认证开关与时区，反馈问题时请一并提供这些信息。</P>,
        },
    ],
}

const storage: HelpTopic = {
    key: 'storage',
    label: '存储、备份与部署',
    intro: <P>本页你能学到什么：数据落在哪、空间怎么分配、如何备份恢复，以及离线环境怎么安装升级。适合谁：部署与运维负责人。</P>,
    subsections: [
        {
            key: 'where',
            label: '数据落点',
            body: (
                <P>
                    晶格协同是自托管应用，数据存储在服务器本地的 SQLite 数据库中；打包安装版存放在系统用户数据目录
                    （如 Windows 的 %APPDATA%\cndb）。附件与帮助图示快照写在数据目录下的子目录，可随实例迁移。
                </P>
            ),
        },
        {
            key: 'space',
            label: '空间与配额',
            body: (
                <P>
                    配额按工作区计算，含数据行、文档正文、附件与上传的资产；管理员在
                    <HelpLink section="configuration" topic="admin" anchor="storage"> 管理台 · 空间分配 </HelpLink>
                    中调整上限。接近上限时上传会被拒绝，删除回收站内容后才释放。
                </P>
            ),
        },
        {
            key: 'backup',
            label: '备份与恢复',
            body: (
                <P>
                    备份 / 恢复入口都在管理台，口径见
                    <HelpLink section="configuration" topic="admin" anchor="backup"> 管理台 · 系统备份 </HelpLink>
                    与 <HelpLink section="configuration" topic="admin" anchor="restore"> 系统恢复 </HelpLink>。
                    迁移实例时：备份 → 部署新实例 → 恢复，比直接拷贝数据库文件更安全（含附件与 schema 版本校验）。
                </P>
            ),
        },
        {
            key: 'offline',
            label: '离线部署与升级',
            body: (
                <Bullets
                    items={[
                        '离线环境通过导出镜像与部署脚本安装，不依赖外网拉包。',
                        '升级前先做一次系统备份，避免迁移失败无法回退。',
                        '升级会执行数据库迁移；迁移失败时保留原库，按部署文档回滚镜像即可。',
                    ]}
                />
            ),
        },
        {
            key: 'env',
            label: '关键环境变量',
            body: (
                <Bullets
                    items={[
                        '认证开关：关闭时为开放访问，仅适合内网试用环境。',
                        '数据库与数据目录、附件目录：迁移实例时需一并迁移。',
                        '帮助图示刷新：可开关后台定期重建并调整周期。',
                        '后台统计刷新：控制空间分配快照的同步周期。',
                    ]}
                />
            ),
        },
    ],
}

export const configurationTopics: HelpTopic[] = [workspace, personal, admin, storage]

/** 供 helpNav 的 HELP_SECTION_LOADERS 按部分懒加载（0090 C1）。 */
export default configurationTopics
