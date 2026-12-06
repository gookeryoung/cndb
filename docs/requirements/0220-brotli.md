# 需求卡片：Brotli 压缩（静态预压缩 + 运行时协商压缩）

> 需求原文与约束编号 C1..Cn 的唯一副本在本卡片，ADR 只引用不复制（H26）。

- 编号：0220（S2，方案见 `docs/adr/0220-brotli.md`）
- 来源 / 提出人：用户（健壮性 / 性能增强建议，批次 3 第 3 项）
- 日期：2026-12-06
- 关联 ADR：`docs/adr/0220-brotli.md`（Proposed，待评审）

## 需求原句（逐字）

> 批次 3：**Brotli**，需过 Chromium 81 门禁。

（上文为提案原文，逐字保留；本轮实现目标由下方 C1..Cn 收敛。）

## 可实施约束（C1..Cn）

| # | 需求句（原文片段） | 可实施约束 | 涉及模块 | 验收方式 |
|---|---|---|---|---|
| C1 | 「Brotli」 | 静态资源（`/assets/*`）走**构建期离线预压缩**（q11）产物；请求期只做内容协商选文件，不现场压缩 | `frontend/scripts/precompress-static.mjs`、`core/brotli_static.py` | 接口测试：响应字节数 == `.br` 文件大小（证明未现场压缩） |
| C2 | 「需过 Chromium 81 门禁」 | Brotli 自 Chrome 50 支持，不触碰 81 基线；但**必须保留 gzip 回退**（任何不支持 br 的客户端行为不变），并在前端门禁新增「`.br` 产物存在」断言 | `core/compression.py`、`frontend/scripts/check-browser-compat.mjs` | 单测：`Accept-Encoding: gzip` 下行为与现状逐字节等价；前端门禁缺 `.br` 即红 |
| C3 | 「收益」 | 动态响应 ≥1 KiB 按需压缩，**默认 brotli q5**（实测比 gzip-6 更小且更快） | `core/compression.py` | 单测：编码选择矩阵；实测对比数据记入 ADR |
| C4 | 「Win7 兼容」 | 用 `brotlicffi`（CFFI，无需编译器），不用 `brotli` C 扩展 | `pyproject.toml` | 依赖安装成功 + 压缩可解压往返 |
| C5 | 边界 | 不做：nginx brotli 模块、在线 q11、CDN 配置、图片 / 字体再压缩、预算口径改 brotli | — | 需求方确认 |

## 现状影响面（候选，待 ADR 核实）

| # | 疑似受影响能力 | 候选位置 | 备注 |
|---|---|---|---|
| 1 | 唯一的 `GZipMiddleware(minimum_size=1024)` | `app.py:211` | 静态与 API 统一 gzip，一个级别通吃 |
| 2 | 静态资源由 `StaticFiles` 直出 | `app.py:354` 附近 | 每个请求现场 gzip（618 KiB 的 `index-*.js` 每次约 13.8 ms） |
| 3 | 无预压缩产物 | `src/cndb/static` 下无 `.br` | 离线压缩收益完全没吃到 |
| 4 | nginx 缓存键已含 `Accept-Encoding` | `deploy/nginx/snippets/cndb-proxy.conf:30` | 已正确，多编码变体不会串（不需改） |
| 5 | 无 brotli 依赖 | `pyproject.toml` | 需新增 |
| 6 | 前端首屏预算按 gzip 计量 | `frontend/scripts/bundle-budget.mjs` | 预算口径不应改（上限不是预期） |
| 7 | Chromium 81 门禁只查 CSS / JS 语法 | `frontend/scripts/check-browser-compat.mjs` | 不覆盖传输编码，需另加断言 |

## 实测数据（本轮）

| 指标 | 值 |
|---|---|
| top8 chunk 原始 | 4,983,112 B |
| gzip-9 | 1,471,480 B |
| brotli-q11 | 1,230,486 B |
| brotli 相对 gzip | **再省 235.3 KiB（16.4%）** |

单文件（`index-*.js`，618 KiB）：gzip-6 13.82 ms / 205,629 B；**brotli-q5 9.03 ms / 192,309 B**；brotli-q11 617.77 ms / 173,508 B。

## 未决问题

- [x] 静态资源怎么压：**构建期 q11 离线**。见 ADR D1。
- [x] 是否保留 gzip：**必须保留**。见 ADR D2。
- [x] 动态响应用哪级：**q5**（比 gzip-6 更快更小）。见 ADR D3。
- [x] `brotli` vs `brotlicffi`：**`brotlicffi`**（Win7 路线）。见 ADR D4。
- [x] 预算口径是否改：**不改**，仍 gzip。见 ADR D5。
- [ ] 需求方确认卡片与 ADR（S2：需求确认 + ADR 评审，H5）

## 卡点

- [x] 每条需求句都有 C 编号约束（无遗漏、无「待定」）
- [ ] 未决问题全部有结论，需求方确认（等人工确认后进入实现，H5）
