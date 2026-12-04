# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 新功能
- **【团队页 / 流程图】团队切换器贴到团队名右侧（紧凑图标），移除团队页与同类页面的页面级科普文案；修复空白流程图缺 `BPMNDiagram` 导致的「加载失败」（需求 0214）：新增 `ensureBpmnDiagram` 兜底历史文档、失败提示按「引擎可重试 / 正文缺图形可下载 XML」分层，并补齐单测与 e2e。

### 文档
- ADR 索引与需求卡片清理悬空引用：把已删除 / 只有需求卡片的编号改标为「需求 NNNN（已删除）」；编号缺口台账同步修正（0033/0053/0061–0073/0078/0081/0082 实为「只留需求卡片」）

### 测试
- e2e 关联图结构视图改用本轮字段 id 定位关系线，重试不再被同名字段带偏
- e2e 关联图用例不再重复读同一次导航的响应体（曾偶发 `No resource with given identifier found`）

## 历史版本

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
