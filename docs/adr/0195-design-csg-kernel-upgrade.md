# ADR 0195: 设计几何求值内核升级（three-bvh-csg → manifold-3d WASM，单内核彻底替换）

Status: Implemented（2026-11-29 评审通过：单内核彻底替换；P0-P2 全部落地）
Date: 2026-11-28
Related: `frontend/src/pages/design/renderTree.ts`、`frontend/src/pages/design/designWorker.ts`、`frontend/src/pages/design/PreviewCanvas.tsx`、`frontend/src/pages/design/exporters.ts`、`frontend/src/pages/design/designPreviewPrefs.ts`、`frontend/scripts/bundle-budget.json`、`frontend/package.json`、`docs/adr/0079-design-3d-dsl-module.md`、`docs/adr/0086-design-file-library-assembly-constraints-and-open-performance.md`、`docs/requirements/0194-design-csg-eval-perf.md`
需求卡片: `docs/requirements/0195-design-csg-kernel-upgrade.md`（需求原文与约束编号的唯一副本）

## 口径（需求 → 设计落点）

需求原文：见需求卡片 §需求原句（逐字）；ADR 不复制第二份。卡片约束沿用 C1..C13。

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「进一步优化复杂零件计算能力」 | 布尔求值引擎由 `three-bvh-csg` 换成 `manifold-3d`（Apache-2.0，WASM）；DSL / 编译期 / IR 全部不变，替换只发生在**前端求值层**（D1） |
| C2 | 同上 | `PREVIEW_FN_CAP` 从「默认开」降级为「性能兜底开关、默认关」；0194 的 LOD 开关与读数保留（D3） |
| C3 | 同上 | `EVAL_EPS` 微偏移从「默认开」降级为「兜底、默认关」；「失败重试 + 骨架兜底」路径保留（D3） |
| C4 | 同上 | 形状去重（0194 C2）保留并前移，缓存键追加内核标识（D4） |
| C5 | 同上 | 新增 `designKernel/mesh.ts` 做 manifold mesh ↔ `SerializedGeometry` 双向转换，法线在前端算（D5） |
| C6 | 同上 | embind 对象生命周期与 Worker 内串行化（D6） |
| C7 | 同上 | wasm + glue 走 lazy chunk，`bundle-budget` 新增条目（D7） |
| C8 | 同上 | esbuild `target: chrome81` 转译 + wabt 反编译核实 wasm 特性集 + 运行时降级（D8） |
| C9 | 同上 | 单内核：`three-bvh-csg` 从依赖移除；wasm 不可用时降级为「骨架 + 提示」，不白屏（D9） |
| C10 | 同上 | 导出复用同一内核与转换，全精度（D5 / D10） |
| C11 | （许可） | 新增 `THIRD_PARTY_NOTICES.md`，不改第三方源码（D11） |
| C12 | （测试） | 见 §7 测试清单 |
| C13 | （文档） | 见 §8 分期与落地状态 |

决策结论只在「决策记录」写一次；本节不重复。

## Context

现状逐条核对（以代码与实测为准）。编号沿用卡片「现状影响面」。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 布尔求值全部经 `evaluatePair` → `three-bvh-csg` 的 `Evaluator`；失败返回 `null` | `frontend/src/pages/design/renderTree.ts:27-60` | 精度靠浮点容差，退化输入不可控 | 确认 C1 / C3 |
| 2 | 图元由 three 内置几何构造（`CylinderGeometry` 等），带 `fn` 分段与 `transform.ops` 下推 | 同上 `:150-200` | 换内核需把 three 几何转成 manifold mesh（顶点需按位置合并） | 确认 C1 / C5 |
| 3 | Worker 按形状签名缓存并回传 transferable 数组 | `frontend/src/pages/design/designWorker.ts` | 缓存键需追加内核标识 | 确认 C4 |
| 4 | 0194 引入 `PREVIEW_FN_CAP = 24` 与 `EVAL_EPS = 1e-4`，两者默认开 | `renderTree.ts`、`designPreviewPrefs.ts` | 换内核后两者都不再必要（见实测） | 确认 C2 / C3 |
| 5 | 导出走 `buildIRMeshes`（全精度 `evalNode`） | `frontend/src/pages/design/exporters.ts:194` | 导出大模型需等全精度求值（行星 2.7 s） | 确认 C5 / C10 |
| 6 | 主入口体积预算 220 160 B（gzip），已用 203 042 B | `frontend/scripts/bundle-budget.json` | 200 KB gzip 的 wasm 必须 lazy | 确认 C7 |
| 7 | 浏览器基线 Chrome 81（构建 target / 静态门禁 / 老内核冒烟共用） | `frontend/scripts/browser-baseline.mjs` | wasm 与 glue 都需在 81 上验证 | 确认 C8 |
| 8 | 项目许可 MIT；当前依赖 `three-bvh-csg`（MIT） | `pyproject.toml`、`LICENSE`、`frontend/package.json` | 新增 Apache-2.0 依赖需登记 | 新增 C11 |
| 9 | 实测：`manifold-3d@3.5.5` 全精度 fn=64 求值快于现状 LOD24+去重（除形状极少的样本），三角数降 13 倍，退化输入不再需要微偏移 | 本 ADR §Context 下方实测表 | 收益确定 | 确认 C1-C3 |
| 10 | 实测：`manifold.wasm` 542 KB / gzip 200 KB；glue 21 KB；esbuild chrome81 转译通过；wasm 无 v128 局部变量与 target_features 段 | 同上 | 体积与兼容性是主要风险 | 新增 C7 / C8 |

**核心缺陷（需求要补的）**：`three-bvh-csg` 是**浮点容差布尔**——精度靠 `EPS` 匹配而非拓扑，
因此（a）共面 / 共边时三角数爆炸或抛异常，（b）必须靠 LOD 才能快，（c）三角数虚高（行星单节点
153 951 三角做的是一个 1.2 万三角能表达的形体）。这不是调参能解决的，只能换内核。

设计目标（不变量）：

- **I1 IR 与 DSL 不变**：内核替换只发生在 `frontend/src/pages/design/` 的求值层；`IR_VERSION`、
  编译期预算、`GET /ir` 契约、备份格式逐条不变。
- **I2 几何等价**：同一 IR 在新内核下产出的包围盒与现状偏差 ≤ 1e-3 mm（预览是视觉呈现，
  不承诺与旧内核三角级一致）。
- **I3 不静默丢几何**：任何退化输入都必须产出「可看的几何」或「明确的空结果」，不得让节点
  从视口消失（沿用 0194 C3）。
- **I4 可降级**：wasm 不可用时**不白屏**——保留骨架画面 + `data-kernel-down` 标记提示「内核不可用」，DSL 编辑与保存不受影响（不再回退旧内核，见 D2）。
- **I5 体积不外溢**：wasm 与 glue 只在设计编辑器 chunk 内加载，主入口体积不增长。
- **I6 资源不泄漏**：embind 对象全部在 `finally` 释放；Worker 卸载销毁实例。

## Decision

### 1. 数据模型

无后端数据模型变更。前端新增一个**纯前端模块目录**：

```
frontend/src/pages/design/designKernel/
├── index.ts        # 内核选择与特性检测（唯一入口）
├── manifold.ts     # manifold-3d 适配（求值 + 网格转换）
├── threeBvh.ts     # 现有 three-bvh-csg 实现的薄封装（回退路径）
└── mesh.ts         # 几何往返：manifold Mesh ↔ SerializedGeometry（含法线计算）
```

`manifold-3d` 加入 `frontend/package.json` 的 `dependencies`（不是 devDependencies——它进产物）。

### 2. 判定算法（唯一入口）

```ts
// designKernel/index.ts
export type KernelId = 'manifold' | 'three-bvh-csg'

/** 内核选择唯一入口：显式配置 > 特性检测 > 默认 */
export function resolveKernelId(pref?: KernelId | 'auto'): KernelId

/** 求值接口（两内核同签名，调用方不感知实现） */
export interface GeometryKernel {
  readonly id: KernelId
  evalNode(node: DesignIRNode, options?: EvalOptions): Promise<SerializedGeometry | null>
  dispose(): void
}
```

- 判定顺序：`localStorage` 显式配置 → wasm 可用性（`WebAssembly` + 实例化成功）→ 默认 `manifold`。
- 所有求值路径（Worker、导出、无 Worker 回退）都必须经 `resolveKernelId()` 与 `GeometryKernel`，
  不得在别处直接 `import 'three-bvh-csg'`（门禁：单测断言只有 `threeBvh.ts` 引用它）。

### 3. API 变更清单

无后端 API 变更。前端 `renderTree.ts` 的公开面收缩：

| 导出 | 变更 |
|---|---|
| `evaluatePair` | 保留（旧内核路径内部使用），不再被 Worker 直接调用 |
| `evalNode` | 保留为**同步旧内核实现**，新内核路径走 `GeometryKernel.evalNode`（异步） |
| `PREVIEW_FN_CAP` / `EVAL_EPS` | 语义降级为兜底常量（默认不启用，见 D3） |
| `shapeCacheKey` | 追加内核标识与版本 |

### 4. 边界与例外

1. **法线**：manifold 不产法线（`numProp === 3`）。前端按「位置合并 + 面法线累加」算光滑法线
   （实测行星减速器 8 ms）；`flatShading` 路径用面法线（2 ms）。
2. **退化图元**：`Manifold.ofMesh` 对非流形输入抛 `Not manifold`。捕获后按 0194 C3 口径
   退回骨架几何并计 `data-eval-failed`，不中断其他节点。
3. **空结果**：`isEmpty()` 为真即视为「合法空结果」，与 three 的 `null` 语义对齐。
4. **并发**：wasm 实例非线程安全，单 Worker 内串行；多 Worker 池每 Worker 各自一个实例。
5. **镜像 / 缩放**：manifold 的 `transform` 支持负行列式（实测正常），因此 0194 里
   「`scale` / `mirror` 不参与形状去重剥离」的限制**可以放开**，但本轮保持现状（不扩大改动面）。

### 5. 迁移

无数据迁移。存量几何持久缓存（0194 C4 的 IndexedDB）需按内核标识分区：新内核上线后旧缓存
自然不再命中，由 LRU 淘汰；不主动清库（避免用户重算）。

### 6. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 内核抽象 | `designKernel/{index,manifold,threeBvh,mesh}.ts`（新增） | 内核选择、适配、几何往返 |
| 求值 | `renderTree.ts` | 保留旧实现；导出面收缩；`shapeCacheKey` 加内核标识 |
| Worker | `designWorker.ts` | 经 `GeometryKernel` 求值；异步化消息处理 |
| 视口 | `PreviewCanvas.tsx` | 内核懒加载、降级提示（不弹窗，状态条一角） |
| 导出 | `exporters.ts` | 复用 `GeometryKernel` 全精度求值 |
| 偏好 | `designPreviewPrefs.ts` | 新增 `kernel` 与 `lod` / `jitter` 默认值调整 |
| 体积 | `bundle-budget.json` | 新增设计内核 chunk 条目（`--set-budget --only` + `--reason`） |
| 依赖 | `package.json` | 新增 `manifold-3d` |
| 合规 | `THIRD_PARTY_NOTICES.md`（新增） | 记录 manifold-3d（Apache-2.0） |

### 7. 测试清单

**判定层（单测）**：

- 几何等价：同一 IR 在两内核下的包围盒偏差 ≤ 1e-3 mm（8 个示例 + 合成夹具）
- 退化输入：4 同轴同高圆柱 union（three 抛 / manifold 正常）、薄壁管、自相交球体、完全重合相减
- 形状去重：内核调用次数随形状种类而非节点数
- 法线：法线方向与面法线同向、单位长度
- 资源：求值 N 次后 embind 对象数不增长；`dispose()` 后实例不可用
- 内核选择：显式配置优先、wasm 不可用回退、缓存键含内核标识
- 回退：强制 `three-bvh-csg` 时产出与现状一致的几何

**接口层**：无后端变更，跑既有 `tests/test_design_*.py` 确认零影响。

**迁移 / 备份**：无变更。

**e2e（前端）**：

- `design-preview-csg.spec.ts`（0194 新增）继续通过，阈值可收紧（CSG 全量 3 s → 1 s）
- 新增：Chrome 81 冒烟确认 wasm 可加载；不可加载时自动回退且功能可用
- 导出：STL / OBJ / GLB 三角数与预览一致

### 8. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | 内核抽象层 + manifold 适配 + 几何往返（含法线）+ 单测几何等价 | 中（转换正确性） |
| **P1** | Worker 接入 + 形状去重键扩展 + 资源生命周期 + 体积门禁 + Chrome 81 验证 | **高**（wasm 兼容性） |
| **P2** | 预览口径默认值调整（LOD / jitter 默认关）+ 导出复用 + 双内核回退开关 + 文档 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 是否换求值内核 | **换**：`three-bvh-csg` → `manifold-3d`（WASM） | 实测全精度 fn=64 求值快于现状 LOD24+去重（法兰 1 vs 2 ms、六轴 31 vs 81 ms、行星 62 vs 145 ms、板 8 孔×20 171→9 ms 配去重 vs 50 ms），三角数降 13 倍（行星 176 763 → 13 292），退化输入不再需要微偏移 | ① 继续微调 three-bvh-csg（LOD 已到极限，精度问题无解）② 自研容差布尔（工作量与风险远超收益）③ 纯 CPU 多线程并行（只分摊不减少，最坏单节点仍 1.9 s） | `designKernel/` |
| D2 | 保留还是替换 | **单内核彻底替换**：`three-bvh-csg` 从依赖中移除，不保留切换开关 | 评审结论（2026-11-29）：双内核使求值路径有两条、测试面翻倍，而 wasm 兼容性风险已通过 wabt 反编译核实（只用 bulk-memory / sign-extension / nontrapping-f2i，Chrome 75+ 全支持，基线 81 安全），保留旧内核的收益不再成立 | 双内核并存（D2 原方案：实现与测试成本 +30%，且 0194 的 LOD/jitter 兜底路径在两内核间语义不一致） | `designKernel/{index,manifold,mesh}.ts` |
| D3 | 预览默认口径 | 换内核后 **LOD 与微偏移默认都关**，两者保留为手动兜底开关 | manifold 拓扑布尔不需要 `EVAL_EPS`（4 同轴同高 union 3.3 ms 正常出几何）；全精度已快于现状 LOD，封顶只会损失精度 | 保持默认开（无收益且损失精度）；直接删除两个开关（低端设备 / 超大模型仍可能需要） | `designPreviewPrefs.ts` |
| D4 | 形状去重是否保留 | **保留并前移**，缓存键追加内核标识与版本 | 去重在 manifold 下收益更大（板 8 孔×20 171 → 9 ms、立体仓库 97 → 4 ms）；键不含内核会让两内核结果串用 | 去掉去重（内核变快后看似不必要，但实测仍有 20 倍差距） | `designWorker.ts`、`renderTree.ts` |
| D5 | 几何往返与法线 | manifold mesh → `SerializedGeometry`，法线由前端「位置合并 + 面法线累加」计算 | manifold 不产法线（`numProp === 3`）；实测光滑法线 8 ms（行星减速器），可接受 | 用 flat 法线（2 ms，但齿轮等曲面会出棱面）；让后端算（违反 I1 前端零解析） | `designKernel/mesh.ts` |
| D6 | 资源生命周期 | embind 对象全部 `finally { delete() }`；Worker 卸载销毁实例；单 Worker 内串行 | embind 对象不受 JS GC 管理，不释放即 wasm 堆泄漏 | 依赖 FinalizationRegistry（不可靠且时机不定） | `designKernel/instance.ts` |
| D7 | 体积 | wasm + glue 走 lazy chunk（设计编辑器内），`bundle-budget` 新增条目 | 主入口预算已用 203 042 / 220 160 B；wasm gzip 200 KB 进主入口必然超限 | 进主入口（超预算）；CDN 加载（违反 H31「不引 CDN」） | `bundle-budget.json`、`PreviewCanvas.tsx` |
| D8 | Chrome 81 兼容 | esbuild `target: chrome81` 转译 glue（已验证 44.8 KB）+ 特性检测运行时降级 + Chrome 81 e2e | glue 含 `??=`/`&&=`/`?.`（ES2021），需转译；wasm 无 v128 局部变量与 target_features 段，但含 SIMD/atomics 指令字节，只能实机验证 | 直接假定可用（无法回归）；升浏览器基线（超出本 ADR 范围） | `designKernel/index.ts` |
| D9 | 降级语义 | 内核加载失败 → 保留骨架画面 + `data-kernel-down` 标记（状态条一角提示），不白屏 | 预览是核心功能，失败不能白屏；提示不打断操作（沿用 0192 D4） | 弹窗报错（打断用户）；静默无提示（用户会以为模型错了）；回退旧内核（D2 已否决） | `PreviewCanvas.tsx`、`designKernel/index.ts` |
| D10 | 导出 | 导出复用同一内核全精度求值 | 行星减速器导出前等待 2.7 s → 约 0.1 s；「所见即所得」由同一转换保证 | 导出继续走旧内核（两条路径几何不一致） | `exporters.ts` |
| D11 | 许可 | 新增 `THIRD_PARTY_NOTICES.md` 记录 Apache-2.0 依赖，不改第三方源码 | Apache-2.0 与 MIT 兼容，但需保留声明 | 不登记（合规风险） | 仓库根 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」。

## Consequences

- **正向**：全精度求值反而更快（不再需要为性能牺牲精度）；三角数降 13 倍（渲染与导出文件同步变小）；
  退化输入不再依赖微偏移这种「用偏差换稳定」的手段；n-ary 布尔与规模曲线平（128 圆柱 0.1 ms），
  复杂零件（多齿齿轮 / 多孔法兰 / 大规模阵列）从「能算但慢」变成「随手算」；导出精度与预览一致。
- **负向**：新增 200 KB gzip 的 wasm 依赖与一个第三方内核（学习 / 排查成本）；双内核并存使求值
  路径有两条（测试面翻倍）；wasm 内存需手动管理（漏 `delete()` 即泄漏）；Chrome 81 兼容需实机验证。
- **风险与缓解**：Chrome 81 失败 → 自动回退旧内核（D9），功能不降级，仅性能回退到 0194 水平；
  wasm 内存泄漏 → 单测断言对象数不增长 + Worker 卸载销毁实例（D6）；体积超预算 → lazy chunk +
  预算条目（D7）。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| IR / DSL 契约 | `IR_VERSION` / 编译期预算 | 不变 | ADR 0079 / 0086 |
| 渐进渲染与 Worker | `designWorker.ts` 协议 | 保留，仅内核调用点替换 | ADR 0086 C8 |
| 预览口径开关 | `designPreviewPrefs.ts` | 保留两个开关，默认值由「开」改「关」 | 需求 0194 C1 / C3 |
| 形状去重 | `shapeCacheKey` / Worker 缓存 | 保留，键追加内核标识 | 需求 0194 C2 |
| 持久缓存 | IndexedDB 分区 | 分区追加内核标识，旧缓存自然失效 | 需求 0194 C4 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `frontend/src/pages/design/designKernel/index.ts`、`frontend/src/pages/design/designKernel/manifold.ts`、`frontend/src/pages/design/designKernel/mesh.ts` | `frontend/src/pages/design/designKernel/manifold.test.ts`、`frontend/src/pages/design/designKernel/mesh.test.ts` | `0b43e95e` |
| P1 | 已落地 | `frontend/src/pages/design/designWorker.ts`、`frontend/vite.config.ts`、`frontend/scripts/bundle-budget.json` | `frontend/src/pages/design/designWorker.test.ts` | `0b43e95e` |
| P2 | 已落地 | `frontend/src/pages/design/designPreviewPrefs.ts`、`frontend/src/pages/design/exporters.ts`、`frontend/src/pages/design/PreviewCanvas.tsx`、`frontend/src/pages/design/DesignMoreMenu.tsx` | `frontend/src/pages/design/designPreviewPrefs.test.ts`、`frontend/src/pages/design/exporters.test.ts`、`frontend/src/pages/design/PreviewCanvas.test.ts`、`frontend/src/pages/design/DesignEditorPage.test.tsx` | `0b43e95e` |

## 交接（会话结束更新）

- 当前阶段：P0 / P1 / P2 全部落地（2026-11-29），无剩余分期
- 已完成（P0）：`designKernel/index.ts`（单例 + 懒加载 + `KernelUnavailableError`）、`manifold.ts`
  （图元构造 / n-ary 布尔 / 变换矩阵 / 骨架兜底 / embind 计数）、`mesh.ts`（**平滑组法线** +
  顶点合并 + 包围盒）；`manifold.test.ts` 25 例、`mesh.test.ts` 14 例
- 已完成（P1）：`designWorker.ts` 改异步走内核、Worker 内串行（wasm 非线程安全）、
  形状签名缓存键；`vite.config.ts` 加 `worker.format: 'es'`（manifold glue 引入共享 chunk，
  rollup 的 iife 不支持 code-splitting）；`bundle-budget.json` 新增 wasm 条目（基线 206 547 /
  上限 227 000，`--reason` 落盘）
- 已完成（P2）：`designPreviewPrefs` 默认改全精度并删除 jitter 开关；`exporters.exportMeshesOf`
  改异步走内核全精度；`PreviewCanvas` 内核失败降级（`data-kernel-down`）；`DesignMoreMenu`
  导出改 await；`three-bvh-csg` 从依赖移除；`THIRD_PARTY_NOTICES.md` 新增
- 修复（dev 侧）：`manifold-3d` glue 自带的 `new URL('manifold.wasm', import.meta.url)` 在 dev 下指向
  Vite 预构建目录里的不存在文件，dev server 回 SPA `index.html`，`instantiateStreaming` 报
  `Incorrect response MIME type`；`designKernel/index.ts` 改用
  `manifold-3d/manifold.wasm?url&no-inline` + `locateFile` 注入，Node（vitest）下不注入；
  `designKernel/mesh.test.ts` 新增 2 例断言两条分支
- 收尾修复（体积 / CI）：`DesignEditorPage` 内联的两个 Drawer（版本历史 / 复用模块引用）
  按 H31 下沉为 `DesignVersionDrawer` / `DesignLibraryDrawer` 两个 lazy chunk，版本文案与
  分组抽到 `designVersionMeta.ts`（避免 page ↔ drawer 循环依赖）：首屏 chunk 13.88 → 12.16 KiB
  gzip，`bundle-budget` 由 FAIL 恢复全绿；另修 `ContentTemplatePanel.test.tsx`
  以「列表已有行」当就绪信号导致的 CI 分片 flaky（改等真正要操作的控件）
- 下一步：无（本 ADR 全部落地）。后续若需更高精度 / 更大规模，走新需求卡片
  （如 STEP/BREP 交换、`CrossSection` 拉伸建模、装配级实例化）
- 已知坑：`manifold-3d` 的 embind 对象必须手动 `delete()`（`ManifoldKernel` 已包装计数）；
  `ofMesh` 对非流形输入抛 `Not manifold`（由 `evalNode` 捕获后退回骨架）；**不产法线**，
  且不能按位置合并累加（会把立方体八角平滑成球面，必须用平滑组）；wasm 只用
  bulk-memory / sign-extension / nontrapping-f2i（wabt 反编译核实），无 SIMD / atomics；
  glue 含 ES2021 语法需 esbuild 转译；Worker 必须 ESM 格式；wasm gzip 约 202 KB，必须 lazy
  **wasm 定位必须经 `locateFile` 显式注入**——glue 自带的 `new URL('manifold.wasm', import.meta.url)`
  在 dev 下会指向不存在的 `/node_modules/.vite/deps/manifold.wasm`（Vite 预构建目录），dev server
  对未命中路径回 SPA `index.html`（`text/html`），于是 `WebAssembly.instantiateStreaming` 报
  `Incorrect response MIME type`（生产构建因相对 URL 恰好正确，故只在 dev 暴露）；
  `designKernel/index.ts` 用 `manifold-3d/manifold.wasm?url&no-inline` 取打包器给出的真实 URL，
  Node（vitest）环境不注入（glue 走 `fs.readFileSync` 按 `import.meta.url` 读文件）
- 最近一次全绿：`make check-fast` + `make test`（7973 passed / 17 skipped）+
  `make check-frontend`（核心 97.67% / 100%，全局 83.62%）+ `pnpm build`（Chromium 81 0 warning）
  + `bundle-budget` 全部在预算内（2026-11-29）
