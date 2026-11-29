/** 新建团队弹窗（需求 0204 C4）—— 全站唯一的团队创建表单实现.
 *
 * 背景：此前 `CreateTeamModal` 只存在于 `TeamPage.tsx` 内部，且「新建团队」只在
 * 「团队切换器 Popover 底栏」与「/teams 空态」可达 —— 未加入任何团队的用户在主页 /
 * 顶栏都感知不到「团队」的存在（0204 现状 #1–#6）。0204 把「新建团队」升为一级动作
 * （顶栏切换器团队分组、团队页头部、命令面板、移动端抽屉、工作区设置），因此表单必须
 * 抽成公共组件：入口可以多处，实现只能一份。
 *
 * 约定：
 * - 本组件只管表单与提交态，缓存失效与成功提示由调用方（`useTeamCreate`）负责；
 * - `data-testid` 全站唯一，单测据此断言「只有一个创建表单」。
 */

import { Form, Input, Modal, type FormInstance } from 'antd'

export interface CreateTeamValues {
  name: string
  description?: string
}

export interface CreateTeamModalProps {
  open: boolean
  form: FormInstance<CreateTeamValues>
  onCancel: () => void
  onOk: (values: CreateTeamValues) => void
  loading?: boolean
}

export default function CreateTeamModal({
  open, form, onCancel, onOk, loading = false,
}: CreateTeamModalProps) {
  return (
    <Modal
      open={open}
      onCancel={onCancel}
      onOk={() => form.submit()}
      confirmLoading={loading}
      okText="创建"
      cancelText="取消"
      title="新建团队"
      data-testid="create-team-modal"
    >
      <p className="cn-create-team-hint">
        团队承载成员与策略的管理面，不会改变任何工作区里的数据权限。
      </p>
      <Form form={form} layout="vertical" onFinish={onOk}>
        <Form.Item name="name" label="团队名称" rules={[{ required: true, message: '请输入团队名称' }]}>
          <Input placeholder="例如：研发部" maxLength={128} data-testid="create-team-name" />
        </Form.Item>
        <Form.Item name="description" label="描述（可选）">
          <Input.TextArea rows={2} maxLength={200} data-testid="create-team-description" />
        </Form.Item>
      </Form>
    </Modal>
  )
}
