/** 模板图标的单一解析入口（需求 0252 C3）.
 *
 * 为什么需要它：三类模板库对 `icon` 的约定不同——内置白板 / 流程图库写的是
 * Ant Design 图标名（`AuditOutlined`、`BranchesOutlined`…，见 `scene_builtins.py` /
 * `bpmn_builtins.py`），内置内容模板与用户自定义模板写的是 emoji 或短文本。
 * 直接把字符串塞进 JSX 会把图标名原样显示成文字（「AuditOutlined 未显示」）。
 *
 * 为什么是白名单而不是 `import * as icons`：全量引入会把数百个图标打进弹窗
 * chunk（H31 / bundle 预算），而内置库的图标集合由后端常量固定；漏配一项时
 * 回落到默认图标即可，不会白屏。
 */

import type { ReactNode } from 'react'
import {
  AccountBookOutlined,
  AlertOutlined,
  ApartmentOutlined,
  AuditOutlined,
  BranchesOutlined,
  BugOutlined,
  CalendarOutlined,
  CustomerServiceOutlined,
  DeploymentUnitOutlined,
  FieldTimeOutlined,
  FileDoneOutlined,
  FileProtectOutlined,
  IdcardOutlined,
  ProfileOutlined,
  RocketOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  SnippetsOutlined,
} from '@ant-design/icons'

/** 内置库实际使用的图标名（新增内置模板用新图标名时在这里补一项） */
const ICONS: Record<string, ReactNode> = {
  AccountBookOutlined: <AccountBookOutlined />,
  AlertOutlined: <AlertOutlined />,
  ApartmentOutlined: <ApartmentOutlined />,
  AuditOutlined: <AuditOutlined />,
  BranchesOutlined: <BranchesOutlined />,
  BugOutlined: <BugOutlined />,
  CalendarOutlined: <CalendarOutlined />,
  CustomerServiceOutlined: <CustomerServiceOutlined />,
  DeploymentUnitOutlined: <DeploymentUnitOutlined />,
  FieldTimeOutlined: <FieldTimeOutlined />,
  FileDoneOutlined: <FileDoneOutlined />,
  FileProtectOutlined: <FileProtectOutlined />,
  IdcardOutlined: <IdcardOutlined />,
  ProfileOutlined: <ProfileOutlined />,
  RocketOutlined: <RocketOutlined />,
  ShopOutlined: <ShopOutlined />,
  ShoppingCartOutlined: <ShoppingCartOutlined />,
}

/** emoji / 短文本按原样显示；更长的未知字符串视为「没配好」，回落默认图标 */
const MAX_TEXT_ICON_LENGTH = 8

export function templateIcon(icon: string | null | undefined, fallback?: ReactNode): ReactNode {
  const raw = (icon ?? '').trim()
  if (!raw) return fallback ?? <SnippetsOutlined />
  const named = ICONS[raw]
  if (named) return named
  if (raw.length <= MAX_TEXT_ICON_LENGTH) return raw
  return fallback ?? <SnippetsOutlined />
}
