# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 新功能
- **【账号】微信登录回调链路补齐（ADR 0216 P3 / 需求 0217 P1）**：新增前端 `/wechat/callback` 消费 code/state，令牌落地并支持绑定回跳带 Bearer；compose 透传全部 WECHAT_* 配置。
- 前端新增「个人设置 → 账号安全」微信绑定面板与登录页扫码入口（未配置时整块不渲染，`?wechat=not_bound` 给绑定引导）；补部署文档与 e2e（ADR 0216 P2）
- 微信登录 7 个端点（授权 URL / 回调 / 绑定 / 解绑 / 状态探测）+ 审计事件 + `WECHAT_*` 配置；未绑定默认 409 引导绑定、自动建号默认关闭、解绑要求账号有可用密码（ADR 0216 P1）
- 微信登录与账号绑定：新增 `auth_wechat_binding` / `auth_wechat_state` 两张表与 `accounts_user.password_set`，扫码登录复用既有令牌链路（ADR 0216 P0）
- **【文档】流程图模板再扩到 15 套 / 6 分类**：新增人事与行政（员工入职 / 费用报销 / 供应商准入）、客户与服务（客户工单 / 合同评审 / 公文签发）两类，对标 Visio 常用流程模板；补三方会签、类型分流、补充退回等语义守卫（ADR 0215 D3）
- **【文档】流程图模板扩展到 9 套 / 4 分类**（审批流程 / 订单履约 / 请假申请 / 采购申请金额分流 / 异常上报 / 跨部门协作泳道 / 需求交付 / 缺陷闭环 / 发布与回滚，对标 bpmn.io / Camunda 入门示例），模板正文拆到 `bpmn_builtin_xml.py`，新增 DI 完整性、fork/join 配对、回路与分类非空守卫测试（ADR 0215 P0 扩展）
- 白板模板只保留「架构图」「时间线」：流程图 / 泳道改用正式 BPMN 模板（Excalidraw 仅用于白板），帮助与 USER_DOC_MAP 同步（ADR 0215 P2）
- 文档区新增「流程图模板」页签与只读端点 `document-bpmn-templates/builtin`；新建菜单「从模板新建流程图」，落库即 `content_type=bpmn`（ADR 0215 P1）
- 流程图模板内置库：新增正式 BPMN 2.0 模板「审批流程」「跨部门协作（泳道）」，代码常量只读，导入期自检 key 唯一 / DI / 禁词（ADR 0215 P0）
- **【团队页 / 流程图】团队切换器贴到团队名右侧（紧凑图标），移除团队页与同类页面的页面级科普文案；修复空白流程图缺 `BPMNDiagram` 导致的「加载失败」（需求 0214）：新增 `ensureBpmnDiagram` 兜底历史文档、失败提示按「引擎可重试 / 正文缺图形可下载 XML」分层，并补齐单测与 e2e。

### 文档
- **【测试】examples/backups 补齐 0.5.13 当前 schema 备份，兼容性回归覆盖到微信登录 / BPMN 模板库的 head**：`tests/test_legacy_backup_compat.py` 参数化扫描 `examples/backups/cndb-backup-*.tar.gz`，此前最新只到 0.5.0，本轮新增两张表（`auth_wechat_*`）与 `accounts_user.password_set` 列后缺少 head 形态归档。现按当前 head（schema `7c1d2e3f4a5b`）`cndb seed` 生成演示数据后 `cndb backup --no-uploads` 归档为 `examples/backups/cndb-backup-0.5.13-v1-20261204T055515Z.tar.gz`（native + 内嵌 sqlalchemy 兜底，108 张表 / 4083 行，与既有历史备份同口径）；测试自动纳入，7 例全绿、整套 42 例全绿。
- ADR 索引与需求卡片清理悬空引用：把已删除 / 只有需求卡片的编号改标为「需求 NNNN（已删除）」；编号缺口台账同步修正（0033/0053/0061–0073/0078/0081/0082 实为「只留需求卡片」）

### 测试
- e2e 关联图结构视图改用本轮字段 id 定位关系线，重试不再被同名字段带偏
- e2e 关联图用例不再重复读同一次导航的响应体（曾偶发 `No resource with given identifier found`）

## 历史版本

- [0.5.13](docs/releases/0.5.13.md)
- [0.5.12](docs/releases/0.5.12.md)
- [0.5.11](docs/releases/0.5.11.md)
- [0.5.0](docs/releases/0.5.0.md)
- [0.2.7](docs/releases/0.2.7.md)
- [0.2.6](docs/releases/0.2.6.md)
- [0.2.5](docs/releases/0.2.5.md)
- [0.2.4](docs/releases/0.2.4.md)
- [0.2.3](docs/releases/0.2.3.md)
- [0.2.2](docs/releases/0.2.2.md)
- [0.2.1](docs/releases/0.2.1.md)
- [0.2.0](docs/releases/0.2.0.md)
- [0.1.14](docs/releases/0.1.14.md)
- [0.1.13](docs/releases/0.1.13.md)
- [0.1.12](docs/releases/0.1.12.md)
- [0.1.11](docs/releases/0.1.11.md)
- [0.1.10](docs/releases/0.1.10.md)
- [0.1.9](docs/releases/0.1.9.md)
- [0.1.8](docs/releases/0.1.8.md)
- [0.1.7](docs/releases/0.1.7.md)
- [0.1.6](docs/releases/0.1.6.md)
- [0.1.5](docs/releases/0.1.5.md)
- [0.1.4](docs/releases/0.1.4.md)
- [0.1.3](docs/releases/0.1.3.md)
- [0.1.2](docs/releases/0.1.2.md)
- [0.1.1](docs/releases/0.1.1.md)
- [0.1.0](docs/releases/0.1.0.md)
