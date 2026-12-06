// ESLint 配置 —— 面向 React + TypeScript + Vite 项目.
// 使用 eslint.config.js 扁平配置（ESLint 9+ 格式）.
//
// 运行: pnpm lint (检查) | pnpm lint:fix (自动修复)

import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import testingLibrary from 'eslint-plugin-testing-library'

export default tseslint.config(
  // 忽略文件（优先级最高）：构建产物与 Playwright 运行产物（后者含 report 的 .js 资源）
  {
    ignores: [
      'dist',
      '.tmp-*',
      'node_modules',
      // 白板沙箱子应用的独立构建产物（ADR 0203 D7）：压缩后的引擎代码，不参与源码 lint
      'public/scene',
      'coverage',
      'test-results',
      'playwright-report',
      '.local-ms-playwright',
      '.playwright-browsers',
      // Chromium 81 冒烟快照（chrome81-smoke.mjs 下载解压到 .cache/chrome81）
      '.cache',
    ],
  },

  // JavaScript 推荐规则
  js.configs.recommended,

  // TypeScript 推荐规则
  ...tseslint.configs.recommended,

  // React 规则
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { react },
    settings: { react: { version: 'detect' } },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      // 组件 props 不需要显式声明
      'react/prop-types': 'off',
      'react/no-unknown-property': 'off',
    },
  },

  // React Hooks 规则
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Vite React Refresh 规则
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-refresh': reactRefresh },
    rules: {
      ...reactRefresh.configs.vite.rules,
      // 关闭：允许 Provider 文件同时导出 Context 和工具函数
      'react-refresh/only-export-components': 'off',
    },
  },

  // 项目自定义规则（最后覆盖）
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        console: 'readonly',
      },
    },
    rules: {
      // 允许 `any`（渐进迁移中）
      '@typescript-eslint/no-explicit-any': 'off',
      // 允许未使用的变量（以 _ 开头）
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 允许空函数
      '@typescript-eslint/no-empty-function': 'off',
      // 允许非空断言 `!`
      '@typescript-eslint/no-non-null-assertion': 'off',
      // 允许 `Record<string, unknown>` 作为宽泛类型
      '@typescript-eslint/consistent-type-definitions': 'off',
      // 不强制 `import type`（项目中混用）
      '@typescript-eslint/consistent-type-imports': 'off',
      // 允许 require
      '@typescript-eslint/no-require-imports': 'off',
      // 允许 TS 注释
      '@typescript-eslint/ban-ts-comment': 'off',
    },
  },

  // ── 体积防线：表页入口不得静态链入「点击后才出现」的交互面板 ────────────
  // Dialog/Modal/Drawer/Manager/Editor 类 panel 一旦被 GridPage.tsx 静态 import，会进
  // GridPage chunk 随首屏下载并随迭代膨胀。正确写法是 lazy(() => import(...)) + Suspense；
  // 间接依赖（A 静态引 B、B 静态引面板）由 bundle:budget 兜底。
  {
    files: ['src/pages/grid/GridPage.tsx', 'src/pages/grid/gridViewModals.tsx'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: [
            '**/*Dialog', '**/*Dialog/index',
            '**/*Modal', '**/*Modal/index',
            '**/*Drawer', '**/*Drawer/index',
            '**/*Manager', '**/*Manager/index',
            '**/*Editor', '**/*Editor/index',
          ],
          message:
            '按需打开的交互面板不得被表页入口静态引入（会进 GridPage chunk 拖累首屏）。' +
            "请改为：const X = lazy(() => import('...'))，并在渲染处用 <Suspense> 包裹。" +
            '类型是编译期信息，`import type` 不受此限制。',
          // 只取类型不应被拦（import type 不受此限制）；allowTypeImports 必须放在
          // pattern 内，放到外层 options 会导致 ESLint schema 校验失败
          allowTypeImports: true,
        }],
      }],
    },
  },

  // Node.js 脚本（coverage 校验等构建期脚本）—— 提供 Node 全局
  {
    files: ['scripts/**/*.mjs', 'scene-app/scripts/**/*.mjs', 'scene-app/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        console: 'readonly',
        // Node 构建脚本会读环境变量 / 写二进制产物（ADR 0220 的预压缩脚本）
        process: 'readonly',
        Buffer: 'readonly',
      },
    },
  },

  // 白板沙箱子应用（ADR 0203 D7）：独立构建，但源码仍受同一套 lint 约束
  {
    files: ['scene-app/src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        MessageEvent: 'readonly',
        console: 'readonly',
      },
    },
  },

  // E2E 测试代码放宽规则（Playwright fixture 类型天然需要 any / 声明但不用的辅助变量）
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },

  // Testing Library 规则 —— 防「同步 getBy 与异步渲染竞态」（AntD portal 异步挂载，本地快掩盖、CI 稳定失败）
  {
    files: ['src/**/*.{test,spec}.{ts,tsx}', 'src/test/**/*.{ts,tsx}'],
    plugins: { 'testing-library': testingLibrary },
    rules: {
      // 异步查询（findBy*）必须 await，事件后的出现/消失断言禁止同步 getBy/queryBy 抢跑
      'testing-library/await-async-queries': 'error',
      'testing-library/await-async-utils': 'error',
      // 不允许 await 同步查询（掩盖真实异步时序）
      'testing-library/no-await-sync-queries': 'error',
      // waitFor 回调内禁止副作用（setState/firEvent 等），防止轮询放大竞态
      'testing-library/no-wait-for-side-effects': 'error',
      // 出现断言优先 findBy 而非 waitFor(getBy)
      'testing-library/prefer-find-by': 'error',
    },
  },
)
