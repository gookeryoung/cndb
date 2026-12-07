# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 测试
- **【测试】`examples/backups` 补齐 0.7.0 备份，兼容性回归覆盖到 ADR 0226/0227 后的 head**：按当前 head（schema `7c1d2e3f4a5b`）`cndb seed` 生成演示数据后 `cndb backup --no-uploads` 归档为 `cndb-backup-0.7.0-v1-20261207T044306Z.tar.gz`（native + 内嵌 sqlalchemy 兜底，**109 张表 / 4083 行**）。相比 0.5.13 多一张 `core_ratelimit`（ADR 0227 P0 的跨进程限流表）—— 正是本轮需要回归的新增形态。`tests/test_legacy_backup_compat.py` 参数化自动纳入，49 例全绿（7 归档 × 7 用例）。

### 修复
- 深色主题下概览页 / 团队列表等原生按钮行的文字不可见：根因是引用了一批**从不存在**的 CSS 变量（`--cn-text` / `--cn-text-tertiary` / `--cn-space-2xs` / `--cn-radius-md` / `--cn-shadow-sm` / `--cn-primary` / `--cn-status-*`），声明作废后 `color` 落回 UA 的黑色——浅色主题下黑字≈正文看不出来，深色主题就是黑字压黑底。修正全部 21 处引用，并给原生 `<button>` 加 `color`/`font` 继承基线（漏写 color 只会退化成正确颜色），`tokens.test.ts` 新增「`var(--cn-*)` 必须有定义」守卫防复发。
- 修 `.gitignore` 的过宽规则：`*backup-*.tar.gz` 会连 `examples/backups/` 下**故意入库**的兼容性回归样本一起忽略（既有 6 个归档当初靠 `git add -f` 绕过，新归档则静默漏掉）。加 `!examples/backups/cndb-backup-*.tar.gz` 例外并注明原因，避免以后新增样本时以为已提交实际未入库。
- 修 e2e `dashboard-p3.spec.ts` 的下拉选择时序（CI shard 1 实测偶发：选了「员工表」但字段仍是「销售额」）：`pickSelectOption` 原实现点开下拉后立即点 `.first()`，而属性面板的选项是按目标工作区异步拉取的——下拉尚未展开/未过滤完时点击会命中旧项。改为先 `expect(option).toBeVisible()` 等目标项出现，点完再断言「下拉已收起」且「触发器显示目标值」，避免「点了但没生效」静默通过。连跑 3 轮（19+18+18 次）全绿。
- 修 e2e `tables-permissions.spec.ts` 的缓存时序竞态（CI shard 3 实测 -4294967296 次失败，本地 `--repeat-each=6` 稳定复现 1 次）：表列表有 5s 进程内缓存，权限写入后 `_invalidate_table_list_cache` 会主动失效，但「失效」与「读缓存」之间仍有极窄窗口——读请求若在 clear 之前取到条目，会把旧快照返回完，单次断言因此偶发失败。改为 `expect.poll` 等最终一致（10s 超时），并在管理员 `read_role` 断言上同样处理。连跑 3 轮（8+9+9 次）全绿。**这是测试时序问题，不是权限缺陷** —— 同场景的接口级复现脚本显示 `read_role` 正确从 `""` 变为 `"owner"`。


## 历史版本

- [0.7.0](docs/releases/0.7.0.md)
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
