/**
 * 白板沙箱子应用的独立构建配置（ADR 0203 D7）。
 *
 * 为什么单独一份：主站 `check-browser-compat.mjs` 无条件扫描 `dist/assets` 下**全部** CSS
 * 且没有白名单，而引擎样式面向现代内核（实测命中 `:focus-visible` / `inset` / 逻辑属性），
 * 直接进主站必然打红构建门禁。子应用产物落在 `../public/scene/`（随主站静态复制到
 * `dist/scene/`），两道主站门禁对它不可见——因此它**必须**自建同口径门禁（见 scripts/）。
 *
 * 目标仍是 chrome81：语法降级与主站一致，缺的 API 由 `src/compat.ts` 按需补垫片。
 */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import sceneChrome81 from './postcss.chrome81.mjs'

export default defineConfig({
  plugins: [react()],
  // 产物直接落主站 public/：vite 会把 public/ 原样复制到 dist/ 根，最终为 dist/scene/
  base: './',
  // 引擎 CSS 面向现代内核（:focus-visible / 逻辑属性 / inset）。这里在构建期降级成
  // Chrome 81 等价写法，让子应用**真正**通过基线，而不是把门禁关掉（ADR 0203 D7）。
  css: {
    postcss: {
      plugins: [sceneChrome81()],
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../public/scene'),
    emptyOutDir: true,
    target: 'chrome81',
    cssTarget: 'chrome81',
    assetsDir: 'assets',
    rollupOptions: {
      output: {
        // **入口也带 hash**（ADR 0224 D3）：文件名稳定时浏览器没法长缓存它，
        // 而它正是最大单件（1371 KiB / br 354 KiB，含 Excalidraw 引擎）——
        // 每次编辑白板都要重新下载 + 重新解析。
        //
        // 路径稳定性由 `index.html` 承担：宿主 iframe 固定加载 `/scene/index.html`
        // （`SCENE_APP_PATH` 不变），HTML 内部引用带 hash 的 JS，而 HTML 本身是
        // `no-cache`，所以发版后立即拿到新引用。代价：多一次 HTML 协商（几百字节）。
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'chunk-[name]-[hash].js',
        // 样式也带 hash：CI 的 scene 体积门禁按 html 里的引用定位，不受影响
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
})
