# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 修复
- 导入同名文件不再跨体裁覆盖：判据统一走 kind_of（ADR 0203 I1）
- **【修复】腾讯云部署不再因 PyPI 元数据传播延迟而变红**：`deploy-tencent.yml` 解析 wheel 元数据原来是 4 次 ×15s（窗口 60s）；v0.5.12 的 Release 就卡在这个窗口——`Build & Publish PyPI` 已 success，但元数据 60s 内一直 404，部署 job 变红、需 `gh workflow run deploy-tencent.yml -f version=v0.5.12` 手动补跑才成功。改成 12 次退避轮询（5s→30s，累计约 5 分钟）后再失败，并把注释口径从「元数据此时已可读」更正为「上传成功不等于元数据可读」；`docs/DEPLOY_TENCENT.md` 的发布提速小节同步补第 ② 条。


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
