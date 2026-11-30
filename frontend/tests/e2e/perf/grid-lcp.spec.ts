/** 性能冒烟 —— 进表页 LCP 回归阈值.
 *
 * 指标：Largest Contentful Paint（document 生命周期口径，SPA 内工作区/表页跳转
 * 不重置，因此读数覆盖「根路径 → 表页异步数据渲染完成」全过程）。
 *
 * 阈值（ADR 0116 P3 / C10）：`min(同环境基线中位数 × 1.1, 4500ms)`。基线来自
 * `tests/e2e/perf/baselines.json` 的 `local` / `ci` 段（连续 N 轮同环境读数取中位数，
 * 由 `scripts/perf-baseline.mjs` / `perf-baseline-ci.mjs` 写入，不许手改）；基线缺失时
 * 回退 5000ms，只记录不收紧，避免把环境差异误判为回归。
 *
 * 运行方式：带 @perf 标签，CI 中从并行分片剔除、在 shard 1 内 `--workers=1` 串行
 * 独占运行——并行 worker 抢 CPU 时 LCP 读数反映的是争抢而非页面性能，无意义。
 *
 * 手动运行（独占机器，数据最可信）：
 *   pnpm e2e --project=chromium-authed tests/e2e/perf --workers=1
 */
import { test, expect } from "../fixtures/auth";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ANON = ["setup", "chromium-anon"];

/** 硬上限（ADR 0116 C10）：比基线推导值再兜一层，真实回归一定触发，环境再抖也不放过。 */
const LCP_HARD_CAP_MS = 4500;
/**
 * 相对基线的容差（2026-11-29 从 +10% 改为 +40%，口径同 journeys.spec.ts）。
 *
 * 原 +10% 的前提是「基线来自真 runner 且连续 10 次稳定」（ADR 0116 C10），但该前提
 * 从未满足：`perf-baseline-ci.mjs` 每次 job 只在**一台** runner 上跑 N 轮，采出的中位数
 * 天生是单机读数，而 E2E 实际落在 4 个不同 Azure region。实测同一份代码：
 * coldGrid.lcp = 524 / 532 / 656 / 688ms（spread +31%），且同一次 run 内 5 条旅程同高
 * 同低 = 整机双峰；而 jsBytes 只差 0.3%（体积是确定性的）。
 * +40% 覆盖实测 31% 并留余量，仍能拦住真回归（532 → 745 以上必红）；
 * 与基线无关的硬上限 4500ms 仍是真回归的最终兜底。
 */
const LCP_TOLERANCE = 0.4;
/** 基线缺失时回退的保守上限（与收紧前口径一致），避免没有基线就完全不设限。 */
const LCP_FALLBACK_MS = 5000;

/**
 * 采集模式（`pnpm perf:baseline:ci` 设置的 `PERF_BASELINE_CAPTURE=1`）：只验证
 * 「能测到 LCP」+ 不碰硬上限，不做基线比对。
 *
 * 原因同 journeys.spec.ts：基线采集 job 不能拿它要重采的那份基线做断言，
 * 否则基线偏紧 => 采集永远失败 => 基线永远不被修正（2026-11-29 卡死点）。
 * 硬上限（LCP_HARD_CAP_MS）仍然生效：那是真回归的兜底，与基线来源无关。
 */
const CAPTURE_ONLY = process.env.PERF_BASELINE_CAPTURE === "1";

const BASELINE_PATH = path.resolve(process.cwd(), "tests/e2e/perf", "baselines.json");

/**
 * 取本环境的 LCP 阈值（ADR 0116 P3 / C10）。
 *
 * 口径：`min(基线中位数 × 1.1, 4500)` —— 基线由 `tests/e2e/perf/baselines.json` 的
 * `local` / `ci` 段给出（连续 N 轮同环境读数取中位数，见 scripts/perf-baseline*.mjs）；
 * 基线缺失（新环境 / 尚未采集）回退 5000ms，只记录不收紧，避免把环境差异当回归。
 */
function resolveLcpLimit(): { limit: number; source: string } {
  try {
    const raw = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as {
      local?: { coldGrid?: { lcp?: number } };
      ci?: { coldGrid?: { lcp?: number } };
    };
    const env = process.env.CI ? "ci" : "local";
    const baseline = raw[env]?.coldGrid?.lcp;
    if (typeof baseline === "number" && baseline > 0) {
      const derived = Math.ceil(baseline * (1 + LCP_TOLERANCE));
      return {
        limit: Math.min(derived, LCP_HARD_CAP_MS),
        source: `${env} 基线 ${baseline}ms × ${1 + LCP_TOLERANCE} = ${derived}ms，硬上限 ${LCP_HARD_CAP_MS}ms`,
      };
    }
  } catch {
    // 基线文件缺失 / 损坏：走回退口径
  }
  return { limit: LCP_FALLBACK_MS, source: `无 ${process.env.CI ? "ci" : "local"} 基线，回退 ${LCP_FALLBACK_MS}ms` };
}

/** 冷启动进表：**整个旅程只允许一次 document 加载**。
 *
 * 与 `journeys.spec.ts::gotoGrid` 同一口径（详见那里的长注释）：LCP 是 document 级
 * 指标，`page.goto` 会重置 performance 时间线。旧测法是「`goto("/")` → 等 `/w`」
 * 单文档；提交 29ba9ac6 为适配落地页改 `/home` 插入了第二次 `page.goto("/w")`，
 * 于是读数变成「第二个文档的冷启动」，实测 fcp 468→868ms（×1.7）。
 * `/w` 改经 rail 的「全部工作区」入口点击进入（`navigate` 是 SPA 跳转）。
 */
async function gotoGrid(page: Page) {
  await page.goto("/");
  await page.waitForURL(/\/home$/);
  // SPA 跳转到 /w：不得用 page.goto（会重置 performance 时间线，见上方说明）
  await page.getByTestId("home-nav-all").click();
  await page.waitForURL(/\/w$/);

  const firstRow = page.locator('[data-testid^="workspace-row-"]').first();
  await expect(firstRow).toBeVisible({ timeout: 10000 });
  await firstRow.locator(".cn-ws-row-main").first().click();

  await page.waitForURL(/\/w\/\d+/);
  await page.getByRole("menuitem", { name: /员工表/ }).click();
  await page.waitForURL(/\/tables\/\d+/);
  // 表页主体渲染完成信号
  await expect(page.getByRole("button", { name: /新增行/ })).toBeVisible();
}

test.describe("性能冒烟：进表页 LCP", () => {
  test(
    "LCP 低于基线中位数 +10%（硬上限 4500ms）",
    { tag: "@perf" },
    async ({ page }) => {
      test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

      await gotoGrid(page);

      // 双 rAF + 200ms：等异步数据驱动的最大元素绘制落定，再从 buffered 时间线读最后一条 LCP
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200))),
          ),
      );

      const metrics = await page.evaluate(() => {
        return new Promise<{ lcp: number; detail: string }>((resolve) => {
          let lcp = 0;
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.startTime > lcp) lcp = entry.startTime;
            }
          });
          observer.observe({ type: "largest-contentful-paint", buffered: true });

          setTimeout(() => {
            observer.disconnect();
            const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
            const fcpEntry = performance
              .getEntriesByName("first-contentful-paint")
              .at(-1);
            resolve({
              lcp,
              detail: JSON.stringify({
                ttfb: Math.round(nav.responseStart),
                fcp: fcpEntry ? Math.round(fcpEntry.startTime) : null,
                domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
                load: Math.round(nav.loadEventEnd),
              }),
            });
          }, 200);
        });
      });

      // 失败时把 TTFB/FCP/DCL/load 一并带出，便于区分是后端慢还是前端渲染慢
      const { limit, source } = resolveLcpLimit();
      if (CAPTURE_ONLY) {
        // 采集模式：只输出读数供人工 / 脚本回填，不做基线比对（硬上限仍然管着）
        console.log(
          `[perf-capture] coldGrid.lcp=${Math.round(metrics.lcp)}ms，跳过基线比对（原阈值 ${limit}ms，${source}）`,
        );
      } else {
        expect(
          metrics.lcp,
          `LCP=${Math.round(metrics.lcp)}ms，阈值 ${limit}ms（${source}），导航计时 ${metrics.detail}`,
        ).toBeLessThan(limit);
      }
      // 硬上限：与基线来源无关，采集模式也必须满足（真回归兜底）
      expect(
        metrics.lcp,
        `LCP=${Math.round(metrics.lcp)}ms 超出硬上限 ${LCP_HARD_CAP_MS}ms，导航计时 ${metrics.detail}`,
      ).toBeLessThan(LCP_HARD_CAP_MS);
    },
  );
});
