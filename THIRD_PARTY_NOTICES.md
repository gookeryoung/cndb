# 第三方组件声明（THIRD_PARTY_NOTICES）

> 本文件记录**直接依赖**中需要保留版权声明的第三方组件。完整依赖树见
> `frontend/pnpm-lock.yaml` 与 `uv.lock`；许可证文本在各包自带的 `LICENSE` 内。

## 前端

| 组件 | 版本 | 许可证 | 用途 | 说明 |
|---|---|---|---|---|
| [manifold-3d](https://github.com/elalish/manifold) | 3.5.5 | **Apache-2.0** | 设计模块的几何求值内核（WASM 实体建模） | 需求 0195 引入。以未修改的 npm 包形式使用（`manifold.js` + `manifold.wasm`），未打 patch；`manifold.wasm` 随构建产物发布（懒加载 chunk）。Apache-2.0 与项目 MIT 许可兼容，本项目不修改其源码，故按 Apache-2.0 §4 保留本声明与包内 LICENSE。 |
| [three](https://threejs.org/) | 0.165.0 | MIT | 三维渲染 | 设计模块预览 / 导出 |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | 0.7.8 | MIT | three 的加速结构 | 渲染辅助 |
| three-bvh-csg | — | — | **已移除**（需求 0195） | 原几何求值内核，换为 manifold-3d 后从依赖中删除 |

## 后端

见 `pyproject.toml`；本项目以 Python 标准依赖声明，未内联任何第三方源码。

## 维护口径

- 新增 **Apache-2.0 / BSD / MPL** 等「保留声明」类许可的依赖时，必须在本文件补一行
  （许可证、用途、是否修改）。
- 引入依赖时**不修改**其源码；确需修改必须走 `frontend/patches/` 并在
  `frontend/scripts/check-patches.mjs` 登记（现有 4 个 patch 见该脚本注释）。
- 纯 MIT / ISC 依赖无需逐条登记（法律上不要求在二进制分发中保留 UI 声明，
  但仍保留包内 LICENSE）。
