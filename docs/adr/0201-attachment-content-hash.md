# ADR 0201: 附件内容指纹（SHA-256）持久化与展示

Status: Implemented（2026-12-01 人工确认「均按照建议」，含 C1–C12 全部落地）
Date: 2026-12-01
Related: `src/cndb/plugins/files/models.py`、`src/cndb/plugins/files/services.py`、`src/cndb/alembic/versions/c9d8e7f6a5b4_attachment_content_hash.py`、`src/cndb/plugins/tables/routers/files.py`、`src/cndb/plugins/documents/services/attachments.py`、`src/cndb/plugins/documents/routers/attachments.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/cli/`、`frontend/src/pages/documents/DocumentAttachmentsPage.tsx`、`frontend/src/api/documents.ts`
需求卡片: `docs/requirements/0201-attachment-content-hash.md`（需求原文与约束编号的唯一副本）
上游：需求 0200 / `docs/requirements/0200-attachment-content-dedup.md`（上传内容去重，哈希此前现算不落库）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；约束编号 C1..C12 一律引用卡片，本表只写落地方式。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「增加唯一标识，如 sha256」 | `files_fileowner` 加 `content_hash`（可空）+ `content_hash_algo`（缺省 `sha256`）（D1） |
| C2 | （同内容多份合法） | 索引非唯一；禁止哈希做 `file_key` / 唯一键（D2） |
| C3 | 「附件增加唯一标识」 | `store_workspace_bytes` 收敛为唯一写盘入口（D3） |
| C4 | （哈希与权限解耦） | 哈希不参与任何权限 / 可见性判定（D2） |
| C5 | 「在附件列表中注明」 | 列表返回 + 前端「唯一标识」列（D5） |
| C6 | （可检索） | `q` 同时匹配哈希前缀（D5） |
| C7 | （复用已有计算） | 体检冗余分组优先读持久化哈希（D6） |
| C8 | （存量不阻塞） | 迁移不扫盘；`cndb ops repair --task files.hash` + 懒回填（D4） |
| C9 | （HTTP 强缓存） | `ETag: "sha256:<hash>"` + `immutable`（D7） |
| C10 | （备份契约，H14） | `file_owners[]` 带两列，旧包缺键按 NULL（D8） |
| C11 | （隐私） | 分享页不出哈希（D9） |
| C12 | （测试与文档） | 测试清单见 §7；文档见 §落地状态 |

## Context

现状逐条核对（以代码为准）。编号沿用卡片「现状」表。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | `file_key = uuid4().hex + 扩展名`，不可变，承担路径与权限边界 | `plugins/tables/routers/files.py:296`、`plugins/files/models.py:29` | 是唯一标识但不可读（用户看不出「是不是同一个文件」） | 确认 |
| 2 | 不持久化内容哈希；0200 去重每次现算 | `plugins/files/services.py::find_duplicate_key` | 列表无法展示；体检每次全量 IO | 确认（本轮要补的） |
| 3 | 附件列表只有 key / 名 / 大小 / 归属 / 时间 | `plugins/documents/services/attachments.py` | 无内容指纹列 | 确认 |
| 4 | 下载无 `ETag`；缩略图只 `max-age=86400` | `plugins/tables/routers/files.py::download_file` | 每次预览全额回源 | 新增 |
| 5 | 仓内已有 `content_hash String(64)` 先例 | `documents/models.py:166`、设计草稿 / 库表 | 命名与长度可对齐 | 确认 |
| 6 | 写盘入口分散 6 处 | 上传端点、`importers/importer.py:93`、`obsidian.py:1122/1134`、`content/duplicate.py:68`、`move.py:306`、`transfer/wps_images.py:273` | 逐点加哈希必漏 | 新增（收敛） |

**核心缺陷**：附件有身份（`file_key`）但没有**内容指纹**——用户与运维都无法判断「两份附件是不是同一个文件」，浏览器也无法做强缓存校验。

设计目标（不变量）：

- **I1 哈希只描述内容，不描述身份**：`file_key` 仍是定位与权限边界的唯一依据；`content_hash` 只用于判等、展示、缓存校验、审计。任何权限 / 可见性判定不得读取 `content_hash`。
- **I2 同内容多份是合法状态**：`(workspace_id, content_hash)` 不设唯一约束；0200 C7 的「归属一致才复用」口径不变。
- **I3 缺失可解释**：`content_hash IS NULL` 只表示「尚未计算」，不是「内容为空」；读取方必须显示「未计算」而非伪值。
- **I4 存量零迁移**：迁移只改 schema，不扫盘；补算通过 CLI 与懒回填完成，可重入、可限流。

## Decision

### 1. 数据模型

`files_fileowner` 增两列（迁移 `c9d8e7f6a5b4_attachment_content_hash.py`）：

| 列 | 类型 | 语义 |
|---|---|---|
| `content_hash` | `VARCHAR(64) NULL` | 小写 hex SHA-256；`NULL` = 未计算 |
| `content_hash_algo` | `VARCHAR(16) NOT NULL DEFAULT 'sha256'` | 算法标识，预留升级（对齐 SRI `sha256-…` / OCI `sha256:…` 形态） |

索引：`ix_files_fileowner_ws_content_hash (workspace_id, content_hash)`，**非唯一**。

### 2. 判定算法（唯一入口）

- 计算：`files/services.py::sha256_of_file(path)`（按块读）/ `sha256_of_bytes(data)`；
- 写盘：`files/services.py::store_workspace_bytes(db, workspace_id, data, suffix, *, table_id, row_id, document_id, uploaded_by_id) -> (file_key, content_hash)` —— **唯一写盘入口**，内部完成「写文件 → 算哈希 → 记归属」；
- 判等（体检冗余分组）：先读持久化 `content_hash`，仅对 `NULL` 现算；
- 校验（备份还原）：比对备份记录与落盘字节，不一致记 warning 不阻断。

**必须复用该入口的路径**：上传端点、导入器、Obsidian（两处）、WPS 图片落盘、副本复制（复制源哈希，不重读）、跨工作区移动（同上）。

### 3. API 变更清单

| 端点 | 变更 |
|---|---|
| `POST /api/v1/workspaces/{wid}/files` | 响应增加 `content_hash` / `content_hash_algo`；写盘改走 `store_workspace_bytes` |
| `GET /api/v1/workspaces/{wid}/files/{file_key}` | 有哈希时返回 `ETag: "sha256:<hash>"` + `Cache-Control: private, max-age=31536000, immutable` |
| `GET /api/v1/workspaces/{wid}/documents/attachments` | 列表项增加 `content_hash` / `content_hash_algo`；`q` 同时匹配哈希前缀 |
| `POST /api/v1/workspaces/{wid}/documents/attachments/hash` | 新增：补算单条（body `{file_key}`），返回哈希；editor+ |
| `POST /api/v1/workspaces/{wid}/documents/attachments/scan` | `redundant` 分组优先用持久化哈希（响应结构不变） |
| `GET /api/v1/documents/share/{token}/files/{file_key}` | 不变更（不含哈希，D9） |

### 4. 边界与例外

1. **哈希为空**：下载端点退回现状响应头（不返回伪 ETag）；列表显示「未计算」。
2. **同一 `file_key` 字节被替换**（不该发生：`file_key` 不可变，去重只复用同内容）——若发生，`immutable` 的旧缓存会陈旧；由「写入即算 + 副本复制源哈希」保证一致性，`cndb ops repair --task files.hash --force` 可纠正。
3. **大文件**：按 1MB 分块读，不整读入内存（上传路径本身已有 50MB 上限）。
4. **备份还原缺键**：旧包没有 `content_hash` → 还原为 `NULL`，由懒回填补算。
5. **算法升级**：`content_hash_algo` 与哈希值成对写入；读取方按算法解释，遇到未知算法视为「未计算」。

### 5. 迁移

单条幂等迁移（列 / 索引存在即跳过），downgrade 删索引与两列。**不扫盘**（H13）。旧库升级后所有行 `content_hash = NULL`，读取路径全部按「未计算」分支处理，行为与升级前一致。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 页面 | `frontend/src/pages/documents/DocumentAttachmentsPage.tsx` | 「唯一标识」列（短形 `sha256:xxxxxxxxxxxx`、悬停全长、点击复制、「未计算」+ 计算按钮） |
| API 封装 | `frontend/src/api/documents.ts` | `AttachmentItem` / `AttachmentScanItem` 增加哈希字段；新增 `computeAttachmentHash` |

### 7. 测试清单

**判定层（单测）**：`sha256_of_file` / `sha256_of_bytes` 一致性；`store_workspace_bytes` 返回哈希与落盘一致；未知算法视为未计算。

**接口层**：上传记录哈希；`q` 按哈希前缀命中；`/attachments/hash` 补算（重复调用幂等）；下载有哈希带 ETag/immutable、无哈希不带；分享端点无哈希。

**迁移 / 备份**：迁移加列幂等 + downgrade；备份往返保留哈希；旧备份缺键按 NULL 还原且不报错；还原哈希不一致记 warning 不阻断。

**前端（单测）**：有哈希渲染短形且复制为全长；无哈希渲染「未计算」+ 按钮触发补算。

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 迁移 + 模型 + `store_workspace_bytes` 收敛 6 处写盘 | 中（写盘路径多，靠唯一入口降低风险） |
| **P1** | 列表返回 + 哈希列 + 搜索 + 体检复用持久化哈希 | 低 |
| **P2** | `cndb ops repair --task files.hash` + 懒回填 + ETag/immutable + 备份契约 + 分享页排除 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 整体方案：哈希是属性还是标识主键 | **属性**：`file_key` 不变，`files_fileowner` 加 `content_hash` + `content_hash_algo` | 改动面小、对外契约不变、可索引；`file_key` 已被大量路径与权限逻辑引用 | **CAS（`file_key = sha256`）**：破坏 URL / 归属模型 / 删除语义，需全量重写 + 校验迁移，收益不足以覆盖风险 | `plugins/files/models.py`、迁移 `c9d8e7f6a5b4` |
| D2 | 哈希是否参与权限判定 / 是否唯一 | 不参与；索引**非唯一** | 0200 C7 已证实同内容因归属不同必须存两份（行级过滤表的附件隔离）；哈希只回答「内容是否相同」 | **哈希做唯一键**：会把「同内容不同归属」压成一份，直接破坏权限边界 | `plugins/files/services.py`、迁移索引 |
| D3 | 写盘入口 | 收敛为 `store_workspace_bytes` 单一入口 | 6 处分散写盘，逐点加哈希必漏；单一入口让「漏记」结构上不可能 | **逐点各加一行**：新增写盘路径时必然遗忘 | `plugins/files/services.py` 及 6 处调用点 |
| D4 | 存量回填方式 | 迁移不扫盘；CLI `cndb ops repair --task files.hash` + 附件页懒回填 | H13 存量零迁移；扫盘会让升级耗时不可控（大工作区 GB 级） | **迁移内扫盘**：升级阻塞、失败需回滚 schema；**永久不回填**：列表长期显示「未计算」，ETag 收益拿不到 | `cli/ops/`、`attachments.py` |
| D5 | 展示形态 | 列表「唯一标识」列，短形 12 位 + 悬停全长 + 点击复制；`q` 支持哈希前缀 | 完整 64 位不可读；复制是运维 / 客诉反查的真实动线 | **只显示全长**：列宽爆炸；**只存不显示**：不满足需求 | 附件页、`attachments.py` |
| D6 | 体检冗余分组数据来源 | 优先读持久化哈希，仅 `NULL` 现算 | 避免每次体检全量读盘；与 D1 同一份真相 | **继续全量现算**：0200 的收益只在上传期，体检仍是瓶颈 | `attachments.py::_redundant_keys` |
| D7 | 下载缓存 | `ETag: "sha256:<hash>"` + `Cache-Control: private, max-age=31536000, immutable` | `file_key` 不可变且去重只复用同内容 key，`immutable` 安全；当前每次预览全额回源 | **只加 ETag 不加 immutable**：仍会反复 304 往返；**public**：附件按归属鉴权，必须 private | `tables/routers/files.py::download_file` |
| D8 | 备份契约 | `file_owners[]` 带两列；旧包缺键按 `NULL` | H14：契约随备份往返；缺键不报错，懒回填兜底 | **不进备份**：还原后全部重算，大工作区首访抖动 | `workspace_backup.py`、`backup_io.py` |
| D9 | 分享页 | 不暴露 `content_hash` | 对匿名访客暴露内部指纹无收益，且是可关联的侧信道 | **一视同仁返回**：无收益的信息暴露 | `documents/routers/public.py` |

门禁：本表无「待定」。

## Consequences

- **正向**：附件有了可读、可检索、可校验的内容指纹；浏览器预览走 immutable 强缓存（重复打开文档不重复拉图）；体检从「每次全量读盘」降为「读一列」；备份还原多一层字节级校验。
- **负向**：多两个列与一个索引；写盘路径必须先过 `store_workspace_bytes`（违反时哈希会漏记，靠单测 + 唯一入口约束）；迁移后短期内存在大量 `NULL`，列表需处理「未计算」态。
- **风险与缓解**：`immutable` 缓存依赖「`file_key` 内容不可变」——该前提由 D1（不做 CAS）/ D2（去重只复用同内容 key）保证；若将来出现「原地覆盖同 key」的写路径，必须同时改缓存头（已在 §4 边界 2 记录）。

## 行业对照

| 维度 | SRI（W3C） | OCI Image | Git | 本设计 |
|---|---|---|---|---|
| 哈希用途 | 完整性校验 | 内容寻址（digest 即坐标） | 内容寻址（blob 即路径） | 完整性 / 判等 / 缓存校验（D1 明确**不**做寻址） |
| 算法标识 | 内置在值里 `sha256-<b64>` | 内置在值里 `sha256:<hex>` | 仓库级固定 | 独立列 `content_hash_algo`（D1） |
| 缺失语义 | 无（必填） | 无（必填） | 无（必填） | `NULL` = 未计算，可解释（I3） |

来源：Subresource Integrity（W3C Recommendation）、OCI Image Spec（descriptor digest）、Git 内部数据结构文档。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 附件身份 | `file_key` | 仍是定位与权限边界唯一依据 | 需求 0200 C7 / 本 ADR I1 |
| 去重复用条件 | `find_duplicate_key` | 同工作区 + 归属上下文一致才复用 | 需求 0200 C7（**不变**） |
| 备份契约 | `file_owners[]` | 新增两列，旧包缺键按 NULL | 本 ADR D8 / H14 |

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/alembic/versions/c9d8e7f6a5b4_attachment_content_hash.py`、`src/cndb/plugins/files/models.py`、`src/cndb/plugins/files/services.py` | `tests/test_files_content_hash.py`、`tests/test_migration_attachment_content_hash.py` | [未发布](../../CHANGELOG.md) |
| P1 | 已落地 | `src/cndb/plugins/documents/services/attachments.py`、`src/cndb/plugins/documents/routers/attachments.py`、`frontend/src/pages/documents/DocumentAttachmentsPage.tsx`、`frontend/src/api/documents.ts` | `tests/test_document_attachments.py`、`frontend/src/pages/documents/DocumentAttachmentsPage.test.tsx` | [未发布](../../CHANGELOG.md) |
| P2 | 已落地 | `src/cndb/plugins/tables/routers/files.py`、`src/cndb/plugins/workspaces/services/workspace_backup.py`、`src/cndb/plugins/workspaces/services/backup_io.py`、`src/cndb/cli/ops/tasks/repair.py` | `tests/test_files_content_hash.py`、`tests/test_workspace_backup_v14.py` | [未发布](../../CHANGELOG.md) |

## 交接

- 当前阶段：P0 / P1 / P2 全部落地，等待人工验收后转 `Implemented` 归档
- 已完成：模型 + 迁移、写盘入口收敛、列表与前端列、体检复用、CLI 回填、ETag/immutable、备份契约、分享页排除
- 下一步：人工验收；若需扩到「原件族文档 asset」的展示位，另立需求（本 ADR 只覆盖附件）
- 已知坑：`content_hash IS NULL` 的历史文件不会自动补算，需跑 `cndb ops repair --task files.hash` 或用户点「计算」；`immutable` 缓存依赖 `file_key` 内容不可变，禁止新增「同 key 覆盖内容」的写路径
- 最近一次全绿：`make flow` @ 未提交（2026-12-01）
