# 术语分片：accounts

> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。
> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。

共 2 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。

| Term | Meaning | Notes |
|---|---|---|
| 自助改密（Password Change） | 已登录用户在个人设置中凭「当前密码 + 新密码」修改自己的密码；成功后 `token_version` +1 且吊销全部刷新令牌，前端强制退出并重新登录 | 后端口径复用 `POST /api/v1/accounts/auth/password`；密码 6–128 位 |
| 管理员重置密码（Password Reset） | 超级管理员在用户管理页为其他用户设定新密码：默认服务端生成 12 位随机密码并仅展示一次，也可手工输入；目标用户全部会话立即失效 | 不能重置自己（须走自助改密）；审计动作 `password_reset` 不记录密码与重置原因 |
