# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 新功能
- 【新功能】关联图支持布局与备注持久化：节点坐标与备注写入新表 tables_graphnode，拖拽落点自动记忆、Inspector 可写备注（ADR 0187 P2）

### 修复
- 【文档】0203 的 I1 / I2 登记为 H76 / H77，白板 ADR 按全期落地口径置 Implemented（ADR 0203）
- 【测试】新增 `tests/test_documents_kind_single_entry.py`，用 AST 扫描守住「体裁判定只走 kind_of」
- 导入同名文件不再跨体裁覆盖：判据统一走 kind_of（ADR 0203 I1）
- 【发布】腾讯云部署的 PyPI 元数据轮询改为退避、窗口放宽到约 5 分钟：v0.5.12 的 Release 就卡在 60s 窗口内持续 404，部署变红需手动补跑（详见 `docs/DEPLOY_TENCENT.md`）


## 历史版本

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
