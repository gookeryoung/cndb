# 0201 附件内容指纹（SHA-256）持久化与展示（S2）

- 编号：0201
- 来源 / 提出人：用户（会话 2026-12-01：「文档，附件增加唯一标识，如 sha256 等，并在附件列表中注明，请结合最佳实践给出建议。」→「均按照建议」）
- 日期：2026-12-01
- 关联 ADR：`docs/adr/0201-attachment-content-hash.md`（S2：数据模型 + 迁移 + 备份契约，须 ADR 评审）
- 状态：**已确认并落地**（2026-12-01「均按照建议」= 算法列要 / 懒回填 + CLI / ETag+immutable 同批 / 分享页不出哈希）
- 上游：`docs/requirements/0200-attachment-content-dedup.md`（上传内容去重与冗余副本，哈希现算不落库）

## 需求原句（逐字）

> 文档，附件增加唯一标识，如sha256等，并在附件列表中注明，请结合最佳实践给出建议。

> 均按照建议

## 现状（以代码为准）

| # | 现状 | 位置 |
|---|---|---|
| 1 | `file_key = uuid4().hex + 扩展名`，不可变，承担路径定位与权限边界 | `plugins/tables/routers/files.py:296`、`plugins/files/models.py:29` |
| 2 | 任何位置都不持久化内容哈希；0200 的去重是「每次上传现算现比」 | `plugins/files/services.py::find_duplicate_key` |
| 3 | 附件列表只有 `file_key / name / size / uploaded_at / 归属文档` | `plugins/documents/services/attachments.py` |
| 4 | 下载端点无 `ETag` / `Last-Modified`；缩略图只给 `max-age=86400` | `plugins/tables/routers/files.py::download_file` |
| 5 | 仓内已有 `content_hash String(64)` 先例（文档版本 / 设计草稿 / 设计库） | `documents/models.py:166` 等 |
| 6 | 写盘入口分散 6 处（上传端点、导入器、Obsidian 两处、副本复制、跨工作区移动、WPS 图片） | `tables/routers/files.py`、`documents/services/importers/importer.py:93`、`documents/services/obsidian.py:1122/1134`、`documents/services/content/duplicate.py:68`、`documents/services/move.py:306`、`tables/services/transfer/wps_images.py:273` |

## 方案（口径）

**参考实践**：Subresource Integrity（`sha256-<base64>`）、OCI image digest（`sha256:<hex>`）、HTTP `ETag` 强校验；Git 内容寻址但**不**把哈希当路径。

**核心判断：哈希是「属性」，不是「标识主键」。** 理由：`files_fileowner` 是下载 / 删除的**权限判定依据**（0200 C7 已验证——同一份字节因分属不同行 / 不同文档必须存两份）。以哈希做 key 会把「同内容不同归属」压成一份，直接破坏行级过滤表的附件隔离。哈希只回答「内容是否相同」，不回答「你能不能读」。因此 `file_key` 继续做定位与权限边界，`content_hash` 只作内容指纹。

**P0 数据模型（增量、可空、幂等迁移）**

- `files_fileowner` 增两列：
  - `content_hash VARCHAR(64) NULL` —— 小写 hex SHA-256；NULL = 尚未计算（历史文件），不用空串冒充；
  - `content_hash_algo VARCHAR(16) NOT NULL DEFAULT 'sha256'` —— 预留算法升级（SRI / OCI digest 同形态）。
- 索引 `ix_files_fileowner_ws_content_hash (workspace_id, content_hash)` **非唯一**：同内容多份是合法状态，唯一索引与权限模型冲突。

**P0 写入即算（收敛写盘入口）**：新增 `files/services.py::store_workspace_bytes(...)` 作为唯一写盘入口（写文件 + 算哈希 + 记归属），上传端点、导入器、Obsidian、WPS 图片统一改走它；副本复制与跨工作区移动字节不变，直接复制源哈希（`shutil.copy2` 不重读）。这样「漏记哈希」在结构上不可能。

**P1 展示**：附件列表新增「唯一标识」列，默认显示 `sha256:1a2b3c4d…`（前 12 位），悬停见全长、点击复制；空值显示「未计算」+「计算」按钮；搜索框支持粘贴完整 / 前缀哈希定位；体检结果的冗余分组复用持久化哈希（不再全量现算）。

**P2 存量回填与缓存**：`cndb ops repair --task files.hash [--workspace N] [--limit N]` 可重入增量补算；附件页懒回填（体检时顺带补当前页 + 单条按钮）。**迁移里不扫盘**（H13 存量零迁移，哈希需求不能绑进 schema 变更）。下载端点加 `ETag: "sha256:<hash>"` + `Cache-Control: private, max-age=31536000, immutable`（`file_key` 不可变且去重只复用同内容 key，immutable 安全）。

**P2 备份契约（H14）**：`file_owners[]` 增加 `content_hash` / `content_hash_algo`；旧备份缺键按 NULL 还原（懒回填兜底）。还原时校验备份记录哈希与落盘字节一致，不一致记 warning 不阻断（比「大小相符」强）。

**分享页不出哈希**：`/public/share/:token` 的文件响应与附件元数据都不含 `content_hash`——对匿名访客暴露服务端内部指纹无收益。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「增加唯一标识，如 sha256」 | `files_fileowner` 增 `content_hash VARCHAR(64) NULL` + `content_hash_algo VARCHAR(16) NOT NULL DEFAULT 'sha256'`；`NULL` 表示未计算，不写空串 | `plugins/files/models.py`、新迁移 | 迁移测试：加列幂等、downgrade 删列；存量行读为 `NULL` |
| C2 | （同内容多份合法） | 索引 `(workspace_id, content_hash)` **非唯一**；禁止用哈希做 `file_key` 或唯一键 | 同上 | 迁移测试断言索引 `unique=False` |
| C3 | 「附件增加唯一标识」 | 新增 `store_workspace_bytes` 作为唯一写盘入口（写盘 + 算哈希 + 记归属）；上传端点、导入器、Obsidian、WPS 图片改走它；副本复制 / 跨工作区移动复制源哈希不重读 | `plugins/files/services.py` 及 6 处调用点 | 接口层：上传后 `FileOwner.content_hash` 等于文件 SHA-256；副本 / 移动后哈希与原文件一致 |
| C4 | （哈希与权限解耦） | 哈希只作内容指纹，不参与任何权限 / 可见性判定；`assert_can_access` 路径不变 | `plugins/files/services.py` | 既有 `tests/test_file_ownership.py` 不改断言即全绿 |
| C5 | 「在附件列表中注明」 | 附件列表项增 `content_hash` / `content_hash_algo`；前端新增「唯一标识」列：短形 `sha256:xxxxxxxxxxxx`、悬停全长、点击复制；空值显示「未计算」+ 计算按钮 | `attachments.py`、`frontend/src/pages/documents/DocumentAttachmentsPage.tsx` | 前端单测：有哈希时渲染短形且复制内容为全长；无哈希时渲染「未计算」 |
| C6 | （可检索） | 附件列表 `q` 参数同时匹配 `file_key` / 文件名 / `content_hash` 前缀 | `attachments.py` | 接口层：按哈希前 8 位搜索命中 |
| C7 | （复用已有计算） | 体检的冗余分组优先使用持久化哈希，仅对 `content_hash IS NULL` 的文件现算 | `attachments.py` | 单测：已记哈希的文件不再重复读盘（打桩 `sha256_of_file` 计数） |
| C8 | （存量不阻塞） | 迁移不扫盘；新增 `cndb ops repair --task files.hash [--workspace N] [--limit N]` 可重入；附件页支持单条 / 当前页懒回填 | `cli/ops/`、`attachments.py` | 单测：rehash 只补空值、可重复执行、`--limit` 生效 |
| C9 | （HTTP 强缓存） | 下载端点返回 `ETag: "sha256:<hash>"` 与 `Cache-Control: private, max-age=31536000, immutable`；哈希为空时退回现状头 | `tables/routers/files.py` | 接口层：含哈希文件的响应带 ETag / immutable；无哈希文件无 ETag |
| C10 | （备份契约，H14） | `file_owners[]` 写 `content_hash` / `content_hash_algo`；旧备份缺键按 `NULL` 还原；还原时校验哈希不一致记 warning 不阻断 | `workspaces/services/workspace_backup.py`、`backup_io.py` | `tests/test_workspace_backup_*.py`：往返保留哈希；旧包缺键不报错 |
| C11 | （隐私） | 分享页（`/public/share/:token`）的文件响应与元数据**不含** `content_hash` | `documents/routers/public.py` | 接口层：分享文件响应无哈希头 / 无哈希字段 |
| C12 | （测试与文档） | 同轮补迁移测试、接口层、备份往返、前端单测；更新 `CHANGELOG.md` 与 `CONTEXT.md` | `tests/`、前端、文档 | `make flow`、`make check-frontend` |

约束编号在实现中原样引用；不重编号、不合并。

## 不做

- 不把 `file_key` 改成内容寻址（CAS）；不改 URL 形态、不改删除语义；
- 不做迁移内的全量扫盘回填；
- 不引入后台定时 rehash 任务（CLI + 懒回填按需触发）；
- 不在分享页 / 公开预览暴露哈希；
- 不做哈希去重替代 0200 的「归属一致才复用」口径（0200 C7 不变）。

## 落地结果（2026-12-01）

- **C1/C2**：迁移 `c9d8e7f6a5b4_attachment_content_hash.py` 给 `files_fileowner` 加 `content_hash` / `content_hash_algo`，加非唯一索引 `ix_files_fileowner_ws_content_hash`；幂等（列 / 索引存在即跳过），downgrade 删索引与列。
- **C3/C4**：`files/services.py` 新增 `store_workspace_bytes`（唯一写盘入口：写盘 + 算哈希 + 记归属 + 返回哈希）；上传端点、导入器 `_write`、Obsidian `store_attachment` / `store_asset`、WPS 图片落盘统一改走它；副本复制与跨工作区移动复制源哈希。权限路径完全未动。
- **C5/C6**：`list_workspace_attachments` 返回 `content_hash` / `content_hash_algo`，`q` 同时匹配哈希前缀；前端「唯一标识」列（短形 + 悬停全长 + 点击复制 + 「未计算」态）；新增 `POST /{wid}/documents/attachments/hash` 补算单条。
- **C7**：体检冗余分组优先读持久化哈希，仅对空值文件现算。
- **C8**：`cndb ops repair --task files.hash`（`--workspace` / `--limit`）可重入；迁移未扫盘。
- **C9**：下载端点带 `ETag: "sha256:<hash>"` 与 `Cache-Control: private, max-age=31536000, immutable`；哈希为空退回原头。
- **C10**：备份 `file_owners[]` 带两列；旧包缺键按 `NULL` 还原；还原时比对哈希，不一致记 warning。
- **C11**：分享页文件响应不含哈希。
- **C12**：见 CHANGELOG 与 `CONTEXT.md` 新增术语「附件内容指纹」。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 需求方已确认（2026-12-01「均按照建议」）
- [x] ADR 0201 已评审通过（决策记录无「待定」）
- [x] 实现后回填「落地结果」并跑通 `make flow` + `make check-frontend`
