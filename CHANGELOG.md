# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 修复
- **【构建 / 发布】预取脚本在 Windows runner 上因控制台编码崩溃（S0）**：release.yml 的 `prefetch_fspack_runtime.py --target windows` 在 cp1252 控制台打印中文日志时抛 `UnicodeEncodeError` 直接失败，v0.5.11 的 Windows 打包 job 因此中止；修复：main 入口先把 stdout/stderr 重配为 UTF-8（`errors=replace` 兜底），并补一条在 cp1252 流上的回归测试。

### 新功能
- 正式流程图体裁：BPMN 2.0 正文的体裁判定、服务端校验、只读查看器与 XML 导出（ADR 0212 P1）
- 正式流程图可在浏览器内建模：命令栈脏标记接入草稿 / 提交链路，修改申请按元素级摘要展示新增、删除、重命名与移动（ADR 0212 P2）
- 正文里的 mermaid 围栏渲染成图：白名单七类图、按需懒加载引擎、坏语法与白名单外只降级单块（ADR 0212 P3）


## 历史版本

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
