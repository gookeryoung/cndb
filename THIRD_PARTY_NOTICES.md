# 第三方组件声明（THIRD_PARTY_NOTICES）

> 本文件记录**直接依赖**中需要保留版权声明的第三方组件。完整依赖树见
> `frontend/pnpm-lock.yaml` 与 `uv.lock`；许可证文本在各包自带的 `LICENSE` 内。

## 前端

当前直接依赖中**没有**需要保留声明（Apache-2.0 / BSD / MPL 等）的组件，故无登记项。
设计模块（three / manifold-3d / three-mesh-bvh）随 ADR 0211 移除后，对应声明一并删除。

已按口径核验但**不入表**的依赖（ADR 0212 流程图，2026-12-03）：

| 包 | 版本 | 实际许可 | 说明 |
|---|---|---|---|
| bpmn-js | 18.33.1 | MIT | `package.json` 的 `license` 字段写的是 `SEE LICENSE IN LICENSE`，以包内 `LICENSE` 为准（Camunda Services GmbH，MIT 全文） |
| diagram-js | 15.30.1 | MIT | bpmn-js 的运行时依赖 |
| bpmn-moddle / moddle | 10.3.1 / 8.2.1 | MIT | BPMN 2.0 元模型与 XML 读写 |
| min-dom / domify | 5.3.0 / 3.0.0 | MIT | DOM 小工具 |

均为 MIT，按下面的维护口径无需逐条登记；此处记录是为了留下「已核验」的痕迹——
`bpmn-js` 的许可字段不能直接读成 SPDX 标识，下次升级时容易误判为需登记组件。
Mermaid（ADR 0212 P3 引入）同为 MIT，届时按同一口径核验后在此追加。

## 后端

见 `pyproject.toml`；本项目以 Python 标准依赖声明，未内联任何第三方源码。

## 维护口径

- 新增 **Apache-2.0 / BSD / MPL** 等「保留声明」类许可的依赖时，必须在本文件补一行
  （许可证、用途、是否修改）。
- 引入依赖时**不修改**其源码；确需修改必须走 `frontend/patches/` 并在
  `frontend/scripts/check-patches.mjs` 登记（现有 4 个 patch 见该脚本注释）。
- 纯 MIT / ISC 依赖无需逐条登记（法律上不要求在二进制分发中保留 UI 声明，
  但仍保留包内 LICENSE）。
