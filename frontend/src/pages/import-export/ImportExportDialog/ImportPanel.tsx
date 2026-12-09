/** 导入面板 — 文件上传 + 两阶段预览 + 异步进度轮询 + Diff 视图 + 数据质量面板.
 *
 * V3 流程：
 *   1. 用户上传文件（不带 matchKeys），系统解析+校验，全量展示为"待新增"
 *   2. 用户在预览面板里选择参考列 + 点击"执行 DIFF"
 *   3. 后端重新 analyze，返回 new/update 分类 + 字段级 diff
 *   4. Diff 视图：新增行绿底 / 更新行蓝底；更新行字段级红/绿 chip old→new 对比 + 变更汇总列，
 *      无更新行时空态区分"未选参考列 / 无匹配行 / 命中但字段无变化"
 *
 * 从合并版「导入/导出」对话框拆出：导入全流程状态与渲染内聚于此，外层 Modal 由
 * `UpdateDialog`（更新 / API 抓取）负责.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Progress, App as AntApp, Space, Select, Alert, Empty, Upload, Table, Tabs, Tag, Collapse, Radio, Descriptions, Tooltip, Checkbox } from 'antd'
import { InboxOutlined, DownloadOutlined, FileTextOutlined, SettingOutlined, ReloadOutlined, SwapOutlined } from '@ant-design/icons'
import { importApi } from '@/api'
import type { ImportTaskInfo, Field, ValidationReport } from '@/api'
import HelpTip from '@/components/HelpTip'
import { ACCEPTED_EXT, type Phase } from './importPreview'
import { scrollActiveTabIntoViewNextFrame } from '@/layouts/tabScroll'
import MiniStat from './MiniStat'
import ImportDiffTable from './ImportDiffTable'
import ImportQualityPanel from './ImportQualityPanel'
import { mixColor } from '@/theme/themeMix'
import { WEIGHT } from '@/theme/tokens'

const { Dragger } = Upload

interface ImportPanelProps {
    /** 外层 Modal 打开时才轮询；关闭时由容器传入 false 触发状态清理 */
    open: boolean
    wid: string
    tid: string
    /** 当前表的活动字段列表（用于参考列多选） */
    fields?: Field[]
    onClose: () => void
    /** 导入成功后调用（刷新列表等） */
    onImported?: () => void
}

export default function ImportPanel({ open, wid, tid, fields = [], onClose, onImported }: ImportPanelProps) {
    const { message } = AntApp.useApp()
    const [task, setTask] = useState<ImportTaskInfo | null>(null)
    const [phase, setPhase] = useState<Phase>('idle')
    const [polling, setPolling] = useState(false)

    // V3: 参考列选择 + 高级设置
    const [matchKeys, setMatchKeys] = useState<string[]>([])
    const [unknownColsStrategy, setUnknownColsStrategy] = useState<'drop' | 'add_text_field'>('add_text_field')
    // V3: 用户勾选丢弃的 planned_columns 字段名列表（默认全创建）
    const [droppedColumns, setDroppedColumns] = useState<string[]>([])
    const [diffing, setDiffing] = useState(false)  // 执行 DIFF 的 loading

    // V3: 数据质量面板 —— 用户勾选的清洗建议列表（完整 suggestion 对象）
    const [selectedCleaningActions, setSelectedCleaningActions] = useState<any[]>([])
    /** 预览页签条容器：窄屏 4 个页签（含计数）超出 390px，切换/报告更新后把激活页签滚入可视区 */
    const previewTabsRef = useRef<HTMLDivElement>(null)
    const scrollPreviewTabs = useCallback(() => {
        const wrap = previewTabsRef.current?.querySelector('.ant-tabs-nav-wrap') as HTMLElement | null
        scrollActiveTabIntoViewNextFrame(wrap)
    }, [])
    const previewReportForTabs = (task as (ImportTaskInfo & { validation_report?: any }) | null)?.validation_report
    useEffect(() => {
        scrollPreviewTabs()
    }, [previewReportForTabs, matchKeys, scrollPreviewTabs])

    /** 已被自动标记为「丢弃」的行号列（只自动丢弃一次：用户勾回后不再干预） */
    const autoDroppedRowIndexRef = useRef<Set<string>>(new Set())

    const pollTimer = useRef<number | null>(null)
    // 连续轮询失败次数：网络/服务中断（如部署重启）时不再静默，超阈值给出明确提示
    const pollFailures = useRef(0)

    // 关闭时清理
    useEffect(() => {
        if (!open) {
            if (pollTimer.current) {
                clearInterval(pollTimer.current)
                pollTimer.current = null
            }
            setTask(null)
            setPolling(false)
            setPhase('idle')
            setMatchKeys([])
            setUnknownColsStrategy('add_text_field')
            setDroppedColumns([])
            autoDroppedRowIndexRef.current.clear()
            setDiffing(false)
        }
    }, [open])

    const previewReport = task?.validation_report

    /** 行号列（序号列）：后端按「名称 + 连续序号值」双条件命中，建议默认不建字段 ——
     *  表格视图本身已有合成序号列，同时导入会并排出现两列（见 transfer/row_index_column.py） */
    const rowIndexColumnNames = useMemo(
        () => (previewReport?.row_index_columns ?? []).map(c => c.name),
        [previewReport],
    )
    const rowIndexDefaultSkip = useMemo(
        () => (previewReport?.row_index_columns ?? []).filter(c => c.default_skip).map(c => c.name),
        [previewReport],
    )

    // 报告出来后把行号列预置为「丢弃」（复用未知列丢弃通道，用户可勾回）
    useEffect(() => {
        const fresh = rowIndexDefaultSkip.filter(n => !autoDroppedRowIndexRef.current.has(n))
        if (fresh.length === 0) return
        for (const name of fresh) autoDroppedRowIndexRef.current.add(name)
        setDroppedColumns(prev => [...new Set([...prev, ...fresh])])
    }, [rowIndexDefaultSkip])

    // 轮询任务状态
    useEffect(() => {
        if (!polling || !task) return
        pollTimer.current = window.setInterval(async () => {
            try {
                const info = await importApi.getTask(wid, tid, task.task_id)
                pollFailures.current = 0
                setTask(info)
                // 无进展提示：服务端会回收中断任务（进程重启等），但若仍长时间无进展，主动告知用户
                const stalled = (info as ImportTaskInfo & { stalled_seconds?: number }).stalled_seconds ?? 0
                if (stalled > 180 && (info.status === 'running' || info.status === 'pending_validation')) {
                    message.warning(
                        `导入任务已 ${Math.round(stalled)} 秒没有进展，可能已中断。请关闭后重新上传文件重试。`,
                        6,
                    )
                }
                if (info.status === 'pending_confirm') {
                    setPolling(false)
                    setDiffing(false)
                    setPhase('preview')
                } else if (info.status === 'done') {
                    setPolling(false)
                    setPhase('done')
                    const imported = (info as ImportTaskInfo & { validation_report?: any }).validation_report?.actually_imported ?? info.imported_rows ?? 0
                    if (imported > 0) {
                        message.success(`导入完成：${imported} 行`)
                    }
                    onImported?.()
                } else if (info.status === 'failed') {
                    setPolling(false)
                    setDiffing(false)
                    setPhase('failed')
                    message.error(`导入失败：${info.error_message ?? '未知错误'}`)
                }
            } catch (err: unknown) {
                // 轮询失败必须让用户看见：部署重启/网络中断时，旧实现静默忽略，
                // 界面就永远停在"5%/分析中"，用户以为卡死却没有任何提示。
                pollFailures.current += 1
                if (pollFailures.current >= 3) {
                    setPolling(false)
                    const detail = err instanceof Error ? err.message : '网络错误'
                    message.error(`无法获取导入任务状态（连续 ${pollFailures.current} 次失败：${detail}）。请刷新页面后重新上传。`, 8)
                    setPhase('failed')
                }
            }
        }, 800)
        return () => {
            if (pollTimer.current) {
                clearInterval(pollTimer.current)
                pollTimer.current = null
            }
        }
    }, [polling, task, wid, tid, onImported, message])

    // 上传文件（不带 matchKeys，让后端全部归为 new）
    const beforeUpload = useCallback((file: any) => {
        const name: string = file?.name?.toLowerCase() || ''
        if (!ACCEPTED_EXT.some(ext => name.endsWith(ext))) {
            message.error(`仅支持 ${ACCEPTED_EXT.join(' / ')} 文件`)
            return false
        }
        importApi.previewAnalyze(wid, tid, file, [], unknownColsStrategy)
            .then((info) => {
                setTask(info)
                setPhase('analyzing')
                setPolling(true)
            })
            .catch((err: unknown) => {
                const msg = err instanceof Error ? err.message : '上传失败'
                message.error(msg)
            })
        return false
    }, [wid, tid, unknownColsStrategy, message])

    // 执行 DIFF — 用户改了 matchKeys 后重新 analyze
    const handleRunDiff = useCallback(async () => {
        if (!task) return
        try {
            setDiffing(true)
            await importApi.reanalyzeImport(wid, tid, task.task_id, matchKeys, unknownColsStrategy)
            setPolling(true)
        } catch (err) {
            setDiffing(false)
            message.error(err instanceof Error ? err.message : '执行 DIFF 失败')
        }
    }, [task, wid, tid, matchKeys, unknownColsStrategy, message])

    // 清空参考列（回到全量预览）
    const handleClearMatchKeys = useCallback(async () => {
        if (!task) { setMatchKeys([]); return }
        try {
            setDiffing(true)
            setMatchKeys([])
            await importApi.reanalyzeImport(wid, tid, task.task_id, [], unknownColsStrategy)
            setPolling(true)
        } catch (err) {
            setDiffing(false)
            message.error(err instanceof Error ? err.message : '清空参考列失败')
        }
    }, [task, wid, tid, unknownColsStrategy, message])

    // 改选表头行 — 重新 analyze，报告回来后（轮询）UI 跟随更新
    const handleHeaderRowChange = useCallback(async (headerRow: number) => {
        if (!task) return
        try {
            setDiffing(true)
            await importApi.reanalyzeImport(wid, tid, task.task_id, matchKeys, unknownColsStrategy, headerRow)
            setPolling(true)
        } catch (err) {
            setDiffing(false)
            message.error(err instanceof Error ? err.message : '重新识别表头失败')
        }
    }, [task, wid, tid, matchKeys, unknownColsStrategy, message])

    // 确认导入（当前 matchKeys + unknownColsStrategy + droppedColumns + 清洗建议 + 表头行）
    const handleConfirm = async () => {
        if (!task) return
        const report = (task as ImportTaskInfo & { validation_report?: ValidationReport | null }).validation_report
        const headerRow = report?.header_detection?.row ?? report?.header_row ?? undefined
        try {
            await importApi.confirmImport(
                wid,
                tid,
                task.task_id,
                matchKeys,
                unknownColsStrategy,
                droppedColumns,
                selectedCleaningActions,
                headerRow,
            )
            setPhase('importing')
            setPolling(true)
        } catch (err) {
            message.error(err instanceof Error ? err.message : '确认失败')
        }
    }

    const handleReset = () => {
        if (pollTimer.current) {
            clearInterval(pollTimer.current)
            pollTimer.current = null
        }
        setTask(null)
        setPhase('idle')
        setPolling(false)
        setMatchKeys([])
        setUnknownColsStrategy('add_text_field')
        setDroppedColumns([])
        setDiffing(false)
        setSelectedCleaningActions([])
    }

    const handleDownloadFailed = async () => {
        if (!task) return
        try {
            const blob = await importApi.downloadFailedRows(wid, tid, task.task_id, 'csv')
            const url = URL.createObjectURL(blob as unknown as Blob)
            const a = document.createElement('a')
            a.download = `failed-rows-${task.task_id}.csv`
            a.href = url
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            URL.revokeObjectURL(url)
        } catch (err) {
            message.error(err instanceof Error ? err.message : '下载失败')
        }
    }

    // ── 渲染：进度 + 统计 整合面板（紧凑单行布局） ──
    const renderProgressSummary = () => {
        if (!task) return null
        const report = (task as ImportTaskInfo & { validation_report?: any }).validation_report
        const colorMap: Record<string, 'success' | 'exception' | 'active' | 'normal'> = {
            pending_confirm: 'active',
            running: 'active',
            done: 'success',
            failed: 'exception',
            pending_validation: 'active',
            pending: 'active',
        }
        const textMap: Record<string, string> = {
            pending_confirm: '校验完成，等待确认',
            pending_validation: diffing ? '重新比对分析中...' : '校验中...',
            running: '导入中...',
            done: '已完成',
            failed: '失败',
            pending: '排队中',
        }

        // 三卡统计数据（仅 preview 阶段有 report 时展示）
        // 后端契约：update_count = 命中已有行总数（含无变化），update_changed_count = 有实际字段变化的行数
        // 三卡口径：待新增 = new_count，待更新 = update_changed_count（真正会更新的），无变化 = 命中但字段值一致的
        let newCount = 0, updateCount = 0, unchangedCount = 0
        if (report) {
            newCount = report.new_count ?? report.valid_count ?? 0
            const hitCount: number = report.update_count ?? 0
            const changedCount: number = report.update_changed_count ?? hitCount
            updateCount = changedCount
            unchangedCount = Math.max(0, hitCount - changedCount)
        }

        return (
            <div style={{ marginTop: 12, padding: '10px 14px', background: 'var(--cn-bg-subtle)', borderRadius: 8, border: '1px solid var(--cn-border-soft)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    {/* 左：文件 + 进度 */}
                    <div style={{ flex: 1, minWidth: 280 }}>
                        <div style={{ fontSize: 'var(--cn-text-sm)', color: 'var(--cn-text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                            <FileTextOutlined />
                            <span style={{ fontWeight: WEIGHT.medium }}>{task.filename}</span>
                            <span style={{ color: 'var(--cn-text-muted)' }}>· {(task.format || '').toUpperCase()}</span>
                            <span style={{ color: 'var(--cn-text-muted)' }}>·</span>
                            <span style={{ color: 'var(--cn-text-muted)', fontSize: 'var(--cn-text-xs)' }}>
                                {textMap[task.status] || task.status}
                                {task.imported_rows != null && task.status === 'done' && ` · 已导入 ${task.imported_rows} 行`}
                            </span>
                        </div>
                        <Progress
                            percent={task.progress}
                            status={colorMap[task.status] || 'normal'}
                            size="small"
                            style={{ marginTop: 6, marginBottom: 0 }}
                            strokeColor={task.status === 'done' ? '#22c55e' : task.status === 'failed' ? '#ef4444' : '#3b82f6'}
                        />
                    </div>

                    {/* 右：三卡统计（仅 preview 及之后展示） */}
                    {report && (
                        <div style={{ display: 'flex', gap: 8 }}>
                            <MiniStat compact label="待新增" value={newCount} color="#22c55e" />
                            <MiniStat compact label="待更新" value={updateCount} color="#3b82f6" />
                            <MiniStat compact label="无变化" value={unchangedCount} color="#94a3b8" />
                        </div>
                    )}
                </div>
                {task.error_message && (
                    <Alert type="error" title={task.error_message} style={{ marginTop: 8, padding: '4px 10px' }} showIcon />
                )}
            </div>
        )
    }

    // ── 渲染：Diff 控制区（参考列 + 执行 DIFF + 高级设置） ──
    const renderDiffControls = () => {
        // V5: 参考列智能推荐 —— 从 analyze 报告读取推荐/禁用信息，装饰下拉选项
        const report = (task as (ImportTaskInfo & { validation_report?: any }) | null)?.validation_report
        const recs = (report?.match_key_recommendations || []) as Array<{ field: string; field_type: string; recommended: boolean; disabled: boolean; reason: string }>
        const recByField = new Map(recs.map(r => [r.field, r]))
        const fieldOptions = fields
            .filter(f => f.field_type !== 'link')
            .map(f => {
                const rec = recByField.get(f.name)
                if (rec?.disabled) {
                    // 禁用项：原因直接展示在标签里，选项不可选
                    return { value: f.name, label: `${f.name} (${f.field_type}) — ${rec.reason}`, disabled: true }
                }
                return {
                    value: f.name,
                    label: rec?.recommended ? `★ ${f.name} (${f.field_type})` : `${f.name} (${f.field_type})`,
                }
            })
        const recommendedFields = recs.filter(r => r.recommended && !r.disabled).map(r => r.field)
        const hasKeys = matchKeys.length > 0
        return (
            <div style={{ marginBottom: 12 }}>
                {/* 参考列选择 */}
                <div style={{ padding: 12, background: 'var(--cn-bg-subtle)', borderRadius: 8, border: '1px solid var(--cn-border-soft)' }}>
                    <div style={{ fontSize: 'var(--cn-text-sm)', fontWeight: WEIGHT.semibold, color: 'var(--cn-text-secondary)', marginBottom: 8 }}>
                        <SwapOutlined style={{ marginRight: 6 }} />
                        选择参考列（按此匹配已有行做更新 / 新增）
                        <HelpTip title="参考列即匹配键：导入时用这些列的值在表中查找同值行，找到则更新该行，找不到则新增一行" />
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                        <Select
                            mode="multiple"
                            allowClear
                            style={{ flex: 1 }}
                            placeholder="不选 = 全部作为新增；选了 = 按此列匹配已有行"
                            value={matchKeys}
                            onChange={setMatchKeys}
                            options={fieldOptions}
                            disabled={fieldOptions.length === 0 || diffing}
                        />
                        <Button
                            type="primary"
                            icon={<ReloadOutlined />}
                            onClick={handleRunDiff}
                            loading={diffing}
                            disabled={!task}
                        >
                            {hasKeys ? '更新数据比对分析' : '预览全量'}
                        </Button>
                        {hasKeys && (
                            <Button onClick={handleClearMatchKeys} disabled={diffing}>
                                清空参考列
                            </Button>
                        )}
                    </div>
                    {recommendedFields.length > 0 && (
                        <div style={{ fontSize: 'var(--cn-text-xs)', color: '#16a34a', marginTop: 6 }}>
                            ★ 推荐参考列：{recommendedFields.join('、')}（文件与表内取值唯一，匹配最可靠）
                        </div>
                    )}
                    <div style={{ fontSize: 'var(--cn-text-xs)', color: 'var(--cn-text-muted)', marginTop: 6 }}>
                        提示：选择一个或多个字段（如『ID』、『名称』），系统将用它们匹配表中已有行，相同值视为更新，无匹配视为新增。
                    </div>
                </div>

                {/* 高级设置折叠区（未知列策略） */}
                <Collapse
                    size="small"
                    style={{ marginTop: 8 }}
                    items={[{
                        key: 'adv',
                        label: <span><SettingOutlined /> 高级设置</span>,
                        children: (
                            <Descriptions column={1} size="small" bordered>
                                <Descriptions.Item label="未知列处理策略">
                                    <Radio.Group value={unknownColsStrategy} onChange={e => setUnknownColsStrategy(e.target.value)}>
                                        <Radio value="drop">丢弃（跳过文件里表中不存在的列）</Radio>
                                        <Radio value="add_text_field">自动新增字段（推断类型并建列）</Radio>
                                    </Radio.Group>
                                </Descriptions.Item>
                            </Descriptions>
                        ),
                    }]}
                />
            </div>
        )
    }

    // ── 渲染：数据质量面板 ──

    // ── 渲染：Diff 表格（更新行红/绿 chip 字段对比 + 变更汇总列；空态区分提示） ──
    // ── 渲染：表头行自动识别结果（JSON 无表头概念时不渲染） ──
    const renderHeaderDetection = (report: ValidationReport) => {
        const hd = report.header_detection
        if (!hd) return null
        const headerRowOptions = hd.candidates.map(c => ({
            value: c.row,
            label: `第 ${c.row} 行 · ${Math.round(c.confidence * 100)}% · ${c.values.filter(Boolean).slice(0, 3).join(' / ')}`,
        }))
        return (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <Alert
                    data-testid="header-detection-alert"
                    type={hd.requires_review ? 'warning' : 'info'}
                    showIcon
                    style={{ flex: '1 1 480px', minWidth: 280, padding: '4px 10px' }}
                    title={
                        <span>
                            {hd.message}
                            {hd.requires_review && (
                                <span style={{ marginLeft: 6 }}>建议人工确认识别到的表头行</span>
                            )}
                        </span>
                    }
                />
                <Tag color={hd.requires_review ? 'orange' : 'blue'} style={{ margin: '2px 0 0', flexShrink: 0 }}>
                    置信度 {Math.round(hd.confidence * 100)}%
                </Tag>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <span style={{ fontSize: 'var(--cn-text-sm)', color: 'var(--cn-text-secondary)', whiteSpace: 'nowrap' }}>表头行：</span>
                    <Select
                        data-testid="header-row-select"
                        size="small"
                        style={{ minWidth: 260 }}
                        value={hd.row}
                        options={headerRowOptions}
                        loading={diffing}
                        disabled={diffing || headerRowOptions.length === 0}
                        onChange={(row: number) => { void handleHeaderRowChange(row) }}
                    />
                </div>
            </div>
        )
    }

    // ── 渲染：预览面板（V3 四卡片 + Diff 控制 + Diff 表格） ──
    const renderPreview = () => {
        if (!task || phase !== 'preview') return null
        const report = (task as ImportTaskInfo & { validation_report?: any }).validation_report
        if (!report) return null

        const hasErrors = report.error_count > 0
        const newCount = report.new_count ?? report.valid_count
        const updateCount = report.update_count ?? 0
        // 有实际字段变化的更新行数（旧任务报告缺省时按"全部有变化"处理，避免误报无变化）
        const updateChangedCount: number = report.update_changed_count ?? updateCount
        const hasUpsert = updateCount > 0
        const multiConflict = report.multi_key_conflicts ?? 0
        const plannedColumns: Array<{ name: string; field_type: string; sample_values?: string[] }> = report.planned_columns || []

        return (
            <div style={{ marginTop: 16 }}>
                {/* 进度 + 统计已整合至上方进度面板 */}

                {/* 表头行自动识别结果 + 人工改选（放在 Diff 控件上方） */}
                {renderHeaderDetection(report as ValidationReport)}

                {multiConflict > 0 && (
                    <Alert
                        type="warning"
                        style={{ marginBottom: 12 }}
                        showIcon
                        title={`参考列匹配到 ${multiConflict} 组多行冲突（同 key 对应多条已有数据），将取 ID 最小的一行更新`}
                    />
                )}

                {/* 无更新行区分提示：已选参考列但无命中 / 命中但字段均无变化 */}
                {matchKeys.length > 0 && updateCount === 0 && (
                    <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        title={`按参考列 ${matchKeys.join('、')} 比对分析完成：没有匹配到已有数据，全部 ${newCount} 行将作为新增导入`}
                    />
                )}
                {hasUpsert && updateChangedCount === 0 && (
                    <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        title={`命中 ${updateCount} 行已有数据，但字段值均与现有数据一致，本次不会产生实际更新`}
                    />
                )}

                {/* Diff 控制区 */}
                {renderDiffControls()}

                {/* 未知列提示 / 规划 —— 可勾选逐个决定是否创建 */}
                {(report.skipped_columns?.length > 0 || report.missing_required?.length > 0 || plannedColumns.length > 0) && (
                    <Alert
                        type={plannedColumns.length > 0 ? 'info' : 'warning'}
                        style={{ marginBottom: 12 }}
                        showIcon
                        title={
                            <div style={{ fontSize: 'var(--cn-text-xs)' }}>
                                {plannedColumns.length > 0 && (
                                    <div>
                                        <div style={{ fontWeight: WEIGHT.semibold, marginBottom: 6 }}>
                                            <Tag color="blue" style={{ marginRight: 6 }}>新字段</Tag>
                                            检测到 {plannedColumns.length} 个文件里有、但表中尚未建立的字段
                                            {unknownColsStrategy === 'add_text_field'
                                                ? <span style={{ color: '#0ea5e9', marginLeft: 4 }}>— 勾选要自动创建的字段，未勾选的将被丢弃</span>
                                                : <span style={{ color: '#f59e0b', marginLeft: 4 }}>— 当前为「丢弃」策略，切换到上方高级设置开启自动新增</span>}
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                            {plannedColumns.map((pc: any) => {
                                                const isDropped = droppedColumns.includes(pc.name)
                                                return (
                                                    <label
                                                        key={pc.name}
                                                        style={{
                                                            display: 'flex', alignItems: 'center', gap: 8,
                                                            padding: '4px 8px',
                                                            background: isDropped
                                                                ? 'var(--cn-mix-red-8-bg-container)'
                                                                : 'var(--cn-mix-green-8-bg-container)',
                                                            border: `1px solid ${mixColor(isDropped ? '#ef4444' : '#22c55e', 40, 'transparent')}`,
                                                            borderRadius: 4,
                                                            cursor: unknownColsStrategy === 'add_text_field' ? 'pointer' : 'not-allowed',
                                                            opacity: unknownColsStrategy === 'add_text_field' ? 1 : 0.55,
                                                        }}
                                                    >
                                                        <Checkbox
                                                            checked={!isDropped}
                                                            disabled={unknownColsStrategy !== 'add_text_field'}
                                                            onChange={(e) => {
                                                                if (e.target.checked) {
                                                                    setDroppedColumns(prev => prev.filter(n => n !== pc.name))
                                                                } else {
                                                                    setDroppedColumns(prev => [...prev, pc.name])
                                                                }
                                                            }}
                                                        />
                                                        <span style={{ fontWeight: WEIGHT.medium }}>{pc.name}</span>
                                                        <Tag color={isDropped ? 'default' : 'blue'} style={{ margin: 0 }}>{pc.field_type}</Tag>
                                                        {pc.sample_values?.length > 0 && (
                                                            <span style={{ color: 'var(--cn-text-muted)', fontSize: 'var(--cn-text-2xs)' }}>
                                                                样本: {pc.sample_values.join(' / ')}
                                                            </span>
                                                        )}
                                                        {rowIndexColumnNames.includes(pc.name) && (
                                                            <Tooltip title="这一列是从 1 开始、连续的序号，表格视图本身已自动生成行号列，默认不导入以免重复">
                                                                <Tag color="orange" style={{ margin: 0 }}>疑似行号列</Tag>
                                                            </Tooltip>
                                                        )}
                                                        {isDropped && (
                                                            <Tag color="red" style={{ marginLeft: 'auto', marginRight: 0 }}>将丢弃</Tag>
                                                        )}
                                                    </label>
                                                )
                                            })}
                                        </div>
                                        {unknownColsStrategy === 'add_text_field' && droppedColumns.length > 0 && (
                                            <div style={{ marginTop: 6, color: '#ef4444', fontSize: 'var(--cn-text-2xs)' }}>
                                                其中 {droppedColumns.length} 个字段被勾选丢弃，不会自动创建
                                            </div>
                                        )}
                                    </div>
                                )}
                                {report.skipped_columns?.length > 0 && plannedColumns.length === 0 && (
                                    <div>
                                        <Tag color="orange">已忽略的文件列</Tag>
                                        {report.skipped_columns.join(', ')}
                                        <span style={{ marginLeft: 8, color: '#f59e0b' }}>（自动新增字段已关闭，可在上方设置中开启）</span>
                                    </div>
                                )}
                                {report.missing_required?.length > 0 && (
                                    <div style={{ marginTop: 6 }}>
                                        <Tag color="red">必填但文件缺失</Tag>
                                        {report.missing_required.join(', ')}
                                    </div>
                                )}
                            </div>
                        }
                    />
                )}

                {/* 主预览 Tab：new/update 分 Tab；update Tab 常驻，空态区分"未选参考列 / 无匹配行"。
                    窄屏 4 个页签（含计数）超出 390px，切换 / 报告更新后把激活页签滚入可视区 */}
                <div ref={previewTabsRef}>
                <Tabs
                    size="small"
                    defaultActiveKey={hasUpsert ? 'new' : 'errors'}
                    onChange={scrollPreviewTabs}
                    items={[
                        {
                            key: 'new',
                            label: `待新增 (${newCount})`,
                            disabled: newCount === 0,
                            children: <ImportDiffTable preview={report.new_preview} mode="new" report={report} matchKeys={matchKeys} />,
                        },
                        {
                            key: 'update',
                            label: updateChangedCount < updateCount
                                ? `更新 (${updateChangedCount}/${updateCount})`
                                : `更新 (${updateCount})`,
                            children: <ImportDiffTable preview={report.update_preview} mode="update" report={report} matchKeys={matchKeys} />,
                        },
                        {
                            key: 'errors',
                            label: `错误 / 警告 (${report.errors.length + report.warnings.length})`,
                            children: (
                                <>
                                    {report.errors.length > 0 && (
                                        <Table
                                            size="small" pagination={{ pageSize: 10 }}
                                            dataSource={report.errors.map((e: any, i: number) => ({ ...e, __key: `e${i}` }))} rowKey="__key"
                                            columns={[
                                                { title: '行号', dataIndex: 'row_number', width: 80 },
                                                { title: '字段', dataIndex: 'field', width: 120 },
                                                { title: '原因', dataIndex: 'message' },
                                            ]}
                                        />
                                    )}
                                    {report.warnings.length > 0 && (
                                        <div style={{ marginTop: 12 }}>
                                            <div style={{ marginBottom: 4, color: '#f59e0b', fontSize: 'var(--cn-text-sm)' }}>警告</div>
                                            <Table
                                                size="small" pagination={{ pageSize: 10 }}
                                                dataSource={report.warnings.map((w: any, i: number) => ({ ...w, __key: `w${i}` }))} rowKey="__key"
                                                columns={[
                                                    { title: '行号', dataIndex: 'row_number', width: 80 },
                                                    { title: '字段', dataIndex: 'field', width: 120 },
                                                    { title: '原因', dataIndex: 'message' },
                                                ]}
                                            />
                                        </div>
                                    )}
                                    {report.errors.length === 0 && report.warnings.length === 0 && (
                                        <Empty description="无错误无警告" />
                                    )}
                                </>
                            ),
                        },
                        // ── 数据质量 Tab ──
                        ...((report as any).column_profiles?.length > 0 ? [{
                            key: 'quality',
                            label: `数据质量 (${(report as any).column_profiles.length})`,
                            children: <ImportQualityPanel report={report} selectedCleaningActions={selectedCleaningActions} setSelectedCleaningActions={setSelectedCleaningActions} />,
                        }] : []),
                    ]}
                />
                </div>

                {/* 操作按钮 */}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                    <Button onClick={handleReset}>取消</Button>
                    {hasErrors && (
                        <Button onClick={handleDownloadFailed} icon={<DownloadOutlined />}>下载失败行</Button>
                    )}
                    <Tooltip title={matchKeys.length > 0
                        ? `将按参考列 ${matchKeys.join(', ')} 执行更新/新增（新增 ${newCount} / 更新 ${updateChangedCount} / 无变化 ${Math.max(0, updateCount - updateChangedCount)}）`
                        : '当前全部作为新增导入'}>
                        <Button
                            type="primary"
                            onClick={handleConfirm}
                            disabled={newCount + updateChangedCount === 0}
                        >
                            确认导入（新增 {newCount} / 更新 {updateChangedCount}）
                        </Button>
                    </Tooltip>
                </div>
            </div>
        )
    }

    return (
        <div>
            {phase === 'idle' && (
                <Dragger
                    multiple={false}
                    accept={ACCEPTED_EXT.join(',')}
                    beforeUpload={beforeUpload}
                >
                    <p className="ant-upload-drag-icon"><InboxOutlined /></p>
                    <p className="ant-upload-text">点击或拖拽文件到此处</p>
                    <p className="ant-upload-hint">支持 CSV / JSON / XLSX — 先看全量数据，再选参考列执行更新数据比对分析</p>
                </Dragger>
            )}

            {(phase === 'analyzing' || phase === 'importing') && (
                <Alert type="info" title="处理中..." style={{ marginTop: 12 }} showIcon />
            )}

            {renderProgressSummary()}
            {phase === 'preview' && renderPreview()}

            {(phase === 'done' || phase === 'failed') && (
                <div style={{ marginTop: 16, textAlign: 'center' }}>
                    <Space>
                        <Button onClick={handleReset}>导入另一份</Button>
                        <Button type="primary" onClick={onClose}>关闭</Button>
                    </Space>
                </div>
            )}
        </div>
    )
}
