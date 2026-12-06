# ADR 0224: 白板编辑器加载提速（`/scene/` 分层缓存 + 入口资源长缓存化）

Status: Implemented
Date: 2026-12-06
Related: `src/cndb/app.py`、`frontend/scene-app/vite.config.ts`、`frontend/src/pages/documents/scene/sceneBridge.ts`、`frontend/scene-app/scripts/check-compat.mjs`、`docs/adr/0203-excalidraw-whiteboard.md`、`docs/adr/0220-brotli.md`

> 需求变更时**先改本 ADR 再改代码**。ADR 被替代或需求作废时**直接删除本文件**，同步删除索引行与全仓引用；编号不复用。

## 需求原文

> 每次重新编辑白板时都需较长时间加载，请给出优化思路

（逐字保留；本轮按「按建议」执行 P0 + P1。）

## 口径

| 需求片段 | 本设计的落地 |
|---|---|
| 「每次重新编辑白板都需较长时间加载」 | `/scene/` 下的资源**完全没有 Cache-Control** → 每次编辑都重新下载 + 重新解析。分层补缓存头（D1） |
| 「按建议」（P0 + P1a） | P0 分层缓存；P1 让入口 JS 也能长缓存（D2/D3） |
| 边界 | 不做：拆 Excalidraw 引擎 chunk、删 mermaid 家族死重、改动 `SCENE_APP_PATH` |

## Context

实测（2026-12-06）。

| # | 现状 | 位置 | 影响 |
|---|---|---|---|
| 1 | `/assets/*` 有 `immutable, max-age=31536000` | `app.py:393` | 主站产物缓存正确 |
| 2 | **`/scene/*` 无任何 Cache-Control** | `app.py:390-410`（`_spa_fallback` 只判 `/assets/` 与 `.html`） | **每次进入白板都重新下载 + 重新解析** |
| 3 | `/scene/` 无独立 `StaticFiles` 挂载，走 SPA fallback 的 `FileResponse` | `app.py:405` | 每请求经 Python 处理，且无缓存策略 |
| 4 | `scene/index.js` 文件名**固定不带 hash** | `scene-app/vite.config.ts`（`entryFileNames: 'index.js'`，注释说明是为宿主 iframe 用稳定路径） | 不能直接 `immutable` |
| 5 | `/scene/` 下 **121 个 JS 中 120 个带内容 hash** | 实测 | 这些可以长缓存，现在白白浪费 |

**实测体积**（br 后）：

| 资源 | 未压缩 | br |
|---|---|---|
| `scene/index.js`（入口，含 Excalidraw 引擎） | 1371 KiB | **354 KiB** |
| `scene/assets/index.css` | 144 KiB | 19 KiB |
| `scene/chunk-subset-shared.chunk-*.js`（字体子集 worker） | 1781 KiB | 591 KiB |

每次编辑要重新下载 **354 + 19 KiB**，并重新解析 1371 KiB JS。这就是「每次都要等」的直接原因。

设计目标（不变量）：

- **I1 首次加载不变慢**：优化只影响「第二次及以后」，首次与现在一致。
- **I2 更新立即可见**：入口（`index.html` / `index.js`）必须能被立即刷新，不能因为长缓存导致发版后仍跑旧引擎。
- **I3 宿主入口路径不变**：`SCENE_APP_PATH = '/scene/index.html'` 保持稳定（iframe 依赖它，改动会牵连宿主与消息桥）。
- **I4 带宽与磁盘都不增加**：只加响应头，不新增产物。

## Decision

### 1. 数据模型

无。

### 2. `/scene/` 分层缓存（P0）

在 `_spa_fallback` 中间件里补 `/scene/` 分支：

| 路径 | Cache-Control | 理由 |
|---|---|---|
| `/scene/index.html` | `no-cache, must-revalidate` | 入口 HTML，必须每次协商（与主站一致） |
| `/scene/index.js` | `no-cache` | **文件名不带 hash**，改内容名字不变，不能长缓存 |
| `/scene/chunk-*-<hash>.js` | `public, max-age=31536000, immutable` | 带内容 hash，内容永不变 |
| `/scene/assets/*` | 同上 | 带 hash |

判定方式：**按路径形状**（是否落在带 hash 的产物命名模式内），不硬编码文件名清单——新增 chunk 自动生效。

### 3. 入口 JS 也能长缓存（P1，D3）

`index.js` 是最大单件（354 KiB br），却因为名字固定而无法缓存。两个可选做法：

| 方案 | 做法 | 取舍 |
|---|---|---|
| (a) 入口带 hash | `entryFileNames: 'assets/[name]-[hash].js'`，`index.html` 引用它 | **采用**：`index.html` 本来就是 `no-cache`，每次拿到新的 hash 引用；`index.js` 变成带 hash 的不可变资源 |
| (b) 拆引擎 chunk | 入口只留桥接代码 | 不做：要动 Excalidraw 打包方式，风险高于收益（D4） |

**(a) 的前提**：`SCENE_APP_PATH` 仍是 `/scene/index.html`（I3 不变）。宿主 iframe 加载 HTML，HTML 内部引用带 hash 的 JS —— 路径稳定性由 HTML 承担。

### 4. `/scene/` 的压缩协商（实施期发现的第二个遗漏）

实测发现比缓存更严重的问题：**`/scene/*` 压根没有被压缩**。

- br 客户端能命中 `BrotliStaticMiddleware` 的 `.br` 产物（362 KiB）；
- **gzip 客户端拿到 1371 KiB 裸文件** —— 因为 `/scene/` 走 SPA fallback 的
  `FileResponse`，而 `_spa_fallback` 是 `BaseHTTPMiddleware` 直接 `return`，
  **不经过 `call_next`**，绕过了内层的协商式压缩。

修法（D7）：在 `_spa_fallback` 的 `FileResponse` 分支里显式做 gzip 回退
（`_accepts_gzip_only` + `_gzip_unless_small`），并把 `BrotliStaticMiddleware`
的前缀扩展到 `/scene/`。

实测三条路径：

| 客户端 | Content-Encoding | 传输量 |
|---|---|---|
| `br` | `br` | **362 KiB** |
| `gzip` | `gzip` | 457 KiB |
| `identity`（明确不压缩） | 无 | 1371 KiB（符合语义） |

### 5. API 变更

无端点变更，只有响应头与编码变化。

### 5. 边界与例外

1. **首次加载不变**（I1）：仍要下 354 + 19 KiB，只是第二次起免除。
2. **`index.html` 永不长缓存**（I2）：否则发版后用户仍用旧入口。
3. **blob / worker**：`chunk-subset-worker` 若被 worker 加载，缓存策略同样按 hash 判定。
4. **不做 mermaid 死重清理**（D5）：它们是按需 chunk，不加载不耗流量；只占镜像体积，属另一个议题。
5. **不改 `/scene/` 的服务方式**（不新增 `StaticFiles` 挂载）：统一走 `FileResponse` 已工作正常，加挂载会改变 SPA fallback 语义（D6）。

### 6. 迁移

无。发版后老用户的 `index.html` 会因 `no-cache` 立即拿到新引用，旧 hash 文件自然淘汰。

### 7. 前端

| 文件 | 改动 |
|---|---|
| `frontend/scene-app/vite.config.ts` | `entryFileNames` 改为带 hash（`assets/[name]-[hash].js`），删除「固定入口名」注释并说明新方案 |
| `frontend/scene-app/scripts/check-compat.mjs` | 体积门禁需按新文件名定位入口（当前按 `index.js` 硬编码） |

### 8. 测试清单

**判定层**：`/scene/` 路径的缓存策略判定函数（入口 / 带 hash chunk / assets 三分支；`..` 不越界）。

**接口层**：
- `/scene/index.html` → `no-cache, must-revalidate`
- `/scene/index.js`（若仍存在）→ `no-cache`
- `/scene/chunk-xxx-<hash>.js` → `immutable`
- `/scene/assets/x-<hash>.css` → `immutable`
- 主站 `/assets/*` 行为**不变**（回归）

**构建层**：`scene:build` 后产物中入口文件带 hash；`index.html` 引用正确；体积门禁仍能定位入口。

## 决策记录

| # | 议题 | 结论 | 依据 | 被否决项 | 代码落点 |
|---|---|---|---|---|---|
| D1 | `/scene/` 缓存策略 | 分层：入口 `no-cache`，带 hash 产物 `immutable` | 实测无任何缓存头是「每次重下」的直接原因 | 全站 `no-cache`（放弃 120 个 hash 产物的缓存收益）；全站 `immutable`（发版后入口不刷新） | `app.py` |
| D2 | 是否新增 `StaticFiles` 挂载 | **不** | 现有 `FileResponse` 路径已工作，加挂载会改变 SPA fallback 语义 | 加挂载（改动面大，收益仅是少量 Python 开销） | — |
| D3 | 入口 JS 是否带 hash | **带** | 354 KiB br 是最大单件，值得缓存；`index.html` 承担路径稳定性 | 保持固定名（每次必下 354 KiB） | `scene-app/vite.config.ts` |
| D4 | 是否拆 Excalidraw 引擎 chunk | **不** | 拆包要改 Excalidraw 的打包方式，风险高于收益；带 hash 后引擎也能被缓存，收益已拿到 | 拆引擎（收益边际，风险实在） | — |
| D5 | 是否清 mermaid 家族死重 | **不**（记录） | 按需 chunk 不加载不耗流量，只占镜像体积 | 本轮清理（与加载速度无关） | — |
| D6 | 服务方式 | 维持 `FileResponse` | 与 SPA fallback 同一路径，便于统一加头 | — | `app.py` |
| D7 | `/scene/` 压缩 | 在 `_spa_fallback` 内显式 gzip 回退 + 扩展 `BrotliStaticMiddleware` 前缀 | 实测 gzip 客户端拿到 1371 KiB 裸文件；`BaseHTTPMiddleware` 直接 return 会绕过内层压缩，属结构性缺陷，只能在返回处补 | 把 `/scene/` 从 `excluded_paths` 移除就够（实测无效：绕过的不是这一层） | `app.py`、`core/brotli_static.py` |

## Consequences

- **正向**：第二次起白板入口只需协商（304），**省 354 + 19 KiB 下载 + 1371 KiB JS 解析**；120 个 hash chunk 全部可长缓存。
- **负向**：无（只加响应头 + 改产物命名）。
- **风险与缓解**：入口被误设长缓存导致发版不生效 → `index.html` 固定 `no-cache`，且加接口测试钉住；体积门禁按新文件名找不到入口 → 门禁脚本同步更新并加断言。

## 行业对照

| 维度 | 常规做法 | 本设计 |
|---|---|---|
| SPA 入口 | `index.html` no-cache + 资产带 hash | 同（主站已如此，子应用补齐） |
| 子应用 / 微前端 | 同主站策略 | 同 |

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 白板子应用架构 | sandbox iframe + 独立构建 | 不变 | ADR 0203 |
| Brotli | `.br` 预压缩 | `index.js` 改名后 `.br` 产物同步（预压缩脚本按扩展名处理，自动跟随） | ADR 0220 |
| 浏览器基线 | chrome81 | 不变 | ADR 0026 |

## 落地状态

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/app.py` | `tests/test_scene_cache_headers.py` | `c8dd0078` |
| P1 | 已落地 | `frontend/scene-app/vite.config.ts`、`frontend/scene-app/scripts/check-compat.mjs` | `frontend/scene-app/scripts/check-compat.mjs` | `c8dd0078` |

## 交接

- 当前阶段：P0/P1 已落地，Status=Implemented；P2（`chunk-subset-shared` 是否每次加载）待浏览器实测
- 已完成：P0 分层缓存（`scene_cache_control`）+ **P0b `/scene/` 压缩协商**（gzip 客户端此前拿 1371 KiB 裸文件）+ P1 入口 JS 带 hash（`entryFileNames: assets/[name]-[hash].js`）+ 门禁脚本改为从 `index.html` 解析入口 + 15 条单测
- 下一步：在浏览器 Network 面板确认 `chunk-subset-shared.chunk-*.js`（br 591 KiB）是否每次编辑都会加载。若是，则它比入口 JS 更大，应另立需求处理（延迟到首次用到「自定义字体」时再加载）
- 待确认：P2（`chunk-subset-shared` 591 KiB br 是否每次加载）需在浏览器 Network 面板实测，不能猜
- 已知坑：①`index.html` **绝不能**长缓存（否则发版后跑旧引擎）；②`index.js` 固定名时也不能长缓存；③改 `entryFileNames` 后体积门禁脚本会找不到入口，必须同步改；④`.br` 预压缩按扩展名遍历，改名后自动覆盖，无需改脚本；⑤**`BaseHTTPMiddleware` 里直接 `return FileResponse` 会绕过内层压缩** —— `/scene/` 的 gzip 回退必须写在返回处，改中间件层级无效
- 最近一次全绿：`make pre-push` @ `c8dd0078`（2026-12-06）
