# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 文档
- 立项需求 0226 / ADR 0226《写路径连接占用与事务语义修正》（Proposed）：实测发现 9 个写函数「持有 session 又 `engine.begin()`」，每请求占 **2 个连接池位**（池 15 → 并发写 7 即饱和，第 8 个排队 15 s 后 500；直调 `bulk_create` 并发 16 时 p50 15008 ms、40/60 失败）。同时实测确认一个**长期未发现的数据一致性缺陷**：注释承诺「主行 + link 同一事务、失败全部回滚」，实际是两个独立事务 —— `engine.begin()` 抛错后 session 事务里的主行仍在库（`count=1`），产生孤立行。修法已验证：复用 `db.connection()` 后并发 64 下 470 ms/51 失败 → **0.5 ms/0 失败**。附 8 组对照实验排除其他解释（SQLite 锁仅 104 ms、busy_timeout 无差异、加池 5+10→64+64 均无改善、0 条慢 SQL），登记不变量 H80–H82。
- `docs/PERF_BASELINE.md` 新增「首屏时间的真实构成」（CDP 限速实测）：正常 first-paint **804 ms** / 屏蔽 entry JS 672 ms / 屏蔽 CSS 1632 ms / **注入骨架屏仅 784 ms（省 20 ms，2.5%）**。据此**实测否决**四条曾被列入候选的优化方向：首屏骨架屏（渲染阻塞在 CSS 下载与 JS 执行，骨架写进 HTML 不会让 CSS 更早到达，且首帧本来就不是白屏）、entry 拆并行 chunk（ES module 依赖链强制串行，数学上不成立）、HTML 内联关键资源（HTML 变 250 KiB 不可缓存，与 ADR 0224 的 immutable 分层缓存冲突）。同时记录一条**方法论教训**：曾从 `index.html` 的 `<div id="root"></div>` 是空的推断「首屏 848 ms 纯白屏」，实测首帧其实已是完整表单 —— 未验证的推断不能作为立项依据。附复现命令与「本地不限速测不出差异（DCL 仅 92 ms）」的前置条件。

### 修复
- 修 `scripts/verify_changed.py` 的缺口：它只认 `frontend/src/` 的 TS 改动，`frontend/tests/e2e/*.spec.ts` 的改动被当成「无 TS 变更」静默跳过 —— 改了 e2e 在本地毫无反馈，容易误以为已验证。现新增 `plan_e2e`：列出受影响的 spec 并给出可复制的 `pnpm e2e` 命令（不自动执行，Playwright 需要 webServer，超出 F1 内环职责），同时修正末行「nothing to run」与实际提示矛盾的问题。补 4 例单测。


## 历史版本

- [0.6.3](docs/releases/0.6.3.md)
- [0.6.2](docs/releases/0.6.2.md)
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
