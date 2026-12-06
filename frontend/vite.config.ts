import { configDefaults, defineConfig, type Plugin, type TestProjectInlineConfiguration } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { visualizer } from 'rollup-plugin-visualizer'
import postcssLogical from 'postcss-logical'
import chrome81Compat from './scripts/postcss-chrome81.mjs'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { BROWSER_BASELINE } from './scripts/browser-baseline.mjs'

// ── 构建产物同步到 src/cndb/static（保留 .gitkeep 哨兵）────────────────
// 直接用 outDir=static 且 emptyOutDir 会抹掉 .gitkeep 导致 hatchling 打包失败，
// 故先构建到中间目录 dist，完成后再同步过去。
function syncStaticPlugin(): Plugin {
  return {
    name: 'sync-static',
    closeBundle() {
      // vitest 复用插件链，测试结束也会触发 closeBundle，故跳过以免误同步
      if (process.env.VITEST) return
      const repoRoot = path.resolve(__dirname, '..')
      const distDir = path.resolve(__dirname, 'dist')
      const staticDir = path.resolve(repoRoot, 'src/cndb/static')
      const gitkeepPath = path.join(staticDir, '.gitkeep')

      // dist 缺失时无产物可同步，直接返回（vite dev server 关闭也会触发 closeBundle）。
      // 绝不能在这种情况下清空 static——那会抹掉已构建的线上产物，CI 里表现为整片页面 404。
      if (!fs.existsSync(distDir)) return

      // 1) 确保目标目录存在且 .gitkeep 不丢
      fs.mkdirSync(staticDir, { recursive: true })
      const hadGitkeep = fs.existsSync(gitkeepPath)

      // 2) 清空 static 目录下的旧产物（保留 .gitkeep）
      for (const entry of fs.readdirSync(staticDir)) {
        // .vite/manifest.json 供 bundle-budget.mjs 做「超限归因」（模块→chunk 映射），
        // 不参与线上静态资源分发，不同步到后端 static（避免进 wheel）
        if (entry === '.gitkeep' || entry === '.vite') continue
        const full = path.join(staticDir, entry)
        fs.rmSync(full, { recursive: true, force: true })
      }

      // 2.5) Brotli 预压缩（ADR 0220 P1）：必须在复制**之前**跑，让 .br 变体一起同步；
      // 用 q11（最高档），只在构建期付费 —— 实测 index-*.js 的 q11 需要 ~617ms，
      // 放到请求路径上会打死单 worker（ADR 0218）。失败即中断构建（不能悄悄不发 br）。
      // 脚本在仓库 scripts/ 下，用 python 调用（构建机已有 uv 环境）。
      try {
        const precompress = path.resolve(repoRoot, 'scripts/precompress_static.py')
        // 用 `uv run` 而不是裸 `python`：预压缩依赖 brotlicffi，只在项目的
        // uv 环境里装过。裸 python 会「跑起来但 import 失败」，表现为 542 个文件
        // 全失败却仍同步（ADR 0220 I3 的静默退化）。
        const runner = process.env.CNDB_PRECOMPRESS_CMD
          ? process.env.CNDB_PRECOMPRESS_CMD.split(' ')
          : ['uv', 'run', 'python']
        execFileSync(runner[0], [...runner.slice(1), precompress, distDir, '--quiet'], {
          stdio: 'inherit',
          cwd: repoRoot,
        })
      } catch (error) {
        console.warn(
          '[sync-static] Brotli 预压缩跳过（python 不可用？）：静态资源将退回 gzip。' +
          '如需强制，请在构建机安装 Python 并重跑。',
        )
        if (process.env.CI) throw error
      }

      // 3) 把 dist/* 复制过去
      if (fs.existsSync(distDir)) {
        for (const entry of fs.readdirSync(distDir)) {
          fs.cpSync(
            path.join(distDir, entry),
            path.join(staticDir, entry),
            { recursive: true },
          )
        }
      }

      // 4) 兜底保证 .gitkeep 存在
      if (!hadGitkeep) {
        fs.writeFileSync(gitkeepPath, '')
      }

      console.log(
        `[sync-static] ${path.relative(repoRoot, distDir)} → ${path.relative(repoRoot, staticDir)}` +
        (hadGitkeep ? '（.gitkeep 已保留）' : '（.gitkeep 已补回）'),
      )
    },
  }
}

// ── 容器 CPU 配额感知的 worker 上限 ──────────────────────────────────
// os.availableParallelism() 只反映宿主核数，而云端容器常见「宿主几十核、配额 2~4 核」，
// 按宿主核数开会严重超订。这里读 cgroup v2/v1 的 CPU 配额求真实核数，无配额时回退宿主核数。
function effectiveCpus(): number {
  const host = os.availableParallelism()
  let quota = Number.POSITIVE_INFINITY
  try {
    const v2 = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/)
    if (v2[0] === 'max') {
      // 未设上限，再探 cgroup v1（部分集群 v2 挂了但 v1 仍有值）
      const q = Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_quota_us', 'utf8').trim())
      const p = Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8').trim())
      if (q > 0 && p > 0) quota = q / p
    } else {
      quota = Number(v2[0]) / Number(v2[1] ?? 100_000)
    }
  } catch {
    // 非 Linux 或无 cgroup：忽略，保持宿主核数
  }
  const byQuota = Number.isFinite(quota) ? Math.floor(quota) : host
  return Math.max(1, Math.min(host, byQuota))
}

// worker 数：VITEST_MAX_WORKERS 优先（云端按实例档位注入），否则取 min(16, 配额核数)——
// 16 为本机 24 核实测最优值，上限同时防低核机器超订。
function resolveMaxWorkers(): number {
  const override = Number(process.env.VITEST_MAX_WORKERS)
  if (Number.isFinite(override) && override > 0) return Math.floor(override)
  return Math.min(16, effectiveCpus())
}

// ── chunk 模块级体积归属表 ───────────────────────────────────────────
// bundle-budget.mjs 超限时需归因「哪个源文件导致变大」；Vite 的 build.manifest 只到
// chunk 粒度，故用 Rollup OutputChunk.modules 自建 dist/.vite/chunk-modules.json
// （{ "<chunk>": [{ id, bytes }] }）。该目录不同步到后端 static，不会进 wheel。
function chunkAttributionPlugin(): Plugin {
  return {
    name: 'chunk-attribution',
    apply: 'build',
    generateBundle(_options, bundle) {
      const table: Record<string, Array<{ id: string; bytes: number }>> = {}
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue
        table[fileName] = Object.entries(chunk.modules ?? {}).map(([id, info]) => ({
          id,
          bytes: info.originalLength ?? 0,
        }))
      }
      const outDir = path.resolve(__dirname, 'dist/.vite')
      fs.mkdirSync(outDir, { recursive: true })
      fs.writeFileSync(path.join(outDir, 'chunk-modules.json'), JSON.stringify(table))
    },
  }
}

// ── 白板沙箱子应用的 CORS 头（dev server）───────────────────────────
// 宿主 iframe 是 `sandbox="allow-scripts"`（不给 `allow-same-origin`），子应用落在
// **不透明 origin**，其 `Origin` 头为字符串 `"null"`。浏览器因此按 CORS 规则加载
// 它里面的 <script> / <link rel=stylesheet>，响应缺 ACAO 就被拦掉
//（表现：“Access to script at .../@vite/client blocked by CORS policy”）。
// 生产由后端 `app.py::_scene_app_cors` 补同一份头，两处只覆盖 `/scene/` 前缀。
function sceneAppCorsPlugin(): Plugin {
  return {
    name: 'scene-app-cors',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? '').startsWith('/scene/')) {
          res.setHeader('Access-Control-Allow-Origin', 'null')
          res.setHeader('Vary', 'Origin')
        }
        next()
      })
    },
  }
}

// ── 首屏字体 preload ─────────────────────────────────────────────────
// 字体由入口 CSS 的 @font-face 间接发现，浏览器要先解析 CSS 才知道要下载字体，
// 关键路径多一跳。这里在构建产物 index.html 的 <head> 注入 Inter 400/500 的
// preload（正文与界面最常用字重），让字体与入口 JS/CSS 并行下载。
// 只 preload latin 子集的两个字重，其余字重仍按需发现，避免过度预取。
function fontPreloadPlugin(): Plugin {
  return {
    name: 'font-preload',
    apply: 'build',
    // 必须晚于 Vite 的 build-html 插件：否则 generateBundle 时 bundle 里还没有 index.html
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlKey = Object.keys(bundle).find((fileName) => fileName === 'index.html')
      const htmlAsset = htmlKey ? bundle[htmlKey] : undefined
      if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') return

      const fonts = Object.keys(bundle)
        .filter((fileName) => /(?:^|\/)inter-latin-(?:400|500)-normal-.*\.woff2$/.test(fileName))
        .sort()
      if (fonts.length === 0) return

      const tags = fonts
        .map((fileName) =>
          `<link rel="preload" href="/${fileName}" as="font" type="font/woff2" crossorigin>`,
        )
        .join('\n    ')
      htmlAsset.source = htmlAsset.source.replace('</head>', `${tags}\n  </head>`)
    },
  }
}

// ── 测试运行环境分片（需求 0181 C5）────────────────────────────────
// src/test/pure-tests.json 由 scripts/pure-tests.mjs 沿 import 图扫描生成，列出不碰 DOM 的用例。
// 这些用例不需要 jsdom，也不需要 src/test/setup.ts 里那套 antd polyfill / MSW 网络桩——
// 实测同类文件在 jsdom 下 18.6s、在 node 下 2.6s（setup 占 65%、environment 占 29%、
// 用例本体只占 5%），所以按环境拆 project，让快的那批不被慢的拖住。
// 清单读不到时退回「全部走 jsdom」：慢但不漏跑，也不会因为缺文件直接报错。
function pureTestFiles(): string[] {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'src/test/pure-tests.json'), 'utf8')
    const list = (JSON.parse(raw) as { pure?: unknown }).pure
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function testProjects(): TestProjectInlineConfiguration[] {
  const pure = pureTestFiles()
  // 注意：project 继承根 test 配置时**数组是取并集**（include / exclude / setupFiles 都会拼接），
  // 所以 environment / setupFiles / include 一律写在各 project 里，根配置只留两者共用的项。
  const domProject: TestProjectInlineConfiguration = {
    extends: true,
    test: {
      name: 'dom',
      // 组件 / 交互 / 走 MSW 的用例：jsdom + 完整 setup
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      exclude: [...configDefaults.exclude, ...pure],
    },
  }
  if (pure.length === 0) return [domProject]
  return [
    {
      extends: true,
      test: {
        name: 'pure',
        // 纯逻辑用例：node 环境 + 极简 setup，不加载 jsdom / antd polyfill / MSW
        environment: 'node',
        setupFiles: ['./src/test/setup.pure.ts'],
        include: pure,
      },
    },
    domProject,
  ]
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // 体积分析：仅 pnpm analyze（--mode analyze）启用，报告写 frontend/stats.html（dist 外，不进后端 static）
    ...(mode === 'analyze'
      ? [visualizer({
        filename: path.resolve(__dirname, 'stats.html'),
        gzipSize: true,
        brotliSize: true,
        open: false,
      })]
      : []),
    chunkAttributionPlugin(),
    fontPreloadPlugin(),
    sceneAppCorsPlugin(),
    syncStaticPlugin(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // 作者手写的逻辑属性（padding-inline / margin-inline / inset 等）转物理属性；
  // antd 运行时生成的逻辑属性由 ThemeProvider 的 cssinjs transformer 处理（ADR 0026 D2）。
  // 外部引擎的样式表（bpmn-js，ADR 0212 P1）还带 :focus-visible，主站源码门禁对它是硬失败，
  // 因此在构建期降级成 :focus —— 与白板沙箱用的是同一份插件（scripts/postcss-chrome81.mjs）。
  css: {
    postcss: {
      // 顺序有意义：先让 chrome81 把 :focus-visible / inset / 逻辑属性改成物理写法，
      // postcss-logical 随后只处理它独有的部分（inset-block-start、text-align: start 等）。
      // 默认即 block=top-to-bottom / inline=left-to-right，与项目固定 zh-CN（无 RTL）一致
      plugins: [chrome81Compat(), postcssLogical()],
    },
  },
  // dev 预构建与生产构建同口径，避免「dev 能跑、build 报错」的语法差异（ADR 0026 D1）
  esbuild: {
    target: BROWSER_BASELINE,
  },
  // Worker 输出用 ESM 格式：需 code-splitting 的 worker 无法走 rollup 默认的 iife；
  // ESM worker 在 Chrome 80+ 支持（基线为 81），与 `new Worker(..., { type: 'module' })` 一致。
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    esbuildOptions: {
      target: BROWSER_BASELINE,
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        // 开发者本地的后端默认在 :8772；dev 模式 E2E 通过 CNDB_API_TARGET 指到 :8000
        // （e2e-server.py 起的隔离实例），避免两套同端口互相抢
        target: process.env.CNDB_API_TARGET || 'http://127.0.0.1:8772',
        changeOrigin: true,
      },
    },
  },
  build: {
    // 中间构建目录（由 syncStaticPlugin 在 closeBundle 后同步到 src/cndb/static）
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    // 浏览器基线：Chromium 81（ADR 0026）。语法由 esbuild 降级，缺失 API 由 compat/polyfills 补齐
    target: BROWSER_BASELINE,
    cssTarget: BROWSER_BASELINE,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // 不用 manualChunks：antd 模块间交叉引用多，手动拆分会产生循环依赖，
        // 触发 ES module 暂时性死区 TypeError，交给 Rollup 自行分析依赖图。
      },
    },
  },
  // ── Vitest 测试配置（不影响构建行为）──────────────────────────────
  test: {
    // 公共项放根配置；environment / setupFiles / include 按运行环境写在各 project 里（见 testProjects）
    globals: true,
    // 用例结束后自动 restore spyOn mock，防止 mock 泄漏到后续用例
    restoreMocks: true,
    // 高并发下 jsdom + antd 渲染负载高，长链路用例偶发超过默认 5s；放宽到 10s
    // 仅改超时阈值，不改变断言语义。
    testTimeout: 10_000,
    // worker 数按容器真实 CPU 配额求值（见 effectiveCpus），可用 VITEST_MAX_WORKERS 覆盖。
    maxWorkers: resolveMaxWorkers(),
    // 按运行环境拆 project：pure 跑 node 环境，dom 跑 jsdom（清单见上方 pureTestFiles）。
    projects: testProjects(),
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // 测试设施与类型声明不纳入覆盖率统计
      exclude: [
        'src/test/**',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.spec.{ts,tsx}',
        'src/**/*.d.ts',
        'src/vite-env.d.ts',
      ],
      // 恒定只出 json-summary（供 check-coverage.mjs 判门槛）+ text。
      // text 表是给人看的：跑单个目录也会打印全仓每个文件的覆盖率，实测 43 KB——
      // 而门禁从不读它。因此 test:coverage 走 scripts/vitest_quiet.mjs，成功时只留一行汇总；
      // 需要看明细时用 pnpm test:coverage:html（会额外出 html 报告）。
      reporter: ['text', 'json-summary'],
      reportsDirectory: 'coverage',
    },
  },
}))
