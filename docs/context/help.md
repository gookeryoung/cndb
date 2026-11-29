# 术语分片：help

> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。
> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。

共 4 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。

| Term | Meaning | Notes |
|---|---|---|
| 帮助文档（Help Docs） | 登录用户可访问的独立帮助路由 `/help`：一级 5 个部分（快速入门 / 教程&最佳实践 / 典型示例 / 系统配置 / 问题排查）→ 二级主题，选中态由 URL 驱动；窄屏侧栏收为抽屉 | 见 ADR 0029；替代原「帮助中心」抽屉；正文为前端静态 TSX，不落库、不备份 |
| 提示文案口径（Hint Copy Rules） | 面向「未读过文档的初级用户」的界面提示书写规范 R1-R6：白话短句、术语首次出现就地解释、操作提示带下一步动作、参数类 placeholder 保留示例值、高频提示挂帮助链接、全产品与帮助文档用词一致；不引入 i18n / 文案常量层 | 见 ADR 0105 §2；适用于 placeholder / Tooltip / 空态 / 校验错误 / 确认弹窗；权限不足提示已有 0047 口径不受其重写 |
| 帮助侧栏就地目录（In-place L3 TOC） | 帮助文档侧栏在**选中主题**的菜单项下就地展开该主题的 L3 小节列表（点击锚点跳转并高亮活跃小节）；L3 数据复用当前主题已懒加载的正文，不上提元数据；L4 不进侧栏 | 见 ADR 0105 D4；路由与锚点不变，存量 `/help/:section/:topic#anchor` 深链全部有效 |
| 帮助示例（Help Example） | 帮助文档「典型示例」部分的后端只读清单：场景说明 + 表清单 + 推荐视图 / 分析 + CSV 下载，资产复用 `examples/datasets`（wheel 内 `cndb/datasets`） | 见 ADR 0029；清单与下载端点在 `plugins/help/`，不依赖 `cndb seed` 与演示库 |
