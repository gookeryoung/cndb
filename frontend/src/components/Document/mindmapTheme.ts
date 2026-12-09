/**
 * 思维导图渲染样式（ADR 0258 P0）——**纯函数、零依赖、零 DOM**.
 *
 * 与「结构类型」正交的第二根轴：`kind` 决定几何（`mindmapLayout.ts`），
 * `theme` 只决定涂装。三条硬口径：
 *
 * 1. **样式不碰几何（I1 / H123）**：本文件不 import 任何布局代码，也不产生坐标；
 *    切换样式前后 `LayoutResult` 必须逐字节相等，布局 golden fixtures 零改动。
 * 2. **解析单一入口（I3）**：`resolveMindmapTheme()` 是唯一读 `%% cndb:theme=` 的地方；
 *    未知 / 畸形取值静默回落 `auto`，不报错、不改正文。
 * 3. **色板单源（I4 / H124）**：hex 只允许出现在本文件与
 *    `src/cndb/plugins/documents/services/mindmap/theme.py`，两份预设的 id 集合与
 *    逐档色值必须完全相等（`mindmapTheme.test.ts` 与 `tests/test_documents_mindmap_theme.py`
 *    读同一份 `__fixtures__/mindmapTheme/palettes.json` 对拍）。
 *
 * 着色单位是**一级分支**（I2）：根用 `root` 档，一级第 i 个分支（0-based）取
 * `levels[i % levels.length]`，整棵子树继承。这与 Mermaid mindmap 的 `.section-N`
 * 完全同构（源码 `assignSections()` 里 `index % (MAX_SECTIONS - 1)`），因此
 * `mindmap` 结构（Mermaid 预览）与其余结构（自研 SVG）观感一致。
 */

/** 样式 id（8 套；`auto` 为默认值） */
export type MindmapThemeId =
  | 'auto'
  | 'classic'
  | 'ocean'
  | 'forest'
  | 'sunset'
  | 'berry'
  | 'mono'
  | 'midnight'

/** 连线线形（ADR 0259 D2）：4 种，覆盖 XMind 那一档观感 */
export type MindmapLineShape = 'elbow' | 'curve' | 'straight' | 'rounded'

/** 单档涂装：填充 / 文字 / 描边 */
export interface MindmapLevelPaint {
  fill: string
  ink: string
  stroke: string
}

/** 一套样式的完整涂装 */
export interface MindmapPaint {
  /** 纸底（自研 SVG 不画，供 Mermaid / 导出对齐与对比度校验） */
  paper: string
  /** 根档（根不在分支序列里，Mermaid 的 `.section-root` 同口径） */
  root: MindmapLevelPaint
  /** 分支档（一级第 i 个分支取 `i mod levels.length`，子树继承） */
  levels: MindmapLevelPaint[]
  /** 连线色 */
  edge: string
  /** 节点圆角（样式专属观感，px） */
  radius: number
  /** 根节点是否加粗描边（「中心主题强调」） */
  rootEmphasis: boolean
  /**
   * 连线线形（ADR 0259 C1 / D3）：`null` = 跟随结构（`auto`，I3 零回归）。
   * 线形随主题走，**不新增第二个下拉**。
   */
  lineShape: MindmapLineShape | null
  /** 线宽 px，夹取到 [1.0, 2.4]（D7：预览与导出同一口径） */
  lineWidth: number
  /** 末端箭头（`none` 只画线） */
  arrow: 'none' | 'end'
  /** `rounded` 的转角半径 px（其余线形忽略） */
  cornerRadius: number
}

/** 样式 → 中文名（面板与帮助文案共用一份，与 Python `THEME_LABELS` 同值） */
export const MINDMAP_THEME_LABELS: Record<MindmapThemeId, string> = {
  auto: '跟随主题',
  classic: '经典纸面',
  ocean: '深海蓝',
  forest: '自然绿',
  sunset: '暖阳橙',
  berry: '莓果紫',
  mono: '极简灰',
  midnight: '暗夜',
}

/** 样式枚举（顺序即面板顺序；`auto` 在前） */
export const MINDMAP_THEMES: readonly MindmapThemeId[] = [
  'auto',
  'classic',
  'ocean',
  'forest',
  'sunset',
  'berry',
  'mono',
  'midnight',
]

/**
 * `auto` 的取值：跟随应用主题。
 *
 * 返回的是 `--cn-*` **变量名**而不是 hex —— 这样同一份文档在浅色 / 深色主题下
 * 自动跟随界面，且不新增任何界面 token（H106 的「必须存在」口径照旧）。
 * 导出侧（Python）没有 CSS 变量，`auto` 解析为 `classic`（ADR 0258 D8 / I7）。
 */
const AUTO_PAINT: MindmapPaint = {
  paper: 'var(--cn-bg-container)',
  root: { fill: 'var(--cn-bg-subtle)', ink: 'var(--cn-text-primary)', stroke: 'var(--cn-text-secondary)' },
  levels: [
    { fill: 'var(--cn-bg-container)', ink: 'var(--cn-text-secondary)', stroke: 'var(--cn-border)' },
    { fill: 'var(--cn-bg-subtle)', ink: 'var(--cn-text-secondary)', stroke: 'var(--cn-border)' },
    { fill: 'var(--cn-bg-container)', ink: 'var(--cn-text-secondary)', stroke: 'var(--cn-text-muted)' },
    { fill: 'var(--cn-bg-subtle)', ink: 'var(--cn-text-secondary)', stroke: 'var(--cn-text-muted)' },
    { fill: 'var(--cn-bg-container)', ink: 'var(--cn-text-secondary)', stroke: 'var(--cn-border)' },
    { fill: 'var(--cn-bg-subtle)', ink: 'var(--cn-text-secondary)', stroke: 'var(--cn-border)' },
  ],
  edge: 'var(--cn-text-muted)',
  radius: 6,
  rootEmphasis: true,
  // 跟随结构（D4）：用户不动设置就不该看到线形变化
  lineShape: null,
  lineWidth: 1.4,
  arrow: 'none',
  cornerRadius: 0,
}

/**
 * 固定色板（hex 单源，见 H124）。
 *
 * 对比度实测（8 套 × 根档 + 6 分支档，13px 正文口径）：
 * - 文字 / 填充最低 **4.74:1**（`sunset` 分支档 2 `#A8621B` / `#FFFFFF`），门槛 4.5（H102）
 * - 节点 / 纸底（填充比与描边比取大）最低 **1.09:1**（`mono` 分支档 2 的填充，
 *   同档描边 14.68:1 承担可见性），门槛 1.35（H24 / H25）
 * - 连线 / 纸底最低 **3.10:1**（`classic`，精确值 3.1057），门槛 1.35
 *
 * 上述数值由 `mindmapTheme.test.ts` 逐档断言，新增样式必须同时满足三项门槛。
 */
const FIXED_PAINTS: Record<Exclude<MindmapThemeId, 'auto'>, MindmapPaint> = {
  classic: {
    paper: '#FFFFFF',
    root: { fill: '#1F2937', ink: '#FFFFFF', stroke: '#1F2937' },
    levels: [
      { fill: '#E8EDF3', ink: '#3F5B78', stroke: '#3F5B78' },
      { fill: '#E6F0EA', ink: '#3D6B4F', stroke: '#3D6B4F' },
      { fill: '#F3EBE2', ink: '#7A5A32', stroke: '#7A5A32' },
      { fill: '#EDE8F2', ink: '#5B4A78', stroke: '#5B4A78' },
      { fill: '#E4EEF1', ink: '#2F6570', stroke: '#2F6570' },
      { fill: '#F2E9E9', ink: '#7A4A4A', stroke: '#7A4A4A' },
    ],
    edge: '#8A93A0',
    radius: 6,
    rootEmphasis: true,
    lineShape: 'elbow',
    lineWidth: 1.2,
    arrow: 'none',
    cornerRadius: 0,
  },
  ocean: {
    paper: '#F7FAFC',
    root: { fill: '#0F3B5C', ink: '#FFFFFF', stroke: '#0F3B5C' },
    levels: [
      { fill: '#1B5E8C', ink: '#FFFFFF', stroke: '#1B5E8C' },
      { fill: '#12726F', ink: '#FFFFFF', stroke: '#12726F' },
      { fill: '#2A6E9E', ink: '#FFFFFF', stroke: '#2A6E9E' },
      { fill: '#0E5C74', ink: '#FFFFFF', stroke: '#0E5C74' },
      { fill: '#3A6BA8', ink: '#FFFFFF', stroke: '#3A6BA8' },
      { fill: '#155E52', ink: '#FFFFFF', stroke: '#155E52' },
    ],
    edge: '#2C6E93',
    radius: 6,
    rootEmphasis: true,
    lineShape: 'rounded',
    lineWidth: 2.0,
    arrow: 'end',
    cornerRadius: 6,
  },
  forest: {
    paper: '#FAFCF8',
    root: { fill: '#1F4A32', ink: '#FFFFFF', stroke: '#1F4A32' },
    levels: [
      { fill: '#E4F1E4', ink: '#245C38', stroke: '#245C38' },
      { fill: '#EAF3DF', ink: '#3F6021', stroke: '#3F6021' },
      { fill: '#E1F0EC', ink: '#1F5C52', stroke: '#1F5C52' },
      { fill: '#F0F2DC', ink: '#5A6020', stroke: '#5A6020' },
      { fill: '#E7EFE9', ink: '#2C5844', stroke: '#2C5844' },
      { fill: '#DFEDE1', ink: '#1F5A3C', stroke: '#1F5A3C' },
    ],
    edge: '#4A6B52',
    radius: 6,
    rootEmphasis: true,
    lineShape: 'curve',
    lineWidth: 1.8,
    arrow: 'none',
    cornerRadius: 0,
  },
  sunset: {
    paper: '#FFFBF4',
    root: { fill: '#7A3A12', ink: '#FFFFFF', stroke: '#7A3A12' },
    levels: [
      { fill: '#B4531F', ink: '#FFFFFF', stroke: '#B4531F' },
      { fill: '#9C3D2A', ink: '#FFFFFF', stroke: '#9C3D2A' },
      { fill: '#A8621B', ink: '#FFFFFF', stroke: '#A8621B' },
      { fill: '#8A4A1E', ink: '#FFFFFF', stroke: '#8A4A1E' },
      { fill: '#9A5A14', ink: '#FFFFFF', stroke: '#9A5A14' },
      { fill: '#8F3B30', ink: '#FFFFFF', stroke: '#8F3B30' },
    ],
    edge: '#A0562A',
    radius: 6,
    rootEmphasis: true,
    lineShape: 'curve',
    lineWidth: 2.2,
    arrow: 'end',
    cornerRadius: 0,
  },
  berry: {
    paper: '#FDF9FE',
    root: { fill: '#4A2359', ink: '#FFFFFF', stroke: '#4A2359' },
    levels: [
      { fill: '#F0E7F7', ink: '#4A2359', stroke: '#4A2359' },
      { fill: '#F7E7EF', ink: '#7A2350', stroke: '#7A2350' },
      { fill: '#EDE7F9', ink: '#3B2A78', stroke: '#3B2A78' },
      { fill: '#F9E9F2', ink: '#8A2A5C', stroke: '#8A2A5C' },
      { fill: '#EFE6F4', ink: '#54296B', stroke: '#54296B' },
      { fill: '#F4E8EC', ink: '#6B2440', stroke: '#6B2440' },
    ],
    edge: '#7A4A80',
    radius: 10,
    rootEmphasis: true,
    lineShape: 'curve',
    lineWidth: 2.2,
    arrow: 'end',
    cornerRadius: 0,
  },
  mono: {
    paper: '#FFFFFF',
    root: { fill: '#1F2937', ink: '#FFFFFF', stroke: '#1F2937' },
    levels: [
      { fill: '#F2F2F2', ink: '#1F2937', stroke: '#1F2937' },
      { fill: '#EDEDED', ink: '#1F2937', stroke: '#1F2937' },
      { fill: '#F5F5F5', ink: '#1F2937', stroke: '#1F2937' },
      { fill: '#EAEAEA', ink: '#1F2937', stroke: '#1F2937' },
      { fill: '#F0F0F0', ink: '#1F2937', stroke: '#1F2937' },
      { fill: '#E8E8E8', ink: '#1F2937', stroke: '#1F2937' },
    ],
    edge: '#6B7280',
    radius: 2,
    rootEmphasis: true,
    lineShape: 'straight',
    lineWidth: 1.0,
    arrow: 'none',
    cornerRadius: 0,
  },
  midnight: {
    paper: '#0F1115',
    root: { fill: '#E6EDF3', ink: '#0F1115', stroke: '#E6EDF3' },
    levels: [
      { fill: '#1C2431', ink: '#DCE3EC', stroke: '#7E8A9C' },
      { fill: '#1A2A2A', ink: '#D5E6E0', stroke: '#7E8A9C' },
      { fill: '#232033', ink: '#E2DCF0', stroke: '#7E8A9C' },
      { fill: '#2A2118', ink: '#F0E2D2', stroke: '#7E8A9C' },
      { fill: '#1B2430', ink: '#D8E4F0', stroke: '#7E8A9C' },
      { fill: '#251C24', ink: '#EEDCE8', stroke: '#7E8A9C' },
    ],
    edge: '#7E8A9C',
    radius: 6,
    rootEmphasis: true,
    lineShape: 'curve',
    lineWidth: 1.6,
    arrow: 'none',
    cornerRadius: 0,
  },
}

const THEME_SET: readonly MindmapThemeId[] = MINDMAP_THEMES

/** 指令行：`%% cndb:theme=<id>`（ADR 0258 D5；与 `type` 行并列、互不覆盖） */
const THEME_DIRECTIVE_RE = /^\s*%%\s*cndb:theme=([\w-]+)\s*$/

/**
 * 从围栏正文解析样式（I3：唯一入口）。
 *
 * 容错口径：取**第一条合法**指令行；未知 id 视为不存在（继续找下一行）；
 * 全部未命中返回 `auto`（存量零迁移）。
 */
export function resolveMindmapTheme(code: string | null | undefined): MindmapThemeId {
  if (!code) return 'auto'
  for (const line of code.split('\n')) {
    const match = THEME_DIRECTIVE_RE.exec(line)
    if (!match) continue
    const id = match[1].toLowerCase() as MindmapThemeId
    if (!THEME_SET.includes(id)) continue
    return id
  }
  return 'auto'
}

/** 样式 id → 涂装（`auto` 返回 CSS 变量名；导出侧由 Python 解析为 `classic`） */
export function mindmapPaint(theme: MindmapThemeId): MindmapPaint {
  if (theme === 'auto') return AUTO_PAINT
  return FIXED_PAINTS[theme] ?? AUTO_PAINT
}

/**
 * 分支下标 → 档位（I2 的唯一实现）。
 *
 * `branchIndex = -1` 表示根（取 `root` 档）；一级第 i 个分支（0-based）取
 * `levels[i % levels.length]`，与 Mermaid 的 `.section-N` 同构。
 */
export function paintLevel(paint: MindmapPaint, branchIndex: number): MindmapLevelPaint {
  if (branchIndex < 0) return paint.root
  return paint.levels[branchIndex % paint.levels.length]
}

/**
 * 布局节点 id → 分支下标。
 *
 * `mindmapTree` 的 id 是路径派生（`0` / `0.1` / `0.1.2`），一级分支即 `id.split('.')[1]`。
 * 根返回 `-1`。无法解析的 id 也返回 `-1`（渲染端不因此报错）。
 */
export function branchIndexOf(nodeId: string): number {
  const parts = nodeId.split('.')
  if (parts.length < 2) return -1
  const index = Number.parseInt(parts[1], 10)
  return Number.isFinite(index) ? index : -1
}

/** 导出侧（Python）没有 CSS 变量，`auto` / 暗色样式统一按打印预设解析（I7 / D8） */
export const PRINT_FALLBACK_THEME: Exclude<MindmapThemeId, 'auto'> = 'classic'
