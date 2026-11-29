/**
 * 预加载设计编辑器「点了才出现」的懒加载抽屉模块.
 *
 * `DesignEditorPage` 按 H31 把版本历史 / 复用模块引用 / 发布弹窗都 `React.lazy`
 * 到按需 chunk（首屏体积预算，ADR 0116）。测试里点开这些入口后，Suspense 先渲染
 * `fallback={null}`，要等动态 `import()` 解析完才出现真正的抽屉内容——CI 分片带
 * v8 覆盖率插桩、4 worker 抢 4 vCPU 时，这一次 chunk 解析实测能越过 RTL 默认的
 * 1s 异步预算，表现为「本机全绿、CI 报 `Unable to find role="button" ... 回看版本 1`」。
 *
 * 在测试文件的 `beforeAll` 里调用本函数，把这些模块预先加载为已缓存模块，
 * 后续 `import()` 变同步命中（同一范式见 `preloadGridViews`），从源头消除竞态，
 * 而不是靠调大等待时间掩盖。
 */
export async function preloadDesignDrawers(): Promise<void> {
    await Promise.all([
        import('@/pages/design/DesignVersionDrawer'),
        import('@/pages/design/DesignLibraryDrawer'),
        import('@/pages/design/PublishModuleModal'),
    ])
}
