/**
 * 场景（白板）只读视图（ADR 0203 P2a）。
 *
 * 只读态不需要交互引擎：把场景 JSON 渲染成一份静态 SVG（`sceneSvg.ts`），
 * 转成 Blob object URL 交给 `<img>`（内嵌图片后 SVG 很大，data URL 会超浏览器
 * URL 长度上限 → 查看态裂图；Blob URL 不受限且同样不执行脚本）。这样：
 *
 * - **零引擎依赖**：引擎未加载 / 加载失败 / Chrome 81 不支持时，白板照样能看
 *   （D7 的 C 路线兜底，也是 P2a 能独立成立的原因）；
 * - **安全**：img 上下文不执行脚本，且文本已在渲染器里 XML 转义（D15 双保险）；
 * - **可导出**：同一份 SVG 就是 PNG / SVG 导出的源，所见即所得。
 *
 * 编辑能力属 P2b（沙箱 iframe 子应用），本组件不提供任何写入口。
 */
import { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Empty, Segmented, Space, Tag, Tooltip } from 'antd'
import { DownloadOutlined, ExpandOutlined } from '@ant-design/icons'
import { parseScene, sceneErrorText, type SceneParseResult } from './sceneModel'
import { renderSceneSvg, type SceneSvgOptions } from './sceneSvg'
// 本文件样式随所属 lazy chunk 加载（docs/DESIGN_SYSTEM.md §1.1）：.cn-scene-* 只有这里用
import './SceneReadonlyView.css'

export interface SceneReadonlyViewProps {
  /** 场景 JSON 正文（markdown 之外的另一个体裁） */
  content: string
  /** 顶栏 / 空态里显示标题用 */
  title?: string
  /** 是否允许下载（分享页可关掉） */
  allowDownload?: boolean
  /** 页面自定义 testid 前缀 */
  testIdPrefix?: string
}

type BackgroundMode = 'scene' | 'light' | 'dark'

/**
 * SVG 字符串 → object URL。
 *
 * 不能再用 ``data:image/svg+xml,<encodeURIComponent(svg)>``：白板的 ``files`` 是
 * base64 图片，编码后整条 URL 轻松超过 Chromium 的 URL 长度上限，``<img>`` 直接
 * 解码失败（编辑态正常、查看态报「渲染失败」，手动刷新也救不回来）。Blob URL
 * 没有长度限制，且同样走 ``<img>`` 上下文（不执行脚本，D15 口径不变）。
 */
function useSvgObjectUrl(svg: string | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (!svg) {
      setUrl(undefined)
      return
    }
    const next = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [svg])
  return url
}

const BACKGROUND_BY_MODE: Record<BackgroundMode, string> = {
  scene: '',
  light: '#ffffff',
  dark: '#1e1e1e',
}

export default function SceneReadonlyView({
  content,
  title,
  allowDownload = true,
  testIdPrefix = 'scene',
}: SceneReadonlyViewProps) {
  const [background, setBackground] = useState<BackgroundMode>('scene')
  const [imageFailed, setImageFailed] = useState(false)
  const parsed: SceneParseResult = useMemo(() => parseScene(content), [content])

  const svg = useMemo(() => {
    const options: SceneSvgOptions = {}
    if (background !== 'scene') options.background = BACKGROUND_BY_MODE[background]
    // 深色底必须反色，否则默认 #1e1e1e 的线条 / 文本直接融进背景看不见
    if (background === 'dark') options.invertColors = true
    return renderSceneSvg(content, options)
  }, [content, background])

  const imageUrl = useSvgObjectUrl(svg)

  const elementCount = parsed.ok ? parsed.elements.filter(e => e.type !== 'delete').length : 0
  // 图片元素只有 fileId，字节在 payload.files 里。文件缺失时（旧数据 / 刚保存尚未落库 /
  // 体积超限被服务端拒绝）明确提示，而不是只画一个占位框让用户以为内容丢了。
  const missingImages = parsed.ok
    ? parsed.elements.filter(e => {
        if (e.type !== 'image') return false
        const dataURL = parsed.payload.files?.[String(e.fileId ?? '')]?.dataURL
        return typeof dataURL !== 'string' || !dataURL.startsWith('data:image/')
      }).length
    : 0

  // 内容或底色变化后重新允许渲染；上一次的失败不应粘住新预览
  useEffect(() => setImageFailed(false), [imageUrl])

  function downloadSvg() {
    if (!svg) return
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${title || 'scene'}.svg`
    anchor.click()
    // 交给下一轮事件循环回收：同步 revoke 在部分内核上会让下载失效
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  if (!parsed.ok) {
    return (
      <div className="cn-scene-view cn-state" data-testid={`${testIdPrefix}-invalid`}>
        <Alert
          type="warning"
          showIcon
          title="场景数据无法解析"
          description={`${sceneErrorText(parsed.code)}；正文仍完整保存在版本里，可下载后另行处理。`}
        />
      </div>
    )
  }

  return (
    <div className="cn-scene-view" data-testid={`${testIdPrefix}-view`}>
      <div className="cn-scene-view-bar">
        <Space size={8} wrap>
          <Tag color="orange" data-testid={`${testIdPrefix}-badge`}>
            白板
          </Tag>
          <span className="cn-scene-view-meta" data-testid={`${testIdPrefix}-meta`}>
            {elementCount} 个元素
          </span>
          <Segmented
            size="small"
            value={background}
            onChange={value => setBackground(value as BackgroundMode)}
            data-testid={`${testIdPrefix}-background`}
            options={[
              { value: 'scene', label: '场景底色' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
            ]}
          />
        </Space>
        {allowDownload && (
          <Space size={8}>
            <Tooltip title="下载 SVG（与当前预览一致）">
              <Button size="small" icon={<DownloadOutlined />} onClick={downloadSvg} data-testid={`${testIdPrefix}-download`}>
                SVG
              </Button>
            </Tooltip>
          </Space>
        )}
      </div>

      {missingImages > 0 && (
        <Alert
          type="warning"
          showIcon
          data-testid={`${testIdPrefix}-missing-images`}
          message={`白板中有 ${missingImages} 张图片的文件未随正文加载`}
          description="如果是刚保存的白板，请返回编辑态再保存一次（保存完成后再切换查看）；若仍失败，通常是图片使场景超过 2 MiB 上限，可删减图片后重试。"
        />
      )}
      {elementCount === 0 ? (
        <div className="cn-state" data-testid={`${testIdPrefix}-empty`}>
          <Empty description="这块白板还没有内容" />
        </div>
      ) : (
        <div className="cn-scene-view-canvas" data-testid={`${testIdPrefix}-canvas`}>
          {imageFailed ? (
            <Alert
              type="warning"
              showIcon
              data-testid={`${testIdPrefix}-image-failed`}
              message="白板预览渲染失败"
              description="白板数据本身未丢失：可点右上角下载 SVG 查看；若仍失败请反馈这份白板。"
            />
          ) : !imageUrl ? (
            <span className="cn-scene-view-loading" data-testid={`${testIdPrefix}-image-loading`}>
              正在生成预览…
            </span>
          ) : (
            <img
              src={imageUrl}
              alt={title ? `${title}（白板预览）` : '白板预览'}
              data-testid={`${testIdPrefix}-image`}
              onError={() => setImageFailed(true)}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** 缩略图（模板列表 / 卡片）：只出图，不出工具条、不可交互 */
export function SceneThumbnail({
  content,
  width = 240,
  testId = 'scene-thumb',
}: {
  content: string
  width?: number
  testId?: string
}) {
  // 缩略图不展示「无法解析」说明文字：坏数据给空占位（fallback: false）
  const svg = useMemo(() => renderSceneSvg(content, { width, fallback: false }), [content, width])
  const imageUrl = useSvgObjectUrl(svg)
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [imageUrl])
  if (!imageUrl || failed) {
    return <div className="cn-scene-thumb cn-scene-thumb-empty" data-testid={`${testId}-empty`} aria-hidden="true" />
  }
  return (
    <div className="cn-scene-thumb" data-testid={testId}>
      <img src={imageUrl} alt="" aria-hidden="true" onError={() => setFailed(true)} />
    </div>
  )
}

export { ExpandOutlined }
