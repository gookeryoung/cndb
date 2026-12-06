# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 性能
- 放弃旧平台兼容（ADR 0225 阶段一）：`pyproject.toml` 移除 4 项 `sys_platform` 上限并删掉 5 对双行 marker，`pydantic` 2.6.4 → 2.14.4、`pydantic-settings` 2.2.1 → 2.16.4、`bcrypt` 3.2.2 → 5.1.0、`cryptography` 42.0.5 → 51.0.1（`fastapi` 保持 0.125 / `starlette` 保持 0.50，阶段二实测 API 净负故不做）。真机实测：进程内存 253 → **155 MiB**、冷启动 2.594 → **1.712 s**、**13 个 API 端点 p50 全部更低（−6.2% ~ −32.1%）**，含 JSON parse −32% / dump −30%。依赖审计白名单 56 → **49 条**（cryptography 7 条 CVE 实测已修复，由审计脚本自动识别）。新增 `scripts/check_deps_policy.py` 门禁（H78）防止「同包双行 + marker」回流，已实测注入老写法会报红。

### 文档
- 回填 ADR 0225 落地状态与实测数据（P0–P2 全部落地、Status 转 Implemented）；`docs/PERF_BASELINE.md` 交付表补「依赖抬版」一行（内存 −39% / 启动 −34% / 13 个端点 p50 全线更低 / 白名单 56→49），并把「fastapi 0.165 + starlette 1.10」列入已否决方向（API 净负）。
- 修正 ADR 0225 的方案：补测「只升 pydantic 一组（fastapi 保持 0.125）」后实测结论反转 —— 内存 253 → 152 MiB（−40%）、冷启动 2.59 → 1.86 s（−28%）、**13 个 API 端点 p50 全线 −8~−32%**（含 JSON parse −32%）。据此拆成两阶段：阶段一（升 pydantic/pydantic-settings/bcrypt/cryptography 4 项）为净收益采纳；阶段二（再升 fastapi 0.165 + starlette 1.10）内存启动更优但 API 全线 +5~27%，按「无预期性能收益则回退」判据回退不采纳。安全债务口径同步收窄为 cryptography 7 条（starlette 5 条需阶段二，本次保留）。附踩坑记录：**不能用单端点判断性能** —— 初测只看 `/api/health` 得出「+23% 变慢」，而它几乎不经过 pydantic，测不出真实收益。
- 立项需求 0225 / ADR 0225《放弃 Win7 兼容》（Proposed，待评审）：基于三组配置 A/B 实测给出收益与代价 —— 进程内存 253 → 130 MiB（−49%）、冷启动 2.59 → 1.32 s（−49%，其中 `mount_routes` −77%）、`openapi.json` 首次生成 −62%；**实测否决**三项预期收益（bcrypt 3.2.2 vs 5.1.0 持平、JWT 无差异、导入吞吐 −3.6%）；代价是 API p50 全线 +5~27%，归因实验证明元凶是 fastapi 0.165 + starlette 1.10 而非 pydantic（只升 pydantic 仅 +3%），且 starlette 1.10 与 fastapi 0.125 实测不兼容，「只升 pydantic 保持低风险」这条路不存在。同时实测确认 cryptography 51.0.1 + starlette 1.10.0 零已知漏洞，白名单里因 Win7 上限而豁免的 12 条 CVE 可真正修复。附 D2 验收门槛与 D8 回退顺序待人工拍板。


## 历史版本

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
