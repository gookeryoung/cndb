# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 修复
- 同类修复补一处：e2e `user-password.spec.ts` 的「账号安全」tab 同样在懒加载 `SettingsModal` 挂载前就被点击（同一 shard 3 的 flaky 根因）。改为先等 `role=dialog` 与 tab 可见。全文已扫：其余 `getByRole("tab")` 处或已等待可见、或是工作区 tab（非弹窗），无同类残留。
- 修 e2e `typography.spec.ts` 与懒加载弹窗的竞态：`openThemeTab` 点完「个人设置」立即点「主题」tab，而 `SettingsModal` 是 lazy chunk，机器慢时那次 click 打在还不存在的元素上（2026-12-06 CI shard 3 实测 flaky：首跑红、retry 通过，被 `--fail-on-flaky-tests` 正确报出）。改为先等 `role=dialog` 可见再点 tab。
- `scripts/bench_perf.py` 新增索引收益 A/B 段（`bench_index_gain`）：同一查询在无索引 / 有索引下对比并标注是否用上索引，实测复现 ADR 0221 结论（范围+排序 7.6×、`LIKE` 系 0.8~0.9× 且仍 SCAN）。修基准脚本的连接复用缺陷：SQLAlchemy 池化连接会缓存 SQLite 查询计划，导致 `CREATE INDEX` 后 `EXPLAIN` 仍返回旧 SCAN 计划（表现为加速比对但 `uses_index` 恒 False），改为每次采样用 NullPool 新连接。
- 补 `query.py` 的既有覆盖缺口（长期只有 88%，因从未进过 `make cov-changed` 改动集而未被发现）：新增 `tests/test_lookup_condition_branches.py` 覆盖 lookup 条件编译的 20+ 个操作符分支（多值/单值语义、`in` 空列表恒假、未知操作符恒不匹配等），覆盖率提到 96.5%。同时修 `classify_index_name` 的分类错误：物理表名含 `_filter_` 时（如 `t_filter`），其 lookup 索引会被误判为过滤索引，导致淘汰过滤索引时可能删掉 lookup 索引 —— 改为 `_lk_`/`_match_`/`_sort_` 先判、`_filter_` 最后。

### 性能
- 修 `/scene/` 的压缩遗漏（ADR 0224 D7，实施期实测发现）：白板子应用走 SPA fallback 的 `FileResponse`，而 `_spa_fallback` 是 `BaseHTTPMiddleware` 直接 return、不经过 `call_next`，因而**绕过了协商式压缩** —— br 客户端能命中预压缩产物（362 KiB），但 **gzip 客户端拿到 1371 KiB 裸文件**。现扩展 `BrotliStaticMiddleware` 前缀到 `/scene/`，并在 `_spa_fallback` 的 `FileResponse` 分支显式做 gzip 回退。实测三路径：br 362 KiB / gzip 457 KiB / identity 1371 KiB（符合语义）。
- 白板编辑器加载提速（ADR 0224）：`/scene/` 此前**完全没有 Cache-Control**（`_spa_fallback` 只处理 `/assets/` 与 `.html`，而子应用走 404 分支的 `FileResponse`），导致每次进白板都要重新下载入口 JS（br 354 KiB）并重新解析 1371 KiB。现按「入口 `no-cache`、带内容 hash 的产物 `immutable` 一年」分层补缓存，并让入口 JS 也带 hash（`assets/[name]-[hash].js`，`index.html` 承担路径稳定性，`SCENE_APP_PATH` 不变）—— 第二次起只需一次几百字节的 HTML 协商。同步修 scene 体积门禁：改为从 `index.html` 解析入口，不再硬编码 `index.js`（否则入口改名后门禁会静默失效）。
- 收口深色主题的「属性选择器兜底层」（ADR 0223）：3 个组件共 10 处硬编码颜色改用既有 CSS 变量（`--cn-bg-subtle` / `--cn-border-soft` / `--cn-bg-warning-subtle`，后者早已在 10 个主题块里定义），相应删除 105 条已死的 `[style*=]` 覆盖选择器（281→176），`index.css` 189.3 → 183.9 KiB。删除前用脚本验证「被删选择器覆盖的 12 个颜色在组件里已无纯硬编码残留」。剩余 176 条所覆盖的颜色仍有真实硬编码（含 antd 内部渲染），需先改对应组件才能删。
- Inter 改用 variable 字体（ADR 0222）：一个 47.1 KiB 的 `wght` 文件覆盖 100-900 全部字重，替代 4 个静态字重（94.5 KiB），一次会话少下载 47.4 KiB（−50%）；首屏总传输 371.11 → 324.28 KiB。同时修掉首屏字体预算的口径缺陷：带 `unicode-range` 且不含基本拉丁的 `@font-face`（cyrillic / greek / latin-ext 等）不再计入首屏，此前 variable 字体的多语言声明被误算，误报约 191 KiB。
- ADR 0221 P0–P2 落地：用户实际用过的**等值 / 范围**过滤条件现在会自动建索引（实测 20~99× 提速）。白名单只收可下推的 op —— `LIKE` 系（包含 / 开头是 / 结尾是）实测建索引后仍是全表扫（SQLite 默认 `case_sensitive_like=OFF`），故明确排除，避免纯写放大。建索引走后台线程（请求只投递，不阻塞本次查询），行数低于 5000 不建，每表最多 4 个并按 LRU 淘汰，lookup 索引永不参与淘汰。

### 文档
- 补测并更新 `docs/PERF_BASELINE.md`：新增白板编辑器加载实测（首次 11 个请求、入口 354 KiB br、`chunk-subset-shared` 零请求证实懒加载正确）；把 4 项「仍开放」逐项量化后归入「已实测否决」（剩余 176 个 `[style*=]` 只在深色主题生效故默认主题零开销、OFFSET 40000 仅 5.17ms、tables_list 3.84ms、HTTP/2 边际）；补充 ADR 0224 的交付条目。
- 新增 `docs/PERF_BASELINE.md`：把本轮所有实测数据（索引收益 A/B、端到端 API、写入吞吐、首屏体积）+ 复现命令 + **已被实测否决的方向**（路由层拆分 / react-dom / 中文字体 / Outfit variable / COUNT 缓存 / synchronous 调优 / q11 在线压缩 / LIKE 系索引）沉淀成可复用基线，避免下次从零调研。
- ADR 0221（过滤字段自动索引）立项草案，附本轮 50k 行实测：等值过滤 99×、范围+排序 20×，但 `LIKE` 系（`starts_with` / `contains`）建索引后**仍是全表扫**（SQLite 默认 collation 所致），因此白名单只收可下推 op，`LIKE` 系明确排除。设计要点：后台惰性建索引（请求线程只投递，避免 DDL 拖慢查询）、小表阈值 5000 行、4 个/表上限复用 ADR 0219 的 LRU 淘汰。


## 历史版本

- [0.6.1](docs/releases/0.6.1.md)
- [0.6.0](docs/releases/0.6.0.md)
- [0.5.13](docs/releases/0.5.13.md)
- [0.5.12](docs/releases/0.5.12.md)
- [0.5.11](docs/releases/0.5.11.md)
- [0.5.0](docs/releases/0.5.0.md)
- [0.2.7](docs/releases/0.2.7.md)
- [0.2.6](docs/releases/0.2.6.md)
- [0.2.5](docs/releases/0.2.5.md)
- [0.2.4](docs/releases/0.2.4.md)
- [0.2.3](docs/releases/0.2.3.md)
- [0.2.2](docs/releases/0.2.2.md)
- [0.2.1](docs/releases/0.2.1.md)
- [0.2.0](docs/releases/0.2.0.md)
- [0.1.14](docs/releases/0.1.14.md)
- [0.1.13](docs/releases/0.1.13.md)
- [0.1.12](docs/releases/0.1.12.md)
- [0.1.11](docs/releases/0.1.11.md)
- [0.1.10](docs/releases/0.1.10.md)
- [0.1.9](docs/releases/0.1.9.md)
- [0.1.8](docs/releases/0.1.8.md)
- [0.1.7](docs/releases/0.1.7.md)
- [0.1.6](docs/releases/0.1.6.md)
- [0.1.5](docs/releases/0.1.5.md)
- [0.1.4](docs/releases/0.1.4.md)
- [0.1.3](docs/releases/0.1.3.md)
- [0.1.2](docs/releases/0.1.2.md)
- [0.1.1](docs/releases/0.1.1.md)
- [0.1.0](docs/releases/0.1.0.md)
