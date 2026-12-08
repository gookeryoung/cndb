# Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]
### 新功能
- **【文档】思维导图类别（需求 0241 延伸）：Mermaid mindmap 进白名单 + 弹窗第 4 张卡片，不新增文档体裁**：先核实了三档方案的代价 —— 独立体裁（对齐白板）要新引擎 + 导出门禁 + 备份往返 + e2e，按白板先例是 4 期工程；自研树编辑器约 1 周且仍需 S2。最终按「方案 A」落地：`mermaidFence.ts` 白名单从 7 类扩到 8 类（`mindmap` → 思维导图），复用既有 `MermaidBlock` 懒渲染 —— mindmap 引擎定义块实测 42.5 KiB 原始 / 10.3 KiB gzip，随 Mermaid 主包同 chunk，**零新增依赖、零后端改动、体积预算未超限**。新建弹窗第 4 张卡片「思维导图」建出的是 `content_type=markdown` 的普通文档，正文为 Markdown + ```` ```mermaid mindmap ```` 骨架（标题进根节点、括号引号已剔除），因此可检索、可 diff、可导出 md/docx/pdf，与其它文档同样走版本历史与修改申请；已知代价是无拖拽编辑（改缩进即改结构），已在卡片 C13 明确记录。测试：`mermaidFence.test.ts` 8 类断言、`docMindmap.test.ts` 6 例（骨架可被白名单识别 / 标题转义 / 空标题回落 / 围栏检测）、`DocCreateTypePicker.test.tsx` +1 例（预填骨架 + 落库 markdown）、e2e `document-create-type.spec.ts` +1 例（建完渲染出 SVG 且 badge 标「思维导图」）。(需求 0241 C11-C13)
- **【文档】新建文档在弹窗内选体裁（需求 0241）：Markdown 默认 / 白板 / 流程图，菜单从 6 项收敛为 1 个建文档动作**：此前体裁由「点哪个菜单项」决定（顶层并列「新建文档 / 新建白板 / 新建流程图」），弹窗里看不到也没法改。现在弹窗内用三张卡片选体裁（`DocCreateTypePicker`，与工作区模块勾选同范式，含「能 / 不能做什么」说明），每次打开复位为 Markdown；选白板 / 流程图时隐藏「初始 Markdown 内容」框、改显示体裁说明。文档树（左栏右键 / 工具栏）的新建弹窗同步支持，文件夹入口保持独立不显示选择器。后端零改动（`content_type` 白名单仍是 markdown / scene / bpmn，ADR 0203 I2）。测试：新增 `DocCreateTypePicker.test.tsx` 10 例（默认值 / 键盘 / 三种体裁载荷 / 切换后正文框显隐 / 取消复位 / 菜单收敛）、`DocumentTree.test.tsx` +2 例、新 e2e `document-create-type.spec.ts` 2 例；帮助教程「白板」一节文案跟随。(需求 0241)


## 历史版本

- [0.7.2](docs/releases/0.7.2.md)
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
