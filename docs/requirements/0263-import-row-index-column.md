# 需求卡片：导入数据表时避免与「序号」字段重复显示

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片（H26）。

- 编号：0263
- 来源 / 提出人：用户（会话 2026-06-12）
- 日期：2026-06-12
- 关联 ADR：无（S1：无数据/权限/对外契约变化；判定口径与展示口径在代码注释与本卡片维护）
- 相关先例：ADR 0018（`transfer/header_detect.py` 单一判定入口 + 预览可纠正）、ADR 0186 I1/I2（正文自带序号则模板编号让位）

## 需求原句（逐字）

> 导入数据表，如果已有序号字段，则避免重复显示该列，请给出建议

> 数据表，导入时如果已有序号字段，则避免重复显示该列，请给出建议

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「导入数据表」 | 行号列判定收敛为单一入口 `detect_row_index_columns(headers, rows)`；新建表导入与已有表导入都必须复用它，禁止各自实现启发式 | `tables/services/transfer/row_index_column.py` | 单测：两条链路对同一文件给出同一判定结果 |
| C2 | 「如果已有序号字段」 | 判定必须 **名称 + 值序列** 双条件：名称命中白名单（序号 / 行号 / 序 / No. / No / # / 编号）**且** 值是从 1 起、步长 1、无重复的整数序列（≥3 行、非空率 ≥0.9）才标记；名称命中但值不连续 → 不标记；名称未命中而值恰好 1..N → 只提示不默认跳过（`confidence` ≤0.6） | 同 C1 | 单测矩阵：连续 / 断号 / A01 式 / 字符串数字 / 仅表头 / 仅 2 行 / 空值多 |
| C3 | 「避免重复显示该列」（新建表链路） | `POST /import-file/analyze` 返回 `row_index_columns`；`POST /import-file` 新增可选 `skip_columns`（JSON 数组）：被跳过的列不建字段、也不写入行数据；预览与落库同口径 | `routers/import_csv.py`、`transfer/table_create.py` | 接口测试：传 `skip_columns=["序号"]` 后表中无该字段、行数据无该键 |
| C4 | 「避免重复显示该列」（已有表链路） | `Importer.analyze` 报告新增 `row_index_columns`；前端把这个清单**预置到 `dropped_columns`**（新建字段勾选默认取消），用户可勾回 —— 复用既有「丢弃未知列」通道，不新增写路径 | `importing/importer.py`、`frontend/src/pages/import-export/ImportExportDialog/ImportPanel.tsx` | 前端单测：报告含 `row_index_columns` 时该列默认未勾选、且出现在丢弃列表 |
| C5 | 「避免重复显示该列」 | 预览层提示可撤销：新建表预览显示「检测到 N 列疑似行号，导入时默认跳过」+「仍然导入该列」开关；勾回后 `skip_columns` 不含它 | `frontend/src/pages/import-export/FileImportPreview.tsx` | 前端单测：开关默认关闭且提交 payload 正确 |
| C6 | 「避免重复显示该列」（显示层兜底） | 表格视图合成序号列支持 `auto` / `always` / `never`；`auto`（默认）= 存在可见字段名命中同一白名单时不渲染合成列；字段是否命中由共享名单判定，不在视图代码里另写正则 | `frontend/src/pages/grid/cells/rowIndexColumn.ts`、`buildColumns.tsx`、`GridPage.tsx` | 前端单测：三态各渲染结果；命名字段被隐藏（视图隐藏 / 全局隐藏）时合成列回来 |
| C7 | （C6 派生：可控） | 视图设置「字段显示」页签新增「序号列」开关，落 `view_options.row_index_mode`（`auto` 缺省即不写键）；只在 grid 视图生效 | `frontend/src/pages/grid/view-config/viewTabItems.tsx` | 前端单测：切换后 `row_index_mode` 写入 / 删除 |
| C8 | （可维护性） | 行号列名称白名单的后端副本是唯一真相源（`ROW_INDEX_NAMES`）；前端副本必须与之一致，由测试解析两侧源码断言一致 | 两侧模块 + 测试 | 单测：名单逐项相等；任一侧改动未同步即红 |
| C9 | （边界） | 导出不加合成序号列（现状即如此，不改导出）；已有数据表里已存在的「序号」字段**不自动删除**，只在显示层让位；自动编号字段（`auto_increment`）不参与**导入判定**（导入值会被系统编号覆盖，判定只看文件列名与值序列），但它的字段名照常参与显示层判定（它本身就是行号，合成列让位是对的） | `transfer/exporting.py`（不改）、`transfer/row_index_column.py`、`buildColumns.tsx` | 单测：判定只看文件列；导出列集合不变 |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面

| # | 受影响能力 | 位置 | 备注 |
|---|---|---|---|
| 1 | 合成序号列 | `frontend/src/pages/grid/cells/buildColumns.tsx:343`、`GridPage.tsx:1199` | `showRowIndex: true` 硬编码 |
| 2 | 新建表导入 | `src/cndb/plugins/tables/services/transfer/table_create.py:654` | 无「不导入某列」入口 |
| 3 | 已有表导入 | `importing/importer.py:172` `analyze` / `bulk_import.py` `dropped_columns` | 丢弃通道已存在，缺判定与默认值 |
| 4 | 表头识别范式 | `transfer/header_detect.py` | 判定模块的写法与 `to_dict` 形状对齐 |
| 5 | 标识字段名称启发式 | `analytics/services/recommend.py:63` | 名称白名单与之同源，避免「编号」被当业务编号误跳过 |

## 未决问题

- [x] ① 默认跳过还是默认保留？→ 双条件命中（名称 + 严格连续序列）默认跳过，可一键勾回；单条件命中只提示（宁少跳不误杀）。
- [x] ② 显示层按字段名判定会不会误杀业务「序号」？→ 允许误杀的方向是「少显示一个合成行号」，代价最小；`row_index_mode=always` 可恢复。
- [x] ③ 是否需要持久化「该字段是行号列」标记？→ **不做**：需要新列/迁移，收益低于双条件判定 + 视图开关。
- [x] ④ `buildColumns` 的 `showRowIndex` 缺省值？→ 缺省 `never`（保持既有调用方行为不变）；grid 视图显式传 `row_index_mode`，其缺省为 `auto`。
