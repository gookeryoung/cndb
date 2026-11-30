/** 性能用例共用的种子文档导航（ADR 0116 C1 / C6）.
 *
 * 种子工作区根目录只有草稿，已发布文档都在文件夹里；草稿默认进编辑态，会在打开时
 * 加载编辑器 chunk。这里按 tree API 找到「已发布文档」直接给出**文档深链**，保证
 * 用例测的是查看态。
 *
 * 为什么改成直接给文档 URL（而不是先开列表页再点行）：LCP / FCP 是 **document 级**
 * 指标，观测窗口在「首次用户输入」时即关闭（W3C LCP 规范）。旧写法
 * 「goto 列表页 → goto 深链 → 点行」里那次点击正好在窗口关闭前，于是量到的是
 * 列表页/上一页的元素，而不是文档页（2026-12-01 用 PerformanceObserver 埋点证实：
 * `pointerdown` @544ms 之后不再产生任何 LCP 条目，而文档页在 ~700ms 才绘制）。
 * 直接 `page.goto` 文档 URL 后没有任何点击，窗口覆盖整个文档页首屏。
 *
 * 查询必须走 `page.request`（纯 HTTP、带 Bearer）而不是 `page.evaluate`：后者要在
 * 已加载的 document 上执行，而性能用例在导航之前就要拿到 URL，此时页面还停在
 * `about:blank`（读 localStorage 会抛 SecurityError）。
 */

import type { Locator, Page } from '@playwright/test'
import { getAdminToken } from '../helpers/api'

interface TreeDoc {
  id: number
  status?: string
  parent_id?: number | null
}

/** 找到一篇已发布文档的 id（纯 API，不产生任何 document 加载） */
export async function publishedDocId(page: Page, wid: number): Promise<number> {
  const token = await getAdminToken(page.request)
  const res = await page.request.get(`/api/v1/workspaces/${wid}/documents/tree`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok()) throw new Error(`读取文档树失败：${res.status()}`)
  const body = (await res.json()) as { items?: TreeDoc[] }
  const tree = body.items ?? []
  const hit =
    tree.find((node) => node.status === 'published' && node.parent_id != null) ??
    tree.find((node) => node.status === 'published') ??
    null
  if (!hit) throw new Error('种子数据没有已发布文档，无法验证查看态')
  return hit.id
}

/** 已发布文档的**查看态**深链（直接打开，无需再点列表行） */
export async function publishedDocUrl(page: Page, wid: number): Promise<string> {
  return `/w/${wid}/documents/${await publishedDocId(page, wid)}`
}

/** 列表视图（需求 0162）里的文档行：文件夹与文档分块，文档块 testId 为 doc-file-table.
 *
 * 旧选择器 `.cn-list-item` 只存在于移动端两行列表，桌面端已改为 antd Table，
 * 且表格里文件夹行也带 `doc-list-format-*` 图标，所以必须限定在文档块内取行。
 */
export function publishedDocRow(page: Page): Locator {
  return page.getByTestId('doc-file-table').locator('[data-testid^="doc-row-"]').first()
}
