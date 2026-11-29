/** 「新建团队」共享 hook（需求 0204 C3 / C4）.
 *
 * 多处一级入口（顶栏切换器、团队页头部、命令面板、移动端抽屉、工作区设置）共用同一套
 * 提交逻辑：一份 `teamApi.create` 调用 + 一份缓存失效 + 一处成功提示，避免每加一个入口
 * 就复制一遍 mutation（0204 C4「同一动作一份实现」）。
 *
 * 失败提示口径与 TeamPage 原实现一致：直接透出后端文案（`团队名称不能为空` /
 * `团队标识已被占用`），不自行改写。
 */

import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { App as AntApp } from 'antd'

import { teamApi } from '@/api'
import type { Team } from '@/api'

export interface CreateTeamInput {
  name: string
  description?: string
}

export interface UseTeamCreateOptions {
  /** 创建成功后的附加动作（如关闭弹窗、重置表单）；跳转 `/teams/:id` 已内置 */
  onCreated?: (team: Team) => void
  /** 是否跳转到新团队页（默认 true；团队页内创建时跳转即「选中新团队」） */
  navigateOnCreate?: boolean
}

export interface UseTeamCreateResult {
  create: (values: CreateTeamInput) => void
  creating: boolean
}

export function useTeamCreate({
  onCreated, navigateOnCreate = true,
}: UseTeamCreateOptions = {}): UseTeamCreateResult {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { message } = AntApp.useApp()

  const mutation = useMutation({
    mutationFn: (values: CreateTeamInput) => teamApi.create(values),
    onSuccess: (team) => {
      message.success(`已创建团队「${team.name}」`)
      // ['teams'] 同时被 TeamPage / HomeNav / ScopeSwitcher / WorkspaceList / 设置页消费
      queryClient.invalidateQueries({ queryKey: ['teams'] })
      queryClient.invalidateQueries({ queryKey: ['workspaces'] })
      onCreated?.(team)
      if (navigateOnCreate) navigate(`/teams/${team.id}`)
    },
    onError: (err) => message.error(err instanceof Error ? err.message : '创建团队失败'),
  })

  return {
    create: (values: CreateTeamInput) => mutation.mutate(values),
    creating: mutation.isPending,
  }
}

export default useTeamCreate
