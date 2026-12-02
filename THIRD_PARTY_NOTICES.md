# 第三方组件声明（THIRD_PARTY_NOTICES）

> 本文件记录**直接依赖**中需要保留版权声明的第三方组件。完整依赖树见
> `frontend/pnpm-lock.yaml` 与 `uv.lock`；许可证文本在各包自带的 `LICENSE` 内。

## 前端

当前直接依赖中**没有**需要保留声明（Apache-2.0 / BSD / MPL 等）的组件，故无登记项。
设计模块（three / manifold-3d / three-mesh-bvh）随 ADR 0211 移除后，对应声明一并删除。

## 后端

见 `pyproject.toml`；本项目以 Python 标准依赖声明，未内联任何第三方源码。

## 维护口径

- 新增 **Apache-2.0 / BSD / MPL** 等「保留声明」类许可的依赖时，必须在本文件补一行
  （许可证、用途、是否修改）。
- 引入依赖时**不修改**其源码；确需修改必须走 `frontend/patches/` 并在
  `frontend/scripts/check-patches.mjs` 登记（现有 4 个 patch 见该脚本注释）。
- 纯 MIT / ISC 依赖无需逐条登记（法律上不要求在二进制分发中保留 UI 声明，
  但仍保留包内 LICENSE）。
