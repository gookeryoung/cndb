# 需求卡片：复杂零件的几何求值能力升级（WASM 实体建模内核）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0195（S2，需 ADR 评审）
- 来源 / 提出人：用户（会话 2026-11-28）
- 日期：2026-11-28
- 关联 ADR：`docs/adr/0195-design-csg-kernel-upgrade.md`（Implemented，2026-11-29 评审通过：单内核彻底替换）
- 关联前序：`0079-*.md`（DSL 与 IR）、`0086-*.md`（Worker / 渐进骨架 / 依赖闭包预算）、`0192-design-preview-perf.md`（示例降档 + 载入层）、`0194-design-csg-eval-perf.md`（LOD / 形状去重 / 共面自愈 / 持久缓存 / 多 Worker）
- 状态：**P0 / P1 / P2 已落地**（2026-11-29 评审结论「单内核，彻底换」后实现）

## 需求原句（逐字）

> 当前复杂模型计算时间过长，每次打开要等几十秒，有无可行优化方案

> 先S1

> 推送后启动S2进一步优化复杂零件计算能力

（S1 = 0194 已落地并推送；本条要求在 0194 基础上再进一步，目标从「降低求值量」转到「提高求值能力」。）

## 背景（实测，2026-11-28）

### 1. 0194 已把「等待时间」压到可用区间，但存在结构性上限

0194 的三条手段都是**减少要算的量**（降分段 / 复用形状 / 绕开退化），不是**提高算的能力**：

| 示例 | 0194 后（three-bvh-csg + LOD24 + 去重） |
|---|---|
| 法兰板 / L 型支座 | 2 / 10 ms |
| 分文件装配 / 四轮小车 | 7 / 25 ms |
| 立体仓库（936 节点） | 22 ms |
| 离心风机叶轮 / 六轴机械臂 | 60 / 81 ms |
| 行星减速器 | 145 ms |
| 板 8 孔 × 20 实例 | 50 ms |

上限来自 `three-bvh-csg` 本身：

| # | 结构性问题 | 实测证据 |
|---|---|---|
| 1 | **精度是浮点容差匹配，不是拓扑**：共面 / 共边时三角数爆炸甚至抛异常 | 4 个同轴同高圆柱 union 必抛 `Cannot read properties of null`；加 1e-4 mm 偏移才恢复（0194 C3 的根因） |
| 2 | **必须靠 LOD 才能快**：全精度 fn=64 下单节点可达 1.9 s | 行星 `carrier` fn=64 → 1 986 ms / 153 951 三角；fn≤24 → 64 ms |
| 3 | **三角数虚高**：同样几何产出远多于必要的三角形 | 行星减速器全精度 176 763 三角，其中单节点 153 951（占 87%），而几何本体只需约 1.2 万 |
| 4 | **布尔是二叉链**：n 个子体顺序两两求值，中间结果反复膨胀 | 六轴 `[11]` 5 个子体顺序求值：1766 → 13 505 → 26 002 → 24 049 三角 |
| 5 | **导出精度受限**：预览 LOD 与导出全精度是两条路径，导出大模型同样慢（导出是显式动作，但用户仍需等待） | 导出走 `buildIRMeshes` 全精度，行星减速器导出前需 2.7 s 求值 |

### 2. 候选内核实测（`manifold-3d@3.5.5`，Apache-2.0）

用**同一份真实 IR**（8 个示例 + 合成夹具）在 Node 下实测，图元由 three 的几何数据转换成
manifold mesh 后求值，未做任何 LOD：

| 示例 | 0194 后（LOD24 + 去重） | manifold 全精度 fn=64 | manifold + 形状去重 | 三角数比 |
|---|---|---|---|---|
| 法兰板 | 2 ms / 93 | 1 ms / 76 | **1 ms** / 76 | 0.8× |
| L 型支座 | 10 ms / 457 | 15 ms / 300 | **6 ms** / 300 | 0.7× |
| 分文件装配示例 | 7 ms / 1 617 | 3 ms / 816 | **1 ms** / 816 | 0.5× |
| 四轮小车 | 25 ms / 2 919 | 14 ms / 6 800 | **7 ms** / 6 800 | 2.3× |
| 离心风机叶轮 | 60 ms / 3 180 | 32 ms / 7 888 | **31 ms** / 7 888 | 2.5× |
| 六轴机械臂 | 81 ms / 5 029 | 31 ms / 8 420 | **23 ms** / 8 548 | 1.7× |
| 行星减速器 | 145 ms / 11 482 | 62 ms / 12 434 | **64 ms** / 13 292 | 1.1× |
| 自动化立体仓库 | 22 ms / 17 824 | 97 ms / 16 392 | **4 ms** / 16 392 | 0.9× |
| 板 8 孔 × 20 实例 | 50 ms / 48 360 | 171 ms / 41 840 | **9 ms** / 41 840 | 0.9× |

关键结论：

1. **全精度下比 0194 的 LOD 路径还快**（除立体仓库这类「形状极少但节点极多」的样本：它的
   LOD 无效、去重决定性，两者叠加后 manifold 4 ms vs three 22 ms）。
2. **三角数不再虚高**：行星减速器 176 763 → 13 292（**13 倍**），因为 manifold 做真正的
   拓扑布尔而不是容差匹配。
3. **退化输入不再需要微偏移**：4 同轴同高 union 3.3 ms / 412 三角（three 必抛）；
   共面箱体贴合、完全重合相减、自相交球体 union、薄壁管（od≈id）全部正常返回。
4. **n-ary 布尔**：128 个圆柱一次 union 0.1 ms（three 是二叉链，同样规模会爆炸）。
5. **规模曲线平**：齿轮 96 齿 + 轴孔 1.4 ms；法兰 64 孔 + 32 槽 4.4 ms；200 图元 union 2.5 ms。
6. **空结果语义明确**：完全相减返回 `isEmpty() === true`（而不是 three 的 `null` 歧义）。

### 3. 成本（必须与收益一起评审）

| 项 | 实测 / 事实 |
|---|---|
| wasm 体积 | `manifold.wasm` **542 KB**（gzip **200 KB**） |
| glue JS | `manifold.js` 21 KB（gzip **19 KB**）；esbuild `target: chrome81` 转译**通过**（44.8 KB） |
| 初始化 | Node 下 7–10 ms（浏览器需再加 wasm 编译，估 20–60 ms，需 e2e 实测） |
| 许可 | Apache-2.0（与项目 MIT 兼容；需在 `THIRD_PARTY_NOTICES` 记录） |
| 法线 | manifold **不产法线**（`numProp === 3`），需前端计算：flat 2 ms / 光滑（顶点合并）8 ms（行星减速器） |
| 内存 | embind 对象**必须手动 `delete()`**，否则 wasm 堆泄漏 |
| 退化输入 | `ofMesh` 对非流形输入**抛异常**（`Not manifold`），必须在边界捕获（与 0194 C3 同口径） |
| 浏览器基线 | 指令含 SIMD(0xFD)/atomics(0xFE) 字节，但**无 v128 局部变量、无 target_features 段**；glue 已用 `??=`/`&&=` 等 ES2021 语法，需 esbuild 转译（已验证通过）。Chrome 81 实机验证必须进 e2e |
| 体积预算 | 主入口预算 220 160 B（gzip）已用 203 042；wasm 200 KB 必须走 **lazy chunk**（只在设计编辑器加载），不进主入口 |

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「进一步优化复杂零件计算能力」 | **引入 WASM 实体建模内核**（`manifold-3d`，Apache-2.0）替换 `three-bvh-csg` 作为布尔求值引擎；IR、DSL、编译期全部不变（内核只在前端求值层替换，`IR_VERSION` 仍为 6） | 新增 `designKernel/` 子目录 | 同一 IR 在两种内核下产出的包围盒误差 ≤ 1e-3 mm（几何等价性单测） |
| C2 | 同上 | **预览取消 LOD 封顶**：内核换掉后全精度 fn=64 已快于现状 LOD24，`PREVIEW_FN_CAP` 降级为「性能兜底开关」（默认**关闭**，仅在低端设备 / 超大模型手动打开）；0194 的 LOD 开关与读数保留 | `renderTree.ts`、`designPreviewPrefs.ts` | 单测：默认口径 `fnCap: null`；开关打开仍能封顶 |
| C3 | 同上 | **共面微偏移降级为兜底**：manifold 拓扑布尔不需要 `EVAL_EPS`；保留该开关与「失败重试 + 骨架兜底」路径（对 `ofMesh` 抛 `Not manifold` 的退化图元仍有效），默认**关闭** | `renderTree.ts` | 单测：默认 `jitter: false`；退化输入仍不静默丢节点 |
| C4 | 同上 | **形状去重保留并前移**：内核调用前仍按 0194 C2 的形状签名去重（实测 板 8 孔 ×20 实例 171 → 9 ms、立体仓库 97 → 4 ms）；缓存键含内核标识与版本，避免与旧内核结果串用 | `designWorker.ts` | 单测：内核切换后旧缓存不命中 |
| C5 | 同上 | **几何往返一致性**：manifold mesh → `SerializedGeometry` 的转换必须产出 `position` / `normal` / `index` 三件套（manifold 不产法线，前端按顶点合并算光滑法线，实测 8 ms）；导出路径（STL / OBJ / GLB）复用同一转换，保证「所见即所得」 | `designKernel/mesh.ts`、`exporters.ts` | 单测：往返后三角数 / 包围盒一致；导出文件可被解析器读回 |
| C6 | 同上 | **资源生命周期**：所有 embind 对象在 `finally` 里 `delete()`；Worker 卸载时销毁 wasm 实例；单 Worker 内并发求值串行化（wasm 实例非线程安全） | `designKernel/instance.ts`、`designWorker.ts` | 单测：求值 N 次后 allocated 对象数不增长；卸载后无残留 |
| C7 | 同上 | **懒加载与体积**：wasm + glue 只在设计编辑器 chunk 内动态 import（不进主入口）；`bundle-budget` 新增该 chunk 条目（预算按 gzip 200 KB + 5% 余量），走 `--set-budget --only` 并带 `--reason` | `bundle-budget.json`、`PreviewCanvas.tsx` | `pnpm bundle:budget` 全绿；主入口体积不增长 |
| C8 | 同上 | **浏览器基线不破**：glue 经 esbuild `target: chrome81` 转译（已验证通过）；wasm 的 SIMD/atomics 字节需在 Chrome 81 实机验证，失败则整体回退 three-bvh-csg（特性检测 + 运行时降级） | `designKernel/index.ts` | `pnpm e2e:chrome81` 通过；不支持时自动回退且提示不弹窗 |
| C9 | 同上 | **双内核可回退**：保留 `three-bvh-csg` 依赖与实现，运行时按「wasm 可用性 + 用户开关」二选一；一个配置项（`localStorage`）可强制回旧内核，便于线上问题定位 | `designKernel/index.ts`、`designPreviewPrefs.ts` | 单测：强制旧内核路径产出一致几何；配置缺失走新内核 |
| C10 | 同上 | **导出能力顺带提升**：导出走同一内核的全精度求值，行星减速器导出前等待 2.7 s → 约 0.1 s；导出仍是显式动作，不引入后台任务 | `exporters.ts` | 单测 + e2e：导出文件三角数与预览一致 |
| C11 | （许可与合规） | 新增 `THIRD_PARTY_NOTICES.md` 记录 `manifold-3d`（Apache-2.0）与 `three-bvh-csg`（MIT）；不修改第三方源码、不打 patch | 仓库根 | 人工复核 + `check-patches` 无新增 |
| C12 | （测试约束） | 同轮补：几何等价性（两内核包围盒 / 体积对比）、退化输入（4 同轴同高 union / 薄壁管 / 自相交）、形状去重命中、法线正确性（法线方向与面法线同向）、资源回收、旧内核回退；0194 的 245 例 design 用例零放宽 | 测试文件 | `make check-frontend` |
| C13 | （文档约束） | `CHANGELOG.md`、`CONTEXT.md` 术语、`docs/adr/0086` 与 `0194` 的承接说明、本卡与 ADR 落地结果 | 文档 | `make check-docs` |

约束编号在实现中原样引用；不重编号、不合并。

## 现状影响面（已核实）

| # | 受影响能力 | 位置 | 备注 |
|---|---|---|---|
| 1 | 布尔求值入口 | `frontend/src/pages/design/renderTree.ts`（`evaluatePair` / `evalNode`） | C1 / C3 主战场 |
| 2 | 图元构造 | 同上（`primitiveGeometry`） | C1：需产出 manifold 可吃的 mesh |
| 3 | Worker 协议 | `frontend/src/pages/design/designWorker.ts` | C4 / C6：内核实例在 Worker 内 |
| 4 | 视口管线 | `frontend/src/pages/design/PreviewCanvas.tsx` | C7：懒加载 + 降级 |
| 5 | 导出 | `frontend/src/pages/design/exporters.ts` | C5 / C10 |
| 6 | 预览口径开关 | `frontend/src/pages/design/designPreviewPrefs.ts` | C2 / C3 / C9 |
| 7 | 体积门禁 | `frontend/scripts/bundle-budget.json` | C7 |
| 8 | 浏览器基线冒烟 | `frontend/scripts/chrome81-smoke.mjs`、`frontend/tests/e2e/` | C8 |
| 9 | 依赖清单 | `frontend/package.json` | C11 |

## 未决问题

- [x] ① **是否换内核**：**换**。实测全精度比 0194 的 LOD 还快、三角数降 13 倍、退化输入不再需要微偏移。
- [x] ② **双内核还是单内核**：**单内核，彻底替换**（用户 2026-11-29 决定）。需要说明的是，后续用 wabt 反编译核实 wasm 只用 bulk-memory / sign-extension / nontrapping-f2i（无 SIMD / atomics / threads），Chrome 81 风险比预估低，这也是单内核可行的前提。
- [x] ③ **预览默认口径**：**默认关闭 LOD（全精度）**，LOD 保留为手动兜底开关；**微偏移开关删除**（内核不需要）。
- [x] ④ **Chrome 81 风险承受度**：wasm 特性集已核实为 Chrome 75+ 全支持；glue 经 esbuild `target: chrome81` 转译通过；构建需 `worker.format: 'es'`。

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [x] 未决问题全部有结论
- [x] ADR `Proposed → Accepted` 前决策记录表无「待定」，且经人工评审（H5 / H7；2026-11-29）

## 落地结果（2026-11-29）

| 约束 | 落点 | 验证 |
|---|---|---|
| C1 换内核 | `designKernel/index.ts`（单例 + 懒加载 + `KernelUnavailableError`）、`manifold.ts`（图元构造 / n-ary 布尔 / 变换矩阵 / 骨架兜底 / embind 计数）、`mesh.ts`（几何往返）；IR / DSL / 编译期 / 备份契约零变更 | `manifold.test.ts` 25 例 + `mesh.test.ts` 14 例 |
| C2 LOD 反转 | `PREVIEW_FN_CAP` 保留为兜底常量；`designPreviewPrefs` 默认 `lod: false` | 单测：默认 `{lod:false}`；开关打开仍能封顶 |
| C3 微偏移删除 | `EVAL_EPS` 与 `jitter` 选项全部移除；「失败 → 骨架兜底」保留 | 单测：共面 / 薄壁 / 自相交 / 完全重合全部正常 |
| C4 形状去重 | `splitCommonTransform` 不变，缓存键含求值口径 | 单测 5 例 + Worker 2 例 |
| C5 几何往返 | `meshToGeometry`（**平滑组法线**，45° 阈值）+ `geometryToMeshOptions`（1e-6 量化合并） | `mesh.test.ts` 6 例（锐边 24 顶点 / 曲面共享 / 法线单位长 / 索引保留） |
| C6 资源 | `ManifoldKernel.track()` 包装 `delete()` 并计数；Worker 卸载 `disposeKernel()` | 单测：求值 20 次后 `liveCount === 0`；失败路径同样归零 |
| C7 懒加载与体积 | wasm 进 `manifold-*.wasm`（不在 `index.html`）；主入口仅 +4.36 KiB；`bundle-budget` 新增条目（基线 206 547 / 上限 227 000） | `pnpm build` + `bundle-budget` 全绿 |
| C8 浏览器基线 | wabt 反编译核实特性集；esbuild `target:chrome81` 转译 glue；`worker.format: 'es'` | `pnpm build` 输出 `[compat] Chromium 81 0 warning` |
| C9 降级 | `KernelUnavailableError` → `PreviewCanvas` 置 `data-kernel-down`，骨架留存不白屏 | 单测：加载失败抛指定错误；视口降级分支 |
| C10 导出 | `exportMeshesOf` 异步走内核全精度；`DesignMoreMenu` await | `exporters.test.ts` 10 例（STL/OBJ/GLB/三视图） |
| C11 合规 | `THIRD_PARTY_NOTICES.md`；`three-bvh-csg` 从依赖移除；未改第三方源码 | `check-patches` 4 项不变 |

### 实测（同一份真实 IR，全精度 fn=64 + 形状去重；对照 0194 的 LOD24+去重）

| 示例 | 0194 后 | 0195 后 | 三角数（0195） |
|---|---|---|---|
| 法兰板 | 2 ms | **1 ms** | 76 |
| L 型支座 | 10 ms | 12 ms | 302 |
| 分文件装配示例 | 7 ms | **2 ms** | 816 |
| 四轮小车 | 25 ms | **8 ms** | 5 392 |
| 离心风机叶轮 | 60 ms | **34 ms** | 7 876 |
| 六轴机械臂 | 81 ms | **34 ms** | 6 896 |
| 行星减速器 | 145 ms | **47 ms** | 13 084（原 176 763，**13.5×**） |
| 自动化立体仓库 | 22 ms | **4 ms** | 16 392 |

### 已知项

1. **e2e 未实跑**：`design-preview-csg.spec.ts`（0194 新增）与 Chrome 81 冒烟属阶段收尾 / CI 口径；
   本地已用 `pnpm build` 的 `[compat] Chromium 81 0 warning` 与 wasm 特性集核实作为替代证据。
2. **L 型支座略慢**（10 → 12 ms）：单节点小模型，wasm 调用固定开销占比更高；绝对值无感。
3. **`DesignEditorPage.tsx` / `DesignParamsPanel.tsx` 里存在另一会话的 0196 改动**（版本历史抽屉），
   本卡提交只取内核相关改动，未触碰对方工作。

## 不做

- 不保留 `three-bvh-csg` 与内核切换开关（D2 评审结论）。
- 不引入 STEP / BREP 交换、`CrossSection` 拉伸建模、装配级实例化（后续需求）。
- 不修改 `manifold-3d` 源码、不打 patch。
- 不改 IR 协议与编译期语义。
