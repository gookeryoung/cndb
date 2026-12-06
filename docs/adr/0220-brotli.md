# ADR 0220: Brotli 压缩（离线预压缩静态资源 + 运行时小响应按需压缩）

Status: Implemented
Date: 2026-12-06
Related: `src/cndb/app.py`、`src/cndb/core/config.py`、`pyproject.toml`、`deploy/Dockerfile.prod`、`deploy/nginx/snippets/cndb-proxy.conf`、`frontend/scripts/bundle-budget.mjs`、`frontend/scripts/check-browser-compat.mjs`、`docs/adr/0026-chrome81-compat.md`、`docs/adr/0218-concurrency-model.md`
需求卡片: `docs/requirements/0220-brotli.md`（需求原文与约束编号的唯一副本）

> 需求变更时**先改本 ADR 再改代码**：删去失效的口径行 / 现状条目 / 决策 D 行 / 测试与分期，不留「历史方案」「以后备用」段落。ADR 被新方案替代或需求作废时**直接删除本文件**，同步删除 `docs/adr/README.md` 索引行与代码 / 文档中的引用，不保留 `Superseded` / `Deprecated` 文档；编号不复用。

## 口径（需求 → 设计落点）

| 卡片约束 # | 需求片段（引用） | 本设计的落地 |
|---|---|---|
| C1 | 「Brotli」 | 静态资源（`/assets/*`）**构建期离线预压缩**成 `.br`；运行时只做内容协商与文件选择，不压缩（D1） |
| C2 | 「需过 Chromium 81 门禁」 | Brotli 的 `Accept-Encoding: br` 支持始于 Chrome 50，Chromium 81 无风险；但**必须保留 gzip 回退**给不支持 br 的客户端（D2） |
| C3 | 「API JSON 收益」 | 运行时对 ≥1 KiB 的动态响应按需压缩，**默认用 brotli q5**：实测比 gzip-6 更小且更快（D3） |
| C4 | 「Win7 兼容」 | 走 `brotlicffi`（CFFI，与 bcrypt 3.x 同一条 Win7 安全路线），按 `sys_platform == 'win32'` 钉版（D4） |
| C5 | 边界 | 不做：nginx 侧 brotli 模块、大响应 brotli q11 在线压缩（617 ms/618 KiB，会打死单 worker）、CDN 配置、图片 / 字体再压缩 | — |

## Context

现状逐条核对（以代码为准；体积数据为本轮实测）。

| # | 现状 | 位置 | 影响 | 与卡片的关系 |
|---|---|---|---|---|
| 1 | 仅 `GZipMiddleware(minimum_size=1024)` | `app.py:211` | 静态资源与 API JSON 统一走 gzip；gzip 是「一个压缩级别通吃」 | 确认（C1/C3） |
| 2 | 静态资源由 `FastAPI` 的 `StaticFiles` 直出 | `app.py:354` 附近 | 每个请求都**现场 gzip**，618 KiB 的 `index-*.js` 每次约 13.8 ms CPU（单 worker 下是真实占用） | 确认（C1） |
| 3 | 静态资源无预压缩产物 | `find src/cndb/static -name '*.br'` 为空 | 离线压缩的收益完全没吃到 | 确认（C1） |
| 4 | nginx 缓存键已含 `Accept-Encoding` | `deploy/nginx/snippets/cndb-proxy.conf:30` | **多编码变体不会串**（这一条已经做对了，本轮不用改） | 排除：无需改造 |
| 5 | 无 brotli 依赖 | `pyproject.toml` | 需要新增；`brotli`（C 扩展）与 `brotlicffi`（CFFI）二选一 | 确认（C4） |
| 6 | 前端首屏预算按 gzip 计量 | `frontend/scripts/bundle-budget.mjs` | 预算口径是 gzip 字节；换 brotli 后真实传输更小，**预算不能因此放宽** | 新增：预算是上限不是预期 |
| 7 | Chromium 81 兼容门禁存在 | `frontend/scripts/check-browser-compat.mjs` | 该门禁只查 CSS / JS 语法，**不覆盖传输编码**；需要另加断言 | 确认（C2） |

**实测数据**（本轮，`src/cndb/static/assets` 最大的 8 个 chunk）：

| 指标 | 值 |
|---|---|
| 原始 | 4,983,112 B |
| gzip-9 | 1,471,480 B |
| brotli-q11 | 1,230,486 B |
| brotli 相对 gzip | **再省 235.3 KiB（16.4%）** |

单文件压缩成本（`index-*.js`，618 KiB）：

| 级别 | 体积 | 耗时 |
|---|---|---|
| gzip-6 | 205,629 B | 13.82 ms |
| gzip-9 | 205,187 B | 16.41 ms |
| **brotli-q5** | **192,309 B** | **9.03 ms** |
| brotli-q11 | 173,508 B | 617.77 ms |

**关键发现**：**brotli q5 同时优于 gzip-6（更小 6.5% 且快 35%）**；q11 只在离线预压缩时可用。

设计目标（不变量）：

- **I1 客户端兼容不退化**：任何支持 gzip 的客户端行为与今天**逐字节等价**；不支持 br 的客户端永远拿不到 `.br`。
- **I2 压缩不增加请求期 CPU**：静态资源走预压缩产物，请求期零压缩；动态响应默认 q5（比现状 gzip 更快）。
- **I3 产物与源同源**：`.br` 必须由构建步骤从同一份 `dist` 生成，不手工维护，不提交进仓库。
- **I4 预算口径不变**：`bundle-budget.mjs` 的 gzip 预算**不下调也不放宽**，brotli 收益体现为真实传输量而非新预算。

> 跨需求长期生效的不变量须在 ADR `Proposed → Accepted` 前登记入 [CONSTRAINTS.md](../CONSTRAINTS.md)。**I1 建议登记**（可判定且是安全属性）；I2–I4 由单测/脚本覆盖即可。

## Decision

### 1. 数据模型

无新表 / 无新列 / 无迁移。`.br` 文件是构建产物，与 `dist/` 同一生命周期，`Makefile` 的 `frontend-build` 负责生成与同步到 `src/cndb/static`。

### 2. 静态资源：离线预压缩 + 内容协商

| 环节 | 做法 |
|---|---|
| 生成 | `vite.config.ts` 的 `sync-static` 插件在复制前用 `frontend/scripts/precompress-static.mjs`（Node 内置 `zlib.brotliCompressSync`，q11）为 `.js` / `.css` / `.svg` / `.json` 等生成 `<name>.br` |
| 存储 | 与源文件同目录（`dist/assets/x.js` + `dist/assets/x.js.br`），同步进 `src/cndb/static` |
| 选择 | 新中间件 `BrotliStaticMiddleware`：路径落在 `/assets/` 且 `Accept-Encoding` 含 `br` 且 `<path>.br` 存在 → 直接返回 `.br` 并设 `Content-Encoding: br`、`Vary: Accept-Encoding` |
| 回退 | 其余情况**原样交给现有 `StaticFiles`**（含 gzip 中间件路径），行为不变 |
| 不发 | 不生成 `.br` 的响应绝不声称 `br`（I1） |

`.br` 文件不进 git（`.gitignore` 已覆盖 `src/cndb/static`？见落地时核实；若未覆盖则显式加）。

### 3. 动态响应：替换 GZip 为「协商式压缩」

新中间件 `NegotiatedCompressionMiddleware` 取代 `GZipMiddleware`：

- `minimum_size` 沿用 1024；
- 客户端 `Accept-Encoding` 含 `br` → brotli **q5**；否则含 `gzip` → gzip；
- 两者都不含 → 不压缩；
- 始终设置 `Vary: Accept-Encoding`。

**为什么 q5 而不是 q11**：实测 q5 比 gzip-6 更快（9.03 ms vs 13.82 ms）且更小，在线路能稳定赢；q11 慢 68 倍，是单 worker 的灾难（与 ADR 0218 的并发限制直接冲突）。

### 4. 依赖

| 平台 | 依赖 | 理由 |
|---|---|---|
| 全部 | `brotlicffi>=1.1.0` | CFFI 实现，**不需要 C 编译器**、不依赖 MSVC 运行时；与 bcrypt 3.x 同一条 Win7 安全路线 |
| 不用 | `brotli`（C 扩展） | 上游 wheel 在 Win7 上有 `ProcessPrng` 一类缺失风险（与 bcrypt 4.x 同源问题）；本项目有明确的 Win7 钉版传统 |

**实测更正**：`brotlicffi` **只**提供 `brotlicffi` 模块名，**不会**以 `brotli` 之名导入（社区常见误解 —— `brotli` 与 `brotlicffi` 是两个独立发行版，前者才是 C 扩展）。因此代码统一 `import brotlicffi as brotli`，且 **`brotli` 与本项目无关，不要装**（两者同时存在会让人误以为装错）。

### 5. API 变更

无端点变更。响应头行为：

| 场景 | 今天 | 之后 |
|---|---|---|
| `/assets/*.js`（支持 br） | `gzip` | **`br`**（预压缩，零 CPU） |
| `/assets/*.js`（仅 gzip） | `gzip` | `gzip`（不变） |
| `/api/*` ≥1 KiB（支持 br） | `gzip` | **`br`**（q5） |
| `/api/*` ≥1 KiB（仅 gzip） | `gzip` | `gzip`（不变） |
| `/api/*` <1 KiB | 不压缩 | 不压缩（不变） |

### 6. 边界与例外

1. **不压缩已压缩格式**：`.png` / `.jpg` / `.woff2` / `.pdf` 等一律跳过（压缩几乎无收益，白烧 CPU）。按 `Content-Type` 与扩展名双判。
2. **Range 请求不压缩**：静态资源若带 `Range`（视频 / 大文件分段），预压缩产物不参与，原样透传。
3. **`HEAD` 请求**：返回与 `GET` 一致的头部，但不发体。
4. **客户端声称 br 但服务端无 `.br`**：直接走回退路径，**不现场压缩**（I2）。
5. **nginx 不动**：现有 `proxy_cache_key` 已含 `Accept-Encoding`（Context #4），多编码变体不会串。

### 7. 迁移

无 alembic 迁移。部署侧新增一个可选环境变量 `BROTLI_STATIC_ENABLED`（默认 `true`）。**存量部署零改动**：镜像构建时已生成 `.br`，运行时自动生效；不需要 `nginx` 侧开模块。

### 8. 前端

| 层 | 文件 | 改动 |
|---|---|---|
| 构建 | `Makefile`（`frontend-build` 目标） | 末尾调用 `frontend/scripts/precompress-static.mjs` 生成 `.br` |
| 门禁 | `frontend/scripts/check-browser-compat.mjs` | 新增断言：`dist` 内每个 `.js`/`.css` 都有对应 `.br`（缺了说明预压缩步骤没跑） |
| 预算 | `frontend/scripts/bundle-budget.mjs` | **不改口径**（I4）。仅在输出里额外打印一行 brotli 实测值（只读参考，不参与 FAIL） |

### 9. 测试清单

**判定层（单测）**：
- `pick_encoding(accept_encoding, has_br)` 的选择矩阵：`br` / `gzip, br` / `gzip` / 空 / `br;q=0` / `*`；
- q 值解析：`br;q=0.5, gzip;q=0.9` 必须选 gzip；
- 不压缩清单：`image/png`、`font/woff2` 等。
- 静态选择：`.br` 存在 + 支持 br → 返回 `.br`；`.br` 缺失 → 回退；`Range` → 不返回 `.br`。

**接口层**：
- `/assets/*.js` 在 `Accept-Encoding: br` 下返回 `Content-Encoding: br` 且**字节数与 `.br` 文件一致**（证明没现场压缩）；
- 同一路径在 `Accept-Encoding: gzip` 下仍是 gzip；
- `/api/health`（小响应）不压缩；
- 一个 ≥1 KiB 的 JSON 响应在 br / gzip / 无编码三种请求下的头与体积。

**迁移 / 备份**：无改动（结构测试：`.br` 不出现在备份 manifest）。

**前端门禁**：`check-browser-compat` 的新断言（缺 `.br` 即红）。

**e2e**：不需要新增（传输编码不是交互行为）；既有 e2e 全绿即证明前端未受影响。

### 10. 分期

| 期 | 内容 | 风险 |
|---|---|---|
| **P0** | `NegotiatedCompressionMiddleware`（替换 GZip）+ `pick_encoding` 判定 + 单测 | 中（动到**所有**响应的压缩路径，必须证「gzip 客户端零变更」） |
| **P1** | `precompress-static.mjs` + 构建接线 + `BrotliStaticMiddleware` + 前端门禁断言 | 中（静态资源是首屏关键路径） |
| **P2** | 部署文档 + 实测数据记录 + ADR 落地表回填 | 低 |

## 决策记录（唯一决策台账）

| # | 议题 | 结论 | 依据 | 被否决项（及理由） | 代码落点 |
|---|---|---|---|---|---|
| D1 | 静态资源怎么压 | **构建期离线预压缩 q11**，请求期只选文件 | 请求期压缩是纯浪费（内容不变、每次重算）；q11 的 618 ms 只付一次 | 请求期 brotli（每次请求都烧 CPU，单 worker 下直接拖垮） | `frontend/scripts/precompress-static.mjs`、`core/brotli_static.py` |
| D2 | 是否保留 gzip | **必须保留**，作为回退路径 | 兼容性是安全属性：任何不支持 br 的客户端（含用户脚本、旧爬虫、curl 默认配置）都必须拿到可读响应 | 只发 br（不支持的客户端会拿到二进制垃圾） | 中间件回退分支 |
| D3 | 动态响应用哪一级 | **brotli q5** | 实测：比 gzip-6 小 6.5% 且快 35%（9.03 ms vs 13.82 ms） | q11（617 ms，慢 68 倍，与 ADR 0218 单 worker 现实冲突）；q1（更快但比 gzip 还大） | `core/compression.py` |
| D4 | 用 `brotli` 还是 `brotlicffi` | **`brotlicffi`** | CFFI 实现无需编译器、不绑 MSVC 运行时；与 bcrypt 3.x 同一条 Win7 路线（项目已有此传统） | `brotli`（C 扩展 wheel 在 Win7 有 `ProcessPrng` 风险，与 bcrypt 4.x 同源） | `pyproject.toml` |
| D5 | 预算口径是否改成 brotli | **不改**，仍是 gzip | 预算是「防劣化上限」，口径一变所有历史基线失去可比性；brotli 收益体现为真实传输量 | 改成 brotli 计量（历史基线全部失效，且会诱导放宽） | `bundle-budget.mjs`（不改逻辑） |
| D6 | nginx 侧要不要开 brotli 模块 | **不要** | 应用层已经产出 `.br`，nginx 的 `gzip on` 已关闭对上游 `Content-Encoding` 的二次处理；额外模块增加镜像体积与编译复杂度，收益为 0 | 编译 nginx brotli 模块（纯增运维成本） | 无 |
| D7 | 不支持 br 时静态资源是否现场压 | **不压**，回退到既有 gzip 路径 | 回退路径本来就存在且工作正常（今天的全部流量都走它），没有理由为少数客户端新增一条现场压缩分支 | 现场 brotli（多一条热路径，收益仅覆盖少数客户端） | 中间件回退分支 |
| D8 | 是否压缩图片 / 字体 | **不压** | 已是压缩格式，再压几乎无收益但照烧 CPU | 无差别压缩（纯浪费） | 不压缩清单 |

门禁：`Proposed` → `Accepted` 前本表不得有「待定」；结论只在本书出现，别处只引用编号。

## Consequences

- **正向**：静态资源首屏传输再降 16.4%（top8 大 chunk 实测 235 KiB）；**请求期 CPU 反而下降**（预压缩 + q5 比 gzip-6 快）；gzip 回退保证零兼容风险。
- **负向**：多一个依赖（`brotlicffi`）与约 22 MB 静态目录的 `.br` 副本（实际只增约 5 MB）；构建时间增加（q11 离线压缩）。
- **风险与缓解**：中间件替换动到所有响应 → 用「gzip 客户端行为逐字节等价」的接口测试兜底；`.br` 未生成 → 前端门禁新增断言直接红。

## 行业对照

| 维度 | nginx 默认 | 主流 CDN | 本设计 |
|---|---|---|---|
| 静态压缩 | 现场 gzip | 边缘 brotli + gzip 双变体 | **构建期 br(q11) + 运行时 gzip 回退** |
| 动态压缩 | gzip on | brotli 在线 | brotli q5（更快更小） |
| 兼容回退 | gzip | gzip | gzip（同一路径） |

来源：MDN `Accept-Encoding` / `Content-Encoding`、Chrome 平台状态（Brotli 自 Chrome 50）、nginx `ngx_http_gzip_module` 文档。

## 与既有 ADR 的关系

| 轴 | 载体 | 决定 | 由谁 |
|---|---|---|---|
| 浏览器兼容基线 | Chromium 81 门禁 | Brotli 不触碰该基线（Chrome 50 起支持）；门禁新增「`.br` 产物存在」断言 | ADR 0026 |
| 单 worker 现实 | `workers=1` 是天花板 | 在线压缩只能选 q5（q11 会打死单进程） | ADR 0218 |
| 首屏预算 | gzip 计量 | 口径不变，brotli 收益不进预算 | — |
| nginx 缓存 | 缓存键含 `Accept-Encoding` | 不变（已正确） | 部署文档 |

## 落地状态（随实现更新）

| 期 | 状态 | 代码落点 | 测试 | 提交 |
|---|---|---|---|---|
| P0 | 已落地 | `src/cndb/core/compression.py`（新增）、`src/cndb/app.py`、`src/cndb/core/config.py`、`pyproject.toml` | `tests/test_compression.py` | `8a3b4fa7` |
| P1 | 已落地 | `frontend/scripts/precompress-static.mjs`（新增）、`src/cndb/core/brotli_static.py`（新增）、`Makefile`、`frontend/scripts/check-browser-compat.mjs` | `tests/test_brotli_static.py`、`frontend/scripts/precompress-static.test.mjs` | `8a3b4fa7` |
| P2 | 已落地 | `docs/DEPLOY_TENCENT.md`、本 ADR | `docs/DEPLOY_TENCENT.md`（文档本身即产物） | `8a3b4fa7` |

> 状态只取「未开始 / 进行中 / 已落地」。标「已落地」的期必须有代码落点与测试文件；全期落地后由人确认 `Status` 是否改 `Accepted` / `Implemented`。

## 交接（会话结束更新）

- 当前阶段：P0/P1/P2 全部落地，Status=Implemented（需求方已确认）
- 已完成：现状核对 7 条；**实测数据**（top8 chunk：brotli 比 gzip 再省 235 KiB / 16.4%；q5 比 gzip-6 更快更小；q11 617 ms 只能离线用）；决策 8 条；分期 3 期
- 下一步：无。若将来要更激进，可评估「静态资源同时产 gzip 预压缩」以彻底免除请求期压缩
- 已知坑：①**q11 绝不能进请求路径**（617 ms/618 KiB）；②`brotlicffi` **不**提供 `brotli` 模块名（实测），代码统一 `import brotlicffi as brotli`；不要把 `brotli`（C 扩展）也装进来混淆；③`.br` 是构建产物，别提交进 git；④nginx 的 `proxy_cache_key` 已含 `Accept-Encoding`，**不要**再动（动了会串变体）；⑤图片/字体不进压缩清单；⑥预算口径不改（D5），brotli 收益只体现在真实传输量
- 最近一次全绿：`make pre-push` @ `8a3b4fa7`（2026-12-06）
