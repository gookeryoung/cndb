# 0200 附件内容去重与冗余副本回收（S1）

- 编号：0200
- 来源 / 提出人：用户（会话 2026-12-01：「文档，附件，引用的图片附件被替换为同一个文件后，附件存在多个同样的版本（不同名），且未发现孤儿引用。请针对此情况优化。」）
- 日期：2026-12-01
- 关联 ADR：无（S1：零迁移、零新依赖、无权限口径变化；复用 0174 附件体检与 `files_fileowner`）
- 状态：**已确认并落地**（2026-12-01「针对此情况优化」）
- 关联前序：`docs/requirements/0174-document-attachments-panel.md`（附件面板与孤儿回收）

## 需求原句（逐字）

> 文档，附件，引用的图片附件被替换为同一个文件后，附件存在多个同样的版本（不同名），且未发现孤儿引用。请针对此情况优化。

## 根因

两个独立缺陷叠加，缺一不会出现该现象：

1. **上传不去重（制造重复）**：`POST /{wid}/files` 无条件 `file_key = uuid4().hex + 扩展名`，写新文件并登记新 `FileOwner`。编辑器里「替换图片」= 重新上传 → 工作区里出现内容完全相同、文件名不同的多份文件，正文引用指向最新的那份。
2. **孤儿判定把「有归属」当「在用」（无法清理）**：`scan_workspace_attachments` 的判定是
   `orphan = ref_count == 0 and file_key not in owner_keys and old_enough`。
   `owner_keys` 那一条原本是为「历史无归属但被引用的附件」兜底，副作用是**任何上传过（有 FileOwner）的文件即使再无人引用也永远不判孤儿**（表格 image / attachment 字段的引用不进正文扫描，这条保护确实必要）。于是被替换掉的旧文件既不算孤儿、也没人用，只能永久堆积。

## 方案（口径）

**参考实践**：Git 的 content-addressable storage（内容寻址复用 blob）；S3/OSS 秒传（同 key 同内容复用）；Notion / 语雀的附件「相同内容只存一份」。

**P0 上传内容去重（治本）**：上传时对落盘内容算 SHA-256，在同工作区内查找**同大小**的已有文件并比对哈希，命中则**复用已有 `file_key`**，不写新文件、不登记新归属（`files_fileowner.file_key` 是唯一键，语义本就是「一个物理文件一条归属」）。
- 只比对同 size 的候选，候选数超过阈值（`CONTENT_DEDUP_MAX_CANDIDATES = 50`）时放弃去重直接新建，避免大工作区上传被 IO 拖慢；
- 去重命中时返回 `deduped: true` 与已有 key，前端提示「已复用相同文件」。

**P1 冗余副本判定与回收（治存量）**：体检在既有 `orphan` 之外新增 `redundant`：
- 先按 `size` 分桶，桶内算 SHA-256 分组；
- 同一哈希分组内文件数 > 1 且**组内存在被引用的文件** → 组内 `ref_count == 0` 的成员标 `redundant = true`（可回收），`ref_count > 0` 的成员保持「在用」；
- `orphan` 判定**保持原样**（仍要求无 `FileOwner`），因为表格 image / attachment 字段的引用不进正文扫描，去掉这条会误删表格附件；
- 回收端点行为不变（`dry_run=false` 才删），但把 `redundant` 一并纳入删除集，并在删除后同步 `forget_owner`（此前只 unlink 文件，会留下悬空归属记录）。

**P2 可见性（前端）**：附件页「体检」后展示 `冗余副本 N 个（X 字节）`，状态列区分「孤儿 / 冗余副本 / 引用 N / 未体检」，回收确认文案合并两类；上传去重命中时给一条 `info` 提示。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「替换为同一个文件后…多个同样的版本」 | `POST /{wid}/files` 上传时按内容 SHA-256 去重：命中同工作区已有文件则复用该 `file_key`，**不写新文件**、不新增 `FileOwner` | `plugins/files/services.py`、`plugins/tables/routers/files.py` | 接口层：同内容上传两次返回同一 `file_key`，目录内只有 1 个文件 |
| C2 | （去重不伤边界） | 只比对同 `size` 的候选；候选数 > 50 时跳过去重；空文件不参与去重（0 字节无区分度） | 同上 | 单测：不同内容同 size 不复用；候选超阈值走新建路径；空文件不合并 |
| C3 | 「未发现孤儿引用」 | 体检新增 `redundant` 字段：同 `size` + 同 SHA-256 的分组内，若存在被引用的成员，其余 `ref_count == 0` 的成员标 `redundant=true` | `plugins/documents/services/attachments.py` | 单测：3 份同内容、1 份被引用 → 另 2 份 `redundant`；无被引用时不标 |
| C4 | （不误删） | `orphan` 判定**不变**（仍要求无 `FileOwner` 且超 24h 保护期），确保表格 `image` / `attachment` 字段引用的附件不会被当孤儿回收 | 同上 | 单测：有 FileOwner 但无正文引用的文件仍 `orphan=false`（既有行为不变） |
| C5 | （可回收） | `purge` 的删除集 = `orphan` ∪ `redundant`，返回 `removed_files` / `removed_bytes` 口径不变，新增 `removed_redundant` 计数；删除后 `forget_owner` 清理归属记录 | 同上 | 单测：冗余副本被删、被引用的那一份保留；删除后 `FileOwner` 不再残留 |
| C6 | （可见） | 附件页体检结果展示冗余副本数量与字节数；状态列区分「孤儿 / 冗余副本 / 引用 N / 未体检」；回收确认文案合并两类；上传去重命中提示「已复用相同文件」 | `frontend/src/pages/documents/DocumentAttachmentsPage.tsx`、`api/documents.ts` | 前端单测：扫描响应含 redundant 时渲染对应 Tag 与计数 |
| C7 | （可见性安全） | 去重复用 key 时不改变既有 `FileOwner` 的 `document_id` / 权限判定；不新增任何跨工作区复用（查找范围限定本工作区目录） | `plugins/files/services.py` | 单测：跨工作区内容相同不复用 |
| C8 | （零迁移） | 不新增表 / 列 / 迁移；哈希现算（按 size 分桶缩小候选），不落库 | — | `make test` 无新迁移；旧库可直接运行 |
| C9 | （测试与文档） | 同轮补接口层 + 判定层单测与前端单测；更新 `CHANGELOG.md`；`CONTEXT.md` 补「附件内容去重 / 冗余副本」术语 | `tests/`、`frontend/src/**/*.test.tsx`、`CHANGELOG.md`、`CONTEXT.md` | `make flow`、`make check-frontend` |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面（候选）

| # | 受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 上传生成 key 与写盘 | `src/cndb/plugins/tables/routers/files.py:296-320` | C1/C2 |
| 2 | 文件归属记录 | `src/cndb/plugins/files/services.py:29-53` | C1/C5/C7 |
| 3 | 体检孤儿判定 | `src/cndb/plugins/documents/services/attachments.py:88-140` | C3/C4 |
| 4 | 孤儿回收 | `src/cndb/plugins/documents/services/attachments.py:143-166` | C5 |
| 5 | 附件页 | `frontend/src/pages/documents/DocumentAttachmentsPage.tsx` | C6 |
| 6 | 表格 image / attachment 字段引用（不误删保护） | `src/cndb/plugins/tables/field_types/files.py` | C4 |

## 不做

- 不引入内容寻址存储（`file_key` 仍保持 uuid 语义，仅「复用已有 key」）；
- 不做后台定时去重任务（由体检 + 回收按需触发）；
- 不改 `FileOwner` 表结构（不引入多归属 / 引用计数列）；
- 不处理「正文引用被删除但文件仍有 FileOwner」的历史文件自动回收（需 `owner_keys` 保护，否则误删表格附件）。

## 落地结果（2026-12-01）

- **C1/C2/C7**：`plugins/files/services.py` 新增 `sha256_of_file` / `find_duplicate_key`（按 `size` 分桶 → 现算哈希比对 → 命中复用 key）；`POST /{wid}/files` 在上传前查重，命中直接返回既有 key（`deduped: true`），不写盘、不新增 `FileOwner`、不累加配额；候选超 `CONTENT_DEDUP_MAX_CANDIDATES = 50` 或 0 字节时跳过去重；查找范围限定本工作区目录。
- **C3/C4**：`scan_workspace_attachments` 增加 `redundant` 字段与 `redundant_count` / `redundant_bytes`；按 `size` 桶算 SHA-256 分组，组内存在被引用成员时其余 `ref_count == 0` 的标冗余；`orphan` 判定保持原样（不动 `owner_keys` 保护）。
- **C5**：`purge_orphan_attachments` 删除集改为 `orphan ∪ redundant`，新增 `removed_redundant` 计数，删除后 `forget_owner` 清理归属。
- **C6**：附件页状态列区分「孤儿 / 冗余副本 / 引用 N / 未体检」，头部与确认文案合并两类计数，上传去重命中提示「已复用相同文件」。
- **C8/C9**：零迁移、零新依赖；补 `tests/test_document_attachments.py`（去重 / 冗余判定 / 回收 / 不误删表格附件 / 跨工作区不复用）与前端用例；`CONTEXT.md` 补术语。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 需求方已确认范围（2026-12-01「针对此情况优化」）
- [x] 实现后回填「落地结果」并跑通 `make flow` + `make check-frontend`
