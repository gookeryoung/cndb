/**
 * 白板（场景）在文档编辑器里的保存 / 切模式链路（ADR 0203 P2b 缺陷修复轮，2026-11-30）。
 *
 * 用户报的三个现象都是**宿主页面状态机**的错，与引擎无关：
 *
 * 1. 画完点保存：按钮是灰的 —— `hasChanges` / `hasUnsaved` 只比 `content` state，
 *    而白板的用户改动只在引擎 iframe 内，`content` 要等保存后才更新，于是永远「无改动」。
 * 2. 编辑后切查看看不到新内容 —— 切走会卸载 iframe，异步取正文取不到，只能回落旧 state。
 * 3. 保存后仍显示「未保存」—— 落库的 `savedContent` 用的是调用方手里的旧 state。
 *
 * 这里把引擎换成**受控桩**（按需上报 dirty / 返回任意正文），断言宿主的判定与落库内容；
 * 真引擎行为由 `frontend/tests/e2e/critical/document-scene-whiteboard.spec.ts` 覆盖。
 */
import { forwardRef, useImperativeHandle } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw'
import { renderEditor, responsiveStub } from './documentEditorHarness'

vi.mock('@/hooks/useResponsive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useResponsive')>('@/hooks/useResponsive')
  return { ...actual, useResponsive: () => responsiveStub.value }
})

/** 桩引擎的可控状态：测试通过它模拟「用户在引擎里改了画布」 */
const engine = vi.hoisted(() => ({
  scene: '',
  getSceneCalls: 0,
  markSyncedCalls: 0,
}))

vi.mock('./scene/SceneEditorView', () => ({
  default: forwardRef(function SceneEditorViewStub(
    { onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      getScene: async () => {
        engine.getSceneCalls += 1
        return engine.scene
      },
      markSynced: () => {
        engine.markSyncedCalls += 1
      },
    }))
    return (
      <div data-testid="scene-edit-stub">
        <button type="button" data-testid="scene-stub-dirty" onClick={() => onDirtyChange?.(true)}>
          模拟改动
        </button>
      </div>
    )
  }),
}))

const SCENE = JSON.stringify({
  type: 'excalidraw',
  version: 1,
  elements: [{ id: 'saved', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 }],
  appState: { viewBackgroundColor: '#ffffff' },
})

const EDITED = JSON.stringify({
  type: 'excalidraw',
  version: 1,
  elements: [
    { id: 'saved', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 },
    { id: 'added', type: 'ellipse', x: 40, y: 0, width: 20, height: 20 },
  ],
  appState: { viewBackgroundColor: '#ffffff' },
})

/** 让文档查询返回一份白板文档（草稿态 → 默认进编辑态） */
function useSceneDocument(content = SCENE, versionNumber = 1) {
  server.use(
    http.get('/api/v1/workspaces/:wid/documents/:docId/content', () =>
      HttpResponse.json({
        id: 2,
        title: '白板',
        content_type: 'scene',
        kind: 'scene',
        status: 'draft',
        is_folder: false,
        version_number: versionNumber,
        content,
        draft: null,
        write_mode: 'direct',
        tag_ids: [],
        version_count: 1,
      }),
    ),
  )
}

/** 收集保存草稿的请求体 */
function captureDraftSave() {
  const bodies: { content?: string }[] = []
  server.use(
    http.put('/api/v1/workspaces/:wid/documents/:docId/draft', async ({ request }) => {
      bodies.push((await request.json()) as { content?: string })
      return HttpResponse.json({ draft: { content: EDITED, base_version_number: 1 } })
    }),
  )
  return bodies
}

/** 每个用例前复位桩状态：模块级对象会跨用例残留 */
function resetEngine() {
  engine.scene = SCENE
  engine.getSceneCalls = 0
  engine.markSyncedCalls = 0
}

describe('白板：引擎有改动时保存链路可用（缺陷 1）', () => {
  it('引擎回报 dirty 后保存 / 提交按钮解除禁用', async () => {
    resetEngine()
    useSceneDocument()
    renderEditor()
    await screen.findByTestId('scene-edit-stub')

    // 没有引擎改动时，白板按「与已保存一致」处理，按钮禁用
    expect(screen.getByTestId('doc-save-btn')).toBeDisabled()

    fireEvent.click(screen.getByTestId('scene-stub-dirty'))

    await waitFor(() => expect(screen.getByTestId('doc-save-btn')).toBeEnabled())
    expect(screen.getByTestId('doc-submit-btn')).toBeEnabled()
    expect(screen.getByTestId('scene-unsaved-tag')).toBeInTheDocument()
  })

  it('保存时把引擎的当前画布落库，而不是旧 state', async () => {
    resetEngine()
    useSceneDocument()
    const bodies = captureDraftSave()

    renderEditor()
    await screen.findByTestId('scene-edit-stub')
    engine.scene = EDITED
    fireEvent.click(screen.getByTestId('scene-stub-dirty'))
    await waitFor(() => expect(screen.getByTestId('doc-save-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('doc-save-btn'))

    await waitFor(() => expect(bodies.length).toBe(1))
    expect(bodies[0].content).toBe(EDITED)
    // 落库后引擎侧要被通知「已同步」，否则「未保存」提示永远不消失
    await waitFor(() => expect(engine.markSyncedCalls).toBeGreaterThan(0))
  })
})

describe('白板：切查看模式不丢改动（缺陷 2）', () => {
  it('先取引擎正文再切模式，只读视图展示的是编辑后的内容', async () => {
    resetEngine()
    useSceneDocument()
    const bodies = captureDraftSave()

    renderEditor()
    await screen.findByTestId('scene-edit-stub')
    engine.scene = EDITED
    fireEvent.click(screen.getByTestId('scene-stub-dirty'))
    await screen.findByTestId('scene-unsaved-tag')

    fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByRole('button', { name: /查看/ }))

    // 切走前必须先把引擎正文落成草稿
    await waitFor(() => expect(bodies.length).toBe(1))
    expect(bodies[0].content).toBe(EDITED)
    // 编辑器被卸载，只读视图接手（它读的是刚写入的 content state）
    await waitFor(() => expect(screen.queryByTestId('scene-edit-stub')).not.toBeInTheDocument())
    expect(await screen.findByTestId('scene-meta')).toHaveTextContent('2 个元素')
  })
})

describe('切查看：保存失败 / 保存中不展示旧正文', () => {
  it('保存失败时留在编辑态并显示错误，不切到旧内容的查看态', async () => {
    resetEngine()
    useSceneDocument()
    server.use(
      http.put('/api/v1/workspaces/:wid/documents/:docId/draft', () =>
        HttpResponse.json({ detail: '场景体积超过上限（2097152 字节）' }, { status: 413 }),
      ),
    )

    renderEditor()
    await screen.findByTestId('scene-edit-stub')
    engine.scene = EDITED
    fireEvent.click(screen.getByTestId('scene-stub-dirty'))
    await screen.findByTestId('scene-unsaved-tag')

    fireEvent.click(within(screen.getByTestId('doc-mode-switch')).getByRole('button', { name: /查看/ }))

    // 未落库就不能切走：否则预览的是保存前正文，刷新后又变回去了
    await screen.findByText(/场景体积超过上限/)
    expect(screen.getByTestId('scene-edit-stub')).toBeInTheDocument()
    expect(screen.queryByTestId('scene-meta')).not.toBeInTheDocument()
  })
})

describe('默认模式：提交过的文档不再每次点开都进编辑', () => {
  it('未发布但已有提交版本（version_number > 1）默认查看', async () => {
    resetEngine()
    useSceneDocument(SCENE, 2)
    renderEditor()

    expect(await screen.findByTestId('scene-meta')).toBeInTheDocument()
    expect(screen.queryByTestId('scene-edit-stub')).not.toBeInTheDocument()
  })
})
