import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * `?create=1` URL 触发新建弹窗（需求 0067 C3）——命令面板的「新建」命令
 * 经 URL 打开对应页面并触发与页内新建按钮相同的弹窗。
 *
 * 幂等：命中后立即移除该参数（replace，不留历史记录），刷新 / 回退不会重复弹出；
 * 页面已挂载时再次导航带参（如重复执行命令）也会重新触发（依赖 searchParams 变化）。
 */
export function useCreateParam(onCreate: (params: URLSearchParams) => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  // 回调经 ref 转发：避免 onCreate 身份变化引发 effect 重跑
  const onCreateRef = useRef(onCreate)
  onCreateRef.current = onCreate

  useEffect(() => {
    if (searchParams.get('create') !== '1') return
    onCreateRef.current(new URLSearchParams(searchParams))
    const next = new URLSearchParams(searchParams)
    next.delete('create')
    // 预填参数只用一次：刷新 / 再次打开新建不沿用上一次的团队归属
    next.delete('team')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])
}

/**
 * `?import=1` URL 触发「导入工作区」弹窗（需求 0208 C3）。
 *
 * 为什么需要：概览首页的「快速开始 → 导入工作区」是跨页跳转，跳过来之后必须
 * **直接打开**导入弹窗，否则用户到了列表页还得再找一次按钮（快速动作就成了
 * 「跳转」而不是「动作」）。与 `useCreateParam` 同口径：命中即移除参数，
 * 刷新 / 回退不会重复弹出。
 */
export function useImportParam(onImport: () => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const onImportRef = useRef(onImport)
  onImportRef.current = onImport

  useEffect(() => {
    if (searchParams.get('import') !== '1') return
    onImportRef.current()
    const next = new URLSearchParams(searchParams)
    next.delete('import')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])
}
