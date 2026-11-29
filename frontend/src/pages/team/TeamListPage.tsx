/** 团队列表页（需求 0206 C3）—— 「全部团队」的管理入口.
 *
 * 为什么需要这一页：`/teams` 此前直接 `<Navigate>` 到第一个团队，于是
 *  ① 团队域只有「某团队详情」，缺列表层；
 *  ② 顶栏切换器底栏、移动端抽屉、主页 rail 里的「全部团队」入口在这个语义下
 *     实际是「跳到某一个团队」—— 入口名字与落地行为不符；
 *  ③ 团队多了以后无法在一个地方看全 / 比较（成员数、工作区数、我的角色）。
 *
 * 口径（与后端一致，不变）：
 * - `GET /teams` 只返回**本人所属**团队（非成员 404，ADR 0153 D4 / H49、H50）；
 *   因此本页不枚举、不搜索团队，也没有「加入团队」通道（属 0204 P2，须 ADR）；
 * - 团队单层扁平，列表**平铺无树**（ADR 0153 C1）；
 * - 删除团队在「团队详情 → 策略 · 危险区」，本页只做**管理入口的集合**，不复制危险动作。
 *
 * 与 `/teams/:tid` 的关系：本页只负责「选哪个团队」，选中后进入既有团队页（行为完全不变）。
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, Empty, Form, Skeleton, Tag, Typography } from 'antd'
import { ApartmentOutlined, ArrowRightOutlined, PlusOutlined, TeamOutlined } from '@ant-design/icons'

import { teamApi } from '@/api'
import type { Team } from '@/api'
import CreateTeamModal, { type CreateTeamValues } from '@/components/CreateTeamModal'
import { useTeamCreate } from '@/hooks/useTeamCreate'
import { useCreateParam } from '@/hooks/useCreateParam'
import { useResponsive } from '@/hooks/useResponsive'
import { TEAM_ROLE_COLOR, teamRoleLabel } from '@/utils/roleLabels'

const { Title, Text } = Typography

export default function TeamListPage() {
  const navigate = useNavigate()
  const { isMobile } = useResponsive()

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm] = Form.useForm<CreateTeamValues>()
  // 与 0204 一致：`/teams?create=1` 打开共享新建弹窗（rail / 命令面板的落点）
  useCreateParam(() => setCreateOpen(true))

  const { data: teams = [], isLoading } = useQuery<Team[]>({
    queryKey: ['teams'],
    queryFn: () => teamApi.list(),
  })

  // 需求 0204 C4：全站共用同一 hook 与同一弹窗组件
  const { create, creating } = useTeamCreate({
    onCreated: () => { setCreateOpen(false); createForm.resetFields() },
  })

  const enterTeam = (team: Team) => navigate(`/teams/${team.id}`)

  return (
    <div className="cn-page cn-page-width" data-testid="team-list-page">
      <div className="cn-team-list-head">
        <div>
          <Title level={3} style={{ margin: 0 }} data-testid="team-list-title">
            <TeamOutlined style={{ marginRight: 8 }} />全部团队
          </Title>
          <Text type="secondary">
            团队是工作区的组织层：统一管理成员、策略与团队内工作区；数据权限仍在各工作区
          </Text>
        </div>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          data-testid="team-list-create"
          onClick={() => setCreateOpen(true)}
          style={isMobile ? { flex: 1 } : undefined}
        >
          新建团队
        </Button>
      </div>

      {isLoading ? (
        <div data-testid="team-list-skeleton" role="status">
          <span className="cn-visually-hidden">加载中…</span>
          <Skeleton active paragraph={{ rows: 3 }} />
        </div>
      ) : teams.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="还没有团队。团队用于统一管理多个工作区的成员与策略（不会改变工作区内的数据权限）。"
          data-testid="team-list-empty"
        >
          <Button
            type="primary"
            icon={<PlusOutlined />}
            data-testid="team-list-empty-create"
            onClick={() => setCreateOpen(true)}
          >
            新建团队
          </Button>
        </Empty>
      ) : (
        <div className="cn-team-list" data-testid="team-list">
          {teams.map(team => (
            <button
              key={team.id}
              type="button"
              className="cn-team-list-row"
              data-testid={`team-list-row-${team.id}`}
              onClick={() => enterTeam(team)}
            >
              <span className="cn-team-list-icon" aria-hidden><ApartmentOutlined /></span>
              <span className="cn-team-list-main">
                <span className="cn-team-list-name">
                  <span className="cn-team-list-name-text" title={team.name}>{team.name}</span>
                  <Tag color={TEAM_ROLE_COLOR[team.current_user_role ?? 'member']}>
                    {teamRoleLabel(team.current_user_role)}
                  </Tag>
                </span>
                <span className="cn-team-list-meta">
                  {team.member_count ?? 0} 成员 · {team.workspace_count ?? 0} 工作区
                  {team.description ? ` · ${team.description}` : ''}
                </span>
              </span>
              <ArrowRightOutlined className="cn-team-list-arrow" aria-hidden />
            </button>
          ))}
        </div>
      )}

      <CreateTeamModal
        open={createOpen}
        form={createForm}
        loading={creating}
        onCancel={() => { setCreateOpen(false); createForm.resetFields() }}
        onOk={values => create(values)}
      />
    </div>
  )
}
