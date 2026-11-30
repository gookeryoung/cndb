/** 帮助文档 · 教程「quality-checks」正文（ADR 0036 / 需求卡片 0109 按主题细拆）.
 *
 * 为什么单独成文件：`tutorials` 曾是一个整段 chunk（gzip 33.7 KiB，触达上限），
 * 而打开任意一篇教程都要下载全部 14 篇。按 L2 主题拆开后，单个主题只加载自己
 * 那一份；正文逐字未改，仅做了文件切分（见 `docs/BUNDLE_BUDGET.md` 的处置口径）。
 */

import type { HelpTopic } from '../../helpNav'
import { Bullets, CodeBlock, P } from '../primitives'

const topic: HelpTopic = {
    key: 'quality-checks',
    label: '质量检查与流水线',
    intro: (
        <P>
            本页你能学到什么：用 YAML 声明质量规则、按触发条件运行，并处理结构化的检查发现。
            适合谁：要定期检查数据空值 / 重复 / 陈旧，或文档引用与敏感内容的负责人。
            数据表域入口在 <code>/w/:wid/pipelines</code>，文档域在文档区的「质量检查」子页。
        </P>
    ),
    subsections: [
        {
            key: 'concept',
            label: '入口与三个对象',
            summary: '左栏规则清单、右栏运行历史；规则 / 运行 / 发现三者一一可追溯。',
            body: (
                <Bullets
                    items={[
                        <><strong>流水线</strong>：一份 YAML 定义（存 <code>pipeline_workflow</code>），带触发方式与作业 DAG；同名可多域共存，定义随工作区备份导出。</>,
                        <><strong>运行</strong>：一次执行记录（<code>pipeline_run</code>），状态由「发现的严重度 + 步骤结果」推导，同一流水线同时只允许一个运行中：手动重复触发返回 409，事件 / 定时撞上运行中记 <code>skipped_conflict</code>，不重复建运行。</>,
                        <><strong>发现</strong>：结构化结果行（<code>pipeline_finding</code>），带严重度、检查动作与定位信息，<strong>不含字段值</strong>；表目标可直接「转问题」。</>,
                        <><strong>版本</strong>：每次保存 YAML 落一个版本，可回看原文、对比两版差异并一键恢复；详见下方「规则版本与回滚」。</>,
                        '左栏按当前域过滤规则（数据表域只看 table/* 动作，文档域只看 document/*），顶部「全部」展示该域全部规则的运行历史；未选中规则时右栏默认就是全部历史。',
                    ]}
                />
            ),
        },
        {
            key: 'dsl',
            label: '流水线怎么写',
            summary: 'GitHub Actions 形态的 YAML 子集：触发、作业依赖、检查步骤三步走。',
            body: (
                <Bullets
                    items={[
                        <><strong>meta</strong>：<code>name</code> 必填；<code>on</code> 支持手动、事件（数据同步完成 / 文档保存 / 批量变更）与定时（cron 表达式按工作区时区解释）。</>,
                        <><strong>jobs</strong>：<code>needs</code> 声明前置作业形成 DAG，<code>if</code> 用 <code>{'${{ }}'}</code> 白名单表达式（无 eval、无任意代码），<code>with.table</code> 引用工作区真实数据表。</>,
                        <><strong>steps</strong>：<code>uses:</code> 引用检查动作（<code>域/动作</code>，如 <code>table/null-rate</code>），<code>with:</code> 传参数，<code>severity</code> 决定命中后的严重度，<code>continue-on-error</code> 让失败不中断后续步骤。</>,
                        '保存 / 修改时整份 YAML 编译为 IR：未知动作、非法参数、非法表达式都当场 400 拒绝，运行期只会出现业务数据层面的问题，不会出现语法错误。',
                        '列表页可直接打开 YAML 编辑抽屉；编辑器带行号、关键字与 `${{ }}` 高亮、2 空格自动缩进，输入时按上下文补全关键字 / `uses` 检查动作 / `with` 参数 / `needs` 作业 / `vars` 变量（敏感检查的 `logic` 会提示 `any` / `all` 与已定义规则名，`rules` 项内提示 `name` / `keywords` / `patterns`），也可在检查动作目录点「插入」插到光标处；示例工作区带 4 条示例流水线（随 <code>cndb seed</code> 注入，只注入定义不触发运行），其中「文档敏感内容组合巡检」演示单规则与 `and / or / not` + 括号组合。',
                    ]}
                />
            ),
        },
        {
            key: 'checks',
            label: '检查动作与发现处理',
            summary: '检查只读：不修改业务数据，结论单一口径。',
            body: (
                <Bullets
                    items={[
                        <><strong>数据表族</strong>：<code>table/null-rate</code>（空值率）、<code>table/duplicates</code>（判重，复用治理的归一化口径）、<code>table/value-range</code>（区间）、<code>table/stale</code>（新鲜度）。</>,
                        <><strong>文档族</strong>：<code>document/broken-refs</code>（图表 / 数据表 / 附件引用失效）、<code>document/chart-blocks</code>（图表块结构与上限）、<code>document/links</code>（站内 wikilink 与文件引用登记）、<code>document/sensitive</code>（敏感内容：关键词 / 正则 / 命名规则逻辑组合）。</>,
                        <><strong>document/sensitive</strong>：<code>keywords</code> / <code>patterns</code> / <code>rules</code> 声明规则，<code>logic</code> 支持 any / all 或 and·or·not 表达式组合多条规则；发现展示文档标题、行号与命中行的有界上下文（高亮命中，类似 GitHub 注解），不可见草稿会脱敏。</>,
                        '检查按工作区视角运行，不受触发人个人权限影响；隐藏字段不参与、发现里也不带字段值，避免变成侧信道。',
                        '规则清单「全部」行右侧的运行图标可一键运行本域全部启用规则：停用的规则自动跳过，已有进行中运行的规则单独提示，不影响其余规则触发。',
                        '发现的严重度可筛，表目标发现的「转问题」会在目标表建一条问题（标题带严重度与消息，描述含检查动作与定位，类别 data_error）；非表目标不支持转换。',
                    ]}
                />
            ),
        },
        {
            key: 'examples',
            label: '典型示例',
            summary: '四份可直接使用的 YAML：数据表巡检、事件触发、敏感内容组合与文档引用体检。',
            body: (
                <>
                    <P>
                        下面四份 YAML 可直接粘贴到「质量检查 → 新建流水线」；表名与字段名换成工作区里的真实名称即可。
                        示例工作区（随 <code>cndb seed</code> 注入）自带四份同族定义，可在列表里直接运行或复制改造。
                    </P>
                    <CodeBlock
                        title="① 数据表日常巡检：手动 + 每周一定时"
                        code={
                            'name: 销售数据质量巡检\non:\n  manual: true\n  schedule: "0 9 * * 1"\nvars:\n  null_limit: 0.02\njobs:\n  订单口径:\n    steps:\n      - uses: table/null-rate\n        with:\n          table: 电商销售\n          fields: [订单号, 销售额, 日期]\n          max_rate: 0\n        severity: error\n      - uses: table/duplicates\n        with:\n          table: 电商销售\n          fields: [订单号]\n        severity: error\n      - uses: table/value-range\n        with:\n          table: 电商销售\n          fields: [单价, 销售额, 评分]\n          min: "0"\n  批次口径:\n    steps:\n      - uses: table/null-rate\n        with:\n          table: 产品批次\n          fields: [批次号, 生产日期, 合格数]\n          max_rate: ${{ vars.null_limit }}\n      - uses: table/stale\n        with:\n          table: 产品批次\n          field: 生产日期\n          max_age_days: 30\n        severity: info\n        continue-on-error: true\n'
                        }
                    />
                    <Bullets
                        items={[
                            <><code>max_rate: 0</code> 表示一个空值都不允许；阈值收口到 <code>vars</code>，后调只改一处。</>,
                            <><code>min</code> / <code>max</code> 是字符串参数，必须带引号（<code>{'min: "0"'}</code>）；裸数字会在保存时被类型校验拒绝。</>,
                            <><code>severity: info</code> + <code>continue-on-error: true</code> 让新鲜度提醒不阻断作业，「失败」只留给真正需要处理的问题。</>,
                        ]}
                    />
                    <CodeBlock
                        title="② 记录变更即检：事件触发 + 作业依赖"
                        code={
                            'name: 客户台账变更巡检\non:\n  events: [record.updated]\nvars:\n  is_customer_table: ${{ startswith(on.table_name, \'客户\') }}\njobs:\n  判重:\n    if: ${{ vars.is_customer_table }}\n    steps:\n      - uses: table/duplicates\n        with:\n          table: 客户流失\n          fields: [客户ID]\n        severity: error\n  空值:\n    needs: 判重\n    steps:\n      - uses: table/null-rate\n        with:\n          table: 客户流失\n          fields: [客户ID, 在网月数]\n          max_rate: 0.02\n'
                        }
                    />
                    <Bullets
                        items={[
                            <><code>record.updated</code> 在数据表批量建行 / 改行 / 删行提交后触发；其他表变更时 <code>if</code> 为假，作业与下游一起跳过。</>,
                            <><code>needs</code> 保证判重通过后才查空值；上游作业不是 <code>success</code> 时下游直接 <code>skipped</code>。</>,
                            '事件触发只引用定义里写死的表；需要按事件表动态切换检查目标时，用 on.table_name 做条件分支，不要指望自动改 table。',
                        ]}
                    />
                    <CodeBlock
                        title="③ 文档敏感内容组合：规则名 + and / or / not"
                        code={
                            'name: 文档敏感内容组合巡检\non:\n  events: [document.saved]\njobs:\n  组合规则:\n    steps:\n      - uses: document/sensitive\n        with:\n          rules:\n            - name: 手机号\n              patterns: [\'\\b1[3-9]\\d{9}\\b\']\n            - name: 白名单\n              keywords: [公开联系人, 客服热线, 白名单]\n            - name: 内部资料\n              keywords: [内部资料, 内部底价]\n          logic: 手机号 and not (白名单 or 内部资料)\n        severity: warn\n'
                        }
                    />
                    <Bullets
                        items={[
                            <><code>rules</code> 里每条规则命中任一关键词或正则即算命中，规则名在 <code>logic</code> 中按字面引用。</>,
                            '上面的口径是「命中手机号，且不在公开联系人 / 内部资料上下文里」才告警；客户公开联系方式可作对照组验证不误报。',
                            <><code>logic</code> 支持 <code>any</code> / <code>all</code> 或 <code>and</code> / <code>or</code> / <code>not</code> 加括号；只有一条规则时可直接写 <code>{'{name: 证件号, patterns: [...]}'}</code>。</>,
                        ]}
                    />
                    <CodeBlock
                        title="④ 文档引用体检：链接、引用与图表块"
                        code={
                            'name: 文档引用体检\non:\n  schedule: "0 6 * * 1"\njobs:\n  文档体检:\n    steps:\n      - uses: document/links\n      - uses: document/broken-refs\n        with:\n          scopes: [table, chart, file]\n      - uses: document/chart-blocks\n        with:\n          max_blocks: 40\n'
                        }
                    />
                    <Bullets
                        items={[
                            '文档族三类动作分别覆盖 wikilink、表 / 图表 / 附件引用与图表块结构；发现带文档标题与行号，不携带正文片段。',
                            <><code>scopes</code> 可只查 <code>table</code> / <code>chart</code> / <code>file</code> 中的一类，默认三者全查。</>,
                            '检查只读：不会自动修链接或改文档，处理仍由人完成；表目标发现可在运行详情里「转问题」跟踪。',
                        ]}
                    />
                </>
            ),
        },
        {
            key: 'versions',
            label: '规则版本与回滚',
            summary: '保存即落版：回看原文、两版对比、一键恢复，改坏可回到上一版。',
            body: (
                <>
                    <P>
                        规则列表每行的「版本历史」按钮，或 YAML 编辑抽屉顶部动作条，都能打开同一份版本抽屉。
                        列表显示版本号、类型（主动保存 / 版本恢复）与保存时间，选中一版即可回看当时的原文。
                    </P>
                    <Bullets
                        items={[
                            '新建成功落 v1；只有 YAML 原文真正变化才落新版，只切启用状态或重复保存相同内容不会产生新版本。',
                            '任选两版可看统一 diff（带增删行数）；确认后点「恢复此版本」，系统按该版原文重新编译并保存为一个新的「版本恢复」版本。',
                            '恢复不删除任何历史；DSL 非法返回 400、名称冲突返回 409，失败时零写入，现有定义不受影响。',
                            '查看者可回看与对比，但不能恢复；版本随工作区备份导出，恢复工作区时一并还原。',
                        ]}
                    />
                </>
            ),
        },
        {
            key: 'schedule',
            label: '定时运行与部署',
            summary: '定时触发靠 CLI + cron，不引入常驻调度线程。',
            body: (
                <Bullets
                    items={[
                        '定时流水线由 cron 调 <code>cndb pipeline tick</code> 扫描到期定义并同步执行（<code>deploy/pipeline.sh</code> 为现成入口）；分钟槽水位去重保证同一分钟不重复触发。',
                        '事件触发（同步完成 / 文档保存 / 批量变更）由业务路径自行投递，记录批量变更只记一次、不逐行触发。',
                        '运行历史默认按当前域全部规则展示，运行中每 1.5s 轮询，结束即停。',
                    ]}
                />
            ),
        },
    ],
}

export default topic
