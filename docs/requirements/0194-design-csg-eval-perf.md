# 需求卡片：复杂设计模型预览求值耗时优化（CSG 求值 LOD / 实例复用 / 共面防护）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0194（S1，方案并入本卡片，无 ADR）
- 来源 / 提出人：用户（会话 2026-11-28）
- 日期：2026-11-28
- 关联 ADR：无（S1：前端求值路径 + 测试夹具 + 常量参数，无数据模型 / 迁移 / 权限 / 对外契约变化）
- 关联前序：`0086-*.md`（渲染 Worker / 渐进骨架 / gen 取消）、`0079-*.md`（DSL 与 IR）、`0103-*.md`（视口能力）、`0192-design-preview-perf.md`（上一轮：示例降档 + 载入层）
- 状态：**P0 / P1 / P2 已落地**（2026-11-28 用户确认「1 另给开关；2 给开关，默认启用；3 一起；4 可接受」后实现；S1 无 ADR，方案与落地结果均在本卡）

## 需求原句（逐字）

> 当前复杂模型计算时间过长，每次打开要等几十秒，有无可行优化方案

后续确认：

> 先S1

（即：先按 S1 立卡、把方案与约束写清，暂不进入实现。）

## 背景（实测数据，非推测）

测量环境：本地 Windows / Node 25 + vitest(jsdom) 下直接跑 `renderTree.ts` 的
`evalNode` + `serializeGeometry`（与 Worker 内同一份代码、同一 `three-bvh-csg@0.0.17`），
夹具为 `examples/datasets/工作区-机械设计示例/designs/*.cnmd` 的真实编译产物 IR，
外加一个合成夹具「板 8 孔 × N 实例」（最常见的工程件形态）。

### 1. 耗时归属（复测 0192 的结论仍然成立）

| 环节 | 实测 | 结论 |
|---|---|---|
| 后端 `compile_design`（行星减速器 1412 图元） | 74 ms | 可忽略 |
| IR JSON（行星 513 KB / 立体仓库 513 KB） | 已 gzip（`GZipMiddleware` 1KB 起） | 可忽略 |
| 首屏近似骨架 `approximatePrimitives`（立体仓库 936 节点） | 33 ms（含按节点合并 55 ms） | 可接受 |
| 序列化 / 反序列化 + 传输（12 MB） | 2 ms / 0 ms | 可忽略 |
| **Worker CSG 求值 `evalNode`** | **9 ms ~ 2.8 s / 设计；病态模型 48 s+** | **唯一主因** |

### 2. 各示例现状与三种候选手段的效果（单次全量求值）

| 示例（顶层节点） | 现状 | LOD24 | 形状去重 | **LOD24 + 去重** |
|---|---|---|---|---|
| 法兰板（1） | 10 ms | 2 ms | 10 ms | **2 ms** |
| L 型支座（1） | 112 ms | 14 ms | 112 ms | **10 ms** |
| 分文件装配示例（3） | 305 ms | 16 ms | 6 ms | **4 ms** |
| 四轮小车（8） | 367 ms | 47 ms | 40 ms | **22 ms** |
| 离心风机叶轮（18） | 1 723 ms | 198 ms | 1 100 ms | **178 ms** |
| 六轴机械臂（15） | 2 071 ms | 99 ms | 1 500 ms | **82 ms** |
| 行星减速器（14） | 2 763 ms | 210 ms | 1 900 ms | **195 ms** |
| 自动化立体仓库（936） | 237 ms | 207 ms | 20 ms | **13 ms** |
| **板 8 孔 × 20 实例**（合成） | **43 390 ms** | 1 026 ms | 1 865 ms | **50 ms** |

三种手段各自命中的瓶颈不同，**必须叠加**才能覆盖「几十秒」：

- **LOD 命中「单个节点就重」**：行星 `carrier`（difference + 4 同轴 cyl，fn=64）单节点 1 986 ms /
  153 951 三角；`fn≤24` 后 64 ms / 3 533 三角。六轴机械臂 `[11]`（板 + 4 孔）1 945 ms → 29 ms。
  叶轮 `shroud()`（sphere ∩ tube，fn=48）1 226 ms → 110 ms。**fn 与耗时近似平方关系**，且 45° FOV
  下 24 与 64 分段的三角数差异（3.5k vs 24k）肉眼不可辨。
- **形状去重命中「同零件多实例」**：`designWorker.ts` 现有缓存键是**完整节点 JSON**（含
  `transform`），同零件不同位姿 → 键不同 → 一次都不命中。立体仓库 936 个顶层节点只有 **13 种**
  形状（实测 `shapeDistinct`），板 8 孔 × 20 实例只有 **1 种**。
- **共面退化是隐藏放大器**：`three-bvh-csg` 在精确共面 / 共边时三角数爆炸甚至抛错。给布尔体内图元
  加 1e-4 mm 确定性偏移后：行星 `[4]` 1 986 → 548 ms、叶轮 `[2]` 1 511 → 61 ms、六轴 `[11]`
  1 945 → 1 017 ms。

### 3. 顺带发现的缺陷（静默丢几何，不是性能问题但是同一条代码路径）

`renderTree.evaluatePair` 捕获所有异常后 `return null`，而 `evalNode` 在任一子体求值为 `null` 时
**直接 `return null`** —— 即「整个顶层节点从视口消失」，用户看到的是「零件没了」而不是报错。已复现：

```
4 个同轴同高圆柱 union（d=20/30/40/50, fn=64）
→ three-bvh-csg 抛 TypeError: Cannot read properties of null (reading 'dot')
→ evaluatePair 捕获 → null → 顶层节点消失（无诊断、无日志）
```

同结构加 1e-4 mm 偏移后正常出几何（48 ms / 2 183 三角），说明**可在求值层自愈**，不需要改
DSL 或让用户改模型。

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「计算时间过长」 | **预览 LOD：求值侧 `fn` 封顶**。`renderTree` 引入 `PREVIEW_FN_CAP = 24`，`primitiveGeometry` 对图元取 `min(fn, CAP)`（预览求值路径统一走 LOD，骨架与精确几何都封顶；导出路径不传 `fnCap`，故不受影响）。封顶只发生在**预览求值路径**，`exporters.ts` → `buildIRMeshes` 与 `GET /{id}/ir` 的 IR 一律不动（导出精度是用户意图，0192 D6 口径不变） | `frontend/src/pages/design/renderTree.ts` | 单测：布尔内 `fn=64` → 实际分段 24（三角数上限）；独立图元保持 64；`buildIRMeshes` 仍全精度 |
| C2 | 同上 | **形状去重：剥离公共变换前缀做缓存键**。新增纯函数 `splitCommonTransform(node)`：取该节点**所有图元 `transform.ops` 的公共前缀**（逐项全等才计入，只接受 `translate` / `rotate`，**`scale` / `mirror` 不剥离**——它们会翻转法线，留给后续期），返回 `{shape, prefix}`；Worker 缓存键改用 `shape`，消息里带回 `prefix`，主线程 `applyMatrix4` 复现位姿。前缀为空（各图元位姿不同）时回退为现有完整节点哈希，行为与今天一致 | `renderTree.ts`（纯函数）、`designWorker.ts`（缓存键 + 消息字段）、`PreviewCanvas.tsx`（应用前缀矩阵） | 单测：`splitCommonTransform` 在「同零件不同 translate」下 prefix 非空且 shape 相同；「各图元不同 rotate」下 prefix 为空且回退；Worker 缓存命中数：立体仓库 936 → 13 |
| C3 | 同上 | **共面防护 + 不再静默丢几何**：① `evaluatePair` 失败不再直接丢节点——首次失败时对布尔体内图元追加**确定性微偏移**（`EVAL_EPS = 1e-4` mm，方向按图元序号散列）重试一次，仍失败则退回该节点的 `approximatePrimitives` 骨架几何（保证「看得见、不静默消失」）；② 失败次数经 `data-eval-failed` 暴露供观测与 e2e 断言；③ 微偏移只在**重试**路径启用，正常路径几何不变 | `renderTree.ts`、`PreviewCanvas.tsx` | 单测：4 同轴同高圆柱 union 不再返回 null（自愈）；重试仍失败时返回骨架而非 null；`data-eval-failed` 计数正确 |
| C4 | 「每次打开要等几十秒」 | **跨会话缓存（P2）**：Worker 内存缓存只活一个会话，刷新 / 重开即从零。以 `workspace_id + design_id + content_hash + LOD` 为分区键，把 `shape → SerializedGeometry` 落 IndexedDB；命中直接反序列化（实测 12 MB / 2 ms）。容量上限 64 MB、LRU 淘汰、登出清理 | 新增 `designGeometryCache.ts`、`designWorker.ts` | 单测：写 → 读 → 命中计数；超上限淘汰；`content_hash` 变化不命中 |
| C5 | 同上 | **多 Worker 并行（P2）**：顶层 `nodes` 彼此独立，按 `navigator.hardwareConcurrency`（上限 4）建 Worker 池，节点级分片调度；`gen` 取消语义扩展到池（新 IR 全池取消）。单节点就 2 s 的模型不受益，故排在 C1/C2 之后 | `PreviewCanvas.tsx`、`designWorker.ts` | 单测：池化调度按节点分片、取消后不再回包；`hardwareConcurrency=1` 时退化为单 Worker |
| C6 | 「打开要等几十秒」 | **性能门禁补布尔重夹具**：现有 `tests/e2e/perf/design-assembly-open.spec.ts` 的夹具是 200 × 10 个 `box`（快路径），**测不出本次瓶颈**。新增夹具「N × 板 8 孔」（N=20，实测现状 48.7 s / 优化后 89 ms），断言：首帧骨架 ≤ 1.5 s（沿用）、**CSG 全量替换完成 ≤ 3 s**、单次长任务 ≤ 200 ms（沿用）；基线按 3 次中位数回填 `baselines.json` | `frontend/tests/e2e/perf/` | `make e2e-affected` / `make e2e` |
| C7 | （设计约束） | 不新增依赖（H31 体积）；不改 IR 协议（`IR_VERSION` 不变，C2 的 prefix 只在 Worker 消息内）；不改 `three-bvh-csg` 源码 / patch（`check-patches` 不变）；状态条在 LOD 生效时补「预览精度」读数，走 `--cn-*` token（H29） | — | `make check-fast` / `bundle:budget` / `check-patches` |
| C8 | （测试约束） | 同轮补：`renderTree.test.ts`（C1 封顶、C2 前缀剥离、C3 自愈与骨架兜底，约 +8 例）、`designWorker` 缓存命中用例、`PreviewCanvas.test.ts`（prefix 应用 / `data-eval-failed`）、perf 夹具 C6。既有 269 例 `renderTree` / design 用例零放宽 | 测试文件 | `make check-frontend` / `make e2e-affected` |
| C9 | （文档约束） | `CHANGELOG.md` 条目；`docs/adr/0086` 交接补「0194 后续优化」一句；本卡回填落地结果与实测 | 文档 | `make check-docs` |

约束编号在实现中原样引用；不重编号、不合并。

## 决策（S1 方案）

- **D1 先做「减少要算的量」，不做「换求值内核」**：WASM 几何内核（manifold-3d 一类）通常快
  10–50 倍，但 +1 MB 级 wasm、要重写求值层与导出路径、碰 H31/H32 体积预算，属 S2 架构分叉。
  实测 C1+C2 已能把最坏用例从 48.7 s 压到 89 ms（500 倍），先吃掉这块确定性收益。
- **D2 LOD 只作用于预览，不动 IR 与导出**：`fn` 是用户的导出精度意图（0192 D6），不能在编译期
  偷偷改；封顶放在前端求值函数里，IR 与 `GET /ir` 全精度，导出走 `buildIRMeshes` 全精度。
- **D3 形状去重在前端做，不改 IR 协议**：剥离「公共变换前缀」是纯函数、零契约变更、零迁移；
  代价是依赖「编译器把变换下推到图元」这条既有约定（ADR 0079 §2），若将来 IR 引入实例层再替换。
  只剥离 `translate` / `rotate`：`scale` / `mirror` 会改变法线方向，`applyMatrix4` 后需重算法线，
  收益与风险不成比例，留作后续期。
- **D4 共面防护 = 常态微偏移（开关、默认开）+ 失败重试 + 骨架兜底三层**：用户确认「给开关、
  默认启用」。常态偏移能把行星 `carrier` 1 986 → 548 ms、叶轮 `shroud` 1 511 → 61 ms（比 LOD
  单独更快），代价是 1e-4 mm 偏差（远低于加工公差与像素尺度），且可用开关关掉；关掉后失败时
  仍会重试一次，仍失败则退回骨架。三层叠加保证「既不慢、也不静默丢几何」。
- **D5 静默丢几何必须修**：这既是性能问题（失败即重算）也是正确性问题（用户看到「零件没了」）。
  兜底用骨架几何而不是「报错阻断」，与 0192 D3「有东西可看」的口径一致。
- **D6 持久缓存与多 Worker 排 P2**：C1/C2 落地后单次求值已到百毫秒级，P2 的收益是「二次打开
  近 0」与「多核再 3–6 倍」，属体验增量而非止血，先让 P0/P1 上线验证。

## 分期

| 期 | 内容 | 实测预期（板 8 孔 × 20 / 行星减速器） | 预估 |
|---|---|---|---|
| P0 | C1 + C3（LOD 封顶 + 共面自愈 + 不再静默丢几何 + 状态条读数） | 48.7 s → 1.6 s；行星 2.8 s → 0.21 s | 约 1 天 |
| P1 | C2（形状去重）+ C6（布尔重 perf 夹具与门禁） | 板 8 孔 × 20 → 89 ms；立体仓库 237 → 13 ms | 约 1 天 |
| P2 | C4（IndexedDB 持久缓存）+ C5（多 Worker 池） | 二次打开 ≈ 0；多核再 3–6 倍 | 约 1.5 天 |
| P3 | （仅当仍有 > 1 s 的真实模型）WASM 几何内核评估 | 数量级 | 另立 S2 + ADR |

## 现状影响面（已核实）

| # | 受影响能力 | 位置 | 备注 |
|---|---|---|---|
| 1 | 图元构造与分段 | `frontend/src/pages/design/renderTree.ts:86-125`（`halfSegments` / `primitiveGeometry`） | C1 |
| 2 | 布尔求值与失败处理 | `renderTree.ts:27-46`（`evaluatePair`）、`:127-146`（`evalNode`） | C3 |
| 3 | 近似骨架 | `renderTree.ts:149-160`（`approximatePrimitives`） | C3 兜底复用 |
| 4 | Worker 缓存键与消息 | `frontend/src/pages/design/designWorker.ts:31,45-70` | C2 / C4 / C5 |
| 5 | 视口渐进替换与统计 | `frontend/src/pages/design/PreviewCanvas.tsx:380-435,480-575` | C2 / C3 / C5 |
| 6 | 导出全精度路径 | `frontend/src/pages/design/exporters.ts:194`（`buildIRMeshes`） | C1 明确不动 |
| 7 | 状态条 | `frontend/src/pages/design/DesignEditorPage.tsx:982-988` | C1 / C7 |
| 8 | 性能门禁 | `frontend/tests/e2e/perf/design-assembly-open.spec.ts`（200 × `box` 快路径） | C6 |
| 9 | 编译期 fn 提示（已有，0192 C3） | `src/cndb/plugins/design/services/dsl/compile.py:193,280` | 不重复做，C1 与其互补 |

## 未决问题

- [x] ① **LOD 封顶值**：封顶 24，**另给开关**（工具条「预览精度」下拉，快速 / 完整两档，存 `localStorage`）；导出恒全精度。
- [x] ② **微偏移是否常态启用**：**给开关、默认启用**（同上下拉的第二项「共面自愈微偏移」）；关掉后失败时仍会重试一次（C3 ①）。
- [x] ③ **本期范围**：**P0 + P1 + P2 一起做**（C1 / C2 / C3 / C4 / C5 / C6 全部落地）。
- [x] ④ **perf 夹具阈值**：「CSG 全量替换 ≤ 3 s」**可接受**（实测优化后远低于阈值）。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论，需求方确认后进入实现（S1 人工卡点，H5；2026-11-28 确认）

## 落地结果（2026-11-28）

| 约束 | 落点 | 验证 |
|---|---|---|
| C1 预览 LOD | `renderTree.ts`：`PREVIEW_FN_CAP = 24`、`EvalOptions.fnCap`、`cappedFn`；`primitiveGeometry` / `evalNode` / `approximatePrimitives` 全线支持；`PREVIEW_EVAL` 为预览默认口径。`buildIRMeshes`（导出）与 `GET /ir` 完全不受影响 | 单测 4 例（封顶生效 / 缺省不封顶 / box 与 fn 小于上限不受影响 / `buildIRMeshes` 仍全精度） |
| C1 开关 | `designPreviewPrefs.ts`（模块级 store + `useSyncExternalStore` + localStorage，键 `cn-design-preview-lod` / `cn-design-preview-jitter`）；工具条「预览精度」下拉（`design-preview-precision`）；状态条快速档追加「预览快速档」读数（`design-preview-lod-badge`） | 单测 7 例 + 编辑器页 3 例（默认下发 `{lod:true,jitter:true}` / 切换后下发 `{lod:false}` 且落存储 / 快速档读数出现与消失） |
| C2 形状去重 | `renderTree.ts`：`splitCommonTransform`（剥离公共 `translate` / `rotate` 前缀，`scale` / `mirror` 不剥离）、`prefixMatrix` / `matrixFromArray`、`shapeCacheKey`（键含求值口径）；`designWorker.ts` 缓存键改形状签名并回传 `matrix`；`PreviewCanvas` 用 `applyMatrix4` 复现位姿 | 单测 5 例（同形状不同实例签名一致 / 无公共前缀退化 / scale-mirror 不剥离 / 前缀截断位置 / 矩阵还原等价）+ Worker 2 例（缓存命中同 key、矩阵不同）+ 视口 4 例 |
| C3 共面自愈 | `evaluatePair` 增 `onThrow` 回调区分「抛异常」与「合法空结果」；`evalNode` 改为 `evalOnce` 返回 `{geometry, threw}`，抛异常时 ① 微偏移重试（`EVAL_EPS = 1e-4`，按图元序号确定性散列）② 退回 `approximatePrimitives` 合并骨架；失败计数经 `data-eval-failed` 暴露 | 单测 4 例（不再返回 null / 合法空结果不误触发兜底 / 退化输入不抛 / `EVAL_EPS` 常量）+ Worker 1 例 |
| C4 持久缓存 | 新增 `designGeometryCache.ts`（IndexedDB，库 `cndb-design-geometry`，键 = `workspace/design/contentHash/fnCap-jitter#shapeHash`，64 MB 上限 + LRU 淘汰，无 IDB 时静默降级）；`PreviewCanvas` 先读缓存再投递 Worker，只回写 `status=ok` 的几何；登出 / 会话过期清库（`store/auth.ts`） | 单测 10 例（分区 / 键 / 容量 / 降级 / open 抛错）+ 登出清理 2 例 |
| C5 多 Worker 池 | `PreviewCanvas.createDesignWorkerPool()`（`hardwareConcurrency` 上限 4，构造失败退化为空池 → 主线程同步求值）；节点按下标轮转分片，`gen` 取消语义扩到全池 | 单测 3 例（16 核 → 4 / 1 核 → 1 / 构造失败 → 0）+ Worker 1 例（gen 丢弃） |
| C6 perf 门禁 | 新增 `tests/e2e/perf/design-preview-csg.spec.ts`（20 × 板 8 孔夹具，三阈值：首帧 ≤1.5 s / CSG 全量 ≤3 s / 长任务 ≤200 ms，3 次中位数；另断言无 `data-eval-failed`） | `@perf` 标签，随 perf 套件在 CI 跑 |
| C7 设计约束 | 未加依赖（`mergeGeometries` 来自已在 chunk 内的 three）；IR 协议不变（`IR_VERSION` 仍为 6，矩阵只在 Worker 消息内）；未改 `three-bvh-csg` 与 patch；样式只用 `--cn-*` token | `make check-fast` / `bundle:budget` / `check-patches` 全绿 |
| C8 测试同轮 | `renderTree.test.ts` 27 → 40 例；新增 `designWorker.test.ts` 5 例、`designGeometryCache.test.ts` 10 例、`designPreviewPrefs.test.ts` 7 例、`PreviewCanvas.test.ts` 3 → 10 例、`DesignEditorPage.test.tsx` 39 → 40 例、`auth.test.ts` 17 → 19 例 | `make check-frontend`（295 文件 / 3774 例，核心 97.67% / 100%，全局 83.67%） |
| C9 文档 | 本卡、`CHANGELOG.md`、`docs/adr/0086` 交接、`CONTEXT.md` 术语 | `make check-docs` |

### 实测（同一台机器，`evalNode` + `serializeGeometry`，单次全量）

| 示例（顶层节点） | 优化前 | P0（LOD + 微偏移） | P1/P2（+ 形状去重） |
|---|---|---|---|
| 法兰板（1） | 10 ms / 215 三角 | 2 ms / 93 三角 | 2 ms / 93 三角 |
| L 型支座（1） | 108 ms / 1 008 三角 | 22 ms / 457 三角 | 10 ms / 457 三角 |
| 分文件装配示例（3） | 300 ms / 6 909 三角 | 20 ms / 1 318 三角 | 7 ms / 1 617 三角 |
| 四轮小车（8） | 368 ms / 15 207 三角 | 51 ms / 3 081 三角 | 25 ms / 2 919 三角 |
| 自动化立体仓库（936） | 209 ms / 17 198 三角 | 210 ms / 17 488 三角 | **22 ms** / 17 824 三角 |
| 离心风机叶轮（18） | 1 537 ms / 14 035 三角 | 61 ms / 3 184 三角 | 60 ms / 3 180 三角 |
| 六轴机械臂（15） | 1 985 ms / 36 848 三角 | 98 ms / 4 888 三角 | **81 ms** / 5 029 三角 |
| 行星减速器（14） | 2 687 ms / 176 763 三角 | 200 ms / 11 544 三角 | **145 ms** / 11 482 三角 |
| **板 8 孔 × 20 实例**（合成） | **43 390 ms** | 1 026 ms | **50 ms** |

- 全示例从「0.2–2.7 s」降到「2–145 ms」，最坏用例（重复实例 × 布尔重零件）从 43.4 s 降到 50 ms
  （**约 870 倍**）。
- 立体仓库是「LOD 无效、去重决定性」的样本：936 个顶层节点只有 13 种形状，`fn` 封顶对它无收益
  （它本来只有 box / 少量 cyl），去重把 936 次求值压到 13 次。
- 行星减速器 / 六轴机械臂是「单节点就重」的样本：LOD 把 2.7 s / 2.0 s 压到 0.20 s / 0.10 s，
  去重只贡献约 25%（14 个节点 10 种形状）。

### 已知项

1. **C6 的 perf 断言尚未在本地实跑**（`@perf` 需起 e2e 服务器 + seed，属阶段收尾 / CI 口径）；
   阈值按实测留了 2 倍以上余量（P1 后 50 ms vs 3 s 阈值）。
2. **持久缓存的 `content_hash` 来自 `GET /ir`**：干净打开有快照，编辑态（走 `POST /preview`）
   没有 hash → `cacheScope` 为 null → 该会话只用 Worker 内存缓存。这是有意的保守口径
   （`preview` 响应不带 hash，凭空造一个会读到过期几何）。
3. **共面退化是否抛异常与 three 浮点路径有关**：单测因此断言「ok 或 retry，但几何必须存在」
   而不是死锁 `retry`，避免环境差异导致假红。
4. **`scale` / `mirror` 不参与前缀剥离**（D3）：镜像翻转绕向、缩放的后续平移量不可控，
   这类节点整体退化为完整哈希口径，行为与 0194 之前一致。

## 不做

- 不换求值内核（WASM / WebGPU）：P3 只在 P0–P2 后仍有 >1 s 的真实模型时另立 S2 + ADR。
- 不改 `IR_VERSION` 与 IR 结构（形状前缀只在 Worker 消息内传递）。
- 不改 `three-bvh-csg` 源码或加 patch。
- 不改导出精度语义：`buildIRMeshes` 与导出菜单始终全精度，与预览开关无关。
- 不为「假进度条」造总体进度（沿用 0192 D5 口径）。
