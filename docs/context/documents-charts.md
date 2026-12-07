# 术语分片：documents-charts

> 本文件由 `make context-split` 从 [CONTEXT.md](../../CONTEXT.md) 生成，**勿手改**；术语的唯一来源仍是 CONTEXT.md（AGENTS §1 单一来源）。
> 全量术语表见 [CONTEXT.md](../../CONTEXT.md)；域划分见 [README.md](README.md)。

共 5 条。表格列与 CONTEXT.md 一致（Term / Meaning / Notes）。

| Term | Meaning | Notes |
|---|---|---|
| 图表行结构与样式开关（row_kind / style_fields） | 模板对数据行形态与可调样式的声明：`row_kind` 取 `dual-axis`（label+value+growth）/ `series`（label+values[]）/ `value`（label+value）/ `xy`（x+y），归一与校验按其分派；`style_fields` 声明布尔样式开关（如 `donut` / `stacked`），默认值在 `default_config.style`，非布尔脏值回退默认 | 见需求卡片 0070；设计器按行结构生成对应编辑器与导入解析（粘贴 TSV/CSV 整表替换，容忍千分位 / 百分号 / 全角逗号），样式开关以 Checkbox 呈现、300ms 防抖实时预览；`GET /charts/templates` 载荷带两字段，旧消费方不受影响 |
| 联动单元格（Linked Cell） | 图表设计器双轴数据表中「显示值由配对单元格推算得出」的单元格：两种来源（次值留空且可推算的默认联动态、联动重算登记的 `affected` 集合），非编辑态显示 `数值(计算)` + 底色高亮，点击进入编辑仅显示纯数值 | 见 ADR 0056 / 原 0059；联动态是纯显示态不入库（留空次值仍存 `null`），显示值与渲染端 `growth_at` 同公式同舍入；未改动失焦保持联动态，实际改动才转显式值并触发配对单元格联动 |
| 图表实例（Chart Instance） | 用户基于某模板的定制产物：`documents_chart` 行（workspace 级），存 `template_key + config`，不存渲染结果；正文以独占段落占位符 `{{chart:<id>}}` 引用 | 见 ADR 0048；预览与导出同源（后端唯一渲染器：共享图元层 → SVG / PNG 双写端）；失效引用降级占位文字；游客分享页免登录可见（token 命名空间内仅渲染该文档正文引用的图表）；ADR 0052（Proposed）落地后实例改为「图表素材库」，正文改引用内嵌块 |
| 引用宽度（Reference Width） | 文档正文图表 / 数据表引用的显示宽度参数：`{{chart:<id>\|width=N}}`、`{{table:<id>\|…\|width=N}}`，`N` 为 25–100 整数，缺省 / 非法 / 越界按 75；按引用出现位置独立，随正文分发 | 见 ADR 0051；Web 预览、游客分享、DOCX / PDF 导出均按正文可用宽度的 N% 呈现，Markdown 导出不改写语法；不落库、无迁移；ADR 0052（Proposed）落地后图表宽度移入内嵌块，表引用保持本口径 |
| 图表内嵌块（Inline Chart Block） | 文档正文中以 ```` ```chart ```` 围栏（独占段落）承载的图表定义：JSON 含 `version` / `template` / `title` / `width` / `config`（迁移期另有 `legacy_id`）；正文自包含，渲染不再按 ID 查实例行 | 见 ADR 0052（Proposed）；单块 ≤32KB、单篇 ≤50 块；坏块降级为可见占位；Markdown 导出保留块并追加按内容指纹命名的静态 SVG；`documents_chart` 保留为可复用素材库，插入即复制定义 |
