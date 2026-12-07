/** SPA 路由配置 — 按页面 lazy import 实现代码分包. */

import { Suspense, lazy, useEffect, useRef } from 'react'
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { App as AntApp } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { useAuthStore } from '@/store'
import { workspaceApi } from '@/api'
import { normalizeLandingOrder, workspaceLandingSegment } from '@/utils/workspaceModules'
import { usePreferences } from '@/hooks/useFavoriteViews'
import ProtectedRoute from '@/components/ProtectedRoute'
import ErrorBoundary from '@/components/ErrorBoundary'
import AuthLayout from '@/layouts/AuthLayout'
import { onAuthExpired } from '@/api/client'

// 全部页面级组件 lazy load：主框架与登录页各自独立成 chunk，
// 未登录用户不再下载 MainLayout / 数据表列表等认证后代码
const MainLayout = lazy(() => import('@/layouts/MainLayout'))
const LoginPage = lazy(() => import('@/pages/auth/LoginPage'))
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage'))
const WechatCallbackPage = lazy(() => import('@/pages/auth/WechatCallbackPage'))
const HomeLanding = lazy(() => import('@/pages/home/HomeLanding'))
const InboxPage = lazy(() => import('@/pages/inbox/InboxPage'))
const WorkspaceList = lazy(() => import('@/pages/workspace/WorkspaceList'))
const TeamListPage = lazy(() => import('@/pages/team/TeamListPage'))
const TeamPage = lazy(() => import('@/pages/team/TeamPage'))
const LinkedTablePage = lazy(() => import('@/pages/grid/LinkedTablePage'))
const TablesList = lazy(() => import('@/pages/workspace/TablesList'))
const GridPage = lazy(() => import('@/pages/grid/GridPage'))
const IssueDetailPage = lazy(() => import('@/pages/issues/IssueDetailPage'))
const IssuesPage = lazy(() => import('@/pages/issues/IssuesPage'))
const TableLinkGraphPage = lazy(() => import('@/pages/tables/TableLinkGraphPage'))
const ChangeRequestsPage = lazy(() => import('@/pages/changeRequests/ChangeRequestsPage'))
const ChangeRequestDetailPage = lazy(() => import('@/pages/changeRequests/ChangeRequestDetailPage'))
const ChangeRequestRowMergePage = lazy(() => import('@/pages/changeRequests/ChangeRequestRowMergePage'))
const TableSettingsPage = lazy(() => import('@/pages/settings/TableSettingsPage'))
const WorkspaceSettingsPage = lazy(() => import('@/pages/workspace/WorkspaceSettingsPage'))
const WorkspaceStatsPage = lazy(() => import('@/pages/workspace/WorkspaceStatsPage'))
const AdminPanel = lazy(() => import('@/pages/admin/AdminPanel'))
const DocumentsLayout = lazy(() => import('@/pages/documents/DocumentsLayout'))
const DocumentsPage = lazy(() => import('@/pages/documents/DocumentsPage'))
const DocumentTemplatesPage = lazy(() => import('@/pages/documents/DocumentTemplatesPage'))
const DocumentGraphPage = lazy(() => import('@/pages/documents/DocumentGraphPage'))
const DocumentAttachmentsPage = lazy(() => import('@/pages/documents/DocumentAttachmentsPage'))
const DocumentsChangeRequestsPage = lazy(() => import('@/pages/documents/DocumentsChangeRequestsPage'))
const DocumentsIssuesPage = lazy(() => import('@/pages/documents/DocumentsIssuesPage'))
const DocumentEditorPage = lazy(() => import('@/pages/documents/DocumentEditorPage'))
const AnalyticsPage = lazy(() => import('@/pages/analytics/AnalyticsPage'))
const DatasourcePage = lazy(() => import('@/pages/datasource/DatasourcePage'))
const PipelinesPage = lazy(() => import('@/pages/pipelines/PipelinesPage'))
const PipelineRunDetail = lazy(() => import('@/pages/pipelines/PipelineRunDetail'))
const PublicSharePage = lazy(() => import('@/pages/public/PublicSharePage'))
const HelpDocsPage = lazy(() => import('@/pages/help/HelpDocsPage'))

/** 页面级骨架占位 —— 与内容区同形状，替代居中文字，避免切换时高度跳动 */
function PageFallback() {
  return (
    <div style={{ padding: 24 }} aria-label="页面加载中">
      <div style={{ height: 28, width: 220, borderRadius: 6, background: 'var(--cn-border)', marginBottom: 16 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} style={{ height: 40, borderRadius: 8, background: 'var(--cn-border)', opacity: 0.5 }} />
        ))}
      </div>
    </div>
  )
}

/** 工作区根路由落地页 —— 按用户偏好顺序取该工作区已启用的第一个模块（需求 0161）.
 *
 * 复用 MainLayout 已缓存的 workspaces 与 preferences（同一 queryKey），不额外发请求；
 * 两条查询就绪后再跳转，避免「先落默认段再被纠正」的双跳闪烁。
 * 偏好未设置 / 非法时退回默认顺序 tables → documents（ADR 0080 D9，存量行为不变）。
 */
function WorkspaceLanding() {
  const { wid } = useParams<{ wid: string }>()
  const { data: workspaces = [], isPending: workspacesPending } = useQuery({
    queryKey: ['workspaces'],
    queryFn: () => workspaceApi.list(),
  })
  const { data: prefs, isPending: prefsPending } = usePreferences()
  if (workspacesPending || prefsPending) return <PageFallback />
  const ws = workspaces.find(w => String(w.id) === wid)
  return (
    <Navigate
      to={workspaceLandingSegment(ws?.modules, normalizeLandingOrder(prefs?.landing_order))}
      replace
    />
  )
}

/** 已移除模块（设计，ADR 0211）的旧深链：回到该工作区，再由 WorkspaceLanding 落到落地段。 */
function RemovedModuleRedirect() {
  const { wid } = useParams<{ wid: string }>()
  return <Navigate to={wid ? `/w/${wid}` : '/w'} replace />
}

function AuthenticatedApp() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <Routes>
        <Route path="/login" element={<AuthLayout><LoginPage /></AuthLayout>} />
        <Route path="/register" element={<AuthLayout><RegisterPage /></AuthLayout>} />
        {/* 微信 OAuth 回跳（需求 0217）：必须在 ProtectedRoute 之外，否则未登录时令牌还没落地就被守卫弹走 */}
        <Route path="/wechat/callback" element={<AuthLayout><WechatCallbackPage /></AuthLayout>} />
        {/* 公开分享页（ADR 0017）：免登录只读，注册在 ProtectedRoute 之外 */}
        <Route path="/public/share/:token" element={<PublicSharePage />} />

        <Route path="/" element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
          {/* 概览首页（需求 0206 C1）：/ 与登录后落到这里，与工作区列表 / 团队列表分层 */}
          <Route index element={<Navigate to="/home" replace />} />
          <Route path="home" element={<HomeLanding />} />
          {/* 待办收件箱（ADR 0229 P0）：跨工作区明细，rail 徽标点它进入 */}
          <Route path="inbox" element={<InboxPage />} />
          <Route path="w" element={<WorkspaceList />} />
          {/* 全部团队列表（需求 0206 C3）：此前 /teams 直接重定向到第一个团队，缺列表层 */}
          <Route path="teams" element={<TeamListPage />} />
          {/* 团队上下文（需求 0157 C3）：/teams/:tid?section= 深链，选中团队来自 URL */}
          <Route path="teams/:tid" element={<TeamPage />} />
          <Route path="w/:wid" element={<WorkspaceLanding />} />
          <Route path="w/:wid/tables" element={<TablesList />} />
          {/* 关联图（需求 0187 P0）：静态段必须先于 tables/:tid 注册，否则被 :tid 吞掉 */}
          <Route path="w/:wid/tables/graph" element={
            <Suspense fallback={<PageFallback />}><TableLinkGraphPage /></Suspense>
          } />
          <Route path="w/:wid/links/:linkId" element={<LinkedTablePage />} />
          <Route path="w/:wid/analytics" element={
            <Suspense fallback={<PageFallback />}><AnalyticsPage /></Suspense>
          } />
          <Route path="w/:wid/datasource" element={
            <Suspense fallback={<PageFallback />}><DatasourcePage /></Suspense>
          } />
          {/* 质量检查（ADR 0080 D4）：数据表域入口；文档域入口在文档布局内（/documents/pipelines） */}
          <Route path="w/:wid/pipelines" element={
            <Suspense fallback={<PageFallback />}><PipelinesPage domain="table" /></Suspense>
          } />
          <Route path="w/:wid/pipelines/:rid" element={
            <Suspense fallback={<PageFallback />}><PipelineRunDetail domain="table" /></Suspense>
          } />
          {/* 设计模块已随 ADR 0211 移除：旧深链 / 书签回落到工作区落地页，不白屏。
              目标必须显式拼 `/w/:wid`（相对 `..` 会从路由段一路退到 `/`，实测落到 /home） */}
          <Route path="w/:wid/design/*" element={<RemovedModuleRedirect />} />
          <Route path="w/:wid/design" element={<RemovedModuleRedirect />} />
          <Route path="w/:wid/stats" element={
            <Suspense fallback={<PageFallback />}><WorkspaceStatsPage /></Suspense>
          } />
          <Route path="w/:wid/settings" element={
            <Suspense fallback={<PageFallback />}><WorkspaceSettingsPage /></Suspense>
          } />
          {/* 工作区级数据表页签：修改申请 / 问题清单（参考文档模块，页面在模块层级） */}
          <Route path="w/:wid/tables/change-requests" element={
            <Suspense fallback={<PageFallback />}><ChangeRequestsPage /></Suspense>
          } />
          <Route path="w/:wid/tables/issues" element={
            <Suspense fallback={<PageFallback />}><IssuesPage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid" element={
            <Suspense fallback={<PageFallback />}><GridPage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid/change-requests" element={
            <Suspense fallback={<PageFallback />}><ChangeRequestsPage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid/change-requests/rows/:rowId/merge" element={
            <Suspense fallback={<PageFallback />}><ChangeRequestRowMergePage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid/change-requests/:requestId" element={
            <Suspense fallback={<PageFallback />}><ChangeRequestDetailPage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid/issues" element={
            <Suspense fallback={<PageFallback />}><IssuesPage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid/issues/:issueId" element={
            <Suspense fallback={<PageFallback />}><IssueDetailPage /></Suspense>
          } />
          <Route path="w/:wid/tables/:tid/settings" element={
            <Suspense fallback={<PageFallback />}><TableSettingsPage /></Suspense>
          } />
          <Route path="w/:wid/documents" element={
            <Suspense fallback={<PageFallback />}><DocumentsLayout /></Suspense>
          }>
            <Route index element={
              <Suspense fallback={<PageFallback />}><DocumentsPage /></Suspense>
            } />
            {/* 文档区二级页（静态段优先于 :docId，不会被编辑器路由吞掉） */}
            {/* 文档质量检查：入口留在文档上下文，只呈现 document/* 动作与规则 */}
            <Route path="pipelines" element={
              <Suspense fallback={<PageFallback />}><PipelinesPage domain="document" /></Suspense>
            } />
            <Route path="pipelines/:rid" element={
              <Suspense fallback={<PageFallback />}><PipelineRunDetail domain="document" /></Suspense>
            } />
            <Route path="change-requests" element={
              <Suspense fallback={<PageFallback />}><DocumentsChangeRequestsPage /></Suspense>
            } />
            <Route path="issues" element={
              <Suspense fallback={<PageFallback />}><DocumentsIssuesPage /></Suspense>
            } />
            {/* 导出模板（ADR 0152）：工作区级 Word / PDF 排版模板，入口在文档区「内容模板」右侧 */}
            <Route path="templates" element={
              <Suspense fallback={<PageFallback />}><DocumentTemplatesPage /></Suspense>
            } />
            {/* 内容模板（需求 0169）：从模板新建文档的正文骨架；ADR 0177 C3 起由模板页按 ?kind=content 渲染.
                旧路径保留为重定向，深链 / 历史书签不断。 */}
            <Route path="content-templates" element={<Navigate to="../templates?kind=content" replace />} />
            {/* 附件（需求 0174）：工作区上传文件与孤儿回收 */}
            <Route path="attachments" element={
              <Suspense fallback={<PageFallback />}><DocumentAttachmentsPage /></Suspense>
            } />
            {/* 知识图谱（需求 0168）：双链关系力导向图，独立 chunk */}
            <Route path="graph" element={
              <Suspense fallback={<PageFallback />}><DocumentGraphPage /></Suspense>
            } />
            <Route path=":docId" element={
              <Suspense fallback={<PageFallback />}><DocumentEditorPage /></Suspense>
            } />
          </Route>
          <Route path="admin" element={
            <Suspense fallback={<PageFallback />}><AdminPanel /></Suspense>
          } />
          {/* 帮助文档（ADR 0029）：整页两级导航，选中态由 URL 驱动 */}
          <Route path="help" element={<HelpDocsPage />} />
          <Route path="help/:sectionKey/:topicKey" element={<HelpDocsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/home" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  )
}

function App() {
  const refresh = useAuthStore(s => s.refresh)
  const notifyExpired = useAuthStore(s => s.notifyExpired)
  const location = useLocation()
  const { message } = AntApp.useApp()

  // 应用启动时恢复登录态（token 已由 persist 从 localStorage 恢复）
  useEffect(() => {
    refresh()
  }, [refresh])

  /** 令牌过期事件订阅 —— axios 拦截器防抖触发后，统一在此处：
   *   1. 更新 auth store（置 expired 标志 + 清 user）
   *   2. 弹出友好提示
   *   3. ProtectedRoute 检测到 user=null 后自然重定向到 login
   *
   *  用 ref 做一次性保证 —— 500ms 防抖窗口内可能多次触发，但用户只看一条提示。
   *  公开 /login /register /public 页面不弹提示（用户自己在鉴权页或公开页，
   *  此时 401 要么无意义要么是公开接口权限问题，与登录过期无关）。
   */
  const notifiedExpiredRef = useRef(false)
  useEffect(() => {
    notifiedExpiredRef.current = false
    const unsubscribe = onAuthExpired(() => {
      notifyExpired()
      const isAuthOrPublic = location.pathname.startsWith('/login')
        || location.pathname.startsWith('/register')
        || location.pathname.startsWith('/public')
      if (!notifiedExpiredRef.current && !isAuthOrPublic) {
        notifiedExpiredRef.current = true
        message.warning('登录已过期，请重新登录', 3)
      }
    })
    return unsubscribe
  }, [notifyExpired, location.pathname, message])

  return <AuthenticatedApp />
}

export default App
