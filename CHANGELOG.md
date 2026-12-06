# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 文档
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
